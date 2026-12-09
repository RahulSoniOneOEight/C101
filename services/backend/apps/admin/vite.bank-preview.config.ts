import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { mercurDashboardPlugin } = require("@mercurjs/dashboard-sdk/vite");

/** Render-QC harness using the real Mercur dashboard plugins and mocked API data. */
export default defineConfig({
  base: "/",
  plugins: [
    react(),
    mercurDashboardPlugin({
      medusaConfigPath: "../../packages/api/medusa-config.ts",
    }),
  ],
  define: {
    __BACKEND_URL__: JSON.stringify(""),
  },
  server: { host: "127.0.0.1", port: 7051, strictPort: true },
});
