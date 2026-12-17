import type { RouteConfig } from "@mercurjs/dashboard-sdk";
import { ContentPropertyPage } from "../../content/content-property-page";

/**
 * Category presentation — per-aisle label, supporting copy, description, icon, hero alt and banners.
 *
 * Categories are managed in one place: it lives under Catalog (Catalogue) alongside Categories and
 * Collections, not under Merchandising. Old `/merchandising/category-presentation` and
 * `/editorial/category-presentation` links redirect here with their query string preserved.
 */
// eslint-disable-next-line react-refresh/only-export-components
export const config: RouteConfig = {
  label: "Category presentation",
  rank: 6,
  nested: "/products",
};

export default function CategoryPresentationPage() {
  return <ContentPropertyPage kind="category-editorial" />;
}
