# Remove variant from live / offered products - implementation and QC evidence (26 Dec 2026)

## Outcome

- Product Studio admin and seller portals can remove one variant from a studio-managed product
  (including published/offered products) through audited server flows:
  - `DELETE /admin/buildkart/product-studio/:id/variants/:variant_id`
  - `DELETE /vendor/buildkart/product-studio/:id/variants/:variant_id`
- Independent ChatGPT QC (plan agent, read-only) **PASSED** at commit `1f8496c3` (Round 21):
  0 blockers, 0 majors, 4 minor residuals listed below.
- Production deployed on image `bazarbee-prod-medusa:1f8496c3-removevariant20`; migration
  `Migration20261226120000` plus post-link script `20261226120000-product-studio-link-triggers.ts`
  applied; trigger guard verified 7/7; live admin removal and 8 trigger-rejection tests passed.

## Code shipped (branch `feat/product-media-upload`)

Key commits after earlier CSV/COD/pickup work:

- `5b57c96a` initial remove-variant flow (DELETE routes, guard, modal, tests)
- `f3fe2438` atomic compensating workflow rewrite
- `2f4f8ff7` Knex `?` bindings, reservation `quantity > 0`, lock owner/ttl, deferred events, UI warnings
- `20848554` derive lock-release input from workflow input
- `0ba2607d` avoid seller-activity warning after admin removal
- `862989bd` block active-cart variants instead of mutating carts
- `d3aec07e` row-lock + DB trigger serialization for cart lines, inventory, offers
- `162e109a` guard cart-line restoration, map trigger rejection to HTTP 409
- `7727387d` serialize inventory removal with reservations, precise row compensation
- `0024c697` coordinate offer writers, revalidate offers/inventory/ownership at commit
- `1d91d9fa` guard inventory links, coordinate B2B pricing, capture actual offers
- `c86c62b3` order-reference triggers, link ownership trigger columns, actual-offer threading
- `83e194ee` reassignment revalidation, link parent locking, actual seller attribution
- `b45afe25` complete inventory-link validation, guarded offer compensation, READ COMMITTED, deadlock mapping
- `ec7e7fac` exact offer deletion timestamps, empty-inventory-set revalidation, shared inventory locks
- `f3c34d3e` lock all variant offers before deletion, timestamp-qualified inventory compensation
- `7bc39468` lock soft-deleted offer inserts, timestamp-guard variant compensation, ordered offer locks
- `1059c6a0` snapshot-safe offer restoration (row-version touch), single ordered offer lock
- `39ea63e3` strip trailing whitespace
- `96f3f118` enforce READ COMMITTED removal transactions, historical offer-order checks, fresh post-audit reload
- `3772e3c8` post-audit refresh non-fatal with pre-audit fallback warning
- `c6525123` move link-table triggers to post-link migration script; variant product ownership checks
- `1f8496c3` predeploy trigger verification check; complete rollback drops

## Final behaviour and safeguards

- Preflight guard (`product-studio-guard.ts`): blocks imported products, option-based products,
  last remaining variant, missing variants, existing order references (direct variant lines and
  offer links including historical soft-deleted offers), vendor foreign offers / no offer, and any
  undeleted reservation. Completed/open cart lines block removal; customer carts are never mutated.
- Workflow (`removeStudioVariantWorkflow` in `product-studio.ts`):
  - Shared Redis product lock `product-studio:product:<id>` coordinates save, add-variant, B2B
    pricing (`saveB2bPricing`) and removal.
  - All removal DB transactions explicitly `SET TRANSACTION ISOLATION LEVEL READ COMMITTED`.
  - Inventory step: locks variant (`product_id` verified), planned active offers, candidate
    inventory items; recomputes complete own/foreign inventory link sets; rejects membership or
    sharing changes with 409; blocks any active reservation; soft-deletes item/level rows via raw
    SQL (no ORM cascade) capturing exact `deleted_at::text` timestamps.
  - Offers step: locks variant and planned offers (`ORDER BY id FOR UPDATE`); verifies
    variant_id/product_id/deleted_at; soft-deletes with conditional UPDATE; captures actual
    `id, seller_id, sku, deleted_at::text`; compensation restores only rows still on the original
    variant/product with the exact deletion timestamp and verifies restored rows.
  - Record step: locks variant, single ordered union of all variant offers + planned offers
    (including previously soft-deleted rows), rejects any active offer, touches soft-deleted offer
    rows (`updated_at`) to force stale-snapshot restorations to fail, revalidates inventory link
    sets, locks all associated inventory items in id order, re-checks reservations, cart lines,
    order refs (direct + all variant offer links), reservations, last-variant count, vendor
    ownership, then soft-deletes variant with id/product_id/deleted_at guard and returns exact
    timestamp. Vendor offers all owned by actor are rechecked from locked rows.
  - Metadata step: targeted JSONB update removes only `buildkart_b2b_pricing` keys for offers
    actually deleted; compensation restores only removed keys without overwriting newer keys.
  - Audit entry uses actual deleted sellers/offers/inventory and live after-counts; post-audit
    reload is non-fatal (falls back to validated pre-audit snapshot with warning) so audit never
    outlives a rolled-back removal.
  - Post-commit: emits offer.deleted and product.updated events once; cleans price rows and links;
    cleanup failures returned as `warnings` and shown in both portals.
- Database triggers (installed by `Migration20261226120000` + post-link script):
  1. `trg_cart_line_item_variant_guard` - locks/validates variant on active cart line insert/restore.
  2. `trg_reservation_item_inventory_guard` - locks/validates inventory item on active reservation
     insert/quantity update/restore.
  3. `trg_offer_variant_guard` - locks NEW variant on offer insert/active reassignment; rejects
     moving soft-deleted/deleted offers; same-variant restores validate with snapshot-safe removal
     offer-row touch.
  4. `trg_order_line_item_variant_guard` - locks/validates variant on order line insert/restore.
  5. `trg_offer_inventory_link_guard` - lock order variant -> offer -> inventory item; validates all
     three parents; locks on soft-delete too to serialize unlinks.
  6. `trg_variant_inventory_link_guard` - lock order variant -> inventory item; validates both.
  7. `trg_order_offer_link_guard` - lock order variant -> offer; validates both.
  Link-table triggers live in `packages/api/src/migration-scripts/20261226120000-product-studio-link-triggers.ts`
  because Medusa creates link tables after module migrations and before migration scripts.
- Deployment guard: `packages/api/package.json` `predeploy` runs
  `medusa db:migrate && medusa db:migrate:scripts && medusa exec ./src/scripts/verify-product-studio-triggers.ts`.
  The verify script fails unless all seven triggers exist and are enabled (`tgenabled = 'O'`), because
  Medusa's `db:migrate` ignores the migration-script child process exit code.

## Independent QC history

Rounds 1-20 were FAIL while static review found concurrency/locking/migration race conditions; each
was addressed in the commits above. Final Round 21 at `1f8496c3`:

**PASS - 0 blockers, 0 majors, 4 minors**

Remaining minor residuals (release non-blocking):

1. Missing end-to-end removal/compensation workflow regression tests in repository (live checks
   performed below).
2. Concurrent removals across two products sharing inventory can leave the shared inventory item
   live with no remaining links (orphan cleanup).
3. Trigger verification matches trigger names globally; could add table/schema qualification.
4. Rolling back module migration drops link triggers without clearing the separate migration-script
   history; reapplication would need manual script-history cleanup.

## Local checks

- `bunx tsc --noEmit` (packages/api): PASS at every commit through `1f8496c3`.
- `bunx tsc -b` (apps/admin, apps/vendor): PASS.
- `product-studio-guard.unit.spec.ts`: 26 tests passed.
- `apps/admin/tests/product-variant-model.test.ts`: 7 tests passed.
- Migration + link-script SQL validated on production Postgres inside `BEGIN; ... ROLLBACK;`
  (12 migration statements, 9 link-script statements, no link tables referenced in migration).

## Production deployment (26 Dec 2026)

- Image: `bazarbee-prod-medusa:1f8496c3-removevariant20` (pin guard confirmed commit `1f8496c3`).
- Pre-deploy backup:
  - `.env.bak-removevariant-1f84-20261226T072922Z`
  - `artifacts/buildkart-before-1f84-20261226T072922Z.dump` (2,568,050 bytes)
- `.env` updated `PROD_MEDUSA_IMAGE=bazarbee-prod-medusa:1f8496c3-removevariant20`.
- `medusa-migrate` log `artifacts/migrate-1f84-20261226T072922Z.log`:
  - `Migration script /app/packages/api/src/migration-scripts/20261226120000-product-studio-link-triggers.ts completed (0.01s)`
  - `Product Studio concurrency triggers verified: 7/7 enabled.`
  - `Finished executing script.`
- Recreated `medusa-api` and `medusa-worker`; both running image `1f8496c3-removevariant20`;
  medusa-api healthy; internal `GET /health` returned HTTP 200.
- Trigger check (prod DB): 7/7 triggers listed with `tgenabled = O`; `script_migrations` row
  `20261226120000-product-studio-link-triggers.ts | 2026-12-26 07:29:48.73661+00`.

## Live production verification

Fixture: studio product `prod_01MAJ1X3NZEMMCWEA69DETHSSH` (1 variant/offer before test).
Added variant/SKU `QC-PICKUP-ONLY-20261226C` via admin API, then removed it via admin DELETE.

- Removal response: HTTP **200**
  - `removed_variant`: `variant_01MARM46XFFVZTYZ6DJET12C9R`, title "6 mm Pickup Only Sheet RemoveTest",
    SKU `QC-PICKUP-ONLY-20261226C`, seller `sel_01M9TKP2ZHYQFVF1S7STP7DB28`,
    `offers_removed: 1`, `inventory_items_removed: 1`, `cart_lines_removed: 0`.
  - `warnings: []`.
  - Returned product has 1 variant / 1 offer, `total_offer_count: 1`.
  - Returned `activity[0]` is the new `variant_removed` audit entry (fresh post-audit reload):
    change `variant_removed`, variant id `variant_01MARM46XFFVZTYZ6DJET12C9R`, actor_role `admin`,
    before `{variant_count: 2, offer_count: 2}`, after `{variant_count: 1, offer_count: 1}`,
    removed_offers `[{offer_01MARM47390BJ5EQW4ZWPDVRZV, sku QC-PICKUP-ONLY-20261226C, seller ...}]`,
    removed_inventory_items `[iitem_01MARM471MBZCZPEXV53W7ZW39]`; activity_count 7.
- Guard checks:
  - Last remaining variant DELETE -> HTTP **409** "At least one variant must remain on the product. Delete the whole product instead."
  - Imported fixture DELETE -> HTTP **409** (blocked; fixture currently resolves via last-variant rule)
  - Missing variant DELETE -> HTTP **404** "Variant was not found on this product."
  - Unauthenticated DELETE -> HTTP **401**.
- Database state after removal:
  - `product_variant variant_01MARM46XFFVZTYZ6DJET12C9R` soft-deleted (`deleted_at` not null)
  - `offer offer_01MARM47390BJ5EQW4ZWPDVRZV` soft-deleted
  - `inventory_item iitem_01MARM471MBZCZPEXV53W7ZW39` soft-deleted
  - `offer_inventory_item` link soft-deleted
  - audit row `prodchact_01MARM48KBXYD7S8BPPT6JSR8N` (`variant_removed`, admin, after 1/1).
- Public storefront API `GET https://api.gobazarbee.com/v1/products/prod_01MAJ1X3NZEMMCWEA69DETHSSH`:
  variants=1, skus=`QC-PICKUP-ONLY-20261223A`, offers=1.
- Recent medusa-api logs since deployment: no error/deadlock/unhandled entries.
- Trigger rejection tests on production Postgres (single transaction rolled back, using the
  soft-deleted fixture from live test): all 8 passed:
  1. active cart line insert for deleted variant rejected (`check_violation`)
  2. active reservation insert for deleted inventory item rejected
  3. active offer insert for deleted variant rejected
  4. moving soft-deleted offer to another variant rejected
  5. active order line insert for deleted variant rejected
  6. active order-offer link insert for deleted offer rejected
  7. active offer-inventory link insert for deleted offer rejected
  8. active variant-inventory link insert for deleted variant rejected
  Notice emitted: `ALL 8 TRIGGER REJECTION TESTS PASSED` for `variant_01MARM46XFFVZTYZ6DJET12C9R`,
  `offer_01MARM47390BJ5EQW4ZWPDVRZV`, `iitem_01MARM471MBZCZPEXV53W7ZW39`.

## Rollback

If rollback is required: restore `.env` from `.env.bak-removevariant-1f84-20261226T072922Z`
(image back to `bazarbee-prod-medusa:20848554-removevariant2`) and recreate medusa-api/medusa-worker;
DB backup `artifacts/buildkart-before-1f84-20261226T072922Z.dump` is available. Note removing the new
migration down drops all seven new triggers/functions; ensure no API instance on new image remains
before reverting schema.
