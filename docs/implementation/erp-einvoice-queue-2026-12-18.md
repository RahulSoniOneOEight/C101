# ERP plan — e-invoice / e-way bill queue live (Phase 1.2) — 18 Dec 2026

Status: Phase **1.2** implemented, unit-tested, deployed and verified in production. The queue
supports manual-upload workflow: eligible outward supplies get frozen IRP (e-invoice v1.1) or
EWB (e-way bill v1.0.0621) JSON payloads, bulk/single downloads, and a validated status machine
with audit history.

## Production pins after this slice

| Surface | Image | Notes |
|---|---|---|
| Experience API + workers | `bazarbee-prod-experience-api:dac85f0e-einv` | healthy |
| Medusa API + worker | `bazarbee-prod-medusa:dac85f0e-einv` | healthy; proxy routes registered (`401`, not 404) |
| Env backups | `.env.bak-einv-*`, `.env.bak-medusa10-*` | |

## What was built

**Pure module `src/finance/e-invoice.ts`**
- Seller profile: env defaults (`BAZARBEE_SELLER_*`, BazarBee Trading / Banswara / state 08) +
  validation (GSTIN format, GSTIN state prefix matches state code, legal name/address/city/6-digit PIN).
- Eligibility: e-invoice for B2B supplies with valid recipient GSTIN; e-way for goods value
  (excluding the SAC 996812 freight line) ≥ threshold (default ₹50,000 = `5_000_000` paise);
  both require HSN/SAC on every line, a 6-digit destination PIN and destination state code.
- Payload builders:
  - IRP e-invoice v1.1-style JSON: `TranDtls` (GST/B2B), `DocDtls` (DD/MM/YYYY), `SellerDtls`,
    `BuyerDtls` (GSTIN, POS, address, PIN, state), `ItemList` (HSN, qty, UOM, taxable, GST rate,
    CGST/SGST/IGST, IsServc for freight), `ValDtls` (AssVal/Cgst/Sgst/Igst/Cess/TotInvVal).
  - E-way bill v1.0.0621-style JSON: `supplyType O`, `subSupplyType 1`, `docType INV`, from/to
    party details (`URP` for B2C), `itemList` with rate split, totals, `transMode 1`.
- Manual invoice builder (`buildManualGstDocument`): validates invoice no/date, buyer GSTIN,
  PIN, POS, items (description, HSN 4-8 alnum, qty, rate 0-28, positive integer taxable paise),
  optional freight, computes exclusive tax split CGST/SGST or IGST vs seller state.
- Status machine (`applyQueueAction`):
  `queued → exported → uploaded → generated`; `uploaded → failed`; `failed → exported|uploaded`;
  `cancel` from any non-cancelled state with mandatory reason. `mark_generated` requires
  `portal_reference` (IRN/EWB no.), validates optional `ack_date`/`valid_until`; `mark_failed`
  requires `error`. Every action appends a history entry.

**Store `src/store/e-invoice-store.ts`** (Postgres `buildkart_experience`)
- `einvoice_queue`: unique `(period, order_ref, doc_type)`, frozen `payload` jsonb, status,
  `buyer_gstin`, `pos_code`, taxable/tax/gross minor, `portal_reference`, `ack_number`, `ack_date`,
  `valid_until`, `error`, `note`, `history` jsonb, created/updated by + timestamps.
- `einvoice_seller_profile`: single row (id = 1) seller GSTIN/profile for payloads.

**API (roles `super_admin` / `finance_operator`)**
- `GET|POST /v1/admin/finance/e-invoice/seller` — read (stored or env; `configured` + validation
  errors) / save seller profile.
- `GET /v1/admin/finance/e-invoice/queue?period=&doc_type=&status=` — list with status counts.
- `POST /v1/admin/finance/e-invoice/queue/sync` — `{period, doc_type?: einvoice|eway|all,
  threshold_minor?}`; scans the GST returns pack for the period, queues eligible documents
  idempotently, returns `queued` rows and `skipped` eligibility reasons.
- `POST /v1/admin/finance/e-invoice/queue/manual` — queue an e-invoice/e-way payload for a
  manually entered invoice (B2B e-invoice requires buyer GSTIN); duplicate invoice returns 200
  `created:false`.
- `GET /v1/admin/finance/e-invoice/queue/export?period=&doc_type=&status=queued|all&format=json|csv`
  — JSON bundle of frozen payloads or CSV summary.
- `GET /v1/admin/finance/e-invoice/queue/{id}` — detail with payload + history.
- `GET /v1/admin/finance/e-invoice/queue/{id}/payload` — single JSON payload download.
- `POST /v1/admin/finance/e-invoice/queue/{id}/status` — `{action, portal_reference?, ack_number?,
  ack_date?, valid_until?, error?, reason?, note?}`.
- Admin proxy routes under `api/admin/buildkart/finance/e-invoice/...` (permission
  `finance.configure`) — live probes return `401 Unauthorized`.

**GST document enrichment:** `GstDocument` now carries `buyerAddress1`, `buyerCity`,
`shippingPostcode`, `shippingStateCode` (from the storefront order shipping address) for portal
payloads.

## Live QC (in-container, API `dac85f0e-einv`; QC test rows cleaned afterwards)

```
1.  GET seller before -> 200 source=environment configured=false (gstin invalid/empty)
2.  POST queue/sync without seller profile -> 422 seller-profile-not-configured
3.  POST seller (test GSTIN 08AAACB1234F1Z5…, Banswara, 327001, 08) -> 200 configured=true
4.  POST queue/sync {period:2026-12, doc_type:all} -> 200 scanned 1, created 0
    skipped: einvoice "B2C supply — recipient GSTIN not available.";
             eway "Goods value ₹104.50 is below the ₹50000.00 e-way threshold."
5.  POST queue/sync {period:2026-11, doc_type:all} -> 200 scanned 14, created 0, skipped 28
6.  POST queue/sync {period:2026-12, doc_type:eway, threshold_minor:10000}
    -> 200 created 1, entry eiq_6efc466c… queued (BK-261212-QD1VCM)
7.  GET queue?period=2026-12 -> 200 count 1 counts {"queued":1}
8.  GET queue/{id} -> 200 payload EWB:
    docNo BK-261212-QD1VCM, docDate 12/12/2026, fromGstin 08AAACB1234F1Z5,
    toGstin URP, toTrdName "Pickup QC", toPincode 327001, toStateCode 8,
    totalValue 88.56, cgst 7.97, sgst 7.97, totInvValue 104.5,
    item HSN 8532, qty 1, PCS, taxable 88.56, gstRate 18, cgst 9, sgst 9
9.  GET queue/{id}/payload -> 200 application/json attachment eway-BK-261212-QD1VCM.json 1042 B
10. GET queue/export?...&format=json -> 200 attachment einvoice-queue-2026-12.json count 1
11. GET queue/export?...&format=csv -> 200 attachment einvoice-queue-2026-12.csv preview ok
12. status: queued->mark_generated 422; mark_exported 200 (exported, history 1);
    mark_uploaded 200 (uploaded); mark_generated w/o ref 422;
    mark_generated ref EWB-QC-1234567890, ack ACK-QC-1 2026-12-18, valid 2026-12-19
    -> 200 generated history 3; cancel w/o reason 422; cancel -> 200 cancelled history 4
13. manual B2B e-invoice (buyer GSTIN 29ABCDE1234F1Z6, Bengaluru 560001, item HSN 8532
    qty 2 taxable 100000 @18%, freight 5000) -> 201 queued
    payload: Version 1.1, SupTyp B2B, DocDtls Dt 18/12/2026 No QC-EINV-2026-001,
    BuyerDtls Pos 29 Stcd 29 Pin 560001, ValDtls AssVal 1050 IgstVal 189 TotInvVal 1239,
    items 2 (goods IsServc N 1000 @18% IGST 180; freight IsServc Y HSN 996812 50 @18% IGST 9)
    duplicate -> 200 created=false same id; missing buyer GSTIN -> 422
14. bad doc_type -> 400; bad period -> 400; unknown entry -> 404
cleanup: DELETE queue QC rows (2), seller profile row (1); queue_rows=0 seller_profile_rows=0
```

## Notes / open

- **Seller GSTIN/profile is not configured in production yet** — an operator must save the real
  registered seller GSTIN/address via `POST /v1/admin/finance/e-invoice/seller` before syncing
  e-invoices/e-way bills; the QC profile used a test GSTIN and was removed.
- Live catalogue `gst_rate` metadata is absent (18% default with warnings) and the legacy AquaTek
  product lacks `hsn_code`; such lines are reported as ineligible rather than producing bad payloads.
- Tests: **136 pass / 0 fail** across 23 files; `bunx tsc --noEmit` clean.
- Commit: `dac85f0e`.

## Still open (plan)

- 0.2 opening stock / 0.5 opening balances (business inputs), 1.3 party statement, 1.4
  credit/debit notes + attachments/approval, admin UI screens + screen-QC refactors, Phase 2
  (transfers, batch/expiry, landed cost, reorder, cycle counts, barcode), Phase 3.2–3.6
  (GRN/QC/3-way match, RFQ, payment scheduling, vendor scorecard).
