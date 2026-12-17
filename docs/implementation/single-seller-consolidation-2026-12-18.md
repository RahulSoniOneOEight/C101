# Single seller consolidation + seller portal host — 18 Dec 2026

Status: **done and live.** One real seller (`vagad.jain@gmail.com` — **Kshitij Jain**) owns the whole
catalogue; the four placeholder sellers were merged and removed; the seller portal moved to its
own host `seller.gobazarbee.com` behind the `BazarBee Sellers` Access group.

## 1. Seller consolidation (production DB `buildkart`)

Backups taken first:
`/opt/bazarbee-production/backups/buildkart-before-seller-merge-20261217T191121Z.dump` and
`buildkart_experience-before-seller-merge-20261217T191121Z.dump` (pg_dump custom format).

Target seller: `sel_01M9TKP2ZHYQFVF1S7STP7DB28`, renamed `handle=kshitij-jain`, `name=Kshitij Jain`
(email was already `vagad.jain@gmail.com`).

| Table | Change | Rows |
|---|---|---|
| seller | 4 old sellers deleted; target renamed | 5 → 1 |
| product_seller | 102 active links moved to target; 240 soft-deleted historical links of old sellers deleted (full UNIQUE(product_id, seller_id)) | 102 → target |
| offer | all rows moved to target (partial unique index, active SKUs unique globally — 0 collisions) | 1894 (102 active) |
| inventory_inventory_item_seller_seller | 1939 active links moved; 1 soft-deleted old link deleted | 1939 → target |
| fulfillment_shipping_option_seller_seller | kept BuildMaster's 3 options (Standard `so_…E6X`, Express `so_…QSP`, Pickup `so_01M9M78RXDN22PGBC1HYNVJ4GA`) → target; other 9 links deleted and their options soft-deleted | 12 → 3 |
| stock_location_stock_location_seller_seller | 4 links → target | 4 |
| order_order_seller_seller | 3 links → target | 3 |
| seller_seller_customer_customer | deduped per customer (one customer was on 3 sellers), 8 rows → target | 8 |
| seller_delivery_rate | 1 row (400001, 4900) → target | 1 |
| seller_member | 4 placeholder memberships deleted | 0 |
| member | 4 `@mercur.dev` members deactivated + soft-deleted | — |
| member_invite | pending `arihantstore@mercur.dev` invite soft-deleted | — |

Verification after the transaction: all seller-referencing tables show **0** rows pointing at any
non-target seller; public storefront `GET /v1/products?limit=50` returns seller **Kshitij Jain**
for all 50 products (`best_price.seller_name`).

Rollback: `docker exec -i bazarbee-production-postgres-1 pg_restore -U "$POSTGRES_USER" -d buildkart --clean --if-exists < dump`
(or restore into a fresh DB and swap).

## 2. Seller portal on its own host (`seller.gobazarbee.com`)

Code: commit `4dc23c83` — `services/hosted/nginx.conf.template`, `services/backend/Dockerfile`.

- **nginx**: new `server` block for `seller.gobazarbee.com` serving `/seller/` (HTML no-store,
  hashed assets gzip + 1-year immutable), `/vendor/`, `/auth/`, `/static/`, `/uploads/` from Medusa;
  `/` redirects to `/seller/`; everything else 404. On `ops.gobazarbee.com`, `/seller/*` now 302s
  to `https://seller.gobazarbee.com/seller/`, `/vendor/*` is 404, `/auth`, `/static`, `/uploads`
  stay for the admin console.
- **Dockerfile**: new build arg `MERCUR_VENDOR_BACKEND_URL`; the vendor panel is built with
  `MERCUR_BACKEND_URL`/`VITE_MERCUR_BACKEND_URL=https://seller.gobazarbee.com` while the admin panel
  keeps `https://ops.gobazarbee.com`. Verified in the built image:
  vendor entry has `seller.gobazarbee.com` (4) / `ops.gobazarbee.com` (0);
  admin entry has `ops.gobazarbee.com` (22) / `seller.gobazarbee.com` (0).
- **Image**: `bazarbee-prod-medusa:4dc23c83-seller` (pinned, pin guard OK; API + worker recreated;
  backup `.env.bak-portal-20261217T191919Z`).
- **medusa.env** (`/etc/bazarbee-production/secrets/medusa.env`, backup `.bak-portal-20261217T191919Z`):
  `MERCUR_VENDOR_URL=https://seller.gobazarbee.com/seller`, `VENDOR_CORS=https://seller.gobazarbee.com`
  (`ADMIN_CORS` unchanged).
- **Cloudflare** (project Access token, account `…`, zone `gobazarbee.com`):
  - DNS `CNAME seller.gobazarbee.com → fd3bc03f-33c1-436b-9c4b-a332579913e2.cfargotunnel.com` (proxied)
  - Tunnel `bazarbee-prod` ingress: `seller.gobazarbee.com → http://proxy:8080`
    (previous config backed up `/tmp/tunnel-config-backup.json`)
  - Access app **BazarBee Seller Portal (production)** `5e43b5b9-5764-43da-9998-8510192d6af9`,
    domain `seller.gobazarbee.com`, policy “BazarBee Sellers” (allow, group
    `526ab49c-3701-49e8-aa43-7c5d4bd1bbb0`)
  - `BazarBee Sellers` group members: 5 placeholder `@buildkart.test` addresses → **only
    `vagad.jain@gmail.com`** (backup `/tmp/sellers-group-backup.json`)

Verified in proxy: seller `/seller/` 200, entry asset gzip 1,483,172 bytes + immutable; seller `/`
302 `/seller/`, seller `/dashboard/` 404; ops `/seller/` 302 → seller host, ops `/vendor/sellers`
404, ops `/dashboard/` still 302 → `/ops/sso`. Public: `https://seller.gobazarbee.com/seller/`
→ 302 `bazarbee.cloudflareaccess.com/.../seller.gobazarbee.com`; api health 200; web 200.

## 3. Seller owner login

- Seller member invite created with Mercur admin API
  `POST /admin/sellers/sel_01M9TKP2ZHYQFVF1S7STP7DB28/members/invite`
  `{email: "vagad.jain@gmail.com", role_id: "role_seller_administration"}` →
  `meminv_ca92cb96-6975-4032-9866-ced829d9b1d7`, expires 2026-12-24 19:21 UTC.
- Invite email sent via Resend: “Your BazarBee seller portal invite - set your password”, link
  `https://seller.gobazarbee.com/seller/invite?token=…` (token not logged). python urllib gave
  Resend 403 (code 1010) so it was sent through the app's `ResendEmailSender` in the API container.
- On accept, Mercur creates the `member` + `seller_member` (owner) row; he then signs in at
  `/seller/` with Cloudflare email OTP (his address is in both Staff and Sellers groups — he is
  also a super_admin operator).

## 4. Still open / notes

- `/ops/start` browser walk-through and CHG-119 (`bz_login_entry` SSO routing) remain undeployed
  in the live nginx template (the repo template carries it; the live template is the previous
  template + this portal change).
- Seller invite link expires 2026-12-24; if he has not accepted by then, reissue with the same API.
