# CHG-130 — Minigold MG44 pricing update test — 22 Dec 2026

Status: applied and verified on the live web store (operator-approved test update).

- SKU: `Minigold_3.00-18_Rear_MG44` (offer `offer_01MACVP8C7NFPKT8247NETSPT0`, product `prod_01MACVP82FZ6GMXG52XQ3MZCEK`).
- Change: B2C list 1600→1699, selling 1400→1499; B2B list 1600→1699, base 1280→1349 (MOQ 5), tiers 5–10 1349 / 11–50 1329 / 51–100 1299.
- Backups: `artifacts/buildkart-before-mg44-price-test-20261222T115859Z.dump` (2,532,000 bytes).
- Applied via deployed admin bulk update `POST /admin/buildkart/product-import`: Validate 1 ready / 0 failed; Apply with `approved_rows: [2]` → updated 1 / failed 0 at 2026-12-22 11:59:04 UTC.
- Verified:
  - offer metadata `list_price_minor 169900`; base price 149900 inr; product metadata B2B snapshot amount 134900, list 169900, moq 5, tiers 5–10 134900 / 11–50 132900 / 51–100 129900; price list rows base 1349, tiers 1349/1329/1299 major.
  - public API: MG44 `unit_amount_minor 149900`, `list_amount_minor 169900`, stock 50.
  - **live web store** `https://gobazarbee.com/products/prod_01MACVP82FZ6GMXG52XQ3MZCEK`: HTTP 200, seller-offer list shows MG44 **₹1,499** (MG49 ₹1,400, MRF ₹1,900 unchanged).
  - readiness: b2c visible true, b2b enabled true/visible true, no blocker; logs 0 error lines; API/web 200.
- Revert row on request: b2c 1600/1400, b2b 1600/1280/moq 5/tiers `5:1280|11:1270|51:1260:100`.

Full notes: `docs/implementation/mg44-price-test-2026-12-22.md`.
