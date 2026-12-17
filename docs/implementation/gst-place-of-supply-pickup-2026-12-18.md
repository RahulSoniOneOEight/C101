# GST place of supply — pickup orders — accountant brief — 18 Dec 2026

Status: **awaiting accountant confirmation.** No code change proposed unless the accountant
disagrees with the current treatment below. Not legal or tax advice — a checklist for the CA.

## What the system does today

Pickup orders (`fulfilment_mode = pickup`, pay-at-pickup COD) are stored with the **pickup
location as the order shipping address**:

- `applyPickupForCart` / `syncPickupShippingAddress` (`services/experience-api/src/index.ts`)
  replace the cart/order `shipping_address` with the pickup place:
  - legacy mode: Banswara, Rajasthan, 327001 (hardcoded seller location);
  - Phase B (`PICKUP_COVERAGE_MODE=pilot|enforced`): the resolved coverage point's
    `city / state / pincode`.
- The same values are copied into the order snapshot (`medusa_order_group.shipping_address`)
  and the `pickup` object (`city`, `state`, `postal_code`, `hours`, `point_name`).
- Medusa tax calculation and the Tryton posting read `shipping_address`; today there is **no
  separate place-of-supply field**.
- Current catalogue state: one seller, **Kshitij Jain**, Banswara, Rajasthan; all active
  pickup options resolve inside Rajasthan. Pickup is still in `legacy` mode (no coverage rows,
  no pickup orders placed since the seller merge).

## Statutory basis to confirm (IGST Act 2017, s.10)

| Situation | Place of supply |
|---|---|
| Supply involves movement of goods | Where goods are delivered to the recipient / person acting on their behalf (s.10(1)(a)) |
| Goods delivered at the supplier's place / no movement (over-the-counter pickup) | Location where goods are delivered / location of goods at delivery (s.10(1)(b)/(c)) |

If the supplier's registered state and the pickup place are both **Rajasthan**, the supply is
intra-state: **CGST + SGST**. The buyer's billing state (e.g. Delhi) should not change the
place of supply for goods collected at a Rajasthan counter. If the supplier's GSTIN is
registered outside Rajasthan (or an additional place of business rule applies), the split
could be IGST — that is the main thing to confirm.

## Questions for the accountant

1. What is the supplier's GSTIN and state code (and any additional place of business)? Is the
   Banswara pickup counter covered by that registration?
2. For an over-the-counter pickup paid in cash/UPI at the counter, confirm place of supply =
   the pickup point's state (Rajasthan, state code **08**) regardless of the buyer's billing
   address/state.
3. Confirm tax split: CGST + SGST when supplier state = POS = Rajasthan; any scenario where
   IGST applies for pickup.
4. Invoice layout: billing party = buyer's name/address; **place of supply = 08 (Rajasthan)**;
   delivery address = pickup point address. Confirm the fields needed on the Tryton invoice
   and e-invoice (IRP `PlaceOfSupply` state code).
5. Tax invoice timing: no advance is collected; payment and goods leave together at
   collection. Confirm the invoice date should be the collection date.
6. E-way bill: confirm none is required for over-the-counter pickup where the buyer carries
   the goods (no transporter, no consignment note).
7. Confirm HSN/GST rate is unchanged by fulfilment mode (only the place of supply changes).
8. If the seller later opens pickup points outside Rajasthan, what registration (additional
   place of business / separate GSTIN) is needed before those points can be enabled?

## System treatment proposed (matches current code)

| Field | Value on a pickup order |
|---|---|
| Taxable place of supply | Pickup point state (currently Rajasthan = 08) |
| Supplier state | Seller GSTIN state (to confirm = Rajasthan) |
| Tax split | CGST + SGST (intra-state) |
| Buyer billing address | Buyer's billing details as entered; not used for POS |
| Delivery address shown on invoice | Pickup point address |
| Invoice date | Collection date (when the order becomes `collected`) |

## If the accountant decides differently

- **POS = buyer's state**: would need a separate `place_of_supply_state` on the order
  metadata that is independent of the pickup shipping address, plus a Tryton invoice field
  and a config switch (e.g. `PICKUP_GST_PLACE_OF_SUPPLY=point|buyer_state`). Estimate ~1 day:
  order snapshot + posting map + invoice template + tests.
- **Pickup points outside Rajasthan**: enable only after the registration question (Q1/Q8) is
  answered; until then keep pilot points inside Rajasthan.
