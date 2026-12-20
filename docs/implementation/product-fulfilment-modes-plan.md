# Product fulfilment modes & pickup address — approved implementation plan

Date: 2026-12-19 · Status: **Phase 1 + Phase 2 + Phase 3 deployed to production and verified on
2026-12-20** (commit `f5aefb23`; `PICKUP_COVERAGE_MODE` remains default `legacy` with an empty
register) · CHG-122 · Reviewed with ChatGPT Sol (GPT‑6.2 Sol, high reasoning) · Decisions
confirmed by requester.

> Implementation record (2026-12-19): see `client-projects/client101/evidence/CHG-122/product-fulfilment-modes-phase1-3.md`
> and `client-projects/client101/changes/CHG-122.yaml`. Phase 1-3 delivered: metadata contract,
> idempotent pickup-point writes, admin/vendor Product Studio editor/readiness, CSV/master export
> round-trip, Experience API evaluator + pickup resolution + B2C/B2B enforcement, stale-quote
> revalidation, private order pickup snapshot, mode-aware Web/Flutter PDP + checkout + Trade PDP
> context, and real disposable API/DB + browser/Flutter flow QC across pilot/enforced/legacy.
> Production deployment record (2026-12-20):
> `docs/implementation/production-release-f5aefb23-2026-12-20.md` (Medusa, Experience API, Web and
> Flutter web live; backups and rollback pins recorded). Seeding the live seller's pickup
> points/coverage and raising the coverage mode remain pending business-input work; `pickup_only`
> publication stays disabled in legacy mode.

Lane: **D** (Medusa ↔ Experience API write integration) with **E** production release. One release
bundle covers all phases below (single update, staged internally with read-only shadow checks before
enforcement).

## Confirmed decisions

1. **Pickup address authority**: addresses stay in the existing Experience API pickup-point register
   (`pickup_point` / `pickup_coverage`). Product Studio / CSV address edits create or select a
   **seller-scoped point**; they never silently edit a shared point. Shared-point changes remain in
   the ops pickup-coverage register.
2. **Pickup is available on BOTH B2B and B2C** (requester override of Sol's B2C-only suggestion).
   `pickup_only` and `both` products can be bought via pickup on Shop (B2C) and Trade (B2B) whenever
   the cart is otherwise eligible. Pickup remains pay-at-pickup (existing COD provider) unless a
   later decision adds B2B credit terms.
3. **Street address privacy**: buyers see approved pickup-point label + locality only on PDP/quote;
   the existing “seller shares exact address after order” flow remains. The resolved full address is
   persisted **privately** on the order so later point edits do not change pickup instructions or
   the tax address.
4. **Defaults & legacy**: missing metadata = `both`; `pickup_only` cannot publish while
   `PICKUP_COVERAGE_MODE=legacy` or without a working pickup point/coverage for every active
   buyable seller/variant. Seed/rehearse the current production seller's points before changing
   coverage mode; the empty production register is a launch blocker for enabling coverage.
5. **One update bundle** (not three separate releases).

## Product policy contract

Store in Medusa product metadata:

```json
{
  "buildkart_fulfilment": {
    "version": 1,
    "mode": "both | delivery_only | pickup_only",
    "pickup_point_by_seller": { "<seller_id>": "<pickup_point_id>" }
  }
}
```

- Missing metadata = `both`. Malformed/unsupported explicit records surface a configuration error.
- `mode` applies to all variants/offers of the product; resolve pickup using the actual selected
  offer's seller.
- Admin Product Studio owns product-wide policy; vendor Studio can edit their own seller-point
  assignment and change mode only on products they control.
- Merge metadata without clobbering unrelated fields; audit changes in Product Studio Activity.
- Do not expose the internal `buildkart_fulfilment` record in public metadata passthrough; expose a
  sanitized typed `fulfilment.mode` (plus approved point label/locality when relevant).

## Pickup resolution & coverage (Sol rules)

- Product assignment is a **pin**, not a coverage bypass.
- `legacy`: unassigned products keep current Banswara fallback; new pins and `pickup_only` products
  are inactive/not publishable.
- `pilot`: accept an active pin iff coverage resolves to it or the seller is genuinely unconfigured;
  explicit inactive rule or different resolved point blocks pickup. Without pin, existing pilot
  rules + legacy fallback.
- `enforced`: every line must resolve through active coverage and any pin must match.
- One mode per cart / one point per pickup:
  - delivery requires every line allow delivery;
  - pickup requires every line allow pickup (B2C **and B2B**), one actual seller, a usable zero-fee
    Pickup shipping option for that cart channel, and one common resolved point ID;
  - same address text on different point IDs is still mixed; a pickup-only + delivery-only cart
    has no valid mode — explain which lines to remove/buy separately, never silently switch or split.
- Multi-seller lines remain ineligible for pickup even when they share a product ID.

## Surface contracts

### Experience API
- Public `fulfilment.mode` on `/v1/products` and `/v1/products/:id`; strip internal fulfilment
  metadata from public payloads.
- Keep `delivery_eligible` / `pickup_eligible` booleans for compatibility; add structured per-mode
  status (`eligible` / `ineligible` / `requires_pincode`) with stable reasons
  (`pickup_not_offered`, `delivery_not_offered`, `pickup_multiple_sellers`, `pickup_mixed_points`,
  `pickup_no_coverage`, etc.) and affected line IDs.
- One evaluator used for availability, cart view, guest quote, B2B quote, mode switch,
  delivery-tier selection and every order placement path (guest, authenticated, COD, B2B, direct
  completion). Batch authoritative product reads; revalidate immediately before order creation;
  stale eligibility/point requires fresh quote. Mode switches replace shipping options/fees/address
  and pickup metadata together. Completed orders keep their original snapshot; retries return the
  existing completed order.

### B2B pickup (added per confirmed decision 2)
Current B2B is delivery-only in several layers; each must be updated and tested:
- `services/experience-api/src/index.ts`: `parseCheckoutFields` rejects pickup when
  `channel !== "b2c"` (`pickup-shop-only`); remove that restriction for authenticated B2B buyers,
  keep B2B COD cap/authorization, B2B pricing/offer validation and business-account linkage.
- `apps/web/app/api/cart/quote/route.ts`, `apps/web/app/api/checkout/cod/route.ts`,
  `apps/web/app/api/checkout/route.ts`, `apps/web/app/api/checkout/razorpay/route.ts`: stop forcing
  `fulfilment = "delivery"` for `channel === "b2b"`; forward requested mode; auth still required for
  B2B.
- `apps/web/app/checkout/checkout-form.tsx`: enable pickup toggle for B2B carts when
  `pickup_eligible`; handle B2B seller/trade copy and reasons.
- `apps/web/app/trade/pdp/[id]/page.tsx`: currently renders `<ProductFulfilment />` without
  SKU/seller; pass variant/offer context and fulfilment mode so Trade PDP matches Shop.
- Verify pickup shipping option availability in the B2B sales channel / canonical India region and
  B2B order snapshot/COD/tax path; add to Phase 1 route inventory.
- Flutter/other B2B clients: verify checkout parity or document supported-client matrix.

### Bulk CSV & master export
New columns: `fulfilment_mode`, `pickup_address_action` (`link` / `replace` / `clear`),
`pickup_point_code`, `pickup_point_name`, `pickup_address_1`, `pickup_address_2`, `pickup_city`,
`pickup_state`, `pickup_pincode`, `pickup_phone`, `pickup_hours`.
- Blank mode/action keeps current value on update; new rows default `both`.
- `link` selects an existing seller-owned point; `replace` needs a complete address block (blank
  optional fields cleared); `clear` removes assignment and returns to coverage resolution;
  `delivery_only` disables pickup but retains assignment.
- Export point/address with blank action so re-import is a no-op; reject changed address cells
  without explicit action.
- Group approved rows by product identity (address edits by product + seller), reject conflicting
  repeated values, revalidate approved subset at Apply, write product policy once per group, use a
  product revision check and idempotent point creation so retries/concurrent edits cannot duplicate
  points or overwrite Studio changes; report group-level outcomes and reconcile orphan points.

### Product Studio (admin + vendor)
- Fulfilment block in Overview/Organisation: mode selector; link existing seller point or enter
  address. Conditional validation: Indian state/UT canonical, six-digit PIN, required address
  fields, seller ownership/active status.
- Readiness before auto-publish: `pickup_only` blocker unless B2C **and** B2B pickup paths work with
  working non-legacy point/coverage; `both` unresolved pickup is a warning.
- Same fields/validation in vendor Studio for own seller assignment; admin controls product-wide
  policy.

## Phase 1 route & contract inventory (to verify before coding)

| Area | Current touchpoints |
|---|---|
| Medusa product save/load | `packages/api/src/lib/product-studio.ts` (`StudioSaveInput`, `saveStudioProduct`, `loadStudioProduct`, `studioReadiness`), admin/vendor `product-studio/studio-form.tsx` |
| CSV import/update/export | `packages/api/src/api/admin/buildkart/product-import/route.ts`, `lib/product-bulk-update.ts`, `lib/product-master-export.ts`, admin `routes/products/import/page.tsx` |
| Experience API cart/quote/COD | `services/experience-api/src/index.ts` (`applyPickupForCart`, `prepareGuestCart`, `composeCartView`, `parseCheckoutFields`, COD/Razorpay/order placement), `guest/guest-checkout.ts` |
| Pickup register/coverage | `services/experience-api/src/store/pickup-store.ts`, `pickup/{coverage-mode,importer,csv}.ts`, `/v1/ops/pickup-coverage`, `/v1/pickup/availability`; need authenticated internal point upsert/lookup operation for Medusa |
| Web | `apps/web/lib/experience-api.ts`, `app/components/product-fulfilment.tsx`, `app/products/[id]/page.tsx`, `app/trade/pdp/[id]/page.tsx`, `app/checkout/checkout-form.tsx`, checkout/quote proxies |
| Flutter | `lib/domain/pickup_models.dart`, `lib/widgets/pickup_availability_line.dart`, fulfilment card/checkout/order screens |

## Execution phases (inside one update bundle)

| Phase | Deliverable & gate | Est. |
|---|---|---:|
| 1. Contract + catalogue | Route inventory, permissions, point-write capability + idempotency, order snapshot; admin/vendor Studio + CSV + master export. Gate: ownership, conflicting rows, approved-subset replay, retries, old-client saves, export/re-import, readiness. | 5–7 days |
| 2. Experience API | Evaluator + point resolution incl. B2B pickup; all 3 modes × B2B/B2C × guest/auth × coverage modes × seller/point combos × stale quote; delivery + pickup COD lifecycle. | 5–7 days |
| 3. Web/Flutter + rehearsal | Mode/reason UI incl. Trade PDP/checkout; PDP → quote → order on both clients; older Flutter compatibility; staging-like points; public payload leakage check; rollback rehearsal. | 4–6 days |

**Estimated total: ~14–20 engineering days** (Sol baseline 12–18 + B2B pickup extension), plus
finance/ops sign-off and mobile distribution lead time.

## Release gates & top risks

- Ship additive reads + read-only shadow comparison before enforcement; keep restrictive publication
  disabled until enforcement + supported-client QC pass.
- After restricted products are live, rollback must preserve restrictions (freeze edits / make
  affected products unavailable before reverting to a server that would treat them as `both`).
- Risks: missed checkout path (especially B2B proxies/COD); seller identity from product instead of
  selected offer; point changes between validation and placement; public address leakage through
  nested metadata/caches; old Flutter clients stuck before postcode entry; B2B pickup option not
  available in B2B channel/region; finance sign-off for pickup point GST place of supply (currently
  awaiting accountant confirmation for out-of-state points).

## Approval source

User decisions on 2026-12-19: (1) ok, (2) both B2B and B2C, (3) yes, (4) yes, (5) one update.
