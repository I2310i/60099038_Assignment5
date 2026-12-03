import dotenv from 'dotenv'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {connectDatabase, closeDatabase, ensureIndexes} from './persistence.js'

dotenv.config({quiet: true})

/**
 * Normalize customer emails, fill missing coursework passwords and add the demonstration staff user.
 * Existing nonempty passwords are preserved. This is an explicit setup command, not startup code.
 * @param {import('mongodb').Db} db The configured database.
 * @returns {Promise<number>} The number of customer accounts inspected.
 */
export async function setupUserAccounts(db) {
    const customers = await db.collection('customers').find().toArray()
    if (customers.length === 0) {
        throw new Error('No customers exist. Seed a demonstration database or convert the Assignment 3 data first.')
    }
    const seen = new Set()
    const staffEmail = 'staff@laundry.example'
    for (const customer of customers) {
        const email = typeof customer.email === 'string' ? customer.email.trim().toLowerCase() : ''
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || seen.has(email) || email === staffEmail ||
            await db.collection('staff_users').findOne({email})) {
            throw new Error('Customer emails must be valid, unique and different from staff emails.')
        }
        seen.add(email)
    }
    for (const customer of customers) {
        const changes = {email: customer.email.trim().toLowerCase()}
        if (typeof customer.password !== 'string' || customer.password.length === 0) {
            changes.password = 'Customer123!'
        }
        await db.collection('customers').updateOne({_id: customer._id}, {$set: changes})
    }
    await db.collection('staff_users').updateOne({email: staffEmail}, {
        $setOnInsert: {email: staffEmail, password: 'Staff123!'}
    }, {upsert: true})
    return customers.length
}

/** Add accounts to existing converted data. @returns {Promise<void>} */
async function main() {
    try {
        console.log('Customer accounts prepared:', await setupUserAccounts(await connectDatabase()))
        await ensureIndexes()
        console.log('Demo credentials are documented in users.md.')
    } catch (error) {
        console.error('Account setup stopped:', error.message)
        process.exitCode = 1
    } finally {
        await closeDatabase()
    }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    await main()
}
