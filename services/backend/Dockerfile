# BuildKart hosted Mercur backend (Medusa + Mercur + bundled admin/vendor panels).
# Production builds must pass the production build args; the defaults remain staging-safe.

FROM oven/bun:1.3.11 AS bun-runtime
FROM node:22.22.0-bookworm-slim

# Bun is only needed at runtime for scripts that expect it; the build itself must run under Node.
COPY --from=bun-runtime /usr/local/bin/bun /usr/local/bin/bun

WORKDIR /app
COPY . .
# Install with Bun — this repo has no package-lock.json and uses bun.lock; plain `npm install`
# resolves a fresh (and conflicting) tree. The build scripts themselves still run under Node below.
RUN bun install --frozen-lockfile

# The stock Mercur 2.3.4 order list hides customer/payment/fulfillment on
# grouped rows and only renders first/last name for the customer. Apply our
# version-pinned patch before the panels are built.
RUN node scripts/patch-mercur-admin.mjs
RUN node scripts/patch-mercur-order-search.mjs
RUN node scripts/patch-mercur-order-groups-payments.mjs
RUN node scripts/patch-mercur-error-page.mjs

# The panels MUST be built before the API, because the API's bundle-dashboards step copies them into
# the Medusa artifact.
#
# Build each workspace with npm (Node), NOT `turbo run build`: turbo runs the scripts under Bun, and
# the Mercur dashboard SDK loads medusa-config.ts through esbuild-register + require, which Bun
# rejects. When that happens the SDK silently falls back to base "/" and the panel assets 404 once
# served under /dashboard or /seller. Running vite under Node lets the SDK read the admin-ui/vendor-ui
# module paths and emit the correct asset base.
#
# NODE_ENV=production makes bundle-dashboards enforce the base path and the backend URL instead of
# warning and skipping.
ENV NODE_ENV=production
# The payment runtime guard reads BUILDKART_ENVIRONMENT before NODE_ENV. Defaults are
# staging-safe; a production build passes production/cod and the COD-only acknowledgement.
ARG BUILDKART_ENVIRONMENT=staging
ARG PAYMENT_ADAPTER_MODE=simulated
ARG ALLOW_COD_ONLY_PRODUCTION=false
ARG MERCUR_BACKEND_URL
# The vendor panel gets its own backend origin: it is served from seller.gobazarbee.com while the
# admin console stays on ops.gobazarbee.com, and each origin must call its own host (Cloudflare
# Access allows the seller host only for the Sellers group and the ops host only for Staff).
ARG MERCUR_VENDOR_BACKEND_URL
ENV BUILDKART_ENVIRONMENT=$BUILDKART_ENVIRONMENT
ENV PAYMENT_ADAPTER_MODE=$PAYMENT_ADAPTER_MODE
ENV ALLOW_COD_ONLY_PRODUCTION=$ALLOW_COD_ONLY_PRODUCTION
ENV MERCUR_BACKEND_URL=$MERCUR_BACKEND_URL

RUN npm run build --workspace @acme/admin
RUN TARGET="${MERCUR_VENDOR_BACKEND_URL:-$MERCUR_BACKEND_URL}"; MERCUR_BACKEND_URL="$TARGET" VITE_MERCUR_BACKEND_URL="$TARGET" npm run build --workspace @acme/vendor
RUN npm run build --workspace @acme/api

WORKDIR /app/packages/api
EXPOSE 9010
CMD ["npm", "run", "start"]
