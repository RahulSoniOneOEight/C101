# ERP plan — journal voucher attachments + maker-checker approval workflow (Phase 1.4 workflow) — 18 Dec 2026

Status: implemented, unit-tested and verified live. This closes the remaining backend workflow gap
from the ERP gap plan; the admin UI screens for the Phase 2/3 APIs and screen-QC refactors are the
next bundle.

## Production pins after this slice

| Surface | Image | Notes |
|---|---|---|
| Experience API + workers | `bazarbee-prod-experience-api:602f9491-vouchers` | healthy |
| Medusa API + worker | `bazarbee-prod-medusa:602f9491-vouchers` | healthy; voucher admin proxies return `401`, not `404` |
| Env backups | `.env.bak-vouchers-*`, `.env.bak-medusa21-*` | |

## What was built

**Pure module `src/finance/voucher-workflow.ts`**
- `validateAttachmentInput`: filename sanitisation (strips path, rejects `.`/`..`/control chars,
  160 char cap), MIME allowlist (PDF, PNG, JPEG, CSV, plain text, XLSX), base64 or `data:` URL
  decoding (content type inferred from data URL when omitted), non-empty, **2 MB cap**, SHA-256
  digest.
- `validateVoucherDecision`: approve/reject only when `pending_approval`; approver must be a
  different person from the submitter (case-insensitive four-eyes rule); reject requires a reason;
  retry is only allowed for `failed` vouchers and does not need a different actor.

**Store `src/store/finance-voucher-store.ts`**
- `finance_voucher` (`VCH-000001` sequence): kind `journal | credit_note | debit_note`, status
  `pending_approval | approved | rejected | posted | failed`, unique posting reference, payload
  (built posting), summary, requested_by/at, decided_by/at/note, posted_at, outbox_reference,
  move_id/move_number, last_error, jsonb history; indexed by status + seq.
- `finance_voucher_attachment`: voucher_id FK cascade, filename, content type, size, sha256,
  bytea data, uploaded_by, created_at.

**API (finance_operator / super_admin) + admin proxies**
- `POST /v1/admin/finance/vouchers` — submit `{kind?, ...}`; `journal` runs `buildJournalPosting`,
  `credit_note`/`debit_note` run `buildCreditDebitNotePosting` (note_type inferred from kind).
  Idempotent by posting reference (`duplicate: true` returns the existing voucher). Stored as
  `pending_approval` with a `submitted` history entry; nothing posts yet.
- `GET /v1/admin/finance/vouchers?status=&kind=&limit=`, `GET /vouchers/{id}` (voucher + attachment
  metadata).
- `POST /vouchers/{id}/attachments` (pending only), `GET /attachments/{attachmentId}` (download
  with original filename/type; allowed in any status), `DELETE` (pending only).
- `POST /vouchers/{id}/approve` `{note?}` — requires a different actor (403 `maker-checker-violation`
  for self-approval/rejection), marks `approved`, enqueues the posting in the Tryton outbox and
  posts it; success → `posted` with move id/number; posting failure → `failed` with last error.
- `POST /vouchers/{id}/reject` `{reason}` — checker only, reason required → `rejected`.
- `POST /vouchers/{id}/retry` — only `failed`; retries the outbox entry and posts; updates
  `posted`/`failed` and history.
- Proxies under `api/admin/buildkart/finance/vouchers/` (`route.ts`, `[id]`, `[id]/attachments`,
  `[id]/attachments/[attachmentId]`, `[id]/approve`, `[id]/reject`, `[id]/retry`).

## Live QC (API `602f9491-vouchers`)

```
Submit
1a maker(qc:maker-voucher) POST journal voucher (BazarBee India / MISC / 2026-12-18,
   5040 dr 100, 1110 cr 100) -> 201 VCH-000001 pending_approval, requestedBy qc:maker-voucher,
   summary totals 100/100, history [submitted]
1b duplicate submit -> 200 duplicate:true VCH-000001
1c unbalanced (dr 100 / cr 99) -> 422 "Unbalanced entry: debit 100 != credit 99"
1d credit_note (kind infers note_type=credit; SUP-001 / BazarBee Trading / taxable 100 @18%)
   -> 201 VCH-000002 pending_approval; note CN:2026-12-18:SUP-001:156eaacde2047cdb
   amount 118, CGST 9 + SGST 9, control 2000, contra 5010
Detail / attachments
2a detail -> 200 pending_approval, attachmentCount 0
2b upload qc-supporting-doc.txt (text/plain, base64) -> 201 att_db3d6b2b-..., 58 bytes,
   sha256 ec61bf21a77934abf544da2fe99056351e84b5dff6c009dc511c83ddeb78c825
2c download -> 200 text/plain, attachment; filename="qc-supporting-doc.txt", 58 bytes, matches true
2d payload.exe (application/x-msdownload) -> 422 "content_type must be one of: ..."
2e invalid base64 -> 422; 2f unknown voucher -> 404
2g upload second attachment -> 201; 2h delete -> 200 deleted:true; 2i delete again -> 404
2j detail -> attachmentCount 1
Maker-checker guards
3a maker self-approve -> 403 "Approver must be a different person from the voucher submitter"
3b maker self-reject  -> 403 (same)
3c checker reject without reason -> 422 "Rejection reason is required."
3d checker rejects VCH-000002 with reason -> 200 rejected, decidedBy qc:checker-voucher,
   history [submitted, rejected]
3e approve rejected voucher -> 409; 3f attach to rejected voucher -> 409
Approval + posting
4a checker approves VCH-000001 with note -> 200 posted:true, status posted,
   decidedBy qc:checker-voucher, moveId 13, moveNumber BBI-000002,
   outboxReference manual:2026-12-18:6ad4a1b57e2bd2ec, entry posted,
   history [submitted, approved, posted]
4b approve again -> 409; 4c reject posted -> 409; 4d attach -> 409; 4e delete attachment -> 409
4f GET /finance/moves/13?company=BazarBee India -> 200 BBI-000002 posted MISC,
   reference manual:2026-12-18:6ad4a1b57e2bd2ec, totals {debitMinor 100, creditMinor 100,
   balanced true}; lines 5040 dr 100 "QC voucher rounding", 1110 cr 100 "QC voucher cash"
Lists
5a status=posted -> count 1 VCH-000001 attachmentCount 1
5b kind=credit_note -> count 1 VCH-000002:rejected
5c invalid status -> 400; 5d unknown voucher -> 404; 5e retry posted -> 409
Failure + retry path
6a submit journal with invalid GL account 99999 -> 201 VCH-000003 pending
6b checker approve -> 502 posted:false status failed,
   lastError "Missing accounts for company 1: 99999", entry failed,
   history [submitted, approved, failed]
6c retry as maker -> 502 posted:false status failed, history [..., retry_failed]
6d GET /finance/outbox?status=failed -> refs ["manual:2026-12-18:88567479979def0c"]
Cleanup: failed QC voucher VCH-000003 + its failed outbox row deleted (1 + 1 rows).
Experience DB after QC: VCH-000001 journal posted qc:maker-voucher -> qc:checker-voucher BBI-000002
with attachment qc-supporting-doc.txt (text/plain, 58 bytes);
VCH-000002 credit_note rejected.
Medusa proxies: GET/POST /admin/buildkart/finance/vouchers, GET /vouchers/VCH-000001,
POST approve/reject/retry/attachments, GET/DELETE attachments/att_x -> all 401 (registered).
```

## Tests / commits

- Tests: **204 pass / 0 fail** across 32 files (7 new `voucher-workflow.test.ts` tests);
  `bunx tsc --noEmit` clean.
- Commits: `602f9491` (backend + proxies); docs commit follows this file.

## Remaining from the ERP gap plan

- **Admin UI screens**: journal voucher workflow (submit / approval inbox / attachments), inventory
  transfers, low stock + reorder levels + draft POs, stock count cycles, batches/expiry + barcode
  lookup, landed costs, RFQ + quote comparison + award, GRN + QC + 3-way match, vendor payments +
  runs + advances, purchase register + vendor scorecard.
- **Screen-QC refactors** of existing Procurement, Inventory requests, Stock valuation, Finance
  reports, Bank statements, Bank reconciliation, Reconciliation, Settlement statements, COD screens.
- **Business inputs blocking 0.2/0.5**: opening stock quantities per SKU and accountant opening
  trial balance/bank entries; real seller GSTIN profile; product `gst_rate` metadata + missing HSN;
  stale Tryton product template cleanup; optional `stock_lot` module decision.
