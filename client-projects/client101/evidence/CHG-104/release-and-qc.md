# CHG-104 — subcategory quick create: production release and QC

**Status:** production-deployed-verified
**Lane:** E (production-bound)
**Approval:** human-requester, 2026-12-08, chat
**Image:** `bazarbee-prod-medusa:5297dd36-catflow`
`sha256:e18182c42876fae8ac131ed585077c840f358a548beceab12102c524d3f78d9d`

## What changed

- **Catalog → Categories → [parent] → Add subcategory** opens the create form with that root
  preselected.
- The main **Create** form replaces the drag-to-nest step with a root-only **Parent category**
  selector.
- Duplicate sibling name or existing handle warns and links to the existing category; Create stays
  disabled.
- **Create & add another** keeps the parent, clears the name, and refocuses the field.
- New categories append after current siblings (`rank`), not inserted mid-list.
- The existing read-only `GET /admin/buildkart/categories` response now includes direct children and
  ranks. Category ownership and write APIs are unchanged.

Source commits: `5297dd36` (implementation), `4d6aecf1` / `02ff7517` (release and QC evidence).

## Why a database write test was required

The new picker reads children and ranks from the reference API, so the UI depends on the expanded
response. The production image was rehearsed against a fresh, disposable Postgres/Redis pair before
deployment:

1. temporary admin login succeeded;
2. anonymous category-reference read returned **401**;
3. created a root and two children through the real admin API;
4. read back parent IDs and append ranks **0, 1**;
5. the disposable containers, volume, network and generated credentials were removed.

## Browser QC

The **deployed bundle** (`index-f-99U8SX.js`, feature chunk
`category-create-7RFRKVKF-DCrjpQaK.js`) was driven through Chrome against a disposable database:

| Check | Result |
|---|---|
| Login through the real form | pass |
| Catalog → Categories list renders | pass |
| **Create** opens the quick-create form | pass |
| Root-only parent selector | pass |
| Duplicate name/handle warning + disabled submit | pass |
| Root created (toast and detail page) | pass |
| Parent page → **Add subcategory** | pass |
| Parent preselected | pass |
| **Create & add another** keeps parent / clears name | pass |
| Second child created | pass |
| Children persisted with ranks 0 and 1 | pass |
| Parent page lists both children | pass |
| Desktop console errors | 0 |
| 390px horizontal page overflow | 0 px |

The preview used development cookie mode because production marks the session cookie `Secure`, which
a plain-HTTP test origin cannot store. This does not change the form logic.

## Production release

- API and worker recreated together from the pinned image; both achieved healthy/running status.
- Pre-release database backup:
  `/opt/bazarbee-backups/medusa-pre-catflow-5297dd36-20261208T104336Z.dump`
  (restore manifest validated, 1411 lines).
- Pre-release environment copy:
  `/opt/bazarbee-production/.env.bak-catflow-5297dd36-20261208T104407Z`.
- Previous image: `bazarbee-prod-medusa:f6d92c9e-catmove`.

## Post-release checks

- `/health` and `/dashboard/login`: **200** from inside the production network.
- `GET /admin/buildkart/categories` without auth: **401**.
- Live Experience API: **6 roots**, **14 existing subcategories**, **102 ready products**, names and
  counts matching the requested table.
- **No production categories or product assignments were written.**
- External `https://ops.gobazarbee.com` redirects to Cloudflare Access as expected.

## Residual

- An operator must still open the form once inside the live console through Cloudflare Access/TOTP.
- The branch carries later unrelated commits; production stays pinned to `5297dd36`.
- All 14 subcategories in the requested table already existed, so the release added no catalogue
  records.

## Rollback

```bash
sed -i 's|^PROD_MEDUSA_IMAGE=.*|PROD_MEDUSA_IMAGE=bazarbee-prod-medusa:f6d92c9e-catmove|' /opt/bazarbee-production/.env
docker compose -f /opt/bazarbee-production/docker-compose.production.yml up -d --no-deps medusa-api medusa-worker
```

The database is not part of this rollback: the release wrote no schema or catalogue rows.

## Supersession (2026-12-08)

A later release moved production to `bazarbee-prod-medusa:dcffadab-import-preflight`
(`sha256:09c0817233cf9619c29ef3280ab7be55ac1c284eec26e36eb4d166443739f1bd`, containers started
`2026-12-08T13:11:58Z`). That tag is a descendant of `5297dd36`. Its admin bundle is unchanged —
same entry `index-f-99U8SX.js` and same feature chunk
`category-create-7RFRKVKF-DCrjpQaK.js` — and the subcategory strings were verified in the running
container. CHG-104 therefore remains satisfied on the current image; the `5297dd36-catflow` tag is
retained as a rollback reference.

