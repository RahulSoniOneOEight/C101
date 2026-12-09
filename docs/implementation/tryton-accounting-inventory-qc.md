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

The product cost method is `average` and the standard account-stock posting works.

**Weighted-average blocker:** a second inbound layer of 10 units @ ₹20 left the product
cost price at ₹20, not the expected weighted average of ₹15.00. The standard Tryton
8.0.11 continental module therefore posted the outgoing move at the last cost, not a
recalculated weighted average. This needs either a custom average-cost module or a
change to FIFO (`product_cost_fifo`) with finance approval. It is not claimed as working.

**FIFO retest (also failed):** the native `product_cost_fifo` module was activated, and a
fresh product (`QC-FIFO-2`) received 10 @ ₹10 then 10 @ ₹20. An outgoing move of 15 units
posted at ₹20/unit:

```
COGS 1160 debit 300.00
Inventory 1100 credit 300.00
```

Expected FIFO COGS was ₹200.00 (10 @ ₹10 + 5 @ ₹20). The outgoing move's
`fifo_quantity` stayed `0` and `cost_price` stayed `20`. The module is therefore not
applying its FIFO cost on this move path; costing remains blocked.

**MRO diagnosis:** `stock.move._do` resolves to
`trytond.modules.product_cost_fifo.move`, so the FIFO override is loaded. Its `_do`
calls `super()._do()` first (which reduces the storage quantity), then calls
`get_fifo_move()` using the already-reduced on-hand quantity. At that point only the
newest 5 units remain, so the FIFO lookup returns one layer at ₹20 and posts ₹300.
This is an ordering defect in the FIFO module’s outgoing path, not a missing module.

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

Created 59 model-access records across accounting, purchasing and stock models, and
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

**Enforcement caveat:** the negative checks did not pass cleanly because Tryton's
default global access records still grant some reads/writes, and a posted-move write can
fail with a posting/validation error rather than `AccessError`. Group-level access is
provisioned, but strict segregation still needs removal/override of default access or a
dedicated rule layer before it can be claimed as enforced.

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
13 pass
0 fail
28 expect() calls

bun run typecheck
(no output; exit 0)

bunx tsc --noEmit -p tsconfig.json   # services/backend/packages/api
(no output; exit 0)

bun run build                        # services/backend/apps/admin
built successfully
```

## 11. Not yet verified

1. **Production deployment.** No production image was built or deployed; human
   authorization is required.
2. **BazaarBee Trading weighted-average COGS.** The continental stock posting works
   (inventory, stock input and COGS entries), but a second cost layer did not produce a
   weighted average; the product cost remained at the last cost. This needs a custom
   average-cost module or a finance-approved switch to FIFO (`product_cost_fifo`).
3. **Bank reconciliation matcher.** A statement bank line was reconciled to a payment,
   GST/TCS totals were produced and period 2026-11 was closed. Automatic matching of
   statement lines to invoices and a full bank-import workflow remain.
4. **Admin inventory/procurement integration.** Procurement was exercised inside Tryton;
   the admin does not yet create POs or receipts.
5. **Roles and segregation of duties.** Groups and 59 access records are provisioned,
   but Tryton's default global access still needs tightening before strict denial is
   proven.
6. **Admin event wiring.** The COD settlement statement path is wired to the outbox and
   exposed as **Post to Tryton**. Prepaid, payout, refund and adjustment events are not
   yet enqueued automatically.
7. **Production module environment.** `TRYTOND_MODULES` in the deployment environment must
   include the new modules; otherwise the image contains them but they are not activated.

## 12. Cleanup

The QC containers, network, databases and generated credentials are disposable. They are
not part of production and can be removed after evidence is accepted.
