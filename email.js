import nodemailer from 'nodemailer'

/**
 * Send the ready notice and invoice through the configured SMTP service.
 * All SMTP connection settings and credentials come from environment variables.
 * @param {object} invoice The customer and order details from MongoDB.
 * @param {Uint8Array} bytes The invoice PDF bytes generated with pdf-lib.
 * @returns {Promise<object>} Message ID and optional Ethereal preview URL.
 */
export async function sendInvoiceEmail(invoice, bytes) {
    const host = process.env.SMTP_HOST
    const port = Number(process.env.SMTP_PORT || 587)
    const user = process.env.SMTP_USER
    const pass = process.env.SMTP_PASS
    const from = process.env.MAIL_FROM
    if (!host || !user || !pass || !from || !Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('SMTP configuration is incomplete. Configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM.')
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(invoice.customerEmail)) {
        throw new Error('The customer record does not have a valid email address.')
    }
    const transport = nodemailer.createTransport({
        host, port, secure: process.env.SMTP_SECURE === 'true',
        requireTLS: process.env.SMTP_REQUIRE_TLS !== 'false',
        auth: {user, pass}, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000
    })
    try {
        const info = await transport.sendMail({
            from, to: invoice.customerEmail,
            subject: `Laundry ready - Order ${invoice.order}`,
            text: `Hello ${invoice.customer},\n\nYour laundry is ready for collection or delivery.\nOrder: ${invoice.order}\nTotal: QAR ${Number(invoice.total).toFixed(2)}\n\nYour PDF invoice is attached.\n\nLaundry Service`,
            attachments: [{filename: `invoice-${invoice.order}.pdf`, content: Buffer.from(bytes), contentType: 'application/pdf'}]
        })
        if (!info.accepted || info.accepted.length === 0) {
            throw new Error('The SMTP service did not accept the customer email.')
        }
        return {messageId: info.messageId, previewUrl: nodemailer.getTestMessageUrl(info) || null}
    } finally {
        transport.close()
    }
}
