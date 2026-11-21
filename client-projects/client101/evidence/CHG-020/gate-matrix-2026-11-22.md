# CHG-020 gate readiness matrix — 2026-11-22

**Gate acceptance records:** 0/15.
**Candidate:** tag `bazarbee-prod-candidate-20261122`; Flutter
`4bf11a1001fd06e817df9a79ca72083347b19dfdb3c3733557d569a535cbdfa0`.
**Manifest:** incomplete — registry image digests missing.

A gate record cannot be written until the complete manifest exists; every
record must bind to its hash. The matrix below shows what the existing
evidence covers and what is still missing.

| Gate | Status | Existing evidence | Still required |
|---|---|---|---|
| production-environment | PARTIAL | Composition QC, tunnel route contract, isolated project | Running production-like preview, TLS/private-data proof, port/tunnel test |
| G1-identity | PARTIAL | `identity`, `ops-gate`, `ops-staff`, `rbac-http` | Real directory IdP, Resend/consent, two named superadmins |
| G2-cart | PARTIAL | Cart totals/context, allocation event smoke | Concurrent multi-seller allocation, price/stock race |
| G3-order | PARTIAL | `payment-flow` (simulated), COD path, idempotent retry | COD order → collection → dues reconciliation, Finance sign-off |
| G4-inventory | PARTIAL | `reconciliation`, `erp-movement` | Concurrency, expiry, oversell/outage load |
| G5-logistics | PARTIAL | Shipment ordering/restart/reconcile/auth | Real or approved manual logistics policy, event evidence |
| G6-returns | PARTIAL | Eligibility, idempotency, no-effects, closure events | COD credit-note/refund reconciliation |
| G7-seller | PARTIAL | Seller shipment authorization | Full seller journey, settlement, seller UAT |
| G8-administration | PARTIAL | Ops pages/staff, RBAC, Cloudflare sync (mocked) | Ops UAT, audited override/DLQ drill |
| security-privacy | WAIVER-DEPENDENT | Owner risk acceptance `RA-020-01` | Formal waiver or security evidence; cannot be a `pass` |
| reliability-observability | PARTIAL | `/metrics`, worker metrics, `load-test.ts` with PS-10 targets | Executed load/soak, approved SLOs, alert rules/dashboards, on-call |
| backup-recovery | PARTIAL | Staging five-DB restore | Production full restore, independent key escrow, RPO/RTO |
| accessibility | PARTIAL | Semantics widgets and `browse_controls_test.dart` | WCAG 2.2 AA audit, contrast/touch/keyboard/screen-reader |
| uat | WAIVER-DEPENDENT | Owner skipped | Formal waiver or named sign-off |
| rollback | MISSING | None | Tested app/schema/config rollback |

## Missing-evidence detail

| Area | Checked | What exists | What is actually missing |
|---|---|---|---|
| Reliability | `load-test.ts`, `/metrics`, worker metrics, PS-10 targets | Instrumentation and a load script | A recorded run at approved load, SLO sign-off, alerting/dashboards, on-call |
| Accessibility | Flutter semantics tests and `Semantics` widgets | Partial semantics coverage | WCAG 2.2 AA audit across customer, seller and admin; contrast, touch targets, keyboard and screen reader |
| Rollback | Hosted scripts and docs | Only comments/prose | A rehearsed application/schema rollback or forward-fix with recorded result |
| Backup/recovery | `restore-proof.sh`, `backup-postgres.sh` | Staging five-DB restore | Full production-like restore of DBs, media, evidence, config, Redis/NATS; escrowed key |
| Production environment | Production Compose + tunnel example | Blueprint and structural QC | A running isolated preview with TLS, private data and port/tunnel proof |

## What closes the matrix

1. Provide a registry target; build and push from the tag; complete the
   manifest with image digests.
2. Run the missing automated blocks: concurrency, load/soak, production
   restore, rollback.
3. Record gate acceptances for the exact manifest.
4. For `security-privacy` and `uat`, record formal accepted-risk waivers if
   they are not going to be evidenced; they do not become `pass`.
5. `D-020-12` after the records, under AMD-020-01.

No gate is marked pass by this matrix.
