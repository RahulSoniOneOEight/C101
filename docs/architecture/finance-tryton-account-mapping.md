# Finance - Tryton account mapping and chart of accounts (draft for approval)

- **Status:** Approved and provisioned in Tryton; first production posting pending a real collected COD statement.
- **Date:** 2026-12-01
- **Scope:** BazarBee marketplace commission, COD seller dues, TCS, GST on commission, COD receipts, prepaid seller payable and payouts
- **Current Tryton state:** 2 companies; 31 platform accounts; 76 trading accounts; 12 tax records; 4 seller parties; 0 accounting moves
- **Related:** `docs/architecture/payments-cod.md`, `docs/architecture/finance-indian-trading-chart-of-accounts.md`, CHG-102, `docs/updates/update-03-finance-flow-visual-qc-erpnext-benchmark.md`

> This is an accounting design proposal, not tax advice. Account names, tax rates and
> TCS/GST treatment must be approved by the company's CA/finance owner before use.

---

## 1. Design rules

1. **One control account per relationship, not one account per seller.**
   - Seller receivable and seller payable use a party subledger.
   - The seller is a Tryton party; balances are read per party.
2. **COD is a receivable from the seller, never a customer receipt.**
   - BazarBee never holds COD goods cash.
   - The seller owes commission, GST on commission, TCS and any COD fee.
3. **Prepaid is a payable to the seller.**
   - BazarBee holds buyer money and owes the seller net of commission, GST, TCS and fees.
4. **Commission revenue is recognised ex-GST.**
   - GST on commission is a separate output-tax liability.
5. **TCS is a separate liability, never revenue.**
   - It appears on the seller dues statement and GSTR-8, not on the fee invoice.
6. **Every journal line carries the seller party where the account requires it.**
   - Channel (B2C/B2B) and category are analytic dimensions, not separate accounts.
7. **Only approved account codes are posted.**
   - The adapter must fail closed if a mapping code is missing or disabled.

---

## 2. Proposed chart of accounts

Codes are four digits for readability. They can be remapped to the company's existing
Tryton numbering without changing the posting logic.

### Assets

| Code | Account | Tryton type | Party | Reconcile | Purpose |
|---|---|---|---|---|---|
| 1100 | Bank - Operating | bank | No | Yes | Operating bank account |
| 1110 | Cash - Office | cash | No | No | Petty/office cash, if used |
| 1120 | Cash / UPI Clearing - COD | asset | No | Yes | Seller dues received by UPI/NEFT/cash, before bank sweep |
| 1130 | Payment Gateway Clearing - Prepaid | asset | No | Yes | Razorpay/prepaid funds before settlement |
| 1200 | Seller Receivable - COD Dues | receivable | **Yes** | Yes | Commission + GST + TCS + fee owed by seller |
| 1210 | Seller Receivable - Other | receivable | **Yes** | Yes | Manual adjustments not tied to COD |
| 1300 | GST Input Credit | tax | No | Yes | Input GST on eligible expenses, if applicable |
| 1400 | TDS Receivable | asset | No | Yes | TDS deducted by buyers, if applicable |

### Liabilities

| Code | Account | Tryton type | Party | Reconcile | Purpose |
|---|---|---|---|---|---|
| 2100 | Seller Payable - Prepaid | payable | **Yes** | Yes | Net goods money owed to seller |
| 2110 | Refunds Payable | payable | No | Yes | Buyer refunds pending/processed |
| 2200 | GST Output - Commission | tax | No | Yes | 18% GST on platform commission |
| 2210 | TCS Payable - GST | tax | No | Yes | TCS collected under GST, remitted via GSTR-8 |
| 2220 | TDS Payable | tax | No | Yes | Only if BazarBee deducts TDS |
| 2300 | Accrued Expenses | liability | No | No | Month-end accruals |
| 2400 | Deferred Revenue | liability | No | No | Fees paid for future periods |

### Equity

| Code | Account | Tryton type | Purpose |
|---|---|---|---|
| 3000 | Share Capital | equity | Company capital |
| 3100 | Retained Earnings | equity | Prior-year retained earnings |
| 3200 | Current Year Earnings | equity | Current-year result |

### Income

| Code | Account | Tryton type | Purpose |
|---|---|---|---|
| 4000 | Commission Revenue - B2C | revenue | B2C platform commission, ex-GST |
| 4010 | Commission Revenue - B2B | revenue | B2B platform commission, ex-GST |
| 4020 | COD Fee Revenue | revenue | COD fee charged to seller, if enabled |
| 4030 | Advertising / Subscription Revenue | revenue | Future monetisation |
| 4100 | Commission Adjustments / Waivers | revenue (contra) | Approved waivers, negative adjustments |

### Expenses

| Code | Account | Tryton type | Purpose |
|---|---|---|---|
| 5000 | Payment Gateway Fees | expense | Razorpay/PSP charges |
| 5010 | Bank Charges | expense | Bank/UPI charges |
| 5020 | Bad Debt - Seller Dues | expense | Written-off COD dues |
| 5030 | Refund / Chargeback Loss | expense | Non-recoverable refunds/chargebacks |
| 5040 | Rounding Differences | expense | Paise rounding, both signs |
| 5100 | Seller Incentives | expense | Approved seller promotions |

---

## 3. Party and dimension mapping

| Entity | Tryton object | Mapping rule |
|---|---|---|
| Seller | `party.party` | One party per seller; code `SELLER-<seller_id>`; name from Mercur seller |
| Buyer | `party.party` | Optional for B2B credit; not required for COD seller dues |
| Seller receivable | account 1200 | Party required, reconcile enabled |
| Seller payable | account 2100 | Party required, reconcile enabled |
| Channel | analytic account | `CHANNEL-B2C`, `CHANNEL-B2B` |
| Category | analytic account | Existing catalogue category code |
| Period | `account.period` | Calendar month, e.g. `2026-12` |
| Currency | INR | Single currency at launch |

---

## 4. Journals and sequences

| Code | Journal | Type | Used for |
|---|---|---|---|
| COD-DUES | COD seller dues | General | Raise commission/GST/TCS/fee receivable |
| COD-RCPT | COD dues receipts | Bank/Cash | Record UPI/NEFT/cash received from seller |
| PREPAID | Prepaid marketplace sale | Bank | Buyer payment, seller payable, commission, tax |
| PAYOUT | Seller payout | Bank | Pay seller net payable |
| REFUND | Buyer refund | Bank | Refund and commission/tax reversal |
| ADJ | Finance adjustment | General | Waivers, write-offs, corrections |

Each journal needs its own sequence and a named responsible finance user.

---

## 5. Posting map

### A. COD cash collected - seller dues raised

The seller has collected goods cash. BazarBee raises only its receivable:

| Debit | Credit | Amount |
|---|---|---|
| 1200 Seller Receivable - COD Dues | | Total due |
| | 4000/4010 Commission Revenue | Commission ex-GST |
| | 2200 GST Output - Commission | 18% of commission |
| | 2210 TCS Payable - GST | TCS at approved rate |
| | 4020 COD Fee Revenue | Configured fee |
| | 4100 Commission Adjustments | Approved adjustment (or reverse if negative) |

No bank line: BazarBee did not receive goods cash.

### B. COD dues receipt

| Debit | Credit | Amount |
|---|---|---|
| 1120 Cash / UPI Clearing - COD | | Receipt amount |
| | 1200 Seller Receivable - COD Dues | Receipt amount |

When the clearing account is swept to the bank:

| Debit | Credit |
|---|---|
| 1100 Bank - Operating | 1120 Cash / UPI Clearing - COD |

### C. COD short collection

- The dues remain based on the goods value and approved commission policy.
- A shortfall is the seller's cash loss, not automatically a BazarBee revenue adjustment.
- If finance approves a waiver, debit **4100 Commission Adjustments** and credit **1200**.
- Refused delivery: no dues are raised; the seller issues a credit note for the goods.

### D. Prepaid order paid

| Debit | Credit | Amount |
|---|---|---|
| 1130 Payment Gateway Clearing | | Buyer paid amount |
| | 2100 Seller Payable - Prepaid | Seller's net goods value |
| | 4000/4010 Commission Revenue | Commission ex-GST |
| | 2200 GST Output - Commission | 18% of commission |
| | 2210 TCS Payable - GST | TCS at approved rate |
| | 4020 COD Fee Revenue | Fee, if configured |
| 5000 Payment Gateway Fees | | PSP fee (separate line) |

TCS on prepaid needs CA confirmation; if it is withheld from the seller payable rather
than added to the buyer amount, the debit/credit split changes accordingly.

### E. Seller payout

| Debit | Credit |
|---|---|
| 2100 Seller Payable - Prepaid | |
| | 1100 Bank - Operating |

### F. Refund / credit note

| Debit | Credit |
|---|---|
| 2110 Refunds Payable | |
| | 1130 Payment Gateway Clearing / 1100 Bank |
| 4000/4010 Commission Revenue (reversal) | |
| 2200 GST Output - Commission (reversal) | |
| 2210 TCS Payable - GST (reversal) | |
| | 2100 Seller Payable - Prepaid (net adjustment) |

The exact split needs CA review because commission, GST and TCS reverse proportionally.

### G. Bad debt / dues write-off

| Debit | Credit |
|---|---|
| 5020 Bad Debt - Seller Dues | |
| | 1200 Seller Receivable - COD Dues |

### H. Rounding

| Debit/Credit | Account |
|---|---|
| Debit or credit | 5040 Rounding Differences |

---

## 6. Adapter configuration template

The posting adapter should read a mapping like this and refuse to post if any required
code is missing, disabled, or not of the expected type:

```json
{
  "company": "BazarBee",
  "currency": "INR",
  "accounts": {
    "bank_operating": "1100",
    "cash_operating": "1110",
    "cod_receipt_clearing": "1120",
    "prepaid_gateway_clearing": "1130",
    "seller_receivable_cod": "1200",
    "seller_payable_prepaid": "2100",
    "refunds_payable": "2110",
    "gst_output_commission": "2200",
    "tcs_payable": "2210",
    "commission_revenue_b2c": "4000",
    "commission_revenue_b2b": "4010",
    "cod_fee_revenue": "4020",
    "commission_adjustments": "4100",
    "gateway_fees": "5000",
    "bank_charges": "5010",
    "bad_debt": "5020",
    "rounding": "5040"
  },
  "journals": {
    "cod_dues": "COD-DUES",
    "cod_receipts": "COD-RCPT",
    "prepaid": "PREPAID",
    "payout": "PAYOUT",
    "refund": "REFUND",
    "adjustment": "ADJ"
  },
  "dimensions": {
    "channel": ["CHANNEL-B2C", "CHANNEL-B2B"]
  }
}
```

---

## 7. What finance/CA must approve

1. Account names, codes and Tryton types in section 2.
2. Whether 1200/2100 use the same seller party as both debtor and creditor.
3. GST rate on commission (currently 18%) and the output-tax account.
4. TCS rate and base (currently 0.5% of net taxable value; 18% default GST rate until product rates exist).
5. Whether prepaid TCS is withheld from seller payable or charged separately.
6. Refund/credit-note reversal order for commission, GST and TCS.
7. Journal codes, sequences and fiscal periods.
8. Opening balances (expected zero for a new ledger).
9. Whether 4100 is contra-revenue or an expense for waivers.
10. Authority to create the accounts and enable posting.

---

## 8. Implementation sequence after approval

1. Create the approved accounts, journals and fiscal periods in Tryton.
2. Create seller parties and map `seller_id -> party_id`.
3. Implement the adapter with a **dry-run** mode that validates every mapping and prints the journal payload.
4. Post one controlled COD statement and one receipt; compare to the CSV totals and Tryton trial balance.
5. Post one prepaid order and one payout in a non-production company.
6. Enable production posting only after finance signs off the trial balance and reconciliation.
7. Keep the CSV export as the immutable audit companion.

---

## 9. Provisioned state (2026-12-01)

| Item | Result |
|---|---|
| Companies | `BazarBee India` (id 1), `BazarBee Trading` (id 2) |
| Platform chart | 31 accounts |
| Trading chart | 76 accounts |
| Fiscal years | FY 2026-2027, 12 open periods each |
| Journals | `COD-DUES`, `COD-RCPT`, `PREPAID`, `PAYOUT`, `REFUND`, `ADJ` |
| Taxes | 3 platform (GST 18% input/output, TCS 0.5%); 9 trading (CGST/SGST/IGST input/output, TCS receivable) |
| Seller parties | BuildMaster, PowerMax, AquaFlow, UrbanBuild; codes `SELLER-<seller_id>` |
| Moves | 0 |
| Backup | `/opt/buildkart-releases/tryton-backup-20261201-172017/buildkart_tryton.sql` |

The two companies remain separate legal books. `BazarBee Trading` received the
Indian trading chart unchanged; `BazarBee India` uses the marketplace/ECO chart.

## 10. Posting adapter

`services/backend/scripts/tryton/post-journal.py` is the controlled adapter:

- consumes the **Journal JSON** export from Settlements;
- resolves company, journal, open period, accounts and seller party;
- rejects unknown/closed accounts, missing parties and unbalanced entries;
- defaults to dry-run; `TRYTON_POST=1` creates and posts the move;
- prints every line and the posted move number.

Operation and lock-sequence instructions are in
`services/backend/scripts/tryton/README.md`.

Production dry-run against the live chart passes:

```
DRY_RUN
COMPANY BazarBee India
JOURNAL COD-DUES COD seller dues
TOTAL 158.16
LINE 1200 Seller Receivable - COD Dues party=SELLER-sel_... debit=158.16
LINE 4000 Commission Revenue - B2C credit=119.7
LINE 2200 GST Output - Commission credit=21.55
LINE 2210 TCS Payable - GST credit=16.91
No move created.
```

Staging posted the same shape as `BBI-000002`; production still has **0 moves**.
The first production posting must be a real collected COD statement, not a synthetic test.

## 11. Remaining blocker

- No production COD statement exists yet: all **14 collections are pending**, so there
  is no real dues journal to post.
- After the first real cash collection/receipt, run the adapter dry-run, compare to the
  journal CSV, then post with finance authorization.
