import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { createRequire } from 'node:module'

// The Mercur route generator imports every `src/routes/**/page.tsx` statically, so every custom
// screen lands in the entry bundle. Rewrite plain default imports into React Router `lazy` route
// entries; routes that also export `handle`/`loader` stay static because the router needs those
// at match time.
function lazyRoutePages(): Plugin {
  return {
    name: 'bazarbee-lazy-route-pages',
    transform(code, id) {
      if (!id.includes('virtual:mercur/routes')) return null
      const lazyPaths = new Map<string, string>()
      let next = code.replace(
        /^import (RouteComponent\d+) from "([^"]+)"\s*$/gm,
        (_match, name: string, file: string) => {
          lazyPaths.set(name, file)
          return `// lazy route: ${name}`
        },
      )
      next = next.replace(/Component: (RouteComponent\d+),/g, (match, name: string) => {
        const file = lazyPaths.get(name)
        if (!file) return match
        return `lazy: () => import(${JSON.stringify(file)}).then((m) => ({ Component: m.default })),`
      })
      return next === code ? null : { code: next, map: null }
    },
  }
}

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
  //   MERCUR_BACKEND_URL=http://localhost:7000 bunx vite
  // Same-origin calls keep the staging session cookie valid while API paths are proxied.
  const proxyTarget = env.BUILDKART_PROXY_TARGET?.trim();
  const stagingProxy = proxyTarget
    ? {
        server: {
          port: 7000,
          proxy: Object.fromEntries(
            ["/admin","/auth","/store","/static","/uploads","/health"].map((path) => [
              path,
              { target: proxyTarget, changeOrigin: true, secure: true },
            ]),
          ),
        },
      }
    : {};

  return {
    // The admin panel is always served at /dashboard by the bundled Medusa
    // artifact. Set it explicitly so a local/Node build cannot silently fall
    // back to base "/" when the dashboard plugin cannot load medusa-config.
    base: "/dashboard/",
    ...stagingProxy,
    plugins: [
      react(),
      mercurDashboardPlugin({
        medusaConfigPath: '../../packages/api/medusa-config.ts',
        ...(backendUrl ? { backendUrl } : {}),
      }),
      lazyRoutePages(),
    ],
    build: {
      rollupOptions: {
        output: {
          // The dashboard SDK ships the whole administration surface. Split
          // stable vendor code so repeat visits reuse it instead of fetching
          // the entry chunk again.
          //
          // A function rather than a map: the map form only covers packages
          // listed here and silently leaves everything else (the UI kit, the
          // icon set, radix) in the entry chunk — which is why the entry was
          // 6.9 MB. These are the packages that never change between deploys,
          // so they are also the ones worth keeping in the browser cache.
          manualChunks(id) {
            if (!id.includes("node_modules")) return;
            // The prebuilt Mercur admin package is one ~6 MB chunk. Keeping it in its own
            // content-hashed file means it only changes when Mercur changes: app-only releases
            // reuse the browser's immutable copy instead of re-downloading the whole console.
            if (id.includes("@mercurjs/admin") || id.includes("@mercurjs/dashboard-shared")) return "mercur-admin";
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
