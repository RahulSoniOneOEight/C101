# Update 3 - Finance flow and visual QC, ERPNext accounting benchmark

- **Date:** 2026-12-01
- **Status:** P0/P1 finance controls implemented and released to production; Tryton posting remains blocked by missing chart of accounts
- **Scope:** released admin bundle `index-CrKGrsK_.js`, COD collections, seller dues, settlements, payouts, commissions, COD correction path, tablet/desktop rendering
- **Reference:** ERPNext Accounts (v16 documentation, accessed 2026-12-01)
- **Method:** Playwright read-only browser QC on production, visual inspection of full-page screenshots, source review, read-only production database queries, and ERPNext official documentation review
- **Environment:** `https://ops.gobazarbee.com`, admin 1440x900 and 768x900; production database `buildkart` and `buildkart_experience`; Tryton database `buildkart_tryton`
- **Evidence:** local screenshots `C:\Users\LENOVO\AppData\Local\Temp\opencode\fin-*.png` (not committed)

---

## 1. Executive verdict

The **released CHG-101 bundle passes** its intended flow and visual checks:

- COD orders no longer show a native capture action.
- The 768px Orders table keeps the total and statuses visible.
- UrbanBuild's missing B2B terms are labelled as a B2C fallback, while PowerMax's configured ₹1,682 remains.
- Order #16 money is unchanged and correct.

The **finance/accounting module is not yet an accounting system**. It is a working COD subledger and a set of operational views:

- Production has **14 pending COD collections worth ₹1,07,561.74 and ₹0 collected**.
- There are **0 seller dues rows, 0 ledger entries, 0 settlements, 0 COD events, 0 payout accounts and 0 payouts**.
- Production Tryton has **0 accounts and 0 accounting moves**; no double-entry ledger exists.
- The global commission is **0%**, there are **no commission rate values or rules**, and **all 17 commission lines are zero**, while COD seller policies charge **3%**. This is a revenue-control risk.
- The admin **can read COD collections but cannot record or correct cash in the UI**, even though the correction API exists.
- Finance **write endpoints are not properly segregated**: COD policy upsert and commission override/delete use `reconciliation.read`, while cash correction requires `delivery.update` — a permission the finance role does not hold, but marketplace_admin does. There is no maker-checker.

Visual QC found two concrete defects:

1. **Settlements KPI grid and the COD override form do not form columns at desktop width.** `md:grid-cols-4` and `md:grid-cols-5` are absent from the shipped stylesheet, so the layouts stack.
2. **COD collections clip at 768px.** The table is 793px wide inside a 744px area with no horizontal-scroll wrapper; the `Recorded` column is cut off.

No console errors or failed finance requests were observed.

---

## 2. Released implementation QC (CHG-101)

| Check | Result | Evidence |
|---|---|---|
| Production bundle | Pass | `/dashboard` serves `index-CrKGrsK_.js`; previous bundle backed up as `dist.bak-chg101-20261201-112233` |
| COD capture suppression | Pass | Order #16: COD banner present, native capture section absent |
| COD money | Pass | Line ₹1,771, shipping ₹99, total/authorized/outstanding ₹1,781.45 |
| 768px Orders | Pass | Table 744/744; total header right edge 756px inside a 768px viewport |
| UrbanBuild B2B display | Pass | Displays ₹1,771 **B2C fallback · no B2B terms** |
| PowerMax B2B display | Pass | Configured ₹1,682 preserved |
| Orders list, search, nav | Pass | #16 row and `16` search correct; Orders subnav intact |
| Console/page errors | Pass | Zero on the checked production pages |

Residual: non-COD capture behavior is still covered by the synthetic unit test only; production has no non-COD payment session.

---

## 3. Finance flow QC

### 3.1 What was exercised

Read-only navigation and interaction on production:

1. Finance → COD collections: Collections, Policies, Dues tabs.
2. Policies → Edit form (opened, not saved).
3. Dues → period `2026-11` → Load.
4. Finance → Settlements: default period, KPI cards, empty state.
5. Finance → Payouts.
6. Settings → Commissions.
7. Orders → #16 → COD payment area.
8. 768px COD, policies, dues and Settlements layouts.

No record, policy, commission, collection, settlement, payout or order data was written.

### 3.2 Results

| Flow | Result | Finding |
|---|---|---|
| Finance navigation | Pass | Finance contains Settlements and COD collections; both load |
| COD collections read | Pass with usability fail | 14 rows load; all show raw `og_…` group IDs with no order number, customer, seller name, shipment, age or row action |
| COD collection status | Pass for read | All 14 are `pending`; expected total ₹1,07,561.74; collected ₹0.00 |
| COD policy list | Pass with usability fail | 4 policies, all 3.00%, all `Global cap`, all pincodes; seller column is a raw `sel_…` ID |
| COD policy edit | Pass | Edit opens with enabled `true`, 3% commission, ₹0 fee, blank caps/pincodes; Save not exercised |
| Add a new COD policy | Fail | No create action in the UI; the API supports upsert, but an operator must know a seller ID |
| COD dues by period | Pass for empty state | `2026-11` returns “No dues for this period”; this is correct because no cash has been collected |
| COD dues → statement detail | Not available | No link from the Dues tab to Settlements; no statement exists to open |
| COD admin correction | Fail | Correction API exists at `/v1/admin/orders/:orderGroupId/cod`, but no admin UI control; order detail is read-only |
| Finance write authorization | Fail: control risk | Policy upsert and commission override/delete use `reconciliation.read` (a read permission). Cash correction uses `delivery.update`, which the finance role does not hold; marketplace_admin does. No maker-checker or amount threshold |
| Settlement list | Pass for empty state | 0 statements, 0 collected orders, ₹0.00 goods/commission/due |
| Settlement detail | Not testable | 0 statements; visual state cannot be inspected with real data |
| Payout list | Pass for empty state | 0 payouts, 0 payout accounts; page gives no reason or next step |
| Commission configuration | Fail: revenue risk | Global commission 0%, no commission values, no rules, 17 commission lines all zero |
| Console/HTTP errors | Pass | 0 console errors; 0 failed finance requests |

### 3.3 Data evidence

| Datum | Value | Source |
|---|---|---|
| COD collections | 14, all `pending` | `buildkart_experience.cod_collection` |
| COD expected cash | ₹1,07,561.74 | sum of `expected_minor` |
| COD collected cash | ₹0.00 | sum of `collected_minor` |
| COD collection events | 0 | `cod_collection_event` |
| COD order dues | 0 | `cod_order_due` |
| Seller dues ledger | 0 | `seller_dues_ledger` |
| COD seller policies | 4, all 3.00% | `cod_seller_policy` |
| COD commission overrides | 0 | `cod_order_commission` |
| Payout accounts | 0 | `payout_account` |
| Payouts | 0 | `payout` |
| Global commission value rows | 0 | `commission_rate_value` |
| Commission rules | 0 | `commission_rule` |
| Commission lines | 17, all zero | `commission_line` |
| Tryton accounts | 0 | `buildkart_tryton.account_account` |
| Tryton accounting moves | 0 | `buildkart_tryton.account_move` |

Source evidence for the authorization finding:

- `services/backend/packages/api/src/api/admin/buildkart/cod/policies/route.ts` lines 12 and 26: both GET and POST use `reconciliation.read`.
- `services/backend/packages/api/src/api/admin/buildkart/cod/commission/route.ts` lines 16 and 33: override POST and DELETE use `reconciliation.read`.
- `services/backend/packages/api/src/api/admin/buildkart/order-groups/[id]/cod/route.ts` line 29: cash correction uses `delivery.update`.
- `services/experience-api/src/index.ts` line 1756: operator routes accept `marketplace_operator`, `support_operator` or `super_admin`; the COD correction endpoint separately restricts to super/marketplace/finance/ERP roles.
- `services/backend/packages/api/src/lib/rbac.ts`: `finance` holds `reconciliation.read` but not `delivery.update`; `marketplace_admin` holds `delivery.update` but not `reconciliation.read`.

Interpretation:

- The COD receivable lifecycle has **not yet completed once in production**: no cash capture, therefore no dues, statement or settlement.
- The COD subledger is internally consistent for the pending state, but the downstream screens are unproven with real collected cash.
- The 3% COD policy and 0% global commission are two different configuration paths. COD dues would use 3%; prepaid orders currently produce zero commission.
- No accounting journal exists in Tryton; the COD ledger is a standalone subledger, not part of double-entry books.

---

## 4. Visual QC

Screenshots inspected at 1440x900 and 768x900. Findings ordered by operational impact.

| # | Screen | Severity | Finding | Evidence |
|---|---|---|---|---|
| V1 | COD collections @768 | High | Table is 793px wide in a 744px container with `overflow: visible`; the `Recorded` column is cut off. No horizontal scroll wrapper. | `fin-cod-768.png`; measured 793/744 |
| V2 | Settlements @1440 | High | KPI cards stack one per row instead of four columns. The wrapper computes `grid-template-columns: 1148px` despite `md:grid-cols-4`. | `fin-settlements.png`; computed style |
| V3 | COD collections @1440 | High | The per-order override fields stack vertically instead of using `md:grid-cols-5`; the form occupies the top of the page ahead of the work queue. | `fin-cod-collections.png` |
| V4 | COD collections | High | Work queue uses raw order-group IDs; no order number, customer, seller name, shipment, age or link. Operators cannot identify an order without copying IDs into another system. | `fin-cod-collections.png` |
| V5 | COD policies | Medium | Seller column shows raw `sel_…` IDs; “Global cap” does not show the actual cap; no seller names. | `fin-cod-policies.png` |
| V6 | COD policy edit | Medium | Enabled is a free-text `true / false` input instead of a toggle; invalid text is possible. | `fin-cod-policy-edit.png` |
| V7 | COD dues | Medium | Empty state says “No dues for this period” but does not explain that dues appear only after cash is collected, nor link to Settlements. Export CSV remains enabled with no rows. | `fin-cod-dues.png` |
| V8 | Settlements empty state | Medium | Honest badges (“Simulated ledger”, “No payout execution”), but no link or next step to COD collections when there are 0 collected orders. | `fin-settlements.png` |
| V9 | Payouts | Low | Empty page with “No records / No payouts found”; no explanation that COD-only operations create no payouts, and no link to Settlements. Page also lacks `main h1` (breadcrumb/card heading only). | `fin-payouts.png` |
| V10 | Commissions | High | Displays Global Commission **0%** with no warning, while COD policies show 3%. A 0% global rate looks like an intentional setting, not a missing value. | `fin-commissions.png` |

What passed visually:

- Money formatting is consistent (₹, two decimals).
- Status badges are readable and colour-coded consistently.
- Headings and explanatory copy on Settlements are clear.
- Empty states are honest about simulated/no-payout behavior.
- No overlapping text, broken images or console errors.
- Finance nav grouping and active state are correct.

---

## 5. ERPNext accounting benchmark

ERPNext is an ERP; BazarBee is a marketplace operations console with Tryton as its selected ERP. The comparison is a **control-pattern benchmark**, not a request to replace Tryton or copy every ERPNext feature into the admin.

Reference pages:

- Accounts overview: https://docs.frappe.io/erpnext/accounts
- Chart of Accounts: https://docs.frappe.io/erpnext/chart-of-accounts
- Journal Entry: https://docs.frappe.io/erpnext/journal-entry
- Payment Entry: https://docs.frappe.io/erpnext/payment-entry
- Payment Reconciliation: https://docs.frappe.io/erpnext/payment-reconciliation
- AR/AP: https://docs.frappe.io/erpnext/accounts-receivable-and-payable
- Bank Reconciliation: https://docs.frappe.io/erpnext/bank-reconciliation
- Period Closing: https://docs.frappe.io/erpnext/period-closing-voucher
- Accounting Reports: https://docs.frappe.io/erpnext/accounting-reports
- Cost Center: https://docs.frappe.io/erpnext/cost-center
- India Compliance: https://docs.frappe.io/erpnext/india-compliance-app

### 5.1 Capability comparison

| # | Capability | ERPNext reference | BazarBee today | Gap / risk | Suggestion | Priority |
|---|---|---|---|---|---|---|
| 1 | Double-entry general ledger | Chart of Accounts; Journal Entry; General Ledger; Trial Balance | Custom COD subledger; Tryton has 0 accounts and 0 moves | No auditable books, no trial balance, no P&L | Define a posting map and post COD/commission/GST/TCS/dues to Tryton; keep the admin as the operational subledger | P1 |
| 2 | Receivables and ageing | AR report with invoice-level outstanding and ageing buckets; statements/dunning | `cod_order_due` + `seller_dues_ledger`; Settlements list; no ageing, no paid/part-paid status, no dunning | Cannot prioritise overdue seller dues or prove collection | Add dues ageing (0-14/15-30/31-60/60+), statement status, part-payment and receipt allocation; automate the 14/30-day rules | P0 |
| 3 | Seller payouts / payables | AP, Payment Entry, Payment Order, bank reconciliation | Payouts page empty; 0 payout accounts; no payout execution | Prepaid seller settlement has no operational path | Add a seller payable ledger for prepaid, payout batches and bank references; keep execution disabled until approved | P1 |
| 4 | Payment entry and allocation | Payment Entry for receive/pay/transfer; invoice references; advances; write-offs | COD cash capture only (seller portal); no dues receipt or bank/UPI allocation | Cannot record a seller's UPI/NEFT payment against a dues statement | Add “record dues receipt” with reference, date, amount and allocation to one or more statements | P1 |
| 5 | Payment reconciliation | Match unallocated payments/credits to invoices; show difference | None | Expected vs collected vs banked cannot be reconciled | Build a reconciliation view: expected, collected, banked, short/refused, unallocated | P1 |
| 6 | Commission revenue | Item/party rules; revenue accounts; taxes on charges | Global 0%, no value rows, no rules; COD policy 3%; 17 lines at zero | Prepaid revenue leak and inconsistent COD/prepaid treatment | Set the approved commission policy, add a zero-rate warning, show commission on order/statement, post to revenue + GST output | P0 |
| 7 | GST / TCS / statutory reporting | Tax templates, GSTIN/HSN, e-invoice/e-way bill, GSTR reports, TDS/TCS | GST on commission 18%; TCS 18% default or product rate; no GSTR-8 export; no GST returns | TCS/GST cannot be filed or reconciled from the admin | Add tax ledger codes, GSTR-8 export, invoice/credit-note references, and CA-approved TCS treatment | P1 |
| 8 | Credit/debit notes and refunds | Credit Note, Debit Note, return/refund documents | COD refunds disabled; refusal requires seller credit note but no admin surface; returns simulated | Refused/short COD has no documented adjustment trail | Add seller credit-note reference and adjustment ledger line for refused/short orders; surface it on the statement | P1 |
| 9 | Period close and lock | Period Closing Voucher; Accounting Period; Accounts Frozen Upto | Monthly `period` strings; no close, freeze or carry-forward verification | Prior periods can change silently; carry-forward is unproven | Add period states (open/closing/closed), lock closed periods, require a reason for reopen, verify carry-forward totals | P1 |
| 10 | Financial statements | Trial Balance, Balance Sheet, P&L, Cash Flow, General Ledger | Operational summaries only; no statements | Management cannot see margin, tax liability or cash position | Consume Tryton reports or add a finance export; start with commission revenue, TCS/GST liability and dues ageing | P1 |
| 11 | Bank reconciliation | Bank Transaction import, clearance dates, reconciliation tool | None | Dues receipts and payouts cannot be matched to the bank | Add UPI/NEFT receipt import and matching; start manual, automate later | P2 |
| 12 | Cost centers / dimensions / budgets | Cost Center tree, Accounting Dimensions, Budgets, Budget Variance | Seller and period only | No channel/category/entity profitability; no spend control | Add seller, channel and category dimensions to ledger exports; add budgets only when volumes justify | P2 |
| 13 | Audit trail and segregation of duties | Submit/cancel/amend, immutable ledger, role permissions, workflows | COD event table and admin correction API exist; no UI, no event viewer, no maker-checker | Corrections are unauditable in practice; one operator can override and collect | Expose the event timeline; require reason + second approver for corrections/overrides above a threshold | P0 |
| 14 | Multi-currency | Multi-currency accounts, exchange rates, revaluation | INR only | Cross-border sellers/buyers unsupported | Defer; keep currency fields and document the INR-only boundary | P2 |

### 5.2 Target posting model (needs CA sign-off)

The missing link is a repeatable journal map. A minimal COD posting, once cash is collected:

| Entry | Debit | Credit | Purpose |
|---|---|---|---|
| Seller dues raised | Seller receivable (total due) | Commission revenue (ex-GST) | Platform fee earned |
| | | GST output on commission | Tax on the platform fee |
| | | TCS payable | TCS collected by the operator |
| | | COD fee revenue | Fee, if configured |
| | | Adjustments / waivers | Approved corrections |
| Dues receipt | Bank / cash | Seller receivable | Seller pays by UPI/NEFT |
| Refused / short | Seller receivable adjustment | Seller credit note / adjustment | Evidence-backed correction |

Prepaid orders mirror this with cash/bank received, seller payable, commission revenue and tax; TCS treatment needs CA confirmation. The posting map must be implemented once and reused by COD, prepaid, refunds and payouts.

---

## 6. Prioritized recommendations

### P0 - before finance operations scale

1. **Add admin COD cash capture/correction UI.**
   - The API already exists; add a row action and order-detail action with amount, status, proof, reason, expected version and an event timeline.
   - Acceptance: an authorized finance operator can correct a collection; the audit event is visible; a second role is required above a threshold.

2. **Fix finance write authorization and segregation of duties.**
   - Replace `reconciliation.read` on policy/commission writes with an explicit finance write permission.
   - Align the cash-correction route with finance: either grant finance the required write permission or add a dedicated `cash.correct` permission; decide explicitly whether marketplace_admin may correct cash.
   - Add maker-checker and amount thresholds for commission overrides and cash corrections.
   - Acceptance: the intended finance role can correct cash; an unauthorized role receives 403 on every finance write; a second approver is required above the agreed threshold; denials and approvals are audited.

3. **Fix commission configuration.**
   - Set the approved global value and rules, or explicitly label a 0% pilot.
   - Acceptance: a prepaid test order produces the intended commission; 0% cannot be saved without an explicit acknowledgement.

4. **Make the COD queue operable.**
   - Show order number, customer, seller name, shipment, age and amount; add status filter, search, pagination, row link and export.
   - Acceptance: an operator can find a pending collection by seller or order number without copying an ID.

5. **Fix the two visual defects.**
   - Add `overflow-x-auto` around the COD table and a tablet column policy.
   - Add the missing `md:grid-cols-4` / `md:grid-cols-5` rules (or safelist them) so Settlements KPIs and the COD override form form columns.
   - Acceptance: 1440px shows four KPI columns; 768px reaches every COD column without clipping.

### P1 - accounting control

6. **Complete the dues lifecycle.** Issue → part-paid → paid → overdue, with 14/30-day suspension states and a receipt reference.
7. **Link COD Dues to Settlements.** One statement surface, filtered by period; remove duplicate summary logic.
8. **Post to Tryton.** Implement the journal map for COD/commission/GST/TCS/dues; verify with a trial balance and a controlled test order.
9. **Add reconciliation.** Expected vs collected vs banked, with short/refused and unallocated receipts.
10. **Add period close and lock.** Prevent silent edits to closed periods; verify carry-forward.
11. **Add statutory exports.** GSTR-8/TCS export, GST on commission summary, credit-note references.

### P2 - scale and insight

12. Financial reports (P&L, dues ageing, commission revenue, TCS liability) from Tryton or an approved export.
13. Bank/UPI reconciliation automation.
14. Channel/category cost dimensions and budgets.
15. Multi-currency and payout execution when the business requires them.

---

## 8. P0/P1 implementation and production release (2026-12-01)

The owner approved the finance P0/P1 bundle for production. CHG-102 records the
scope and verification.

### 8.1 What shipped

| Item | Implementation | Verification |
|---|---|---|
| P0 cash capture/correction | COD queue row action opens a cash panel (result, amount, proof, required reason, expected version, audit-event count/list); posts through the typed admin client | Staging: order #255 captured ₹3,889.50, audit event written, zero errors. Production: panel opens with the 0-event audit state; no production cash was written |
| P0 finance permissions | `finance.configure` for policy/commission writes; `finance.approve` for approvals; `cash.correct` for cash; `dues.reconcile`; `period.close`; finance no longer needs `delivery.update` | Route validation returns business 400s, not permission 403s, for authorized operator; receipt/cash/policy/commission/period-close routes registered |
| P0 maker-checker | Cash corrections above ₹50,000 and every commission override create a pending approval; the requester cannot approve their own action; a different finance operator executes from the Approvals queue | Staging: commission request 202, self-approval 409, second operator 200 and repriced 3% → 4% (₹15,960); cash request 202, self-approval 409, independent rejection 200. Production Approvals tab shows 0 pending |
| P0 commission-zero guard | Warning on COD collections and `commissions.list.before` widget | Visible on production COD page and Settings → Commissions |
| P0 COD queue | Order number, customer, seller name, amount, status, age, proof, row action; search, status filter, CSV export, policy creation with seller names | Production: 14 rows, ₹1,07,561.74 pending, #16 identifies PowerMax Depot, search `16` returns one row; 14/14 QC checks |
| P0 visual fixes | COD tables wrapped in horizontal scroll; `fin-grid-4` / `fin-grid-5` working CSS | Production 768px COD table scrolls (845/744); Settlements KPIs render four columns |
| P1 receipts | `cod_dues_receipt` table; receipt form on Settlements; overpayment rejected; status derived | Staging: ₹58.16 receipt → part-paid, paid ₹58.16, balance ₹100.00; overpayment rejected 400 |
| P1 statement lifecycle | open / part-paid / paid / overdue, paid and balance, age, 14/30-day review | Staging statement part-paid at 21 days showed “14d+ · COD review”; production empty state remains honest |
| P1 period close | `cod_period_close`; Close period action; receipts/corrections blocked | Staging close 200; closed-period receipt rejected 409 |
| P1 reconciliation | Amount due, paid, balance, age and receipt list | Synthetic production UI rendered part-paid, ₹158.16 due, ₹58.16 paid, ₹100.00 balance |
| P1 journal export | Balanced journal CSV and JSON (receivable, commission, GST, TCS, fee, adjustments, opening dues, receipts) | Production synthetic UI produced `bazarbee-cod-journal-2026-12.csv`; JSON export balanced at 21,632 debit = credit |
| P1 Tryton chart and adapter | Two companies, 31 platform + 76 trading accounts, FY 2026-27, 12 periods, 6 journals, 12 taxes, 4 seller parties; dry-run/default-deny importer | Production chart verified; production dry-run passed with 4 lines and no move; staging posted `BBI-000002` |
| P1 GSTR-8/TCS | Per-order TCS CSV with seller, order, invoice reference, goods and TCS | Production synthetic UI produced `bazarbee-gstr8-tcs-2026-12.csv` |

### 8.2 Production release

- **Admin bundle:** `index-CryL6ifD.js`; previous `index-Bv8rs63N.js`
- **Admin rollback:** `dist.bak-p0p1-20261201-172347`
- **Tryton backup:** `/opt/buildkart-releases/tryton-backup-20261201-172017/buildkart_tryton.sql`
- **Tryton provisioning:** `BazarBee India` 31 accounts; `BazarBee Trading` 76 accounts; FY 2026-27 with 12 periods each; 6 finance journals; 12 taxes; 4 seller parties; 0 moves
- **Code rollback:** `/opt/buildkart-releases/chg101-admin-src/prod-backup-20261201-135050`
- **Experience API:** `index.ts` and `cod-store.ts` copied into the running service and restarted; schema created `cod_dues_receipt` and `cod_period_close`
- **Medusa API:** new receipts/period-close routes, source permission files, and source rbac updated; service restarted
- **Production QC:** 15/15 checks passed; zero console/page errors; zero failed finance requests
- **Maker-checker production:** approvals queue loads with 0 pending; a missing approval returns `409 not-pending` (route and permission active); no approval or money row was created in production
- **Production data:** no COD cash, receipt, statement or period-close row was written. The 14 pending collections remain pending. Production receipt/period-close tables are empty.

### 8.3 Verification detail

- Admin `tsc -b` and Experience API `tsc --noEmit` pass.
- Staging cash capture posted commission ₹119.70, GST ₹21.55, TCS ₹16.91, total due ₹158.16.
- Staging receipt ₹58.16 produced part-paid, paid ₹58.16, balance ₹100.00.
- Staging overpayment (₹200.00 against ₹100.00) was rejected 400.
- Staging period close succeeded; a later receipt was rejected 409.
- Production authorized write routes returned business validation (400) rather than 403 for cash, receipts, policies, commission and period close.
- Production COD table at 768px scrolls horizontally (845/744); the action column is reachable.
- Staging maker-checker: commission request 202; self-approval 409; independent approval 200 and repriced the statement to 4% (commission ₹15,960, due ₹20,524); cash approval request 202; self-approval 409; independent rejection 200.
- Production Approvals tab renders 0 pending; the approvals API returns `cash_threshold_minor: 5000000`.
- Production Tryton chart: `BazarBee India` 31 accounts, `BazarBee Trading` 76 accounts, FY 2026-27 with 12 periods each, 6 COD/finance journals, 12 tax records, 4 seller parties, 0 moves.
- Production adapter dry-run resolved `COD-DUES`, period 2026-12, accounts 1200/4000/2200/2210 and the seller party; it printed debit 158.16 = credit 158.16 and created no move.
- Staging adapter posted a balanced move as `BBI-000002`; the trial-balance lines matched the four journal components.
- Synthetic statement UI rendered status, paid, balance, age, receipt form and both CSV downloads with zero console errors.
- Journal CSV contained 6 balanced rows: debit 21,632 minor = credit 21,632 minor (dues 15,816 + receipt 5,816 each side).
- GSTR-8 CSV contained the per-order TCS row: goods 399,000, TCS 1,691, invoice INV-TEST-1.

### 8.4 Remaining blockers

1. **First production Tryton posting is pending real COD dues.** The chart is provisioned (31 platform + 76 trading accounts), taxes and seller parties exist, and the adapter dry-run passes. Production still has 0 moves because all 14 COD collections are pending; there is no real collected statement to post.
2. **Seller payout execution is explicitly descoped from this bundle.** Payouts remain disabled and no payout account exists; it needs a separate provider/bank integration and change contract.
3. **No live non-COD payment sample.** Non-COD capture remains covered by the synthetic unit test.
4. **Container-level release.** Admin assets, Experience API source and Medusa source were updated in running containers. The committed source is the reproducible path for the next image build.

---

### 8.5 Admin console and accounting QC (2026-12-01)

Read-only production pass on bundle `index-CryL6ifD.js`.

| Area | Result |
|---|---|
| Top-level console | Pass: Orders, Products, Inventory, Customers, Promotions, Sellers, Finance, Price lists, Merchandising, Editorial, Settings |
| Finance routes | Pass: COD collections, Settlements, Commissions, Delivery rates, Fulfillment, Shipments, Returns, Inventory requests, Seller health |
| COD queue | Pass: 14 collections, ₹1,07,561.74 pending, seller names, order #16, search, policy create form, dues empty state, approvals queue |
| Settlements | Pass: Journal CSV, **Journal JSON**, GSTR-8 TCS, Close period, four-column KPI grid |
| Order #16 | Pass: ₹1,771 / ₹99 / ₹1,781.45; COD banner; no capture action |
| Product | Pass: ₹1,771 B2C, ₹1,682 B2B, B2C fallback label |
| Navigation | Pass: Orders and Finance children present |
| Tablet | Pass with note: Orders 744/744; COD table scrolls 845/744 and the action column is reachable, but the scroll affordance is not visually obvious |
| Console errors | **0** |
| Tryton accounting | Pass: 2 companies, 31 platform + 76 trading accounts, FY 2026-27 with 12 periods each, 6 journals, 12 taxes, 4 seller parties, **0 moves** |

Test note: the only “failure” in the automated run was an assertion expecting the
Settings → Commissions page `h1` to read “Commissions”; the page correctly reads
**“Global Commission.”** This is not a UI defect.

Visual/scope findings:

- **COD at 768px:** the action column requires horizontal scrolling. It works, but
  a sticky action column or a visible scroll cue would improve operability.
- **Payouts:** empty state is honest (“No records / No payouts found”) but gives no
  reason or next step. Payout execution remains descoped.
- **Global commission:** the 0% warning is visible on COD and Commissions; the rate
  itself is still a business decision.
- **Settlements:** empty because all COD collections are pending; the receipt form
  correctly stays hidden.
- **Accounting console:** the admin has finance operations but no general-ledger,
  trial-balance or journal browser; those remain in Tryton. Add read-only links if
  operators need them.

**Verdict:** admin console and finance operations **pass**. No production write,
money entry, receipt, approval or accounting move was created during QC.

### 8.6 Seller portal COD and dues update (2026-12-02)

The seller/vendor portal was updated to match the admin finance controls.

| Area | Result |
|---|---|
| COD & dues route | New seller route at `/seller/cod`; visible in the sidebar |
| COD queue | Seller-scoped collections with shipment state, expected, collected, proof and age; production shows only PowerMax's 3 of 14 collections |
| Missing shipment | Production shows **3 PowerMax COD orders awaiting shipment booking**; capture is disabled until a shipment exists |
| Dues statement | Commission, GST on commission, TCS, COD fee, adjustments, total, receipts, paid and balance; “not a tax invoice” |
| Receipts/balance | Production has no dues entries, receipts or balance; staging showed total ₹205.24, paid ₹58.16, balance ₹147.08 |
| Cash capture | Full collection requires proof; short/refused require a reason; collected/short/refused are read-only after capture |
| Copy | “Simulated staging data” removed; product studio shows **Production**; shipments/returns show **Simulated data** |
| Routes | Orders, Products/Catalogue, Inventory, Customers, Promotions, Payouts, Reviews, Settings, COD & dues, Shipments, Returns and Delivery rates all load |
| Tablet | Seller COD table 744/744 at 768px; no page overflow |
| Mobile | Seller COD page 390/390 at 390px; table scrolls inside its container, page does not overflow |
| Console errors | **0 JavaScript errors**; one handled 404 for an order with no shipment projection |
| Production money writes | None |

#### Production seller QC (2026-12-02, read-only)

Ran against the live vendor bundle `index-BZn08ETQ.js` as **PowerMax Depot**
(`powermax@mercur.dev`): **30/30 checks passed**.

- Seller isolation: the COD workspace showed 3 collections and ₹16,898.79, not
  the admin total of 14 collections.
- All three collections showed **awaiting shipment booking**, `No shipment`, and
  the capture panel stayed disabled with the explanation “Cash capture is
  disabled until a shipment is booked.”
- Dues tab: zero commission, GST, TCS, COD fee, adjustments, total, paid and
  balance; the empty state and “not a tax invoice” note rendered. The TCS
  explainer is now hidden when there are no statement entries.
- Product/Catalogue: “Create a product” and the Product Studio journey rendered;
  no staging copy. Shipments: “Simulated data” and the empty state rendered.
- Order detail loaded for order `#16`; its delivery section showed the handled
  fallback “No Seller-scoped shipment projection is available for this order
  yet” because no shipment exists. The only HTTP 404 was that projection
  request; there were no JavaScript page errors.
- Finance snapshot after QC was unchanged: **14 pending COD collections, 0
  approvals, 0 dues receipts, 0 period closes, 0 order dues, 0 ledger entries
  and 0 Tryton moves**.

Production blocker: **no shipments exist**, so seller cash capture cannot start even
though 14 COD collections are pending. The seller queue now states this explicitly.
Booking shipments remains part of the deferred fulfillment decision; admin financial
correction by order group remains available.

Release: `index-BZn08ETQ.js` (rebuilt to hide the empty-statement TCS note); vendor
rollback `dist.bak-cod-20261202-072248`. The earlier release was `index-ESAWJGIK.js`.

## 9. Limitations

- The finance flow has **no collected COD cash in production**, so the statement detail, dues posting, settlement carry-forward and payout screens were not visually verified with real data.
- PowerMax has **no products in production**, so the Product Studio entry page and production copy were verified, but no product edit form was available to exercise.
- The seller order detail requests a delivery/returns projection. For an order with no shipment the experience API returns a handled 404 and the widget shows a fallback; no seller action is blocked, but a future API change should return an empty projection instead.
- No non-COD payment session exists in production; non-COD capture behavior remains unit-tested only.
- ERPNext is a benchmark, not the selected ERP. BazarBee's selected ERP is Tryton; recommendations are framed as posting/reconciliation patterns, not a platform switch.
- Tax and posting recommendations require CA/finance sign-off; this document is not tax advice.
- Screenshots are retained locally because they contain operator and seller identifiers; they are not committed.
- The two visual defects recorded in section 4 were fixed in the P0/P1 release (section 8). This section describes the original QC state.
- Posting to Tryton, seller payouts and live non-COD verification remain blocked or deferred as listed in section 8.4.
