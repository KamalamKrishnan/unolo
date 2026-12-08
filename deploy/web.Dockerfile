# FieldOps web app: production build served by nginx (non-root), which also proxies /api to the API.
#   docker build -f deploy/web.Dockerfile -t fieldops-web .
# Branding and map settings are VITE_* build arguments (baked into the bundle at build time).
# Runtime settings (environment): API_UPSTREAM (default api:4000), MAP_TILE_ORIGIN (CSP img-src for map tiles).

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
# Only the web app and the shared package are needed (no API, Prisma or Playwright).
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts -w frontend -w @fieldops/shared
COPY packages/shared packages/shared
COPY frontend frontend
ARG VITE_BRAND_NAME=FieldOps
ARG VITE_BRAND_SHORT_NAME=FO
ARG VITE_MAP_PROVIDER=leaflet
ARG VITE_MAP_TILE_URL=
ARG VITE_MAP_ATTRIBUTION=
# The bundle calls the API on its own origin (/api), proxied by nginx; VITE_API_URL stays empty.
ENV NODE_ENV=production VITE_API_URL= VITE_BRAND_NAME=$VITE_BRAND_NAME VITE_BRAND_SHORT_NAME=$VITE_BRAND_SHORT_NAME VITE_MAP_PROVIDER=$VITE_MAP_PROVIDER VITE_MAP_TILE_URL=$VITE_MAP_TILE_URL VITE_MAP_ATTRIBUTION=$VITE_MAP_ATTRIBUTION
RUN npm run build -w @fieldops/shared && npm run build -w frontend

FROM nginxinc/nginx-unprivileged:1.27-alpine AS web
ENV API_UPSTREAM=api:4000 \
    MAP_TILE_ORIGIN="https://*.tile.openstreetmap.org" \
    NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1
COPY deploy/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY deploy/nginx/security-headers.conf /etc/nginx/snippets/fieldops-security-headers.conf
COPY --from=build /app/frontend/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
