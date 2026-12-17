# ERP plan — party statement + credit/debit notes live (Phase 1.3, 1.4) — 18 Dec 2026

Status: **party statement** and **credit/debit notes** APIs are implemented, unit-tested and verified
in production. Credit/debit notes post balanced double-entries through the idempotent Tryton outbox;
the outbox now routes each posting to the company-scoped Tryton client (India vs Trading).

## Production pins after this slice

| Surface | Image | Notes |
|---|---|---|
| Experience API + workers | `bazarbee-prod-experience-api:151386a2-notes2` | healthy |
| Medusa API + worker | `bazarbee-prod-medusa:70bdcb95-notes` | healthy; party-statement + credit-debit-notes proxies registered (`401`, not 404) |
| Env backups | `.env.bak-notes-*`, `.env.bak-notes2-*`, `.env.bak-medusa11-*`, `.env.bak-medusa12-*` | |

## Phase 1.3 — party statement

- `src/finance/party-statement.ts` — pure builder: filters posted lines to `[from, to]`, sorts by
  date/move/line, debit-positive running balance, opening/closing totals, document classification
  (`credit_note`, `debit_note`, `payment`, `sale`, `journal`, `other` from reference prefixes).
- `GET /v1/admin/finance/reports/party-statement?party=<code>&company=&period=|from=&to=`
  (defaults company `BazarBee Trading`, current period): resolves the Tryton company and party code,
  reads posted receivable/payable control-account lines for the party (Tryton 8
  `account.account.type` flags), computes opening from lines before `from`, returns lines with
  `moveId` for voucher drill-down. Admin proxy `api/admin/buildkart/finance/reports/party-statement`
  (`reconciliation.read`).

## Phase 1.4 — credit / debit notes

- `src/finance/credit-debit-note.ts` — `buildCreditDebitNotePosting`:
  - `note_type` credit|debit, `party` code, `party_role` supplier|customer, customer `segment`
    b2c|b2b, company (default BazarBee Trading), journal (default `ADJ`), date, reason (required),
    `taxable_minor` + `gst_minor` (or `gst_rate_percent`), optional `amount_minor` check.
  - GST split: intra CGST (floor) + SGST (remainder) or inter-state IGST via
    `place_of_supply` / `inter_state`; optional `tax_accounts`, `control_account`,
    `contra_account` overrides.
  - Default Trading chart accounts: supplier control 2000, purchase returns 5010 / purchases 5000,
    input GST 1240/1250/1260; customer control 1200 (b2c) / 1210 (b2b), sales returns 4020/4030 /
    sales 4000/4010, output GST 2030/2040/2050.
  - Balanced entries:
    - supplier credit: Dr Payables (party) / Cr Purchase Returns + input GST
    - supplier debit: Dr Purchases + input GST / Cr Payables (party)
    - customer credit: Dr Sales Returns + output GST / Cr Receivables (party)
    - customer debit: Dr Receivables (party) / Cr Sales + output GST
  - Stable auto reference `CN:<date>:<party>:<hash16>` / `DN:…` or explicit reference.
- `POST /v1/admin/finance/credit-debit-notes` — validates (422), enqueues into
  `tryton_posting_outbox`, drains, returns `201 {note, entry, posted:true}`; duplicates return
  `200 duplicate:true posted:true`; failures stay retryable (`502` with entry + error).
- `GET /v1/admin/finance/credit-debit-notes?type=credit|debit|all&limit=` — lists CN:/DN: outbox
  entries with `note_type`. Admin proxy `api/admin/buildkart/finance/credit-debit-notes`
  (`finance.configure`).
- Outbox helper `listByReferencePrefix(prefix, limit)` added.

### Fix found by live QC (`151386a2`)

First posting attempt for BazarBee Trading failed with `No open accounting period for 2026-12-18`:
the outbox always used the India-scoped Tryton service user. `TrytonPostingOutbox` now accepts a
service implementing `postJournal` and the API routes each posting by `payload.company` to the
India or Trading Tryton client (`tradingPostingService` / `indiaPostingService`).

## Live QC (in-container, API `151386a2-notes2`)

```
1. outbox retry CN:2026-12-18:qc-note-1 / DN:2026-12-18:qc-note-1 -> 200 pending
   outbox drain -> 200 processed 2 posted 2 failed []
2. list notes -> 200 count 2
   DN:2026-12-18:qc-note-1 debit  posted moveId 3 BBT-000002
   CN:2026-12-18:qc-note-1 credit posted moveId 2 BBT-000001
3. repost credit note -> 200 duplicate true posted true moveNumber BBT-000001
4. party statement SUP-001, BazarBee Trading, 2026-12 -> 200
   party {code SUP-001, name Default Supplier}; opening 0; totals
   {debitMinor 11800, creditMinor 5900, closingMinor 5900, count 2}
   - 2026-12-18 BBT-000001 credit_note CN:2026-12-18:qc-note-1 2000 dr 11800 running 11800 moveId 2
   - 2026-12-18 BBT-000002 debit_note  DN:2026-12-18:qc-note-1 2000 cr  5900 running  5900 moveId 3
5. party statement 2027-01 -> 200 opening 5900, 0 lines, closing 5900
6. party statement 2026-11 -> 200 opening 0, 0 lines
7. ageing Trading payable @2026-12-18 -> 200 total 5900, buckets {current:5900},
   parties [SUP-001 Default Supplier current 5900], scanned 2, control accounts receivable 2 / payable 5
8. ledger account 2000 Trading @2026-12 -> 200 opening 0, 2 lines, totals
   {debitMinor 11800, creditMinor 5900, closingMinor 5900}
9. voucher drill move 2 -> 200 BBT-000001 ADJ 2026-12-18 balanced true:
   2000 Trade Payables - Goods party SUP-001 dr 11800
   5010 Purchase Returns cr 10000
   1240 GST Input - CGST cr 900
   1250 GST Input - SGST cr 900
10. duplicate POST did not create extra lines (statement still 2 lines, closing 5900)
plus: invalid note -> 422; unknown party -> 404; invalid party code -> 400;
unknown company -> 404; reversed range -> 400
```

The two QC notes (₹118 supplier credit note, ₹59 supplier debit note, move numbers BBT-000001 /
BBT-000002) are small balanced entries in BazarBee Trading left in production for audit/demo; they
can be reversed with mirror entries if the accountant wants a clean opening.

## Other fixes in this slice

- `70bdcb95`: corrected relative import depth in the credit-debit-notes admin proxy route (Medusa
  image build had failed on TS2307).
- Tests: **146 pass / 0 fail** across 25 files; `bunx tsc --noEmit` clean.

## Still open (plan)

- 0.2 opening stock / 0.5 opening balances (business inputs), journal voucher attachments +
  maker-checker approval workflow, admin UI screens + screen-QC refactors (including party
  statement, credit/debit note forms, GST returns, ledger, ageing, outbox, tax config, e-invoice
  queue), Phase 2 inventory depth, Phase 3.2–3.6 purchase depth.
