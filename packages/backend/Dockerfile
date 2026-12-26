# Production Dockerfile for Kira Room Backend.
#
# Build context is the monorepo root (set in .github/workflows/ci.yml).
# The Dockerfile expects:
#   ./packages/backend/         <- source + backend package.json + prisma schema
#   ./packages/shared/          <- @kira/shared workspace (npm install resolves via workspaces)
#   ./package.json + ./package-lock.json <- root workspace manifest
#
# Builder stage: install all workspace deps, build @kira/shared, generate
# Prisma client, build the backend.
FROM node:22-alpine AS builder

WORKDIR /repo

# The node:22-alpine base image defaults NODE_ENV=production, which makes
# `npm ci` skip devDependencies. That excludes `prisma` (the CLI) from
# the installed packages, so the entrypoint's `npx prisma migrate deploy`
# would fall back to npx fetching a fresh prisma@<latest> (currently 7.x)
# into a temp dir, which then rejects the schema's v5 syntax. Force the
# builder stage to dev so devDeps (prisma, ts-node, etc.) install.
ENV NODE_ENV=development

# Install all workspace deps (including dev) from the root lockfile.
COPY package.json package-lock.json ./
COPY tsconfig.json ./
COPY packages/backend/package.json ./packages/backend/
COPY packages/frontend/package.json ./packages/frontend/
COPY packages/shared/package.json ./packages/shared/
COPY packages/backend/tsconfig.json ./packages/backend/
COPY packages/shared/tsconfig.json ./packages/shared/
RUN npm ci --workspaces --include-workspace-root --no-audit --no-fund

# Build @kira/shared (needed at build-time for the backend import).
COPY packages/shared ./packages/shared
RUN npm --workspace @kira/shared run build

# Backend source + Prisma schema + entrypoint.
COPY packages/backend ./packages/backend
COPY packages/backend/docker-entrypoint.sh /repo/packages/backend/docker-entrypoint.sh

# Generate Prisma client + build backend.
RUN cd /repo/packages/backend && npx prisma generate && npm run build

# Runtime dependencies: the versions in the root lockfile, without the dev
# ones. This used to be an `npm install` in the production stage with no
# lockfile, so each build took whatever had been published that day: not the
# versions the tests ran against, and a way in for a hijacked release
# (security audit 2026-12-26).
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/backend/package.json ./packages/backend/
COPY packages/frontend/package.json ./packages/frontend/
COPY packages/shared/package.json ./packages/shared/
RUN npm ci --omit=dev --workspace @kira/backend --workspace @kira/shared --no-audit --no-fund \
 && mkdir -p packages/backend/node_modules

# Production stage.
FROM node:22-alpine AS production

# OpenSSL: Prisma engines need libssl at runtime.
RUN apk add --no-cache openssl

# Create the runtime user.
RUN addgroup -g 1001 -S nodejs && adduser -S nodejs -u 1001

# The same layout as the repository: npm keeps most packages in the root
# node_modules and, in packages/backend/node_modules, the versions only the
# backend uses (redis 4). @kira/shared is a link to ./packages/shared.
COPY --chown=nodejs:nodejs --from=deps /app/node_modules /app/node_modules
COPY --chown=nodejs:nodejs --from=deps /app/packages/backend/node_modules /app/packages/backend/node_modules
COPY --chown=nodejs:nodejs --from=builder /repo/packages/shared/package.json /app/packages/shared/package.json
COPY --chown=nodejs:nodejs --from=builder /repo/packages/shared/dist /app/packages/shared/dist

# Commands run from here: `node dist/main.js`, `node dist/scripts/...`.
WORKDIR /app/packages/backend

# Copy the compiled artifacts.
COPY --chown=nodejs:nodejs --from=builder /repo/packages/backend/dist ./dist
# Only what `prisma migrate deploy` and `prisma generate` read: the schema
# and the migrations. The dev scripts beside them (seed.ts with demo
# passwords, assign-services, link-professionals) stay out of production.
COPY --chown=nodejs:nodejs --from=builder /repo/packages/backend/prisma/schema.prisma ./prisma/schema.prisma
COPY --chown=nodejs:nodejs --from=builder /repo/packages/backend/prisma/migrations ./prisma/migrations
COPY --chown=nodejs:nodejs --from=builder /repo/packages/backend/package.json ./

COPY --chown=nodejs:nodejs --chmod=755 --from=builder /repo/packages/backend/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

# Unprivileged from here on. The files above were copied as this user's
# (Prisma writes to its own folder); a `chown -R` afterwards took minutes and
# stored node_modules twice.
USER nodejs

# The Prisma client, against the COPYed schema and this image's OpenSSL.
RUN npx prisma generate

ENV NODE_ENV=production
ENV PORT=3001

EXPOSE 3001

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "dist/main.js"]
