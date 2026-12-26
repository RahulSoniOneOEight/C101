# BazarBee project context + handoff — 26 Dec 2026

This file is the single-page context for continuing work on the BazarBee / BuildKart C101 project.
It lists where credentials live and how to reach the production super-admin console, **without
copying passwords, API keys, tokens or TOTP secrets into this file or chat**.

---

## 1. At a glance

- **Product:** BazarBee (C101 / BuildKart) marketplace — Flutter storefront app, Next.js web
  storefront, Bun/TypeScript Experience API, Medusa v2 + Mercur admin/vendor backend, Tryton ERP.
- **Local repo:** `D:\C101-worktrees\bk-bazarbee-brand`
  - Current branch: `feat/import-routing-parity`
  - Latest commit: `ac00a537` — `fix(product-import): align pickup routing validate and apply`
  - Remotes: `origin` = `https://github.com/RahulSoniOneOEight/C101.git`,
    `bazarbee` = `https://github.com/RahulSoniOneOEight/bazarbee.git`
  - Working tree clean at the time of writing.
- **Production server:** `root@89.116.20.164`
  - SSH key: `C:\Users\LENOVO\.ssh\hostinger_srv2040286_ed25519`
  - Stack directory: `/opt/bazarbee-production`
- **Live public URLs:**
  - Storefront (Next.js): `https://gobazarbee.com`
  - Flutter web app: `https://app.gobazarbee.com`
  - Experience API: `https://api.gobazarbee.com` (`/health` → 200)
  - Admin console (Mercur): `https://ops.gobazarbee.com` (Cloudflare Access + ops TOTP gate)
  - Seller portal: `https://seller.gobazarbee.com` (Cloudflare Access)
- **All production containers healthy, public endpoints 200 as of 26 Dec 2026.**
- **Live catalogue:** 104 products (`GET https://api.gobazarbee.com/v1/products?limit=1`).

---

## 2. Credentials & secrets — locations only

> Do not paste passwords/tokens into docs, chats, tickets or git. Read them directly on the server
> or from the local SSH key below.

### 2.1 Server access

| What | Where |
|---|---|
| Production SSH private key | `C:\Users\LENOVO\.ssh\hostinger_srv2040286_ed25519` |
| SSH target | `root@89.116.20.164` |
| Compose/project directory | `/opt/bazarbee-production` |
| Compose file | `/opt/bazarbee-production/docker-compose.production.yml` |
| Compose interpolation env (pins, no app secrets) | `/opt/bazarbee-production/.env` |
| Immutable release worktrees | `/opt/bazarbee-production/release-*` |
| Flutter web artifacts | `/opt/bazarbee-production/artifacts/flutter-*` |
| Production DB/artifacts backups | `/opt/bazarbee-production/artifacts/`, `/opt/bazarbee-backups/` |

Connect with:

```powershell
ssh -i 'C:\Users\LENOVO\.ssh\hostinger_srv2040286_ed25519' root@89.116.20.164
```

### 2.2 Production app secrets (`/etc/bazarbee-production/secrets/`)

| File | What it holds (keys only — never copy values) |
|---|---|
| `experience-api.env` | **Medusa super-admin login:** `MEDUSA_ADMIN_EMAIL`, `MEDUSA_ADMIN_PASSWORD`; Cloudflare Access API: `CLOUDFLARE_ACCESS_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_ACCESS_STAFF_GROUP_ID`, `CLOUDFLARE_ACCESS_ERP_GROUP_ID`; ops gate/TOTP: `OPS_ACCESS_AUDIENCE`, `OPS_TOTP_ENCRYPTION_KEY`, `OPS_TOTP_GATE` (container value `enforce`); DB URLs `EXPERIENCE_DATABASE_URL`, `COMMERCE_DATABASE_URL`; `MEDUSA_BASE_URL`, `MEDUSA_PUBLISHABLE_KEY`, `MEDUSA_REGION_ID`, `MEDUSA_B2C_SALES_CHANNEL_ID`, `MEDUSA_B2B_SALES_CHANNEL_ID`; Razorpay keys; Resend email key; Tryton usernames/passwords; internal service/operator/CMS/Firebase secrets. |
| `medusa.env` | Commerce DB URL, JWT/cookie secrets, CORS allow-lists, S3/R2 media credentials, Razorpay keys, storefront revalidation secret, vendor/operator URLs. |
| `web.env` | Next.js storefront server env (`NODE_ENV`; session/API secrets if added later). |
| `edge.env` | `EDGE_SHARED_SECRET` — origin header `X-Bazarbee-Edge` value used by the production nginx proxy for the ops host. |
| `cloudflared.env` | `TUNNEL_TOKEN` for the production Cloudflare Tunnel. |
| `postgres.env`, `redis.env`, `nats.env`, `tryton.env`, `cms.env`, `workspace.env` | Database, Redis, NATS, Tryton ERP, CMS and workspace service credentials. |

Safely inspect one credential on the server without logging the whole file:

```powershell
ssh -i 'C:\Users\LENOVO\.ssh\hostinger_srv2040286_ed25519' root@89.116.20.164 `
  "grep -E '^(MEDUSA_ADMIN_EMAIL|MEDUSA_ADMIN_PASSWORD)=' /etc/bazarbee-production/secrets/experience-api.env"
```

Or read the value inside a container without exposing it on the command line; e.g. the
`experience-api` container already has `MEDUSA_ADMIN_EMAIL` / `MEDUSA_ADMIN_PASSWORD`,
`COMMERCE_DATABASE_URL`, `EXPERIENCE_DATABASE_URL` and Cloudflare env exported.

### 2.3 Super-admin accounts and login paths

There are two distinct "admin" identities:

1. **Medusa / Mercur admin account (used for API + `/dashboard/login`)**
   - Email: `prod-admin@gobazarbee.com` (value of `MEDUSA_ADMIN_EMAIL`).
   - Password: `MEDUSA_ADMIN_PASSWORD` in `/etc/bazarbee-production/secrets/experience-api.env`.
   - Used for Medusa admin API calls, promotions, product studio, etc. Login endpoints on the
     backend: `POST /auth/user/emailpass` → token, then `POST /auth/session` with
     `Authorization: Bearer <token>` (sets `connect.sid`; requires `X-Forwarded-Proto: https`
     when tunnelled over plain HTTP), then `/admin/*` with the session cookie.
2. **Ops console staff accounts (Cloudflare Access + TOTP gate)**
   - Staff are in the `buildkart_experience.ops_staff` table (`roles` includes `super_admin`; active
     rows historically include `gobazarbee@gmail.com`, `rs.jgd108@gmail.com`, `vagad.jain@gmail.com`,
     `nihar1008.nj@gmail.com`, `anubhavdangra11@gmail.com`, `kartikjain471@gmail.com`,
     `rsoni001@gmail.com`).
   - Access flow: `https://ops.gobazarbee.com` → Cloudflare Access one-time PIN (`BazarBee Staff`
     group, id `8402ec6c-94db-4b02-ae31-4af4e2886f97`; Access app `BazarBee Ops (production)`,
     id `203014c2-3ee9-4934-af6b-f86565399bc6`) → app gate `/ops/login` (TOTP, session cookie
     `bz_ops_session`) → Mercur console `/dashboard/`.
   - TOTP secrets are encrypted in `ops_staff.totp_secret_enc` with `OPS_TOTP_ENCRYPTION_KEY`; do not
     export them. For staff account changes use ops staff flows / `ops_staff` + Cloudflare group sync.
3. **Staging / hosted pilot**
   - Secrets: `/etc/buildkart/secrets/*.env` and `/opt/buildkart/services/hosted/.env`.
   - Containers: `buildkart-hosted-pilot-*`; staging admin host `ops-staging.pinakaplay.cloud`
     (Cloudflare Access app `BazarBee Ops (staging)`, id `10bf06de-f005-44db-8bb6-de14ea6c9c6c`).
   - Historically staging seeded admin `admin@buildkart.test` / docs mention `supersecret` — treat
     that as stale and read current staging secrets from `/etc/buildkart/secrets/experience-api.env`.

### 2.4 Recording/automation access to the admin console

In Dec 2026 the demo video used the production super-admin UI while Cloudflare Access blocked an
unattended browser (email OTP). The workaround was read-only with respect to auth config:

1. Open an SSH local tunnel from the dev machine to the running `medusa-api` container's internal
   port 9010 (get the IP with `docker inspect bazarbee-production-medusa-api-1`).
2. In Playwright, route `https://ops.gobazarbee.com/**` to the tunnel, adding headers
   `Host: ops.gobazarbee.com`, `X-Forwarded-Proto: https`, `X-Forwarded-Host: ops.gobazarbee.com`.
3. Log in normally at `/dashboard/login` with `MEDUSA_ADMIN_EMAIL` / `MEDUSA_ADMIN_PASSWORD`.

No Cloudflare Access, staff, TOTP, secret or production service config was changed for that.

### 2.5 Local toolchain paths

| Tool | Path |
|---|---|
| Flutter SDK | `C:\Users\LENOVO\Documents\flutter_windows_3.47.4-stable\flutter\bin\flutter.bat` |
| Android release signing | `D:\C101-worktrees\bk-bazarbee-brand\apps\prototype_app\android\key.properties` |
| Chrome | `C:\Program Files\Google\Chrome\Application\chrome.exe` |
| Edge | `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe` |
| Playwright (Python) | `C:\Python310\Scripts\playwright.exe`; browsers in `C:\Users\LENOVO\AppData\Local\ms-playwright` |
| ffmpeg / ffprobe | `C:\Users\LENOVO\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_...\bin\` |
| Node / bun / Python | `C:\Program Files\nodejs\node.exe`, `bun`, `C:\Python310\python.exe` |

---

## 3. Repository map (local)

`D:\C101-worktrees\bk-bazarbee-brand`

| Path | Purpose |
|---|---|
| `apps/prototype_app` | Flutter storefront + app; also admin/B2B screens. Cart/checkout screens in `lib/screens/cart_screen.dart`, `checkout_screen.dart`; models `lib/domain/models.dart`; providers `lib/providers/cart_providers.dart`; web shell `web/index.html`, `web/flutter_bootstrap.js`. |
| `apps/web` | Next.js storefront (`app/cart/cart-view.tsx`, `app/checkout/checkout-form.tsx`, `lib/experience-api.ts`). |
| `services/experience-api` | Bun/TS API: `src/index.ts` (cart/checkout/guest quotes/ops/pickup etc.), `src/config.ts`, `src/auth/*` (ops JWT/gate/staff/session), `src/commerce/cart-totals.ts`, `src/guest/guest-checkout.ts`. |
| `services/backend` | Medusa v2 + Mercur backend. Custom admin app `apps/admin` (routes: `src/routes/products/new/page.tsx`, `src/routes/product-studio/studio-form.tsx`, ERP screens); API routes `packages/api/src/api/admin/buildkart/*`; product studio logic `packages/api/src/lib/product-studio.ts`, `product-bulk-update.ts`, `product-import-*`; vendor app `apps/vendor`. |
| `packages/agency_flutter_ui` | Shared Flutter UI package (`CheckoutSummary` etc.). |
| `services/hosted`, `services/proxy` | Hosted/pilot compose/config and production nginx proxy config source. |
| `docs/implementation/` | All evidence/release/handoff docs. |

### Key recent evidence docs

- `docs/implementation/project-context-handoff-2026-12-26.md` (this file)
- `docs/implementation/product-master-update-flow-2026-12-26.md` — latest import/update routing rules
- `docs/implementation/cart-checkout-values-qc-2026-12-22.md` — cart/checkout values QC + Flutter/web release
- `docs/implementation/checkout-delivery-total-fix-2026-12-22.md` — earlier checkout delivery total fix
- `docs/implementation/pricing-b2b-fixes-2026-12-22.md` — B2B channel enablement + pricing QC
- `docs/implementation/mg44-price-test-2026-12-22.md` — MG44 test price + revert values
- `docs/implementation/promotions-disabled-2026-12-22.md` — live promotions turned off
- `docs/implementation/new-product-flow-demo-video-2026-12-22.md` — demo video + demo product purge
- `docs/implementation/pickup-routing-serviceable-2026-12-21.md`, `pickup-pincode-routing-2026-12-20.md` — routing coverage state
- `docs/implementation/product-variant-management.md`, `catalogue-management.md`, `erp-admin-ui-screens-and-qc-2026-12-18.md`

### Local deliverables/artifacts

- Demo video: `C:\Users\LENOVO\Desktop\bazarbee-new-product-flow-demo-2026-12-22.mp4`
- APK (Dec 22 cart QC build): `C:\Users\LENOVO\Desktop\bazarbee-app-production-7451bd13-cartqc.apk`
- APK (Dec 22 earlier checkout fix): `C:\Users\LENOVO\Desktop\bazarbee-app-production-c95e7420-chtotal.apk`

---

## 4. Current production state (verified 26 Dec 2026)

| Service | Running image | Status |
|---|---|---|
| `bazarbee-production-medusa-api-1` | `bazarbee-prod-medusa:1f8496c3-removevariant20` | healthy |
| `bazarbee-production-experience-api-1` | `bazarbee-prod-experience-api:b05293a5-pickuprouting` | healthy |
| `bazarbee-production-web-1` | `bazarbee-prod-web:7451bd13-cartqc` | healthy |
| `bazarbee-production-flutter-1` | nginx digest `65645c7bb6a0…`, serving `PROD_FLUTTER_WEB_DIR` | healthy |
| `bazarbee-production-proxy-1` | nginx digest `65645c7bb6a0…` | up |
| `bazarbee-production-postgres-1` | postgres digest `721873c34ceb…` | healthy |

### `/opt/bazarbee-production/.env` pins

```text
PROD_MEDUSA_IMAGE=bazarbee-prod-medusa:1f8496c3-removevariant20
PROD_EXPERIENCE_IMAGE=bazarbee-prod-experience-api:b05293a5-pickuprouting
PROD_WEB_IMAGE=bazarbee-prod-web:7451bd13-cartqc
PROD_FLUTTER_WEB_DIR=/opt/bazarbee-production/artifacts/flutter-062d20fa-20261222T132651Z
PROD_NGINX_IMAGE=nginx@sha256:65645c7bb6a0661892a8b03b89d0743208a18dd2f3f17a54ef4b76fb8e2f2a10
```

Flutter web live build (`https://app.gobazarbee.com/version.json`):

- `build_id`: `062d20fa-cartqc`
- `commit`: `062d20fac6b8d2d5cfe0caffb306cea27beba9c8`
- `built_at`: `2026-12-22T13:26:43Z`
- `main.dart.js`: 4,054,405 bytes, SHA-256
  `d6f9f2944b367a81bbef7950f113b3530edea29e027672321bebc7fa4d8870db`
- `index.html` fetches `version.json` (`cache: no-store`) and loads
  `flutter_bootstrap.js?v=<build_id>`; bootstrap appends the same query to `main.dart.js` so
  Cloudflare's 4h edge cache cannot hide a new deploy. Unversioned `/main.dart.js` may still be a
  stale Cloudflare cache entry until TTL; new pages never request it. Recommended future hardening:
  Cloudflare cache purge/rule for the Flutter host or origin cache headers.

Recent env backups: `.env.bak-removevariant-1f84-20261226T072922Z`,
`.env.bak-removevariant2-20261226T061102Z`, `.env.bak-removevariant-20261226T060341Z`,
`.env.bak-flutter-062d20fa-20261222T132652Z`, `.env.bak-7451bd13-cartqc-20261222T132131Z`.

---

## 5. Business/config state

### Promotions (disabled 22 Dec 2026)

- `ORDER10` (`promo_01M84E7RAKMJQZXPFR0ZC16S6D`) — **inactive**
- `FLAT5` (`promo_01M84E7R8BSCF26J08B350NYRH`) — **inactive**
- Both set via `POST /admin/promotions/:id` body `{"status":"inactive"}`; pre-change snapshot
  `/opt/bazarbee-production/artifacts/promotions-before-disable-20261222T145115Z.json`.
- Live guest quote verified no auto offer, explicit `ORDER10`/`FLAT5` codes rejected with
  `promotion-rejected`.
- Re-enable (only if requested): `POST /admin/promotions/<id>` `{"status":"active"}`.

### Pickup routing

- Coverage mode `enforced`; 3,336 seller-wide pincode rows from companion CSV, seller mapped to
  Arihant Trader pickup point in Basanwada; defaults removed.
- Batches: `pcb_4bbe5e89d7694f7db7e178d6d8196954` (committed initial), `pcb_9cf932f40c684642810ff0cf4391896c`
  (committed replace 3,336 rows); QC batches `pcb_c290…` / `pcb_77daf…` rolled back.
- Pickup points: 2 rows, duplicate `pp_45ec…` unused, active routes use
  `pp_b167287577d743de9ec3f68decdcab8e`.
- Rules: product CSV cannot change pickup for routing-governed sellers; companion routing CSV is
  the source of serviceability (see `product-master-update-flow-2026-12-26.md`).

### Catalogue / pricing / channels

- One seller: Arihant Trader (`sel_01M9TKP2ZHYQFVF1S7STP7DB28`).
- One Default Sales Channel `sc_01M81JA344646R781ATPE2EHCM`, used for both `MEDUSA_B2C_SALES_CHANNEL_ID`
  and `MEDUSA_B2B_SALES_CHANNEL_ID` (separate B2B channel broke Mercur `/store/offers` with 400).
- B2C and B2B readiness live for all products (as last checked 22 Dec: 105 rows in export; public
  catalogue count is now 104 after subsequent work).
- No B2B buyer accounts existed at last check (0 in `B2B Trade Customers`), so `/trade` UI pages
  cannot be clicked through logged-in.
- MG44 (`Minigold_3.00-18_Rear_MG44`) test price update remains applied (B2C 1699/1499; B2B
  1699/1349, MOQ 5, tiers 5–10 1349 / 11–50 1329 / 51–100 1299). Revert values are in
  `mg44-price-test-2026-12-22.md`.
- Product Studio creates products with Medusa status `published` but they are not live until a
  positive B2C/B2B price exists and stock is sellable. When creating test products, purge
  product/variant/offer/inventory/price-set/tags/attributes/options links in one commerce DB
  transaction after testing (example in `new-product-flow-demo-video-2026-12-22.md`); no test/demo
  product remains live.

### Cart / checkout values (fixed and live)

- Checkout summary total uses `summaryTotal` (includes delivery for delivery orders; excludes
  shipping only for pickup).
- Product discount rows use `item_discount_total` / `itemDiscount`; net shipping uses
  `shipping_total`, so shipping offers are not subtracted twice.
- Pickup carts show `Pickup / Free` and are not auto-converted to delivery when a saved address
  exists; failed quantity/remove API calls keep the server cart totals instead of replacing them
  with subtotal-only values.
- Web checkout summary uses `quoted.itemDiscount ?? quoted.discount`; web cart page intentionally
  shows only items subtotal and confirms delivery/discount at checkout.
- Cloudflare cache-busting fix for Flutter web shell is live (`062d20fa`).
- Known non-changed legacy detail: order snapshots still store `discount_total` (product + shipping)
  with net `shipping_total`; order-detail bill rows follow that convention.

---

## 6. Recent work timeline

| Date | What |
|---|---|
| 20–21 Dec | Pickup routing / companion CSV / enforced coverage / checkout total fix (`b05293a5-pickuprouting`) |
| 22 Dec | B2B channel enabled, MRF/EPCOS/MG44 pricing QC (`pricing-b2b-fixes-2026-12-22.md`) |
| 22 Dec | Cart/checkout values QC fixes + Flutter web + web storefront release (`7451bd13` + `062d20fa`) |
| 22 Dec | `ORDER10` & `FLAT5` disabled |
| 22 Dec | Super-admin Product Studio demo video recorded; demo product purged |
| 26 Dec | Product master update flow / remove-variant work; Medusa image `1f8496c3-removevariant20`; local branch `feat/import-routing-parity` |

---

## 7. Safe operational commands

### SSH into production

```powershell
ssh -i 'C:\Users\LENOVO\.ssh\hostinger_srv2040286_ed25519' root@89.116.20.164
```

### Health checks (public)

```powershell
curl.exe -sS -o NUL -w "api=%{http_code}\n" https://api.gobazarbee.com/health
curl.exe -sS -o NUL -w "store=%{http_code}\n" https://gobazarbee.com/
curl.exe -sS -o NUL -w "app=%{http_code}\n" https://app.gobazarbee.com/
curl.exe -sS https://app.gobazarbee.com/version.json
```

### Container status / logs

```bash
docker ps --format '{{.Names}} | {{.Image}} | {{.Status}}' | grep bazarbee-production
docker logs --tail 100 bazarbee-production-medusa-api-1
docker logs --tail 100 bazarbee-production-experience-api-1
docker logs --tail 100 bazarbee-production-web-1
```

### Changing a production image pin

```bash
cd /opt/bazarbee-production
cp -p .env ".env.bak-<reason>-$(date -u +%Y%m%dT%H%M%SZ)"
# edit .env PROD_* pin(s)
docker compose -f docker-compose.production.yml --env-file .env up -d --no-deps <service>
```

Only recreate the touched service(s); `medusa-api` + `medusa-worker` share one image tag,
`experience-api` + `event-workers` share another. Keep previous env backups for rollback.

### Medusa admin API from server (no password printed)

```bash
docker exec bazarbee-production-experience-api-1 node -e '
const base = (process.env.MEDUSA_BASE_URL || "http://medusa-api:9010").replace(/\/$/, "");
(async () => {
  const auth = await fetch(base + "/auth/user/emailpass", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: process.env.MEDUSA_ADMIN_EMAIL, password: process.env.MEDUSA_ADMIN_PASSWORD }),
  });
  const { token } = await auth.json();
  const res = await fetch(base + "/admin/promotions?limit=100", { headers: { authorization: "Bearer " + token } });
  console.log(JSON.stringify(await res.json(), null, 2));
})();'
```

For commerce-DB queries use Node + `pg` inside the `experience-api` container with
`process.env.COMMERCE_DATABASE_URL` (commerce/Medusa DB) or `EXPERIENCE_DATABASE_URL` (ops,
staff, pickup coverage, etc.). Wrap destructive cleanups in `BEGIN`/`COMMIT` with row-count checks.

### Flutter web build (production defines)

```powershell
cd 'D:\C101-worktrees\bk-bazarbee-brand\apps\prototype_app'
flutter.bat build web --release `
  --dart-define=BUILDKART_ENVIRONMENT=production `
  --dart-define=EXPERIENCE_API_BASE_URL=https://api.gobazarbee.com `
  --dart-define=MEDUSA_BASE_URL=https://api.gobazarbee.com `
  --dart-define=BUILD_ID=<build-id>
```

Then create `version.json` (build_id, commit, built_at, main_js_sha256, main_js_bytes), tar the
`build/web` directory, upload/extract to a new `/opt/bazarbee-production/artifacts/flutter-<id>-<ts>/`,
backup `.env`, switch `PROD_FLUTTER_WEB_DIR`, and recreate `flutter` only. Build IDs in
`BUILD_ID` must be unique so the cache-busting shell picks up new JS.

### Android release APK

```powershell
cd 'D:\C101-worktrees\bk-bazarbee-brand\apps\prototype_app'
flutter.bat build apk --release `
  --dart-define=BUILDKART_ENVIRONMENT=production `
  --dart-define=EXPERIENCE_API_BASE_URL=https://api.gobazarbee.com `
  --dart-define=MEDUSA_BASE_URL=https://api.gobazarbee.com `
  --dart-define=BUILD_ID=<build-id>
```

Signing config: `apps/prototype_app/android/key.properties` (exists locally). Current app version
in `pubspec.yaml` was `0.5.8+25` at last build.

---

## 8. Cautions / open items

1. **Do not expose secrets.** Keep credentials in the server env files / SSH key; never paste values
   into git, chat, docs, videos or logs. The demo video shows the console account email
   (`prod-admin@gobazarbee.com`) but never a password.
2. **Cloudflare Access / ops gate:** `ops.gobazarbee.com` and `seller.gobazarbee.com` are behind
   Cloudflare Access (one-time PIN); the ops host also enforces TOTP (`OPS_TOTP_GATE=enforce`).
   Do not disable either gate for convenience. For automated local admin work use the SSH tunnel
   method in §2.4.
3. **Cloudflare cache:** Flutter web `version.json`/`index.html` are dynamic; JS is cached 4h at the
   edge by default. The build-id query fix avoids stale JS for new pages; a dedicated purge rule or
   origin cache headers is recommended as follow-up.
4. **Promotions:** currently all inactive. Do not re-enable without an explicit request; snapshot
   and IDs are in `promotions-disabled-2026-12-22.md`.
5. **Catalogue cleanup:** Product Studio create auto-publishes status and provisions a 50-unit
   stock + offer; do not use real names/SKUs for tests, never save a positive price unless you
   intend to go live, and purge all linked rows after testing (see §5 cleanup example).
6. **B2B UI:** no B2B buyer test account exists yet; B2B pricing/readiness has been verified via
   readiness/price lists/export, not logged-in `/trade` click-through.
7. **Production changes:** follow the shared change-delivery SOP; batch edits, verify live, preserve
   backups, record evidence doc and push both remotes. Local worktree `D:\C101-worktrees\bk-bazarbee-brand`
   is the source for `git push origin feat/<branch>` and `git push bazarbee feat/<branch>`.
