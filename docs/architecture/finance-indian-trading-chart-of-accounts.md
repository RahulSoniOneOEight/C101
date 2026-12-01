# Indian trading business - chart of accounts and marketplace mapping (draft)

- **Status:** Approved and provisioned as a separate Tryton company, `BazarBee Trading` (Option A). No accounting move has been posted.
- **Date:** 2026-12-01
- **Scope:** Indian trading seller books, BazarBee marketplace-operator books, GST/TCS/TDS, COD and prepaid marketplace flows
- **Related:** `docs/architecture/finance-tryton-account-mapping.md`, `docs/architecture/payments-cod.md`

> This is an accounting design, not tax or legal advice. GST rates, TCS/TDS sections,
> ITC eligibility and e-invoice treatment require CA sign-off.

---

## 0. Approved structure

The owner selected **Option A**: direct trading is a separate Tryton company,
`BazarBee Trading`, with the trading chart below. `BazarBee India` remains the
marketplace/e-commerce operator. The two companies have separate fiscal years,
trial balances and financial statements; they share only the Tryton database and
finance journals.

## 1. Why two ledgers

BazarBee does not own the goods sold by marketplace sellers. The seller buys and sells
goods; BazarBee earns commission and may act as the e-commerce operator for GST TCS and
Income Tax TDS. The same transaction therefore appears differently in each set of books:

| Event | Seller books | BazarBee books |
|---|---|---|
| Buyer pays for goods | Sale + GST output; cash/bank/receivable | No goods sale |
| Marketplace commission | Commission expense / dues payable | Commission revenue + GST output |
| GST TCS on marketplace supply | TCS receivable (credit) / amount recovered by operator | TCS payable (liability) |
| Income Tax 194-O TDS | TDS receivable (credit) | TDS payable (liability) |
| COD cash | Seller collects cash; Dr cash | No goods cash; Dr seller receivable for fees/TCS |
| Prepaid payout | Dr bank / Cr receivable | Dr seller payable / Cr bank |

The chart below is therefore split into **A. trading seller** and **B. marketplace operator**.
If BazarBee also has its own trading arm, use ledger A for that arm and ledger B for the
platform; do not merge the two.

---

## 2. Trading seller - chart of accounts

Aligned to Schedule III presentation, with GST/TDS control accounts and inventory.

### 2.1 Assets

| Code | Account | Type | Party | Reconcile | Notes |
|---|---|---|---|---|---|
| 1000 | Property, Plant & Equipment | Asset | No | No | Gross block |
| 1010 | Accumulated Depreciation | Asset (contra) | No | No | Credit balance |
| 1020 | Intangible Assets | Asset | No | No | Software, licences |
| 1100 | Inventory - Finished Goods | Asset | No | No | Closing stock |
| 1110 | Inventory - Goods in Transit | Asset | No | No | Purchased, not received |
| 1120 | Inventory - Damaged / Expired | Asset | No | No | Before write-off |
| 1200 | Trade Receivables - B2C | Receivable | Yes | Yes | Customer/debtor |
| 1210 | Trade Receivables - B2B | Receivable | Yes | Yes | Business buyer |
| 1220 | Provision for Doubtful Debts | Asset (contra) | No | No | Credit balance |
| 1230 | Advances to Suppliers | Asset | Yes | Yes | Purchase advances |
| 1240 | GST Input - CGST | Tax | No | Yes | Input credit |
| 1250 | GST Input - SGST | Tax | No | Yes | Input credit |
| 1260 | GST Input - IGST | Tax | No | Yes | Input credit |
| 1270 | GST Input - RCM | Tax | No | Yes | Reverse-charge credit |
| 1280 | TCS Receivable - GST | Asset | No | Yes | TCS credit from marketplace |
| 1290 | TDS Receivable - 194-O | Asset | No | Yes | TDS credit from e-commerce operator |
| 1300 | TDS Receivable - Other Sections | Asset | No | Yes | 194C/194J/194I etc. |
| 1310 | Prepaid Expenses | Asset | No | No | Rent, insurance, subscriptions |
| 1320 | Bank - Current Account | Bank | No | Yes | Operating bank |
| 1330 | Bank - Collection Account | Bank | No | Yes | Gateway/COD collection |
| 1340 | Cash - Office / Petty | Cash | No | No | Cash on hand |
| 1350 | Payment Gateway Clearing | Asset | No | Yes | Razorpay/PSP in transit |
| 1360 | Security Deposits | Asset | No | No | Rent/electricity deposits |
| 1370 | Loans & Advances - Related Parties | Asset | Yes | Yes | If applicable |

### 2.2 Liabilities

| Code | Account | Type | Party | Reconcile | Notes |
|---|---|---|---|---|---|
| 2000 | Trade Payables - Goods | Payable | Yes | Yes | Supplier/creditor |
| 2010 | Trade Payables - Expenses | Payable | Yes | Yes | Service providers |
| 2020 | Advances from Customers | Payable | Yes | Yes | Customer advances |
| 2030 | GST Output - CGST | Tax | No | Yes | Local sales |
| 2040 | GST Output - SGST | Tax | No | Yes | Local sales |
| 2050 | GST Output - IGST | Tax | No | Yes | Interstate sales |
| 2060 | GST Output - RCM | Tax | No | Yes | Reverse charge |
| 2070 | TCS Payable - GST | Tax | No | Yes | If seller is an e-commerce operator |
| 2080 | TDS Payable - 194-O | Tax | No | Yes | If seller is an e-commerce operator |
| 2090 | TDS Payable - Other Sections | Tax | No | Yes | 194C/194J/194I/192 |
| 2100 | Marketplace Dues Payable | Payable | Yes | Yes | Commission/fee/TCS owed to BazarBee |
| 2110 | Accrued Expenses | Payable | No | No | Month-end accruals |
| 2120 | Bank Overdraft | Bank | No | Yes | Short-term facility |
| 2130 | Term Loans | Liability | Yes | Yes | Current + non-current split |
| 2140 | Statutory Dues | Payable | No | Yes | PF/ESI/professional tax |
| 2150 | Deferred Revenue | Liability | No | No | Advances for future supply |

### 2.3 Equity

| Code | Account | Type |
|---|---|---|
| 3000 | Owner's Capital / Share Capital | Equity |
| 3010 | Retained Earnings | Equity |
| 3020 | Current Year Profit / Loss | Equity |
| 3030 | Drawings / Dividends | Equity (contra) |

### 2.4 Income

| Code | Account | Type | Notes |
|---|---|---|---|
| 4000 | Sales - B2C Goods | Revenue | Taxable value, ex-GST |
| 4010 | Sales - B2B Goods | Revenue | Taxable value, ex-GST |
| 4020 | Sales Returns - B2C | Revenue (contra) | Credit notes |
| 4030 | Sales Returns - B2B | Revenue (contra) | Credit notes |
| 4040 | Other Operating Income | Revenue | Scrap, freight recovery |
| 4050 | Discount Received | Revenue / contra-purchase | Supplier discounts |
| 4060 | Interest Income | Revenue | Deposits |
| 4070 | Foreign Exchange Gain | Revenue | If applicable |

### 2.5 Expenses

> **Inventory method:** use either **periodic** (`5000 Purchases` + opening/closing stock
> adjustment) or **perpetual** (`5040 COGS` posted on each sale), never both for the same
> sale. Tryton stock valuation must follow the chosen method.

| Code | Account | Type | Notes |
|---|---|---|---|
| 5000 | Purchases - Goods | Expense | Taxable value, ex-GST |
| 5010 | Purchase Returns | Expense (contra) | Debit notes |
| 5020 | Freight Inward | Expense | Direct purchase cost |
| 5030 | Customs Duty / Non-creditable Taxes | Expense | Include in cost |
| 5040 | Cost of Goods Sold | Expense | Opening stock + purchases + direct costs - closing stock |
| 5050 | Inventory Shrinkage / Damage | Expense | Write-downs |
| 5060 | Marketplace Commission | Expense | BazarBee commission, ex-GST |
| 5070 | Payment Gateway Fees | Expense | PSP/MDR |
| 5080 | Freight Outward | Expense | Selling cost |
| 5090 | Marketing & Advertising | Expense | |
| 5100 | Salaries & Wages | Expense | |
| 5110 | Rent | Expense | |
| 5120 | Electricity & Utilities | Expense | |
| 5130 | Professional Fees | Expense | |
| 5140 | Audit Fees | Expense | |
| 5150 | Insurance | Expense | |
| 5160 | Office & Administrative Expenses | Expense | |
| 5170 | Travel & Conveyance | Expense | |
| 5180 | Bad Debts Written Off | Expense | |
| 5190 | Depreciation | Expense | |
| 5200 | Bank Charges | Expense | |
| 5210 | Interest Expense | Expense | |
| 5220 | Rounding Differences | Expense | Both signs |
| 5230 | TDS/TCS Expense | Expense | Only if not recoverable |

### 2.6 GST/TDS subledger rules

- Keep CGST, SGST and IGST separate; do not merge into one "GST" account if the
  company files state-wise returns.
- Input credit is recognised only when the supplier invoice is booked and the
  credit is eligible. Ineligible credit goes to the related expense/cost.
- TCS under GST is a credit receivable for the seller; it is not sales revenue.
- TDS under Section 194-O is a credit receivable for the seller; it is not an expense.
- Marketplace commission is an expense in the seller's books and revenue in
  BazarBee's books; the same invoice cannot be both.

---

## 3. Marketplace operator (BazarBee) - chart of accounts

Use the existing draft in `docs/architecture/finance-tryton-account-mapping.md` for the
detailed platform posting map. The Indian trading additions are:

| Code | Account | Type | Purpose |
|---|---|---|---|
| 1200 | Seller Receivable - COD Dues | Receivable | Commission + GST + TCS + fee from seller |
| 2100 | Seller Payable - Prepaid | Payable | Net goods money to seller |
| 2200 | GST Output - Commission | Tax | 18% on platform commission |
| 2210 | TCS Payable - GST | Tax | GST TCS collected from sellers |
| 2220 | TDS Payable - 194-O | Tax | Income Tax TDS deducted from seller payouts |
| 2230 | TDS Payable - Other Sections | Tax | Contractor/professional/rent |
| 2240 | GST Input - Expenses | Tax | Input credit on platform expenses |
| 2250 | TCS Receivable - GST | Asset | If BazarBee is also a seller |
| 2260 | TDS Receivable - 194-O | Asset | If BazarBee is also a marketplace seller |

Platform control rules:

- `1200` and `2100` require a seller party and reconciliation.
- `2200`/`2210`/`2220` are statutory liabilities, not revenue.
- COD dues are a receivable from the seller; COD goods cash never enters BazarBee's bank.
- Prepaid seller payable is a liability until payout.
- TDS 194-O applies only if BazarBee meets the e-commerce operator conditions; obtain
  CA confirmation before enabling the account/posting.

---

## 4. Cross-ledger mapping

| Marketplace event | Seller ledger | BazarBee ledger |
|---|---|---|
| Buyer places prepaid order | Dr Trade Receivable / Gateway clearing; Cr Sales; Cr GST Output | Dr Gateway clearing; Cr Seller Payable; Cr Commission Revenue; Cr GST Output; Cr TCS Payable |
| Buyer places COD order | No BazarBee goods entry | Dr Seller Receivable (fees/TCS dues only) |
| Seller delivers COD and collects cash | Dr Cash; Cr Trade Receivable | No goods cash; dues already raised |
| Seller records sale invoice | Cr Sales; Cr GST Output; Dr Receivable/Cash | No goods sale |
| BazarBee charges commission | Dr Marketplace Commission; Cr Marketplace Dues Payable | Dr Seller Receivable; Cr Commission Revenue; Cr GST Output |
| GST TCS on seller's supply | Dr TCS Receivable - GST; Cr Marketplace Dues Payable / Cash | Dr Seller Receivable; Cr TCS Payable - GST |
| Income Tax 194-O TDS | Dr TDS Receivable - 194-O; Cr Receivable/Bank | Dr Seller Payable; Cr TDS Payable - 194-O |
| Seller pays marketplace dues | Dr Marketplace Dues Payable; Cr Bank | Dr Bank/Clearing; Cr Seller Receivable |
| BazarBee pays prepaid seller | Dr Bank; Cr Trade Receivable | Dr Seller Payable; Cr Bank |
| Refund / credit note | Dr Sales Returns; Dr GST Output reversal; Cr Receivable/Bank | Reverse commission/GST/TCS; adjust Seller Payable/Receivable |
| Bad debt on seller dues | No seller entry | Dr Bad Debt; Cr Seller Receivable |

---

## 5. Indian statutory notes

### GST

- Platform commission is a taxable service; current working rate is **18%**.
- GST TCS on e-commerce supplies is **0.5% of net taxable supplies**
  (CGST 0.25% + SGST 0.25%, or IGST 0.5%).
- TCS is reported in **GSTR-8** by the e-commerce operator and is a credit for the seller.
- The seller's GST output and input accounts must be filed state-wise (CGST/SGST/IGST).
- E-invoice/e-way bill references belong on the source invoice; they do not change the
  ledger mapping.
- Composition dealers cannot collect GST or claim input credit; use a separate chart
  variant if any seller is composition-registered.

### Income Tax TDS

- Section **194-O** applies to e-commerce operator payments to e-commerce participants
  when the statutory conditions are met. The current rate and threshold must be
  confirmed with the CA for the relevant financial year.
- TDS is a receivable for the seller, not an expense.
- Other TDS sections (194C, 194J, 194I, 192) use separate payable accounts.

### Inventory and revenue

- Trading revenue is recognised on transfer of control, net of GST and returns.
- Inventory cost includes purchase price, freight inward, customs duty and
  non-creditable taxes; recoverable GST is excluded.
- Choose FIFO or weighted average and apply it consistently; Tryton stock valuation
  must match the accounting policy.
- COD cash collection is not revenue; revenue is recognised on the sale, independent
  of when the seller collects cash.

---

## 6. What must be approved before implementation

1. Whether BazarBee is the e-commerce operator for GST TCS and Income Tax 194-O.
2. GST registration type of each seller (regular/composition), and state-wise GST codes.
3. GST rate on commission (18% working assumption) and SAC code.
4. TCS rate and base for the financial year.
5. 194-O applicability, rate and threshold.
6. Inventory valuation method (FIFO/weighted average) and stock account mapping.
7. Whether BazarBee also trades goods directly; if yes, separate the trading arm's books.
8. Whether TCS/TDS are separate control accounts or tax codes inside one account.
9. Refund/credit-note reversal order for commission, GST and TCS.
10. Opening balances, fiscal year and journal sequences.

---

## 7. Implementation sequence

1. Approve the two ledgers and the account codes.
2. Create the trading seller chart and BazarBee operator chart in Tryton.
3. Create seller/customer/supplier parties and map IDs.
4. Configure GST/TDS/TCS tax codes and journals.
5. Implement the journal adapter with dry-run and mapping validation.
6. Post one controlled B2C sale, one B2B sale, one COD dues receipt and one payout.
7. Reconcile the Tryton trial balance to the BazarBee journal CSV.
8. Enable production posting only after finance/CA sign-off.
