# FieldOps web app: static build served by nginx, which also proxies /api to the API container.
#   docker build -f deploy/web.Dockerfile -t fieldops-web .
# Branding and map settings are VITE_* build arguments (baked into the bundle at build time).

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --ignore-scripts
COPY packages/shared packages/shared
COPY frontend frontend
ARG VITE_BRAND_NAME=FieldOps
ARG VITE_BRAND_SHORT_NAME=FO
ARG VITE_MAP_PROVIDER=leaflet
ARG VITE_MAP_TILE_URL=
ARG VITE_MAP_ATTRIBUTION=
ENV VITE_BRAND_NAME=$VITE_BRAND_NAME VITE_BRAND_SHORT_NAME=$VITE_BRAND_SHORT_NAME VITE_MAP_PROVIDER=$VITE_MAP_PROVIDER VITE_MAP_TILE_URL=$VITE_MAP_TILE_URL VITE_MAP_ATTRIBUTION=$VITE_MAP_ATTRIBUTION
RUN npm run build -w @fieldops/shared && npm run build -w frontend

FROM nginx:1.27-alpine AS web
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/frontend/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
