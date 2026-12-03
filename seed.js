import dotenv from 'dotenv'
import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {connectDatabase, closeDatabase, ensureIndexes} from './persistence.js'
import {setupUserAccounts} from './setup_users.js'
import {calculateCharges} from './business.js'
import {readPhotoFile} from './file_storage.js'

dotenv.config({quiet: true})

/**
 * Add reproducible demonstration data to an empty database without deleting anything.
 * @param {import('mongodb').Db} db An empty demonstration database.
 * @returns {Promise<object>} The number of inserted customers, services and orders.
 */
export async function seedDatabase(db) {
    for (const name of ['customers', 'services', 'orders', 'staff_users', 'sessions', '_maintenance']) {
        if (await db.collection(name).countDocuments() > 0) {
            throw new Error('Seed refused: the database is not empty. Use a separate empty database for demonstration data.')
        }
    }
    const customers = JSON.parse(await readFile(new URL('./customers.json', import.meta.url), 'utf8'))
    const services = [
        {name: 'Wash and Fold', price: 8, unit: 'kg'},
        {name: 'Dry Cleaning - Shirt', price: 12, unit: 'item'},
        {name: 'Dry Cleaning - Trousers', price: 15, unit: 'item'},
        {name: 'Thobe Cleaning', price: 18, unit: 'item'},
        {name: 'Abaya Cleaning', price: 20, unit: 'item'}
    ]
    const insertedCustomers = await db.collection('customers').insertMany(customers)
    const insertedServices = await db.collection('services').insertMany(services)
    const examples = [
        [0, 0, 6, 'Received', 1], [0, 1, 3, 'Washing', 3], [0, 3, 4, 'Delivered', 10],
        [1, 2, 4, 'Ready', 2], [1, 4, 2, 'Delivered', 7],
        [2, 0, 8, 'Washing', 4], [3, 3, 2, 'Received', 0]
    ]
    const orders = []
    for (const [customer, service, quantity, status, daysAgo] of examples) {
        orders.push({
            customerId: insertedCustomers.insertedIds[customer],
            orderDate: new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10),
            status,
            items: [{serviceId: insertedServices.insertedIds[service], quantity}],
            ...calculateCharges(services[service].price * quantity)
        })
    }
    await db.collection('orders').insertMany(orders)
    await setupUserAccounts(db)
    // Link the included demonstration upload only if its server-stored file is present.
    try {
        const photo = JSON.parse(await readFile(new URL('./photos/demo.json', import.meta.url), 'utf8'))
        if (await readPhotoFile(photo.filename)) {
            await db.collection('customers').updateOne({email: photo.email}, {$set: {pickupPhoto: photo.filename}})
        }
    } catch (error) {
        if (error.code !== 'ENOENT') { throw error }
    }
    return {customers: customers.length, services: services.length, orders: orders.length}
}

/** Create an explicitly requested fresh demonstration database. @returns {Promise<void>} */
async function main() {
    try {
        console.log('Demonstration records created:', await seedDatabase(await connectDatabase()))
        await ensureIndexes()
    } catch (error) {
        console.error('Seed stopped:', error.message)
        process.exitCode = 1
    } finally {
        await closeDatabase()
    }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    await main()
}
