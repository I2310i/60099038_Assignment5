# Database conversion record

The supporting declaration and original request record are consolidated in evidence/Disclouser.pdf.

## Schema and maintenance notes

- The actual source uses `customers.customerId`, `services.serviceId` and `orders.orderId` as legacy primary identifiers. The utility removes these and generic top-level `id` fields while preserving each existing `_id`.
- `orders.customerId` and `orders.items[].serviceId` are foreign keys. Their field names remain, but their values become BSON ObjectIds referring to the corresponding `_id` values.
- Missing references and ambiguous legacy identifiers stop preflight before business records change.
- An Extended JSON backup and the original index definitions are written before updates. Obsolete primary-identifier indexes are removed; the order foreign-key indexes remain.
- A maintenance marker blocks a second run, including after an interrupted or failed run. Run it with the application stopped. Do not put this command in application startup or an npm install hook.
- A fresh demonstration database uses `npm run seed` directly and does not require conversion.
