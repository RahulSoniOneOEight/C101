# CHG-020 preflight inventory — not accepted gate evidence

**Checked:** 2026-11-21 19:44 UTC (2026-11-22 local).
**Lane:** E, production-bound. **Environment:** local working tree only.
**Release candidate:** NONE. **Gate passes:** NONE. **Production authorization:** NO.
No production system, provider, DNS, registry image, staging database or VPS
setting was changed to produce this inventory.

## 1. Governance baseline (revision 3, disclosed single owner)

- `CHG-020.yaml`, the transition decision pack and approval ledger are rebased
  to revision 3; revisions 1–2 are retained as superseded history.
- Rahul Soni confirmed every functional team reports to him. His approval is
  recorded as `accountable-owner-consolidated` with `independent: false` for
  D-020-01..11 **implementation scope only**. It is not an attestation from
  separate specialist teams and creates no test result.
- `python tooling/validate_chg020_approvals.py` passes: **34 role outcomes
  (11 consolidated decisions), 3 outstanding for D-020-12, 0/15
  candidate-bound gate acceptances, implementation scope YES, release NO**.
- `python tooling/test_chg020_validator.py` passes seven guard checks, including
  rejecting claimed approvals from every role without accepted gate evidence
  and rejecting a consolidated record that tries to cover `D-020-12`.
- Consolidation authorises bounded staging/pre-production work only. It is not
  independent assurance, gate evidence or a production release.

## 2. Candidate-freeze feasibility: blocked

`git rev-parse HEAD` returned
`a141a5717bbb0583195a94e9fd89bf67d830962f`, but `git tag --points-at HEAD`
returned no tag and the tree has multiple modified/untracked files. Neither
HEAD nor a local image ID is an immutable, reviewed release candidate.

`services/backend/Dockerfile` explicitly builds a staging-only image and
sets `BUILDKART_ENVIRONMENT=staging` at build time. Flutter
`apps/prototype_app/lib/core/app_config.dart` rejects any release environment
other than staging; `apps/prototype_app/lib/screens/checkout_screen.dart`
labels prepaid checkout as staging-simulated. Production-safe registry
`@sha256:` images, a migrated preview runtime, an ordered approved migration
manifest and a production Flutter artifact/hash do **not** exist in this
evidence. No tag, registry digest or Flutter hash was invented.

## 3. Offline checks on the unfrozen working tree

| Area / command | Result | What it does **not** establish |
|---|---|---|
| Experience API `bun run typecheck` | PASS | No running API or data integrity proof |
| `bun run test:ops-staff` (unset DB URL) | PASS TOTP primitive vectors/replay | DB-backed staff test SKIPPED; no named second superadmin |
| `bun run test:ops-gate` (unset Redis URL) | PASS JWT/gate logic | Redis session-store test SKIPPED; no real-user UAT |
| `bun run test:rbac` | PASS pilot-role fixture | No cross-tenant production identity test |
| `bun run test:cart-totals` | PASS totals fixture | No multi-seller cart/allocation/concurrency |
| `bun run test:return-eligibility` | PASS synthetic eligibility | No real returns, refunds or settlement |
| `bun run test:medusa-invites` | PASS mocked invite path | No real invitation, second approval or operator UAT |
| Medusa `bun run test:payment-safety` | PASS production simulated-payment rejection | No provider checkout/webhook/finance proof |
| `python services/hosted/scripts/production-bundle-test.py` | PASS offline Compose structure | Synthetic image references; no real image, migration or production stack |

All of these were non-deployment checks. Their fixture outputs cannot
be promoted to candidate-specific acceptance evidence.

A later, broader run is recorded in
`client-projects/client101/evidence/CHG-020/local-test-run-2026-11-22.md`.
It found and fixed a banner `image_alt` delivery leak, and it recorded a
**red Flutter suite**: 292 passed, 21 failed (golden drift, harness errors
and one canonical-checkout failure). Those failures remain open.

## 4. G1–G8 evidence gaps (all FAIL until named reviewers accept)

| Gate | Available fragment | Required before acceptance |
|---|---|---|
| G1 identity | Local JWT/TOTP/RBAC fixtures | Production identity, consent, session/abuse controls, penetration and two real superadmin UAT |
| G2 cart | Subtotal fixture | Seller/offer identity, allocation, expiry/concurrency and price/stock revalidation |
| G3 order/payment | Simulated-adapter fail-closed test | Canonical order E2E, signed webhook replay, provider sandbox and Finance/Security reconciliation |
| G4 inventory | None collected in this run | Tryton-authoritative ATP, reservation/oversell and outage/reconciliation proof |
| G5 logistics | None collected in this run | Provider serviceability/rates/events, signed replay, exception and SLA evidence |
| G6 returns/refunds | Eligibility fixture | Real state/RBAC journey, provider refund/reconciliation and named UAT |
| G7 seller | None collected in this run | Seller KYC/catalogue/order/settlement E2E, isolation, accessibility and seller UAT |
| G8 administration | Mocked invite and gate fixtures | Audited order/DLQ/override actions, independent consequential approval and operations/security UAT |

Cross-cutting security, accessibility, load/soak, monitoring, **full**
off-computer restoration with independent key escrow, rollback and named
approvals remain unaccepted. The previously documented five-database
staging restore is not a complete production recovery exercise.

## 5. Next admissible work

The consolidated scope approval now permits bounded **staging/pre-production**
implementation. Next: fix the production-safe source paths, test an isolated
candidate with synthetic data, record real digests/hashes, and attach
candidate-bound evidence to gates as it is genuinely produced. Gate acceptance
will disclose that review is not independent. Only after all gates pass may a
separate `D-020-12` decision be requested; it is not covered by the
consolidation. No production provisioning is authorized by this file.
