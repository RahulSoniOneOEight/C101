import type { MetadataRoute } from "next";
import { listAllProducts, listCategories } from "@/lib/experience-api";

const SITE_URL = "https://gobazarbee.com";

export const revalidate = 3600;

const STATIC_ROUTES = [
  { path: "/", changeFrequency: "daily", priority: 1 },
  { path: "/search", changeFrequency: "daily", priority: 0.9 },
  { path: "/discover", changeFrequency: "weekly", priority: 0.7 },
  { path: "/trade", changeFrequency: "weekly", priority: 0.7 },
  { path: "/about", changeFrequency: "monthly", priority: 0.4 },
  { path: "/contact", changeFrequency: "monthly", priority: 0.4 },
  { path: "/privacy", changeFrequency: "monthly", priority: 0.3 },
  { path: "/terms", changeFrequency: "monthly", priority: 0.3 },
  { path: "/refunds", changeFrequency: "monthly", priority: 0.3 },
  { path: "/shipping", changeFrequency: "monthly", priority: 0.3 },
  { path: "/policies", changeFrequency: "monthly", priority: 0.3 },
  { path: "/delete-account", changeFrequency: "monthly", priority: 0.2 },
] as const;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const entries: MetadataRoute.Sitemap = STATIC_ROUTES.map((route) => ({
    url: `${SITE_URL}${route.path}`,
    lastModified: now,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));

  try {
    const categories = await listCategories();
    for (const category of categories) {
      if (category.parent_id) continue;
      entries.push({
        url: `${SITE_URL}/search?cat=${encodeURIComponent(category.handle)}`,
        lastModified: now,
        changeFrequency: "weekly",
        priority: 0.8,
      });
    }
  } catch {
    // Keep the static routes if the catalogue API is unavailable.
  }

  try {
    const products = await listAllProducts();
    for (const product of products) {
      entries.push({
        url: `${SITE_URL}/products/${encodeURIComponent(product.id)}`,
        lastModified: now,
        changeFrequency: "weekly",
        priority: 0.7,
      });
    }
  } catch {
    // Keep the static and category routes if the catalogue API is unavailable.
  }

  return entries;
}
