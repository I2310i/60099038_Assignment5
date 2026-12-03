import {closeDatabase} from './persistence.js'
import * as business from './business.js'
import promptSync from 'prompt-sync'
import dotenv from 'dotenv'
const prompt = promptSync()

dotenv.config({quiet: true})

/**
 * Display the laundry services in a nicely formatted table.
 */
async function showLaundryServices() {
    let services = await business.getServices()

    console.log('\n')
    console.log('Service ID               Service                    Unit    Price')
    console.log('---------- -------------------------- ------- ------')
    for (let s of services) {
        console.log(`${s._id.padEnd(24)} ${s.name.padEnd(26)} ${s.unit.padEnd(5)} ${s.price.toFixed(2).padStart(8)}`)
    }
    console.log('\n')
}


/**
 * Display a list of orders per customer in a structure way
 * @returns nothing
 */
async function showCustomerOrders() {
    let phone = prompt('Enter customer phone number: ')
    let details = await business.findCustomerByPhone(phone)
    if (!details) {
        console.log("**** customer not found")
        return
    }
    console.log(`Orders for ${details.name}`)
    console.log('Order ID  Order Date  Status      Total')
    console.log('--------  ----------  ----------- -----')
    for (let ord of details.orders) {
        console.log(`${ord._id.padEnd(24)}  ${ord.orderDate.padEnd(10)}  ${ord.status.padEnd(11)} ${ord.total.toFixed(2).padStart(5)}`)
    }
}

/**
 * Interact with the customer to create a new order then save it to the storage.
 * @returns 
 */
async function createNewOrder() {
    let phone = prompt('Enter customer phone number: ')
    let customer = await business.findCustomerByPhone(phone)
    if (!customer) {
        console.log('**** customer not found')
        return
    }

    let items = []
    while (true) {
        let serviceId = prompt('Enter service _id (blank to finish): ')
        if (serviceId == '') {
            break
        }

        let service = await business.getService(serviceId)
        if (!service) {
            console.log('**** service not found')
            continue
        }

        let quantity = Number(prompt('Enter quantity: '))
        items.push({
            serviceId: serviceId,
            quantity: quantity
        })
    }

    if (items.length == 0) {
        console.log('**** order must contain at least one service')
        return
    }
    let orderDetails = await business.createNewOrder(customer._id, items)

    if (!orderDetails) {
        console.log('Customer no longer exists')
        return
    }
    console.log(`Order ${orderDetails._id} created`)
    console.log(`Total price: ${orderDetails.total.toFixed(2)} QAR`)
}

/**
 * Interact with the customer to determine the current status of an order and update it with a 
 * new status if allowed.
 */
async function changeOrderStatus() {
    let oid = prompt('Enter order _id: ')
    let details = await business.getOrderDetails(oid)
    if (!details) {
        console.log('Order not found')
        return
    }
    console.log(`Current status: ${details.status}`)
    let newStatus = prompt('Enter new status: ')
    let result = await business.updateOrderStatus(details._id, newStatus)
    if (!result) {
        console.log('New status not accepted')
    }
    else {
        console.log('Status updated')
    }
}

/**
 * Align an amount for a console invoice.
 * @param {number} amount The QAR amount.
 * @param {number} width The minimum display width.
 * @returns {string} The formatted amount.
 */
function formatMoney(amount, width = 0) {
    let fixed = amount.toFixed(2)
    return String(fixed).padStart(width)
}

async function showInvoice() {
    let orderId = prompt('Enter order _id: ')
    let invoice = await business.generateInvoice(orderId)
    if (!invoice) {
        console.log("****** not found*****")
        return
    }
    console.log(`Order: ${invoice.order}     Date: ${invoice.date}      Status: ${invoice.status}`)
    console.log(`Customer: ${invoice.customer}`)
    console.log()
    console.log('Service            Qty      Price      Line Total')
    console.log('------------------ ------ -----------  ----------')
    for (let it of invoice.serviceItems) {
        console.log(`${it.service.padEnd(18)} ${String(it.quantity).padEnd(7)} `+ 
        `${formatMoney(it.price,10)} ${formatMoney(it.lineTotal,11)}`)
    }
    console.log()
    console.log(`        Service subtotal: ${formatMoney(invoice.subTotal,23)}`)
    console.log(`Minimum-order adjustment: ${formatMoney(invoice.minimumAdjustment, 23)}`)
    console.log(`         Delivery charge: ${formatMoney(invoice.delivery, 23)}`)
    console.log(`             Final total: ${formatMoney(invoice.total, 23)} QAR`)
}

/**
 * Display the menu to the user and wait for their input.  If the input is invalid the function
 * displays a message and prompts again.  If the user enters a valid value then the function stops and
 * returns the selection number.
 * @returns A valid selection number.
 */
function showMenu() {
    while (true) {
        console.log('1. Show laundry services')
        console.log('2. View customer orders')
        console.log('3. Update order status')
        console.log('4. Create new order')
        console.log('5. View order details')
        console.log('6. Exit\n')
        let selection = Number(prompt('What is your choice> '))
        if (Number.isInteger(selection) && selection >= 1 && selection <= 6) {
            return selection
        }
        console.log("*** Invalid input.. try again! ***")
    }
}


try {
    while (true) {
        let option = showMenu()
        if (option === 6) {
            break
        }
        try {
            if (option === 1) {
                await showLaundryServices()
            } else if (option === 2) {
                await showCustomerOrders()
            } else if (option === 3) {
                await changeOrderStatus()
            } else if (option === 4) {
                await createNewOrder()
            } else if (option === 5) {
                await showInvoice()
            }
        } catch (error) {
            console.log(`Operation could not be completed: ${error.message}`)
        }
    }
} finally {
    await closeDatabase()
}
console.log('Thank you')
