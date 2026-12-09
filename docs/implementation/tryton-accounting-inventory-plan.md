# Tryton accounting and inventory implementation plan

**Status:** Deployed to production 2026-12-09 (release `a011ca45`); read-only QC
passed; authenticated browser QC pending
**Scope:** BazaarBee marketplace on Tryton as the single accounting and inventory system of record
**Decision owner:** Finance/CA with engineering and operations
**Related:**
- `docs/architecture/finance-tryton-account-mapping.md`
- `docs/architecture/finance-indian-trading-chart-of-accounts.md`
- `docs/updates/update-03-finance-flow-visual-qc-erpnext-benchmark.md`

> This is an implementation plan, not tax advice. TCS 0.5% was approved on
> 2026-12-09 and 194-O remains disabled; broader account/GST/tax treatment still
> requires CA/finance approval before configuration is treated as final.

---

## 1. Purpose

Make Tryton the **only system of record** for:

1. **Accounting** — general ledger, receivables, payables, payments, bank reconciliation,
   taxes, period close and financial reporting.
2. **Inventory quantities** — seller-owned stock, reservations, shipments, returns,
   adjustments, procurement and BazaarBee Trading valuation.

The BazaarBee admin remains the marketplace operations console and COD subledger. It
records operational events and posts them to Tryton; it does not own balances or stock.

## 2. Definition of done

### Accounting

- Every legal entity has an approved chart of accounts, journals, sequences, taxes and
  open periods.
- Seller receivable, seller payable, customer AR and supplier AP are party subledgers
  with invoices/bills, payments, allocations and ageing.
- Bank and cash accounts reconcile to imported statements.
- COD dues, COD receipts, prepaid sales, payouts, refunds, adjustments and write-offs
  post to Tryton exactly once.
- Period close locks the books; Trial Balance, P&L, Balance Sheet and Cash Flow are
  produced from Tryton.
- GST on commission, TCS and statutory exports are produced from reconciled data.
- No production posting depends on a manually run CSV or a console script.
- Admin-vs-Tryton reconciliation shows zero unexplained difference.

### Inventory

- Seller-owned stock is tracked per seller with quantity, location, reservations and ATP;
  it carries **no BazaarBee valuation or COGS**.
- BazaarBee Trading stock is valued at **weighted average** with COGS posted to its books.
- Purchase order → receipt → supplier bill → payment works end to end.
- Shipments, returns, stock counts, transfers and approved adjustments update Tryton.
- Negative stock is prevented or explicitly overridden with an audit trail.
- The Trading stock valuation report ties to the Trading general ledger.

## 3. Current state (audited)

| Item | State |
|---|---|
| Tryton version | 8.0.11 |
| Activated modules | account, account_invoice, account_invoice_stock, account_product, company, country, currency, ir, party, product, purchase, purchase_request, res, sale, stock, stock_supply |
| Chart of accounts | 107 accounts: 31 platform + 76 trading |
| Journals / taxes | 12 journals, 12 taxes |
| Parties / products / locations | 6 parties, 8 products, 8 stock locations |
| Stock moves | 17; no valuation postings |
| Accounting moves | **0** |
| Accounting adapter | `services/backend/scripts/tryton/post-journal.py` — manual, dry-run first |
| Stock adapter | `TrytonErp` — variant sync, reserve/commit/release, ATP summary, adjustment posting |

### Gaps found in the audit

- `account_payment`, `account_statement`, `account_stock_continental`/`anglo_saxon` and
  `account_dunning` are **not installed and not present in the running Tryton image**.
- Core `stock_move` has **no owner field**, and no consignment module is available.
- `post-journal.py` has no posting-reference uniqueness or outbox; a retry can duplicate
  a move.
- `postStockAdjustment` returns an operation key but does not persist it on the move,
  so the stated idempotency guard was incomplete.
- Stock moves are created with zero cost; they cannot support weighted-average valuation
  as written.
- Shipment tables exist in the database while their modules are absent from the image.
  The database and image module sets must be reconciled before shipment features are used.

### Implemented and deployed to production

The foundation and posting slice are **deployed to production** (2026-12-09,
release `a011ca45`; backup and rollback in `production-authorization.md`). The
isolated QC evidence below was completed before deployment:

- The Tryton image definition now pins `account_payment`, `account_statement`,
  `account_stock_continental`, `account_dunning`, `purchase` and `purchase_request`.
- A custom `bazarbee` module adds `bazarbee_reference` to `account.move` and `stock.move`.
  Partial unique indexes enforce one posting per reference.
- `TrytonPostingService` posts balanced journals with reference lookup and draft cleanup.
- `TrytonPostingOutbox` stores pending journals and retries them without duplicates.
- `enqueueCodSettlements` turns COD statement rows and receipts into outbox postings.
- The admin **Post to Tryton** action posts the selected settlement period through the
  outbox; a full dues → two-receipt cycle has been verified.
- COD dues and receipt posting maps enforce balanced components.
- `TrytonErp` creates one storage location per seller and persists the reservation and
  adjustment reference on the stock move.
- `provision-stock.py` creates seller storage locations; `idempotency.sql` creates the
  reference indexes.
- The repository `services/tryton` image builds with all required modules and the custom
  module present.
- A complete purchase → receipt → supplier bill → reconciled payment cycle is verified in
  isolation, including stock valuation and payable reconciliation.
- Bank-statement line reconciliation, automatic statement-to-invoice matching, a
  GST/TCS report from posted tax lines, and a closed period that rejects new postings
  are verified in isolation.
- The admin lists bank statements with per-line match state and runs invoice matching
  from a review screen; a mocked authenticated render QC is captured.
- CSV/MT940 import creates draft statements; the imported bank lines were reconciled
  (ids 4/5) and statement 3 now reports `to_reconcile=False`.
- The admin-vs-Tryton COD dues/receipts monitor returns zero unexplained difference
  (₹158.16 on both sides) with a rendered finance screen.
- Seller-owned shipment, return and stock-count flows are idempotent (10 → 8 → 9 → 8).
- Seller stock can be returned to the supplier idempotently (5 → 3, move 55) and an
  over-return is blocked by the stock guard.
- Admin stock counts snapshot Tryton on-hand, require a different approver, and post with
  an idempotent key. QC: 8 → 7 (move 56) and a zero-variance no-op, with
  requested/approved/posted/reconciled audit events.
- Trial Balance/P&L, Balance Sheet and direct Cash Flow are generated from posted
  lines. The isolated India TB balances at ₹316.32, the Balance Sheet balances at
  ₹158.16 with ₹119.70 current profit, and cash flow reconciles to ₹158.16 of COD
  receipts.
- The bank-vs-GL monitor compares posted/draft statements with the GL bank account and
  separates direct GL. Trading QC explains the ₹100 difference and flags two unmatched
  posted lines and one draft statement.
- Financial and stock-valuation reports export to XLSX and PDF; QC verifies the file
  signatures, sheet names and row counts.
- Prepaid, payout, refund and adjustment events post through the outbox with stable
  references. QC posted moves 69–72, retried each event to the same move, and recorded
  one audit event per type. The staging rollout checklist is
  `docs/implementation/tryton-staging-rollout-checklist.md`.
- BazaarBee Trading shipment COGS posts through `stock.move.do` (2 units at ₹15 →
  inventory credit ₹30, COGS debit ₹30) and is idempotent on the operation key.
- The Trading stock-valuation report is GL-backed by product/location: ₹1,035.00 at
  2026-12-31, equal to GL 1100 and the Balance Sheet 1100, with unallocated GL ₹0.00.
- Admin procurement creates and receives Tryton purchase orders and posts supplier
  bills; the same reference/move state is idempotent. Supplier bills can be paid
  through the PAYOUT journal and reconciled to the payable line (invoice 15 via move
  73; repeatable invoice 16 via move 78).
- One Tryton service user per company (`bazarbee.india`, `bazarbee.trading`) with
  distinct marker groups fixes the rule-cache flapping. `TrytonCompanies` routes
  reports, stock, procurement and bank reads to the company client. Interleaved QC:
  India 3 account/10 stock moves, Trading 42/38, zero cross-company rows and zero
  context leaks. The image was rebuilt with the latest `cache.py`
  (`bazarbee-tryton:qc-plan2`); the reset RPC remains as a fallback.
- Finance/AR/AP/Warehouse/Auditor groups and model access are provisioned. With
  `_check_access=True`, warehouse is denied account moves, invoices and payments;
  auditor is read-only; AR/AP have read/write/create without delete; Finance has full
  access. `provision-roles.py` maintains the default-deny baseline.
- Record rules scope AR to customer invoices/receivable payments and AP to supplier
  bills/payable payments, and hide cash/statement journals from both.

QC evidence is recorded in `docs/implementation/tryton-accounting-inventory-qc.md`.

## 4. Decision record

| Decision | Value | Status |
|---|---|---|
| Marketplace entity | BazarBee India — commission, seller receivable/payable, GST/TCS; no goods inventory | Confirmed |
| Trading entity | BazarBee Trading — only for goods BazaarBee owns; carries inventory valuation and COGS | Confirmed; activation depends on business use |
| Seller stock | Seller-owned; Tryton tracks quantity and ATP, not BazaarBee valuation | Confirmed |
| Valuation | Weighted average, BazaarBee Trading only | Confirmed |
| Commission GST | 18% | Confirmed |
| TCS | 0.5% | Approved (2026-12-09) |
| 194-O | Not applied; TDS withholding disabled | Disabled (2026-12-09) |
| Opening balances | Zero | Assumed |
| Roles | Finance, AR, AP, Warehouse, Auditor | Confirmed |

## 5. Target architecture

### 5.1 System boundaries

| System | Owns |
|---|---|
| **Tryton** | Chart of accounts, journals, taxes, periods, parties, invoices, bills, payments, bank statements, stock quantities, stock locations, stock moves, procurement, valuation (Trading), financial reports |
| **BazaarBee admin** | Orders, catalog, sellers, COD collection workflow, dues statements, payouts workflow, operational audit |
| **Medusa / storefront** | Product presentation and a cached ATP read; never the stock truth |
| **Experience API** | Operational subledger, posting outbox, reconciliation reads, seller projections |

### 5.2 Posting path

```
Admin / Medusa event
        │
        ▼
Posting outbox (unique reference, payload, status)
        │
        ▼
Posting worker ──► Tryton RPC ──► account.move / stock.move
        │
        ▼
Tryton move ID stored on the source record
        │
        ▼
Reconciliation job compares admin totals to Tryton lines
```

Rules:

1. One source document produces at most one Tryton move.
2. The posting reference is unique and is stored on both sides.
3. Retries return the existing move instead of creating a second one.
4. A failed posting stays in the outbox with a reason; it is never silently dropped.
5. Posting fails closed when an account, tax, party, period or mapping is missing.
6. No direct SQL writes to Tryton; all writes go through the RPC service account.
7. Posted documents are corrected by reversal, not by editing.

### 5.3 Seller-owned stock model

Core Tryton has no owner field on stock moves and no consignment module in the image.
The plan therefore uses **one storage location per seller** under a `Seller Stock`
parent (for example `SELLER-<seller_id>`).

- Receipts into seller stock, reservations, shipments and returns move between the
  seller location and the customer/supplier locations.
- ATP and reservations are calculated per seller location.
- BazaarBee India posts **no inventory value or COGS** for these moves.
- If goods from multiple sellers must share one physical bin with ownership preserved,
  a custom owner dimension/module is required. That is a separate decision and is not
  assumed here.

### 5.4 BazaarBee Trading stock

- Separate company and warehouse.
- Products carry cost; moves carry `cost_price`.
- The core product cost method `average` plus `account_stock_continental` (or
  `anglo_saxon`, subject to finance approval) provide weighted-average valuation and COGS.
- Verified: `configure-costing.py` sets the Trading multivalue method and company
  default; 10 @ ₹10 + 10 @ ₹20 gives product cost ₹15.0000 and ₹225.00 COGS for 15
  units on the isolated image.
- Optional fallback: native `product_cost_fifo` posts ₹200.00 for the same layers; it is
  installed but is not the configured valuation policy.
- COGS posts when the Trading delivery/shipment is completed.
- Trading opening balances are zero.

## 6. Module and configuration baseline

### 6.1 Modules to add

| Module | Purpose |
|---|---|
| `account_payment` | Receipts, payments, allocations |
| `account_statement` | Bank statements and reconciliation |
| `account_stock_continental` or `account_stock_anglo_saxon` | Stock valuation and COGS |
| `product` cost method `average` | Weighted-average product cost (core field, no separate module) |
| `product_cost_fifo` | Optional FIFO fallback (verified, not the configured policy) |
| `account_dunning` | Optional credit control |
| `bazarbee` (custom) | Posting reference on account.move and stock.move |
| Shipment modules | Verify and activate if shipment documents are required |

The running image does not contain these modules. A custom Tryton image pinned to
8.0.11 is required, followed by a staging database upgrade and module activation test.
The module set in the image and the module records in the database must be reconciled;
orphan shipment tables must not be relied on.

### 6.2 Configuration to complete

- Companies, fiscal years and periods.
- Bank, cash and clearing accounts; payment methods; statements.
- Journals and sequences for COD dues, COD receipts, prepaid, payouts, refunds and
  adjustments.
- Taxes: commission GST 18%, TCS, input GST where applicable.
- Seller, buyer and supplier parties with stable codes.
- Products: SKU, UoM, account category, cost (Trading only).
- Seller stock locations and the Trading warehouse.
- Account categories mapping stock, COGS and price difference accounts.
- The `bazarbee` module and its reference indexes (`idempotency.sql`).
- Roles and record rules for finance, AR, AP, warehouse and auditor.

## 7. Implementation stages

Stages are sequential gates, not a schedule.

### Stage A — Decisions and platform readiness

**Scope:** Confirm the decision record; approve the module set; build the custom Tryton
image; reconcile the database module set; validate backup and restore.

**Deliverables:** signed decision record; module/image manifest; staging upgrade result;
restore-tested backup.

**Gate:** Tryton starts with the required modules active; the database has no orphan
module tables; restore is proven.

### Stage B — Tryton foundation

**Scope:** Configure companies, chart, journals, taxes, periods, parties, products,
locations, account categories and roles. Execute manual golden cycles in Tryton.

**Golden cycles:**
- Purchase order → receipt → supplier bill → payment.
- Sales order → delivery → customer invoice → payment.
- Stock count/adjustment → valuation → COGS for Trading.
- Bank statement → reconciliation.
- Period close → Trial Balance, P&L, Balance Sheet.

**Gate:** Trial Balance balances; the Trading stock valuation report ties to the GL;
roles cannot perform prohibited actions.

### Stage C — Accounting integration

**Scope:** Replace the manual journal script with the outbox-based posting service.
Implement posting maps for COD dues, COD receipts, prepaid sales, payouts, refunds,
adjustments, bad debt and rounding. Add idempotency, retries and reconciliation.

**Gate:** A controlled COD cycle and a controlled prepaid cycle post exactly once; a
retried request produces no duplicate move; the Tryton Trial Balance matches the admin
journal export.

### Stage D — Inventory and procurement integration

**Scope:** Map SKUs, UoMs, warehouses and seller locations. Connect reservation,
commitment, shipment, return and adjustment events to Tryton stock moves. Configure
Trading weighted-average valuation. Enable purchase order → receipt → bill → payment
and replenishment.

**Gate:** Tryton ATP matches the storefront within defined tolerance; seller stock has
no valuation postings; Trading COGS posts per shipment; the valuation report ties to
the Trading GL; negative stock is prevented; a purchase cycle completes.

### Stage E — Payments, bank, tax and close

**Scope:** Seller receipts and payouts through `account_payment`; bank statement import
and reconciliation; AR/AP ageing; GST/TCS reporting and exports; period close and lock.

**Gate:** Receipts and payouts reconcile to the bank; one full accounting period closes
with CA-reviewed statements; no posting is possible into a closed period.

### Stage F — Reporting and controls

**Scope:** Finance views sourced from Tryton; admin-vs-Tryton reconciliation monitor;
audit trail review; segregation-of-duties tests; reversal procedures.

**Gate:** Recurring reconciliation shows zero unexplained difference; audit roles are
read-only; every correction leaves a trace.

### Stage G — Shadow posting and cutover

**Scope:** Post real events in shadow mode alongside existing operations; resolve
defects; freeze legacy CSV posting; enable production posting; execute the first live
COD and stock cycles.

**Gate:** Finance signs off the first reconciled production period; rollback is tested;
runbooks and ownership are in place.

## 8. Posting and event contracts

| Event | Source | Tryton result |
|---|---|---|
| COD dues raised | Dues statement | Journal: seller receivable, commission revenue, GST, TCS, fee, adjustment |
| COD dues receipt | Receipt record | Payment: cash/clearing against seller receivable |
| Prepaid sale | Order/payment | Journal: clearing, seller payable, commission, GST, TCS, fee |
| Seller payout | Payout batch | Payment: seller payable against bank |
| Refund / credit note | Return/refund | Reversal of commission, GST and TCS; payable adjustment |
| Bad debt / waiver | Finance approval | Adjustment against seller receivable |
| Stock reservation | Checkout | Stock move to assigned state |
| Shipment | Shipment completion | Stock move done; COGS only for Trading |
| Return | Return receipt | Return move and credit note |
| Stock adjustment | Approved request | Stock move with stored operation key |
| Purchase receipt | Goods receipt | Stock move in; bill and payment in Tryton |

Each contract carries: source system, source document ID, unique posting reference,
company, currency, amount in minor units, party, date, and payload version.

## 9. Data ownership

| Data | Owner |
|---|---|
| Seller/buyer/supplier party | Tryton |
| Product commercial data and offers | Admin/Medusa |
| Product cost and account category | Tryton |
| Stock on hand, reservations, shipments | Tryton |
| Purchase orders, receipts, bills, payments | Tryton |
| COD collection and dues statement | Admin subledger |
| GL, bank reconciliation, financial reports | Tryton |
| Seller payable and payout ledger | Tryton |

## 10. Roles and segregation of duties

| Role | Permitted | Prohibited |
|---|---|---|
| Finance manager | Configure taxes/journals, approve commission overrides, close periods, approve write-offs | Capture cash, create payouts |
| AR | Seller dues, receipts, customer invoices, collection follow-up | Approve write-offs, close periods |
| AP | Supplier bills, payout preparation, payment runs | Approve payouts, reconcile own payments |
| Warehouse | Receipts, shipments, transfers, counts, adjustment requests | Accounting postings, payment approval |
| Auditor | Read-only across books, stock and audit trail | Any posting |

Rules:

- Requester and approver are always different users.
- Cash corrections above the approved threshold require a second finance approval.
- Every commission override requires a second approval.
- Payouts above the approved threshold require a second approval.
- Write-offs above the approved threshold require a second approval.
- Reopening a closed period requires two approvers and a reason.
- The user who records a bank receipt cannot be the user who reconciles it.
- Auditors cannot hold a posting role.

Enforcement note: Tryton treats a model with no access record as unrestricted. The
provisioning script keeps an all-false global `account.move` / `account.move.line`
record so users without an explicit BazaarBee grant are denied. Access-denial tests
must set `Transaction().context['_check_access'] = True`, as the RPC server does.

### Proposed approval thresholds

These are starting assumptions for finance to confirm or replace:

| Action | Second approval required above |
|---|---|
| Cash correction | ₹50,000 |
| Commission override | Any amount |
| Seller payout | ₹1,00,000 |
| Dues write-off | ₹10,000 |
| Period reopen | Any period |


## 11. Acceptance criteria

### Accounting

- Chart, taxes, journals and periods match the approved configuration.
- Every financial event posts exactly once and stores its Tryton move reference.
- Seller receivable/payable and customer/supplier balances agree with subledger reports.
- Bank and cash accounts reconcile; unreconciled items are visible and owned.
- Trial Balance, P&L, Balance Sheet and Cash Flow are produced from Tryton.
- GST/TCS reports and exports reconcile to posted tax lines.
- Closed periods reject new postings.

### Inventory

- Seller stock quantities and ATP are correct per seller location.
- No valuation or COGS posts for seller-owned stock in BazaarBee India.
- Trading stock uses weighted average; COGS posts per completed shipment.
- Purchase, receipt, bill and payment reconcile end to end.
- Returns and adjustments are traceable to their source documents.
- Negative stock is blocked or explicitly overridden with audit evidence.

### Integration and controls

- Duplicate retries produce no second Tryton move.
- Failed postings are visible, retryable and never silently dropped.
- Reconciliation shows zero unexplained difference before production reliance.
- Every correction is a reversal with a reason and an audit record.
- Access follows the role matrix and segregation rules.

## 12. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Module/image mismatch | Build a pinned custom image; reconcile database modules; test upgrade on a restored copy |
| No owner field/consignment module | Use one storage location per seller; treat shared-bin ownership as a separate decision |
| Duplicate journal postings | Outbox, unique posting reference, stored Tryton move ID, retry lookup |
| Zero-cost stock moves | Set product cost and valuation before Trading go-live; block zero-cost completion where valuation applies |
| Two stock truths | Disable Medusa as stock master; serve only cached ATP reads |
| Seller stock valued by mistake | Separate seller locations and posting rules; assert no valuation lines for seller moves |
| Tax/TCS uncertainty | CA sign-off gate before enabling statutory exports |
| No real shipments or collections in production | Execute controlled test cycles before enabling live posting |
| Period or mapping drift | Fail closed on missing/closed period or mapping; reconciliation monitors |
| Role conflict | Enforce requester/approver separation and read-only auditor access |

## 13. Out of scope

- Seller bookkeeping in Tryton; sellers remain responsible for their own books.
- Valuation or COGS for seller-owned stock in BazaarBee India.
- Custom ERP screens inside the admin; finance works in Tryton.
- Multi-currency beyond the approved scope.
- Payroll, fixed assets and direct tax filing, unless separately approved.
- Automated payout execution with a bank/provider until a separate change is approved.

## 14. Approvals required

1. Final chart and tax codes (finance/CA). TCS 0.5% approved and 194-O disabled on
   2026-12-09; see `docs/implementation/finance-approvals.md`.
2. Module set and custom Tryton image release (engineering/finance).
3. Trading company activation and weighted-average policy (business/finance).
4. Role matrix and approval thresholds (operations/finance).
5. Production enablement after the shadow-posting gate (human authorization).
