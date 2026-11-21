# CHG-020 local test run — evidence only, no gate acceptance

**Run:** 2026-11-21 19:50–19:54 UTC (2026-11-22 local).
**Lane:** B/C local verification inside the approved implementation scope.
**Tree:** `a141a5717bbb0583195a94e9fd89bf67d830962f` plus uncommitted changes.
**Release candidate:** NONE. **Environment:** local working tree only.
**Gate passes claimed here:** NONE.

## 1. Result summary

| Suite | Result | Notes |
|---|---|---|
| Experience API typecheck | **PASS** | `bun run typecheck` (`tsc --noEmit`) |
| Experience API pure fixtures | **PASS after 1 fix** | 13 selected scripts; `presentation` failed first, fixed, then passed |
| Experience API partial/optional | **PASS with skips** | `ops-staff` skipped DB store; `ops-gate` skipped Redis store |
| Medusa payment safety | **PASS** | Simulated adapter refused in production mode |
| Production Compose structure | **PASS** | Synthetic images only |
| Contract validation | **PASS** | 38 experience paths, 27 event channels, 12 fixtures |
| Flutter analyze | **PASS** | `No issues found!` after RadioGroup migration |
| Flutter test | **PASS** | **313 passed, 0 failed** (goldens regenerated after visual review) |

## 2. Defect found and fixed

`services/experience-api/src/content/cms-adapter.ts` mapped `image_alt` into
home-banner **delivery**, contradicting the same file's CHG-047 contract note
that alt is preview-only. `presentation-test` caught it. The delivery mapping
no longer emits `image_alt`; `buildBannerPreview` still adds it for the console.
Re-run: `bun run test:presentation` PASS, `bun run typecheck` PASS.
This is a response-contract correction, not a schema change.

## 3. Experience API commands and results

| Command | Result |
|---|---|
| `bunx tsc --noEmit` | PASS |
| `test:cart-totals` | PASS |
| `test:cart-customer-context` | PASS |
| `test:collection-url` | PASS |
| `test:image-quality-order` | PASS |
| `test:manual-transitions` | PASS |
| `test:merchandising-content` | PASS |
| `test:b2b-pricing-read` | PASS |
| `test:ops-pages` | PASS |
| `test:ops-staff-pages` | PASS |
| `test:ops-cloudflare-sync` | PASS (mocked) |
| `test:presentation` | **FAIL → fixed → PASS** |
| `test:storefront-layout` | PASS |
| `test:cms-content` | PASS |
| `test:return-no-effects` | PASS |
| `test:return-eligibility` | PASS |
| `test:rbac` | PASS |
| `test:medusa-invites` | PASS (mocked) |
| `test:ops-staff` | PASS primitives; **SKIP** DB store (no `EXPERIENCE_DATABASE_URL`) |
| `test:ops-gate` | PASS JWT/logic; **SKIP** Redis store (no `REDIS_URL`) |
| `test:payment-safety` | PASS |
| `production-bundle-test.py` | PASS (structural) |

Not run: DB/NATS/server-dependent suites (`payment-flow`, `identity`,
`concurrency`, `expiry`, `shipment-*`, `seller-shipment-auth`, `reconciliation`,
`isolation`, `load`, live provider tests). They require disposable services and
were outside this safe local run.

## 4. Flutter repairs — 21 failures resolved

| Failure | Cause | Fix |
|---|---|---|
| 18 golden/capture diffs | Baselines predated the welcome banner, login copy and layout changes; onboarding harness lacked a provider scope | Wrapped onboarding in `ProviderScope`; regenerated 14 + 4 captures, then visually inspected onboarding, login, home, browse and B2B checkout for error screens/overflow |
| `checkout_canonical_flow_test` | Payment copy was outside the lazily built viewport and the exact-text finder was stale | Scroll to the payment section and use `findsOneWidget` with the current copy |
| `notifications_test` onboarding | `OnboardingScreen` is a ConsumerWidget pumped without a scope | Added `ProviderScope` |
| `widget_test` empty catalog | Login button renamed from "Get OTP" to "Email me a code" | Updated the assertion |
| 4 analyze infos | `RadioListTile.groupValue/onChanged` deprecated | Migrated to `RadioGroup<bool>` |

Final: `flutter analyze` **No issues found**; `flutter test` **313 passed,
0 failed**. Golden regeneration was a reviewed baseline update, not a waiver:
the new images show the intended banner/login layout with no error screens or
overflow.

## 5. Gate check — 0/15 accepted

`python tooling/validate_chg020_approvals.py` confirms:

```text
Implementation scope approved: YES
Candidate-bound gate evidence accepted: 0/15
Production release authorized: NO
```

A green local suite is **not** a gate pass. Gate acceptance requires a frozen
candidate and evidence records bound to it. Current gaps:

| Gate | Still missing |
|---|---|
| G1 identity | Real OTP/session/consent, production Access, two real superadmins, abuse/pen-test |
| G2 cart | Multi-seller allocation, immutable offer snapshot, concurrency/price-race tests |
| G3 order/payment | Provider sandbox checkout, signed webhook replay, finance reconciliation (local test uses a fake API) |
| G4 inventory | Tryton ATP, reservation/expiry, oversell under concurrency |
| G5 logistics | Provider rates/booking, signed event replay, exception/SLA drill |
| G6 returns/refunds | Real state/RBAC journey, provider refund and settlement reconciliation |
| G7 seller | Seller KYC/catalogue/order/settlement E2E, tenant isolation, seller UAT |
| G8 admin | Audited order/DLQ/override flows, independent consequential approval, ops UAT |
| Security/privacy | Threat model, SAST/SCA/secret scan, pentest, ASVS, retention |
| Reliability/backup | Load/soak, monitoring, full isolated restore with independent keys, RPO/RTO |
| Accessibility | WCAG 2.2 AA audit; green widget tests are not an a11y audit |
| UAT | Named customer/B2B/seller/ops/finance sign-off on the frozen candidate |
| Rollback | Tested app/schema/config rollback without canonical data loss |
| Contract | Consumer contracts against the **release API**, not test fakes |

**What did improve:** banner delivery now matches its documented contract, the
whole Flutter suite and analyzer are clean, and the checkout smoke proves the UI
does not claim success before `completeCart` returns. Those are useful
fragments, not accepted gates.

**Next evidence run:** disposable preview with real Postgres/Redis/NATS, the
DB/server suites, provider sandbox webhooks, then a load/restore drill. Only
then can a candidate manifest and `D-020-12` be requested.
