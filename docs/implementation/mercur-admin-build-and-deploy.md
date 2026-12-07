# Building and deploying the admin console

**Scope:** `services/backend` (Medusa + Mercur admin + seller panel).
**Why this file exists:** the admin bundle was deployed by `docker cp` into a running container for
weeks. A container recreate silently reverted it, and the next rebuild shipped a bundle that could
not log in. Both failures came from build arguments that were tribal knowledge. They are recorded
here.

## 1. Build

```bash
cd services/backend
docker build -t bazarbee-prod-medusa:<tag> \
  --build-arg BUILDKART_ENVIRONMENT=production \
  --build-arg PAYMENT_ADAPTER_MODE=cod \
  --build-arg ALLOW_COD_ONLY_PRODUCTION=true \
  --build-arg MERCUR_BACKEND_URL=https://ops.gobazarbee.com \
  .
```

### Why each argument matters

| Argument | Value | What breaks otherwise |
|---|---|---|
| `MERCUR_BACKEND_URL` | **`https://ops.gobazarbee.com`** | The panel calls this origin for `/auth` and `/admin`. `api.gobazarbee.com` only serves `/v1/*`; nginx returns 404 for `/auth` and `/admin` there, and a cross-origin 404 surfaces in the browser as **"Failed to fetch"** on login. |
| `PAYMENT_ADAPTER_MODE` | `cod` | `provider` requires `RAZORPAY_KEY_ID`/`_SECRET` **at build time** and fails the `@acme/api` step. Production is COD-only. The runtime mode is set separately by compose. |
| `ALLOW_COD_ONLY_PRODUCTION` | `true` | The payment runtime guard refuses a COD-only production build without it. |
| `BUILDKART_ENVIRONMENT` | `production` | Defaults to `staging`; affects runtime guards baked at build time. |

The Dockerfile runs **four** patch scripts before compiling:

- `scripts/patch-mercur-admin.mjs` — order-list customer fallback, minor-unit money formatting, COD capture guard
- `scripts/patch-mercur-order-search.mjs` — order search
- `scripts/patch-mercur-order-groups-payments.mjs` — the orders-list payment badge (Mercur reads it from `orders.cart.payment_collection`, which cart-less orders do not have)
- `scripts/patch-mercur-error-page.mjs` — the route error page prints the status and the underlying message, with a retry

Each fails the build loudly if its anchor is gone, so a Mercur upgrade cannot quietly ship an
unpatched console.

## Vocabulary

One word per thing, so a screen, a menu item and a report cannot disagree:

| Term | Means | Where |
|------|-------|-------|
| **Sellers** | the shops that list products | nav (was "Stores"), orders column (relabelled via `src/i18n/en.json`) |
| **Finance** | the navigation section holding money in and money out | nav |
| **COD collections** | cash taken at the door | Finance → COD collections |
| **Settlements** | statements that explain a COD period; a record, not a payment | Finance → Settlements |
| **Payouts** | money actually moved to a seller | not run from this console |

`apps/admin/src/_navigation.ts` carries the same table next to the labels it governs.

## Storefront content you can change without a deploy

| What | Where |
|------|-------|
| Job chips under "Start with the job" | **Merchandising -> Job prompts** (label, aisle, hint, search words, order, shown) |
| Product rails (Flash Deals, Best Sellers, ...) | **Merchandising -> Storefront layouts** |
| Banners and category tiles | **Merchandising -> Banners**, **Editorial -> Category presentation** |

Job prompts are validated on save against the live aisle list: an unknown aisle, an aisle with no
stock, a duplicate aisle or an over-long label is refused with the reason, because the storefront
falls back to the whole catalogue on an unknown slug — a bad chip would look like it works. The
storefront picks a saved change up within a minute (`revalidate: 60`); the Experience API serves the
list on `/v1/content/presentation`, with the code defaults in
`apps/web/lib/discovery.ts` as the fallback when nothing is saved.

## Access-lifecycle QC

The removal and re-hire paths are exercised against a real disposable operator, not a mock:

```bash
bun run ops:offboard-qc  qc.lifecycle.<date>@bazarbee.test   # creates, then removes
bun run ops:reinstate-qc qc.lifecycle.<date>@bazarbee.test   # same three steps the button does
bun run ops:qc-cleanup   qc.lifecycle.<date>@bazarbee.test   # deletes every trace
```

Run them inside the experience-api container, where the Cloudflare and database credentials
already live. `ops-qc-cleanup` removes the directory row, its audit records, the Access group
membership and any Mercur invites — without it the directory slowly fills with test people, which
is exactly the "access you cannot see" problem the staff directory exists to prevent.

`apps/admin/vite.config.ts` splits vendor code (react, router, query, the UI kit, icons, radix) into
their own cacheable chunks; the entry chunk is 6.2 MB (1.44 MB gzip) instead of 6.9 MB (1.64 MB).

Skipping them is not a build error. It produces a console that shows `₹178,145.00` instead of
`₹1,781.45` and `-` instead of customer emails. **A local `npm run build --workspace @acme/admin` is
not equivalent** — it also fails to register SPA routes, so `/dashboard/login` 404s.

## 2. Deploy

```bash
cd /opt/bazarbee-production
cp -p .env .env.bak-medusa-$(date -u +%Y%m%dT%H%M%SZ)
sed -i 's|^PROD_MEDUSA_IMAGE=.*|PROD_MEDUSA_IMAGE=bazarbee-prod-medusa:<tag>|' .env
docker compose -f docker-compose.production.yml up -d --no-deps medusa-api medusa-worker
```

Both services share `PROD_MEDUSA_IMAGE`; recreate them together so they do not drift.

The seller panel is built into the same image. Rebuilding it changes its asset hash — it is not a
separate release, and `index-*.js` in `/app/apps/vendor/dist/assets` will differ after each build.

## 3. Verify

```bash
# 1. login page renders (not the SPA's own 404)
curl -s https://ops.gobazarbee.com/dashboard/login -o /dev/null -w '%{http_code}\n'   # 302 behind CF

# 2. same-origin auth answers (through the origin, with the edge header)
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://172.16.7.13:8080/auth/user/emailpass \
  -H 'Host: ops.gobazarbee.com' -H "X-Bazarbee-Edge: $EDGE" \
  -H 'content-type: application/json' \
  --data '{"email":"<admin>","password":"<password>"}'          # expect 200
```

Then, in a browser, log in: the console must land on `/dashboard/orders` with:
- order totals in rupees (`₹1,781.45`, not `₹178,145.00`)
- customer emails in the Customer column, not `-`
- `Settings → Users` rendering, with the "Operator access" notice
- the Payment column agreeing with the order page (both say Captured, not "Not paid")
- the "Getting started" card above the table, and the same page at 390px with no sideways page scroll
- opening `/dashboard/orders/<not-an-id>` showing the 404 **and the reason**, with Try again
- `Ctrl/⌘K` opening the record search (orders, products, customers), not just page navigation
- Order channels → **Unfulfilled** and **COD pending** views showing only the orders that qualify
- an order page offering **Store**, and the orders list counting a store for it once chosen

## 4. Rollback

```bash
sed -i 's|^PROD_MEDUSA_IMAGE=.*|PROD_MEDUSA_IMAGE=<previous tag>|' /opt/bazarbee-production/.env
docker compose -f docker-compose.production.yml up -d --no-deps medusa-api medusa-worker
```

Do **not** roll back by copying a `dist/` into the container. That is the pattern this file exists to
retire: the copy is invisible to the image, dies on the next recreate, and the failure looks like a
mystery regression weeks later.

## 5. Known coupling

`medusa-api` and `medusa-worker` share one image tag. `experience-api` and `event-workers` share
another (`PROD_EXPERIENCE_IMAGE`). After any recreate, check all four:

```bash
docker ps --format '{{.Names}}\t{{.Image}}\t{{.Status}}' | grep -E 'medusa|experience'
```
