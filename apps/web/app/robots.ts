import type { MetadataRoute } from "next";

const SITE_URL = "https://gobazarbee.com";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/account",
          "/orders",
          "/checkout",
          "/cart",
          "/wishlist",
          "/notifications",
          "/returns",
          "/sign-in",
          "/auth/",
          "/api/",
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
