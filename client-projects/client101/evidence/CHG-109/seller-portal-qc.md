# CHG-109 — seller portal login and page QC

**State:** Deployed to production on 2026-12-14 in release `cffbf866` (see "Production deployment" below).
**Code commit:** `014efdff`.
**Environment:** live seller login page for normal render; local production-configured vendor bundle for page QC.

## Login/boot findings

The live seller login page at `https://ops.gobazarbee.com/seller/login`:

- rendered with title `Mercur Vendor Hub`
- showed the `Welcome back!` heading, email and password fields
- loaded its `/seller/assets` entry and stylesheet
- had no page errors
- had **no boot fallback element**

The vendor `index.html` had no independent loading/failure shell, `main.tsx` had no
error boundary, and `vite.config.ts` lacked an explicit `/seller/` base. Those are the
same blank-boot risks fixed on the admin console. Seller HTML and assets were also
served with `Cache-Control: public, max-age=0` and no `nosniff`.

## Login/boot fixes

- Added a seller boot shell with:
  - 5s neutral “Opening seller hub” progress
  - 60s recovery state with retry and sign-out
  - script/stylesheet error handling
  - `role="status"` while waiting, `role="alert"` for recovery
- Added a React `BootBoundary` with a readable failure message.
- Added explicit `base: "/seller/"` to the vendor Vite config.
- Added seller-specific nginx locations:
  - seller HTML: `Cache-Control: no-store`
  - seller assets: `no-store`, `X-Content-Type-Options: nosniff`
  - existing admin/TOTP and wrong-host protections untouched

## Boot QC evidence

`vendor-boot-qc.mjs` exercises the production-shaped boot shell with a stubbed module:

| Scenario | Result |
|---|---|
| Normal module mounts | fallback hides |
| Module delayed 8s | “Opening seller hub” visible at 6s; role `status`; recovers when module loads |
| Module aborted | recovery title/detail, retry button, role `alert` |

All three passed.

## Seller page findings and fixes

### Shipments

Before: full shipment UUID and full order-group UUID were the primary cells; no caption,
search or empty/error recovery.

After: short `SHP-…` and `ORD-…` references with copy buttons, status label, tracking,
IST update time, search, status filters, demo banner, caption and empty/error states.

### Returns

Before: full return-case UUID and full order UUID were the primary cells; no status
filters or search.

After: short `RET-…` and `ORD-…` references, status/resolution labels, IST requested
time, search, status filters, demo banner, caption and empty/error states.

### COD & dues

Before: raw shipment UUID and order-group UUID in the shipment cell; raw status label.

After: short `SHP-…`/`ORD-…` references, `Pending` status label and table caption.

### Delivery rates

Before: browser-local date and raw updater label.

After: shared IST date and `Admin`/`Seller` label, plus table caption.

### Shipment/return detail

- Shipment “Seller scope” no longer exposes the raw seller UUID; it reads “Your store”.
- Shipment and return dates use the shared IST formatter.
- Return event actor shows the role (`Operator`/`Seller`/`System`) instead of the raw
  actor UUID.

## Page QC evidence

A production-configured vendor bundle was built inside the production Medusa build
environment so the real route manifest was available. It was served locally with mocked
seller identity and APIs.

| Page | Result |
|---|---|
| `/seller/shipments` | short refs, caption, search, empty state |
| `/seller/returns` | short refs, caption, status filter |
| `/seller/cod` | short refs, caption, `Pending` label |
| `/seller/delivery-rates` | caption, IST date, human updater |

- **19** API requests during the run.
- **0** page errors.
- No full shipment/return/order UUIDs appeared in the visible table text.

Screenshots reviewed:

- `seller-login-live.png`
- `seller-shipments-qc.png`
- `seller-returns-qc.png`
- `seller-cod-qc.png`

## Nginx staged verification

A temporary container on the production private network validated:

| Request | Result |
|---|---|
| `/seller/login` | `200 text/html`, `no-store` |
| `/seller/assets/index-ogVlA1x1.js` | `200 application/javascript`, `no-store`, `nosniff` |
| `/seller/onboarding/illustration.svg` | `200 image/svg+xml` |
| `/admin/users/me` | `401 application/json` |
| `/dashboard/` | `302 /ops/sso?next=/dashboard/` |
| wrong host `/seller/login` | `404` |

Staged nginx syntax passed.

## Production deployment (2026-12-14)

Approved by human-requester in chat. The release that carried CHG-110/CHG-111 also shipped
CHG-109 because the medusa image is built from branch HEAD.

| Item | Value |
|---|---|
| Release commit | `cffbf866` |
| Medusa image | `bazarbee-prod-medusa:cffbf866-cleanup-invite` (contains vendor bundle from `014efdff`) |
| Nginx template | `services/hosted/nginx.conf.template` at `cffbf866` |
| Nginx backup | `/opt/bazarbee-production/nginx.conf.template.bak-cffbf866-20261214T172808Z` |
| Env backup | `/opt/bazarbee-production/.env.bak-chg110-111-20261214T172808Z` |

Checks after deploy:

- New medusa image serves `/seller/login` 200 (4350 bytes) with the boot shell text
  "Opening seller hub" and references `/seller/assets/index-7QuW284L.js`; that asset returns
  200 `application/javascript` (7.2 MB).
- `nginx -t` ok on the restarted proxy; proxy restarted so it loads the new template and
  resolves the recreated medusa-api container address (the CHG-100 post-deploy incident).
- Container restarts 0 across medusa-api, medusa-worker, experience-api, event-workers, proxy.
- Internal unauthenticated requests through the proxy receive 403 from the Cloudflare Access
  gate as expected; wrong-host requests return 404.

## Residual limitations

- The live seller **login page** was rendered successfully, but a real authenticated
  seller login/logout journey still needs seller credentials. Code review shows the
  seller SDK awaits `DELETE /auth/session` and then navigates to `/seller/login`; no
  admin-style `/ops/logout` handoff is required for the seller session.
- Seller shipment/return lists have no pagination yet.
- Short references are derived from UUID suffixes; the canonical ID remains copyable.
- A missing seller asset still returns `200 text/html`; `nosniff` and the boot fallback
  keep it from executing and make the failure recoverable.
- No production data change was made by this QC; production deployment is recorded above.
