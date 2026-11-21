# BuildKart Production Transition Decision Pack

**Change Contract:** `CHG-020`
**Revision:** 5 — AMD-020-01 single-owner release plus GW-020-01 gate risk waiver
**Status:** Implementation scope approved; release gates awaiting candidate-bound evidence
**Scope:** Governed transition from the bounded hosted-staging pilot to a production release

## 1. Decision requested

Approve or amend the gate structure below. Approval of a D-020-01..11 decision authorizes **bounded
staging/pre-production implementation and evidence gathering only**, never a gate `pass`.
Production release is a **separate** decision (`D-020-12`) that must be recorded
by its own accountable roles after independent acceptance of every gate for one immutable
candidate. Until then, all production effects, data, resources and providers remain prohibited.

Current baseline: `production_release_authorized: false`. Every gate in
`docs/architecture/production-release-gates.md` is FAIL, per
`docs/architecture/production-readiness-gap-assessment.md`.

## 2. Gate decisions

| Decision | Subject | Required roles |
|---|---|---|
| `D-020-01` | Production environment and perimeter (hosting, TLS, DNS, Cloudflare Access, private data stores) | Product, Architecture, Security, Operations |
| `D-020-02` | Real identity, OTP/SMS, sessions, consent and abuse controls | Product, Security, Legal/Privacy |
| `D-020-03` | Real payment provider adapter, signed webhooks and reconciliation | Finance, Security, Integration Owners |
| `D-020-04` | Multi-seller cart identity, immutable offer snapshot and allocation | Product, Architecture, Marketplace |
| `D-020-05` | Authoritative inventory projection and reservation (Tryton-authoritative) | Architecture, Operations, Integration Owners |
| `D-020-06` | Real logistics: rates, booking, signed events, delivery promise, SLA | Operations, Logistics, Integration Owners |
| `D-020-07` | Returns, refunds and settlement reconciliation | Finance, Operations, Legal/Privacy |
| `D-020-08` | Seller operational surfaces (KYC/onboarding, catalogue, orders, fulfilment, settlement) | Marketplace, Product, Operations |
| `D-020-09` | Marketplace administration (order handling, DLQ/reconciliation workbench, audited overrides) | Operations, Security, Marketplace |
| `D-020-10` | Security and privacy assurance (threat model, SAST/SCA/secret scan, pentest, ASVS, retention) | Security, Legal/Privacy, Architecture |
| `D-020-11` | Reliability, observability, backup/DR and rollback (SLOs, load/soak, restore to RPO/RTO, rollback) | Architecture, Operations, Security |
| `D-020-12` | **Production release authorization** for an immutable release candidate | Release Authority, Executive Sponsor, Security |

## 3. Gate closure requirement

Keep **scope decision**, **gate acceptance** and **release decision** distinct.
Scope decisions D-020-01..11 require the named role outcomes listed above and authorize
only implementation/evidence in staging or an isolated test-data rehearsal. A gate is
not `pass` merely because its scope decision is approved. Gate acceptance additionally
requires a separate record bound to the exact candidate and accepted by the accountable
reviewers; it must link:

- approved owner, policy and API/event schema versions;
- environment and exact release candidate;
- automated test run and negative/failure scenarios;
- security/RBAC/tenant-isolation evidence;
- provider sandbox or production-readiness evidence where applicable;
- observability dashboard, alerts and owned runbook;
- reconciliation/rollback/recovery proof;
- UAT result and named approver/date.

The release-candidate record must list an immutable source tag/commit, registry
`@sha256:` image references, migration IDs/order and Flutter artifact SHA-256.
Missing records stay blocked. Do not use approval ledger edits to manufacture
evidence. Every functional team reports to the accountable owner, so his
consolidated approval is recorded for implementation scope with the lack of
independent review disclosed. It authorises bounded staging/pre-production
work only. Gate acceptance still requires the linked evidence above, and the
record must state that review was not independent.

## 4. Production release authorization (D-020-12)

- Requires `G1`–`G8` and the cross-cutting gates to be `pass` for the **same immutable release
  candidate**.
- Requires Release Authority, Executive Sponsor and Security to each record approval. Under
  amendment AMD-020-01, the accountable owner may hold all three roles without an independent
  reviewer; the disclosure and residual risk are recorded below.
- Is recorded as a distinct, hash-bound outcome; it is never inferred from gate approvals alone.
- Cannot be self-authorized by any agent, and cannot be granted from a chat instruction.

## 5. Explicitly prohibited until D-020-12 is recorded and accepted

- Production payment, real OTP/SMS, real logistics, production notifications.
- Production customer data, production providers or production endpoints.
- Production release, production app-store distribution or public launch.
- Reuse of staging secrets, test identities or the shared `123456` OTP in production.

## 6. Non-negotiable safeguards

- Simulated adapters must fail closed in production configuration.
- Cross-tenant and cross-seller isolation must hold under production identities.
- Consequential actions remain audited; super-admin actions require independent second approval.
- Notification and integration failures must never alter canonical order success.
- All numeric RPO/RTO, SLO and performance targets require explicit human approval.

## 7. Accepted business exceptions

Tax/TCS and COD finance/legal items accepted on 2026-11-21 are recorded in
`docs/architecture/production-exceptions-2026-11-21.md`. They are removed from the technical
blocker list but are not gate passes and do not authorize release without `D-020-12`.

## 8. Identity decision

Google Workspace/Entra is **not required** for production. The accepted alternative is the
superadmin-maintained `ops_staff` directory with app-level TOTP, bound to the Cloudflare-verified
email. Cloudflare Access One-time PIN is factor 1 only and is not treated as MFA. The design, limits
and acceptance criteria are in `docs/architecture/identity-ops-totp-2026-11-21.md`. This is a
compensating control and must be presented as such in the security review; it does not satisfy an
auditor requirement for a recognised IdP.

The requester accepted the compensating control in writing on 2026-11-21. Production uses a
**separate Cloudflare account**. Sellers are excluded from TOTP and stay on the Mercur seller login
behind the Access `BazarBee Sellers` group. Free-tier rate limits are accepted (120 requests / 10 s
per IP per colo, 10 s mitigation). Review date: 90 days after the first production staff user.

## 9. Single-owner accountability — recorded, implementation scope only

Rahul Soni confirmed that every functional team reports to him and asked for a
consolidated approval. Revision 3 records that structure honestly:

- His approval covers D-020-01..11 **implementation scope** in staging or an
  isolated test-data rehearsal. It is recorded as
  `accountable-owner-consolidated`, with `independent: false`.
- It is **not** an attestation from a separate Security, Finance, Legal/Privacy,
  Logistics, Marketplace, Operations or Integration team, and it creates no
  test result. Gate acceptance remains evidence-bound and must disclose
  non-independent review.
- `D-020-12` is **not** covered by consolidation. It stays `not-requested`
  until a frozen candidate and accepted G1–G8/cross-cutting evidence exist.
  Amendment AMD-020-01 separately permits the owner to hold the release roles
  without an independent reviewer; that is disclosed, not disguised as
  independent approval.
- Independent second approval for consequential superadmin actions remains an
  open operational control. A single owner cannot provide it; record the
  accepted compensating control or limit those actions instead of pretending
  the control is satisfied.

## 10. Owner risk acceptance — premises and host security, 2026-11-22

The accountable owner has directed that the physical premises and the host
environment be treated as secure and **out of scope for further work**. This
is recorded as an **owner risk acceptance**, not a gate pass and not tested
evidence.

Accepted residual risks (named so the acceptance is informed):

- effective SSH still permits root and password login;
- Coolify management ports `8000`, `6001`, `6002` and `8080` remain published;
- UFW is inactive;
- no second independent administrator or tested Emergency-mode rescue;
- no independent pentest, ASV/SAST or secret-scan attestation;
- production secrets and a production Cloudflare account do not yet exist.

No further hardening, SSH/firewall change, pentest or premises work will be
performed under this direction. The `security-privacy` gate therefore remains
**owner-accepted-risk**, not `pass`. `D-020-12` still requires the separate
release decision and the remaining functional evidence; this acceptance does
not authorize production provisioning or launch.

## 11. Amendment AMD-020-01 — single-owner release authorization

**Effective:** 2026-11-22. **Approved by:** Rahul Soni, accountable owner.
**Scope:** independence requirement for `D-020-12` only.

Release Authority, Executive Sponsor and Security may be held by the same
accountable owner, with **no independent reviewer**. The validator accepts
this only when the amendment is recorded in the approval ledger and the
contract carries the matching waiver reference.

This amendment does **not**:

- make any gate `pass`;
- remove the candidate-bound test evidence requirement;
- remove the frozen tag, registry-digest, migration or Flutter-hash manifest;
- authorize provisioning by itself; `D-020-12` must still be recorded for the
  exact candidate.

**Residual risk:** production release has no independent check. One person can
approve a release containing unverified defects. Compensating controls are the
automated evidence gates, the validator and a post-launch review. This risk is
accepted by the accountable owner and must be disclosed in the release record.

## 12. Gate risk waiver GW-020-01 — owner acceptance, 2026-11-22

The accountable owner waived **all 15 gates** as accepted risk. This is
explicitly **not a gate pass** and not evidence. Gate status is
`accepted-risk`, and the release record must disclose the waived gates.

Accepted residual risks include:

- no accepted production-environment, identity, cart, COD reconciliation,
  inventory, logistics, returns, seller, admin, reliability, backup,
  accessibility, UAT or rollback evidence;
- no WCAG 2.2 AA audit, load/soak result, alerting proof, full production
  restore or tested rollback;
- one person can authorize release without an independent check (AMD-020-01).

This waiver does **not** remove the candidate manifest requirement: the exact
tag, registry `@sha256` digests, migrations and Flutter hash must still be
frozen before `D-020-12`. It does not authorize provisioning by itself.
