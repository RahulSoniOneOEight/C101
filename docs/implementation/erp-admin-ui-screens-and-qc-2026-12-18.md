# ERP gap plan — admin UI screens + screen-QC refactors (Phase 1–3 UI) — 18 Dec 2026

Status: all missing admin screens for the live inventory / procurement / finance APIs are built
and the screen-QC refactors of the existing ERP screens are applied. Both surfaces deployed and
verified in production (build clean, bundle markers present in the running Medusa container,
proxy routes registered, public health 200). Signed-in browser visual QC was **not** possible
because `ops.gobazarbee.com` sits behind Cloudflare Access / SSO — this is stated explicitly
under limitations.

## Production pins after this slice

| Surface | Image | Notes |
|---|---|---|
| Experience API + workers | `bazarbee-prod-experience-api:602f9491-vouchers` | healthy (no API code changed in the UI bundle) |
| Medusa API + worker | `bazarbee-prod-medusa:c5580371-ui2` | healthy; serves the new admin bundle |
| Env backups | `.env.bak-medusa22-*`, `.env.bak-medusa23-*` | |
| Commits | `5e00ca37` (new screens), `22655a30` (screen-QC refactors), `c5580371` (notice fix + receipt escaping) | pushed to `origin` and `bazarbee` |

Note: admin page routes are root-level paths from `src/routes/<folder>` (e.g. `/journal-vouchers`,
`/goods-receipts`), as compiled in the bundle; nesting under `/payouts` or `/inventory` only
groups them in the sidebar navigation.

## New admin screens (10)

All screens use `@medusajs/ui` + `SingleColumnPage`, the shared `components/erp-ui.tsx`
(`StatCard`, `StatRow`, `Notice`, `ConfirmModal`, `StatusPill`, `DetailGrid`, `FieldBlock`,
`formatDateTime`, `qty`) and `lib/erp-finance.ts` (`erpFetch`, `erpDownload`, `inr`, `todayIso`).

| Route | Label / nav | What it does | APIs |
|---|---|---|---|
| `/journal-vouchers` | Journal vouchers (Finance, rank 23) | Submit journal entry (multi-line with live debit/credit balance check) or credit/debit note (kind infers note type) into the maker-checker queue; approvals inbox with status/kind filters; detail with posting lines, summary badges, attachments (file picker → base64 upload, download, remove while pending), approve (confirm modal showing company/journal/amount/accounts/maker, queues + posts via outbox), reject with required reason, retry failed posting, workflow history timeline | `POST/GET /admin/buildkart/finance/vouchers`, `GET /vouchers/{id}`, `POST /attachments`, `GET/DELETE /attachments/{attId}`, `POST /approve|/reject|/retry` |
| `/inventory-transfers` | Stock transfers (Inventory, rank 12) | Create transfer (SKU, quantity, from/to location, notes) with "Check stock by location" lookup that lists on-hand/reserved/draft/ATP per storage location and lets you pick from/to; list with status chips & SKU filter; dispatch to Transit Zone, receive into destination, cancel pending with impact confirm modals and Tryton move ids; detail grid with timestamps/errors | `POST/GET /admin/buildkart/inventory/transfers`, `/transfers/{id}/dispatch|/receive|/cancel`, `POST /inventory/barcode/lookup` |
| `/low-stock` | Low stock & reorder (Inventory, rank 13) | Low-stock KPIs (policies, low SKUs, on hand/in transit/on order, suggested qty, estimated value); row table with severity, shortfall, supplier, last price; reorder-level editor (list, edit, active-only filter, PUT upsert); draft PO suggestion table grouped by supplier, preview (`dry_run`), create POs with confirm modal and result list | `GET /inventory/low-stock`, `GET/PUT /inventory/reorder-levels`, `POST /inventory/low-stock/draft-pos` |
| `/stock-counts` | Stock count cycles (Inventory, rank 14) | Create cycle (name, location, scheduled date, SKUs, notes) snapshotting system qty & last purchase cost; list with status filter and variance totals; detail with editable counted qty per line, live variance qty/value preview, save counts, close cycle (disabled until all lines counted) with valuation-impact confirm, read-only closed view | `GET/POST /inventory/count-cycles`, `GET /count-cycles/{id}`, `POST /counts`, `POST /close` |
| `/inventory-batches` | Batches & barcode (Inventory, rank 15) | Barcode scan panel: batch barcode/code → batch + expiry status; SKU or `SKU\|qty` → scan quantity + Tryton on-hand by location; batch/serial registration (serial enforces qty 1) with generated or custom batch code; expiry KPIs and status filters (expired/expiring soon/ok/no expiry) with as-of & warning window; detail panel | `GET/POST /inventory/batches`, `GET /batches/{id}`, `POST /inventory/barcode/lookup` |
| `/landed-costs` | Landed costs (Inventory, rank 16) | Allocate freight/duty/insurance by value, quantity or weight (optional per-SKU weights) on a PO's accepted GRN quantities; charge editor rows; allocation detail with totals, line landed unit costs, per-charge per-SKU splits; PO filter | `GET/POST /inventory/landed-costs`, `GET /landed-costs/{id}` |
| `/rfqs` | RFQs & quotes (Inventory, rank 17) | Create RFQ (title, required-by, notes, lines with optional target price); list with status chips; detail with per-line target vs best price, quote entry form for all RFQ lines (supplier, lead time, valid until, notes, unit prices), ranked comparison table (recommended/lowest/expired badges, variance to best, savings vs target, line lowest markers), award confirm modal with PO preview and expired-quote override checkbox; awarded result shows created PO references | `GET/POST /procurement/rfqs`, `GET /rfqs/{id}`, `POST /rfqs/{id}/quotes`, `POST /rfqs/{id}/award` |
| `/goods-receipts` | Goods receipts (GRN) (Inventory, rank 18) | PO selector across Tryton purchases; PO lines with ordered/accepted/pending/unit price; partial receipt form per line (received, rejected, rejection reason) with tolerance, "fill remaining" helper, preview/validate (dry run), post GRN with confirm modal; prior GRNs table; three-way match panel (qty/price tolerances, re-evaluate, match status/blocking KPIs, per-line flags, mismatches, bill summary), post vendor bill with confirm and price-only override reason (4+ chars) | `GET /procurement/purchases`, `GET/POST /purchases/{id}/grn`, `GET /purchases/{id}/three-way-match`, `POST /purchases/{id}/bill` |
| `/vendor-payments` | Vendor payments (Finance, rank 24) | Tabbed: **Bill schedule** (supplier/as-of/include-paid filters, ageing KPIs & buckets, rows with due-date source, scheduled/available, overdue/due badges, due-date schedule editor `PUT /bills/{id}/schedule`), **Payments & advances** (status/kind filters, KPIs, pay-now/cancel with confirms, advance creation, apply advance to bill modal), **Payment runs** (create run with as-of/supplier/max total/include-not-due/notes, run list, execute with confirm, run detail payments with per-payment results/errors) | `GET /finance/vendor-payments/bills`, `PUT /bills/{id}/schedule`, `GET/POST /vendor-payments`, `POST /{id}/pay|/cancel`, `POST /advances/{id}/apply`, `GET/POST /runs`, `GET /runs/{id}`, `POST /runs/{id}/execute` |
| `/purchase-analytics` | Purchase analytics (Finance, rank 25) | Two tabs: **Purchase register** (from/to/supplier/include-draft filters, KPIs, bill-wise rows linked to PO ids/numbers and GRN numbers with received/accepted/rejected qty, paid/outstanding, due date, monthly totals) and **Vendor scorecard** (supplier/as-of/default lead days, per-supplier cards: orders, rejection rate bps, on-time receipts, bills, payments, advances, flags, price-trend table with latest/average/change%/direction/history) | `GET /finance/reports/purchase-register`, `GET /finance/reports/vendor-scorecard` |

## Screen-QC refactors of existing screens (9)

| Screen | Refactor applied |
|---|---|
| `/procurement` | Replaced raw `fetch`/toast text with `erpFetch`, added KPI strip (open POs, awaiting receipt, received, posted bills with balance, total), status chips (all/open/awaiting GRN/received/bill due) + search over PO/reference/supplier/SKU, PO detail panel (state pipeline, lines, GRN timeline, invoices, Tryton moves), confirm modals explaining stock/GL impact for Receive all, Post bill and Pay bill, form validation, links to Goods receipts / RFQs / Vendor payments; defaults no longer use test supplier/SKU |
| `/inventory-requests` | Master-detail: row selection opens stock impact preview (on-hand before, counted/adjustment, delta with increase/decrease tone, current Tryton on-hand all locations + by-location breakdown via lookup), detail grid, posting timeline (requested → decision → Tryton posting with move/reference/attempts/error → reconciliation), reason chips, date filters, CSV export of filtered rows, confirm modals (approve explains stock unchanged until posting; reject requires note), post & reconcile actions in detail, status KPIs |
| `/stock-valuation` | Header export buttons, filters (SKU/product search, stock filter all/in stock/zero/negative, sort by SKU/value/qty), zero/negative/no-value badges, totals footer row for filtered rows, GL tie / unallocated warnings, product detail panel with per-location table, empty-state explanation with CTAs (Goods receipts, Inventory requests, Journal vouchers), removed "Tryton GL" jargon |
| `/finance-reports` | KPI strip (revenue, expenses, net profit, closing cash, assets, liabilities+equity, TB debit/credit) with optional prior-period comparison deltas, click-through from trial balance / P&L / balance sheet rows to account ledger panel, ledger line → voucher drill-down, quick account-code lookup, print button + exports via `erpDownload`, empty-state CTAs to outbox/journal vouchers/goods receipts, clearer posted-ledger copy |
| `/bank-statements` | Two-step import wizard: upload → map/validate/commit with auto-detected CSV columns/aliases, per-row validation errors, debit/credit/net totals, running-balance opening/closing check, duplicate warning against existing statements by name or line count + total, MT940 transaction count preview; statements list with state/search filters, matched progress bars, draft checkboxes with select-all, bulk exact match (confirm modal, lookback/future days options), per-row match, expanded statement line table with match status/related invoice; raw `fetch` replaced by `erpFetch` |
| `/bank-reconciliation` | Difference walk (GL − posted statements = difference explained by direct GL, unmatched posted lines, draft statements), account cards with difference badge/status/unmatched detail (click fills bank account code), exact-match run for all draft statements with company id/lookback/future options and per-statement outcome badges, inline "bank fee / interest" voucher request form (maker-checker, appears on Journal vouchers for a second operator), statement state/to-reconcile filters, snapshot CSV export, session reconciliation checkpoints |
| `/reconciliation` | Reframed as COD reconciliation (admin COD ledger vs posted ledger), matched/exception KPIs, all/exception/matched filters + seller search, row selection detail panel with resolution path links (outbox monitor retry, COD collections, settlement statements) and re-check action, CSV export, automatic session history of reconciliation checks, clearer copy |
| `/settlement-statements` | Removed dead-end "Simulated ledger / No payout execution" badges; period status badge; KPI strip; status chips (all/due/part-paid/paid/overdue) + seller/statement search; totals footer row; confirm modals replacing `window.confirm` for close period and Post to Tryton (with journal amounts); bulk **receipts run** panel (select sellers with balance due, per-seller reference UTR/UPI/NEFT, shared run note, confirm, per-seller results) using existing receipt mutation; Statements CSV export; Print; links to COD collections, reconciliation, journal vouchers |
| `/cod` | Split into components: `cod/components/approvals-panel.tsx` (maker-checker inbox with modal-based approve/reject, note/reason validation, no `window.prompt`) and `cod/components/collections-table.tsx` (sticky header, overflow-x wrapper, record/correct + printable receipt actions). Page keeps collections/policies/dues tabs and adds printable receipt window for collected/short rows with HTML-escaped values and Print/Save-as-PDF |

## Verification evidence

```
Local build (services/backend): npm run build --workspace @acme/admin
  tsc -b + vite build clean (4136 modules transformed, built in ~28s)
Experience API: bunx tsc --noEmit -> exit 0; bun test -> 204 pass / 0 fail, 1375 expect() calls, 32 files

Production deploy:
  bazarbee-production-medusa-api-1    | bazarbee-prod-medusa:c5580371-ui2       | healthy
  bazarbee-production-medusa-worker-1 | bazarbee-prod-medusa:c5580371-ui2       | up
  bazarbee-production-experience-api-1| bazarbee-prod-experience-api:602f9491-vouchers | healthy
  bazarbee-production-event-workers-1 | bazarbee-prod-experience-api:602f9491-vouchers | up

Admin bundle markers in container (mercur-admin-BqVkE4N7.js):
  journal-vouchers: present, goods-receipts: present, inventory-transfers: present,
  low-stock: present, stock-counts: present, inventory-batches: present, landed-costs: present,
  rfqs: present, vendor-payments: present, purchase-analytics: present

Admin proxy routes (signed-out -> 401, registered):
  GET  /admin/buildkart/inventory/batches -> 401
  POST /admin/buildkart/inventory/barcode/lookup -> 401
  GET  /admin/buildkart/inventory/count-cycles -> 401
  GET  /admin/buildkart/finance/vouchers -> 401
  GET  /admin/buildkart/procurement/rfqs -> 401
  GET  /admin/buildkart/finance/vendor-payments/bills -> 401
  GET  /admin/buildkart/finance/reports/purchase-register -> 401

Public: https://api.gobazarbee.com/health 200; https://gobazarbee.com 200; https://ops.gobazarbee.com 302 (Cloudflare Access)
```

## Limitations / what still needs review

- **No signed-in visual QC**: `ops.gobazarbee.com` is gated by Cloudflare Access / SSO, so
  screens were verified by strict TypeScript + production Vite build + bundle-marker presence in
  the deployed container, not by browser screenshots. A signed-in operator should click through
  the 10 new screens and the 9 refactored screens once; layout/spacing tweaks may be needed.
- **Role-aware button hiding is not implemented** in the UI; permissions remain enforced
  server-side (buttons show and the API returns 403). Maker-checker rules are enforced by the APIs
  (vouchers, COD approvals, COD receipts role) and surfaced by the UI.
- **Bank matching** stays exact-match with optional date window; fuzzy/rule-based suggestions are
  not implemented. **Cost-centre filters** are not available in the posted-ledger API.
- **PDF exports**: finance/stock exports are server-side XLSX/PDF; COD receipts and settlement/statement
  printing use browser print / Save-as-PDF (no server-side receipt PDF generator).
- **Settlement receipts maker-checker**: receipt entries carry mandatory references and are
  permission-gated server-side; a separate four-eyes approval on settlements receipts would need a
  backend workflow (same pattern as vouchers).
- **Landed cost GL true-up** is recorded on the receipt allocation, not auto-posted; post a journal
  voucher if the accounting treatment requires capitalising charges.
- **Tryton lot tracking** remains an experience-DB registry (no `stock_lot` module installed).

## Still blocked on business inputs (Phase 0.2 / 0.5 and data gaps)

1. **Phase 0.2 opening stock**: credible physical count quantity per SKU (and location) from the
   business — the current Medusa inventory level sum is legacy noise (~1.385 bn) and cannot be used.
   Once provided, opening stock can be posted via Inventory requests / Stock count cycles.
2. **Phase 0.5 opening balances**: opening trial balance and bank opening entries from the
   accountant (balances by ledger account as of the cut-off date), posted via Journal vouchers.
3. Real seller GSTIN/legal name/address profile for e-invoice/e-way (POST seller profile), product
   `gst_rate` metadata + missing HSN, stale Tryton product template cleanup (e.g. `6LV4M-PM`),
   and a decision on installing Tryton `stock_lot` if lot-level Tryton moves are wanted.
