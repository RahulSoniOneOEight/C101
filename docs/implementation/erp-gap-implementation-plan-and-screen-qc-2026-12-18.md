# ERP gaps — implementation plan + screen QC (inventory, purchase, accounting) — 18 Dec 2026

Scope: close the gaps found in `erp-benchmark` (BazarBee/Tryton vs ERPNext v15–16 and TallyPrime)
and QC every admin screen in the ERP flow against those benchmarks.
Legend: ✅ in use · 🟢 built in code, not exercised in production · 🟡 basic/partial · ❌ absent.

## Part A — Implementation plan

### Phase 0 — Make the ERP operational (highest value, no new concepts) — ~3 days

| # | Item | Why | Where |
|---|---|---|---|
| 0.1 | Sync **all 102 active products** to Tryton items (only 9 exist today) with UoM + HSN | inventory, purchase and invoices all key off Tryton products | `erp.ts syncVariant` + one-off backfill script from active offers |
| 0.2 | Opening stock per seller location for every SKU (`stock_inventory` + `stock_count` posting) | today 17 reservations point at stock that was never received; stock-outs/valuation are fiction | new script + admin screen (see QC "Opening balances wizard") |
| 0.3 | Vendor master in Tryton (GSTIN, address, payment term) + supplier seed | purchase orders need real suppliers (6 parties exist, no supplier onboarding) | `party_party` + admin Vendor master screen |
| 0.4 | Drain `tryton_posting_outbox` for real orders (prepaid, COD dues, refund, payout) and verify first GL moves | 0 account moves in prod; the posting pipeline is built but never ran on live data | outbox monitor screen + drain endpoint |
| 0.5 | Opening trial balance / bank opening entries | P&L / BS are empty without opening balances | journal entry screen (Phase 1.4) |

Acceptance: every active SKU has stock on hand & a valuation; first order posts a balanced move
(debit = credit); trial balance balances; outbox empty.

### Phase 1 — Accounting usable + GST compliance — ~8–10 days

| # | Item | Benchmark reference |
|---|---|---|
| 1.1 | **GST returns pack**: GSTR-1 / GSTR-3B working (outward supplies register, HSN summary, tax split CGST/SGST/IGST) as CSV/Excel export | ERPNext GST reports; Tally GSTR-1/3B |
| 1.2 | **E-invoice / e-way bill queue**: invoice fields (GSTIN, POS, HSN), IRP payload export + status tracking (manual upload acceptable first) | ERPNext India Compliance; Tally e-invoice/e-way |
| 1.3 | **AR/AP ageing + party statement** screen (30/60/90 buckets, drill to invoice) | ERPNext AR/AP report; Tally bills receivable/payable |
| 1.4 | **Journal voucher / expense entry / credit-debit note** screen (double-entry with balance check, attachment, approval) | ERPNext Journal Entry; Tally Journal/Credit Note |
| 1.5 | **TCS rate to data** (config table + effective date, not a code constant); TDS/194-O stays off until written approval | ERPNext TDS/TCS; Tally TDS/TCS |
| 1.6 | **Outbox monitor**: failed postings list, retry, last error, correlation id | internal best practice |
| 1.7 | Account-ledger drill-down from Financial Reports (account → moves → voucher/Tryton ref) | ERPNext/Tally drill-down |

Acceptance: one full month of orders produces balanced GL, GSTR-1 export matches sales register,
ageing reconciles to GL control accounts.

### Phase 2 — Inventory depth — ~8–10 days

| # | Item | Benchmark reference |
|---|---|---|
| 2.1 | **Stock transfers** between locations/sellers with in-transit state | ERPNext Material Transfer; Tally Stock Journal/godown transfer |
| 2.2 | **Batch / expiry / serial tracking** (Tryton `stock.lot`; optional per product) | ERPNext batches/serials; Tally batches & expiry |
| 2.3 | **Landed cost** on purchase receipt (freight, duty, insurance allocation by value/qty/weight) | ERPNext Landed Cost Voucher; Tally additional cost |
| 2.4 | **Reorder levels + low-stock dashboard** with suggested draft POs | ERPNext reorder/auto PO; Tally reorder report |
| 2.5 | **Stock count cycles** (cycle count schedules, variance report with valuation impact) | ERPNext Stock Reconciliation/cycle count; Tally physical stock |
| 2.6 | Barcode scan input on count/issue screens (hardware optional) | ERPNext barcode; Tally barcode |

Acceptance: count → approve → post shows qty & valuation delta before commit; low-stock list
drives draft POs.

### Phase 3 — Purchase depth — ~10–12 days

| # | Item | Benchmark reference |
|---|---|---|
| 3.1 | **PO detail screen**: lines, taxes, expected delivery, terms, attachments, status pipeline | ERPNext Purchase Order; Tally Purchase Order |
| 3.2 | **GRN with partial receipt, over/under tolerance, QC accept/reject** → returns to vendor | ERPNext Purchase Receipt + QC; Tally receipt note |
| 3.3 | **3-way match** PO ↔ GRN ↔ vendor bill with mismatch flags before `bill` | ERPNext 3-way matching |
| 3.4 | **RFQ → supplier quotation comparison → award to PO** | ERPNext RFQ/supplier quotation |
| 3.5 | **Vendor payment scheduling** (due dates, advances, partial payments, payment run) | ERPNext Payment Entry/terms; Tally bill-wise |
| 3.6 | **Purchase register & vendor scorecard** (price trend, on-time, rejection rate) | ERPNext purchase analytics; Tally purchase register |

Acceptance: PO → partial GRN → bill → payment reconciles to GL with vendor ageing; over-bill
blocked.

### Phase 4 — deferred (not needed now)
Multi-currency, fixed assets, budgeting, cost centres, full manufacturing.

---

## Part B — Screen-by-screen QC (source review + ERPNext / TallyPrime benchmark)

Cross-cutting best practices applied to every spec: status pipeline chips; money right-aligned
with Indian grouping; server-side search/filter/pagination persisted in URL; skeleton / empty /
error states with a recovery CTA; confirmation dialog explaining posting impact (qty, value, GL
accounts); audit timeline (who / when / why / Tryton ref); permission-aware disabled actions with
reason; combobox pickers instead of raw IDs; no raw error strings; CSV/PDF export; responsive
table wrapper.

| Screen (file, size) | Today | Strengths | QC gaps vs benchmark | Spec to build |
|---|---|---|---|---|
| **Procurement** `procurement/page.tsx` (431) | PO list + inline create form (supplier code, SKU, qty, price, ref) + receive / bill / pay actions | Whole PO→receive→bill→pay flow in one place; calls real Tryton endpoints | Free-text supplier code & SKU (ERPNext/Tally use pickers); no PO detail (taxes, terms, expected date, attachments); no status pipeline (draft→confirmed→received→billed→paid); no search/filter/pagination; receive/bill/pay lack impact confirmation; pay amount free-text without overpay guard; no Tryton ref shown after posting; no empty-state CTA | KPI header (open POs, awaiting GRN, bills due); filterable table with status chips; **PO detail drawer/page** with lines, GST split, GRN/bill/payment timeline & Tryton links; stepper action buttons with confirm modal (shows stock + GL impact); supplier & SKU combobox; partial receive; permission-aware buttons |
| **Inventory requests** `inventory-requests/page.tsx` (649) | Adjustment/count requests list, search, approve/reject, Post to Tryton, reconcile | Approval workflow + idempotent post + posting feedback (rare in this space) | Free-text "Seller id (optional)" & Company; no before/after preview (system qty vs counted qty, delta, valuation impact — ERPNext Stock Reconciliation shows this); approve/reject without reason policy/confirm; no timeline (requested→approved→posted→reconciled) or Tryton move ref; no pagination/date filter/export | Master-detail layout: request list + detail panel with lines (system qty, counted qty, delta, value), reason chips, evidence; confirm modals; posting timeline with Tryton move/reference; period-lock guard; filters status/seller/company/date; CSV export |
| **Stock valuation** `stock-valuation/page.tsx` (281) | Tryton GL valuation table: product, qty, average cost, locations | Real weighted-average valuation from Tryton; matches GL | No as-of date/filter/company selector; no totals row; no zero/negative-stock highlight; no export CTA in header; "Tryton GL" jargon; no pagination or grouping | Add as-of date + company + category filters, totals footer, negative/low stock badges, export button, link product → stock ledger; empty state explains no moves yet + CTA to post opening stock |
| **Finance reports** `finance-reports/page.tsx` (474) | Trial balance, P&L, balance sheet from Tryton GL; balanced flags; export | Real double-entry reports; balance assertions | Check period selector exists but no prior-period comparison or drill-down (ERPNext/Tally click account → ledger); no company/cost-centre filter; empty state "No posted moves" without CTA; no PDF print layout / cash-flow | Period + compare-to selector; drill-down row → account ledger with voucher & Tryton ref; export XLSX/PDF; KPI strip (revenue, expenses, profit, cash); empty state links to Outbox/Drain & Journal entry |
| **Bank statements** `bank-statements/page.tsx` (458) | CSV import, statement list, per-line match state | Import + match state visible | No import preview/column-mapping/validation step before commit (ERPNext shows preview & errors); no duplicate-file warning surfaced; no opening/closing balance check; no bulk match/unmatch; no filters by account/date/status | Stepper import wizard (upload → map columns → preview errors → commit); statement summary (opening, closing, difference); line table with filter & bulk match; link line → matched invoice/move |
| **Bank reconciliation** `bank-reconciliation/page.tsx` (303) | Per-account statement vs GL, difference, unmatched, to reconcile | Shows difference explicitly; exact-match guard | Exact match only (no rule-based/fuzzy auto-match like ERPNext/Tally); no create-missing-entry for bank charges/interest; no "reconcile/lock period" concept; no account overview or date range; unmatched rows lack quick actions | Account cards with difference badge; rule suggestions (narration/amount/date window) with accept/reject; "Add bank fee/interest entry" inline; reconcile lock with undo trail; filters |
| **Reconciliation** `reconciliation/page.tsx` (255) | Admin COD dues/receipts vs Tryton side-by-side | Good invariant view | Read-only, no resolve CTA when mismatched; no period/company filter; raw "Admin ↔ Tryton" copy; no history of reconcile runs | Matched/unmatched badges + KPI; per-difference "Resolve" action (re-post / view outbox / open settlement); period selector; export |
| **Settlement statements** `settlement-statements/page.tsx` (688) | Monthly statements, commission, amount due, record dues receipt (UPI/NEFT ref required), post to Tryton, payout simulation label | Clear dues receipt flow; real Tryton posting action | "Simulated ledger / No payout execution" note without next step; no seller statement PDF/CSV to share; no payout run (select sellers → create payout → UTR → mark paid); no period/seller filters or status chips; commission/override controls have permission & maker-checker gaps (update-03) | Header actions: Generate statements, **Payout run wizard** (due sellers → amounts → payout account → UTR/ref → mark paid); statement detail with line breakdown + PDF/CSV; status chips; finance-role permissions + maker-checker on manual entries |
| **COD collections** `cod/page.tsx` (964) | Tabs Collections / Dues, filters, KPI cards, record cash / correction dialog with proof ref & reason, export CSV | Proof + reason required; filters; KPI cards; correction API exists | 964-line single file (maintainability); no visible **maker-checker approval inbox** for corrections (API exists, `cod_action_approval`); policy/commission overrides use `reconciliation.read` while cash correction needs `delivery.update` (update-03); no sticky header / mobile scroll wrapper; collected rows lack receipt PDF/share | Split into components (table, entry dialog, approvals); add **Approvals inbox** (pending corrections, approve/reject with note); role-based permissions; receipt PDF; sticky header + overflow wrapper |

### New screens to build (missing today)

| New screen | Benchmark to copy | Priority |
|---|---|---|
| Vendor master (list + detail: GSTIN, address, terms, bank) | ERPNext Supplier; Tally ledger | P0 (Phase 0) |
| Opening balances / opening stock wizard | ERPNext Stock Reconciliation + Opening Entry | P0 |
| PO detail (lines, taxes, terms, attachments, timeline) | ERPNext Purchase Order | P1 (Phase 3) |
| GRN + QC + 3-way match view | ERPNext Purchase Receipt | P1 |
| Journal / expense voucher + credit-debit note | ERPNext Journal Entry; Tally voucher | P1 |
| AR/AP ageing + party statement | ERPNext AR/AP; Tally bills receivable/payable | P1 |
| GSTR-1 / GSTR-3B export + e-invoice/e-way queue | ERPNext GST reports; Tally GST | P1 |
| Item master (HSN, UoM, tax, batch flag) | ERPNext Item | P1 |
| Reorder / low-stock dashboard | ERPNext reorder report; Tally reorder | P2 |
| Outbox monitor (failed Tryton postings, retry) | internal | P1 |

### Recommended order of work

1. **Phase 0 now** (items 0.1–0.5) — makes stock, purchase and reports truthful.
2. **Phase 1 finance/GST** in parallel with **screen refactors of Procurement + Inventory requests + Outbox monitor**.
3. **Phase 3 purchase depth** and **Phase 2 inventory depth** interleaved (GRN/3-way match before batch/landed cost).
