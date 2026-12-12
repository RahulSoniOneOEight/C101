# Pickup coverage Phase A — production deploy — 13 Dec 2026

Status: **deployed to production 2026-12-13** (release `4a660620`)
Surfaces: Experience API and event workers only (web and Flutter unchanged)
Lane: **C** (additive schema, created by the new image) + **E** (production-bound)

The deploy adds the five `pickup_*` tables and the superadmin coverage console.
It does **not** change live checkout: the resolver is still not called from the
quote/COD paths, so buyer-facing pickup behaviour is unchanged.

## What was deployed

| Item | Value |
|---|---|
| Branch / commit | `feat/product-media-upload` @ `4a660620` (Phase A code at `757446fe`) |
| Image | `bazarbee-prod-experience-api:4a660620-pickup` |
| Services restarted | `experience-api`, `event-workers` |
| Web | untouched — `bazarbee-prod-web:1e95150b-pickup` |
| Flutter | untouched — `flutter-b3a5e0e4-20261212T045435Z` |
| Release worktree | `/opt/bazarbee-production/release-4a660620` |
| Env backup | `/opt/bazarbee-production/.env.bak-phasea-20261212T191725Z` |
| Pin guard | `OK: bazarbee-prod-experience-api:4a660620-pickup is on feat/product-media-upload (4a660620)` |

`PROD_OPS_TOTP_GATE=enforce` was already set before this deploy.

## Verification

| Check | Result |
|---|---|
| `https://api.gobazarbee.com/health` | `200` `{"status":"ok","nats":"connected","identity_store":"connected"}` |
| `experience-api` container | `Up (healthy)` on `4a660620-pickup` |
| `event-workers` container | `Up`, log `[event-workers] ready on :9030 (nats=nats://nats:4222, maxDeliver=5)` |
| Startup log | `[experience-api] ready`, no error lines |
| Tables created | `pickup_point`, `pickup_coverage`, `pickup_upload_batch`, `pickup_upload_error`, `pickup_coverage_history` |
| Table contents | all empty (fresh tables, no data written) |
| `GET /v1/ops/pickup-coverage` in-container | `401` HTML "An ops session is required." — route exists, gate enforced |
| `GET /v1/ops/pickup-coverage/template?type=coverage` in-container | `401` `authentication-required` |
| `https://ops.gobazarbee.com/v1/ops/pickup-coverage` | `302` Cloudflare Access redirect |
| `https://api.gobazarbee.com/v1/ops/pickup-coverage` | `404` from origin nginx — ops paths are only proxied on the ops host, not on the API host |

Two facts worth carrying forward:

1. **The new tables landed in `public`, not `buildkart_experience`.** The
   experience database connection uses the default `search_path` (`"$user",
   public`) and the Phase A DDL is unqualified, so every QC or ops query must
   use `public.pickup_*` (or no schema prefix), not `buildkart_experience.`.
2. **The coverage console is reachable only through `ops.gobazarbee.com`.** The
   API host deliberately does not proxy `/v1/ops/*`.

## Rollback

Code rollback only; the tables are additive and the old API never reads them.

```bash
cd /opt/bazarbee-production
cp .env.bak-phasea-20261212T191725Z .env
docker compose -f docker-compose.production.yml --env-file .env up -d \
  experience-api event-workers
```

This restores `bazarbee-prod-experience-api:1e95150b-pickup` (pickup v1). The
five `public.pickup_*` tables can stay; drop them only after confirming no
batch history is worth keeping.

## Next

1. **Pilot CSV** — upload one seller, one pickup point, a few SKUs, two customer
   pincodes, plus a default row, via `/v1/ops/pickup-coverage` (preview first,
   then commit).
2. **Phase B** — `PICKUP_COVERAGE_MODE=legacy|pilot|enforced`, buyer pincode into
   `applyPickupForCart`, resolved point address in cart/order metadata,
   `GET /v1/pickup/availability` for product pages, and the real point shown on
   web and Flutter instead of the hardcoded Banswara copy.
3. Seed Banswara as a seller global default **before** any switch to `enforced`.
   Do not enable `enforced` until the pickup lifecycle and notifications exist.
