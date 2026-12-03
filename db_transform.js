import dotenv from 'dotenv'
import {BSON, ObjectId} from 'mongodb'
import {mkdir, writeFile} from 'node:fs/promises'
import {resolve, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'
import {connectDatabase, closeDatabase} from './persistence.js'

dotenv.config({quiet: true})

/**
 * Build an unambiguous map from old identifiers and current _id values.
 * @param {object[]} documents Original collection documents.
 * @param {string} legacyField The old primary identifier field.
 * @returns {Map<string, ObjectId>} Aliases mapped to existing MongoDB identifiers.
 */
function identifierMap(documents, legacyField) {
    const result = new Map()
    for (const document of documents) {
        if (!(document._id instanceof ObjectId)) {
            throw new Error(`${legacyField}: every existing _id must be a MongoDB ObjectId.`)
        }
        for (const value of [document._id, document[legacyField], document.id]) {
            if (value === undefined || value === null) {
                continue
            }
            const key = String(value)
            if (result.has(key) && !result.get(key).equals(document._id)) {
                throw new Error(`${legacyField}: duplicate or ambiguous legacy identifier ${key}.`)
            }
            result.set(key, document._id)
        }
    }
    return result
}

/**
 * Resolve a legacy reference, refusing to silently lose an order link.
 * @param {Map<string, ObjectId>} identifiers Valid identifier aliases.
 * @param {*} value The stored reference.
 * @param {string} description Context for an error message.
 * @returns {ObjectId} The referenced document's unchanged _id.
 */
function resolveReference(identifiers, value, description) {
    const id = identifiers.get(String(value))
    if (!id) {
        throw new Error(`Cannot convert ${description}: reference ${String(value)} was not found.`)
    }
    return id
}

/**
 * Convert Assignment 3 identifiers exactly once, after validation and a local backup.
 * Stop the web and console applications before calling this maintenance utility.
 * @param {import('mongodb').Db} db The existing Assignment 3 database.
 * @param {string} backupRoot The local parent directory for the backup.
 * @returns {Promise<object>} The backup path and counts of preserved records.
 */
export async function transformDatabase(db, backupRoot = 'backups') {
    const markerId = 'assignment4-objectid-conversion'
    const maintenance = db.collection('_maintenance')
    if (await maintenance.findOne({_id: markerId})) {
        throw new Error('This conversion has already started or completed. It must not be run again.')
    }
    const names = ['customers', 'services', 'orders']
    const customers = await db.collection('customers').find().toArray()
    const services = await db.collection('services').find().toArray()
    const orders = await db.collection('orders').find().toArray()
    if (customers.length === 0 || services.length === 0) {
        throw new Error('No Assignment 3 data was found. Use npm run seed only for a fresh demonstration database.')
    }
    let hasLegacy = false
    for (const [documents, field] of [[customers, 'customerId'], [services, 'serviceId'], [orders, 'orderId']]) {
        for (const document of documents) {
            if (field in document || 'id' in document) {
                hasLegacy = true
            }
        }
    }
    if (!hasLegacy) {
        throw new Error('No legacy primary identifiers remain; this database does not need conversion.')
    }
    const customerIds = identifierMap(customers, 'customerId')
    const serviceIds = identifierMap(services, 'serviceId')
    identifierMap(orders, 'orderId')
    const convertedOrders = []
    for (const order of orders) {
        if (!Array.isArray(order.items) || order.items.length === 0) {
            throw new Error(`Order ${order._id} has no valid item list. Correct it before conversion.`)
        }
        const items = []
        for (const item of order.items) {
            items.push({...item,
                serviceId: resolveReference(serviceIds, item.serviceId, `service for order ${order._id}`)})
        }
        convertedOrders.push({
            ...order,
            customerId: resolveReference(customerIds, order.customerId, `customer for order ${order._id}`),
            items
        })
    }
    const originalIndexes = {}
    for (const name of names) {
        const exists = await db.listCollections({name}).hasNext()
        originalIndexes[name] = exists ? await db.collection(name).indexes() : []
    }

    // Acquiring the marker also prevents two maintenance processes from running together.
    await maintenance.insertOne({_id: markerId, state: 'started', startedAt: new Date()})
    let backupPath
    try {
        backupPath = resolve(backupRoot, `assignment4-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`)
        await mkdir(backupPath, {recursive: true, mode: 0o700})
        const snapshots = {customers, services, orders}
        for (const name of names) {
            await writeFile(join(backupPath, `${name}.json`),
                BSON.EJSON.stringify(snapshots[name], null, 2, {relaxed: false}), {flag: 'wx', mode: 0o600})
        }
        await writeFile(join(backupPath, 'indexes.json'),
            BSON.EJSON.stringify(originalIndexes, null, 2, {relaxed: false}), {flag: 'wx', mode: 0o600})
        await maintenance.updateOne({_id: markerId}, {$set: {backupPath}})

        // Unique indexes on removed fields must be dropped before unsetting those fields.
        const removed = {customers: ['id', 'customerId'], services: ['id', 'serviceId'], orders: ['id', 'orderId']}
        for (const name of names) {
            for (const index of originalIndexes[name]) {
                let usesRemovedField = false
                for (const field of Object.keys(index.key)) {
                    if (removed[name].includes(field)) {
                        usesRemovedField = true
                    }
                }
                if (usesRemovedField) {
                    await db.collection(name).dropIndex(index.name)
                }
            }
        }
        if (convertedOrders.length > 0) {
            const changes = []
            for (const order of convertedOrders) {
                changes.push({updateOne: {
                    filter: {_id: order._id},
                    update: {$set: {customerId: order.customerId, items: order.items}, $unset: {id: '', orderId: ''}}
                }})
            }
            await db.collection('orders').bulkWrite(changes)
        }
        await db.collection('customers').updateMany({}, {$unset: {id: '', customerId: ''}})
        await db.collection('services').updateMany({}, {$unset: {id: '', serviceId: ''}})
        await db.collection('customers').createIndex({phone: 1})
        await db.collection('orders').createIndex({customerId: 1})
        await db.collection('orders').createIndex({'items.serviceId': 1})

        const counts = {customers: customers.length, services: services.length, orders: orders.length}
        for (const name of names) {
            const oldFields = []
            for (const field of removed[name]) {
                oldFields.push({[field]: {$exists: true}})
            }
            const remaining = await db.collection(name).countDocuments({$or: oldFields})
            if (remaining || await db.collection(name).countDocuments() !== counts[name]) {
                throw new Error(`Post-conversion verification failed for ${name}. Keep the backup for recovery.`)
            }
        }
        for (const order of await db.collection('orders').find().toArray()) {
            if (!(order.customerId instanceof ObjectId)) {
                throw new Error('Post-conversion reference verification failed. Keep the backup for recovery.')
            }
            for (const item of order.items) {
                if (!(item.serviceId instanceof ObjectId)) {
                    throw new Error('Post-conversion reference verification failed. Keep the backup for recovery.')
                }
            }
        }
        await maintenance.updateOne({_id: markerId}, {$set: {state: 'completed', completedAt: new Date(), counts}})
        return {backupPath, counts}
    } catch (error) {
        await maintenance.updateOne({_id: markerId}, {$set: {state: 'failed', backupPath: backupPath || null}})
        throw error
    }
}

/** Run the explicit, one-time database conversion command. @returns {Promise<void>} */
async function main() {
    try {
        const result = await transformDatabase(await connectDatabase())
        console.log('Database conversion completed:', result.counts)
        console.log('Backup directory:', result.backupPath)
    } catch (error) {
        console.error('Conversion stopped:', error.message)
        process.exitCode = 1
    } finally {
        await closeDatabase()
    }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    await main()
}
