# Hosted staging pilot deployment

This package deploys the bounded BuildKart staging pilot. It does not authorize production release.
PostgreSQL, Redis, NATS, Tryton, Medusa, worker metrics and the Experience API have no externally
published ports; only the internal `proxy` (nginx) is reachable from the edge. Strapi binds to VPS
loopback only so an administrator can use an SSH tunnel without exposing it publicly.

## Edge topology

As of 2026-11-21, `api-staging.pinakaplay.cloud` reaches the `proxy` through
the existing Cloudflare Tunnel; `app-staging.pinakaplay.cloud` reaches a separate
read-only Flutter static service on the tunnel network. The original Coolify
Traefik routes on :80/:443 and the original Flutter container remain for
rollback. See `docs/implementation/staging-tunnel-cutover-2026-11-21.md`
before changing either DNS record or closing origin ports. The `proxy` is
attached to both `coolify` and `tunnel`:

| Host | Variable | Purpose |
|---|---|---|
| `api-staging.pinakaplay.cloud` | `PUBLIC_API_HOSTNAME` | Customer API (privileged paths return `404`) |
| `ops-staging.pinakaplay.cloud` | `PUBLIC_OPS_HOSTNAME` | Operator API + `/ops` console (app RBAC) |

A Cloudflare Tunnel edge is **active on staging** (`docker-compose.cloudflared.yml`). It requires the
zone on Cloudflare, a token in `/etc/buildkart/secrets/cloudflared.env`, and the public hostname as
a proxied CNAME to `<tunnel-id>.cfargotunnel.com`. The staging operator hostname
`ops-staging.pinakaplay.cloud` is behind Cloudflare Access; the staging API and
Flutter hosts stay outside Access. Production's `ops.gobazarbee.com` has
separate release requirements; do not infer its readiness from this staging
tunnel. See `docs/architecture/cloudflare-access.md`.

The `proxy` always joins the `tunnel` network so a base-file `up` does not detach it. It also reads
`/etc/buildkart/secrets/edge.env` for `EDGE_SHARED_SECRET` and rejects ops-host requests that do not
carry Cloudflare's `X-Bazarbee-Edge` header. Create that file (mode 600) before `up`:

```sh
install -m 600 /dev/null /etc/buildkart/secrets/edge.env
printf 'EDGE_SHARED_SECRET=%s\n' "$(openssl rand -hex 24)" >> /etc/buildkart/secrets/edge.env
```

The same value must exist in the zone's `http_request_late_transform` rule for the ops host. Keep the
two in step; a missing or mismatched value returns `403` on the ops host.

The table above describes the staging API and operator hosts. The co-hosted
Next.js storefront also has its own `PUBLIC_APP_HOSTNAME`; do not confuse that
web route with `app-staging.pinakaplay.cloud`, which serves Flutter Web through
the separate static service. Production hostnames are not release-approved by
this staging deployment.

### Recreating services and the edge

Run hosted Compose commands from the governed active release under
`/opt/buildkart-releases/current/services/hosted`, not the operator's mutable `/opt/buildkart`
checkout. A stale compose file can silently omit persistent mounts even when the image and database
are correct.

Recreating `medusa-api` or `experience-api` gives the containers new IPs, and the `proxy` nginx keeps the
addresses it resolved at start-up. The result is **502 from the edge while every container reports
healthy**. Restart the proxy after such a release:

```sh
docker restart buildkart-hosted-pilot-proxy-1
```

Health checks alone will not catch this: check `/health` through the public hostname, not inside the
network.

After recreating `medusa-api`, verify both the named upload mount and every governed catalogue image:

```sh
python3 scripts/verify-catalogue-assets.py
```

The check fails unless the live container mounts `medusa_uploads`, the catalogue remains exactly
233 products / 500 SKUs, and all 233 thumbnail URLs return HTTP 200. Use `--skip-mount` only when
running the public-URL portion from a workstation without access to the Docker daemon.

## Operator / admin console

The operator hostname also serves the Mercur **admin** and **vendor** dashboards and the Medusa
admin/auth APIs, routed by nginx to `medusa-api`:

| Path | Surface |
|---|---|
| `/dashboard/` | Mercur admin dashboard (Medusa/Mercur operators) |
| `/dashboard/merchandising` | Merchandising — storefront composition: Banners and Storefront layouts (redirects here from the group root) |
| `/dashboard/editorial` | Editorial — the individual content types: Category presentation, Product editorial, Collection presentation, Help and articles |
| `/dashboard/content` | Native Editorial content workspace backed by private Strapi |
| `/dashboard/merchandising-presets` | Governed preset baseline compared with live Medusa records |
| `/seller/` | Mercur vendor (seller) dashboard |
| `/admin/*`, `/auth/*`, `/vendor/*`, `/static/*` | Medusa admin/auth/vendor APIs and uploads |

The customer hostname returns `404` for all of these. The dashboards are bundled into the backend
image at build time with the correct asset base — see `services/backend/Dockerfile`: the panels are
built with **npm/Node**, not turbo, because turbo runs scripts under Bun and the Mercur dashboard SDK
loads `medusa-config.ts` via `esbuild-register` + `require`, which Bun rejects (that made the panels
fall back to base `/` and 404 their assets).

The admin account is created on the host with the bundled Medusa CLI and stored at
`/etc/buildkart/secrets/admin-console.txt`:

```sh
docker compose -f docker-compose.hosted.yml exec -T medusa-api \
  /app/packages/api/node_modules/.bin/medusa user -e admin@buildkart.test -p '<password>'
```

Until Cloudflare Access is in place, the admin console is protected only by its own login over TLS.
Treat this as a pilot-only exposure.

The admin sidebar's **Merchandising** workspace provides one routine operator experience for commerce
and editorial work. Its overview links to native Medusa promotion, campaign and collection editors,
while nested **Editorial content** groups storefront layouts, banners, curated collections, category
editorial, product editorial, and help/articles. Operators explicitly save a draft in a Medusa drawer,
then publish or unpublish it through a separate confirmed action. **Preset review** compares the
governed staging baseline with live Medusa promotion and campaign IDs without creating a duplicate
write path. The dashboard browser never calls Strapi and never receives a Strapi token: the
authenticated Medusa admin route `/admin/buildkart/content` forwards allowlisted requests to the
private `cms` service. Strapi remains the editorial system of record; commerce remains authoritative
for products, price, inventory, sellers, orders, payments, credit, commissions, and payouts.

The customer app no longer hardcodes its hero/campaign banners or root category labels and icons.
`GET /v1/content/presentation?locale=<l>&channel=<b2c|b2b>` composes Medusa-owned root categories
with published Strapi `banner` and `category-editorial` records: labels, supporting text, an
allowlisted `iconKey`, banner imagery and a colour theme. Commerce category id, hierarchy and product
membership are never editorial. When CMS presentation is absent or unavailable the Experience API
returns the governed fallback seed, so the storefront keeps working. The current banners and root
categories are seeded into the CMS on bootstrap so an operator can edit them without a code change;
media upload remains deferred, so creative is referenced by an HTTPS URL (`externalImageUrl`) until an
approved DAM workflow exists. A banner's type is its placement and carries the channel
(`b2c.home.hero`, `b2c.category.banner`, `b2b.category.banner`); there is no separate audience field.
Category banners are banner records, not category attributes.

## ERP web client (Tryton / SAO)

The real Tryton web client (SAO) is served by trytond's built-in web server and routed through the
operator hostname under `/erp/`:

| Item | Value |
|---|---|
| URL | `https://ops-staging.pinakaplay.cloud/erp/` |
| Database | `buildkart_tryton` |
| Login | `admin` (password = `TRYTOND_ADMIN_PASSWORD` in `/etc/buildkart/secrets/tryton.env`) |

How it works:

- `services/tryton/Dockerfile` pins the official `tryton-sao-<version>.tgz` (matching the `trytond`
  series in `requirements.txt`) and installs its runtime `node_modules`.
- `trytond.conf` sets `[web] root = /opt/tryton/sao`, which makes trytond serve `index.html` and
  static assets in addition to JSON-RPC.
- `nginx.conf.template` routes only `/erp/` on the operator hostname to `tryton:8000` and strips the
  prefix. SAO posts to a **relative** `/rpc/` path, so `/erp/rpc/` maps onto trytond's root RPC
  endpoint. The customer hostname 404s `/erp/`.
- The host file `/etc/buildkart/trytond.conf` is bind-mounted over the image config, so it must also
  carry the `[web] root` line.

The ERP UI uses Tryton's own accounts (not the Medusa/Mercur logins) and stays behind the operator
hostname; Cloudflare Access is still deferred, so it is protected only by Tryton's login.

## B2B vs B2C

- The app's B2C and B2B shells are backed by **pilot roles** (`customer` vs `b2b_buyer` /
  `b2b_account_admin` / `b2b_approver`) and **one shared catalogue and seller set** — sellers are
  common to both channels.
- `POST /v1/carts` selects the channel from an explicit `channel` in the body when supplied, else
  from the caller's role, and echoes `channel` and `business_account_id`.
- Medusa's store API allows only **one sales channel per publishable key**, so the B2B/B2C
  distinction is carried as **cart metadata** (`channel`, `business_account_id`). Cart metadata
  propagates to the canonical order, so the marketplace admin can separate B2B from B2C on real
  orders.
- Two Medusa sales channels exist — **B2C Storefront** and **B2B Trade Portal** (all products linked)
  — ready for a stricter per-channel publishable-key split if that is later required.
- B2B-specific commerce (price lists, credit, approvals, MOQ/quantity tiers) is **not yet
  implemented** on the backend; the app's B2B procurement journeys are prototype-level. See CHG-020
  and `docs/architecture/production-readiness-gap-assessment.md`.

### B2B pricing model (staging)

The pricing model is in place and manageable from the admin console:

- **Customer group** `B2B Trade Customers` — the B2B pilot identities (`buyer.b2b01`,
  `buyer.b2b02`, `admin.b2b01`, `approver.b2b01`).
- **Price list** `B2B Trade Pricing` (type `sale`, status `active`) — 52 prices at 90% of list,
  scoped to the group through `rules.customer_group_id` (a price list is scoped to customer groups
  via rules in this Medusa version; there is no `/price-lists/{id}/customer-groups` route).

**Known gap:** the price list is **not yet applied to storefront/cart prices**. Mercur computes each
offer's `calculated_price` from the variant/offer price set and does not surface price-list prices in
its offer projection, so B2B buyers still see list prices. Closing this needs either Mercur pricing
support for price lists or an Experience API-side trade-price overlay resolved from the buyer's
customer group. Tracked as a follow-up.

## Required host files

Create these root-owned files on the VPS with mode `0600`:

- `/etc/buildkart/secrets/postgres.env`
- `/etc/buildkart/secrets/redis.env`
- `/etc/buildkart/secrets/nats.env`
- `/etc/buildkart/secrets/medusa.env`
- `/etc/buildkart/secrets/tryton.env`
- `/etc/buildkart/secrets/experience-api.env`
- `/etc/buildkart/secrets/cms.env`
- `/etc/buildkart/secrets/firebase-admin.json`  (only when enabling FCM)

Use `secrets/*.env.example` only as a field list. Never copy real values into Git.
Keep `FCM_DELIVERY_ENABLED=false` until template wording, tester consent and credentials pass review.
The base Compose file does not mount Firebase credentials. After approval:

```sh
docker compose -f docker-compose.hosted.yml -f docker-compose.fcm.yml up -d event-workers
```

After FCM has been enabled, include `-f docker-compose.fcm.yml` in **every** later Compose operation
that can recreate `experience-api`, `event-workers`, `proxy`, or their dependencies. Running those
operations with only the base file removes the credential mount while the enabled runtime correctly
fails closed.

## Bring-up

Provide the two hostnames (for example in a `.env` next to this file) and start the stack:

```sh
cd services/hosted
export PUBLIC_API_HOSTNAME=api-staging.example.com
export PUBLIC_OPS_HOSTNAME=ops-staging.example.com
docker compose -f docker-compose.hosted.yml config
docker compose -f docker-compose.hosted.yml build
docker compose -f docker-compose.hosted.yml up -d postgres redis nats
docker compose -f docker-compose.hosted.yml up medusa-migrate
docker compose -f docker-compose.hosted.yml up -d
docker compose -f docker-compose.hosted.yml ps
```

Traefik discovers the `proxy` by label and issues certificates automatically. Verify TLS, then verify
that the **customer** hostname returns `404` for `/metrics`, `/ops`, `/v1/admin/*`, `/v1/ops/*`,
payment simulation and shipment advancement, while the operator hostname reaches them.

## Editorial CMS (Strapi v5)

The `cms` service builds `buildkart-hosted-pilot-cms` from `services/cms`, reads its environment from
`/etc/buildkart/secrets/cms.env` (template at `services/hosted/secrets/cms.env.example`), and uses
the `buildkart_cms` database created by `postgres-init`.

It joins the **private** application network plus a dedicated `cms_admin` bridge required for Docker
to realize the `127.0.0.1:1337` binding. No other application or public proxy service joins that
bridge. The binding is used only for SSH-tunnel administration.
Exposing the Strapi admin at the edge requires the deferred access layer (Cloudflare Access plus
operator RBAC hardening), so it is not reachable from the public hostnames today.

```sh
# Bring it up after the datastores
docker compose -f docker-compose.hosted.yml up -d --build cms
docker compose -f docker-compose.hosted.yml logs -f cms
```

Initial staging administration and adapter setup:

1. From an administrator workstation, tunnel the VPS loopback binding:

   ```sh
   ssh -L 1337:127.0.0.1:1337 <vps-user>@<vps-host>
   ```

2. Open `http://127.0.0.1:1337/admin`, create the first Strapi administrator and create a read-only
   API token with `find`/`findOne` access to the six editorial content types. Do not grant create,
   update, delete, publish, upload or admin permissions to this token.
3. Put the token in `/etc/buildkart/secrets/experience-api.env` as `CMS_API_TOKEN`. Put the same
   random `CMS_WEBHOOK_SECRET` in both `experience-api.env` and `cms.env`.
4. Generate a separate random `CMS_OPERATOR_SECRET` and put the same value in `medusa.env` and
   `cms.env`. This authenticates only Medusa's private CMS facade and must not be reused as the
   Content API token, webhook secret, JWT secret, or cookie secret.
5. Recreate the services so they read the secret-managed values:

   ```sh
   docker compose -f docker-compose.hosted.yml up -d --build cms experience-api medusa-api
   ```

6. Open `https://ops-staging.pinakaplay.cloud/dashboard/content` with a Mercur administrator. Save a
   draft, verify that the live API is unchanged, publish it, and then unpublish it to verify omission:

   ```sh
   curl -fsS 'https://api-staging.pinakaplay.cloud/v1/content/app-shell?locale=en-IN&channel=b2c'
   docker compose -f docker-compose.hosted.yml logs --since=10m cms experience-api
   ```

The adapter requests `status=published`, validates and maps only editorial fields, persists a
last-valid projection in `buildkart_experience`, and never sends the Strapi token to a client.
Publish/unpublish notifications are timestamped HMAC-SHA256 messages sent directly across the
private network. `/v1/internal/*` is hard-blocked by nginx on both public hostnames. CMS media is
read through `/v1/content/media/{fileName}`, so the private CMS origin is not disclosed.

Editorial content only: no price, stock, seller, order, payment or credit data is stored here, and
the CMS never reaches the commerce, marketplace or ERP databases.

## Post-deploy acceptance gate

Run the automated hosted acceptance checklist against the deployed staging endpoint before any
tester wave:

```sh
cd services/experience-api
EXPERIENCE_BASE_URL=https://api-staging.example.com bun run test:acceptance
```

It verifies: reachable health with a connected identity store and simulated payment; unknown identity
`403`; server-owned customer context; privileged routes denied to customers and allowed to an
operator; owner-scoped notification inbox; device registration/removal; logout revocation; and that
the deployment still reports `production_release_authorized: false`. It fails closed on any miss.

## Seed data (staging demo)

Two helper scripts run against the deployed API and are safe to re-run:

```sh
# Create orders through the real checkout flow (cart -> line -> address -> shipping -> complete)
# usage: bun seed-orders.ts <count> <customerEmail> <sellerName>
bun services/hosted/scripts/seed-orders.ts 20 rsoni001@gmail.com "BuildMaster Supplies"

# Create six operational examples through the real APIs: booked, in-transit,
# delivery-failed, return-requested, return-approved and return-rejected.
# The script refuses hosts whose names do not contain "staging".
bun services/hosted/scripts/seed-delivery-return-lifecycles.ts \
  rsoni001@gmail.com "BuildMaster Supplies"

# Sync offer SKUs to Tryton and create ERP reservations for the seeded carts
bun services/hosted/scripts/populate-tryton.ts carts.json
```

`seed-orders.ts` authenticates as a pilot customer (OTP `123456`), so orders are canonical and
allocated to the chosen seller. To vary history, the operator can backdate `order.created_at` and
`order_summary.created_at` (staging dummy data only).

`seed-delivery-return-lifecycles.ts` additionally waits for allocation-driven shipment booking,
uses seller-scoped status updates, records delivery proof and quantities, initiates returns as the
customer, and records requested/approved/rejected admin states. Approval remains workflow evidence
only: no refund, Medusa money mutation or Tryton stock movement occurs.

### Allocation event producer

Mercur publishes `marketplace-allocation.created` from its worker. The subscriber reads the
documented `order_group.created` event, resolves the completed cart and seller orders, and emits one
deterministic allocation per seller order to the `marketplace-allocation.created.v1` JetStream
subject. `order.confirmed` is not a booking trigger.

The worker needs `NATS_URL` and the NATS credentials (compose loads `nats.env` into `medusa-worker`).
If publication failed during a rollout, repair specific order groups through the same idempotent
producer:

```sh
docker compose -f docker-compose.hosted.yml exec -T \
  -e REPAIR_ORDER_GROUP_IDS=og_...,og_... \
  medusa-worker npm run repair:marketplace-allocations
```

The repair script refuses to run outside `BUILDKART_ENVIRONMENT=staging`.

## Marketplace merchandising (CHG-029 / CHG-030)

Governed staging merchandising data: curated collections, campaigns, marketplace-funded promotions
and the engine-verified offer lab. Idempotent, staging-only, and blocked outside
`BUILDKART_ENVIRONMENT=staging` (which the backend image already sets). It never links a promotion
to a seller.

Run after migrations and the catalog seed. The `medusa-api` container's working directory is
`/app/packages/api`, so the package scripts run directly:

```sh
# Apply (safe to re-run; creates or updates in place)
docker compose -f docker-compose.hosted.yml exec -T medusa-api \
  npm run configure:staging-merchandising

# Verify against the deployed database
docker compose -f docker-compose.hosted.yml exec -T medusa-api \
  npm run test:merchandising-engine
docker compose -f docker-compose.hosted.yml exec -T medusa-api \
  npm run test:merchandising-offers
```

`test:staging-merchandising` is a repo-time check only: it compares the declarations against the
reviewed fixtures under `client-projects/`, which are not copied into the image. Run it from a
checkout, not inside the container.

Read-only operator surfaces, both on the `/dashboard/` console and the ops hostname:

| Path | Content |
|---|---|
| `/admin/buildkart/merchandising-presets` | collections, promotions, campaigns, campaign content |
| `/admin/buildkart/merchandising-offers` | offer lab with mechanic, trigger and enforced condition |

> **Live-pilot behaviour.** Every seeded offer is code-triggered, so nothing is discounted until a
> tester applies a code. Switching any offer to `automatic` makes it apply to real pilot carts
> immediately, not only to test data.

> **Discount ceiling.** The ceiling is enforced per promotion, so the seeded set is arranged so the
> worst case cannot exceed it: at most one order-wide percentage offer, distinct categories for
> line-item offers, and order rate + largest line rate <= the ceiling. Fixed-amount and buyget
> offers are bounded by the line amount and the free unit quantity rather than by a rate.
> `assertOfferInvariants` and contract validation both fail if that arrangement is broken.

## Browser web app (staging)

The same Flutter customer app is published as a staging web app so testers can use BuildKart from a
browser without installing the APK. It reuses the hosted Experience API and the same allowlist-only
simulated-OTP login, so no separate account or secret is introduced.

| Item | Value |
|---|---|
| Hosting | Firebase Hosting site `buildkart-staging` |
| URL | `https://buildkart-staging.web.app` |
| Config | `firebase.json` + `.firebaserc` at the repo root |

Build and deploy (config lives at the repo root, so run from there):

```sh
cd apps/prototype_app
flutter build web --release \
  --dart-define=BUILDKART_ENVIRONMENT=staging \
  --dart-define=EXPERIENCE_API_BASE_URL=https://api-staging.pinakaplay.cloud \
  --dart-define=MEDUSA_BASE_URL=https://api-staging.pinakaplay.cloud
cd ../..
firebase deploy --only hosting --project buildkart-staging
```

Notes: the Experience API already allows the browser origin (`access-control-allow-origin: *`) and
answers CORS preflight. Web invoice download triggers a client-side file download instead of the
native temporary-file path. Browser push notifications are out of scope for this increment, and the
deployment remains staging-only (`test_data: true`, no production release).

## Backups

Install `age`, place the backup recipient in `/etc/buildkart/backup-age-recipient`, and run
`scripts/backup-postgres.sh` from a root-owned timer. A backup is not accepted until
`scripts/restore-proof.sh` succeeds against a throwaway database. The encrypted set includes
`buildkart`, `buildkart_experience`, `bazarbee_workspace`, `buildkart_tryton`, and the editorial
`buildkart_cms` database. The script runs under `bash` with `pipefail`, because a failed `pg_dump`
would otherwise still exit 0 through `age` and leave a small, valid-looking encrypted file.
