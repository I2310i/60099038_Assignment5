# Verification

Student ID: 60099038
Date: 3 December 2026

- The final application passed 31 automated checks with no failures or skips using a real MongoDB 7.0.24 server and Node.js 24.22.3.
- Tests cover existing orders, pricing, authentication, sessions, database migration, PDF generation, local SMTP delivery, image replacement, input validation, and access control.
- The SMTP integration test uses an isolated local receiver, so it does not deliver customer email.
- The evidence folder also contains a captured Ethereal receipt, its matching Ready-order PDF and receipt metadata. This is distinct from the local SMTP test.
- The included browser evidence records 10 passing access-control checks captured on 3 December 2026. A fresh screenshot run could not launch in this environment because the browser executable was unavailable and its download was blocked. The equivalent HTTP authorization and upload checks passed in the fresh automated run.
- The invoice total-panel spacing was corrected and the styled sample was regenerated from real MongoDB test records.
- No GitHub access or changes were made for this revision.

The basic and styled PDFs are both generated and privately saved when an order enters Ready. The automatic email attaches the styled PDF only. Assignment 5 has no verification quiz.

Supporting declaration: evidence/Disclouser.pdf.
