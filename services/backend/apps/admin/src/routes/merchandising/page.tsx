import { SquaresPlus } from "@medusajs/icons";
import type { RouteConfig } from "@mercurjs/dashboard-sdk";
import { Navigate } from "react-router-dom";

// Merchandising is the storefront composition surface: Banners, Storefront layouts,
// Bought together and Job prompts. Category presentation lives under Catalog with the
// Categories module; individual editorial content types live under Editorial.
// eslint-disable-next-line react-refresh/only-export-components
export const config: RouteConfig = {
  label: "Merchandising",
  icon: SquaresPlus,
  rank: 55,
};

export default function MerchandisingPage() {
  return <Navigate to="/merchandising/banners" replace />;
}
