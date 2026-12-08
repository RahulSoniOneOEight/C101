import type { RouteConfig } from "@mercurjs/dashboard-sdk";
import { ContentPropertyPage } from "../../content/content-property-page";

/**
 * Category presentation — per-aisle label, supporting copy, description, icon, hero alt and banners.
 *
 * It lives under Merchandising with the other storefront-composition surfaces (Banners, Storefront
 * layouts, Job prompts) rather than under Editorial. Editorial holds things that are written once
 * and read as content (product editorial, collections, help articles); this page decorates the
 * catalogue that Merchandising composes, and editors look for it where the tiles are managed.
 */
// eslint-disable-next-line react-refresh/only-export-components
export const config: RouteConfig = {
  label: "Category presentation",
  rank: 5,
  nested: "/merchandising",
};

export default function CategoryPresentationPage() {
  return <ContentPropertyPage kind="category-editorial" />;
}
