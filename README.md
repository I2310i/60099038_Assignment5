# INFS3201 Assignment 5

Student ID: 60099038
GitHub upload will be completed separately by the student.

Laundry management with MongoDB sessions, customer and staff accounts, PDF invoices, Ethereal email and protected customer pickup photos.

## Quick start

Requirements: Node.js 22.23 or newer and a running MongoDB server.

```sh
npm ci
cp .env.example .env
```

On Windows PowerShell, use `Copy-Item .env.example .env` instead of `cp`.

Set `MONGODB_CONNECTION` and `MONGODB_DATABASE` in `.env`. For a fresh demonstration, select an empty database, then run:

```sh
npm run seed
npm run setup:ethereal
npm start
```

Open http://localhost:8000. The seed command refuses a nonempty database. If continuing with the already-converted Assignment 4 database, skip seeding and keep that database. The original one-time Assignment 3 migration remains available as `npm run db:convert`; it must not be run on converted data.

`npm run setup:ethereal` creates a temporary test SMTP account and writes its configuration only to `.env`. Alternatively, enter an existing Ethereal account's SMTP settings manually. Never commit or submit `.env`. A staff dashboard link opens each captured test email. Ethereal does not deliver these test messages to real customers.

## Test accounts

See `users.md` for all demonstration accounts.

| Role | Email | Password |
| --- | --- | --- |
| Customer | ahmed.alkuwari@example.com | Customer123! |
| Customer | fatima.almarri@example.com | Customer123! |
| Staff | staff@laundry.example | Staff123! |

These are coursework credentials. The inherited Assignment 4 account format uses plain text passwords, as documented in that assignment.

## Invoices and email

1. Sign in as staff and select **Update Status** for a Washing order.
2. Change the status to **Ready**.
3. The business layer reads the actual order, items and customer from MongoDB, generates a basic PDF and a styled PDF with `pdf-lib`, and saves both in private `invoices/` storage. Only the styled version is attached to email.
4. Nodemailer addresses the notice to that customer's stored email and attaches the PDF. The subject identifies the order; the body says the laundry is ready.
5. The dashboard records `sent` or `failed`. A failed invoice can be retried after repairing SMTP configuration. A sent invoice cannot be retried through this action.

Only a successful Washing-to-Ready transition sends the automatic email. Forward skips inherited from Assignment 4 still generate a PDF when entering Ready, but do not send the Washing-to-Ready notice. An atomic status comparison stops duplicate or stale submissions from sending twice.

Item prices and names are stored when creating new orders. Existing invoices retain those prices after the service catalogue changes. The minimum-order and delivery calculations remain in the business layer; the PDF renderer formats the supplied values.

Both staff and the owning customer can download `/invoice.pdf?order=<order-id>`. Other customers cannot access it. Generated invoices are outside `public/`.

## Pickup-location photos

Sign in as a customer. The dashboard accepts one `.jpg` or `.jpeg` image, up to and including 2 MB. Files are checked by extension, MIME type and actual JPEG decoding. PNGs, forged image contents and oversized uploads are rejected.

The upload uses `express-fileupload`. The server creates a UUID filename in `photos/` and stores only that filename in MongoDB. Replacing an image updates the reference and deletes the old file. A failed database update removes the newly written file.

The dashboard displays the image at no more than 200 pixels wide. Staff see it in phone-number search results and the relevant order-status page.

Images are delivered only through `/pickup-photo/<customer-id>` after checking the live MongoDB session. Customers can view and replace only their own image. Staff can view customer images but cannot use the customer upload route. A submitted `customerId` cannot change upload ownership. `/photos/<filename>` is not a static route. Image responses are not cached.

## Architecture

| Files | Purpose |
| --- | --- |
| `app.js`, `session.js`, `views/`, `public/style.css` | Presentation, HTTP responses, session guards and forms |
| `business.js` | Pricing, validation, customer ownership, order transitions and invoice orchestration |
| `persistence.js` | MongoDB reads, atomic writes, ObjectIds and session persistence |
| `invoice_pdf.js`, `invoice_basic.js` | Styled and basic PDF formatting with pdf-lib |
| `email.js` | Environment-configured Nodemailer SMTP adapter |
| `file_storage.js` | Private server filesystem storage |
| `seed.js`, `setup_users.js`, `setup_ethereal.js` | Explicit setup commands |

Source code uses loops instead of callback-based array methods.

## Tests and evidence

```sh
TEST_MONGODB_CONNECTION=mongodb://127.0.0.1:27017 npm test
```

In PowerShell:

```powershell
$env:TEST_MONGODB_CONNECTION = 'mongodb://127.0.0.1:27017'
npm test
```

31 automated checks pass with a real MongoDB server. Without `TEST_MONGODB_CONNECTION`, integration suites explicitly skip; pricing, status and PDF unit checks still run. Integration tests use separate randomly named databases and a local test SMTP receiver. They do not send real customer emails.

`evidence/` contains the evidence PDF, sample invoices, an actual Ethereal receipt screenshot and browser access-control results. All screenshot and invoice evidence uses synthetic coursework data. To regenerate browser evidence locally, install a Playwright browser with `npx playwright install chromium`, set `MONGODB_CONNECTION` in your environment and run `node scripts/browser_checks.mjs`. The script uses an isolated database and synthetic customers. Its test uploads are written to `photos/`; use a temporary `PHOTO_DIRECTORY` if you want to keep only your existing photos.

`Basic_Invoice_60099038.pdf` and `invoice_basic.js` provide a basic invoice example using the same order data as the styled renderer. Supporting declarations and request records are in `evidence/Disclouser.pdf`.

## Submission

The ZIP includes source, templates, external CSS, package files, `.gitignore`, `.env.example`, `photos/` and `evidence/`. It excludes `node_modules`, `.env`, local Git metadata and database files.

Upload the source to your own GitHub repository, verify instructor access and create the required Assignment 5 release. Add that repository URL to the D2L submission comments. GitHub has not been accessed or changed for this revision. See `GITHUB_STEPS.md` for the remaining upload steps.

The corrected Assignment 4 behavior is included in this application. The feedback screenshots describe the older Assignment 4 grade; Assignment 5 explicitly has no verification quiz. Any old quiz grade is separate from this source submission.
