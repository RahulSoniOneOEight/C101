# ERP plan — vendor payment scheduling, advances, partial payments, payment runs (Phase 3.5) — 18 Dec 2026

Status: Phase **3.5** implemented, unit-tested and verified in production on the posted supplier
bill `BILL-IN-0001`: due-date scheduling, scheduled payments, a partial payment (₹30) plus a
payment run (₹70) settling the bill, and a paid advance (₹40) applied to a second posted bill
`BILL-IN-0002` followed by a partial payment (₹60) that reconciled it to `paid`.

## Production pins after this slice

| Surface | Image | Notes |
|---|---|---|
| Experience API + workers | `bazarbee-prod-experience-api:a38e1c2b-vpay` | healthy |
| Medusa API + worker | `bazarbee-prod-medusa:9a151ab3-vpay` | healthy; vendor-payment proxies registered (`401`, not 404) |
| Env backups | `.env.bak-vpay-*`, `.env.bak-medusa16-*` (failed build), `.env.bak-medusa17-*` | |

## What was built

**Pure module `src/finance/vendor-payments.ts`**
- `resolveDueDate`: due date priority = explicit override > `credit_days` on invoice date > Tryton
  `payment_term_date` > invoice date; `addDays`/`diffDays`, overdue buckets (`current`, 1-30,
  31-60, 61-90, 90+).
- `buildScheduleRow` / `buildScheduleBoard`: per-bill schedule row (due date + source, total,
  amount to pay, scheduled, available, overdue days, status `paid`/`scheduled`/`overdue`/`due`/
  `not_due`, bucket) and board totals (outstanding, scheduled, overdue, due today, buckets).
- `validateVendorPaymentInput`, `validatePaymentAgainstBill` (supplier match, outstanding > 0,
  amount ≤ amount_to_pay − already scheduled), `validateAdvanceApplication` (paid advance, kind,
  not already applied, same supplier, amount ≤ invoice outstanding).
- `validatePaymentRunInput` + `planPaymentRun`: selects due bills (due date ≤ as_of; explicit
  `invoice_ids` may include not-yet-due; `include_not_due`, supplier filter, skip fully scheduled),
  orders by due date then invoice id, optional `max_total_minor` cap with partial allocation of the
  last bill, totals/skipped.

**Store `src/store/vendor-payment-store.ts`**
- `vendor_payment` (reference `VPAY-000001`, kind `invoice_payment`/`advance`, supplier, invoice,
  purchase, amount, due date, payment date, mode, bank account, status
  `scheduled`/`paid`/`failed`/`cancelled`, run id, Tryton move id/number, payable line id,
  applied invoice id/at, error/notes), `vendor_payment_run` (`VPRUN-000001`, as_of, status
  open/executed/partial/cancelled, request/totals jsonb), `vendor_bill_schedule` (invoice due-date
  override / credit days).

**Tryton (`TrytonErp`)**
- `listSupplierBills` / `getSupplierBill`: posted supplier invoices (`account.invoice` type `in`)
  with party code/name, invoice date, term date, total, `amount_to_pay`, linked purchases.
- `postSupplierPayment`: posts a `PAYOUT` journal move `Dr 2000 Trade Payables (party)` /
  `Cr bank account (default 1320)` through the idempotent posting service (reference `VPAY-…`),
  links the payable line to the invoice via `invoice_payment` so **partial payments reduce
  `amount_to_pay`**, and once net amount to pay reaches zero reconciles all unreconciled payable
  lines (invoice payable + payment/advance lines) → invoice state `paid`.
- `applySupplierAdvanceToInvoice`: validates the paid advance line (debit on 2000, unreconciled,
  same party, amount ≤ invoice outstanding), links it to the invoice via `invoice_payment`, and
  settles/reconciles when the invoice reaches zero.

**API (roles super_admin / finance_operator)**
- `GET /v1/admin/finance/vendor-payments/bills?supplier_code=&as_of=&include_paid=`
- `PUT|POST /v1/admin/finance/vendor-payments/bills/{invoiceId}/schedule`
  `{due_date?, credit_days?, notes?}`
- `GET|POST /v1/admin/finance/vendor-payments` (filters status/kind/supplier/invoice/run; create
  scheduled payment or advance, optional `pay_now: true`)
- `GET /v1/admin/finance/vendor-payments/{id}`; `POST .../{id}/pay`;
  `POST .../{id}/cancel`
- `POST /v1/admin/finance/vendor-payments/advances/{id}/apply` `{invoice_id, date?}`
- `POST|GET /v1/admin/finance/vendor-payments/runs`; `GET .../runs/{id}`;
  `POST .../runs/{id}/execute`
- Admin proxy routes under `api/admin/buildkart/finance/vendor-payments/...` (`finance.configure`);
  `experienceAdminFetch` method union extended with `PUT` (`9a151ab3`).

## Live QC (API `a38e1c2b-vpay`; Tryton SQL verified)

```
1  bills board as_of 2026-12-18 -> 200: BILL-IN-0001 (invoice 1, SUP-001) due 2026-12-17
   (invoice_date), status overdue, overdueDays 1, bucket 1-30, toPay 10000, scheduled 0
2  PUT bill 1 schedule {credit_days: 1} -> 200 creditDays 1; board shows due 2026-12-18
   source credit_days status due bucket current
3  validation: amount 0 -> 422; amount 20000 -> 422 "exceeds available 10000 on bill BILL-IN-0001"
4  schedule 10 -> 201 VPAY-000001 scheduled; cancel -> 200 cancelled
5  schedule partial 30 -> 201 VPAY-000002 scheduled, due 2026-12-18; board scheduled 3000,
   available 7000, status due
6  pay VPAY-000002 -> 200 paid, move BBT-000004, payable line 24, result invoiceState posted,
   amountToPayMinor 7000, reconciled false, paymentLines [24]; board toPay 7000 scheduled 0
7  create payment run {as_of 2026-12-18, supplier_code SUP-001} -> 201 VPRUN-000001 open,
   totals {billCount 1, totalMinor 7000, overdueMinor 0, partialCount 0, paymentCount 1},
   payments [VPAY-000003 scheduled invoice 1 amount 7000]
8  execute run -> 200 run executed, processed 1, paid 1, failed []; VPAY-000003 paid move BBT-000005
9  bill 1 after run -> amountToPayMinor 0, status paid
10 QC purchase (PO #6, qty 1 @100) + GRN-000007 + bill -> posted BILL-IN-0002 (invoice 6,
   amountToPay 10000, overdue 1 day)
11 create+pay advance 40 -> 201 VPAY-000004 advance paid move BBT-000007, payable line 32
12 apply advance to invoice 6 -> 200 application amountToPayMinor 6000, reconciled false,
   paymentLines [32], advance appliedInvoiceId 6; apply again -> 422 already applied
13 pay remaining 60 with pay_now -> 201 VPAY-000005 paid move BBT-000008, result
   invoiceState paid, amountToPayMinor 0, reconciled true, paymentLines [32,34]
14 bill 6 after advance+payment -> toPay 0 status paid; pay VPAY-000005 again -> 409 already paid
15 payment run with nothing due -> 422 "No bills are due for the selected filters."
16 list payments -> 5 (VPAY-000001 cancelled; 2/3 paid; 4 advance paid applied 6; 5 paid)
17 list runs -> VPRUN-000001 executed totals {billCount 1, totalMinor 7000, executedPayments 1, failedPayments 0}
SQL: invoices 1 BILL-IN-0001 paid 100.00, 6 BILL-IN-0002 paid 100.00;
moves BBT-000004 VPAY-000002, BBT-000005 VPAY-000003, BBT-000007 VPAY-000004,
BBT-000008 VPAY-000005; payable lines 21 (invoice 1) reconciled with 24+26 (reconciliation 1),
line 31 (invoice 6) reconciled with 32+34 (reconciliation 2).
```

Production records created by this QC: BILL-IN-0001 (₹100) fully paid via VPAY-000002 (₹30) +
VPAY-000003 (₹70 in VPRUN-000001); QC PO #6 → GRN-000007 → BILL-IN-0002 (₹100) paid via
VPAY-000004 advance ₹40 applied + VPAY-000005 ₹60; VPAY-000001 cancelled; schedule override for
invoice 1 (credit_days 1). All balanced double-entries (Dr 2000 / Cr 1320) — reversable if needed.

## Fixes / commits

- `a38e1c2b`: Phase 3.5 implementation + proxies; tests **178 pass / 0 fail** across 28 files
  (10 new vendor payment tests); `tsc --noEmit` clean.
- `9a151ab3`: `experienceAdminFetch` accepts `PUT` (Medusa image build failed on TS2322 for the
  bill schedule proxy).

## Still open

- **Phase 3.6**: purchase register & vendor scorecard (price trend, on-time, rejection rate).
- **Phase 2** (transfers, batch/expiry, landed cost, reorder levels, cycle counts, barcode),
  journal voucher attachments/approval, admin UI screens for RFQ/GRN/3-way match/vendor payments
  and screen-QC refactors of existing screens.
- **Business inputs**: 0.2 opening stock quantities, 0.5 opening balances, real seller GSTIN
  profile, product `gst_rate` metadata + missing HSN; catalogue cleanup for stale Tryton templates.
