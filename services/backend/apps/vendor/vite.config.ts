import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { createRequire } from 'node:module'

// See apps/admin/vite.config.ts: custom route pages stay statically imported because the
// panel router ignores React Router `lazy` entries; the vendor chunk split below is kept.

// createRequire (not a static import): the plugin's ESM build can't dynamic-require
// medusa-config.ts, so it silently falls back to base "/" and 404s panel assets.
const require = createRequire(import.meta.url)
const { mercurDashboardPlugin } = require('@mercurjs/dashboard-sdk/vite')

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  // Baked into the panel at build time. For a backend-served production build
  // (e.g. Medusa Cloud) set it to the deployed backend origin so API calls are
  // same-origin; it defaults to http://localhost:9000 for development.
  const backendUrl = env.VITE_MERCUR_BACKEND_URL || env.MERCUR_BACKEND_URL


  // Optional: run the dashboard with HMR against a deployed staging environment.
  //   BUILDKART_PROXY_TARGET=https://ops-staging.pinakaplay.cloud \
  //   MERCUR_BACKEND_URL=http://localhost:7001 bunx vite
  // Same-origin calls keep the staging session cookie valid while API paths are proxied.
  const proxyTarget = env.BUILDKART_PROXY_TARGET?.trim();
  const stagingProxy = proxyTarget
    ? {
        server: {
          port: 7001,
          proxy: Object.fromEntries(
            ["/vendor","/admin","/auth","/store","/static","/uploads","/health"].map((path) => [
              path,
              { target: proxyTarget, changeOrigin: true, secure: true },
            ]),
          ),
        },
      }
    : {};

  return {
    // The vendor panel is served at /seller. Set it explicitly so a local or
    // Node build cannot silently fall back to "/" when the dashboard plugin
    // cannot load medusa-config, which would 404 every panel asset.
    base: "/seller/",
    ...stagingProxy,
    plugins: [
      react(),
      mercurDashboardPlugin({
        medusaConfigPath: '../../packages/api/medusa-config.ts',
        ...(backendUrl ? { backendUrl } : {}),
      }),
    ],
    build: {
      rollupOptions: {
        output: {
          // Mirror the admin panel's stable vendor split: the prebuilt dashboard SDK chunk is
          // still large, but React, the router, the query client and the UI kit no longer ride
          // in the entry chunk and stay cached across deploys.
          manualChunks(id) {
            if (!id.includes("node_modules")) return;
            // The prebuilt Mercur vendor package is one ~6 MB chunk. Its own content-hashed file
            // only changes when Mercur changes, so app-only releases reuse the cached copy.
            if (id.includes("@mercurjs/vendor") || id.includes("@mercurjs/dashboard-shared")) return "mercur-vendor";
            if (id.includes("node_modules/react-router")) return "react-router";
            if (id.includes("node_modules/react-dom")) return "react";
            if (id.includes("node_modules/react/")) return "react";
            if (id.includes("@tanstack")) return "query";
            if (id.includes("@medusajs/ui")) return "medusajs-ui";
            if (id.includes("@medusajs/icons")) return "medusajs-icons";
            if (id.includes("@radix-ui")) return "radix";
            return;
          },
        },
      },
    },
  }
})
