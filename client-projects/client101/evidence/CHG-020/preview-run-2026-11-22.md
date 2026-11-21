# CHG-020 disposable preview evidence — 2026-11-21 20:15 UTC

**Lane:** C/D local verification inside the approved implementation scope.
**Environment:** disposable local stack; no staging or production data.
**Release candidate:** NONE. **Gate acceptances claimed:** NONE.
**Source:** `a141a5717bbb0583195a94e9fd89bf67d830962f` plus uncommitted work.

## 1. Stack

| Component | Detail |
|---|---|
| PostgreSQL | `postgres:16.15-alpine`, tmpfs, loopback `127.0.0.1:15432` |
| Redis | `redis:7-alpine`, tmpfs, loopback `:56379` |
| NATS JetStream | `nats:2.11-alpine`, tmpfs, loopback `:54222` |
| Medusa | migrations + seed: 52 products, 190 offers, 4 sellers, India region |
| Experience API | staging mode, simulated payment, DB/Redis/NATS connected |

No production host, staging database, real provider or customer data was used.
The Medusa publishable key and region were generated inside the disposable DB.

## 2. Results

### Database and event suites — PASS

| Test | Result |
|---|---|
| `test:ops-staff` | PASS — TOTP, enrolment, single-use step/recovery, lockout, roles, audit, second-approval lifecycle |
| `test:shipment-ordering` | PASS — dedupe, replay and out-of-order status |
| `test:shipment-restart` | PASS |
| `test:shipment-reconcile` | PASS |
| `test:return-idempotency` | PASS |
| `test:manual-transitions-db` | PASS |
| `test:notifications` | PASS — persistence, dedupe, ownership, device isolation |
| `test:consumers` | PASS — process, duplicate suppression, poison dead-letter |
| `return-closure-events` (isolated) | PASS — 2 subjects, 2 retries, 2 duplicates, 2 owner notifications |

### HTTP suites — PASS

| Test | Result |
|---|---|
| `test:identity` | PASS — pilot identity, Redis sessions, cross-replica session, logout revocation, order ownership |
| `test:rbac-http` | PASS — six-role fixture, RBAC routes, audit, notification/device ownership |
| `test:shipment-auth` | PASS |
| `test:seller-shipment-auth` | PASS — seller scoping and cross-seller denial |
| `test:connectivity` | PASS — catalogue, product detail, operator surface, freshness markers |
| `test:isolation` | PASS — production+simulated refused, local routing, simulated providers, release not authorized |

### Provider-level suites — BLOCKED by missing Tryton

| Test | Result |
|---|---|
| `test:reconciliation` | FAIL — `tryton-error` 502; no Tryton ERP in the local stack |
| `test:payment-flow` | FAIL — `tryton-error` 502 during inventory reservation |
| `test:payment-matrix` | FAIL — 401 creating a simulator session for an unauthenticated fixture checkout |

These are **environment blockers**, not accepted passes. The production and
staging topologies include Tryton; the local preview did not.

## 3. Test-infrastructure corrections

- `connectivity-test.ts` and `isolation-test.ts` now honour
  `EXPERIENCE_BASE_URL` instead of hardcoding `localhost:${port}`.
- `isolation-test.ts` now expects the current fail-closed error
  (`RAZORPAY_KEY_ID` required) for provider mode without credentials, replacing
  the stale "not implemented" expectation.
- `bun run typecheck` passes after the changes.

## 4. Gate effect — still 0/15

This run materially strengthens **G1, G5, G6 and G8** evidence and proves the
event pipeline. It does **not** accept any gate:

- **G3/G4**: blocked without Tryton, Razorpay sandbox and reconciliation.
- **G2**: no concurrent multi-seller allocation/price-race run.
- **G7**: seller shipment scoping passed; full seller journey/UAT not run.
- **Security/privacy, accessibility, load/soak, backup/restore, rollback**:
  not part of this run.
- **UAT**: no named human sign-off.
- **Candidate**: no frozen tag, registry digests or Flutter production hash.

`python tooling/validate_chg020_approvals.py` therefore continues to report
`0/15` candidate-bound gate acceptances and `production_release_authorized:
false`. Do not convert these local passes into gate acceptance records.

## 5. Razorpay key policy

Razorpay **test keys are acceptable for the current test phase** but are
**not acceptable for a production launch**. Test-mode payments do not move
real money; launching with them would create orders that look paid while no
funds are captured.

A fail-closed guard was added:

- `services/backend/packages/api/src/config/payment-runtime.ts` refuses
  `rzp_test_...` keys when `BUILDKART_ENVIRONMENT=production`.
- `services/experience-api/src/config.ts` refuses the same keys in production.

Verified:

```text
backend payment-safety-test: PASS
experience-api typecheck: PASS
production + rzp_test_* -> refused
staging + rzp_test_*     -> accepted
```

**Before going live, not after:** activate the Razorpay account (KYC), install
live key ID/secret, rotate to the live webhook secret, re-register the webhook
endpoint, run one authorized live verification, and reconcile it. Test-mode
payment IDs and webhook deliveries do not carry over. Until those steps are
recorded, `D-020-12` cannot authorize a production launch.

### Supplied key file is live, not test

The file `C:\Users\LENOVO\Downloads\rzp-key (1).csv` was inspected for column
names only (`key_id`, `key_secret`). Its key ID begins with **`rzp_live`**, so
these are **live production credentials**, not sandbox keys. They were **not
used** for any local or staging test, and no Razorpay API call was made with
them. A reverse guard was added: live keys are refused outside production
unless an explicit `ALLOW_LIVE_PAYMENTS_IN_STAGING=true` override is set for an
authorized launch verification.

**Safe handling:** move the CSV into a password manager or secret store, remove
the Downloads copy, and never commit or paste the secret. Sandbox testing needs
new keys generated in the Razorpay Dashboard **Test mode** (`rzp_test...`).

## 6. Tryton-connected follow-up — semantic failures

Tryton 8 was started in the disposable stack and JSON-RPC login verified.
The `tryton-error` 502 is gone, but three suites still fail on behaviour:

| Test | Finding |
|---|---|
| `reconciliation` | **FIXED.** Completion records its auto-reserved move; release shows a `RESERVATION_RELEASED` mismatch; re-reserve replaces the move and commit reconciles the order. |
| `payment-flow` | **FIXED.** Completion reuses an existing `/reserve` Tryton move, marks the reservation committed, and replay produces a canonical order with idempotent retry and outbox event. |
| `erp-movement` | **FIXED.** The test now creates real carts for the commit and release paths instead of synthetic checkout refs. |

**Payment-flow fix:** `src/index.ts` now reads the existing reservation for the
cart, commits/reuses its Tryton move, and skips that line in the reservation
loop. `ReservationStore.markCommitted` persists the committed state. Replay
result:

```text
PASS: simulated payment flow created a canonical test order.
payment_session=... (authorized)
order_group=og_...
outbox=... -> commerce.order.created.v1 -> mercur-allocation
```

Test-infra fixes applied: `erp-movement-test` now honours
`EXPERIENCE_BASE_URL`, sends the admin service secret and a pilot session.

**Final replay — all pass:**

```text
reconciliation: PASS (auto-reserve -> release mismatch -> re-reserve/commit -> reconciled)
payment-flow:   PASS (canonical order, authorized simulated session, idempotent retry, outbox)
erp-movement:   PASS (draft -> assigned, release -> cancelled, account.move=0)
```

These are still **not gate acceptances**: no frozen candidate, no provider
webhook replay, no named UAT. But the previously failing reservation and
payment semantics are now closed.

## 7. COD-only production mode — implemented

Owner selected COD-only. The code path is now explicit:

- `PaymentAdapterMode` includes `cod` in both services; production COD-only
  requires `ALLOW_COD_ONLY_PRODUCTION=true`.
- Medusa registers only the COD provider in this mode; Razorpay keys are not
  required and no prepaid provider is loaded.
- Production Compose uses `PAYMENT_ADAPTER_MODE=cod`.
- Flutter production release is permitted; checkout defaults to COD and hides
  the prepaid option when `BUILDKART_ENVIRONMENT=production`.
- Backend Dockerfile accepts `BUILDKART_ENVIRONMENT`, `PAYMENT_ADAPTER_MODE`,
  `ALLOW_COD_ONLY_PRODUCTION` and `MERCUR_BACKEND_URL` as build args.

Verified:

```text
backend payment-safety-test: PASS (COD-only acknowledgement, test/live key guards)
experience-api typecheck:    PASS
flutter analyze:             PASS
flutter test:                313 passed
production Compose QC:       PASS
```

## 8. Candidate freeze — source and Flutter frozen, images pending

**Frozen:**

| Item | Value |
|---|---|
| Source tag | `bazarbee-prod-candidate-20261122` |
| Source commit | the commit the tag points to (`git rev-parse bazarbee-prod-candidate-20261122`) |
| Flutter archive | `D:\BazarBee-production-artifacts\flutter-web-prod-candidate-20261122.tar.gz` |
| Flutter SHA-256 | `4bf11a1001fd06e817df9a79ca72083347b19dfdb3c3733557d569a535cbdfa0` |
| Flutter index SHA-256 | `b2037fbf9a81ca8b1d5272b87df1aabc297e19cf50423e14f46b405fde42cc94` |
| Flutter build | `BUILDKART_ENVIRONMENT=production`, API `https://api.gobazarbee.com`, COD-only |

The unused direct-Medusa key was removed from the Flutter build, so no
staging publishable key is baked into the artifact.

**Still missing for a complete candidate:**

1. **Registry digests** — no registry target or credentials were supplied.
   No deployable `@sha256` image references exist; no local digests were
   misrepresented as production.
2. Production identity (`IDENTITY_MODE=directory`, Resend key) and the
   production Cloudflare/Access values are not configured.

No image digest was fabricated.

## 9. Cleanup

The disposable containers and local API/Medusa/Tryton processes were stopped
after evidence capture. Nothing in this run touched staging or production.
