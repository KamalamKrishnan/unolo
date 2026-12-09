# FieldOps migration job: runs `prisma migrate deploy` once per release, then exits.
#   docker build -f deploy/migrate.Dockerfile -t fieldops-migrate .
# Same as the "migrate" target of api.Dockerfile, as a standalone file for platforms that cannot select a
# build target (Railway builds the last stage of a Dockerfile). Needs only the Prisma CLI (a backend dev
# dependency), backend/prisma.config.ts and the migrations; reads DATABASE_URL from the environment.
FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --ignore-scripts -w backend
COPY backend/prisma.config.ts backend/
COPY backend/prisma backend/prisma
WORKDIR /app/backend
CMD ["npx", "prisma", "migrate", "deploy"]
