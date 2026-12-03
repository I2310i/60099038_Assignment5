import {PDFDocument, StandardFonts, rgb} from 'pdf-lib'

/**
 * Render a readable, paginated invoice from business-layer data.
 * This module performs no database access or price calculations.
 * @param {object} invoice The invoice returned by generateInvoice.
 * @returns {Promise<Uint8Array>} The complete PDF document bytes.
 */
export async function renderInvoicePdf(invoice) {
    const document = await PDFDocument.create()
    document.setTitle(`Laundry invoice ${invoice.order}`)
    document.setSubject('Laundry order invoice')
    document.setAuthor('Laundry Service')
    const regular = await document.embedFont(StandardFonts.Helvetica)
    const bold = await document.embedFont(StandardFonts.HelveticaBold)
    const navy = rgb(0.09, 0.21, 0.33)
    const teal = rgb(0.0, 0.43, 0.47)
    const pale = rgb(0.94, 0.97, 0.98)
    const grey = rgb(0.36, 0.42, 0.48)
    const supported = regular.getCharacterSet()
    let page
    let y

    /** Remove control characters and handle unsupported standard-font glyphs safely. */
    function printable(value) {
        let result = ''
        for (const char of String(value ?? '')) {
            const code = char.codePointAt(0)
            result += code < 32 ? ' ' : (supported.includes(code) ? char : '?')
        }
        return result
    }

    /** Draw one line of text in the current page. */
    function text(value, x, top, size = 10, strong = false, color = navy) {
        page.drawText(printable(value), {x, y: top, size, font: strong ? bold : regular, color})
    }

    /** Wrap arbitrary long service or customer labels to fit their column. */
    function wrap(value, maxWidth, size = 10) {
        const lines = []
        let line = ''
        for (const char of printable(value)) {
            if (regular.widthOfTextAtSize(line + char, size) > maxWidth && line.length > 0) {
                lines.push(line)
                line = ''
            }
            line += char
        }
        lines.push(line)
        return lines
    }

    /** Open a page and repeat the identifying heading. */
    function newPage() {
        page = document.addPage([595.28, 841.89])
        page.drawRectangle({x: 0, y: 744, width: 596, height: 98, color: navy})
        text('LAUNDRY SERVICE', 40, 799, 19, true, rgb(1, 1, 1))
        text('ORDER INVOICE', 40, 772, 11, false, rgb(0.74, 0.89, 0.91))
        text(`Order: ${invoice.order}`, 40, 720, 10, true)
        text(`Order date: ${invoice.date}     Status: ${invoice.status}`, 40, 702, 10, false, grey)
        text(`Page ${document.getPageCount()}`, 505, 720, 9, false, grey)
        y = 670
    }

    /** Repeat table column headings after a page break. */
    function tableHeader() {
        page.drawRectangle({x: 40, y: y - 8, width: 515, height: 27, color: teal})
        text('SERVICE / ITEM', 50, y, 9, true, rgb(1, 1, 1))
        text('QTY', 315, y, 9, true, rgb(1, 1, 1))
        text('UNIT QAR', 375, y, 9, true, rgb(1, 1, 1))
        text('TOTAL QAR', 477, y, 9, true, rgb(1, 1, 1))
        y -= 34
    }

    newPage()
    text('BILL TO', 40, y, 9, true, teal)
    y -= 20
    for (const line of wrap(invoice.customer, 510)) {
        text(line, 40, y, 11, true)
        y -= 15
    }
    for (const value of [invoice.customerEmail, invoice.customerPhone, invoice.customerAddress]) {
        if (value) {
            for (const line of wrap(value, 510)) {
                if (y < 100) { newPage() }
                text(line, 40, y, 10, false, grey)
                y -= 15
            }
        }
    }
    y -= 22
    tableHeader()
    let row = 0
    for (const item of invoice.serviceItems) {
        const lines = wrap(item.service, 245)
        const rowHeight = Math.max(30, lines.length * 14 + 12)
        if (y - rowHeight < 65) {
            newPage()
            tableHeader()
        }
        if (row % 2 === 0) {
            page.drawRectangle({x: 40, y: y - rowHeight + 14, width: 515, height: rowHeight, color: pale})
        }
        let lineY = y
        for (const line of lines) {
            text(line, 50, lineY)
            lineY -= 14
        }
        text(item.quantity, 315, y)
        text(Number(item.price).toFixed(2), 375, y)
        const amount = Number(item.lineTotal).toFixed(2)
        text(amount, 545 - regular.widthOfTextAtSize(amount, 10), y)
        y -= rowHeight
        row += 1
    }
    if (y < 235) { newPage() }
    y -= 20
    for (const [label, amount] of [
        ['Service subtotal', invoice.subTotal],
        ['Minimum order adjustment', invoice.minimumAdjustment],
        ['Delivery charge', invoice.delivery]
    ]) {
        text(label, 300, y, 10, false, grey)
        const value = Number(amount).toFixed(2)
        text(value, 545 - regular.widthOfTextAtSize(value, 10), y)
        y -= 22
    }
    // Leave room below the last charge so the total panel cannot cover its descenders.
    y -= 28
    page.drawRectangle({x: 290, y: y - 20, width: 265, height: 42, color: navy})
    text('TOTAL QAR', 302, y - 4, 12, true, rgb(1, 1, 1))
    const total = Number(invoice.total).toFixed(2)
    text(total, 543 - bold.widthOfTextAtSize(total, 14), y - 4, 14, true, rgb(1, 1, 1))
    text('Please quote your order number when collecting your laundry.', 40, 65, 9, false, grey)
    text('Thank you for choosing Laundry Service.', 40, 48, 9, false, grey)
    return document.save()
}
