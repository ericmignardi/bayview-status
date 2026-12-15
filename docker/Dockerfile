# syntax=docker/dockerfile:1
# Bayview Status images for demo mode (`npm run demo`). One file, three targets built on
# the same small runtime layer:
#   app    – API + built web app on port 3000
#   worker – scheduler, check runner, retention job
#   setup  – applies migrations and seeds the demo data once, then exits
# The heavy build stage (all dev dependencies) is only a build cache, never an image that
# runs. Runtime images hold the bundles plus the 16 packages they import, and run as `node`.

ARG NODE_VERSION=24

# ---------------------------------------------------------------- build
FROM node:${NODE_VERSION}-slim AS build
WORKDIR /app
# Manifests first, so the install layer stays cached until dependencies change.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/prisma.config.ts packages/db/
COPY packages/db/prisma packages/db/prisma
COPY packages/shared/package.json packages/shared/
# postinstall generates the Prisma client (no database needed).
RUN npm ci --no-audit --no-fund
COPY . .
# Web build + bundles + dist/runtime and dist/setup package.json files.
RUN npm run build

# ---------------------------------------------------------------- runtime base
FROM node:${NODE_VERSION}-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
# Exactly the packages the bundles import, at the versions the build used. No install
# scripts: argon2 ships prebuilt binaries, and the Prisma client is inside the bundles.
COPY --from=build /app/dist/runtime/package.json ./
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund --no-package-lock \
  && npm cache clean --force
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/worker/dist apps/worker/dist
COPY --from=build /app/apps/web/dist apps/web/dist

# ---------------------------------------------------------------- setup (one-shot)
FROM runtime AS setup
# Prisma's schema engine (`migrate deploy`) needs OpenSSL.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
# The Prisma CLI lives in its own folder with the schema, migrations and config, so it
# never mixes with the app's dependencies.
WORKDIR /app/setup
COPY --from=build /app/dist/setup/package.json ./
# With install scripts: @prisma/engines downloads the schema engine here.
RUN npm install --no-audit --no-fund --no-package-lock \
  && npm cache clean --force
COPY packages/db/prisma.config.ts ./
COPY packages/db/prisma ./prisma
COPY --from=build /app/packages/db/dist /app/packages/db/dist
USER node
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && node --enable-source-maps /app/packages/db/dist/seed-demo.mjs"]

# ---------------------------------------------------------------- app
FROM runtime AS app
USER node
ENV API_HOST=0.0.0.0 API_PORT=3000
EXPOSE 3000
CMD ["node", "--enable-source-maps", "apps/api/dist/server.mjs"]

# ---------------------------------------------------------------- worker
FROM runtime AS worker
USER node
CMD ["node", "--enable-source-maps", "apps/worker/dist/index.mjs"]
