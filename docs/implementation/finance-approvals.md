# Finance approvals and tax decisions

This is a decision log, not tax advice. It records instructions from the business
owner and the corresponding system behavior.

| Date | Decision | Status | Effect in the system |
|---|---|---|---|
| 2026-12-09 | TCS at 0.5% of net taxable value | Approved | COD dues and prepaid postings credit `2210 TCS Payable - GST`; `COD_TCS_RATE_BPS = 50` |
| 2026-12-09 | Section 194-O / TDS withholding | Disabled | No posting to `2220`, `2080`, `1290` or `2260`; no TDS deduction in seller dues or payouts |

## Scope and assumptions

- TCS is calculated on the net taxable value (sale value excluding GST), using the
  product GST rate or the governed 18% fallback.
- 194-O remains disabled until a separate written approval. Enabling it requires new
  posting lines, a rate/threshold decision and a QC update.
- Chart, GST rates and journal configuration still need the broader finance/CA sign-off
  listed in the rollout checklist.
- The TCS rate is a code constant. Changing it requires a code change and a full
  recalculation/QC cycle, not a UI edit.

## Evidence

Prepaid QC move 69 (`BBI-000004`) contains:

```
2210 TCS Payable - GST        credit 0.50
2200 GST Output - Commission  credit 0.54
4000 Commission Revenue       credit 3.00
2100 Seller Payable - Prepaid credit 95.96
1120 Cash / UPI Clearing      debit 100.00
```

Posted lines on 194-O/TDS accounts `2080`, `2220`, `1290` and `2260`: **0**.
Unit tests assert that COD dues and prepaid postings never include account `2220`.
