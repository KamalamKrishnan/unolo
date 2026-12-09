# Trackora

Workforce and field operations management: attendance, live location, tasks, orders, expenses, leaves, clients and reports. The product name and colours come from `frontend/src/config/brand.ts` (or `VITE_BRAND_*` variables). Internal identifiers (the `@fieldops/shared` package, cookie and header names) keep their original names for compatibility.

## Status
All modules, the second-pass features, visual refinement and production preparation are built; see [docs/IMPLEMENTATION_PROGRESS.md](docs/IMPLEMENTATION_PROGRESS.md). **The test suites written since Stage 3 have not been run yet** (owner's instruction); run `npm test` and `npm run e2e` before a production release. Production deployment, backup/restore and rollback: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Requirements
- Node.js 20.19+ or 22.12+ (Prisma 7; developed on 24), npm 10 or newer
- Docker Desktop (local PostgreSQL 16)
- About 8 GB RAM. The browser test suite needs a few GB free.

## First run
```bash
npm install
npm run db:up                                 # PostgreSQL in Docker; also creates the test databases
cp backend/.env.example backend/.env          # then set JWT_ACCESS_SECRET and SEED_PASSWORD
npm run db:migrate                            # apply migrations
npm run db:seed                               # fictional company and users
npm run dev:api                               # API on http://localhost:4000
npm run dev                                   # web app on http://localhost:5173 (proxies /api)
```

Sign in with any seeded user and the `SEED_PASSWORD` from `backend/.env`. All seeded data is fictional:

| Email | Role |
|---|---|
| admin@example.com | Admin |
| ops.lead@example.com | Admin |
| field.rep@example.com | Marketing Person |
| field.rep2@example.com | Marketing Person |

In development, "Forgot password" writes the reset link to the API log (`MAIL_TRANSPORT=log`).

## Scripts
| Command | What it does |
|---|---|
| `npm run dev` / `npm run dev:api` | Web and API dev servers |
| `npm run build` | Builds the shared package, the API (`backend/dist`) and the web app (`frontend/dist`) |
| `npm run typecheck` | TypeScript across all workspaces |
| `npm test` | Unit and integration tests (Vitest; the API tests use the `fieldops_test` database) |
| `npm run e2e` | Playwright: starts its own API on :4100 (`fieldops_e2e` database) and a production web build on :4173. Use `--workers=1` on machines with little free memory |

## Testing
- `npm run typecheck`: TypeScript in every workspace.
- `npm test`: shared, API and web unit/integration tests (Vitest). The API tests need the Docker database (`fieldops_test`, created by `npm run db:up`) and truncate it between tests.
- `npm run e2e`: Playwright on desktop, tablet and mobile viewports against its own API (:4100, `fieldops_e2e`) and a production web build (:4173). Run `npx playwright install chromium` once.

## Production
Docker images, an nginx config and an example production compose file are in `deploy/`. Configuration, first-run bootstrap (`node dist/scripts/bootstrap.js`), releases, rollback, backups and known limitations: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Layout
```
frontend/          React + Vite + Tailwind app
backend/           Express + Prisma API (src/, prisma/schema.prisma, prisma/migrations, test/)
packages/shared/   Code shared by both: permission model, validation schemas, API types
database/init/     SQL run when the Docker database is first created
e2e/               Playwright tests
deploy/            Dockerfiles, nginx config, production compose example
docs/              Audit, design system, architecture, API, component inventory, progress
```

## Docs
- [Reference audit](docs/REFERENCE_AUDIT.md) · [Page inventory](docs/PAGE_INVENTORY.md) · [Feature matrix](docs/FEATURE_MATRIX.md) · [User workflows](docs/USER_WORKFLOWS.md)
- [Design system](docs/DESIGN_SYSTEM.md) · [Component inventory](docs/COMPONENT_INVENTORY.md) · [Architecture](docs/ARCHITECTURE.md) · [API](docs/API_DOCUMENTATION.md) · [Deployment](docs/DEPLOYMENT.md)
