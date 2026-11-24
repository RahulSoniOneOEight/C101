# BuildKart web storefront (Next.js standalone).
# Built from apps/web so the hosted stack serves the same code the local pilot runs.

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:22-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
# The sitemap is generated during the build. Use the public API here: the
# compose service name is only resolvable at runtime, not inside `docker build`.
ARG EXPERIENCE_API_BASE_URL=https://api.gobazarbee.com
ENV EXPERIENCE_API_BASE_URL=$EXPERIENCE_API_BASE_URL
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
# Server-side API calls only; the browser never receives the Experience API origin.
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
EXPOSE 3000
CMD ["node", "server.js"]
