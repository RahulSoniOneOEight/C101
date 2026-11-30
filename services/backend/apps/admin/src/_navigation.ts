import { defineNavigationConfig } from "@mercurjs/dashboard-sdk";

/**
 * Commerce-operations navigation, first pass.
 *
 * The dashboard SDK only re-parents into existing route parents. Custom routes
 * declare their own `nested` target in their page config; this file controls the
 * parent labels and top-level order. Arbitrary section headings (a standalone
 * "Finance" group with its own landing page) still need a nav-renderer change.
 */
export default defineNavigationConfig({
  items: [
    { id: "orders", label: "Orders", rank: 10 },
    { id: "products", label: "Catalog", rank: 20 },
    { id: "inventory", label: "Inventory", rank: 30 },
    { id: "customers", label: "Customers", rank: 40 },
    { id: "promotions", label: "Promotions", rank: 50 },
    { id: "stores", label: "Sellers", rank: 60 },
    { id: "payouts", label: "Finance", rank: 70 },
    { id: "price-lists", label: "Price lists (advanced)", rank: 90 },
    { id: "offers", hidden: true },
  ],
});
