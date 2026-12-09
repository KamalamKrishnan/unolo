# Deployment and operations

How to run FieldOps in production, back it up, upgrade it and roll it back. Local development is in the [README](../README.md).

## 1. What runs

| Piece | What it is | Image / artefact |
|---|---|---|
| **web** | The built React app (static files) served by nginx, which also proxies `/api` to the API | `deploy/web.Dockerfile` |
| **api** | Express + Prisma on Node 22. Also runs the background jobs (report scheduler, notification clean-up, auto punch-out, webhook dispatcher, unused-upload clean-up) | `deploy/api.Dockerfile` (target `api`) |
| **migrate** | One-off job per release: `prisma migrate deploy` | `deploy/api.Dockerfile` (target `migrate`) |
| **PostgreSQL 16** | All data, **including uploaded files** (`StoredFile`, `ExpenseAttachment`: bytes in the database) | Managed PostgreSQL recommended |

There is no external file storage, email, SMS or map-key provider. Uploads are kept in PostgreSQL; backups therefore include them (§5).

**Run one API instance.** The background jobs run inside the API process. The report scheduler and webhook dispatcher claim each run/delivery with a conditional update, so a second instance would not double-send, but the auto punch-out and clean-up jobs have not been designed or tested for several instances. Scale vertically first.

## 2. Configuration

All API settings are environment variables, validated at start-up (`backend/src/config/env.ts`); the process refuses to start with an invalid or unsafe production configuration. Template: [`deploy/production.env.example`](../deploy/production.env.example) (copy to `deploy/production.env`, which is git-ignored).

| Variable | Production value | Notes |
|---|---|---|
| `NODE_ENV` | `production` | Turns on the production checks below |
| `DATABASE_URL` | `postgresql://…?schema=public&connection_limit=10` | Read by the API (`src/db.ts`) and the Prisma CLI (`backend/prisma.config.ts`). `connection_limit` caps the pool per instance (default 10); keep the total under the server's `max_connections`. `connect_timeout`/`pool_timeout` (seconds, default 5) and `sslmode` are also honoured |
| `JWT_ACCESS_SECRET` | 48 random bytes, base64url | ≥ 32 characters; placeholders are rejected. Rotating it signs everyone out at their next refresh |
| `ACCESS_TOKEN_TTL_MIN` / `REFRESH_TOKEN_TTL_DAYS` | 15 / 7 | |
| `APP_URL` | `https://…` | **Required**, must be https. Used in invite and reset links |
| `CORS_ORIGINS` | `https://…` (comma-separated) | **Required**, https only. Also the CSRF origin allow-list |
| `COOKIE_SECURE` | `true` | **Required** |
| `TRUST_PROXY` | number of proxies in front of the API | Needed for correct client IPs in rate limiting (nginx + load balancer = 2) |
| `LOGIN_RATE_LIMIT` / `SENSITIVE_RATE_LIMIT` | 20 / 10 per 15 min per IP | Uploads/imports: 120 per 15 min per IP; everything else 600 per minute |
| `MAIL_TRANSPORT` | empty | `log` is refused in production. With no provider, "Forgot password" reports that email is not configured; admins resend invites instead |
| `ENABLE_DEVICE_SIMULATOR` | `false` | `true` is refused in production |
| `LOG_LEVEL` | `info` | JSON logs to stdout; authorization headers, cookies, passwords and tokens are redacted |

Web settings are described in §3a. **Use your own tile server** (or a commercial one) in production: the public OpenStreetMap tile server's usage policy does not allow heavy use.

### PostgreSQL TLS

A managed PostgreSQL must be reached over TLS **with the server certificate verified**; verification is never turned off. One `DATABASE_URL` serves both the API (node-postgres, via `backend/src/db.ts`) and the migration job (Prisma's schema engine, via `backend/prisma.config.ts`). Use Prisma's parameter syntax:

```
postgresql://USER:PASSWORD@HOST:5432/DB?schema=public&connection_limit=10&sslmode=require&sslaccept=strict&sslcert=/run/certs/db-ca.pem
```

| Parameter | Meaning | Notes |
|---|---|---|
| `sslmode=require` | Use TLS | `disable`/`prefer` only for the local Docker database |
| `sslaccept=strict` | Verify the certificate chain and host name | Added automatically for migrations when TLS is on; `sslaccept=accept_invalid_certs` is **refused** by both the API and the CLI |
| `sslcert=<path>` | CA (or server) certificate to trust, **absolute path inside the container** | Needed when the server's certificate is not signed by a public CA (e.g. a provider's own CA bundle). The API passes it to node-postgres as `sslrootcert`; the migration engine reads it directly |

**Providing the CA file.** Put the provider's CA bundle (PEM) on the host, e.g. `deploy/certs/db-ca.pem` (git-ignored), and mount it read-only into **both** `api` and `migrate` (uncomment the `volumes` lines in `deploy/compose.prod.yml`):

```yaml
volumes:
  - ./certs/db-ca.pem:/run/certs/db-ca.pem:ro
```

**`NODE_EXTRA_CA_CERTS`** (optional, API only). Node.js adds the PEM file it names to its trusted roots at start-up, so the API also trusts that CA for every TLS connection it makes. It is an alternative for the API when you prefer not to put `sslcert` in the URL, but it does **not** reach the migration engine (a native binary), so keep `sslcert` in `DATABASE_URL` for migrations. If you use it: add `NODE_EXTRA_CA_CERTS=/run/certs/db-ca.pem` to `deploy/production.env` and mount the file as above; it must be set before the process starts (an env var, not a runtime change).

If the certificate does not verify, the API fails its first query (`/api/v1/health` returns 503 and the log shows the TLS error) and `migrate` exits with an error: fix the CA file or host name, do not weaken the URL.

## 3. First deployment

```bash
cp deploy/production.env.example deploy/production.env      # fill in real values
docker compose -f deploy/compose.prod.yml --env-file deploy/production.env build
docker compose -f deploy/compose.prod.yml --env-file deploy/production.env up -d db
docker compose -f deploy/compose.prod.yml --env-file deploy/production.env run --rm migrate
docker compose -f deploy/compose.prod.yml --env-file deploy/production.env up -d api web
```

Put a TLS-terminating load balancer or ingress in front of `web` (port 8080). HTTPS is mandatory: cookies are `Secure`.

**First company and admin.** The demo seed (`npm run db:seed`) refuses to run in production and must not be used there. Run the bootstrap script once instead; it creates the company, the built-in roles and one admin login, and prints a one-time invite link for that admin to set their own password (no password is passed in):

```bash
docker compose -f deploy/compose.prod.yml --env-file deploy/production.env run --rm   -e BOOTSTRAP_COMPANY_NAME="Acme Field Services" -e BOOTSTRAP_ADMIN_EMAIL=ops@acme.example   -e BOOTSTRAP_ADMIN_NAME="Ops Admin" -e BOOTSTRAP_TIMEZONE=Asia/Kolkata -e BOOTSTRAP_CURRENCY=INR   api node dist/scripts/bootstrap.js
```

It refuses to run if the email is already registered. The admin then invites everyone else from Organization.

**Health checks.** `GET /api/v1/health` returns `{status, db, dbLatencyMs, uptimeSec}` (503 when the database is unreachable); the API image's `HEALTHCHECK` uses it. The web container answers `GET /healthz`.

## 3a. Web image (nginx)

The web container is a static production build served by nginx; it needs no Node.js or development server at runtime. Files: `deploy/web.Dockerfile`, `deploy/nginx/default.conf.template`, `deploy/nginx/security-headers.conf`.

**Build** (from the repository root):

```bash
docker build -f deploy/web.Dockerfile -t fieldops-web:<version>   --build-arg VITE_BRAND_NAME="FieldOps" --build-arg VITE_BRAND_SHORT_NAME="FO"   --build-arg VITE_MAP_TILE_URL="https://tiles.example.com/{z}/{x}/{y}.png"   --build-arg VITE_MAP_ATTRIBUTION="&copy; OpenStreetMap contributors" .
```

Stage 1 (`node:22-bookworm-slim`) installs only the web app and shared package and runs `npm run build -w @fieldops/shared && npm run build -w frontend` with `NODE_ENV=production`. Stage 2 (`nginxinc/nginx-unprivileged:1.27-alpine`, runs as a non-root user on port 8080) holds only `frontend/dist`. `VITE_*` values are baked into the bundle, so changing them needs a rebuild. `VITE_API_URL` is left empty: the app calls `/api` on its own origin.

**Run** (normally via `deploy/compose.prod.yml`):

```bash
docker run -d --name fieldops-web -p 8080:8080   -e API_UPSTREAM=api:4000 -e MAP_TILE_ORIGIN="https://tiles.example.com" fieldops-web:<version>
```

| Runtime variable | Default | Meaning |
|---|---|---|
| `API_UPSTREAM` | `api:4000` | `host:port` of the API. Resolved per request (DNS cached 10 s), so a restarted API container is picked up without restarting nginx |
| `MAP_TILE_ORIGIN` | `https://*.tile.openstreetmap.org` | Origin(s) allowed for images in the Content-Security-Policy; must match the host in `VITE_MAP_TILE_URL` |

The resolver comes from the container's `/etc/resolv.conf` (`NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1`), so it works in Docker Compose and Kubernetes alike.

**What nginx does**

| Path | Behaviour |
|---|---|
| `/api/…` | Proxied unchanged to `API_UPSTREAM` with `X-Forwarded-For`, `X-Forwarded-Proto` (kept from the load balancer when present), `Host` and a `X-Request-Id`; 120 s timeouts for large report downloads; 4 MB body limit (API limit 3 MB). The API's own security headers pass through untouched |
| `/assets/…` | Hashed build files: `Cache-Control: public, max-age=31536000, immutable`; a missing file is a 404 (never `index.html`) |
| any other path | The file if it exists, otherwise `index.html`, so client-side routes (`/tasks/routes`, `/organization/employees/<id>`, …) load on refresh or direct link. `Cache-Control: no-cache` so a deploy is picked up at once |
| `/healthz` | `200 ok` for the container health check |
| dotfiles | 404 |

- **Compression:** gzip for HTML, CSS, JS, JSON, CSV, SVG and plain text (responses ≥ 1 KB, including proxied API responses).
- **Security headers** on the app's own responses: `Content-Security-Policy` (`default-src 'self'`; scripts and fonts only from the bundle; images also from `MAP_TILE_ORIGIN`; no framing; inline styles allowed because the map library sets them), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera, microphone, geolocation, payment off), `Cross-Origin-Opener-Policy: same-origin`. `server_tokens off`. Add `Strict-Transport-Security` at the TLS terminator.
- **Behind a load balancer:** terminate TLS there and forward to port 8080; set the API's `TRUST_PROXY=2` (load balancer + nginx).

## 4. Releases and rollback

### Release runbook

Run from the repository root on the deployment host (or build in CI and push the three images to your registry). `RELEASE` is the image tag, e.g. the git commit; keep the previous value for rollback.

```bash
export RELEASE=$(git rev-parse --short HEAD)     # e.g. 6a9a38c; also set RELEASE in deploy/production.env
C="docker compose -f deploy/compose.prod.yml --env-file deploy/production.env"

# 1. Back up the database (§5) and note the current RELEASE (the rollback target).
# PGURL is a plain libpq URL: DATABASE_URL without the Prisma-only parameters (schema, connection_limit,
# sslaccept, sslcert); for TLS use libpq's sslmode=verify-full&sslrootcert=<ca.pem>.
pg_dump --format=custom --no-owner --file=fieldops-pre-$RELEASE.dump "$PGURL"

# 2. Build the images (or: docker build -f deploy/api.Dockerfile --target api -t fieldops-api:$RELEASE . ;
#    --target migrate -t fieldops-migrate:$RELEASE ; docker build -f deploy/web.Dockerfile -t fieldops-web:$RELEASE .)
$C build migrate api web

# 3. Check, then apply, migrations (forward-only; the job exits when done).
$C run --rm migrate npx prisma migrate status
$C run --rm migrate

# 4. Start the new API, then the web container.
$C up -d api
$C up -d web

# 5. Verify.
$C ps                                             # api and web "healthy"
curl -fsS https://<your-host>/api/v1/health       # {"status":"ok","db":"ok",...}
$C logs --tail=100 api                            # no "database pool error" or TLS errors
```

First deployment only: also `$C up -d db` before step 3 if you use the bundled database, and run the bootstrap (§3) after step 4.

**Rollback.**
- *Images:* `RELEASE=<previous tag> $C up -d api web` (the previous images must still exist locally or in the registry). Set `RELEASE` back in `deploy/production.env` too.
- *No migration in the release:* redeploying the previous images is all that is needed.
- *With a migration:* the migrations so far only add tables, columns, indexes and CHECK constraints, so the previous API version keeps working on the newer schema; redeploy the previous images. If a migration itself must be undone, restore the pre-release backup (§5): Prisma has no automatic down-migrations, and hand-written reversals should be tested on a copy first.

## 5. Backup and restore

All data, including uploaded files, is in PostgreSQL.

```bash
# Backup (custom format, compressed); run nightly and before each release
pg_dump --format=custom --no-owner --file=fieldops-$(date +%F).dump "$PGURL"   # libpq URL, see the release runbook (§4)

# Restore into an empty database
createdb fieldops_restore
pg_restore --no-owner --dbname=postgresql://…/fieldops_restore fieldops-2026-12-08.dump
```

- With a managed PostgreSQL, also turn on point-in-time recovery.
- Keep backups off the database host, encrypted (they hold personal data and uploads).
- **Test a restore** regularly: restore into a scratch database, point a staging API at it, run `npx prisma migrate status` and sign in.
- Database size grows with uploads (up to 5 MB per file, 2 MB typical) and location samples; watch it.

## 6. Security checklist

Already in place: Argon-/scrypt-hashed passwords (never stored in plain text), short-lived access JWT + rotating refresh cookie (`HttpOnly`, `Secure`, `SameSite`), CSRF origin check + JSON-only bodies, permission checks on every API route (data scoped per company and per reporting line), Zod validation of every body and query, UUID-checked ids, Helmet headers, rate limits, uploaded file types sniffed from the bytes and downloads checked against the owning record, audit log of security-relevant actions, CSV-injection-safe exports.

Operator duties: keep secrets in the platform's secret store (never in images or git), rotate `JWT_ACCESS_SECRET` if exposed, restrict database network access to the API, keep the base images patched (`node:22-bookworm-slim`, `nginxinc/nginx-unprivileged:1.27-alpine`, `postgres:16`), and run `npm audit` before each release.

## 7. Performance notes

- List endpoints are paginated (max 100 rows per page). CSV/XLSX exports and reports have per-report row and period limits (see API documentation).
- Files are read whole from the database on download (max 5 MB each), with `Cache-Control: private` so browsers reuse them.
- Location samples are the largest table; Site Attendance scans at most 100,000 samples per day.
- Indexes cover every foreign key and the main filters (migration `20261208090522_production_indexes` added the remaining foreign-key indexes).
- The web bundle is split per page (lazy routes); hashed assets are cached for a year by nginx.

## 8. Dependency upgrades

Installed: Prisma **7.10.1** (CLI, client, `@prisma/adapter-pg`; upgraded 2026-12-08, §8a), Vite **5.4.21**, Vitest **2.1.9**, TypeScript 5.9, Node 24 (dev) / 22 (images). Prisma 7 needs Node 20.19+ / 22.12+.

| Upgrade | What it involves for this codebase | Decision |
|---|---|---|
| **Prisma 7** | Major release: the datasource URL and other settings move to a `prisma.config.ts`; the new `prisma-client` generator with an explicit output path replaces `prisma-client-js`; database access goes through a driver adapter (`@prisma/adapter-pg`) instead of the Rust engine; ESM-first. Affects `db.ts`, every `@prisma/client` import, `Prisma.*` error/type usage, the seed, both Dockerfiles and the test setup. | **Done** (branch `stage-12-prisma7`, see §8a). |
| **Vite 6** (Vite 7 is also out) | Vite 6 mostly changes internals (Environment API) and some defaults; Vite 7 needs Node 20.19+/22.12+. Our config is small (React plugin, dev/preview proxy). Vitest must move in step (Vitest 3 supports Vite 5 and 6). | **Deferred**, low risk but no functional gain now; do it together with Vitest 3 when suites can be run. |
| **Vitest 3** | Changes to reporters, `workspace`/`projects` config, mocking and some matcher behaviour; our tests use plain `describe/it/expect`, `vi.fn`, `vi.stubGlobal`. | **Deferred**, together with Vite 6. |

**Security audit (`npm audit --omit=dev`, 2026-12-08, before the upgrade):** 4 high-severity advisories, all in the Prisma CLI's configuration loader (`deepmerge-ts` stack exhaustion, `effect` ReDoS) via `prisma` → `@prisma/config`; build/migrate time only. **Resolved by the Prisma 7 upgrade (§8a):** Prisma 7.10.1 brings `deepmerge-ts` 8.0.2 (fixed in 8.0.0) and is itself outside the advisory's affected `prisma` range; `@prisma/config` 7.10.1 still pins `effect` 3.20.0, so the root `package.json` overrides it to the patched **3.22.6** (same 3.x line; `npm ls` shows it as "invalid" against the exact pin, which is expected for an override; `npm ci` accepts the lockfile). Remove the override once a Prisma release depends on `effect` ≥ 3.22.1.

**How to upgrade later (one at a time, each on its own branch):**
1. Vitest 3 + Vite 6: bump `vitest`, `vite`, `@vitejs/plugin-react` in all workspaces; fix config warnings; run `npm test`, `npm run build`, `npm run e2e`. Rollback: revert the commit and `npm ci`.
2. ~~Prisma 7~~: done, §8a.
Re-read each project's release notes at upgrade time; details above reflect the releases known on 2026-12-08.

### 8a. Prisma 7 upgrade (2026-12-08)

| | Before | After |
|---|---|---|
| Packages | `prisma` / `@prisma/client` 6.19.3 | `prisma` 7.10.1 (dev), `@prisma/client` 7.10.1, `@prisma/adapter-pg` 7.10.1 (+ `pg` 8.23) |
| Generator | `prisma-client-js` into `node_modules/.prisma` | `prisma-client` into `backend/src/generated/prisma` (git-ignored; ESM, `.js` import extensions), compiled into `dist` with the API |
| Imports | `from '@prisma/client'` | `from '<relative>/generated/prisma/client.js'` (same names: `PrismaClient`, `Prisma`, model types) |
| Connection | Rust query engine, URL in `schema.prisma` | `PrismaPg` driver adapter in `backend/src/db.ts`; CLI URL in `backend/prisma.config.ts` |
| CLI config / `.env` | read automatically | `backend/prisma.config.ts` (schema, migrations, seed, URL); loads `backend/.env` if present, never overriding real environment variables |
| Seed | `package.json` → `prisma.seed` | `prisma.config.ts` → `migrations.seed`; `prisma migrate dev`/`reset` no longer seed or generate by themselves (`npm run db:migrate` runs `generate`; `npm run db:reset` runs the seed) |
| Images | engine binary copied from `node_modules/.prisma`; `openssl` installed | no engine; generated client inside `backend/dist`; `openssl` no longer needed |

**Unchanged:** `schema.prisma` models, relations, indexes and all 19 migrations (no new migration; `prisma migrate status` reports the database up to date). No data is touched by the upgrade.

**`DATABASE_URL` compatibility:** `db.ts` reads the Prisma 6 parameters and maps them to the adapter: `connection_limit` → pool `max` (default 10), `connect_timeout`/`pool_timeout` → connect timeout (default 5 s), `schema` → adapter schema; idle connections close after 5 minutes. They are removed before the URL reaches `pg`; `sslmode` and other standard parameters pass through. With node-postgres, a server certificate that does not verify is now refused (Prisma 6's engine accepted invalid certificates by default). TLS configuration: §2 "PostgreSQL TLS".

**Behaviour notes:** unique-constraint errors from the adapter carry the constraint in `meta.driverAdapterError` instead of `meta.target`; the API's error handler reads both. The API never used the removed Prisma 6 features (`$use` middleware, metrics, engine settings).

**Deploying this release (manual steps):**
1. Build both images from this branch (`deploy/api.Dockerfile`, `deploy/web.Dockerfile`); the web image is unaffected by the upgrade.
2. Back up the database (§5).
3. Run the `migrate` target as usual: it applies nothing new (expected: "No pending migrations to apply") and confirms the Prisma 7 CLI reads the configuration.
4. Restart `api`. Check `/api/v1/health` and the logs for `database pool error`.
5. If `DATABASE_URL` uses TLS to a managed server, configure it as in §2 "PostgreSQL TLS" (CA mounted, `sslaccept=strict`) and confirm the certificate verifies before switching traffic.

**Local development after pulling this branch:** `npm install` (its `postinstall` runs `prisma generate`), or `npm run prisma:generate -w backend`. The API, tests and seed fail to compile until the client is generated.

**Rollback:** redeploy the previous images (Prisma 6). The schema and migrations are identical, so no database rollback is needed. For local work: check out the previous branch, `npm ci`, then `npx prisma generate` in `backend`, and delete `backend/src/generated`.

**Verification so far:** typecheck clean (backend incl. tests, seed and generated client); `prisma generate` and `prisma migrate status` work with the new config; a query through the adapter returns the existing data. **The test suites and E2E were not run** (owner's instruction); run `npm test -w backend` and `npm run e2e` before releasing.

## 8b. Railway production (2026-12-09)

Project **Unolo Production** (`05bc54fc-ea25-4386-ab75-ec424b992930`), environment `production`, workspace "Kamalam Krishnan's Projects". Source: `KamalamKrishnan/unolo` (`main`), release `6c67176`, deployed with `railway up` from a clean checkout of that commit (see "GitHub source" below).

| Service | Build | Settings |
|---|---|---|
| `Postgres` | Railway template `postgres-ssl:18`, volume `postgres-volume` | Private only (`postgres.railway.internal:5432`), no public TCP proxy. App database `fieldops`, owned by the non-superuser login `fieldops` (password in the Postgres service variable `FIELDOPS_DB_PASSWORD`, generated). The template's own superuser/database (`postgres`/`railway`) are left as created |
| `migrate` | `deploy/migrate.Dockerfile` | `prisma migrate deploy`; restart policy NEVER (runs once per deploy, then stops) |
| `api` | `deploy/api.Dockerfile` | Port 4000, health check `/api/v1/health`, restart on failure; no public domain (reached only through `web`) |
| `web` | `deploy/web.Dockerfile` | Port 8080, health check `/healthz`, restart on failure; public domain `https://trackora-app.up.railway.app` (Railway service domain, renamed 2026-12-09; the original `web-production-62ae2069.up.railway.app` was retired); `API_UPSTREAM=api.railway.internal:4000` |

**Variables.** `api` and `migrate` use `DATABASE_URL=postgresql://fieldops:${{Postgres.FIELDOPS_DB_PASSWORD}}@${{Postgres.RAILWAY_PRIVATE_DOMAIN}}:5432/fieldops?schema=public&connection_limit=10` (a Railway reference, so no credential is copied). `api` also has `NODE_ENV=production`, `PORT=4000`, `LOG_LEVEL=info`, `RELEASE`, `JWT_ACCESS_SECRET` (generated, 64 chars), `ACCESS_TOKEN_TTL_MIN=15`, `REFRESH_TOKEN_TTL_DAYS=7`, `COOKIE_SECURE=true`, `TRUST_PROXY=2` (Railway edge + nginx), `LOGIN_RATE_LIMIT=20`, `SENSITIVE_RATE_LIMIT=10`, `ENABLE_DEVICE_SIMULATOR=false`, `APP_URL` and `CORS_ORIGINS` = the web domain. `MAIL_TRANSPORT` is unset (no email provider: password-reset email is not delivered). Each service sets `RAILWAY_DOCKERFILE_PATH`.

**Database TLS on Railway.** `api`/`migrate` reach Postgres over Railway's private network, which Railway encrypts between services; the URL carries no `sslmode`, so the database protocol itself is not TLS on that hop. Railway's Postgres image uses a self-signed certificate that cannot be verified without pinning that instance's certificate, and connecting with verification turned off is not allowed by this project (`sslaccept=accept_invalid_certs` is refused). The database has no public endpoint. If a public or cross-network connection is ever needed, use TLS with a verifiable certificate as in §2 "PostgreSQL TLS".

**Redeploy a release** (from a clean checkout of the commit, in dependency order; `railway link` the project first):

```bash
railway variables --service api --set "RELEASE=<commit>" --skip-deploys   # likewise migrate, web
railway up --service migrate --detach      # wait for SUCCESS and "All migrations have been successfully applied"
railway up --service api --detach          # wait for SUCCESS (health check passed)
railway up --service web --detach
```

**Changing the public address.** Add the new domain first and keep the old one until the new one is verified: create a second service domain on `web` (`railway domain --service web --port 8080`, or a custom domain), rename it if needed (`railway domain update <id> --service web --domain <label>`; Railway refuses names already taken), check HTTPS and `/api/v1/health` on it, then set the API's `CORS_ORIGINS` to include it and `APP_URL` to it (otherwise sign-in from the new address is refused with 403). Only then delete the old domain and drop it from `CORS_ORIGINS`. Invitation and reset links created earlier point at the old address; SSO redirect URIs must be updated at each identity provider.

**Rollback:** `railway deployment list --service api` then redeploy the previous deployment from the dashboard (Deployments → ⋯ → Redeploy), or check out the previous commit and `railway up` again. Migrations are forward-only; restore a backup only if a migration must be undone.

**Backups without a public endpoint** (runs `pg_dump` inside the Postgres container over Railway SSH and writes the file locally):

```bash
railway ssh --service Postgres -- sh -c 'PGPASSWORD="$FIELDOPS_DB_PASSWORD" pg_dump -h localhost -U fieldops -d fieldops --format=plain --no-owner' > fieldops-$(date -u +%Y%m%dT%H%M%SZ).sql
```

Pre-migration baseline of 2026-12-09 (empty new database): `C:/Users/kamal/Documents/unolo-backups/fieldops-premigrate-20261209T051709Z.sql` on the operator's machine. Copy backups to durable, encrypted storage.

**GitHub source.** Railway's GitHub app was not authorized for this account when the project was set up, so the services were deployed from the CLI. To switch to automatic deploys from `main`: Railway → Account → connect GitHub and grant the Railway app access to `KamalamKrishnan/unolo`; then for `api`, `migrate` and `web`: Settings → Source → Connect Repo → `KamalamKrishnan/unolo`, branch `main` (keep the Dockerfile paths). Note that `migrate` then runs on every push.

## 8c. Single sign-on (OpenID Connect)

**Model.** Each workspace (company) can register one OpenID Connect provider in **Settings → Single Sign-On** (Microsoft Entra ID, Google Workspace, Okta, Auth0, Keycloak and other OIDC providers). The user types their email on the sign-in page and chooses **Continue with Single Sign-On**; the email's domain selects the workspace (each domain belongs to at most one workspace), and the browser is sent to that workspace's provider.

**Security.** Authorization code flow with PKCE (S256). `state`, `nonce` and the PKCE verifier are kept in a 10-minute signed, httpOnly cookie scoped to `/api/v1/auth/sso`. The ID token's signature is verified against the provider's JWKS, plus issuer, audience (client ID), expiry and nonce; `email_verified: false` is refused. Sign-in succeeds only if the verified email's domain is allowed for that workspace **and** an active login with that email already exists **in that workspace**: no accounts are created automatically and no one can be signed into another workspace. Client secrets are AES-256-GCM encrypted with `SSO_ENCRYPTION_KEY` and never returned by the API or logged. Provider URLs must be https in production.

**Enabling it** (nothing is enabled until all of this is done):
1. Set `SSO_ENCRYPTION_KEY` on the **api** service (32 random bytes, base64: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`). Changing it later makes stored client secrets unreadable; re-enter them.
2. Deploy the release that contains the `20261209060323_sso_oidc` migration (run `migrate` first).
3. At the identity provider, create a **web** application (OIDC, authorization code) with redirect URI `<APP_URL>/api/v1/auth/sso/callback` (shown on the settings page, e.g. `https://trackora-app.up.railway.app/api/v1/auth/sso/callback`), scopes `openid email profile`, and assign the users.
4. In Settings → Single Sign-On enter the issuer URL (e.g. `https://login.microsoftonline.com/<tenant-id>/v2.0`, `https://accounts.google.com`, `https://<org>.okta.com`), client ID, client secret and the allowed email domains, turn it on and save (the server checks the provider's discovery document before saving).
5. Sign out and sign in with SSO once to confirm.

If `APP_URL` changes (e.g. a custom domain), update the redirect URI at every provider.

## 9. Known limitations

- **Tests not run since Stage 3.** Per the owner's instruction, the unit, integration and E2E suites written in Stages 3–8 have not been run. Run `npm test` and `npm run e2e` before the first production release.
- No email/SMS delivery provider: password reset by email, communication rules and scheduled-report emails are logged or reported as not configured.
- No first-run setup screen: the first company and admin are created with the bootstrap script (§3).
- Single API instance (background jobs in-process).
- Files live in PostgreSQL; very large volumes would call for object storage (the file service is the only place to change).
- Excluded by design: June AI assistant, SMS, support chat, billing, SSO, AI connectors.
- The mobile field app is out of scope; its API (`/tracking/*`) and a development device simulator exist.
