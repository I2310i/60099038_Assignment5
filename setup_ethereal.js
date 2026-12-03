import nodemailer from 'nodemailer'
import dotenv from 'dotenv'
import {readFile, writeFile} from 'node:fs/promises'

dotenv.config({quiet: true})

/** Create a temporary Ethereal account and write its credentials only to the ignored .env. */
async function main() {
    const account = await nodemailer.createTestAccount()
    let contents
    try {
        contents = await readFile('.env', 'utf8')
    } catch (error) {
        if (error.code !== 'ENOENT') { throw error }
        contents = await readFile('.env.example', 'utf8')
    }
    const settings = {
        SMTP_HOST: account.smtp.host,
        SMTP_PORT: String(account.smtp.port),
        SMTP_SECURE: String(account.smtp.secure),
        SMTP_REQUIRE_TLS: 'true',
        SMTP_USER: account.user,
        SMTP_PASS: account.pass,
        MAIL_FROM: 'Laundry Service <laundry@example.test>'
    }
    for (const [name, value] of Object.entries(settings)) {
        const line = `${name}=${value}`
        const pattern = new RegExp(`^${name}=.*$`, 'm')
        contents = pattern.test(contents) ? contents.replace(pattern, line) : `${contents.trimEnd()}\n${line}\n`
    }
    await writeFile('.env', contents, {mode: 0o600})
    console.log('Ethereal SMTP settings saved to .env. Test emails are captured by Ethereal, not delivered to customers.')
    console.log('After a Washing to Ready update, open the staff email-preview link to inspect the message and PDF.')
}

try {
    await main()
} catch (error) {
    console.error('Ethereal setup failed:', error.message)
    process.exitCode = 1
}
