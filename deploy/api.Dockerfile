# FieldOps API image. Build from the repository root:
#   docker build -f deploy/api.Dockerfile -t fieldops-api .
# Targets: "api" (default, runs the server) and "migrate" (runs `prisma migrate deploy` once per release).

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --ignore-scripts
COPY packages/shared packages/shared
COPY backend backend
# Prisma 7: the client is generated into backend/src/generated (settings in backend/prisma.config.ts)
# and compiled into backend/dist with the rest of the API. No query engine binary is involved.
RUN cd backend && npx prisma generate && cd .. \
 && npm run build -w @fieldops/shared \
 && npm run build -w backend

# One-off migration job: has the Prisma CLI (a dev dependency), prisma.config.ts and the migrations.
FROM build AS migrate
WORKDIR /app/backend
CMD ["npx", "prisma", "migrate", "deploy"]

FROM node:22-bookworm-slim AS api
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --ignore-scripts -w backend -w @fieldops/shared
# Compiled code, including the generated Prisma client (backend/dist/generated). At runtime only the
# @prisma/client runtime, @prisma/adapter-pg and pg are needed (installed above). Scripts stay off: the
# backend's postinstall (`prisma generate`) needs the CLI, which is a dev dependency.
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/backend/dist backend/dist
USER node
WORKDIR /app/backend
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "dist/server.js"]
