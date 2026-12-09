# Tryton accounting and inventory QC

**Scope:** Isolated verification of the implementation described in
`docs/implementation/tryton-accounting-inventory-plan.md`
**Environment:** Disposable Tryton 8.0.11 + PostgreSQL 16 containers on a private
network, separate from production
**Production change:** None. Production Tryton and the BazaarBee admin were not modified.

## 1. What was implemented

| Area | Change | File |
|---|---|---|
| Tryton image | Added payment, statement, stock valuation, dunning, purchase and purchase-request modules | `services/tryton/requirements.txt` |
| Tryton image | Copies the custom `bazarbee` module | `services/tryton/Dockerfile` |
| Tryton startup | Refreshes the module list, activates the new modules, optional idempotency indexes | `services/tryton/scripts/start.sh` |
| Tryton model | `bazarbee_reference` on `account.move` and `stock.move` | `services/tryton/modules/bazarbee/` |
| Tryton schema | Partial unique indexes for both reference fields | `services/tryton/scripts/idempotency.sql` |
| Posting service | Balanced journal posting with reference lookup, retry and draft cleanup | `services/experience-api/src/tryton/posting.ts` |
| Posting maps | COD dues and COD receipt builders with balance checks | `services/experience-api/src/tryton/posting-maps.ts` |
| Settlement service | Turns statement rows and receipts into stable outbox postings | `services/experience-api/src/tryton/settlements.ts` |
| Admin API | `POST /admin/buildkart/cod/statements/post` proxy with `finance.configure` | `services/backend/packages/api/src/api/admin/buildkart/cod/statements/post/route.ts` |
| Admin UI | **Post to Tryton** action on Settlements | `services/backend/apps/admin/src/routes/settlement-statements/page.tsx` |
| Outbox | Durable queue with pending/posting/posted/failed states and retry | `services/experience-api/src/tryton/outbox.ts` |
| Inventory | One storage location per seller; reservation and adjustment references persist on stock moves | `services/experience-api/src/tryton/erp.ts` |
| Provisioning | Creates seller storage locations | `services/backend/scripts/tryton/provision-stock.py` |
| Provisioning | Sets Trading weighted-average default and existing template methods | `services/backend/scripts/tryton/configure-costing.py` |
| Provisioning | Finance/AR/AP/Warehouse/Auditor groups, access records and default-deny baselines | `services/backend/scripts/tryton/provision-roles.py` |
| Reporting | GST/TCS totals from posted tax accounts | `services/backend/scripts/tryton/report-gst-tcs.py` |
| Bank matching | Exact statement-to-invoice matching with ambiguity guard | `services/experience-api/src/tryton/bank-matching.ts` |
| Bank statements API | List statements and line match state | `services/backend/packages/api/src/api/admin/buildkart/finance/bank-statements/route.ts` |
| Bank statements UI | List/match screen with unmatched details | `services/backend/apps/admin/src/routes/bank-statements/page.tsx` |
| Bank import | CSV/MT940 parser that creates draft statements | `services/experience-api/src/tryton/bank-statement-import.ts` |
| Bank import API | Import proxy for CSV/MT940 | `services/backend/packages/api/src/api/admin/buildkart/finance/bank-statements/import/route.ts` |
| Reconciliation | COD dues/receipts admin-vs-Tryton monitor | `services/experience-api/src/tryton/reconciliation.ts` |
| Reconciliation API | Finance reconciliation proxy | `services/backend/packages/api/src/api/admin/buildkart/finance/reconciliation/cod/route.ts` |
| Reconciliation UI | Admin-vs-Tryton monitor screen | `services/backend/apps/admin/src/routes/reconciliation/page.tsx` |
| Stock flows | Idempotent ship/return/count/supplier-return on seller stock | `services/experience-api/src/tryton/erp.ts` |
| Stock-flow QC | Supplier return seed/return/idempotency and stock guard | `services/experience-api/src/scripts/tryton-supplier-return-qc.ts` |
| Inventory request store | Adjustment/count drafts, decisions and postings | `services/experience-api/src/store/inventory-request-store.ts` |
| Stock count API | Admin stock-count draft proxy | `services/backend/packages/api/src/api/admin/buildkart/inventory/counts/route.ts` |
| Stock count UI | Count form, approval and Tryton post | `services/backend/apps/admin/src/routes/inventory-requests/page.tsx` |
| Stock count QC | API workflow, approval separation, idempotency, audit | `services/experience-api/src/scripts/stock-count-workflow-qc.ts` |
| Financial reports | Trial Balance, P&L, Balance Sheet and Cash Flow from posted lines | `services/experience-api/src/tryton/financial-reports.ts` |
| Stock valuation | GL-backed weighted-average value by product/location | `services/experience-api/src/tryton/stock-valuation.ts` |
| Stock valuation API | Finance proxy for the valuation report | `services/backend/packages/api/src/api/admin/buildkart/finance/reports/stock-valuation/route.ts` |
| Stock valuation QC | Ties report total to GL 1100 and the Balance Sheet | `services/experience-api/src/scripts/tryton-stock-valuation-qc.ts` |
| Bank reconciliation | Bank statements vs GL with direct/draft breakdown | `services/experience-api/src/tryton/bank-reconciliation.ts` |
| Bank reconciliation API | Finance monitor proxy | `services/backend/packages/api/src/api/admin/buildkart/finance/reconciliation/bank/route.ts` |
| Bank reconciliation UI | GL vs statement monitor screen | `services/backend/apps/admin/src/routes/bank-reconciliation/page.tsx` |
| Bank reconciliation QC | Statement/direct-GL/draft reconciliation check | `services/experience-api/src/scripts/tryton-bank-reconciliation-qc.ts` |
| Report exports | XLSX/PDF builders for financials and valuation | `services/experience-api/src/tryton/report-exports.ts` |
| Report export QC | File signatures, sheet names and row counts | `services/experience-api/src/scripts/report-exports-qc.ts` |
| Finance events | Prepaid/payout/refund/adjustment posting maps | `services/experience-api/src/tryton/posting-maps.ts` |
| Finance event API | Admin event endpoints and outbox drain | `services/experience-api/src/index.ts` |
| Finance event proxies | Admin proxies for the four event types | `services/backend/packages/api/src/api/admin/buildkart/finance/` |
| Finance event QC | Outbox, idempotency and audit check | `services/experience-api/src/scripts/finance-events-qc.ts` |
| Staging checklist | Rollout, QC gates, rollback and sign-off | `docs/implementation/tryton-staging-rollout-checklist.md` |
| Finance approvals | TCS 0.5% approval and 194-O disabled decision | `docs/implementation/finance-approvals.md` |
| Financial reports UI | Trial Balance and P&L screen | `services/backend/apps/admin/src/routes/finance-reports/page.tsx` |
| Render QC | Mocked authenticated bank-statement harness | `services/backend/apps/admin/preview/bank-statements.tsx` |
| Admin API | Match proxy for draft bank statements | `services/backend/packages/api/src/api/admin/buildkart/finance/bank-statements/[id]/match/route.ts` |
| Procurement | Create/list/receive Tryton purchase orders, post and pay supplier bills | `services/experience-api/src/tryton/erp.ts` |
| Procurement API | Purchase-order proxies | `services/backend/packages/api/src/api/admin/buildkart/procurement/` |
| Procurement payment API | Pay a bill and reconcile the payable line | `services/backend/packages/api/src/api/admin/buildkart/procurement/purchases/[id]/pay/route.ts` |
| Procurement UI | Admin procurement screen with Pay bill | `services/backend/apps/admin/src/routes/procurement/page.tsx` |
| Procurement payment QC | Payment, reconciliation and idempotency check | `services/experience-api/src/scripts/tryton-procurement-payment-qc.ts` |
| Tryton module | Rule-cache reset for multi-company switching | `services/tryton/modules/bazarbee/cache.py` |
| Provisioning | One single-company Tryton service user per company | `services/backend/scripts/tryton/provision-service-users.py` |
| Provisioning | Chart uses the configured INR currency instead of hard-coded currency id | `services/backend/scripts/tryton/provision-chart.py` |
| Tests | Posting and posting-map unit tests | `services/experience-api/src/tryton/posting.test.ts`, `posting-maps.test.ts` |
| QC script | Posts a journal and stock adjustment twice against an isolated database | `services/experience-api/src/scripts/tryton-accounting-qc.ts` |
| QC script | Exercises the outbox against a real PostgreSQL database and Tryton | `services/experience-api/src/scripts/tryton-outbox-qc.ts` |

## 2. Environment and guards

- Tryton: `8.0.11`
- Disposable containers: `bb-tryton-qc-pg`, `bb-tryton-qc-app`, network
  `bb-tryton-qc-net`
- Tryton database: `tryton_qc`
- Outbox database: `experience_qc`
- QC scripts refuse to run unless `TRYTON_QC=1`; they reject production hostnames and
  database names.
- No production credentials, data or containers were used.

## 3. Module activation evidence

```
account|activated
account_dunning|activated
account_invoice|activated
account_payment|activated
account_statement|activated
account_stock_continental|activated
bazarbee|activated
product_cost_fifo|activated
purchase|activated
purchase_request|activated
stock|activated
stock_supply|activated
```

The provisioned chart contains 31 platform accounts and 76 trading accounts, 12
journals and 12 taxes.

The repository Tryton image was also built and inspected:

```
Image: bazarbee-tryton:qc-plan
Digest: sha256:555382171a43d98862efe5f3c1030fb0d8cfd45f02b79c123bf7018b98866eb4

BAZARBEE_MODULE_PRESENT
MODULE_OK account_payment
MODULE_OK account_statement
MODULE_OK account_stock_continental
MODULE_OK account_dunning
MODULE_OK purchase
MODULE_OK purchase_request
MODULE_OK bazarbee
TRYTON_VERSION 8.0.11
```

## 4. Accounting QC

A COD dues journal was posted through `TrytonPostingService`:

```
Move: BBI-000003
Reference: QC-COD-2026-12-08-001
1200 Seller Receivable - COD Dues   debit 158.16
2200 GST Output - Commission        credit 21.55
2210 TCS Payable - GST              credit 16.91
4000 Commission Revenue - B2C       credit 119.70
Total debit 158.16 = total credit 158.16
```

Retry behavior:

```
first:  { moveId: 7, number: "BBI-000003", state: "posted", created: true }
retry:  { moveId: 7, number: "BBI-000003", state: "posted", created: false }
```

The unique index is present:

```
account_move_bazarbee_reference_uniq
stock_move_bazarbee_reference_uniq
```

A duplicate create with the same reference is rejected by PostgreSQL.

### 4.1 COD dues → receipt cycle

A statement with ₹158.16 dues and two receipts (₹58.16 + ₹100.00) was passed through
`enqueueCodSettlements` into the outbox and processed against Tryton:

```
COD-DUES:2026-12:sel_01M81RWH7P9AEFKB1R74JGS2G1  posted  BBI-000001
COD-RCPT:2026-12:sel_01M81RWH7P9AEFKB1R74JGS2G1:rcpt_qc_1  posted  BBI-000002
COD-RCPT:2026-12:sel_01M81RWH7P9AEFKB1R74JGS2G1:rcpt_qc_2  posted  BBI-000003
```

Resulting account balances:

```
1120 Cash / UPI Clearing - COD   debit 158.16   credit 0.00
1200 Seller Receivable - COD     debit 158.16   credit 158.16
2200 GST Output - Commission     debit 0.00     credit 21.55
2210 TCS Payable - GST           debit 0.00     credit 16.91
4000 Commission Revenue - B2C    debit 0.00     credit 119.70

receivable net = 0.00
clearing debit = 158.16
```

A second outbox run had no pending entries and created no duplicates.

## 5. Inventory QC

Seller locations were provisioned:

```
SELLER-sel_01M81RWHQ3THA8FH1PQZ0RTGK7 | Seller AquaFlow Supplies
SELLER-sel_01M81RWGR3YWGXS6M1YPMC75N1 | Seller BuildMaster Supplies
SELLER-sel_01M81RWH7P9AEFKB1R74JGS2G1 | Seller PowerMax Depot
SELLER-sel_01M81RWJ6SGEFKHYFHCS0BQS7Q | Seller UrbanBuild Supply
```

A +5 adjustment for `QC-SELLER-1` was posted to the PowerMax seller location:

```
stock move 1 | done | quantity 5 | QC-ADJ-2026-12-08-001 | SUP -> SELLER-sel_01M81RWH7P9AEFKB1R74JGS2G1
```

Retry returned the same move:

```
firstMove.moveId = 1
retryMove.moveId = 1
idempotent = true
```

ATP after the adjustment:

```
Seller PowerMax Depot | on_hand 5 | reserved 0 | draft 0 | atp 5
```

No valuation entries were created for seller-owned stock, as required.

### 5.1 BazaarBee Trading COGS

`account_stock_continental` posted stock accounting for the Trading company:

```
Incoming 10 units @ ₹10:
  1100 Inventory - Finished Goods   debit 100.00
  1150 Stock Input                  credit 100.00

Outgoing 3 units @ ₹10:
  1100 Inventory - Finished Goods   credit 30.00
  1160 Stock Output / COGS          debit 30.00
```

The product cost method is `average`; `account_stock_continental` posts inventory,
stock input and COGS.

**Why the first test failed:** `product.template.cost_price_method` is a company
multivalue field. Passing it to `Template.create()` did not persist the
company-specific value, so the products silently stayed on `fixed` (last cost).
The first test also dated moves in the future, so `_get_storage_quantity()`
returned 0. Neither was a Tryton costing defect.

**Fix:** `services/backend/scripts/tryton/configure-costing.py` sets the company
default (`product.configuration.default_cost_price_method`) and writes the method
on existing templates inside the company context. It is idempotent. In QC it moved
the Trading default from `fixed` to `average` and corrected 5 templates.

**Verified on the rebuilt image:** a new product (`QC-AVG-2`) inherited `average`
without an explicit method. Two layers, 10 @ ₹10 and 10 @ ₹20, produced:

```
Product cost after receipts: 15.0000
Outgoing 15 units @ 15.0000
COGS 1160 debit 225.00
Inventory 1100 credit 225.00
Product cost after delivery: 15.0000 (moving average)
```

**FIFO fallback:** native `product_cost_fifo` 8.0.0 is installed but is not the
configured policy. With correctly dated moves it posted the expected ₹200 COGS
(10 @ ₹10 + 5 @ ₹20) using the unmodified upstream module. No patch is shipped;
the earlier MRO-order diagnosis was wrong.

## 6. Procurement QC

A complete purchase cycle was posted in the Trading company:

```
Purchase 5: done, shipment_state received, invoice_state paid
Stock move 13: done, 10 units, cost 10.00
Supplier bill BBT-BILL-000001: posted, paid, amount_to_pay 0.00
Payment move BBT-000008: posted
```

Accounting entries:

```
Receipt BBT-000006
  1100 Inventory - Finished Goods   debit 100.00
  1150 Stock Input                  credit 100.00

Supplier bill BBT-000007
  2000 Trade Payables - Goods       credit 100.00
  5000 Purchases - Goods            debit 100.00

Payment BBT-000008
  2000 Trade Payables - Goods       debit 100.00
  1320 Bank - Current Account       credit 100.00
```

The payable line on the bill and the payment line share reconciliation id `1`; the
invoice reports `paid` with `amount_to_pay 0.00`.

## 7. Roles and segregation

Provisioned groups:

```
BazarBee Finance Manager
BazarBee AR
BazarBee AP
BazarBee Warehouse
BazarBee Auditor
```

Created 60 model-access records across accounting, purchasing and stock models, and
assigned test users `qc.finance`, `qc.ar`, `qc.ap`, `qc.warehouse` and `qc.auditor`.

Read checks passed for the intended model:

```
FINANCE_ACCOUNT_READ True
AR_INVOICE_READ True
AP_PURCHASE_READ True
WAREHOUSE_STOCK_READ True
AUDITOR_ACCOUNT_READ True
AUDITOR_STOCK_READ True
```

**Denial checks (verified):** `trytond-console` does not enforce access unless
`Transaction().set_context(_check_access=True)` is set, which the RPC server does
automatically. Earlier console-only checks were false positives. With the flag and a
default-deny baseline record:

```
WAREHOUSE_ACCOUNT_READ DENIED
WAREHOUSE_ACCOUNT_WRITE DENIED
AUDITOR_ACCOUNT_READ ALLOWED
AUDITOR_ACCOUNT_WRITE DENIED
FINANCE_ACCOUNT_READ ALLOWED
FINANCE_ACCOUNT_WRITE ALLOWED
```

`provision-roles.py` now ensures an all-false global `account.move` and
`account.move.line` record so Tryton cannot fall back to its default-allow when a user
has no granting group. `account.period` remains readable as reference data, inherited
from the readable fiscal year.

Invoice and payment denial matrix (`R` read, `W` write, `C` create, `D` delete;
`-` denied):

```
qc.warehouse  account.invoice ----  invoice.line ----  payment ----  payment.journal ----
qc.auditor    account.invoice R---  invoice.line R---  payment R---  payment.journal ----
qc.finance    account.invoice RWCD  invoice.line RWCD  payment RWCD  payment.journal RWCD
qc.ar         account.invoice RWC-  invoice.line RWC-  payment RWC-  payment.journal ----
qc.ap         account.invoice RWC-  invoice.line RWC-  payment RWC-  payment.journal ----
```

Actual record checks confirmed the same result: Warehouse read/write denied, Auditor
read allowed and write denied, Finance/AR/AP read and write allowed.
The repeatable check is `services/backend/scripts/tryton/qc-invoice-payment-roles.py`.

### 7.1 Record-level party and bank scoping

`provision-roles.py` also creates six group rule groups (one per role/model) and six
rules:

```
AR account.invoice  type = out
AR account.payment  kind = receivable
AR account.journal  type not in [cash, statement]
AP account.invoice  type = in
AP account.payment  kind = payable
AP account.journal  type not in [cash, statement]
```

QC with `_check_access=True`:

```
qc.ar      invoice_types ['out']       payment_kinds ['receivable']  journals no cash/statement
qc.ap      invoice_types ['in']        payment_kinds ['payable']     journals no cash/statement
qc.finance invoice_types ['in','out']  payment_kinds both            journals all
qc.auditor invoice_types ['in','out']  payment_kinds both            journals all

qc.ar  supplier invoice DENIED, customer invoice READ_OK, payable payment DENIED,
       receivable payment READ_OK, supplier write DENIED, customer write ALLOWED
qc.ap  supplier invoice READ_OK, customer invoice DENIED, payable payment READ_OK,
       receivable payment DENIED, supplier write ALLOWED, customer write DENIED
qc.finance/auditor see both sides; auditor writes are denied by model access
```

Provisioning is idempotent: rerunning reports `RECORD_RULES []`. The repeatable check
is `services/backend/scripts/tryton/qc-record-rules.py`.

## 8. Bank, GST/TCS and period close

### Bank statement

A statement journal and statement were created for the Trading bank account:

```
Statement 1: QC Bank Statement 2026-12, posted
Statement line 1: -₹100 supplier payment, move BBT-000011
Bank line reconciliation id: 2 (statement bank line and payment bank line)
```

The statement remains flagged `to_reconcile` because the line has no invoice origin;
the bank lines themselves are reconciled. A full automatic statement-to-invoice matcher
is still required.

### GST/TCS report

`services/backend/scripts/tryton/report-gst-tcs.py` produced, for 2026-12:

```
GST output 2200: credit 21.55, net 21.55
TCS payable 2210: credit 16.91, net 16.91
GST input 1300: 0.00
TDS payable: 0.00
```

### Period close

Period `2026-11` was closed (`state=closed`). Creating a move in that period is refused:

```
CLOSED_PERIOD_POST_DENIED DomainValidationError
"The value \"2026-11\" for field \"Period\" ... is not valid according to its domain."
```

## 8.1 Automatic bank-statement-to-invoice matching

The matcher sets `related_to` on a draft statement line only when a posted
invoice/bill has the same company, party, account and currency and an exactly equal
amount to pay. The line description is used only to disambiguate two otherwise equal
candidates. Ambiguous or inexact lines are returned unchanged.

QC data and result:

```
Bill BBT-BILL-000002: posted, amount_to_pay 100.00, party QC Supplier, account 2000
Statement 2: draft, line 2 -100.00, party QC Supplier, account 2000
Matcher: line 2 -> invoice 6, reason exact_amount
Rerun on posted statement: refused ("only draft statements can be matched")
```

After `Statement.validate_statement` and `Statement.post`:

```
Statement 2: posted, move BBT-000031
Bill BBT-BILL-000002: paid, amount_to_pay 0.00
Payable line reconciliation id: 3
```

The matcher never creates journal entries itself; Tryton's native statement posting
creates the payment move and reconciles it to the invoice.

**Multi-company isolation:** bank reads use the dedicated per-company Tryton user
(`trytonCompanies.clientForId(companyId)`), so the `account.statement` rule domain is
cached under a single-company group set. The per-request cache clear is no longer
needed; see §8.8.

## 8.2 Admin procurement

The admin now lists and creates Tryton purchase orders, completes receipts, and posts
the resulting supplier bill. The ERP service sets the Trading company, clears the rule
cache, and uses the purchase reference as the create idempotency key.

QC cycle:

```
Purchase 7 / number 6: processing, 3 × QC-TRADING-AVG @ 12.50 = 37.50
Receipt: stock move 37 done, shipment_state received
Bill: BBT-BILL-000003 posted, invoice_state awaiting payment
Rerun with the same reference: same purchase 7, same move 37, same bill
```

The UI is `services/backend/apps/admin/src/routes/procurement/page.tsx`; it exposes
Create purchase order, Receive, and Post bill. Browser-level visual QC still needs an
authenticated admin session; the production build and TypeScript checks pass.

## 8.3 Bank statement screen

`GET /v1/admin/finance/bank-statements?company_id=2` returns the statement list with
per-line match state. Against the isolated data it returned the posted match statement
(1/1 matched) and the earlier posted bank statement (0/1 matched), including party and
account codes.

The admin screen is `services/backend/apps/admin/src/routes/bank-statements/page.tsx`.
Render QC uses the real page component with a mocked authenticated finance response:

- `docs/implementation/qc/bank-statements.png` — list with draft/posted states,
  matched counts and unmatched detail.
- `docs/implementation/qc/bank-statements-match.png` — Match invoices result:
  `Line 2 -150.00 -> BBT-BILL-000004 (exact_amount)`, 1 matched, 0 unmatched,
  1 already matched.

The harness is dev-only (`apps/admin/preview/bank-statements.tsx`). A real logged-in
browser session still needs staging credentials; the render harness injects the
authenticated finance API response instead.

## 8.4 Bank statement import

`POST /v1/admin/finance/bank-statements/import` accepts CSV or MT940 text and creates a
draft `account.statement` with numbered lines. CSV supports date/narration plus either
signed amount or debit/credit columns, quoted descriptions, `DD/MM/YYYY`, comma amounts
and `Dr`/`Cr` suffixes. MT940 supports `:60F:`, `:61:` and `:86:` fields.

QC imports:

```
Statement 3  QC CSV import 2026-12-09   draft  -100.00  1 line  (line account 1320)
Statement 4  QC MT940 import 2026-12-10 draft   +50.00  1 line  (line account 1320)
Re-import same names: same IDs, created=false
```

The CSV statement was validated and posted as move `BBT-000034`. A supplier advance
`BBT-000035` was posted with a ₹100 bank credit, and its bank line was reconciled to the
imported statement bank debit:

```
Payment bank line 106: BBT-000035, credit 100.00
Statement bank line 103: BBT-000034, debit 100.00
Reconciliation id: 4 (both lines)
```

The statement initially still reported `to_reconcile=True` because the balancing bank
line on the statement move remained open. A QC balancing bank debit `BBT-000036`
(bank 1320 debit 100 / clearing 1350 credit 100) was reconciled to that line
(reconciliation id 5), so statement 3 now reports `to_reconcile=False`:

```
Statement bank debit 103: reconciliation 4 (payment BBT-000035)
Statement bank credit 104: reconciliation 5 (QC contra BBT-000036)
Statement 3: posted, to_reconcile False
```

The contra is a QC-only balancing entry. Production should use a dedicated bank
suspense account and avoid posting a statement for a payment already recorded in GL.

The screen upload form is shown in `docs/implementation/qc/bank-statements.png`; the
match action result is `docs/implementation/qc/bank-statements-match.png`.

## 8.5 Admin-vs-Tryton reconciliation monitor

`GET /v1/admin/finance/reconciliation/cod` compares admin `cod_order_due` and
`cod_dues_receipt` totals with posted Tryton moves whose `bazarbee_reference` is
`COD-DUES:<period>:<seller>` or `COD-RCPT:<period>:<seller>:<receipt>`.

Live isolated result for 2026-12:

```
seller sel_01M81RWH7P9AEFKB1R74JGS2G1
admin dues 158.16    Tryton dues 158.16    difference 0.00
admin receipts 158.16 Tryton receipts 158.16 difference 0.00
status matched; unexplained difference 0.00
```

**Bug fixed:** `TrytonClient.search` was sending the context object as Tryton's
`count` argument, so every search ignored the company context. It now sends
`domain, offset, limit, order, false, context`. This was required for the monitor and
affects all company-scoped reads.

**Multi-company isolation:** the monitor uses `trytonCompanies.clientFor(companyName)`.
Each company has its own service user and group set, so the rule cache cannot serve
India's domain to a Trading read. See §8.8.

The screen is `services/backend/apps/admin/src/routes/reconciliation/page.tsx`; render
QC is `docs/implementation/qc/reconciliation.png`. A real authenticated browser session
still requires staging credentials.

## 8.6 Shipment, return and stock-count flows

`TrytonErp` now exposes idempotent seller-stock operations:

- `shipStock` — storage/seller location → customer, reference `SHIP:<key>`
- `returnStock` — customer → storage/seller location, reference `RETURN:<key>`
- `returnToSupplier` — storage/seller location → supplier, reference
  `SUPPLIER-RETURN:<key>`; optional valuation/origin for owned goods
- `stockCount` — count at a location, reference `COUNT:<key>`; variance posts through
  the inventory-loss location

QC cycle for `QC-STOCK-FLOW` in BazarBee India:

```
seed 10 units
ship 2   -> on hand 8,  move 39
return 1 -> on hand 9,  move 40
count 8  -> variance -1, move 41, final on hand 8
rerun same keys -> moves 38/39/40/41 reused; quantities unchanged
```

The seller-owned cycle uses direct done moves and has no valuation.

**Supplier return (verified).** QC for a separate seller-owned SKU,
`QC-SUPPLIER-RETURN`, in BazarBee India:

```
seed 5 -> return 2 to Supplier -> on hand 3, move 55
from Seller qc-supplier-return-seller (storage) to Supplier (supplier)
retry same key -> move 55 reused, on hand still 3
over-return 99 -> blocked: "Insufficient stock at location 14: 3 available"
```

**Trading shipment COGS (verified).** `shipStock` with `valuation: true` writes the move
to `assigned` and calls `stock.move.do`, using a stock move as origin (required by
Tryton’s origin warning check). QC for `QC-TRADING-AVG`:

```
origin stock.move 37
ship 2 @ 15.00 -> stock move 45, on hand 28 -> 26
account move BBT-000037: 1100 inventory credit 30.00, 1160 COGS debit 30.00
retry same operation key -> move 45 reused, no second GL entry
```

The internal stock-flow API accepts `valuation: true`, `cost_price` and
`origin_move_id` for this path, plus `action: "supplier-return"` (or
`"return-to-supplier"`) with an optional `location_id`.

## 8.7 Trial Balance, P&L, Balance Sheet and Cash Flow

`GET /v1/admin/finance/reports/financials` aggregates posted `account.move.line` rows
for the company and period; account classes use the 1–5 Indian chart ranges. It returns:

- **Trial Balance and P&L** for the period.
- **Balance Sheet as of period end** — cumulative asset/liability/equity balances, with
  prior unclosed earnings and the current period profit shown in equity.
- **Cash Flow (direct)** — cash movements classified by their largest non-cash
  counterpart into operating, investing and financing activities. Cash equivalents are
  `1120` (COD/UPI clearing), `1320`, `1330`, `1340` and `1350`.

BazarBee India, 2026-12 (isolated QC):

```
Trial Balance: 5 accounts
debit 316.32   credit 316.32   difference 0.00   balanced
P&L: income 119.70   expenses 0.00   net 119.70

Balance Sheet as of 2026-12-31
assets 158.16 (1120 COD clearing) = liabilities 38.46 (GST 21.55 + TCS 16.91)
  + equity 119.70 (current profit); difference 0.00; balanced

Cash Flow (direct)
operating inflow 158.16   net change 158.16   closing cash 158.16   reconciled
```

The screen is `services/backend/apps/admin/src/routes/finance-reports/page.tsx`; render QC
is `docs/implementation/qc/financial-reports.png`.

**Chart note:** the platform ledger uses account `1120` for “Cash / UPI Clearing - COD”
(posting maps debit it for COD receipts), while the generic chart document describes
`1120` as damaged inventory. The report follows the live account name; the chart document needs an alignment
decision. Exports and the bank-vs-GL monitor are covered in §8.11–8.12.

## 8.8 Company isolation and rebuilt image

The Tryton image was rebuilt from `services/tryton` as `bazarbee-tryton:qc-plan2` and
the running QC container was recreated on it. `cache.py` inside the image has the same
SHA-256 as the source (`31410cf3…`), so the final image now contains the rule-cache reset
instead of only the running container being patched.

Two single-company service users are provisioned by
`services/backend/scripts/tryton/provision-service-users.py`:

- `bazarbee.india` — BazarBee India; Finance Manager, Warehouse, Purchase, Statement,
  plus a unique marker group.
- `bazarbee.trading` — BazarBee Trading; the same access plus its own marker group.

Tryton caches the evaluated `company in companies` rule by model **and group set**. The
marker groups make the two users' cache keys distinct, and each user is scoped to one
company, so a cached domain can never serve the other company. `TrytonCompanies` gives
each company its own client and ERP. Reports, stock flows, procurement, bank statements
and the COD monitor route through the company-specific client.

Isolation QC, both clients in one Node process, three interleaved rounds:

```
india     account moves 3   stock moves 10  companies [1]
trading   account moves 42  stock moves 38  companies [2]
interleaved rounds: stable; violations 0
conflicting-context probe: india visible 3 / leaked 0
                           trading visible 42 / leaked 0
```

Cross-company QC under those users:

```
API factory check (TrytonCompanies from loadConfig):
  India   on hand 8   visible [1]   TB/BS/CashFlow pass
  Trading on hand 27  visible [2]   TB/BS/CashFlow pass

India stock flow (-ISO): moves 46–49; on hand 18 -> 16 -> 17 -> 8
Trading COGS (-ISO): move 50; on hand 26 -> 24
  account move BBT-000038: 1100 inventory credit 30.00 / 1160 COGS debit 30.00
  retry reused move 50; no duplicate GL entry
COD reconciliation: dues 158.16 = 158.16, receipts 158.16 = 158.16, difference 0
Reports: India TB 316.32 balanced; Trading TB 5,115.00 balanced
Trading procurement: PO 10 received (move 53), bill BBT-BILL-000004 posted for 37.50
Trading bank statements: 4 statements read, all company 2
```

**Deployment note:** staging and production still need the two users, their passwords in
the service environment and a rollout of the rebuilt image. Production image `2ada747`
was not touched. The single-login fallback remains for local development and logs that
isolation is off.

## 8.9 Trading stock valuation

`GET /v1/admin/finance/reports/stock-valuation?company=BazarBee Trading` returns
on-hand quantity and GL-backed weighted-average value by product and location.

Method: quantities come from done stock moves into internal locations; value comes from
posted `1100` inventory lines whose origin is a stock move. The product value is
allocated across locations by quantity, and the average cost is value ÷ quantity. GL
lines on `1100` that are not backed by a stock move are reported as
`unallocatedGlMinor` rather than silently folded into a product.

BazarBee Trading, as of 2026-12-31:

```
9 products, 76 units
stock value            ₹1,035.00
GL 1100                ₹1,035.00
Balance Sheet 1100     ₹1,035.00
unallocated GL          ₹0.00
difference              ₹0.00   tied

cost-layer diagnostic  ₹1,095.02 vs GL ₹1,035.00 (₹60.02)
```

The cost-layer diagnostic flags legacy test moves whose recorded cost differs from the
posted GL (`QC-TRADING-1` has moves without GL; `QC-TRADING-AVG` was posted at invoice
amount). It does not affect the report total, which follows the posted ledger.

The screen-facing proxy is
`services/backend/packages/api/src/api/admin/buildkart/finance/reports/stock-valuation/route.ts`;
QC is `services/experience-api/src/scripts/tryton-stock-valuation-qc.ts`.

## 8.10 Admin stock-count approval

`POST /v1/internal/inventory/count` drafts a count. It reads the current Tryton
on-hand for the SKU/seller/location, stores `counted_quantity`, `on_hand_before` and
the computed `quantity_delta`, and appends `inventory.stock_count_requested`. The admin
proxy is `services/backend/packages/api/src/api/admin/buildkart/inventory/counts/route.ts`.

Approval is separate from requesting: the approve route rejects the requester with
`409 inventory-request-self-approval`, and the store's update also requires
`requested_by <> decided_by`. Posting is restricted to an ERP operator and uses
`stock-count:<request-id>` as the idempotent operation key.

Variance count, request `invreq_3b51…`:

```
on hand 8, counted 7, delta -1
requester qc.requester -> approver qc.approver -> poster qc.poster
Tryton move 56, state done, quantity 1
posting posted; retry idempotent; reconcile matched
on hand 8 -> 7
```

Zero-variance count, request `invreq_2f9a…`:

```
on hand 7, counted 7, delta 0
posting posted, tryton_move_id null, state unchanged
retry idempotent; reconcile matched (no_stock_change)
```

Audit events for the zero-variance flow:

```
inventory.stock_count_requested  qc.script.requester
inventory.stock_count_approved   qc.script.approver
inventory.stock_count_posted     qc.script.poster
inventory.stock_count_reconciled qc.script.poster
```

The screen is `services/backend/apps/admin/src/routes/inventory-requests/page.tsx`
with the count form, separation-of-duties approval, and post action. Render QC is
`docs/implementation/qc/inventory-requests.png`; the harness is
`services/backend/apps/admin/preview/inventory-requests.tsx`. The repeatable API check is
`services/experience-api/src/scripts/stock-count-workflow-qc.ts`.

## 8.11 Bank-vs-GL monitor

`GET /v1/admin/finance/reconciliation/bank?company=…&as_of=…` compares the bank
account in the Tryton GL with posted/draft bank statements and separates direct GL
entries from statement-backed movements. Each statement row also compares its total
with the GL movement produced by its posting.

BazarBee Trading, as of 2026-12-31:

```
GL bank 1320          ₹-200.00
posted statements      ₹-100.00
difference             ₹-100.00
direct GL              ₹-100.00   explained
unmatched posted lines  2 (net ₹0.00)
draft statements        1 (₹50.00)

statement 1  +₹100.00  GL ₹0.00      difference +₹100.00
statement 2  -₹100.00  GL ₹-100.00   difference ₹0.00  (matched)
statement 3  -₹100.00  GL ₹0.00      difference -₹100.00
statement 4  +₹50.00   draft, GL ₹0.00
```

The account-level difference is fully explained by the direct GL entry; the monitor
still shows `reconciled: false` because the legacy ledger has two unmatched posted
statement lines and one draft statement. This is the intended diagnostic: it does not
hide timing or default-account postings.

The screen is `services/backend/apps/admin/src/routes/bank-reconciliation/page.tsx`,
the proxy is `services/backend/packages/api/src/api/admin/buildkart/finance/reconciliation/bank/route.ts`,
and render QC is `docs/implementation/qc/bank-reconciliation.png`. QC script:
`services/experience-api/src/scripts/tryton-bank-reconciliation-qc.ts`.

## 8.12 XLSX and PDF exports

```
GET /v1/admin/finance/reports/financials/export?period=YYYY-MM&company=…&format=xlsx|pdf
GET /v1/admin/finance/reports/stock-valuation/export?company=…&as_of=…&format=xlsx|pdf
```

Both return `Content-Disposition: attachment` files. Financial XLSX contains Trial
Balance, Profit & Loss, Balance Sheet and Cash Flow sheets; stock XLSX contains Stock
Valuation and Reconciliation sheets. PDFs are A4 landscape summaries with the same
totals. The admin proxies stream the binary responses, and both screens have XLSX/PDF
buttons.

Export QC:

```
financial XLSX  9,872 bytes  sheets: Trial Balance, Profit and Loss, Balance Sheet, Cash Flow
financial PDF   3,426 bytes  %PDF
stock XLSX      8,094 bytes  sheets: Stock Valuation, Reconciliation
stock PDF       2,646 bytes  %PDF
```

Screens: `docs/implementation/qc/financial-reports.png` and
`docs/implementation/qc/stock-valuation.png`. QC script:
`services/experience-api/src/scripts/report-exports-qc.ts`.

## 8.13 Prepaid, payout, refund and adjustment events

Admin finance events now enqueue through the same durable outbox as COD:

```
POST /v1/admin/finance/prepaid       PREPAID:<source_id>
POST /v1/admin/finance/payouts       PAYOUT:<payout_id>
POST /v1/admin/finance/refunds       REFUND:<refund_id>
POST /v1/admin/finance/adjustments   ADJ:<adjustment_id>
POST /v1/admin/finance/outbox/drain
```

- Prepaid sales debit the platform clearing account `1120` and credit seller payable,
  commission, GST on commission and TCS.
- Payouts debit seller payable and credit `1120`; execution stays outside Tryton.
- Refunds reverse seller payable and the deductions, crediting `1120` (or `1320` for a
  bank refund where that account exists).
- Adjustments post against the seller receivable or payable and account `4100`.
- Non-COD order completion enqueues one prepaid posting per seller, best-effort.

QC ran on a cloned ledger (`tryton_finance_qc`) with a fresh experience database:

```
prepaid     move 69  BBI-000004  Dr 1120 100.00
                                  Cr 2100 95.96, 4000 3.00, 2200 0.54, 2210 0.50
payout      move 70  BBI-000005  Dr 2100 50.00 / Cr 1120 50.00
refund      move 71  BBI-000006  Dr 2100 18.50, 4000 1.00, 2200 0.18, 2210 0.32
                                  Cr 1120 20.00
adjustment  move 72  BBI-000007  Dr 4100 5.00 / Cr 1200 5.00
```

Each event was posted twice with the same reference: the second call returned the same
Tryton move. All four outbox rows are `posted`, and the audit contains exactly one
`finance.prepaid_recorded`, `finance.payout_recorded`, `finance.refund_recorded` and
`finance.adjustment_recorded` event.

The India platform chart uses `1120` for COD/UPI clearing; `1320/1350` exist only in the
Trading chart. Refund simulations remain non-posting by design; real credit notes use
the admin refund endpoint. Staging rollout steps are in
`docs/implementation/tryton-staging-rollout-checklist.md`.

## 8.14 Procurement payment allocation

`POST /v1/admin/procurement/purchases/:id/pay` pays the posted supplier bill through
the `PAYOUT` journal (Dr trade payables `2000` / Cr bank `1320`) and reconciles the
payment line to the invoice payable line. A retry returns the existing payment move.

QC on the cloned Trading ledger:

```
invoice 15  BBT-BILL-000004  37.50
  payment move 73  BBT-000041
  lines: 2000 debit 37.50 (party SUP-QC), 1320 credit 37.50
  invoice paid, amount_to_pay 0, reconciliation 7 (lines 124 and 155)
  retry -> move 73 again

repeatable run, purchase 11 / bill BBT-BILL-000005 / invoice 16
  payment move 78  BBT-000044, 12.50
  one PAY-BILL move, retry same move, invoice paid, line reconciled
```

`provision-roles.py` now grants `account.move.reconciliation` to Finance Manager, AR
and AP. The admin screen is `services/backend/apps/admin/src/routes/procurement/page.tsx`
with the **Pay bill** action; render QC is `docs/implementation/qc/procurement.png`.
QC script: `services/experience-api/src/scripts/tryton-procurement-payment-qc.ts`.

Payment posting records an already-authorized payment; it does not execute a bank
transfer.

## 8.15 Tax treatment decision

Finance approved TCS at 0.5% and confirmed 194-O/TDS stays disabled on 2026-12-09.
The decision log is `docs/implementation/finance-approvals.md`.

QC on the cloned ledger:

```
PREPAID:QC-FIN-PREPAID-1  move 69  BBI-000004
2210 TCS Payable - GST        credit 0.50
2200 GST Output - Commission  credit 0.54
4000 Commission Revenue       credit 3.00
2100 Seller Payable - Prepaid credit 95.96
1120 Cash / UPI Clearing      debit 100.00

posted 194-O/TDS lines: 2080=0, 2220=0, 1290=0, 2260=0
```

COD dues and prepaid posting tests assert that account `2220` is never used. Enabling
194-O later requires a separate approval and a posting/QC change.

## 9. Outbox QC

The outbox was exercised against a real PostgreSQL database and the isolated Tryton:

```
queued:    QC-OUTBOX-2026-12-08-001 | pending | attempts 0
firstRun:  QC-OUTBOX-2026-12-08-001 | posted  | attempts 1 | move 8 | BBI-000004
secondRun: null (no pending item)
stored:    QC-OUTBOX-2026-12-08-001 | posted  | attempts 1 | move 8 | BBI-000004
```

The second run did not create a second Tryton move.

## 10. Automated checks

```
bun test src/tryton
49 pass
0 fail
192 expect() calls

bun run typecheck
(no output; exit 0)

bunx tsc --noEmit -p tsconfig.json   # services/backend/packages/api
(no output; exit 0)

bun run build                        # services/backend/apps/admin
built successfully
```

## 11. Not yet verified

1. **Production deployment.** Completed on 2026-12-09; evidence in §13. The
   deployment skipped staging on explicit owner instruction.
2. **BazaarBee Trading weighted average.** Verified on the rebuilt image (₹225 COGS
   for 15 units from 10 @ ₹10 + 10 @ ₹20). Production `configure-costing.py` now
   creates the missing `product.configuration` singleton, sets the default to
   `average`, and confirms all 8 Trading templates use `average`.
3. **Bank statement workflow.** CSV/MT940 import, the admin list/match screen, and
   bank-line reconciliation are verified. Statement 3 is fully cleared with
   `to_reconcile=False` using reconciliation ids 4 and 5. A real authenticated browser
   session remains.
4. **Admin procurement.** The admin creates and receives Tryton purchase orders,
   posts supplier bills, and pays/reconciles them (invoice 15 paid via move 73; repeatable
   bill 16 via move 78). Render QC is captured; a real authenticated browser session
   remains under item 3.
5. **Roles and segregation of duties.** Verified for `account.move`, `account.invoice`,
   `account.invoice.line`, `account.payment` and `account.payment.journal`: warehouse
   denied, auditor read-only, AR/AP read/write/create without delete, Finance full.
   Record rules scope AR to customer invoices/receivable payments and AP to supplier
   bills/payable payments, and hide cash/statement journals from both. Remaining:
   periodic access review and any party-master/bank-account rules outside these models.
6. **Production module environment.** Completed on 2026-12-09: `TRYTOND_MODULES`
   includes `account_payment`, `account_statement`, `account_stock_continental`,
   `purchase`, `purchase_request`, `product_cost_fifo` and `bazarbee`; all are
   activated in the production database.
7. **Company isolation rollout.** Completed on 2026-12-09: `bazarbee.india` and
   `bazarbee.trading` exist in production with company marker groups; interleaved
   read-only QC shows zero cross-company rows. Authenticated browser QC remains.

## 12. Cleanup

The QC containers, network, databases and generated credentials are disposable. They are
not part of production and can be removed after evidence is accepted.

## 13. Production deployment and read-only QC (2026-12-09)

Production was deployed directly, without staging, on owner instruction. The
pre-change backup and rollback record is in
`docs/implementation/production-authorization.md`.

### Images

```
tryton            bazarbee-prod-tryton:4de8d378-tryton
experience-api    bazarbee-prod-experience-api:a011ca45-finance
event-workers     bazarbee-prod-experience-api:a011ca45-finance
medusa-api        bazarbee-prod-medusa:a011ca45-finance
medusa-worker     bazarbee-prod-medusa:a011ca45-finance
```

All services report running; `experience-api`, `medusa-api` and the stateful
dependencies report healthy. `web`, `workspace` and `cms` were not changed.

### Provisioning evidence

```
GROUPS 5 (BazarBee AP, AR, Auditor, Finance Manager, Warehouse)
ACCESS_COUNT 63
RECORD_RULES 12
SERVICE_USER bazarbee.india  company 1
SERVICE_USER bazarbee.trading company 2
DEFAULT_METHOD average
TRADING_TEMPLATES 8, all cost_price_method=average
INDEXES account_move_bazarbee_reference_uniq, stock_move_bazarbee_reference_uniq
OUTBOX rows 0
```

`configure-costing.py` initially failed with `_TransactionLockError` because
production had no `product.configuration` singleton; the script now creates the
singleton before writing. It was rerun with `--lock-table product_configuration
product_template` and reported `fixed → average`.

### QC results

```
Company isolation (3 interleaved rounds)
  India    accountMoves 0  stockMoves 17  violations 0
  Trading  accountMoves 0  stockMoves 0   violations 0

Financial reports, India 2026-12
  TB rows 0, debit 0, credit 0, difference 0, balanced true
  P&L income 0, expenses 0, net 0
  Balance Sheet assets/liabilities/equity 0, difference 0, balanced true
  Cash flow opening 0, closing 0, reconciled true

Trading stock valuation, 2026-12-31
  method weighted_average_gl_backed, products [], totalQuantity 0, total 0

Exports
  financial XLSX 200, 9,419 bytes, sheets TB/P&L/BS/CF
  financial PDF  200, %PDF
  stock XLSX     200, 7,689 bytes, sheets Valuation/Reconciliation
  stock PDF      200, %PDF

Bank-vs-GL monitor, Trading
  accounts [], glMinor 0, difference 0, reconciled true, explained true

API reads
  inventory summary 200 (2MY47-HR-AF onHand 0, reserved 1, ATP -1)
  financial reports 200, bank monitor 200

Outbox
  no pending, posted or failed rows
```

The zero figures are expected: production had no accounting moves before the
deployment and none were created during QC. The `2MY47-HR-AF` reservation is a
pre-existing production stock move, not QC data; ATP is -1 and needs an
operational review of that reservation.

### Still open

- Authenticated browser QC of the finance/procurement/admin screens (Cloudflare
  Access redirects unauthenticated requests; a production admin/SSO account is
  required).
- Observe the first real posting from a live order/settlement.
- Operational period-close and GST/TCS filing checks.
