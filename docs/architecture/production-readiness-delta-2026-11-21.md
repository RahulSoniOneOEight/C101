# Production readiness delta since the 2026-10-08 assessment

Status: **evidence inventory only; no gate approvals or production authority**.
The earlier `production-readiness-gap-assessment.md` predates the work below.
The release authority must reconcile each gate against the **same immutable
candidate**, not infer a pass from implemented code.

| Area | Newer staging implementation/evidence | Still required for production |
|---|---|---|
| Payment / G3 | Razorpay provider paths and signed-webhook handling have been implemented; Medusa payment config rejects simulated mode in production. Local `payment-safety-test.ts` passed on 2026-11-21. | Human Finance/Security acceptance, provider live readiness, checkout/webhook replay and commercial reconciliation on the release candidate. No live payment or production provider before `D-020-12`. |
| COD / G3, G8 | Seller-collected COD policy, ledger and operator views are present in staging; COD orders are confirmed but never marked paid. | Named finance/marketplace UAT, policy and reconciliation evidence. Accepted COD finance/legal business exceptions are not gate passes. |
| Ops identity / G1, G8 | Cloudflare Access + app TOTP is enforced on staging admin/ERP paths; sellers retain Mercur login. Named staff directory, Cloudflare group sync, second-approver request workflow and Mercur invite creation are implemented. Local gate and invite unit checks passed on 2026-11-21. | Two real named superadmins; wrong-code lockout, recovery, disable, role and second-approver UAT; separate production Access app/account/tunnel, security sign-off and break-glass drill. |
| Hosting / D-020-01, D-020-11 | Staging API/web/Flutter/ops HTTP checks passed on 2026-11-21; a separate production Compose blueprint and tunnel route example exist under `services/hosted/`. | Offsite backup and isolated restore proof; origin hardening; approved load/recovery targets; a rehearsal with production-safe images and a full staging cutover; an approved registry-digest manifest. |
| All other G1–G8 and cross-cutting gates | The October 2026 statuses are **not updated to pass** by this delta. | Re-evaluate every gate against current source, tests and signed human evidence; retain all unaccepted items as release blockers. |

Offline tests performed for this delta:

```text
experience-api: bun run typecheck                    PASS
experience-api: bun run test:ops-gate                PASS (Redis integration skipped: no REDIS_URL)
experience-api: bun run test:medusa-invites          PASS (mock API; not a real-user invitation)
backend: bun run src/scripts/payment-safety-test.ts PASS
hosted: python scripts/production-bundle-test.py    PASS (structural only)
```

These tests do not substitute for a named tester, live provider approval,
load/soak, restore drill, pentest or the `D-020-12` release decision. Single-VPS
production and staging remain physically co-located even when Docker resources
are logically separated. The `single-vps-production-2026-11-21.md` suggestion
to redirect production DNS to staging on rollback is **unsafe** once production
has customers or orders; use a production-preserving rollback instead.
