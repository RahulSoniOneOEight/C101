# ERP screen-QC follow-ups — settlement receipt maker-checker, bank suggestions, permission-aware actions, COD PDF, landed-cost GL true-up — 18 Dec 2026

Status: remaining unblocked screen-QC items implemented, unit-tested, deployed and live-QC'd
(positive paths where production data allowed; see evidence and limits). Visual QC on
`ops.gobazarbee.com` still needs a signed-in operator because the console sits behind Cloudflare
Access / SSO.

## Production pins after this slice

| Surface | Image | Notes |
|---|---|---|
| Experience API + workers | `bazarbee-prod-experience-api:9d8133d5-qc2` | healthy; includes 404 mapping fix for bank suggestion/match-line on missing Tryton statements |
| Medusa API + worker | `bazarbee-prod-medusa:83dc6020-qc2` | healthy; admin bundle `mercur-admin-yfmPkNgK.js`; pin guard notes it is 1 commit behind HEAD because `9d8133d5` changes only the Experience API |
| Env backups | `.env.bak-qc2-*`, `.env.bak-qc3-*`, `.env.bak-medusa24-*` | |
| Commits | `5d04b2ec`, `83dc6020`, `9d8133d5` | pushed to `origin` and `bazarbee` |

## What was built

### 1. Maker-checker approval for settlement (dues) receipts
- `finance/cod-approvals.ts`: `parseReceiptApprovalThreshold` (reads
  `COD_RECEIPT_APPROVAL_THRESHOLD_MINOR`, default `5_000_000` paise = INR 50,000, `0` = every
  receipt needs approval, invalid/negative falls back to the default so the guard cannot be
  disabled by a typo) and `receiptRequiresApproval(amount, threshold)`.
- `store/cod-store.ts`: `cod_action_approval.action_type` now accepts `dues_receipt`,
  `order_group_id` is nullable; `ensureSchema` applies an idempotent migration (`DO $$` block
  inspecting `pg_constraint` + `ALTER COLUMN ... DROP NOT NULL`) for existing databases;
  `createApproval` accepts `orderGroupId?: string | null`.
- `POST /v1/admin/cod/receipts`: validates as before (open period, outstanding balance, amount,
  reference); receipts at/above the threshold return **202** `{requires_approval: true, approval,
  threshold_minor, message}` and create a pending `dues_receipt` approval instead of recording
  the receipt. Smaller receipts record immediately as before.
- `GET /v1/admin/cod/approvals`: returns `receipt_threshold_minor` alongside `cash_threshold_minor`.
- `POST /v1/admin/cod/approvals/{id}/approve` (`dues_receipt` branch): self-approval remains
  blocked (409 `independent-approval-required`); approval re-validates seller/period/amount/
  reference, period not closed and current outstanding balance, then records the receipt via
  `codStore.addReceipt` (actor = approving operator), marks the approval `executed` with result
  containing the receipt, seller, period, `requested_by` (maker) and `approved_from_approval`.
  Reject path is generic and marks the approval `rejected` with reason.
- UI: `settlement-statements` single and bulk receipt flows now call the proxy via `erpFetch` and
  handle 202 (`requires_approval`) with a notice that the receipt is queued for a second finance
  operator in COD collections → Approvals (balance unchanged until approved). `ApprovalsPanel`
  renders `dues_receipt` (seller/period/amount/reference/note), shows the receipt threshold, and
  disables decisions without `finance.approve`.

### 2. Rule-window suggestions for bank reconciliation
- `tryton/bank-matching.ts`:
  - extracted `loadInvoiceCandidates` (shared by auto-match and suggestions);
  - `suggestInvoiceCandidates` pure ranking with rules **exact_amount_reference** (100, high),
    **amount_tolerance_reference** (88, high), **exact_amount** (85, high),
    **reference_match** (72, medium; surfaces partial-payment hints even when amount differs),
    **amount_tolerance** (55, low); sorted by score, absolute difference, date distance, invoice
    id; returns amount difference and days offset;
  - `suggestBankStatementMatches` read-only traversal of a draft statement (reasons
    `already_matched`, `missing_party`, `missing_account`, `zero_amount`, `missing_date`);
  - `matchBankStatementLine` writes `related_to = account.invoice,<id>` for one line after
    validating draft statement, line membership, not already matched, posted invoice, company,
    party, account, currency and outstanding amount (`StatementLineMatchError` → 400/404/409/422);
  - `readStatementOrThrow` + guarded invoice read map Tryton "don't exist" errors to
    `StatementNotFoundError` / `invoice-not-found` (404) instead of 502.
- Experience API: `GET /v1/admin/finance/bank-statements/{id}/suggestions`
  (`lookback_days` 1..365, `future_days` 0..30, `tolerance_minor` 0..1,000,000, optional
  `company_id`), `POST /v1/admin/finance/bank-statements/{id}/match-line`
  (`{line_id, invoice_id, company_id?}`).
- Proxies: `finance/bank-statements/[id]/suggestions` (GET) and `.../match-line` (POST), both
  `finance.configure`.
- UI `bank-reconciliation`: advisory **Rule-window suggestions** panel — draft statement select
  (auto newest), lookback/future/tolerance inputs, load suggestions, per-line cards with
  candidates (invoice, date, amount, difference, days offset, rule chips, confidence + score),
  **Accept** → confirm modal → `/match-line` (server re-validates, then suggestions reload),
  **Reject** dismisses the suggestion for the session only (no write). Suggestions never post.

### 3. Permission-aware action buttons
- New proxy `GET /admin/buildkart/me/permissions` (`packages/api/.../me/permissions/route.ts`)
  returns `{actor_id, actor_type, roles, permissions}` using `resolveActorRoles` +
  `permissionsForRoles`; server routes still enforce every permission independently.
- `lib/erp-permissions.ts` (`useErpPermissions`): react-query cached lookup (5 min); `can()` is
  optimistic until the lookup succeeds and false only when the permission is confirmed absent;
  `cannot()` marks confirmed absence. `PermissionNotice` component in `erp-ui.tsx` explains
  disabled actions.
- Applied to buttons/forms on: inventory transfers, low stock & reorder, stock count cycles,
  inventory batches, landed costs, RFQs, goods receipts (GRN post vs bill posting), procurement
  (create PO / receive / bill / pay), inventory requests (submit / approve-reject / post /
  reconcile), COD collections (record cash `cash.correct`, approvals `finance.approve`,
  policies & overrides `finance.configure`), settlement statements (receipts `dues.reconcile`,
  close `period.close`, post to ledger `finance.configure`), bank reconciliation (exact match,
  suggestions accept, voucher request `finance.configure`).
- Proxy hardening: inventory request approve/reject now require `inventory-adjustment.post`
  (previously any authenticated admin could reach the service identity).

### 4. Server-side COD statement PDF
- `tryton/cod-statement-pdf.ts` (`pdf-lib`): A4 statement with header (statement number, period,
  seller, status, closed/open), summary block (goods, commission, GST, TCS, COD fee,
  adjustments, dues, carry-forward, total, receipts, balance), dues lines table, receipts table,
  page breaks, TCS-default note, ASCII-safe text, "statement not a payment instruction" footer.
- Experience API `GET /v1/admin/cod/settlement-statements/pdf?period=&seller_id=` (finance /
  super_admin) builds from `buildStatementsFromLines`; 404 when no statement exists.
- Proxy `packages/api/.../settlement-statements/pdf/route.ts` (`reconciliation.read`) streams the
  PDF with content-type and attachment filename.
- UI settlement statement detail: **Download statement PDF** button (`erpDownload`), with error
  notice; browser-print receipt in COD collections remains for door receipts.

### 5. Landed-cost GL true-up via maker-checker voucher
- Landed costs detail panel adds **GL true-up (capitalise charges)**: inventory account (default
  `1100`) and contra account (entered by operator from the company chart) → submits a journal
  voucher request (`POST /admin/buildkart/finance/vouchers`) `Dr inventory / Cr contra` for the
  allocation's charges total with reference to PO/reference; nothing posts until a different
  finance operator approves it on Journal vouchers. Requires `finance.configure`.

## Live QC evidence

```
Deployed Experience API 9d8133d5-qc2. Temporary COD dues rows seeded for two QC sellers in
buildkart_experience, then removed (cleanup output at end).

1. GET /v1/admin/cod/approvals -> 200 | cash threshold 5000000 | receipt threshold 5000000 | pending 0
2a. POST /v1/admin/cod/receipts (sel_qc_receipt_test, 2026-12, 5000000 paise = threshold,
    ref QC-UPI-RECEIPT-1) -> 202 requires_approval:true, approval codap_f9412002-...,
    type dues_receipt, maker qc:maker-receipt, threshold 5000000, message "Receipt requires a
    second finance operator's approval..."
2b. GET approvals -> pending [{type:dues_receipt, seller:sel_qc_receipt_test, amount:5000000,
    ref:QC-UPI-RECEIPT-1}]
2c. GET receipts before approval -> count 0
2d. maker self-approve -> 409 "The requester cannot approve their own finance action."
2e. second receipt request -> 202 pending approval codap_0171cbca-...
2f. checker reject with note -> 200 status rejected, decided_by qc:checker-receipt, note "QC reject path"
2g. checker approve -> 200 approval status executed, executed_at true,
    receipt {amount 5000000, reference QC-UPI-RECEIPT-1, actor qc:checker-receipt},
    requested_by qc:maker-receipt
2h. GET receipts after approval -> count 1, refs ["QC-UPI-RECEIPT-1"]
2i. POST receipt below threshold (sel_qc_receipt_small, 4040 paise) -> 200 requires_approval:false,
    receipt recorded immediately (amount 4040, ref QC-SMALL-RECEIPT)
2j. GET /v1/admin/cod/settlement-statements?period=2026-12&seller_id=sel_qc_receipt_test ->
    COD-2026-12-QC_RECEI, due 5009600, paid 5000000, balance 9600, status part-paid, receipts 1
3a. GET /v1/admin/cod/settlement-statements/pdf?period=2026-12&seller_id=sel_qc_receipt_test ->
    200, content-type application/pdf,
    disposition attachment; filename="bazarbee-cod-statement-sel_qc_receipt_test-2026-12.pdf",
    2787 bytes, magic %PDF-, %%EOF present
3b. PDF unknown seller -> 404 statement-not-found "No COD dues statement for sel_qc_missing in 2026-12."
4a. GET /finance/bank-statements/999999/suggestions?company_id=2&tolerance_minor=100 ->
    404 "Bank statement 999999 was not found" (after 9d8133d5 404 fix)
4b. suggestions lookback_days=0 -> 400 "lookback_days must be an integer between 1 and 365"
4c. POST match-line missing line_id -> 400 "line_id must be a positive integer."
4d. POST match-line unknown statement -> 404 "Bank statement 999999 was not found"
Cleanup: DELETE 2 dues, 2 receipts, 2 approvals; remaining_dues=0 remaining_receipts=0
remaining_approvals=0.

Medusa 83dc6020-qc2 / bundle mercur-admin-yfmPkNgK.js markers:
  me/permissions present; Rule-window suggestions present; Download statement PDF present;
  GL true-up present; "second finance" x6; "Dues receipt" x1; receipt_threshold_minor x2;
  "Queued for second finance approval" x1.
Admin proxies (signed-out -> 401):
  GET  /admin/buildkart/me/permissions -> 401
  GET  /admin/buildkart/finance/bank-statements/1/suggestions -> 401
  POST /admin/buildkart/finance/bank-statements/1/match-line -> 401
  GET  /admin/buildkart/settlement-statements/pdf?... -> 401
  GET  /admin/buildkart/cod/approvals -> 401
  POST /admin/buildkart/cod/receipts -> 401
  POST /admin/buildkart/inventory/requests/req_x/approve -> 401
Public: api /health 200, gobazarbee.com 200, ops.gobazarbee.com 302 (Cloudflare Access).
Tests: 215 pass / 0 fail, 1431 expect() calls, 34 files; tsc --noEmit exit 0;
admin build (tsc -b + vite) clean.
```

## Limits / still open

- **Signed-in visual QC**: needed on `ops.gobazarbee.com` (Cloudflare Access/SSO) for the new
  panels (approvals for dues receipts, receipt approval notices, bank suggestions panel, disabled
  buttons per role, PDF download, landed-cost GL true-up form). Build + bundle markers + API
  contracts were verified; no browser screenshots were possible.
- **Bank suggestion positive path** was unit-tested (20 bank-matching tests) and live-checked for
  routing/validation/404, but production currently has **no draft bank statements or open posted
  invoices**, so an end-to-end suggestion/accept on real data could not be run without seeding
  Tryton statement/invoice records.
- **Permission lookup positive path** requires a signed-in admin session; the endpoint returns
  401 signed-out (registered) and the UI falls back to optimistic buttons until a 403 says
  otherwise.
- **Cost-centre filtering** is still unavailable (the posted-ledger report API has no cost-centre
  dimension); offline browser print remains in addition to the new server-side COD statement PDF.
- **Phase 0.2 / 0.5 remain blocked on business inputs**: credible per-SKU opening stock
  quantities/locations and accountant opening trial balance + bank opening entries. Once
  supplied, post via Inventory requests / stock count cycles and Journal vouchers.
- Real seller GSTIN/address profile, product `gst_rate`/HSN metadata and stale Tryton template
  cleanup still need business data decisions.
