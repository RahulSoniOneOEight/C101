# ERP plan — GRN with QC and 3-way match bill gate (Phase 3.2, 3.3) — 18 Dec 2026

Status: **partial GRN receipts with QC accept/reject** and **PO ↔ GRN ↔ vendor bill 3-way match**
are implemented, unit-tested and verified in production. Vendor bill posting is now blocked with
`409 three-way-match-failed` until the draft bill matches received quantities and PO prices.
A missing Tryton invoice-sequence configuration was found by live QC and provisioned.

## Production pins after this slice

| Surface | Image | Notes |
|---|---|---|
| Experience API + workers | `bazarbee-prod-experience-api:dea0c947-grn2` | healthy |
| Medusa API + worker | `bazarbee-prod-medusa:d8050593-grn` | healthy; GRN + three-way-match proxies registered (`401`, not 404); bill proxy forwards body |
| Env backups | `.env.bak-grn-*`, `.env.bak-grn2-*`, `.env.bak-medusa14-*` | |

## Phase 3.2 — GRN partial receipt + QC accept/reject

- `src/finance/grn.ts` — pure `buildGrnPlan`:
  - lines by `purchase_line_id` or `sku`; quantities up to 3 decimals;
  - `received_qty` (positive), `rejected_qty` (0..received; `rejection_reason` required when > 0),
    `accepted_qty = received − rejected`;
  - cumulative over-receipt check against `ordered_qty × (1 + tolerance_percent/100)` using
    previously accepted quantity; under-receipt is allowed (partial); rejected qty leaves the PO
    open as `replacement_due`;
  - returns per-line plan (ordered, previously accepted, received, accepted, rejected, reason,
    cumulative accepted, remaining, accepted/rejected values, replacement due), totals and
    `fullyReceived/partial/overReceipt` flags; `dry_run: true` returns the preview without side effects.
- `src/store/grn-store.ts` — `purchase_grn` table + sequence (`GRN-000001`, …), JSON lines/totals,
  Tryton move ids, creator.
- `TrytonErp`:
  - `getPurchaseForGrn` — purchase lines with Tryton moves; done moves = accepted qty, draft/assigned
    moves = pending qty;
  - `postGrnReceipt` — splits the pending purchase move: writes accepted qty on the original move,
    creates a draft remainder move for the rest, then completes (`stock.move.do`) the accepted move
    so stock increases by accepted quantity only; rejected qty never enters stock; over-receipt
    (within tolerance) creates an extra incoming move linked to the purchase line.
  - Fix `dea0c947`: removed the computed `purchase` field from split-move create values (Tryton
    rejects writes to computed `stock.move.purchase`; `origin: purchase.line,<id>` links it).
- API:
  - `GET /v1/admin/procurement/purchases/{id}/grn` — context lines + GRN list + accepted_by_line;
  - `POST /v1/admin/procurement/purchases/{id}/grn` — `{date?, notes?, tolerance_percent?, dry_run?,
    lines:[{purchase_line_id|sku, received_qty, rejected_qty?, rejection_reason?}]}` → 201 `{grn, purchase}`;
    422 validation; 404 unknown PO.
  - `GET /v1/admin/procurement/purchases/{id}` now also returns `grns`.
  - Proxies: `.../purchases/[id]/grn` (GET/POST).

## Phase 3.3 — 3-way match bill gate

- `src/finance/grn.ts` — pure `buildThreeWayMatch`: maps bill lines by `origin` purchase line (or
  product/SKU fallback), aggregates split bill lines, compares PO ordered qty, GRN accepted qty
  (Tryton done moves) and billed qty/price. Blocking mismatches: `over_billed` (billed > accepted +
  qty tolerance), `missing_grn` (billed with no accepted qty), `exceeds_ordered` (billed > ordered +
  qty tolerance), `price_mismatch` (unit price beyond price tolerance), `unmatched_bill_line`,
  `pending_bill` (no bill lines). Informational flags: `partial_receipt`, `pending_bill` on lines,
  `over_received`.
- `TrytonErp.getThreeWayMatchInput` reads the draft vendor bill lines (`account.invoice.line.origin`
  = `purchase.line,<id>`, qty, unit price, amount) and PO line prices.
- API:
  - `GET /v1/admin/procurement/purchases/{id}/three-way-match?qty_tolerance_percent=&price_tolerance_percent=`
    (roles marketplace_operator / erp_operator / finance_operator / super_admin) → `{match, grns}`.
  - `POST /v1/admin/procurement/purchases/{id}/bill` — computes the match first; any mismatch returns
    `409 {error:"three-way-match-failed", message, detail, match}` and leaves the bill draft. Only a
    price-only mismatch can be overridden with `override_reason` (4+ chars, audit-logged; response
    includes `override`). On match: posts the draft bill and returns `{purchase, match}`.
  - Proxy `.../purchases/[id]/three-way-match` (GET) + bill proxy forwards request body.

### Tryton invoice sequence provisioning (`dea0c947` / `567aad31`)

Live QC surfaced `account.invoice.post: To post invoice "(1)", you must define a sequence on fiscal
year "FY 2026-2027"` — the database had fiscal years/periods but zero
`account_fiscalyear_invoice_sequence` rows. `services/backend/scripts/tryton/provision-invoice-sequences.py`
run through `trytond-console … -f` (with `transaction.commit()`) created strict sequences
(`BILL-IN-`, `CN-IN-`, `INV-`, `CN-OUT-`, padding 4) and fiscal-year invoice sequence rows for both
companies (rows 3/4, sequences 11–18).

## Live QC (in-container, API `dea0c947-grn2`; Tryton state verified by SQL)

QC purchase `QC-GRN-2026-12-18` (PO #2, qty 5 × ₹100.00 EPCOS-2-5-MFD):

```
1  QC PO #2 line quantity 5, unitPrice 100.00, move 20 draft qty 5
2  GET grn context -> ordered 5, accepted 0, pending move qty 5, accepted_by_line {"2":0}
3  GET three-way-match before GRN -> mismatch blocking true
   mismatches over_billed + missing_grn; line billed 5 accepted 0
4  POST bill -> 409 three-way-match-failed "billed quantity 5 exceeds GRN accepted quantity 0…"
5  POST grn dry_run (received 3, rejected 1 "QC: dented") -> 200 preview:
   received 3 accepted 2 rejected 1 remaining 3 replacementDue 1;
   totals {acceptedQty 2, receivedQty 3, rejectedQty 1, acceptedValueMinor 20000, rejectedValueMinor 10000};
   no GRN persisted, accepted still 0
6  over-receipt received 6 -> 422 "accepted cumulative 6 exceeds ordered 5 + 0% tolerance"
   rejection without reason -> 422 "rejection_reason is required…"
   unknown SKU -> 422 "unknown SKU NOPE-SKU"
7  POST grn -> 201 GRN-000005: accepted 2, rejected 1, remaining 3, replacementDue 1,
   moveIds [20]; purchase moves: 20 done qty 2 + new 24 draft qty 3; shipment_state partially shipped
8  GET grn -> 1 GRN, accepted_by_line {"2":2}
9  GET three-way-match -> mismatch blocking true (over_billed, billed 5 > accepted 2)
10 POST bill -> 409 still blocked
11 POST grn received 3 -> 201 GRN-000006: cumulative 5, remaining 0;
   moves 20 done 2 + 24 done 3; shipment_state received
12 GET three-way-match -> matched blocking false, mismatches [],
   totals {ordered 5, accepted 5, billed 5, acceptedValue 50000, billedValue 50000}
13 POST grn after fully received -> 422 exceeds ordered 5
14-16 PO #1 (qty 1) accepted 1 via GRN-000004 -> three-way match matched ->
   POST bill -> 200, invoiceState awaiting payment, invoice #BILL-IN-0001 posted (₹100),
   match matched
17 unknown purchase -> 404 "Purchase order 99999 not found"
SQL: PO 1 & 2 shipment_state received; stock moves 19 done qty1 (GRN-000004),
20 done qty2 (GRN-000005), 24 done qty3 (GRN-000006); invoices 1 posted BILL-IN-0001,
2 draft; account_move BBT-000003 posted (purchase bill)
```

Production records created by this QC (small, balanced, reversible):
- PO #1: GRN-000004 (qty 1 accepted), vendor bill `BILL-IN-0001` posted ₹100 → GL move `BBT-000003`.
- PO #2 `QC-GRN-2026-12-18`: GRN-000005 (received 3, accepted 2, rejected 1), GRN-000006
  (accepted 3); draft vendor bill #2 left unposted (matched, ready for finance to post).
- `purchase_grn` rows: GRN-000004 (PO 1), GRN-000005/6 (PO 2). Sequence started at 4 because
  numbers 1–3 were reserved by the failed first QC attempts.

## Tests / commits

- Tests: **159 pass / 0 fail** across 26 files (`src/finance/grn.test.ts`: 13 tests for planner,
  tolerance, QC rejects, 3-way match over-bill/missing GRN/price tolerance/unmatched/split lines);
  `bunx tsc --noEmit` clean.
- Commits pushed: `d8050593` (GRN + 3-way match + proxies), `dea0c947` (split-move fix + invoice
  sequence script), `567aad31` (script commit).

## Still open

- **Phase 3.4–3.6**: RFQ → quotation comparison → award to PO, vendor payment scheduling (due dates,
  advances, partial payments, payment run), purchase register & vendor scorecard.
- **Phase 2** (transfers, batch/expiry, landed cost, reorder levels, cycle counts, barcode),
  journal voucher attachments/approval, admin UI screens for GRN/3-way match and screen-QC
  refactors of existing screens.
- **Business inputs**: 0.2 opening stock quantities, 0.5 opening balances, real seller GSTIN
  profile, product `gst_rate` metadata + missing HSN.
