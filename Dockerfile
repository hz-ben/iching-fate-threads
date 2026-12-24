# syntax=docker/dockerfile:1

# --- Stage 1: Install workspace deps & build Next.js standalone ---
FROM oven/bun:1.4.4-slim AS builder
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

# Copy workspace manifests first for layer caching
COPY package.json bun.lock tsconfig.base.json ./
COPY packages/iching-core/package.json packages/iching-core/package.json
COPY apps/web/package.json apps/web/package.json

RUN bun install --frozen-lockfile

# Copy workspace source
COPY packages/iching-core packages/iching-core
COPY apps/web apps/web

RUN bun run build:web

# --- Stage 2: Minimal Node.js 24 runtime with full ICU + IANA tzdata ---
FROM node:24-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

RUN apt-get update \
  && apt-get install -y --no-install-recommends tzdata ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs

# Copy Next.js standalone server & static assets
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/static ./apps/web/.next/static

# Ensure offline GeoNames cities15000.tsv is always resolvable from process.cwd()
COPY --from=builder --chown=nextjs:nodejs /app/packages/iching-core/data ./packages/iching-core/data

# Include idempotent DB migration script & SQL files for automatic boot-time migration
COPY --chown=nextjs:nodejs scripts/db-migrate.mjs ./scripts/db-migrate.mjs
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/drizzle ./apps/web/drizzle

USER nextjs

EXPOSE 3000

CMD ["sh", "-ec", "if [ -n \"$DATABASE_URL\" ]; then node scripts/db-migrate.mjs; fi; exec node apps/web/server.js"]
