# COD enabled by default for sellers + Arihant Trader policy — 20 Dec 2026

Status: **enabled and verified in production.**

## Symptom

Pickup checkout with "Pay at pickup" failed for `Arihant Trader` products with:
`Checkout failed: Cash on delivery is not enabled for a seller in this cart.`

## Root cause

- `assertCodEligible` requires a seller `cod_seller_policy` row with `enabled=true`.
- Production had COD policies only for four old seed seller IDs; the live seller
  `sel_01M9TKP2ZHYQFVF1S7STP7DB28` (Arihant Trader) had **no row**, so COD/pay-at-pickup was
  blocked for the only live seller.

## Fix

1. Production data (`buildkart_experience.cod_seller_policy`): inserted the standard enabled policy
   for `sel_01M9TKP2ZHYQFVF1S7STP7DB28` (enabled `true`, empty pincode/category blocks, no caps,
   COD fee 0, commission 300 bps, updated_by `admin`).
2. Code (`services/experience-api/src/store/cod-store.ts`): `CodStore.getPolicy` now returns
   `defaultCodPolicy(sellerId)` (COD **enabled**, standard defaults) when a seller has no explicit
   row. An explicit `enabled=false` policy still disables COD for that seller. All dues-posting
   read paths now also get the default policy for new sellers.
3. Added unit test `services/experience-api/src/store/cod-store.test.ts`.

## Production deployment

- Commit `15c5bd7fdbc0e8aa08df59b9731015b321429078` `feat(cod): enable cash on delivery for sellers by default`
- Image `bazarbee-prod-experience-api:15c5bd7f-coddefault` (pin guard OK), deployed to
  `experience-api` + `event-workers`; healthy, `https://api.gobazarbee.com/health` 200.
- Env backup `.env.bak-coddefault-20261220T113744Z`; DB backup
  `backups/buildkart_experience-before-coddefault-20261220T113744Z.dump`.
- Live container probe with the new `CodStore`:
  `{"default_probe":{"enabled":true,"commission_bps":300,"pincodes":[]},"actual_seller":{"enabled":true,"commission_bps":300,"pincodes":[]}}`.
- Previous Experience API pin (rollback target): `bazarbee-prod-experience-api:f5aefb23-fulfil`.

## Rollback

```bash
cd /opt/bazarbee-production
cp -p .env.bak-coddefault-20261220T113744Z .env
docker compose -f docker-compose.production.yml --env-file .env up -d --no-deps \
  experience-api event-workers
```

The seller policy row for Arihant Trader can remain (the old image reads it normally).
