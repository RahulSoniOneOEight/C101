# ERP plan — admin finance screens (UI) — 18 Dec 2026

Status: first batch of **admin UI screens** for the live finance APIs is built and deployed in
the Mercur admin console. Every screen is wired to the admin proxy routes under
`api/admin/buildkart/finance/...` and appears in the **Finance** navigation group
(`nested: "/payouts"`, ranks 17–22).

## Production pins after this slice

| Surface | Image | Notes |
|---|---|---|
| Medusa API + worker (admin SPA bundle) | `bazarbee-prod-medusa:8269a3cb-finui` | healthy; new screens baked into `dashboards/admin/dist` |
| Experience API + workers | `bazarbee-prod-experience-api:151386a2-notes2` | unchanged (healthy) |
| Env backup | `.env.bak-medusa13-*` | |

## Screens added (`services/backend/apps/admin/src/routes/`)

| Route | Screen | Wired API | Highlights |
|---|---|---|---|
| `/dashboard/gst-returns` | **GST returns** | `GET /admin/buildkart/finance/gst/returns`, `/export` | Period + seller state inputs; KPI strip (taxable, CGST, SGST, IGST, total tax, invoice value, B2B/B2C, intra/inter); data-warning list; tabs for Outward supplies register (line-level), HSN summary, GSTR-3B working with totals; XLSX, register CSV, HSN CSV and 3B CSV download buttons; loading/error/empty states with recovery hints |
| `/dashboard/party-statement` | **Party statement** | `GET /admin/buildkart/finance/reports/party-statement`, `GET /admin/buildkart/finance/moves/{id}` | Party code, company and period inputs; opening/debits/credits/closing cards (`Dr`/`Cr` label); document-type chips (`credit_note`, `debit_note`, `payment`, `sale`, `journal`); running balance column; per-row **Voucher** drill-down showing the balanced Tryton move lines with party, account and reference |
| `/dashboard/ar-ap-ageing` | **AR / AP ageing** | `GET /admin/buildkart/finance/reports/ageing` | Both / Receivable / Payable toggle, company and as-of inputs; bucket KPI cards (current, 1–30, 31–60, 61–90, 90+, total); party buckets table; control-account + scanned-line footnote; empty state |
| `/dashboard/credit-debit-notes` | **Credit / debit notes** | `POST/GET /admin/buildkart/finance/credit-debit-notes` | New-note form: credit/debit, supplier/customer (+ B2C/B2B), party code, company, date, taxable ₹ + GST ₹, place of supply, intra/inter toggle, reason, optional reference; result banner with move number and tax split; recent notes table (type, reference, status, move, attempts, last error, updated) |
| `/dashboard/einvoice-queue` | **E-invoice / e-way queue** | `GET/POST /admin/buildkart/finance/e-invoice/seller`, `GET queue`, `POST queue/sync`, `POST queue/manual` (API), `POST queue/{id}/status`, `GET export`, `GET {id}/payload` | Seller GST profile form (GSTIN, legal name, address, city, PIN, state code) with configured badge; sync panel (period, doc type, e-way threshold ₹) with scanned/created/skipped summary; filterable queue table with status chips; per-row Manage panel for `mark_exported`/`mark_uploaded`/`mark_generated`/`mark_failed`/`cancel` plus history; payload JSON download and queued JSON / CSV exports |
| `/dashboard/outbox-tax-config` | **Outbox & TCS config** | `GET /admin/buildkart/finance/outbox`, `POST outbox/retry`, `POST outbox/drain`, `GET tax-config`, `POST tax-config/tcs` | Counts badges (pending/posting/posted/failed); status filter; outbox table with Retry (failed) and Drain pending actions; TCS 194-O effective-rate badge, dated override form (rate %, effective from, reason) and history table |

Shared helper: `src/lib/erp-finance.ts` (`erpFetch`, `erpDownload`, `inr`, `errorMessage`,
`todayIso`, `currentPeriod`).

## Verification

- Local workspace build: `npm run build --workspace @acme/admin` → `tsc -b && vite build` passed
  (4134 modules, assets emitted, 28 s).
- Deployment: image `bazarbee-prod-medusa:8269a3cb-finui` built and deployed; containers healthy
  (`medusa-api`, `medusa-worker`).
- SPA shell + bundle inside container:
  - `/dashboard/`, `/dashboard/gst-returns`, `/dashboard/party-statement` → `200` (SPA shell).
  - New screens present in `/app/packages/api/.medusa/server/dashboards/admin/dist/assets/`
    (`GST returns`, `Post `, `Scan & queue`, `Drain pending`, `Save TCS rate`, `Voucher` markers
    found by grep).
  - Admin proxy routes still return `401` unauthenticated (registered).
- Public hosts: `api.gobazarbee.com/health` 200, `ops.gobazarbee.com/dashboard/` 302 (SSO),
  `gobazarbee.com` 200.
- Commit: `8269a3cb`. Experience API tests unchanged (146 pass / 0 fail).

## Notes / open

- Visual QC with a signed-in operator session was not possible from this environment (ops
  dashboard is behind Cloudflare Access / SSO); screens render through the standard
  `SingleColumnPage` + `@medusajs/ui` layout used by existing shipped screens.
- Screen-QC refactors of the pre-existing Procurement / Inventory requests / Stock valuation /
  Finance reports / Bank screens (period comparison, PDF export, confirmation modals, pickers,
  etc.) are still pending.
- Remaining backend gaps: journal voucher attachments + approval workflow, Phase 3.2–3.6
  (partial GRN with QC, 3-way match, RFQ, payment scheduling, vendor scorecard), Phase 2
  (transfers, batch/expiry, landed cost, reorder, cycle counts, barcode), and business inputs
  for 0.2 opening stock / 0.5 opening balances / real seller GSTIN.
