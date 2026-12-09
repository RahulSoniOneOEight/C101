# Tryton staging rollout checklist

Scope: promote the verified Tryton accounting/inventory slice to staging, run the
agreed QC gates, then hand over to finance for shadow operation. Production remains
frozen until a separate written authorization.

Release candidate: commit `4de8d378`; Tryton image `bazarbee-tryton:release-4de8d378`
(image ID `sha256:1d200a25352eb388e14c30cd735a4b47bf112fac00de832002605f4ebc5a6da2`).
The image is tagged locally; it is not pushed or deployed.

## 0. Preconditions

- [ ] Finance/CA approve the chart, commission/GST treatment, and the `1120`
      clearing-account assumption (India platform ledger has no `1320/1350`; prepaid,
      payouts and refunds clear through `1120`). TCS/194-O are already decided; the
      remaining chart/GST sign-off is still required.
- [x] TCS 0.5% approved and 194-O explicitly disabled (2026-12-09; see
      `docs/implementation/finance-approvals.md`).
- [ ] Staging database backup taken and restore tested.
- [x] Release commit and image digest recorded (`4de8d378`,
      `bazarbee-tryton:release-4de8d378`, `sha256:1d200a…`).
- [ ] Product owner confirms payout execution stays disabled; only accounting
      recording is enabled.

## 1. Build and release artifact

- [x] Build/tag the Tryton image from `services/tryton`:
      `bazarbee-tryton:release-4de8d378`
      (`sha256:1d200a25352eb388e14c30cd735a4b47bf112fac00de832002605f4ebc5a6da2`).
- [x] Confirm `bazarbee/cache.py` SHA-256 matches the release commit
      (`31410cf3…`).
- [ ] Confirm modules: account, account_invoice, account_payment, account_statement,
      account_stock_continental, purchase, stock, sale, product_cost_fifo, bazarbee.
- [ ] Push the image and record the digest.
- [ ] Build and deploy the experience API, backend API proxies and admin console from
      the same commit.

## 2. Tryton database and configuration

- [ ] Restore/verify the staging database; keep the existing production ledger untouched.
- [ ] Run module activation/upgrade; confirm `TRYTOND_MODULES` includes the modules above.
- [ ] Apply `services/tryton/scripts/idempotency.sql`.
- [ ] Run `configure-costing.py` for BazaarBee Trading (weighted average).
- [ ] Provision chart, taxes, parties, seller locations and bank statement journals.
- [ ] Provision groups/access (`provision-roles.py`) and service users
      (`provision-service-users.py`).
- [ ] Store `bazarbee.india` / `bazarbee.trading` passwords in the secret manager;
      never in git or chat.
- [ ] Restart Tryton after group changes.
- [ ] Verify service users: one company each, distinct groups, no admin login in the
      API environment.

## 3. Experience API environment

- [ ] `TRYTON_BASE_URL`, `TRYTON_DATABASE`.
- [ ] `TRYTON_INDIA_USERNAME` / `TRYTON_INDIA_PASSWORD`.
- [ ] `TRYTON_TRADING_USERNAME` / `TRYTON_TRADING_PASSWORD`.
- [ ] `TRYTON_INDIA_COMPANY_ID` / `TRYTON_TRADING_COMPANY_ID`.
- [ ] `TRYTON_POSTING_ENABLED=1`.
- [ ] `TRYTON_COMPANY=BazarBee India`.
- [ ] `BUILDKART_ADMIN_SERVICE_SECRET` (unique, >= 24 chars).
- [ ] `EXPERIENCE_DATABASE_URL` points at the staging experience database.
- [ ] Deploy; confirm `/health` returns `status: ok`.
- [ ] Confirm the outbox schema exists and the worker drains pending entries.

## 4. Data and policy checks

- [ ] Seller policies have the approved commission bps and fees.
- [ ] Opening balances are zero or approved.
- [ ] Seller parties use stable `SELLER-<id>` codes.
- [ ] Bank statement journals map to the correct bank accounts.
- [ ] No seller-owned stock carries valuation postings.
- [ ] Trading products carry cost and weighted-average configuration.

## 5. QC gates

Run each with staging credentials; record the output in the QC log.

- [ ] Company isolation:
      `services/experience-api/src/scripts/tryton-company-isolation-qc.ts`
      Interleaved reads must stay single-company with zero context leaks.
- [ ] Stock flows and supplier return:
      `tryton-stock-flows-qc.ts`, `tryton-supplier-return-qc.ts`
      Idempotent retries must reuse the same moves.
- [ ] Trading COGS:
      `tryton-trading-cogs-qc.ts`
      Inventory credit equals COGS debit; retry creates no second GL entry.
- [ ] Stock valuation:
      `tryton-stock-valuation-qc.ts`
      Total equals GL 1100 and the Balance Sheet 1100.
- [ ] Financial reports:
      `tryton-financial-reports-qc.ts`
      TB balanced; BS balanced; cash flow reconciled.
- [ ] Bank vs GL:
      `tryton-bank-reconciliation-qc.ts`
      Difference is either zero or fully explained by direct GL/draft statements.
- [ ] Report exports:
      `report-exports-qc.ts`
      XLSX/PDF signatures, sheet names and row counts are correct.
- [ ] Stock count approval:
      `stock-count-workflow-qc.ts`
      Self-approval returns 409; a different approver posts; retry is idempotent;
      requested/approved/posted/reconciled events are present.
- [ ] Finance events:
      `finance-events-qc.ts`
      Prepaid/payout/refund/adjustment post exactly once with stable references and
      one audit event each.
- [ ] Procurement payment:
      `tryton-procurement-payment-qc.ts`
      Invoice paid, one payment move, payable line reconciled, retry returns the same move.
- [ ] Procurement and bank matching smoke tests.

## 6. Shadow operation

- [ ] Enable posting in shadow mode for one full COD cycle and one prepaid cycle.
- [ ] Compare Tryton TB to the admin journal export; investigate every difference.
- [ ] Confirm outbox failures are zero or owned; no silent drops.
- [ ] Freeze legacy CSV posting after finance sign-off.
- [ ] Run the first staging payout/refund/adjustment records; verify bank/clearing
      accounts and seller balances.
- [ ] Review the stock valuation against the Trading GL at month end.

## 7. Rollback

- [ ] Disable `TRYTON_POSTING_ENABLED` and stop the worker.
- [ ] Redeploy the previous image/API digest.
- [ ] Keep the outbox and Tryton moves for audit; do not delete posted documents.
- [ ] Reconcile any in-flight entries before retrying.
- [ ] Record the incident, affected references and remediation.

## 8. Sign-off

- [ ] Engineering: image digest, env, outbox and QC evidence.
- [ ] Finance: chart/tax/TCS treatment, opening balances, shadow reconciliation.
- [ ] Operations: seller locations, bank mappings, payout/refund procedures.
- [ ] Security: service users, secrets and least privilege.
- [ ] Business owner: written production authorization (separate change).

## 9. Access and authorization request

Needed from the business owner before the remaining gates can run:

- [ ] Staging admin console URL and disposable test accounts for:
      `super_admin`, `finance_operator`, `erp_operator`, and a seller admin.
- [ ] Staging API/console credentials delivered through the secret manager or a
      time-bound vault link — never pasted into chat or committed.
- [ ] Written confirmation that staging data is disposable and may be mutated by QC.
- [ ] Written production authorization naming the release commit/image digest, the
      target window and the accountable business owner.
- [x] Finance/CA note: TCS 0.5% approved; 194-O stays disabled (2026-12-09;
      `docs/implementation/finance-approvals.md`).
- [ ] Secret-manager access to set `TRYTON_INDIA_*` / `TRYTON_TRADING_*`,
      `BUILDKART_ADMIN_SERVICE_SECRET` and the staging database URLs.
- [ ] Named approver for the shadow-mode cutover and rollback decision.

Do not send production passwords in chat. The staging checklist can be run by
engineering once these items are supplied.

## Known assumptions and limits

- India uses `1120` as the COD/UPI clearing account; `1320/1350` exist only in the
  Trading chart.
- Refund **simulations** remain non-posting; the real refund/credit-note endpoint is
  `/v1/admin/finance/refunds`.
- Payout posting records an already-executed payout; it does not move money.
- 194-O/TDS is disabled by finance decision (2026-12-09); enabling it needs a separate
  approval and posting/QC change.
- Multi-company isolation depends on the two dedicated service users; do not collapse
  them back to the admin login.
