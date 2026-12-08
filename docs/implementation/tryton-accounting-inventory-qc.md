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
Digest: sha256:ca65513cf582e20ac87a7c830d604fcc85a81cddd70902737e5f4f185f21fedf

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

## 6. Outbox QC

The outbox was exercised against a real PostgreSQL database and the isolated Tryton:

```
queued:    QC-OUTBOX-2026-12-08-001 | pending | attempts 0
firstRun:  QC-OUTBOX-2026-12-08-001 | posted  | attempts 1 | move 8 | BBI-000004
secondRun: null (no pending item)
stored:    QC-OUTBOX-2026-12-08-001 | posted  | attempts 1 | move 8 | BBI-000004
```

The second run did not create a second Tryton move.

## 7. Automated checks

```
bun test src/tryton
10 pass
0 fail
23 expect() calls

bun run typecheck
(no output; exit 0)
```

## 8. Not yet verified

1. **Production deployment.** No production image was built or deployed; human
   authorization is required.
2. **BazaarBee Trading weighted-average COGS.** `account_stock_continental` is active and
   the product cost method `average` is set, but the Trading account category, stock
   accounts and a complete delivery → COGS cycle were not configured in this isolated run.
3. **Payments and bank reconciliation.** `account_payment` and `account_statement` are
   active but no receipt/payment or bank-statement cycle was exercised.
4. **Procurement.** `purchase` and `purchase_request` are active but no PO → receipt →
   bill → payment cycle was exercised.
5. **Roles and segregation of duties.** The role matrix is documented; Tryton groups,
   record rules and approval thresholds are not configured yet.
6. **Admin event wiring.** The outbox and posting service are implemented and tested, but
   COD/settlement events are not yet enqueued automatically from the admin.
7. **Production module environment.** `TRYTOND_MODULES` in the deployment environment must
   include the new modules; otherwise the image contains them but they are not activated.

## 9. Cleanup

The QC containers, network, databases and generated credentials are disposable. They are
not part of production and can be removed after evidence is accepted.
