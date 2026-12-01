import { defineNavigationConfig } from "@mercurjs/dashboard-sdk";

export default defineNavigationConfig({
  items: [
    { id: "orders", label: "Orders", rank: 10 },
    { id: "products", label: "Catalogue", rank: 20 },
    { id: "offers", hidden: true },
    { id: "price-lists", hidden: true },
  ],
});
