# The same Node image as Alert Desk (24, long-term support), pinned by version and digest.
FROM node:24.24.0-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS base
WORKDIR /srv

# 1. Build the page.
FROM base AS page
WORKDIR /srv/app
COPY app/package.json app/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY app/ ./
RUN npm run build

# 2. The app. The server has no packages of its own.
FROM base AS survey
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8000 SITE_DIR=/srv/dist NODE_OPTIONS=--max-old-space-size=128
COPY server/*.mjs ./server/
COPY --from=page /srv/app/dist ./dist
USER node
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --start-interval=1s CMD ["node", "-e", "fetch('http://127.0.0.1:8000/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server/index.mjs"]
