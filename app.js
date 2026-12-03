import express from 'express'
import * as business from './business.js'
import {engine} from 'express-handlebars'
import dotenv from 'dotenv'
import fileUpload from 'express-fileupload'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {ensureIndexes, closeDatabase} from './persistence.js'
import {loadSession, requireLogin, requireCustomer, requireStaff, requireFormToken, setSessionCookie, clearSessionCookie} from './session.js'

dotenv.config({quiet: true})

/** Select the landing page for an authenticated role. @param {string} role Account role. @returns {string} Local route. */
function dashboardPath(role) {
    return role === 'customer' ? '/customer-dashboard' : '/staff-dashboard'
}

/**
 * Prepare service rows and retain safe submitted quantities when redisplaying a form.
 * @param {object[]} services Database services.
 * @param {object} values Submitted form values, if any.
 * @returns {object[]} Rows for the order form.
 */
function orderFormServices(services, values = {}) {
    const rows = []
    for (const service of services) {
        rows.push({
            ...service,
            step: service.unit === 'item' ? '1' : '0.01',
            quantity: typeof values[`quantity_${service._id}`] === 'string' ? values[`quantity_${service._id}`] : ''
        })
    }
    return rows
}

/**
 * Build the Express application without opening a port, so it can be tested independently.
 * @returns {import('express').Express} The configured application.
 */
export function createApp() {
    const app = express()
    const directory = dirname(fileURLToPath(import.meta.url))
    app.disable('x-powered-by')
    if (process.env.TRUST_PROXY === '1') {
        app.set('trust proxy', 1)
    }
    app.engine('handlebars', engine({helpers: {
        money: amount => Number(amount).toFixed(2),
        statusClass: status => String(status).toLowerCase()
    }}))
    app.set('view engine', 'handlebars')
    app.set('views', join(directory, 'views'))
    app.use(express.static(join(directory, 'public')))
    app.use(express.urlencoded({extended: false, limit: '20kb'}))
    app.use(loadSession)

    app.get('/', (req, res) => {
        if (req.session) {
            res.redirect(dashboardPath(req.session.role))
        } else {
            res.render('welcome', {title: 'Laundry Service'})
        }
    })

    app.get('/login', (req, res) => {
        if (req.session) {
            res.redirect(dashboardPath(req.session.role))
        } else {
            res.render('login', {title: 'Login'})
        }
    })

    app.post('/login', async (req, res) => {
        if (req.session) {
            res.redirect(dashboardPath(req.session.role))
            return
        }
        const user = await business.authenticateUser(req.body?.email, req.body?.password)
        if (!user) {
            res.status(401).render('login', {
                title: 'Login', error: 'Invalid email address or password.',
                email: typeof req.body?.email === 'string' ? req.body.email : ''
            })
            return
        }
        const session = await business.startSession(user)
        setSessionCookie(res, session.token)
        res.redirect(dashboardPath(user.role))
    })

    app.get('/dashboard', requireLogin, (req, res) => {
        res.redirect(dashboardPath(req.session.role))
    })

    app.get('/customer-dashboard', requireCustomer, async (req, res) => {
        // Ownership comes only from the MongoDB session, never a query or form field.
        const customer = await business.getCustomerInformation(req.session.userId)
        if (!customer) {
            res.status(404).render('error', {title: 'Customer unavailable', message: 'Your customer account could not be found.'})
            return
        }
        res.render('customer_dashboard', {title: 'Your Orders', customer, orders: customer.orders,
            photoUpdated: req.query.photo === 'updated'})
    })

    const uploadPhoto = fileUpload({
        // Read one extra byte so an exactly-2-MB file is accepted by Busboy's inclusive limit event.
        limits: {fileSize: 2 * 1024 * 1024 + 1, files: 1, fields: 8, fieldSize: 2048, parts: 10},
        abortOnLimit: false, useTempFiles: false, parseNested: false
    })
    app.post('/customer/pickup-photo', requireCustomer, uploadPhoto, requireFormToken, async (req, res) => {
        try {
            await business.replacePickupPhoto(req.session.userId, req.files?.pickupPhoto)
            res.redirect('/customer-dashboard?photo=updated')
        } catch (error) {
            if (!(error instanceof business.PhotoValidationError)) { throw error }
            const customer = await business.getCustomerInformation(req.session.userId)
            res.status(error.status).render('customer_dashboard', {
                title: 'Your Orders', customer, orders: customer?.orders || [], photoError: error.message
            })
        }
    })

    // Do not mount photos/ with express.static: every image request checks the live session.
    app.get('/pickup-photo/:customerId', requireLogin, async (req, res) => {
        const photo = await business.getPickupPhoto(req.params.customerId, req.session)
        if (!photo.bytes) {
            res.status(photo.status).render('error', {
                title: photo.status === 403 ? 'Access denied' : 'Image unavailable',
                message: photo.status === 403 ? 'You may only view your own pickup-location image.' : 'No pickup-location image is available.'
            })
            return
        }
        res.set('Content-Type', 'image/jpeg')
        res.set('Cache-Control', 'private, no-store')
        res.set('X-Content-Type-Options', 'nosniff')
        res.send(photo.bytes)
    })

    app.get('/session', requireLogin, (req, res) => {
        res.render('session', {title: 'Session', role: req.session.role})
    })

    app.all('/logout', async (req, res) => {
        if (req.session) {
            await business.endSession(req.session.token)
        }
        clearSessionCookie(res)
        res.redirect('/login')
    })

    app.get('/services', async (req, res) => {
        res.render('service_list', {title: 'Service List', services: await business.getServices()})
    })

    app.get('/customer', requireStaff, (req, res) => {
        res.render('find_customer', {title: 'Find Customer'})
    })

    app.get('/find-results', requireStaff, async (req, res) => {
        const phone = typeof req.query.phone === 'string' ? req.query.phone : ''
        const customerDetails = await business.findCustomerByPhone(phone)
        res.render('customer_find_result', {title: 'Search Results', customerDetails, phone})
    })

    app.get('/staff-dashboard', requireStaff, async (req, res) => {
        res.render('order_table', {
            title: 'All Orders', orders: await business.getOrderSummaries(), updated: req.query.updated === '1'
        })
    })

    app.get('/orders', requireStaff, (req, res) => {
        res.redirect('/staff-dashboard')
    })

    app.get('/update-status', requireStaff, async (req, res) => {
        const orderId = typeof req.query.order === 'string' ? req.query.order : ''
        const order = await business.getOrderDetails(orderId)
        if (!order) {
            res.status(404).render('error', {title: 'Order not found', message: 'The requested order does not exist.'})
            return
        }
        const customer = await business.getCustomerInformation(order.customerId)
        res.render('update_status_form', {title: 'Update Order', order, customer, statuses: business.getNextStatuses(order.status)})
    })

    app.post('/update-status', requireStaff, requireFormToken, async (req, res) => {
        const order = await business.getOrderDetails(req.body?.orderId)
        if (!order) {
            res.status(404).render('error', {title: 'Order not found', message: 'The requested order does not exist.'})
            return
        }
        const statuses = business.getNextStatuses(order.status)
        if (req.body.currentStatus !== order.status) {
            res.status(409).render('update_status_form', {
                title: 'Update Order', order, statuses, error: 'This order changed after the form opened. Check its current status and try again.'
            })
        } else if (!statuses.includes(req.body.newState)) {
            res.status(400).render('update_status_form', {
                title: 'Update Order', order, statuses, error: 'Choose a later status from the list.'
            })
        } else if (!await business.updateOrderStatus(order._id, req.body.newState)) {
            res.status(409).render('error', {title: 'Update unsuccessful', message: 'The order changed during the update. Please reopen it.'})
        } else {
            res.redirect('/staff-dashboard?updated=1')
        }
    })

    /** Select a customer from the session for self-service; staff use the selected customer. */
    function selectedCustomerId(req) {
        if (req.session.role === 'customer') {
            return req.session.userId
        }
        return req.method === 'POST' ? req.body.customerId : req.query.customerId
    }

    /** Display the shared order form for the selected, authorized customer. */
    async function showOrderForm(req, res) {
        const customer = await business.getCustomerInformation(selectedCustomerId(req))
        if (!customer) {
            res.status(404).render('error', {title: 'Customer not found', message: 'Search for an existing customer before creating an order.'})
            return
        }
        res.render('new_order', {
            title: 'Create Order', customer, services: orderFormServices(await business.getServices()),
            formAction: req.path
        })
    }

    /** Validate quantities and create an order with prices calculated in the business layer. */
    async function saveOrderForm(req, res) {
        const customer = await business.getCustomerInformation(selectedCustomerId(req))
        if (!customer) {
            res.status(404).render('error', {title: 'Customer not found', message: 'The selected customer does not exist.'})
            return
        }
        const services = await business.getServices()
        try {
            const items = []
            for (const service of services) {
                const raw = req.body[`quantity_${service._id}`]
                if (raw === undefined || raw === '') {
                    continue
                }
                if (typeof raw !== 'string') {
                    throw new business.OrderValidationError('Enter one quantity per service.')
                }
                const quantity = Number(raw)
                if (quantity !== 0) {
                    items.push({serviceId: service._id, quantity})
                }
            }
            const order = await business.createNewOrder(customer._id, items)
            if (!order) {
                res.status(404).render('error', {title: 'Customer not found', message: 'The customer was removed before the order could be saved.'})
                return
            }
            const invoicePath = req.session.role === 'customer' ? '/customer/invoice' : '/invoice'
            res.redirect(`${invoicePath}?order=${order._id}&created=1`)
        } catch (error) {
            if (!(error instanceof business.OrderValidationError)) {
                throw error
            }
            res.status(400).render('new_order', {
                title: 'Create Order', customer, error: error.message,
                services: orderFormServices(services, req.body), formAction: req.path
            })
        }
    }

    app.get('/new-order', requireStaff, showOrderForm)
    app.post('/new-order', requireStaff, requireFormToken, saveOrderForm)
    app.get('/customer/new-order', requireCustomer, showOrderForm)
    app.post('/customer/new-order', requireCustomer, requireFormToken, saveOrderForm)

    app.get('/customer/invoice', requireCustomer, async (req, res) => {
        const order = await business.getOrderDetails(req.query.order)
        if (!order || order.customerId !== req.session.userId) {
            res.status(404).render('error', {title: 'Order not found', message: 'This order is not available in your account.'})
            return
        }
        const invoice = await business.generateInvoice(order._id)
        res.render('invoice', {title: 'Order Invoice', invoice, created: req.query.created === '1'})
    })

    app.get('/invoice', requireStaff, async (req, res) => {
        const invoice = await business.generateInvoice(req.query.order)
        if (!invoice) {
            res.status(404).render('error', {title: 'Order not found', message: 'The requested invoice does not exist.'})
            return
        }
        res.render('invoice', {title: 'Order Invoice', invoice, created: req.query.created === '1'})
    })

    app.get('/invoice.pdf', requireLogin, async (req, res) => {
        const invoice = await business.getInvoicePdfForUser(req.query.order, req.session)
        if (!invoice) {
            res.status(404).render('error', {title: 'Invoice unavailable', message: 'This invoice is not available in your account.'})
            return
        }
        res.set('Content-Type', 'application/pdf')
        res.set('Content-Disposition', `inline; filename="invoice-${invoice.orderId}.pdf"`)
        res.set('X-Content-Type-Options', 'nosniff')
        res.send(Buffer.from(invoice.bytes))
    })

    app.post('/retry-invoice', requireStaff, requireFormToken, async (req, res) => {
        if (!await business.retryInvoiceEmail(req.body.orderId)) {
            res.status(409).render('error', {title: 'Retry unavailable', message: 'Only a failed Ready-order invoice can be retried.'})
            return
        }
        res.redirect('/staff-dashboard?updated=1')
    })

    app.use((req, res) => {
        res.status(404).render('error', {title: 'Page not found', message: 'The requested page does not exist.'})
    })

    app.use((error, req, res, next) => {
        if (res.headersSent) {
            next(error)
            return
        }
        const status = error.status >= 400 && error.status <= 599 ? error.status : 500
        if (status >= 500) {
            console.error('Request failed:', error.message)
        }
        res.status(status).render('error', {
            title: status >= 500 ? 'Server error' : 'Invalid request',
            message: status >= 500 ? 'The request could not be completed. Please try again.' : 'Please check your request and try again.'
        })
    })
    return app
}

/** Open the configured HTTP port after MongoDB is ready. @returns {Promise<import('node:http').Server>} */
export async function startServer() {
    const port = Number(process.env.PORT || 8000)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('PORT must be an integer between 1 and 65535.')
    }
    await ensureIndexes()
    const app = createApp()
    const server = await new Promise((resolveServer, reject) => {
        const listener = app.listen(port, () => resolveServer(listener))
        listener.once('error', reject)
    })
    console.log(`Laundry application running at http://localhost:${port}`)
    return server
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const server = await startServer()
        const shutdown = () => server.close(async () => {
            await closeDatabase()
            process.exitCode = 0
        })
        process.once('SIGINT', shutdown)
        process.once('SIGTERM', shutdown)
    } catch (error) {
        console.error('Startup failed:', error.message)
        await closeDatabase()
        process.exitCode = 1
    }
}
