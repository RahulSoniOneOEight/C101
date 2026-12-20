# CHG-123 — BazarBee brand display and docs rename

Date: 2026-12-19 · Lane A (UI copy + docs only) · Status: implemented locally, QC passed, deployed to production and verified on 2026-12-20 in `bazarbee-prod-medusa:f5aefb23-fulfil` (admin/vendor UI copy live; docs repo-only). Deployment record: `docs/implementation/production-release-f5aefb23-2026-12-20.md`.

## Scope

The user asked to rename BuildKart references to BazarBee in the C101 repo and chose **display/docs only**:
replace user-facing BuildKart copy in UI/emails/help/docs with BazarBee while keeping technical
identifiers unchanged.

## Changed

### UI copy (admin + vendor)

| File | Change |
|---|---|
| `services/backend/apps/admin/src/components/erp-ui.tsx` | Permission notice: `required BuildKart role` -> `required BazarBee role` |
| `services/backend/apps/admin/src/routes/product-studio/studio-form.tsx` | Acting-for-seller helper and option: `BuildKart` -> `BazarBee` |
| `services/backend/apps/vendor/src/routes/product-studio/studio-form.tsx` | Acting-for-seller helper and option: `BuildKart` -> `BazarBee` |
| `services/backend/apps/vendor/src/widgets/order-workbench-status.tsx` | `managed by BuildKart Admin` -> `managed by BazarBee Admin` |

### Documentation (brand prose only)

- Root: `README.md`, `SYNC_MANIFEST.md`.
- Service READMEs: `apps/web/README.md`, `services/README.md`, `services/cms/README.md`,
  `services/experience-api/README.md`, `services/hosted/README.md`, `services/workspace/README.md`.
- Architecture docs: 17 files under `docs/architecture/` (with the pre-existing `BuildKart-*.md`
  filenames retained so links from contracts, ADRs and evidence keep resolving) and the header
  comment of `docs/architecture/rule-registry.yaml`.
- Implementation docs: `catalogue-b2b-rbac-erp-plan.md`, `catalogue-management.md`,
  `change-delivery-sop.md`, `order-detail-workbench-inspection.md`,
  `order-page-ui-blueprint-2026-10-23.md`, `product-editor-plan-2026-10-22.md`,
  `product-variant-management.md`, `staging-environment-context.md`.
- Solution architecture: `client-projects/client101/solution/architecture/admin-console-cms-approach.md`.

`backend-staging-runbook.md` also changes the seed company name to `BazarBee India`, matching the
staging Tryton party rename from the 20 Nov brand pass.

## Deliberately kept

- Technical identifiers: `BUILDKART_*` env vars, `buildkart_*` metadata keys/cookies/databases/
  containers/Firebase project, `/admin/buildkart` and `/vendor/buildkart` routes, `buildkart.*`
  NATS subjects, OpenAPI/AsyncAPI titles and filenames.
- Data/seed/seller names: `BuildKart Direct`, `BuildKart B2B Studio` price-list title,
  `BuildKart Staging Storefront`/`BuildKart Staging Global` seed records, `BuildKart B2B` region,
  `buildkart.test` emails.
- `BuildKart-*` architecture doc filenames and external paths (`BuildKart_Staging_Access.txt`,
  `.buildkart`).
- Code comments, Dockerfile comments and script comments.
- Historical records per the repo convention in `bazarbee-pending-2026-11-20.md`: change contracts
  and approvals, evidence, ADRs, truth register, API contracts, dated session notes, benchmarks,
  QC/pending reports and earlier brand-pass records.

## Verification

| Check | Result |
|---|---|
| `bun test tests` (admin) | **25 pass, 0 fail** (65 expects, 4 files) |
| `bun run build` (admin) | **pass** — `mercur-admin-TYMmTQg2.js` (8,519,267 bytes) |
| Admin bundle copy | `Act as BazarBee` and `required BazarBee role` present; `Act as BuildKart` and `required BuildKart role` absent |
| `bun run build` (vendor) | **pass** — `mercur-vendor-BRp1PYH3.js` (7,673,867 bytes) |
| Vendor bundle copy | `Act as BazarBee` and `managed by BazarBee` present; `Act as BuildKart` and `managed by BuildKart` absent |
| Code grep | No user-facing BuildKart strings remain in apps/packages/services; remaining matches are identifiers, comments and seed/technical titles |
| Docs diff review | 39 files changed, 78 insertions / 78 deletions; brand-only substitutions; identifiers and filenames preserved |

Visual browser QC was not repeated for these two copy strings; verification used the production
admin/vendor bundles containing the new copy and excluding the old copy. No API, schema or runtime
identifier change was made.

Production deployment (2026-12-20, human-authorized "can update and make live"): the admin and
vendor bundles shipped inside `bazarbee-prod-medusa:f5aefb23-fulfil`; the running container serves
`index-T8fsu6vr.js` (admin: `Act as BazarBee`, `required BazarBee role`, `ops.gobazarbee.com`) and
`index-CRn2wFdJ.js` (vendor: `Act as BazarBee`, `managed by BazarBee`, `seller.gobazarbee.com`),
with no old BuildKart UI copy. See `docs/implementation/production-release-f5aefb23-2026-12-20.md`.
