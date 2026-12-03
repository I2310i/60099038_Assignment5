import {PDFDocument, StandardFonts} from 'pdf-lib'

/**
 * Render a plain local invoice using prices already calculated by the business layer.
 * @param {object} invoice The MongoDB-backed business invoice.
 * @returns {Promise<Uint8Array>} PDF bytes; this renderer does not send email.
 */
export async function renderBasicInvoicePdf(invoice) {
    const document = await PDFDocument.create()
    document.setTitle(`Basic laundry invoice ${invoice.order}`)
    document.setAuthor('Laundry Service')
    const font = await document.embedFont(StandardFonts.Courier)
    const bold = await document.embedFont(StandardFonts.CourierBold)
    const supported = font.getCharacterSet()
    let page
    let y

    /** Start a page with a short identifying heading. */
    function newPage() {
        page = document.addPage([595.28, 841.89])
        page.drawText('LAUNDRY SERVICE - BASIC INVOICE', {x: 50, y: 790, size: 13, font: bold})
        y = 760
    }

    /** Wrap text within the page and start another page when necessary. */
    function line(value = '', strong = false) {
        let clean = ''
        for (const character of String(value)) {
            const code = character.codePointAt(0)
            clean += code < 32 ? ' ' : supported.includes(code) ? character : '?'
        }
        for (let offset = 0; offset < Math.max(1, clean.length); offset += 80) {
            if (y < 50) { newPage() }
            page.drawText(clean.slice(offset, offset + 80), {x: 50, y, size: 10, font: strong ? bold : font})
            y -= 15
        }
    }

    newPage()
    line(`Order number: ${invoice.order}`)
    line(`Order date: ${invoice.date}    Status: ${invoice.status}`)
    line(`Customer: ${invoice.customer}`)
    line(`Email: ${invoice.customerEmail || ''}`)
    line(`Phone: ${invoice.customerPhone || ''}`)
    line(`Address: ${invoice.customerAddress || ''}`)
    line()
    line('SERVICES / ITEMS', true)
    for (const item of invoice.serviceItems) {
        line(item.service)
        line(`Quantity: ${item.quantity}    Unit price: QAR ${Number(item.price).toFixed(2)}    Line total: QAR ${Number(item.lineTotal).toFixed(2)}`)
        line()
    }
    line(`Service subtotal: QAR ${Number(invoice.subTotal).toFixed(2)}`)
    line(`Minimum order adjustment: QAR ${Number(invoice.minimumAdjustment).toFixed(2)}`)
    line(`Delivery charge: QAR ${Number(invoice.delivery).toFixed(2)}`)
    line(`TOTAL PAYABLE: QAR ${Number(invoice.total).toFixed(2)}`, true)
    return document.save()
}
