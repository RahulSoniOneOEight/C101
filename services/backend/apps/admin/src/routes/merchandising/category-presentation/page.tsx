import type { RouteConfig } from "@mercurjs/dashboard-sdk";
import { ContentPropertyPage } from "../../content/content-property-page";

/**
 * Category presentation — per-aisle label, supporting copy, description, icon, hero alt and banners.
 *
 * Categories are managed in one place: it belongs under Catalog (Catalogue), alongside Categories
 * and Collections, not under Merchandising. The URL path stays `/merchandising/category-presentation`
 * so existing bookmarks, content-model links and CMS editors keep working.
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
