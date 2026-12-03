# Implementation Progress

Updated at the end of every stage. A feature is ticked only after it has been tested.

## Stage 1: Reference audit ✅ closed 2026-12-02
- [x] Login page inspected (public)
- [x] Authenticated read-only crawl: 34 linked routes, 30 tab routes, 9 dialogs and menus, 2 responsive viewports
- [x] REFERENCE_AUDIT, PAGE_INVENTORY, DESIGN_SYSTEM, FEATURE_MATRIX, USER_WORKFLOWS
- [x] Logged out of the reference app (verified: reload lands on /login) and deleted the saved session file
- Open gaps (need owner approval to revisit): record detail pages, dropdown option lists, below-the-fold Reports groups, Settings → Expense → Additional Settings

## Stage 2: Architecture ✅ closed 2026-12-02
- [x] ARCHITECTURE.md approved, with these decisions: working name "FieldOps" (configurable), OpenStreetMap + Leaflet behind a swappable map service, June (AI assistant) excluded with an extension point kept, SSO / SMS / Chats / Billing / Support shown as "Not configured"

## Stage 3: Design system and application shell ✅ 2026-12-02
### Built
- [x] npm-workspaces monorepo: `frontend` (React 18, Vite 5, TypeScript strict, Tailwind 3), `packages/shared`
- [x] Brand config (`config/brand.ts`): name, mark, logo and colours as CSS variables; env overrides
- [x] Design tokens from the audit (224px sidebar, `#E8EAED` canvas, `#2563EB` primary, `#1976D2` active nav, 1px `#DEE2E6` cards, 36px / 8px-radius buttons)
- [x] Self-hosted Inter font (no third-party font request)
- [x] Central permission model (`packages/shared/src/permissions.ts`): Admin and Marketing Person, `module:action` keys, data scope; `usePermissions`, `<Can>`, `RequirePermission`
- [x] Navigation registry (`config/navigation.ts`) drives the sidebar, module tabs, settings menu and routes. Every audited screen has a route; unbuilt ones show a "planned for Stage N" state, not a fake screen
- [x] App shell: sidebar (collapse persisted, tooltips when collapsed, mobile overlay), header (plan badge, notifications popover, account drawer), module tab bar, settings sidebar, 403 and 404 pages, skip link
- [x] 30+ shared components; see [COMPONENT_INVENTORY.md](COMPONENT_INVENTORY.md)
- [x] Charts (line, bar, donut, gauge) with a validated colour-blind-safe palette
- [x] Map service (`MapView`) with markers, numbered stops, route polylines, geofence circles, selection and click-to-pick; Leaflet provider, Google provider can be registered later
- [x] Disabled integrations (Support, Billing, SMS) show an explicit "Not configured" state
- [x] Live gallery at `/design-system` with synthetic data and a role switcher
- [x] React Router upgraded to 7.18.7 (fixes a high-severity advisory); `npm audit --omit=dev` reports 0 vulnerabilities

### Verified
- [x] `npm run typecheck`: no errors
- [x] `npm run build`: succeeds
- [x] Unit tests: 22/22 (permission model, Button, TextField, SearchInput, Switch, Pagination, Modal, ConfirmDialog, Toast, DataTable, Sidebar role filtering)
- [x] Playwright at 1440×900, 820×1180 and Pixel 7, 20 tests per viewport: navigation of every module, tabs, settings, 404, collapse persistence, popover and drawer stay in the viewport, modal validation and focus, long modal scrolling, confirm-dialog error, table search/sort/paginate/select/bulk-delete, filter drawer, keyboard menus, select and date picker, visible focus, no overlapping toolbar buttons, axe (no serious or critical violations apart from the accepted active-nav contrast), Marketing Person navigation
- [x] Final run: 56 passed and 3 failed first time; all 3 passed on rerun. The failures were navigation timeouts (and one assertion that passed on rerun) while three browser projects competed for CPU. One retry is now configured

### Known issues and deviations
- ~~Active-nav contrast 3.71:1~~ changed to `#1565C0` (4.67:1) on 2026-12-02 at the owner's request
- Dev and test tooling advisories (esbuild in Vite 5, Vitest 2 / tinypool) are dev-only; upgrading to Vite 6 / Vitest 3 is planned for Stage 9
- ~~"Log out" disabled, synthetic preview session~~ resolved in Stage 4. "Edit Preferences" stays disabled until Stage 5

## Stage 4: Backend, database and authentication ✅ 2026-12-03
### Built
- [x] `backend/` workspace: Express 5 + TypeScript (NodeNext ESM). Layers: config, middleware, routes, controllers, services, utils
- [x] Configuration validated with zod at startup; refuses insecure production settings (non-secure cookies, log mail transport)
- [x] PostgreSQL 16 in Docker Compose, with separate `fieldops_test` and `fieldops_e2e` databases
- [x] Prisma schema and 2 migrations: Company, Role (permission keys and data scope), User, RefreshToken, PasswordResetToken, AuditLog. UUID keys, foreign keys, unique constraints, indexes, soft delete on users
- [x] Idempotent seed with fictional data (Northwind Field Services; 2 Admins, 2 Marketing Persons; password from `SEED_PASSWORD`)
- [x] Auth API: login, refresh, logout, me, change password, forgot and reset password ([API_DOCUMENTATION.md](API_DOCUMENTATION.md))
- [x] Security
  - httpOnly cookies: SameSite=Lax access cookie, SameSite=Strict refresh cookie scoped to `/api/v1/auth`
  - 15-minute access JWT; 7-day refresh token, rotated with reuse detection (a replayed token revokes the whole family)
  - Passwords hashed with scrypt (OWASP parameters, runs off the event loop); timing-equalised login for unknown emails
  - Lockout after 5 failures for 15 minutes; rate limits on login, password endpoints and the whole API
  - Origin allow-list and JSON-only bodies (CSRF); helmet security headers; 1 MB body limit
  - Request IDs; central JSON error envelope that never leaks internals; structured logs with secrets redacted; audit log of security events
- [x] Authorization: `requireAuth` re-reads the user, role and company on every request (deactivation, role edits and password changes apply immediately); `requirePermission('module:action')` also enforces enabled modules
- [x] `GET /api/v1/health` reports database status
- [x] Frontend
  - Login page in the reference layout, with an original carousel and illustrations
  - Forgot-password and reset-password pages; SSO shown as "not configured"
  - Session from `/auth/me`; route guard with safe `?redirect=` (open redirects blocked)
  - API client with single-flight refresh-and-retry on 401
  - Session-expired notice; working Log out; the preview identity and role switcher removed
- [x] Production build: the shared package compiles to `dist`, and `node backend/dist/server.js` runs (smoke-tested)

### Bugs found and fixed during verification
- After a successful login the user was sent back to the login page: clearing the query cache detached the session observer. Fixed, with a regression test confirmed to fail on the old code
- Body-less POSTs (logout, refresh) were rejected with 415 because `Content-Length: 0` counted as a body
- Pure-JS bcrypt blocked the event loop: 8 concurrent logins took 4.3–4.8 s each and stalled other requests. Replaced with scrypt: logins now take 1.3–2.1 s and health stays at 91 ms
- `localhost` resolving to IPv6 on this Windows/Docker setup caused intermittent "can't reach database" and slow proxy calls. All local URLs now use `127.0.0.1`
- Expected 503 "not configured" responses were logged as unhandled errors with stack traces

### Verified
- [x] `npm run typecheck`: clean across shared, backend and frontend
- [x] Unit and integration tests: 56/56 (shared 5, API 20 against a real PostgreSQL, frontend 31)
- [x] Playwright: 86 passed, 1 skipped (sidebar collapse doesn't apply on mobile), across desktop, tablet and mobile. Includes login/logout, redirect, wrong password, session survives reload, refresh-token replay rejected after logout, open-redirect blocked, forgot/reset password, Marketing Person navigation and direct-URL 403, and axe on the login page
- [x] `npm audit --omit=dev`: zod upgraded to v4 to fix a high-severity DoS advisory. Remaining: the Prisma CLI's config loader chain (`@prisma/config` → `deepmerge-ts`, `effect`), fixed only in Prisma 7 (major). It only reads our own config at build and migrate time, never user input; the upgrade is planned for Stage 9

### Environment note
This development machine has 7.7 GB RAM with about 0.5 GB free during test runs. Parallel browser workers caused timeouts, so local E2E runs one worker (desktop about 3 min, tablet and mobile about 4 min). CI can use more.

## Stage 5–6: Modules (frontend + API)
- [ ] Organization (employees, admins, roles, designations, teams)
- [ ] Settings, first set (account, modules, custom fields, site types, expense categories, leaves & holidays, task templates, API keys)
- [ ] Attendance (overview, shifts, muster, regularisation, punches)
- [ ] Dashboard (overview, live location, timeline, card view)
- [ ] Leaves
- [ ] Tasks
- [ ] Clients & Sites
- [ ] Orders & Products
- [ ] Expenses
- [ ] Reports (download catalogue)
- [ ] Notifications
- [ ] Second-pass items per FEATURE_MATRIX

## Stage 7: Functional verification
## Stage 8: Visual refinement
## Stage 9: Production readiness
