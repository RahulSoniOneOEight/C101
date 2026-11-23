import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Emit a self-contained server bundle so the hosted image only needs node + .next/standalone.
  output: "standalone",
  images: {
    // The web container sits on the private network only (no internet egress),
    // so the server-side optimizer cannot fetch remote images. Serve the
    // originals directly — R2 already stores 1200px versions behind Cloudflare.
    unoptimized: true,
    remotePatterns: [
      { protocol: "https", hostname: "media.gobazarbee.com" },
      { protocol: "https", hostname: "images.pexels.com" },
      { protocol: "https", hostname: "raw.githubusercontent.com" },
    ],
    formats: ["image/avif", "image/webp"],
  },
  // Pin the file-tracing root to this app so an unrelated lockfile in a parent directory is ignored.
  outputFileTracingRoot: projectRoot,
  // This deployment is the staging preview: keep it out of search indexes.
  async headers() {
    return [
      {
        source: "/branding/:path*",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Cross-Origin-Resource-Policy", value: "cross-origin" },
          { key: "Cache-Control", value: "public, max-age=3600" },
        ],
      },
      {
        source: "/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
    ];
  },
  // Policy pages read their Markdown at build time. Include the source in the standalone trace
  // so a future non-static render still has the files available.
  outputFileTracingIncludes: {
    "/terms": ["./content/policies/**/*.md"],
    "/refunds": ["./content/policies/**/*.md"],
    "/shipping": ["./content/policies/**/*.md"],
    "/privacy": ["./content/policies/**/*.md"],
    "/contact": ["./content/policies/**/*.md"],
    "/about": ["./content/policies/**/*.md"],
    "/policies": ["./content/policies/**/*.md"],
  },
};

export default nextConfig;
