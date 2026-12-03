import * as persistence from './persistence.js'
import {randomBytes} from 'node:crypto'
import {renderInvoicePdf} from './invoice_pdf.js'
import {renderBasicInvoicePdf} from './invoice_basic.js'
import {saveInvoiceFile} from './file_storage.js'
import {sendInvoiceEmail} from './email.js'
import jpeg from 'jpeg-js'
import {savePhotoFile, readPhotoFile, removePhotoFile} from './file_storage.js'

export const SESSION_DURATION_MS = 10 * 60 * 1000

/** Identifies invalid order inputs that can safely be explained on a form. */
export class OrderValidationError extends Error {}

/** A photo upload problem that can be shown directly on the customer dashboard. */
export class PhotoValidationError extends Error {
    constructor(message, status = 400) {
        super(message)
        this.status = status
    }
}

/**
 * Validate a JPG and replace only the authenticated customer's image.
 * @param {string} customerId The customer identifier from the server-side session.
 * @param {object} upload One express-fileupload UploadedFile.
 * @returns {Promise<string>} The server-generated filename stored in MongoDB.
 */
export async function replacePickupPhoto(customerId, upload) {
    if (!upload || Array.isArray(upload)) {
        throw new PhotoValidationError('Choose exactly one JPG image.')
    }
    if (upload.truncated || upload.size > 2 * 1024 * 1024) {
        throw new PhotoValidationError('The JPG image must be 2 MB or smaller.', 413)
    }
    if (!/\.jpe?g$/i.test(upload.name || '') || upload.mimetype !== 'image/jpeg' ||
        !Buffer.isBuffer(upload.data) || upload.data.length < 4) {
        throw new PhotoValidationError('Only JPG images are accepted.')
    }
    // Decode the actual bytes; a forged extension or Content-Type is not sufficient.
    try {
        jpeg.decode(upload.data, {useTArray: true, tolerantDecoding: false,
            maxResolutionInMP: 16, maxMemoryUsageInMB: 64})
    } catch {
        throw new PhotoValidationError('The selected file is not a valid JPG image.')
    }
    const customer = await persistence.getCustomerInformation(customerId)
    if (!customer) { throw new PhotoValidationError('Your customer record could not be found.', 404) }
    const filename = await savePhotoFile(upload.data)
    let replaced
    try {
        replaced = await persistence.replacePickupPhoto(customerId, customer.pickupPhoto || null, filename)
    } catch (error) {
        await removePhotoFile(filename)
        throw error
    }
    if (!replaced) {
        await removePhotoFile(filename)
        throw new PhotoValidationError('Your image changed during this upload. Refresh the page and try again.', 409)
    }
    if (customer.pickupPhoto) {
        await removePhotoFile(customer.pickupPhoto)
    }
    return filename
}

/** Check image ownership before reading any image bytes from disk. */
export async function getPickupPhoto(customerId, session) {
    if (!session || (session.role !== 'staff' && session.userId !== customerId)) {
        return {status: 403, bytes: null}
    }
    const customer = await persistence.getCustomerInformation(customerId)
    if (!customer?.pickupPhoto) { return {status: 404, bytes: null} }
    const bytes = await readPhotoFile(customer.pickupPhoto)
    return {status: bytes ? 200 : 404, bytes}
}

/** Read the laundry service list. @returns {Promise<object[]>} All services. */
export async function getServices() {
    return persistence.getServices()
}

/**
 * Read a service by its MongoDB identifier.
 * @param {string} serviceId The service _id.
 * @returns {Promise<object|null>} The service, or null.
 */
export async function getService(serviceId) {
    return persistence.getService(serviceId)
}

/** Round a QAR amount. @param {number} amount Unrounded amount. @returns {number} Two-decimal amount. */
function money(amount) {
    return Math.round((amount + Number.EPSILON) * 100) / 100
}

/**
 * Read a nonnegative pricing setting.
 * @param {string} name The environment setting.
 * @param {number} fallback Its default value.
 * @returns {number} A validated setting.
 */
function priceSetting(name, fallback) {
    const raw = process.env[name]
    const value = raw === undefined || raw.trim() === '' ? fallback : Number(raw)
    if (!Number.isFinite(value) || value < 0) {
        throw new Error(`${name} must be a nonnegative number.`)
    }
    return value
}

/**
 * Apply the minimum charge once, followed by the delivery rule from Assignment 3.
 * @param {number} subTotal The service subtotal before charges.
 * @returns {object} Subtotal, minimum adjustment, delivery and final total.
 */
export function calculateCharges(subTotal) {
    if (!Number.isFinite(subTotal) || subTotal < 0) {
        throw new Error('The service subtotal must be a nonnegative number.')
    }
    const minimum = priceSetting('MINIMUM_ORDER_CHARGE', 25)
    const threshold = priceSetting('FREE_DELIVERY_THRESHOLD', 50)
    const fee = priceSetting('DELIVERY_CHARGE', 10)
    const minimumAdjustment = money(Math.max(0, minimum - subTotal))
    const chargedSubtotal = money(subTotal + minimumAdjustment)
    const delivery = chargedSubtotal > threshold ? 0 : fee
    return {subTotal: money(subTotal), minimumAdjustment, delivery, total: money(chargedSubtotal + delivery)}
}

/**
 * Validate quantities and calculate order prices from database services.
 * @param {object[]} items Items with a serviceId and quantity.
 * @param {boolean} useStoredPrices Use saved item prices only when reading an existing invoice.
 * @returns {Promise<object>} Normalized items, invoice lines and totals.
 */
export async function priceOrder(items, useStoredPrices = false) {
    if (!Array.isArray(items) || items.length === 0 || items.length > 100) {
        throw new OrderValidationError('An order must contain between 1 and 100 service items.')
    }
    const normalized = []
    const serviceItems = []
    let subTotal = 0
    for (const item of items) {
        if (!item || typeof item.serviceId !== 'string') {
            throw new OrderValidationError('Each order item must identify a service.')
        }
        const service = await persistence.getService(item.serviceId)
        const quantity = typeof item.quantity === 'number' || typeof item.quantity === 'string'
            ? Number(item.quantity) : NaN
        if (!service) {
            throw new OrderValidationError('A selected service does not exist.')
        }
        if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 10000 ||
            (service.unit === 'item' && !Number.isInteger(quantity))) {
            throw new OrderValidationError('Enter a positive quantity; individual items must be whole numbers.')
        }
        if (!Number.isFinite(service.price) || service.price < 0) {
            throw new OrderValidationError('A selected service has an invalid price.')
        }
        const price = useStoredPrices && Number.isFinite(item.unitPrice) && item.unitPrice >= 0
            ? item.unitPrice : service.price
        const name = useStoredPrices && typeof item.serviceName === 'string' ? item.serviceName : service.name
        const lineTotal = money(price * quantity)
        normalized.push({serviceId: service._id, quantity, unitPrice: price, serviceName: name})
        serviceItems.push({service: name, quantity, price, lineTotal})
        subTotal += lineTotal
    }
    return {items: normalized, serviceItems, ...calculateCharges(money(subTotal))}
}

/**
 * Prepare an order summary, preserving an existing stored total.
 * @param {object} order An order from persistence.
 * @returns {Promise<object>} The identifier, date, status and total.
 */
async function orderSummary(order) {
    const total = Number.isFinite(order.total) && order.total >= 0
        ? order.total : (await priceOrder(order.items, true)).total
    return {_id: order._id, orderDate: order.orderDate, status: order.status, total,
        invoiceEmail: order.invoiceEmail, invoiceFile: order.invoiceFile,
        emailFailed: order.invoiceEmail?.state === 'failed',
        invoiceError: order.invoiceError}
}

/**
 * Read a customer and that customer's own order summaries.
 * @param {string} customerId The MongoDB customer identifier.
 * @returns {Promise<object|null>} Details and orders, or null.
 */
export async function getCustomerInformation(customerId) {
    const customer = await persistence.getCustomerInformation(customerId)
    if (!customer) {
        return null
    }
    const orders = await persistence.getCustomerOrders(customer._id)
    const summaries = []
    for (const order of orders) {
        summaries.push(await orderSummary(order))
    }
    return {...customer, orders: summaries}
}

/**
 * Search by a local or +974 Qatar phone number.
 * @param {string} phone The entered phone number.
 * @returns {Promise<object|null>} Customer details and orders, or null.
 */
export async function findCustomerByPhone(phone) {
    if (typeof phone !== 'string' || !/^[+\d\s().-]+$/.test(phone)) {
        return null
    }
    let digits = phone.replace(/\D/g, '')
    if (digits.length === 11 && digits.startsWith('974')) {
        digits = digits.slice(3)
    }
    const customer = await persistence.findCustomerByPhone(digits)
    return customer ? getCustomerInformation(customer._id) : null
}

/**
 * Read one order.
 * @param {string} orderId The MongoDB order identifier.
 * @returns {Promise<object|null>} The order, if any.
 */
export async function getOrderDetails(orderId) {
    return persistence.getOrderDetails(orderId)
}

/**
 * Return permitted forward statuses using the previous assignment's rule.
 * @param {string} currentStatus The current status.
 * @returns {string[]} Valid later statuses.
 */
export function getNextStatuses(currentStatus) {
    const statuses = ['Received', 'Washing', 'Ready', 'Delivered']
    const position = statuses.indexOf(currentStatus)
    return position < 0 ? [] : statuses.slice(position + 1)
}

/**
 * Advance an existing order, rejecting invalid IDs, statuses and stale writes.
 * @param {string} orderId The MongoDB order identifier.
 * @param {string} newStatus The requested status.
 * @returns {Promise<boolean>} Whether the update succeeded.
 */
export async function updateOrderStatus(orderId, newStatus) {
    const order = await persistence.getOrderDetails(orderId)
    if (!order || !getNextStatuses(order.status).includes(newStatus)) {
        return false
    }
    const shouldEmail = order.status === 'Washing' && newStatus === 'Ready'
    const fields = newStatus === 'Ready' ? {invoiceEmail: {
        state: shouldEmail ? 'sending' : 'not-required', attemptedAt: new Date()
    }} : {}
    const updated = await persistence.updateOrderStatus(order._id, order.status, newStatus, fields)
    if (updated && newStatus === 'Ready') {
        await processReadyInvoice(order._id, shouldEmail)
    }
    return updated
}

/** Generate every Ready invoice; send only for the required Washing to Ready transition. */
async function processReadyInvoice(orderId, shouldEmail) {
    try {
        const generated = await generateAndSaveInvoicePdf(orderId)
        if (!generated) { throw new Error('The invoice order could not be found.') }
        await persistence.recordInvoiceResult(orderId, {
            invoiceFile: generated.filename, basicInvoiceFile: generated.basicFilename, invoiceError: null
        })
        if (shouldEmail) {
            const result = await sendInvoiceEmail(generated.invoice, generated.bytes)
            await persistence.recordInvoiceResult(orderId, {invoiceEmail: {
                state: 'sent', sentAt: new Date(), messageId: result.messageId, previewUrl: result.previewUrl
            }})
        }
    } catch (error) {
        // Keep the actual laundry status and expose a clear retry path instead of claiming success.
        console.error('Invoice processing failed for order', orderId, error.code || error.name)
        await persistence.recordInvoiceResult(orderId, {
            invoiceError: 'Invoice processing failed. Check SMTP settings and use Retry invoice email.',
            invoiceEmail: {state: 'failed', failedAt: new Date()}
        })
    }
}

/** Retry only a failed Ready-order invoice; a successful notice is never resent here. */
export async function retryInvoiceEmail(orderId) {
    if (!await persistence.claimInvoiceRetry(orderId)) { return false }
    await processReadyInvoice(orderId, true)
    return true
}

/** Authorize an invoice using a trusted session identity, then return its PDF bytes. */
export async function getInvoicePdfForUser(orderId, session) {
    const order = await persistence.getOrderDetails(orderId)
    if (!order || !session || (session.role !== 'staff' && order.customerId !== session.userId)) {
        return null
    }
    const invoice = await generateInvoice(orderId)
    return {bytes: await renderInvoicePdf(invoice), orderId: order._id}
}

/**
 * Save an order for an existing customer, using server-calculated prices.
 * @param {string} customerId The customer's MongoDB identifier.
 * @param {object[]} orderItems Selected services and quantities.
 * @returns {Promise<object|null>} The saved order, or null for a missing customer.
 */
export async function createNewOrder(customerId, orderItems) {
    if (!await persistence.getCustomerInformation(customerId)) {
        return null
    }
    const priced = await priceOrder(orderItems)
    return persistence.createOrder({
        customerId,
        orderDate: new Date().toISOString().slice(0, 10),
        status: 'Received',
        items: priced.items,
        subTotal: priced.subTotal,
        minimumAdjustment: priced.minimumAdjustment,
        delivery: priced.delivery,
        total: priced.total
    })
}

/**
 * Prepare an invoice, retaining stored totals where available.
 * @param {string} orderId The MongoDB order identifier.
 * @returns {Promise<object|null>} An invoice, or null.
 */
export async function generateInvoice(orderId) {
    const order = await persistence.getOrderDetails(orderId)
    if (!order) {
        return null
    }
    const customer = await persistence.getCustomerInformation(order.customerId)
    const priced = await priceOrder(order.items, true)
    return {
        order: order._id,
        date: order.orderDate,
        status: order.status,
        customer: customer?.name || 'Customer unavailable',
        customerId: order.customerId,
        customerEmail: customer?.email || '',
        customerPhone: customer?.phone || '',
        customerAddress: customer?.address || '',
        serviceItems: priced.serviceItems,
        subTotal: order.subTotal ?? priced.subTotal,
        minimumAdjustment: order.minimumAdjustment ?? priced.minimumAdjustment,
        delivery: order.delivery ?? priced.delivery,
        total: order.total ?? priced.total
    }
}

/** Generate and privately save both PDF formats using the same MongoDB-backed invoice values. */
export async function generateAndSaveInvoicePdf(orderId) {
    const invoice = await generateInvoice(orderId)
    if (!invoice) { return null }
    const bytes = await renderInvoicePdf(invoice)
    const basicBytes = await renderBasicInvoicePdf(invoice)
    const filename = await saveInvoiceFile(invoice.order, bytes)
    const basicFilename = await saveInvoiceFile(invoice.order, basicBytes, 'basic')
    return {invoice, bytes, filename, basicBytes, basicFilename}
}

/** Join all order summaries with customer names. @returns {Promise<object[]>} Staff order summaries. */
export async function getOrderSummaries() {
    const [orders, customers] = await Promise.all([persistence.getOrders(), persistence.getCustomers()])
    const names = new Map()
    for (const customer of customers) {
        names.set(customer._id, customer.name)
    }
    const summaries = []
    for (const order of orders) {
        summaries.push({...await orderSummary(order),
            customerId: order.customerId, customerName: names.get(order.customerId) || 'Customer unavailable'})
    }
    return summaries
}

/**
 * Authenticate against both customer and staff collections without revealing account type on failure.
 * @param {string} email The submitted email.
 * @param {string} password The submitted plain text coursework password.
 * @returns {Promise<object|null>} A safe user identity, or null.
 */
export async function authenticateUser(email, password) {
    if (typeof email !== 'string' || typeof password !== 'string' ||
        !email.trim() || email.length > 254 || !password || password.length > 128) {
        return null
    }
    const normalizedEmail = email.trim().toLowerCase()
    const [customer, staff] = await Promise.all([
        persistence.getUserByEmail('customer', normalizedEmail),
        persistence.getUserByEmail('staff', normalizedEmail)
    ])
    // The same email in both collections is ambiguous and must not select a role silently.
    if (Boolean(customer) === Boolean(staff)) {
        return null
    }
    const account = staff || customer
    if (typeof account.password !== 'string' || account.password !== password) {
        return null
    }
    return {_id: account._id, email: account.email, role: staff ? 'staff' : 'customer'}
}

/**
 * Start an independent session with an initial ten-minute inactivity deadline.
 * @param {object} user An authenticated user identity.
 * @returns {Promise<object>} The persisted session without any password.
 */
export async function startSession(user) {
    const now = new Date()
    return persistence.createSession({
        token: randomBytes(32).toString('hex'),
        csrfToken: randomBytes(32).toString('hex'),
        userId: user._id,
        role: user.role,
        createdAt: now,
        expiresAt: new Date(now.getTime() + SESSION_DURATION_MS)
    })
}

/**
 * Renew a nonexpired session to ten minutes after this request.
 * The database filter prevents expired sessions from being revived before TTL cleanup.
 * @param {string} token A cookie token.
 * @returns {Promise<object|null>} A current session, or null.
 */
export async function getSession(token) {
    if (typeof token !== 'string' || !/^[a-f\d]{64}$/.test(token)) {
        return null
    }
    const now = new Date()
    return persistence.getSession(token, now, new Date(now.getTime() + SESSION_DURATION_MS))
}

/**
 * Verify that the account behind a session still exists.
 * @param {object} session The request's session.
 * @returns {Promise<object|null>} The current account without a password.
 */
export async function getSessionUser(session) {
    return persistence.getUserById(session.role, session.userId)
}

/**
 * Delete a valid session token on logout or account removal.
 * @param {string} token A cookie token.
 * @returns {Promise<void>}
 */
export async function endSession(token) {
    if (typeof token === 'string' && /^[a-f\d]{64}$/.test(token)) {
        await persistence.deleteSession(token)
    }
}
