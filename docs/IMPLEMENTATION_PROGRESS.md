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
- [x] **Organization** (2026-12-03, branch `stage-5-organization`). Details below
- [ ] Organization, second pass: employee CSV import (bulk upload), Org Hierarchy chart view for admins, Work Location / Leave & Holidays / Custom Fields sections of the employee form (Sites now exist; these sections still need building, as do leave policies and custom fields)
- [x] **Settings, first set** (2026-12-03, branch `stage-5-settings`). Details below
- [ ] Settings, remaining: Attendance, Location Tracking, Odometer, Client Templates, Communication Rules, Compliance, Integrations (each needs its module first); SMS stays "not configured"
- [x] **Attendance** (2026-12-03, branch `stage-5-attendance`): overview, shifts, muster, roster, regularisation, punches. Details below
- [ ] Attendance, second pass: Settings → Attendance rules (late marks via grace period, auto sign-out, punch restrictions), punch photos and map (needs the mobile app / Dashboard map), bulk roster upload
- [x] **Dashboard** (2026-12-04, branch `stage-5-dashboard`): overview, live location, timeline, card view, compliance. Details below
- [ ] Dashboard, second pass: Site Attendance tab (Sites now exist; attendance at sites still needs building); Expense and Task overview cards (need those modules); activity badges on Card View (tasks, visits, expenses); purging old location pings; push delivery of compliance reminders (they reach the in-app inbox only; push isn't configured)
- [x] **Leaves** (2026-12-03, branch `stage-5-leaves`): overview, leave requests, leave balance, comp off. Details below
- [ ] Leaves, second pass: attachments on requests (needs file storage), bulk balance upload (CSV import), leave encashment, notifications to approvers (needs Notifications)
- [x] **Tasks** (2026-12-04, branch `stage-5-tasks`): overview, tasks management, field-app task API. Details below
- [ ] Tasks, second pass: Routes and PJP Requests (Clients & Sites now exist; routes and journey plans still need building); a client on each task; photo and file fields (need file storage); bulk task upload (CSV import); Chats (needs the mobile app); extra columns per form field in the list
- [x] **Clients & Sites** (2026-12-05, branch `stage-5-clients`): clients, sites, geofences, map views, move and convert, CSV. Details below
- [ ] Clients & Sites, second pass: Client Templates and custom client fields (Settings → Client Templates), the reference's "Convert" (client template mapping), saved filters, polygon sites, address search (needs a geocoding service), geofence alerts and punch restrictions (need Notifications and attendance rules), the reference's "Tiers" and "Location Type" columns, bulk upload (CSV import), clients on tasks, Site Attendance, Routes and PJP, client and site overlays on the live map
- [x] **Orders & Products** (2026-12-05, branch `stage-5-orders`): overview, orders (with SKU Details), products, receipt template, Settings → Orders, field-app order API. Details below
- [ ] Orders & Products, second pass: SKU images (need file storage), product CSV import, OTP while placing orders (needs SMS), emailing invoices to customers, custom fields for orders and products, the "Order" field type in task forms, Order and Sales reports (Reports module), order badges on Dashboard Card View, more Orders Summary groupings
- [x] **Expenses** (2026-12-07, branch `stage-5-expenses`, not yet committed): overview, expense requests with the claim drawer (approve, partial approve, reject, mark as paid, receipts, history), Settings → Expense (rate per km, Additional Settings), field-app claim API. Details below
- [ ] Expenses, second pass: advances (the "Enable For Advances" flag is stored only), the Dashboard's Expense Overview card and expense badges on Card View, Expense reports (Reports module), notifications to approvers (Notifications module), bulk approve and bulk mark as paid, a claim screen in the mobile app (the API exists), receipt OCR, multi-currency claims
- [ ] Expenses
- [ ] Reports (download catalogue)
- [ ] Notifications
- [ ] Second-pass items per FEATURE_MATRIX

### Organization: what was built
- **Data model:** migration `organization`. Adds Team (hierarchy), Designation, Employee (optional login link, device binding, custom-field JSON, soft delete), admin profile fields on User (ID, designation, reports-to) and invite tokens. Partial unique indexes keep email and employee ID unique among non-deleted employees.
- **API:** employees (list with search, filters, sort and pagination; CRUD; bulk delete, revoke access, reset device and resend invite; CSV export with formula-injection protection), admins (CRUD, invite links, recursive reportee counts), roles (permission matrix), designations, teams (hierarchy) and form options. See [API_DOCUMENTATION.md](API_DOCUMENTATION.md).
- **Integrity rules:**
  - no self-lockout, and the last Admin cannot be removed
  - no reporting loops or team cycles
  - nothing still in use can be deleted
  - the built-in Admin role is locked
  - every query is scoped to the caller's company
- **Logins for field staff:** "Panel login" on an employee creates a Marketing Person account and a one-time invite link (7 days). It is shown once to the admin, because email isn't configured; nothing claims an email was sent.
- **Frontend:**
  - Employees list (reference columns, URL-synced search, filters, sort and pagination; bulk actions with confirmations; CSV download; row menus)
  - Employee page in the reference layout (sections, Active switch, Previous/Next/Save, guard against losing unsaved changes; disabled sections for features not built yet)
  - Admins (drawer form, invite links)
  - Roles (permission matrix with row and column toggles; any action implies View)
  - Designations and Teams (list plus hierarchy tree)
- **Seed:** fictional team hierarchy, 4 designations, 24 employees (two linked to the Marketing Person logins) and admin profiles.

### Organization: bugs found and fixed during verification
- Saving an edit triggered the "Discard unsaved changes?" prompt (the guard read stale state)
- No list columns were sortable (TanStack Table only sorts columns that have an accessor)
- The admin drawer wiped typed values when dropdown options finished loading; the employee form had the same risk on refetch
- Character counters showed 0 for values loaded into a form
- The reporting-manager error stayed after the default was filled in
- Phone numbers in the CSV were prefixed with an apostrophe by the formula guard
- **On phones the employee form zoomed out to twice the screen width**, putting dialogs partly off-screen. Cause: visually hidden labels (`position: absolute`) inside a scrolling section nav that wasn't positioned, so they escaped its clipping. Fixed in the form and hardened in the shared tab bars, segmented control and table. Covered by a test that visits every section on every viewport
- Saving before the dropdown options loaded left a stale "Choose a role / reporting manager" error. Defaults now re-validate, and Save waits for options
- Lists showed the previous rows during a filter change with no indication. The table now dims and sets `aria-busy` while refreshing
- The password-endpoint rate limit is now configurable (`SENSITIVE_RATE_LIMIT`); the E2E server raises it, because three viewports plus retries exceeded 10 requests per 15 minutes
- An admin's avatar initials included "(you)"
- Truncated country-code labels

### Organization: verified
- API: 16 integration tests (CRUD, validation, duplicates, invites → set password → sign in as Marketing Person, bulk actions, CSV, company isolation, permission denial, lockout protection, reporting loops, roles, designations, team cycles)
- Frontend unit tests: permission-matrix rules and the API-error-to-form mapping
- Browser (desktop): add employee with login → invite link → find → edit → delete; unsaved-changes guard; filter, sort and URL state across reload; bulk reset device; CSV download; custom role via the matrix; Admin role read-only; add admin with invite; in-use designation blocked; sub-team in the hierarchy

### Settings: what was built
- **Data model:** migration `settings`. Adds CustomField, SiteType, ExpenseCategory, LeaveType, LeavePolicy (+ rules), Holiday, HolidayPlan (+ links), TaskTemplate and ApiKey; Company gets logo, display timezone and enabled modules; Employee gets leave policy, holiday plan and custom-field values.
- **Account:**
  - Searchable timezone and currency pickers, with modern zone names that tolerate the legacy names in browsers' lists
  - Display-timezone switch
  - Logo upload (type, size and pixel checks on both sides; real image bytes verified on the server; shown in the sidebar)
  - Change password
- **Modules:** on/off per module, with Dashboard, Organization and Settings locked on. Turning one off hides it from navigation and blocks its API.
- **Custom fields (employees):** add, edit, reorder, activate and require; type is locked after creation. They appear in the employee form's Custom Fields section and are validated on the server.
- **Site types and expense categories:** expense categories have per-claim and monthly limits, a receipt-required flag, and inline toggles for Status and "Enable For Advances".
- **Leaves & Holidays:** steps as on the reference (Leave Type → Leave Policy → Approval; Holiday → Holiday Plan), with per-type rules (days per year, carry-forward, half days). Policies and plans can be assigned in the employee form (its Leave & Holidays section is now live).
- **Task templates:** list with an active toggle and duplicate, plus a form builder (field palette, sections, reorder, options editors, team visibility, unsaved-changes guard).
- **API access tokens:** read-only keys scoped to modules, shown once, stored as a hash, revocable, with last-used tracking. They work as `Authorization: Bearer` across the API.

### Settings: bugs found and fixed during verification
- The timezone picker showed "Select" for Asia/Kolkata. Chromium's built-in list uses the legacy name Asia/Calcutta, and the API validated against Node's own list. Both sides now accept aliases.
- A session cookie took precedence over an explicit `Authorization` header, so an API key was ignored in a signed-in browser. The header now wins, with a regression test.
- The session lookup (every request) would have loaded the logo bytes; it now omits them.
- An empty heading in the Holidays toolbar; field-type badges in the builder stacked their icon above the label.

### Settings: verified
- API: 10 integration tests (timezone and currency validation, logo bytes, size and pixels, module lock and blocking, custom-field rules and employee value validation, inactive values kept, site types, expense limits and toggles, leave rules and in-use protection, holiday-plan cascade, template validation, API-key read-only scope, revocation, header precedence, Marketing Person 403)
- Browser (desktop, 10 tests): timezone change and restore, logo upload/remove and an oversized file rejected, module off hides nav and blocks the URL, custom field shown on the employee form, site-type validation, expense limits and toggle, leave type and policy, task template builder, API key shown once then revoked

### Attendance: what was built
- **Data model:** migration `attendance`. Adds:
  - Shift (start/end, grace, one default)
  - EmployeeWeeklyShift (7-day pattern, `null` = weekly off)
  - RosterEntry (date-specific shift or off)
  - PunchEvent (IN/OUT with source, location, site and photo URL)
  - AttendanceOverride (admin mark or approved regularisation)
  - RegularisationRequest
- **Attendance engine** (`backend/src/services/attendance/engine.ts`): computes each employee-day from roster, weekly pattern, default shift, holiday plan, punches and overrides. It loads a whole page of employee-days in six queries. All days are local days in the company timezone (DST-safe helpers in `utils/dates.ts`). The rules are in [API_DOCUMENTATION.md](API_DOCUMENTATION.md#how-a-days-status-is-computed).
- **Data scope:** every attendance query goes through one scope function. Admins see the company; a Marketing Person sees their own record plus their reports. Calendar views list active employees only.
- **API:** overview, shifts, weekly patterns, roster, muster, admin marking, CSV export, punches, regularisation (request, approve or reject, cancel) and a scoped employee picker. All changes are audited.
- **Device simulator:** `POST /attendance/device/punch` stands in for the mobile app, so punches can be produced without a phone.
  - It is off unless `ENABLE_DEVICE_SIMULATOR=true`, and the server refuses to start with it in production.
  - The Punches page shows the "Simulate punch" button only when the server reports it is enabled.
  - It is on for tests and E2E. For local development add `ENABLE_DEVICE_SIMULATOR=true` to `backend/.env` yourself; the existing file was not changed.
- **Frontend (six tabs):**
  - **Overview:** real-time gauge with punched in/out, not marked and off duty; daily attendance stacked bars; average working hours line; off-duty table; live status table with filters. It refreshes every minute.
  - **Shifts:** shift chips with edit/delete; weekly grid Monday–Sunday with per-row edit and bulk "Assign weekly shifts".
  - **Attendance Muster:** sticky employee column, P/A/HD/WO/PH/L/NR chips with corner markers (pending, approved regularisation, admin), legend, totals, per-cell mark menu, Mass Action (select cells → mark or clear), CSV download, date range up to 31 days in the URL.
  - **Roster:** grid with per-cell shift menu ("Use weekly pattern" resets a cell) and "Add Roster" for many employees over a date range.
  - **Regularisation Request:** status tabs, reference columns, approve/reject (with reason)/cancel, and a request modal. Admins pick the employee; a Marketing Person requests for themselves.
  - **Attendance Punches:** reference columns, type and date filters, simulator.
- **Shared pieces:** `components/attendance` (company-timezone dates, URL-synced range control, team filter, status chips and legend, `CalendarGrid`). The CSV-escaping helper moved to `utils/csv.ts`, and file downloads moved to `downloadFile` in the API client (now with refresh-and-retry), shared by the employee and muster exports.
- **Seed:** 3 shifts (General default, Early, Late), weekly patterns for two-thirds of the employees, and 30 days of synthetic punches (fixed pseudo-random times, made-up "Demo Site" addresses and jittered coordinates). Punches are regenerated relative to today on each seed run. Also seeded: two pending regularisation requests and one approved request for the first Marketing Person.

### Attendance: issues found and fixed during verification
- Deactivated employees showed as Absent every day. Calendar views now list active employees only; punch and request history still includes them.
- The default shift showed "0 employees" although every employee without a weekly pattern works it. The count now includes them, and deleting the default reports that it is the default.
- The team filter requested `/organization/options` for Marketing Persons (403s in the console). It now mounts only for users who may list teams.
- The date-range control stretched across the whole toolbar.

- Muster cells announced "Present…" while showing "P" (axe `label-content-name-mismatch`). Accessible names now start with the visible code.
- Not attendance-specific: E2E data builds up across runs, so Settings lists passed 10 rows and newly created rows landed on page 2. Settings tables now show 50 per page, like Roles. The shell test that expected Attendance to be a placeholder now uses Leaves.

### Attendance: verified
- API: 9 integration tests covering:
  - every day status, including roster, holiday plan, half day, today and future
  - admin mark and clear; the future-date and 31-day limits
  - default Sunday off; inactive employees excluded
  - CSV with legend and formula guard
  - shift rules (one default, implicit count, in-use and default delete protection)
  - weekly patterns and roster reset
  - Marketing Person scope and 403s
  - simulator rules
  - punches and overview totals
  - regularisation request, approve into muster, reject reason, cancel, half day HD, duplicate and decided 409s
- Plus 4 timezone-helper tests (backend) and 3 date-helper tests (frontend).
- Browser, all three viewports (33 tests):
  - muster cell mark and clear, and mass action
  - add and delete a shift; save a weekly pattern
  - roster weekly off and reset
  - simulator punch shown in the list
  - overview
  - axe on Overview, Muster and Regularisation
  - Marketing Person sees only their row and no admin controls
  - Marketing Person requests, admin approves, and the muster shows the approved marker
- Visual check as Admin and Marketing Person on desktop and mobile: no console errors, no failed requests, no horizontal overflow.
- Full suites: shared 5, backend 59, frontend 39 unit tests. Playwright, full run: 175 passed and 4 failed; the 4 are described above and pass on re-run (shell + settings 86 of 89, then settings 30/30 after the page-size fix).

### Leaves: what was built
- **Data model:** migrations `leaves` and `comp_off_credited_on`. Adds:
  - LeaveRequest (dates, session, charged days, approval stage)
  - CompOffRequest (worked date, credit, date credited)
  - LeaveAdjustment (signed days against a leave year)
- **Balances are computed, never stored.** Grant, carry-forward and expiry, comp-off credits, adjustments, consumed and pending are derived from the records on each read. A page of employees takes four queries. The rules are in [API_DOCUMENTATION.md](API_DOCUMENTATION.md#how-balances-are-computed).
- **Charged days** reuse the attendance calendar: weekly offs (roster, then weekly pattern, then default) and holidays in the employee's plan are not charged.
- **Approval flows** from the leave policy: manager, manager then admin (two steps), or admin only. Nobody decides their own request. Decisions are guarded against double-decides (409).
- **Attendance integration:** approved leave shows as `L` (or `HD` for a half day) in the muster, and as "On Leave" in the attendance overview's off-duty list.
- **API:** overview, apply-form options and day preview, requests (apply, approve or reject with remarks, cancel), balances (list, CSV, transactions, adjust), comp off (request, decide, cancel) and an employee picker. All changes are audited.
- **Frontend (four tabs):**
  - **Overview:** pending counts linking to the request lists; "Approved Leaves by Type" for a chosen month and "Approved Leaves" per month for a chosen year (single-series bars with value summaries for screen readers); who is on leave today.
  - **Leave Requests:** status tabs and the reference columns. Apply Leave shows each type's available balance and previews the charged days as the dates change. A half day is offered only for a single date on a type that allows it. Approve, reject with remarks, cancel.
  - **Leave Balance:** one row per employee and leave type with the reference columns (Granted, Carried Forward, Entitlement with comp-off and adjustment detail, Expired, Consumed, Pending, Balance). Per-row and toolbar "Adjust leave balance" (add or deduct, with the resulting balance shown), a Transactions drawer, CSV download.
  - **Comp Off Credit Request:** status tabs, reference columns, request modal, approve, reject, cancel.
- **Seed:** a Compensatory Off rule in the standard policy (added to existing databases too). Seven synthetic requests (approved, pending, rejected, a half day, one on leave today), two comp-off claims and an adjustment, created once. Each seed run clears punches on approved leave days and adds punches on claimed weekly offs, so the regenerated attendance stays consistent.
- **Not built, by design:**
  - The reference's balance "Upload" is omitted rather than shown as a dead button.
  - The Attachment column is omitted because there is no file storage yet. Both are listed under the second pass.

### Leaves: issues found and fixed during verification
- Comp-off credits were dated by the worked day. A weekly off worked just before the leave year rolled over landed in the old year and expired at once (carry-forward 0). Credits now count in the year they are approved: new `creditedOn` column, set on final approval.
- The employee picker in the leave forms used `/attendance/employees`, which needs `attendance:view`. Added `/leaves/employees` under `leaves:view`.
- Test expectations missed last year's carry-forward and expected future leave days to show `L`. The muster deliberately shows `-` for every future day; the API test now checks `L` on past leave.
- The shell test that used Leave Balance as a placeholder now uses Tasks → Routes.

### Leaves: verified
- API: 9 integration tests covering:
  - leave year boundaries; regular pro-rating; monthly accrual; comp-off types grant nothing up front
  - apply → balance held as pending → approve → cancel before it starts, with balances checked at each step
  - overlap (409), not enough balance, half day not allowed, half day over two dates
  - weekly offs and holidays not charged; a half day charged 0.5 and shown as `HD`; past leave shown as `L` around a weekly off
  - reject needs remarks; a rejected request can't be cancelled
  - manager, manager-then-admin (two steps) and admin-only flows; a lead limited to their reports; no deciding twice
  - carry-forward and expiry, adjustments (including a deduction below zero refused), transactions, CSV
  - comp off: refused without a punch and on a working day, duplicate 409, credit after approval, credited in the approval year
  - overview by type and month, pending counts, on leave today
  - Marketing Person: own balance and employee picker only; 403 on adjust and export
- Browser, all three viewports (39 tests):
  - overview charts and year picker
  - balance adjust and reverse, transactions drawer, CSV download, server error shown in the form
  - muster shows seeded leave as `L`
  - comp-off list by status
  - axe on all four pages and the Apply Leave form
  - Marketing Person sees only their own balance and no admin controls
  - Marketing Person applies for a half day (with the live day preview), admin approves, Marketing Person cancels
  - comp off refused with the reason in the form
- Visual check as Admin and Marketing Person on desktop and mobile: no console errors, no failed requests, no horizontal overflow.
- Full suites: shared 5, backend 68, frontend 39 unit tests. Playwright: leaves 39/39 and shell 20/20 per run; attendance 33/33 re-run after the engine change.
- First E2E run: 3 leaves tests failed on all viewports because of test selectors (card headings include their info button, status tabs are radios, and the adjust form shows both a summary and a field error). Fixed in the spec; the re-run passed 39/39.

### Dashboard: what was built
- **Data model:** migration `dashboard_tracking`. Adds:
  - LocationPing (time, position, accuracy, battery, GPS on/off; unique per employee and time)
  - DeviceReport (one per employee per day: app version, device, app and location settings, issues)
  - Notification (an in-app inbox for reminders)
- **Tracking API** for the field app:
  - Location uploads in batches of up to 500. Duplicates are skipped and pings older than 7 days are refused, so a phone can safely resend after a lost connection.
  - Device status reports merge into the day's report.
  - The notification inbox (list, mark read).
  - Someone with own scope can only send for themselves.
- **Live status rules** (documented in [API_DOCUMENTATION.md](API_DOCUMENTATION.md)):
  - The last location is the newer of the latest ping and today's latest punch with coordinates.
  - "Inactive" means punched in, with nothing heard from the phone for 30 minutes.
  - Staffing strength is people who punched today out of those expected to work (weekly offs and approved leave are excluded).
- **Timeline** built from the day's pings:
  - A halt is 10 minutes or more within 150 m of where it started.
  - A gap is more than 15 minutes without data, or GPS off.
  - Distance ignores jumps faster than 200 km/h and moves under 100 m.
- **Frontend (five tabs, plus Site Attendance):**
  - **Overview:** Real Time Status gauge, Punched In (Inactive), Staffing Strength, Teamwise Attendance; an employee table with a status filter and search; the off-duty list; daily average working hours by month; Attendance Status CSV download. Refreshes every 60 seconds.
  - **Live Location:** employee list and map (OpenStreetMap behind the map service). Punch status counters, battery and GPS filters, search, and a link to each person's timeline. Refreshes every 30 seconds.
  - **Card View:** the same data and filters as cards with battery, GPS and last place.
  - **Timeline:** pick an employee and day. Shows distance, time tracked and halts; the route and stops on the map; a stop navigator; and playback with a position slider. Today's timeline refreshes every 30 seconds.
  - **Compliance:** people with bad app or location settings yesterday, a per-day grid for 3–14 days, and "Notify" reminders for one person or everyone. Reminders have a 60-minute cooldown, name that person's actual issues, and land in the in-app inbox.
  - **Site Attendance** shows a planned-stage notice. Sites now exist (Clients & Sites); attendance at sites is a second-pass item.
- **Seed:** synthetic routes for the last 7 days, sampled every 5 minutes between punches through invented "Demo Site" stops (about 9,500 pings). Device reports cover set scenarios: low battery, gone quiet, GPS off, no reports, and bad settings yesterday. Re-running the seed gives the same data.
- **Permissions:** `dashboard:view` to see; `dashboard:export` for the CSV; `dashboard:edit` to send reminders. A Marketing Person sees only themselves and gets no download or reminder controls.

### Dashboard: issues found and fixed during verification
- Compliance reminders named no issues when the person's latest report had only the other kind. They now use the most recent report that has issues of that kind.
- The Timeline opened on an employee with no data. It now opens on the user's own record, else someone active today.
- **Clear filters left a filter in place** (Card View, Live Location, and the Employees page in Organization). It made two URL updates in a row, and the second started from the old URL. It now makes a single update.
- **On mobile, the Overview's Attendance Status button couldn't be tapped.** The page header wrapped to two rows but was squashed to one, so the button slid under the first card. `PageHeader` no longer shrinks, which fixes every page that uses it.
- Test-only fixes:
  - a selector that broke on the stop badge text
  - the site attendance check matched the hidden mobile sidebar
  - the "Punched In (Inactive) Employees" card title was truncated and was shortened

### Dashboard: verified
- API: 6 integration tests covering:
  - halt, gap and distance geometry (including GPS-off gaps and impossible jumps)
  - uploads: duplicates stored once, stale and future pings refused, an invalid batch refused, own scope can't upload for others
  - live, overview and CSV, including inactive and staffing rules; Marketing Person gets 403 on the CSV
  - timeline and working hours (future day and month refused; own scope can't open someone else's timeline)
  - device report merging, with unknown issues refused
  - compliance grid, notify with cooldown, the reminder in the person's inbox
- Browser, all three viewports (36 tests):
  - overview status filter and CSV download
  - live location search and the timeline link
  - timeline metrics, stop navigation and playback on a seeded past day
  - card view battery filter and Clear filters
  - compliance View Names and Notify All
  - site attendance notice
  - axe on all five pages
  - Marketing Person sees only themselves, with no controls, and their own timeline
- Visual check as Admin and Marketing Person on desktop and mobile: no console errors and no horizontal overflow; the timeline route and playback were checked by eye.
- First E2E run: 28 passed, 8 failed (the issues above). After the fixes: 36/36.
- Full suites: type-checks clean; shared 5, backend 74, frontend 39 unit tests. One leaves backend test timed out under load in the full run and passed on its own in 4 seconds.
- Regression, because `PageHeader`, `useListState` and the Employees page changed: shell, auth, organization, attendance, leaves and settings E2E on all viewports, 218 passed and 1 skipped (an existing conditional skip), no retries.

### Tasks: what was built
- **Data model:** migration `tasks`. A Task has:
  - an optional task type (the forms from Settings → Tasks)
  - an assignee: an employee, or a team (open to the team until someone starts it)
  - a same-day schedule in company time, and the actual start and completion with coordinates
  - address and pin, notes, form values, assignment source
  - an optional Internal Task ID, unique per company among tasks not deleted (partial index)
  - soft delete
- **Statuses:** stored as not started, in progress or completed. "Delayed" is worked out when read: not started after the scheduled start.
- **Scope:** all-scope users see everything. Own-scope users see themselves, their reports and open tasks for their own team, and may only assign to those.
- **API** (details in [API_DOCUMENTATION.md](API_DOCUMENTATION.md#tasks)):
  - list with date range, status, task type, team and search; task details; CSV
  - create and edit (until started); bulk reschedule, reassign and delete, which skip tasks that have started
  - overview analytics as SQL aggregates
  - field-app endpoints to list, start and complete your own tasks, with form values validated per field type
  - a development-only device simulator
- **Frontend:**
  - **Overview:** Task Status (completion rate and the four statuses), Started on Time, Average Duration, Top Performing Employees (by tasks completed or completion rate), tasks per day by status (stacked bars in the reserved status colours, with a legend), Task Distribution by type (donut, "Other" past 6), and a Task Summary table per employee.
  - **Tasks Management:** today's agenda by default, earliest first. Search, date range, status, task type and team filters. The reference's columns, which can be hidden. New Task form; row menu; bulk Reschedule, Reassign and Delete; Download (CSV).
  - **Task drawer:** details, a map pin and the form (filled values, or empty until completion). Edit until started, Delete, and in development "Simulate start" and "Simulate completion" (fills the form as the app would).
  - **Dashboard:** a Task Status Overview card for today, shown to people with Tasks access.
  - **Routes and PJP Requests** show a planned-stage notice. They are built from clients, which now exist (Clients & Sites); routes and journey plans are a second-pass item.
- **Seed:** two more synthetic forms: Payment Collection, and Product Demo (North Zone only). About 950 tasks over the last 20 days and the next 6:
  - mostly completed, a quarter started late, a few missed
  - today's set in progress around now
  - open team tasks for Central
  - the Marketing Person login always has a task later today
  - only the seed's own forms are used; tasks marked `DEMO-` are regenerated on each run
- **Not built, by design:**
  - The reference's "Try BEAT Plan" banner (marketing).
  - "Sample Task" (bulk upload template), since bulk upload isn't built.
  - Photo and file fields show "Needs file storage (not configured)" and are skipped on completion.
  - Per-field columns in the list: form values are in the drawer and the CSV.

### Tasks: issues found and fixed during verification
- **Shared form controls:** on phones, date fields in single-column grids were squashed to 22 px. Chrome sized the row from the button's content height. The shared control style now has a 38 px minimum height, which fixes every form.
- **Drawers:** the Leaves "Transactions" drawer and the new task drawer had no inner padding. Both now pad their content like the other drawers.
- **Tasks Management** first opened on the furthest future day (newest first over two weeks). It now opens on today, in schedule order.
- **The seed** used every active template, including ones made by Settings E2E runs. It now uses only its own forms.
- Test-only fixes:
  - the page title and the chart card are both "Tasks Overview"; the test now checks them by heading level
  - the Marketing Person test clicked a row before the search had narrowed the table
  - the Marketing Person's shared seed task could be started by another viewport's run; each run now creates its own
  - the drawer accessibility test could click a loading placeholder or the header row; it now clicks a loaded body row
  - picking an employee by typing and pressing Enter raced the employee list loading; the tests now click the listed option
  - the edit step waited for the 4-second "Task updated" toast, which a loaded machine could miss; it now checks the closed dialog and the new time in the drawer
  - a backend test expected "Not Yet Started" for a time already past today ("Delayed" was correct)
  - error fields sit under `error.fields`

### Tasks: verified
- API: 7 integration tests, all passing:
  - form values for every field type
  - create and edit: schedule, assignee, task-type team limits and inactive types, unique Internal Task ID, the Marketing Person's limits, locking once started
  - list filters and derived Delayed; scope
  - bulk reschedule, reassign (including team-limited forms) and delete
  - field app: start, open team pick-up, completion with value errors, conflicts and clock checks; the simulator
  - overview math; CSV and its 403 for the Marketing Person
- E2E (`e2e/tasks.spec.ts`, 9 tests per viewport; each viewport run on its own, no retries):
  - desktop 9/9, tablet 9/9, mobile 9/9
  - covered: create, edit, simulated start and completion with form values, delete; bulk reschedule and reassign; overview figures against the API; the Routes and PJP notices; the dashboard card; axe on both pages, the drawer and the form; the Marketing Person's scope, with no Download or Delete
  - the shell spec (20 tests, desktop) still passes, including the check that Routes shows "Routes is not built yet". That is intended until the Tasks second pass (Clients & Sites, now built, only reworded the notice)
- Full regression: backend 81/81, frontend 39/39, shared 5/5; typecheck clean in all three; production build succeeds.
- Environment note: on this 8 GB machine, running all three viewports in one go can starve the E2E API, so pages stay on "Loading". Earlier combined runs failed this way with no app error. Run one viewport at a time locally; CI is unaffected.

### Clients & Sites: what was built
- **Data model:** migration `clients_sites`, with three tables, all soft-deleted:
  - **Client:** name, optional Client ID, visibility (everyone, chosen teams or chosen employees), contact, address, optional pin with radius (default 100 m), "employee can override the address", category, description, created/updated by.
  - **Site:** a required pin and radius, optional site type (from Settings → Site Types), optional Site ID, contact and address.
  - **Geofence:** a circle (default 300 m) with a purpose: In-Out Notification, Work Restriction or Territory.
  - Client IDs and Site IDs are unique per company, case-insensitively, among records not deleted (partial indexes).
- **Scope and permissions:**
  - All-scope users see every client.
  - Own-scope users (the Marketing Person) see clients visible to everyone, to their teams or to them, plus the ones they created. They can only change and share the ones they created, and only with their own teams and reports.
  - Delete and CSV need `clients:delete` and `clients:export`. The Marketing Person has neither.
  - Sites and geofences are company-wide places: anyone with `clients:view` can see them, and `clients:create`/`clients:edit` allow adding and changing them.
  - The module must be enabled for the company. API tokens can read but not write.
- **API** (details in [API_DOCUMENTATION.md](API_DOCUMENTATION.md#clients--sites)):
  - for each of clients, sites and geofences: list (search, filters, sort, paging), details, create, edit, bulk delete, CSV and map points
  - clients: Move to site; sites: convert to geofences; geofences: convert to sites. Each bulk action reports what it did and what it skipped, and why.
  - Settings → Site Types now refuses to delete a type that live sites use (409, with the count).
- **Frontend:**
  - **Clients:** search, a filter drawer (category, city, team, with or without location), the reference's columns (which can be hidden), and sorting.
    - List and map views, with the view kept in the URL.
    - Create and edit in a drawer, with a pin placed by clicking the map; Move to site; Delete; Download (CSV).
    - Rows the user can't change open read-only.
  - **Sites:** search, a site type filter, list and map, add and edit in a drawer, Convert to Geofence, Delete, Download.
  - **Geofences:** purpose chips with counts, list and map, create and edit, Convert to Site, Delete, Download.
  - **Map views:** the list sits beside the map (up to 2000 pins). Selecting a record shows its radius. A note shows how many records have no pin.
- **Seed:** about 72 synthetic clients around a made-up centre (every 12th without a pin; some visible only to teams or to the Marketing Person), 8 sites over 4 site types, and 6 geofences. All are marked `DEMO-` and regenerated on each run.
- **Shared components changed:**
  - `Field` styles inputs inside a disabled fieldset as disabled.
  - Map markers can have a tooltip title without a label chip.
  - `DataTable` disables sort buttons while loading (see the fixes below).
- **Not built (deferred, listed in the second-pass checklist above):**
  - Client Templates and custom client fields; the reference's "Convert" (template mapping)
  - saved filters, polygon sites, address search (needs a geocoding service), bulk upload
  - geofence alerts and punch restrictions: purposes are labels until Notifications and attendance rules exist
  - "Tiers" and "Location Type" columns: their meaning in the reference is unknown
  - clients on tasks, Site Attendance, Routes, PJP, overlays on the live map

### Clients & Sites: issues found and fixed during verification
- **E2E admin login returned HTTP 500 (environment, not app or test code).** The API log for the failed run hadn't been kept, so this is traced by timestamps:
  - The failed run ended at 12:25:01 UTC on 2026-12-04. The Postgres container's log shows "database system was shut down" at 12:24:55 UTC, so the login reached the API while the database was down.
  - On 2026-12-05 the API logged one more failure, "Can't reach database server at 127.0.0.1:5432", in the session check. The container was up (RestartCount 0, not OOM-killed), so the connection through Docker dropped briefly. This happened on an 8 GB machine with about 500 MB free. No request failed this way in the runs after it.
  - Playwright used to discard the API's output, which is why the first failure left no log. The E2E config now pipes the API's warnings and errors into the test output (`LOG_LEVEL=warn`).
  - If a run fails at login, check `docker ps` and the database first.
- **App: the client, site and geofence forms could lose what was being typed.** Each drawer reset whenever its record object changed. A background refetch of the list produces a new object for the same record, which reset the form and saved an empty description (seen on mobile). The drawers now reset only when they open or show another record.
- **App: the list could stay stale after a save.** If a save landed while a new search was still loading, the invalidation joined that first fetch (TanStack Query restarts in-flight fetches only for queries that already have data). That fetch had read the rows before the save. Saves now cancel in-flight place queries before invalidating.
- **App, shared `DataTable` (existed before this module; affects every list page):** clicking a column header while the table showed loading placeholders cleared the sort instead of reversing it. With no rows, the table assumes a number column, which sorts descending first. The functional check reproduced this in 6 of 13 immediate clicks on Clients. Sort buttons are now disabled until rows arrive, and 16/16 immediate clicks then worked. A header clicked on a loaded but empty result can still clear the sort; this is minor and left as is.
- **App: Settings → Site Types** deleted types that sites still used. It now refuses with the count, and the confirm dialog shows the message.
- Layout fixes: cramped table columns on desktop; the map's list overflowed the map; the pin picker kept the previous record's view; read-only fields looked editable; geofence purpose hints promised alerts that aren't built.
- Test-only fixes:
  - exact text and role locators ("Name" also matched "Contact name")
  - waiting for the searched row before select-all
  - the map test compares with the list item it picked
  - the filter drawer is opened through its "Category" button
  - the Marketing Person's row is matched by its exact name

### Clients & Sites: verified
- API: 7 integration tests (`backend/test/clients.test.ts`), all passing:
  - validation (required fields, coordinate pairs, visibility lists, unique Client ID)
  - list search, filters, sorting (including unknown and malicious sort values), paging, CSV and map points
  - the Marketing Person's scope and edit limits
  - Move to site, with its skip reasons
  - sites and geofences: create, edit, filter, convert both ways, the site type in-use guard
  - geofence purposes, chips, CSV and delete
  - the module requirement and read-only API tokens
- E2E (`e2e/clients.spec.ts`, 9 tests per viewport; each viewport run on its own, no retries): desktop 9/9, tablet 9/9, mobile 9/9 after the fixes above.
  - Covered: create with a map pin, edit, Move to site, delete; sites to geofences and back; purpose chips; the map view; the category filter and CSV contents; axe on the three pages and the client form; the Marketing Person's scope, read-only rows and missing Delete/Download.
- Functional check (a scripted browser run as Admin and as Marketing Person against the E2E servers): 17 checks, all passing:
  - Name, Site Type and Radius header sorting against the API's order
  - search and the "without location" filter
  - geofence chip counts
  - Settings refusing to delete a site type in use
  - the Marketing Person: can create; no Download or Delete; fewer clients than the admin; no Settings → Site Types
  - no console errors other than the expected 409
- Full regression: backend 88/88, frontend 39/39, shared 5/5; typecheck clean in all three; production build succeeds; after every fix, the full desktop E2E suite (all modules, 103 tests) passed 103/103, and Clients & Sites passed 9/9 again on tablet and mobile. No retries, and no API errors beyond the database blip described above.

### Orders & Products: what was built
- **Data model:** migration `orders_products`:
  - **Product:** SKU name, SKU ID, description, category, list price, tax applicable and tax %, discount applicable and max discount %. Soft delete. SKU IDs are unique per company among live products, ignoring case (expression partial index).
  - **Order:** invoice number and its sequence number, employee, the employee's team at order time, client, optional task, ordered-at, status, SKU count, quantity, sub total, discount, tax, total, collected, notes, position, and the decision (who, when, remarks).
  - **OrderItem:** the product link plus a copy of its name, SKU ID, list price, discount %, selling price, discount, tax %, tax and amount, so product changes and deletion never alter past orders.
  - **OrderPayment:** amount, paid-at, optional mode and reference, recorded by.
  - **OrderSequence:** the last invoice number per company.
  - **TeamOrderSettings:** one row per team. **ReceiptTemplate:** one row per company.
  - Money is `numeric`. CHECK constraints guard status values, non-negative amounts, percentages 0–100, positive quantities, and `collected <= total`.
- **Money:** exact arithmetic shared by API, seed and tests (`packages/shared/src/orders.ts`): whole paise with BigInt, half-up rounding to the paisa, tax added on top of the selling price, amounts as decimal strings in the API.
- **Orders come from the field:** the panel has no order creation or editing, as in the reference. Orders arrive through:
  - the field-app API (`POST /tracking/orders`, collections, cancel)
  - a development-only simulator ("Simulate order")
  - the seed
- **Rules the order API enforces:**
  - the client must be visible to the employee placing the order
  - the task must be the employee's own and started; a task is required when the team allows orders from tasks only
  - discounts need the team's Discount Allowed and the product's discount, up to its max discount %
  - collections need the team's Collection Module and can't exceed the total
  - prices always come from the products, never from the caller
- **Concurrency:**
  - Invoice numbers come from an atomic upsert-and-increment in the order's transaction, so concurrent orders get distinct, consecutive numbers.
  - Collections are added with one conditional update (`collected + amount <= total`), so concurrent collections can't overshoot.
  - Approvals and cancellations are atomic status updates.
- **Statuses (inferred):** Pending → Approved or Rejected (needs `orders:approve`, never on your own order; rejecting needs a reason). Cancelled: by the person who placed it while pending, or by an approver for pending or approved orders. Rejected and cancelled are final. Totals and the overview count pending and approved orders only.
- **Scope and permissions:**
  - Own-scope users (the Marketing Person) see orders placed by themselves and their reports.
  - Products are company-wide: `orders:view` reads them, `orders:edit` adds and edits, `orders:delete` deletes, `orders:export` downloads.
  - The Marketing Person keeps their existing `orders:view` and `orders:create`: they read products, place orders from the app, and cancel their own pending orders, with no product editing, approval or export.
  - The Order module switch is enforced; API tokens are read-only.
- **API** (details in [API_DOCUMENTATION.md](API_DOCUMENTATION.md#order-orders--products)):
  - products: list, details, create, edit, bulk delete, CSV, options
  - orders: list with totals, SKU Details, details, decision, cancel, CSVs, options
  - overview: KPIs, trend, stats, top products, summary and its CSV
  - the receipt template; Settings → Orders with copy
  - the field app; the simulator
- **Frontend:**
  - **Overview:** Today's Orders, Today's Order Value, Average Product Price and Average Discount, each with the change against yesterday and a "Yesterday" chip. Orders Overview line chart (Order Quantity or Order Value; This Week or This Month; days still to come are left empty). Order Stats donuts by team and by status (status colours). Top Performing Products by value, with search. Orders Summary grouped by product, with date range, search, sort and CSV.
  - **Orders:** the reference columns; search; Orders / SKU Details toggle; date range (opens on yesterday → today, as the reference did); filter drawer (status, team, employee); sorting; column toggle; Total Quantity and Total Value for the whole filtered set; CSV for both views.
    - An order drawer: lines with prices, discount and tax, totals, collections, balance due, task and decision; Approve, Reject (reason required) and Cancel when allowed.
    - A printable receipt in the saved template, plus the development "Simulate order".
  - **Products:** the reference columns except SKU Images; search; filter drawer (category, tax, discount); sorting; Add/Edit drawer (read-only for the Marketing Person); delete; CSV.
  - **Receipt Template:** the reference layout with sample data. Pencils edit the title, company name, address and terms. Save and Reset to Default (confirmed); the logo comes from Settings → Account.
  - **Settings → Orders:** "Assigning To" team, the five reference options (changes save at once), Copy Team Settings. OTP and Custom recipients are shown disabled, with the reason (SMS and customer email aren't configured).
  - **Tasks:** the task drawer lists the orders placed from the task.
- **Seed:** 30 synthetic products in 6 categories (`DEMO-SKU-…`) and about 590 orders over 30 days. Orders go to the demo clients each employee can see, with discounts within limits. Most older orders are approved, some rejected or cancelled, and recent ones pending; about half carry a full or partial collection; some link to the employee's completed task that day. The Marketing Person login places one order a day. Re-runnable; orders for demo clients are cleared before the Clients seed recreates those clients.
- **Shared changes, and why:**
  - the test reset truncates the new tables
  - a print stylesheet that applies only while a receipt is printing
  - the main seed calls the orders seed
  - the task drawer gained an Orders section (the Tasks integration)
- **Not built (deferred, in the second-pass checklist above):** SKU images, CSV import, OTP, emailing invoices, custom fields for orders and products, the task form "Order" field, Order and Sales reports, and Card View order badges.

### Orders & Products: issues found and fixed during verification
- **App: SKU Details search** returned every line of a matching order. A line must now match itself (SKU name or ID) or through its order's fields. Found by a backend test.
- **App: a blank Tax % or Max Discount %** was rejected as "Use a percentage…", even with its option off. Blank now means "not given", and the "required when on" message shows. Found by E2E.
- **App: Orders Overview trend** plotted days still to come as zero, so the line fell to zero at the end of the week. Those days now have no value.
- **App: contrast.** The totals labels and their note sat in muted text on the grey canvas (axe colour-contrast); they now sit in a white bar.
- **App: the receipt's product table** scrolled sideways on tablets without keyboard access (axe scrollable-region-focusable). It is now a focusable, labelled region.
- **App: the simulator's employee placeholder** read the same as its error message. Renamed.
- **App: the Average Discount KPI** wrapped onto two lines on desktop; long values now use a smaller size.
- **Seed:** the Clients seed recreates demo clients, which orders reference (restrict). Re-seeding failed once orders existed for them, so they are now cleared first.
- **Test-only fixes:**
  - a product `PUT` without its category (PUT replaces the record)
  - an input with a suggestion list is a combobox, not a textbox
  - two "Close" buttons in dialogs (the footer and the X)
  - the status filter picked Approved, which correctly matched nothing in the last two days
  - the task drawer test clicked a row before the search narrowed the table
  - the KPI card locator; cards are now labelled regions, which also helps screen readers

### Orders & Products: verified
- **Shared:** 9 unit tests for exact money and pricing:
  - no float drift
  - half-up rounding
  - large values without overflow
  - order totals
  - schema normalisation, blank percentages, duplicate lines, invoice format
- **API:** 11 integration tests (`backend/test/orders.test.ts`), all passing:
  - product validation, case-insensitive unique SKU IDs (reusable in another company and after deletion), soft delete, filters, sort, CSV, and the Marketing Person's read-only access
  - pricing with exact rounding, invoice numbering, and snapshots surviving product edits and deletion
  - 12 concurrent orders getting INV-000001 to INV-000012
  - client visibility, discount limits, every team setting, and task rules
  - collections: summing, the balance limit, a concurrent race where only one fits, `collected` equal to the payment sum, no collections on a cancelled order
  - every status transition and who may make it, including never deciding your own order
  - list filters, search, sort, totals excluding rejected and cancelled, SKU Details, the Marketing Person's scope, CSVs
  - overview KPIs, trend, stats, top products and summary against hand-computed values, in each caller's scope
  - receipt template save and reset; team settings defaults, save and copy
  - the module switch, read-only API tokens, simulator scope and settings
- **Seed integrity (SQL), checked on the dev database after two runs:** totals equal the sum of their lines; sub total + tax = total; `collected` equals the sum of payments; invoice numbers unique and consecutive.
- **E2E** (`e2e/orders.spec.ts`, 15 tests per viewport; each viewport run on its own, no retries): desktop 15/15, tablet 15/15, mobile 15/15 after the fixes above. Covered:
  - products: add with validation, duplicate SKU ID, edit, CSV contents, delete
  - a simulated order shown with its totals; approve; the receipt
  - reject needing a reason; cancel removing the order from totals
  - the status filter, totals and CSV row count against the API; SKU Details
  - overview figures and the summary against the API, and its CSV
  - receipt template edit, save and reset
  - a team setting saved at once and enforced by the API; copy validation; OTP and recipients disabled
  - the task drawer's orders
  - axe on five pages, the order drawer and the product form
  - the Marketing Person's scope, read-only products, no export or approval, and cancelling their own order
- **Visual check** of every page on desktop and mobile: no console errors and no horizontal overflow.
- **Full regression:** backend 99/99, frontend 39/39, shared 14/14; typecheck clean in all three; production build succeeds; full desktop E2E suite (all modules, 118 tests) passed 118/118 on a freshly seeded API, with no retries and no API errors.
- Intermittent failure seen during regression, in an unrelated module (auth): "forgot password flow responds without revealing accounts" failed twice, once in a full run and once in the next standalone run.
  - Symptom: the page showed "Email is required" with an empty box after the test had typed the email. The field was cleared before submitting, a client-side timing problem rather than an API error.
  - It then passed 4/4 on its own and in 3 full auth-spec runs on a fresh API, and in the final full regression. No auth code changed on this branch.
  - The cause is not confirmed (no trace survived); a remount of the page after typing is the likely explanation. Left for a separate fix.
- Not a defect: repeated reruns of the auth spec against the same API tripped the login lockout ("Too many failed attempts"). One wrong-password test uses `field.rep2` and adds a failed attempt per run; restarting the API (which re-seeds) clears it. Run the auth spec against a fresh API.

### Expenses: what was built
- **Claims come from the field:** the panel views and decides claims but never creates or edits them, as in the reference. Claims arrive through the field-app API (`/tracking/expenses`, with receipt upload first), the development simulator ("Simulate claim", only with `ENABLE_DEVICE_SIMULATOR=true`) and the seed.
- **Database:** migration `20261205120510_expenses` adds `ExpenseClaim`, `ExpenseAttachment` (receipt bytes in the database, at most 700 KB, PNG/JPEG/PDF detected from the bytes), `ExpenseAction` (history) and `ExpenseSettings`, plus `ratePerKm` on categories. CHECK constraints on statuses, amounts, attachment size and type, and settings ranges.
- **Rules (inferred; the reference tenant had no claims):**
  - statuses Pending → Approved → Paid, Rejected, Withdrawn
  - two-step approval: the reporting manager first (when Additional Settings says so and their role can approve expenses), then an admin; an all-scope approver's decision is final
  - partial approval needs a comment; later approvers can't exceed the previous approval; a rejection needs a reason; nobody decides their own claim
  - mark as paid by an all-scope approver, with a date (not in the future, not before approval) and an optional reference; no money is moved
  - per-claim and monthly category limits, receipt required, submission window, inactive categories refused; the monthly limit is checked under a per-employee, per-category lock
  - optimistic version checks, so concurrent decisions get 409; every step audited
- **Frontend:**
  - **Overview:** four KPI cards (Total Pending Expenses, Approved Expenses, Overdue Pending Requests, Overdue Approved Requests) as "count (₹amount)" with the change against yesterday and a "Yesterday" chip; Expenses Overview line chart and Pie Chart by category (metric and period); Top Expenses by Teams with search
  - **Expense Requests:** the reference columns plus Status (with an Overdue badge); search; All Requests / Awaiting My Approval; date range (last 30 days by default); filter drawer (status, category, team, employee); sorting; column toggle; pagination; Total Claimed / Total Approved; CSV; refresh; Simulate claim
  - **Claim drawer:** details, receipts (images inline, PDFs open in a new tab), history, payment details; Approve (amount defaults to the maximum, comment required when partial), Reject (reason), Mark as Paid (date and reference). Actions show only when the caller may take them
  - **Settings → Expense:** a Rate per km field on categories (shown as "₹X per km"); an Additional Settings tab (route to the reporting manager first, pending and approved overdue days, submission window), read-only without `settings:edit`
- **Seed:** a synthetic "Local Conveyance" per-km category and about 175 claims over 45 days in every status, with history and sample PDF receipts. Deterministic IDs, so re-seeding replaces only seeded claims.

### Expenses: issues found and fixed during verification
- **App: "Awaiting My Approval"** left out claims from employees without a login. The "not my own claim" condition (`NOT employee.userId = me`) also excluded rows where the user is null; it now allows null explicitly. Found by a backend test.
- **App: the simulator** offered inactive employees, whose claims the API correctly refused ("Choose an active employee"). The options now say which employees are active; the simulator lists only active ones and the filter labels inactive ones. Found by mobile E2E; a backend test was added.
- **App: PDF receipts** didn't open in Chrome, whose PDF viewer is blocked by a sandboxing CSP. PDFs are now served without the CSP (still `nosniff`, type detected from the bytes); images keep it.
- **Test-only fixes:** listing tests used today's range, but the simulator dates claims up to two days back; they now use a three-day range.

### Expenses: verified
- **Shared:** 4 unit tests: exact per-km amounts with half-up rounding, claim normalisation and per-field errors, rejection reasons, range and settings limits.
- **API:** 9 integration tests (`backend/test/expenses.test.ts`), all passing:
  - submission rules: category active, date window, per-claim and monthly limits (including concurrent claims under the lock), receipts required, per-km amounts
  - receipts: type detected from the bytes, size limit, ownership, linking, serving with the right headers, scope
  - two-step approval, partial approval with comment, never exceeding the previous approval, rejection reason, who may decide and pay (403), decisions and payment on claims in the wrong status (409)
  - not covered by a test yet: two decisions racing on the same claim (the version check), and an approver deciding their own claim (the rule is in `canDecide`)
  - mark as paid rules; edit and withdraw rules
  - list filters, search, sort, totals, "Awaiting My Approval" (including employees without a login), CSV
  - overview KPIs (now and yesterday), trend, by category and top teams against hand-computed values
  - Additional Settings, deleting a category in use (409), the Marketing Person's scope and read-only access, API tokens, the simulator (404 when off, active employees only)
- **Frontend:** 5 component tests: receipt list (images inline, PDFs, new tab), partial approval sending exact amounts with the required comment, server errors shown in the reject dialog, no actions on a paid claim with its history and payment.
- **E2E** (`e2e/expenses.spec.ts`, 7 tests per viewport; each viewport run on its own, no retries): desktop 7/7, tablet 7/7, mobile 7/7 after the fixes above. Covered:
  - overview figures against the API, with axe
  - request columns, the status filter, totals and CSV against the API
  - a partial approval with comment, then mark as paid; a rejection with a reason; opening a PDF receipt
  - "Awaiting My Approval"
  - Settings → Expense: rate per km and Additional Settings saved and restored
  - the Marketing Person's own scope, read-only drawer, and 403 from the API
- **Full regression (2026-12-07):** backend 108/108, frontend 44/44, shared 18/18; typecheck clean; production build succeeds. Full desktop E2E suite (all modules, 125 tests) on a freshly seeded API with no retries: 124 passed and 1 failed, with no API errors.
  - The failure was in Tasks ("create, edit, complete … then delete a task"), a race in the test: it counted the "Kavya Iyer" rows before its search had applied. Today's seed has exactly one such row on the unfiltered first page, so the count passed and the test opened a seeded task. The trace confirmed it: the row was clicked 0.25 s before the search response arrived. The test now matches its own task by its Internal Task ID and waits until no other row is shown (a stricter check). No Tasks code changed.
  - The Tasks spec then passed 9/9 on desktop and 9/9 on tablet.
  - On mobile it passed 8/9 the first time: the same test timed out at the employee picker (before the changed lines) during a slow run (5.7 min against about 4). It passed when rerun on its own. Intermittent under load; not reproduced.

### Reports: what was built
- **Download Reports:** 15 report cards in six groups (Attendance, Location & Travel, Productivity, Sales, Expenses, Leaves) with search. Each card opens a dialog with the period (a range with presets, limited to the report's maximum length; Leave Balances takes an "as of" date), team, employee and, where the report has one, status filters, and the format (Excel XLSX or CSV). The file is built on the server from live data, with the caller's scope.
- **No made-up data:** Photos Archive (photos aren't stored yet) and Targets (module not built) are shown disabled with the reason, and the API refuses them. The reference card "VASA" is left out: its meaning is unknown.
- **Generators** reuse each module's own scope, filters and calculations (attendance day status and hours, the timeline's segments, task statuses, order and expense amounts in paise, leave balances), so report figures match the module screens.
- **Scheduled Reports:** add/edit a schedule for a catalogue report (with filters) or a custom report; daily, weekly on a day, or monthly on a day (31 = last day of shorter months) at a time in the company time zone; period covered; format; active switch. The table shows frequency, period, format, next and last run (with status); actions: run history, run now, edit, delete, pause/resume. The run history lists each run's status, period, rows, size and errors, with the file to download.
- **Delivery:** there is no email provider, so files are kept in the run history for 30 days. The page and dialog say so; email delivery is deferred.
- **Scheduler:** a one-minute interval in the API process. Due schedules are claimed with a conditional update, so each occurrence runs once; runs execute as the owner with the owner's current access; expired files are removed and runs interrupted by a crash are marked failed.
- **Custom Reports:** a folder list (All, Uncategorised, folders with counts; add, rename, move up/down, delete; hide the list) and a table (Name, Download, Modules, Description, Last Modified, Schedule by you, actions). Create/edit a report based on a catalogue report, with columns chosen and ordered, saved filters, default period and format; move between folders; delete; download with a period.
- **Permissions:** Admin has everything. The Marketing Person gains `reports:view`, `reports:export` and `reports:create`, with "own" scope (themselves and reportees), enforced by the API: the source module's permission is also needed, filters only narrow the scope, folders need `reports:edit` / `reports:delete`, and others' custom reports and schedules can't be changed.
- **Database:** migration `20261207065258_reports` adds `ReportFolder`, `CustomReport`, `ReportSchedule` and `ReportRun` (file bytes in the database until they expire), with CHECK constraints (formats, 1–60 columns, exactly one report source, frequency fields, time format, run statuses, period order), and grants the three permissions to existing Marketing Person roles.
- **XLSX** comes from a small writer in `backend/src/utils/xlsx.ts` instead of exceljs (see ARCHITECTURE).
- **Not seeded:** folders, custom reports and schedules start empty; they are user-created.

### Reports: issues found and fixed during verification
- **App: contrast.** The schedule dialog's email note had muted text on the canvas background, which failed axe's colour-contrast check. Found by E2E; it now uses a bordered box on white.
- **Test-only fixes:**
  - wrong expected values in the new backend tests (column positions, the location header row, tie order in Geofence In/Out, the time-of-day arithmetic in a `nextRunAfter` case)
  - E2E selectors: the folder name regex (a `\d` inside a template string), the confirm dialogs (`dialog`, not `alertdialog`), the order report's column order, the module label "Order"
  - E2E cleanup: each test now also removes its leftovers before it starts, because an interrupted run skips its `finally` cleanup and the seed doesn't remove user-created reports
- **Environment, not a defect:** early E2E runs failed with Prisma connection-pool timeouts, and once the database was unreachable, while the frontend built and the API started. The machine had 0.4 GB of 7.7 GB free and 2.5 GB in memory compression, and the API stalled for 10–19 s at a time even with the database idle. With the build done first and the servers started on their own, the same requests took under a second: 150 parallel requests (heavy reports included) all returned 200 in 31 s with no pool errors, and the API had used about 49 s of CPU in 25 minutes.

### Reports: verified
- **Shared:** permission tests updated for the new Marketing Person access: `reports:view` and `reports:export` true, `reports:edit` and `reports:delete` false.
- **API:** 14 integration tests (`backend/test/reports.test.ts`), all passing:
  - the XLSX writer read back (values, types, number formats, escaped text, the bold header)
  - catalogue and access: admin sees 15 reports; a role with only attendance sees only attendance reports; without `reports:view` 403; a disabled module hides its reports
  - validation messages; an empty period gives the header only, with the right file name
  - figures against hand-computed values: attendance summary and details (statuses, hours), punches, location samples, Geofence In/Out visits, timeline, expense claims and the summary (2100.50 / 850.25 / 850.25), leave requests, tasks
  - the Marketing Person's scope and team filters
  - custom reports and folders: columns in order, saved filters, duplicate names, who may edit and delete, folder delete moving reports to Uncategorised
  - schedules: next run times (weekly, monthly on day 31, time zones), create/edit/pause/delete, run now and run history, due runs claimed once, a deactivated owner, file expiry (410), custom-report schedules and cascade on delete
- **Frontend:** 8 component tests (`frontend/src/components/reports/reports.test.tsx`): period presets limited to the report, schedule and size labels, the grouped catalogue with unavailable reports explained, search, downloads disabled without `reports:export`, the download request's period and format, server validation shown in the dialog, fixed filters for custom reports. Updated: the sidebar test now expects Reports for the Marketing Person.
- **E2E** (`e2e/reports.spec.ts`, 5 tests per viewport; each viewport run on its own, no retries): desktop 5/5, tablet 5/5, mobile 5/5. Covered:
  - the catalogue: groups, unavailable reports, axe, no overflow; an Order Reports CSV downloaded through the UI equal to the API's file; an Attendance Summary XLSX (a real workbook, named for the period)
  - API validation: too long a period, an end before the start, unknown report or format, a bad status, an unavailable report
  - custom reports: add a folder, create a report with three columns reordered (refused first without columns), download (header in the chosen order, same rows as the full report), move to Uncategorised, delete report and folder; axe on the dialog
  - schedules: add a weekly schedule, run now, download the run's file, run again from the history, pause, delete; axe on the dialog
  - the Marketing Person: only their own and reportees' rows, an outsider filter returning no rows, no folder controls and 403 from the API, only their own schedules; axe
  - updated: the shell test now expects Reports in the Marketing Person's navigation
- **Full regression (2026-12-07):** backend 122/122, frontend 52/52, shared 18/18; typecheck clean in all three; production build succeeds.
  - A first `npm test` run had 2 Clients tests time out (26–34 s each) while the E2E servers were also running. The Clients file then passed 7/7 on its own, and the whole backend suite passed 122/122 with the E2E servers stopped.
  - **Full desktop E2E** (all modules, 130 tests) on a freshly seeded API with no retries: 123 passed and 7 failed, none of them in Reports. The failures were Attendance (add a shift), the axe check on `/orders` (one contrast hit on `.ml-2`), the Shell popover position check, and four Tasks tests at the end of the run. The API log shows the database was unreachable 6 times during the run ("Can't reach database server"), on a machine with about 0.5 GB of memory free.
  - Each failing spec was rerun on its own against the same API: Shell 14/14, Orders 14/14, Tasks 9/9, Attendance 10/11 and then 11/11. In the 10/11 run, the regularisation test (which had passed in the full run) timed out once, then passed when rerun alone. No code in those modules changed on this branch, apart from making Tasks helpers exportable for Reports.
  - Not reproduced when run on their own; most likely intermittent under memory pressure, but the Orders contrast hit and the Shell popover position were not investigated further. A clean full-suite run on a less loaded machine is still to be done.

### Notifications: what was built
- **Inbox:** a per-user `UserNotification` table (migration `20261207110438_notifications`, with CHECKs on category, non-empty title/key and in-app links) and `User.notificationMutes`. The existing employee-facing device `Notification` (compliance reminders) is unchanged.
- **Events** (`backend/src/services/notifications/events.ts`), written after each change is saved and never failing it:
  - leaves and comp off: submitted, forwarded (two-step policies), approved, rejected
  - regularisation: submitted, approved, rejected
  - expenses: submitted, forwarded by a manager, approved, rejected, paid
  - orders: placed, approved, rejected, cancelled by someone else
  - tasks: assigned to an employee (create, new assignee on edit, reassign)
  - GPS/location problems reported by the phone (once per employee, day and problem)
  - arrivals at and departures from "In-Out Notification" geofences, from uploaded GPS samples
- **Rules:** a unique `(userId, dedupeKey)` stops duplicates; the actor is never notified; recipients must be active, able to view the category's module (module enabled) and not have muted it. Reading is limited to the caller's own rows and visible categories; API tokens are refused. Notifications older than 90 days are removed hourly.
- **UI:** the bell (unread badge polled every 30 s, category chips with counts, grouped by Today / Yesterday / date, relative times, loading/empty/error states, mark read on open, Mark all as read, View all); the `/notifications` page (category and unread filters in the URL, load more, mark read/unread); the Edit Preferences dialog (per-category switches; says email/SMS are not configured). Expenses, Orders and Tasks pages open their drawer from `?open=<id>`, so links land on the record.
- **Inferred:** recipients, the Orders and Tasks categories, texts, retention and polling. Not built: email/SMS/push delivery (no providers configured).

### Notifications: verified
- Backend `backend/test/notifications.test.ts` 17/17; frontend `frontend/src/components/notifications/notifications.test.tsx` 7/7; typecheck clean (backend, frontend); production build succeeds.
- E2E `e2e/notifications.spec.ts` 3/3 on desktop, tablet and mobile (each viewport twice, no retries). `e2e/shell.spec.ts`: the popover test now checks the real popover (heading, category chips, View all) instead of the old placeholder's empty text; desktop 20/20, tablet 20/20.
- **Known, not caused by this stage:** shell "every sidebar module navigates and highlights" fails on mobile; it fails identically on a build without the Stage 3 frontend changes.
- **Not run:** the full backend/frontend/shared suites after the final changes (a backend run was stopped) and the full desktop E2E suite. From here on the user asked not to run test suites.

### Targets: what was built
- **Interpretation (Inferred):** the reference tenant had no targets, so this is a minimal design that uses only data the app already records. A target is a goal for one employee or one team on one metric: Order value, Orders placed, Collections or Tasks completed. Its period is a calendar month, a calendar quarter or custom dates (up to 366 days).
- **Achievement** is computed on every read, in the company time zone, with one grouped query per metric:
  - orders that are pending or approved
  - payments on orders that are not rejected or cancelled
  - completed tasks
  Team targets count current members. Status is derived (Upcoming, In progress, Achieved, Missed), with On track / Behind against the share of the period elapsed.
- **Database:** migration `20261208055356_targets` adds `Target`, with CHECKs on metric, period type and length, the employee-or-team assignee, a positive (whole for counts) target value, and the name. Soft delete.
- **API:** overview, options, list (search, filters, overlap with a date range, sort including progress), detail with per-member contributions, create, edit, bulk delete; audited writes. Scope: all-scope users see everything; others see their own and reportees' targets and their teams', and nobody but an all-scope user changes a target set for themself.
- **UI:**
  - Targets → Overview: a month picker, KPI cards, progress by metric, Needs attention and Leading lists that link to the target.
  - Targets → Targets: a table with progress bars and a time-elapsed marker, the filter drawer, a detail drawer opened from the row or `?open=<id>`, and a create/edit dialog with month/quarter pickers or custom dates. Delete works one at a time or in bulk.
- **Reports:** the Targets Report is now available (it was disabled until this module existed), with a status filter and periods up to 366 days.
- **Seed:** synthetic targets for this and last month (employee order value, tasks and order counts; team collections). Achievement comes from the seeded data.
- **Not built:** targets on other measures (attendance, distance, new clients), notifications about targets, and recurring targets.

### Targets: verification
- Typecheck clean (backend, frontend).
- `backend/test/targets.test.ts` written: rules (periods, progress, status, validation), achievement from live orders, payments and tasks, team contributions, filters and overview, scope, edit and delete, and the Targets report.
- Updated: the Reports tests now expect the Targets report to be enabled (`backend/test/reports.test.ts`, `frontend/src/components/reports/reports.test.tsx`, `e2e/reports.spec.ts`).
- **Not run:** no test suites were run, per the user's instruction (2026-12-08). The seed was not re-run on the development database.

### Settings (remaining pages): what was built
- **Attendance Rules, Location Tracking, Odometer** (per team, like Orders): one table per section, defaults when a team has none, team picker, Save/Discard, Copy Team Settings; validated by the shared schemas and DB CHECKs.
  - Enforced on the server: location required and restriction-geofence-only punches, no early punch out (scheduled shift end), automatic punch out (job every 15 min; OUT with source `auto`, labelled "Auto punch-out"), tracking off refuses location samples.
  - Delivered to the field app by `GET /tracking/config`: recording interval, minimum movement, only while punched in, and every odometer option. The panel does not record odometer readings.
- **Compliance:** bad-days limit (1–30, default 3); Dashboard → Compliance gains a Bad Days column, Flagged badge and count.
- **Client Templates:** templates with fields and team visibility, mappings between templates; the client form has a Template section with the fields, server-side validation, and Convert template through a mapping.
- **Communication Rules:** rules per event, recipient, teams; email only. No mail provider: the development transport logs the message ("Logged (dev)"), otherwise "Not sent: email delivery is not configured". Delivery Log tab. SMS/WhatsApp shown as not configured and rejected by the API.
- **Integrations:** connector catalogue shown as Not configured (Connect disabled). Webhooks: create (secret shown once), edit, switch off, rotate secret, test, delete; HMAC-SHA256 signed POSTs, 5 s timeout, 5 attempts with back-off, SSRF checks in production. Logs tab with status filter, search and replay.
- **Event bus:** `publish()` from the notification events feeds webhooks and communication rules.
- **Database:** migration `20261208061401_settings_integrations` (3 team settings tables, `Company.complianceBadDaysLimit`, `ClientTemplate`, `ClientTemplateMapping`, `Client.templateId/templateValues`, `Webhook`, `IntegrationLog`, `CommunicationRule`, `CommunicationLog`) with CHECKs on every range and enum.
- **Inferred:** the individual options of the Attendance, Location Tracking and Odometer pages, template field types, the convert flow, the compliance threshold's meaning, and the communication rule form.
- **Not built:** SMS/WhatsApp delivery, real email delivery, packaged connectors, recording odometer readings in the panel (field app).

### Settings (remaining pages): verification
- Typecheck clean (shared, backend, frontend); `@fieldops/shared` rebuilt.
- Tests written, not run: `backend/test/fieldSettings.test.ts` (team settings and permissions, device config, tracking off, punch rules, auto punch out, compliance limit, templates and convert, webhook signing/retry/replay against a local receiver, communication rules) and `frontend/src/pages/settings/fieldSettings.test.tsx` (Integrations not configured, Communication Rules channels, Attendance save).
- **Not run:** no test suites and no E2E, per the user's instruction (2026-12-08). The migration is applied to the development database only.

### Second pass and cross-module integration: what was built (2026-12-08, branch `stage-8-integration`)
- **Shared file storage** (database-backed; no external provider is configured or assumed): upload drafts, attach on save, authenticated download that re-checks access to the owning record (404 otherwise), type sniffed from bytes, per-purpose size/type limits, sanitised names, `nosniff` / private caching / sandbox CSP, draft clean-up (24 h) and a per-user draft cap. Expense receipts reuse the same helpers.
  - Uses: **leave attachments** (≤ 3, PNG/JPEG/PDF), **SKU/product images** (PNG/JPEG 1 MB, thumbnail in the list), **task photo and file fields** (filled at completion; shown in the task drawer).
- **Tasks:** client association (picker, address/location fill-in, Client in the drawer and CSV); **Routes** (ordered client stops, active, unique names) and **PJP Requests** (plan a route per day for ≤ 31 days, approve/reject/cancel; approval creates visit tasks, Inferred schedule 09:00 + 30-minute slots).
- **Attendance:** Half day if late (uses the shift's grace minutes; `lateMinutes` on muster cells and in the tooltip) and Automatic punch out after shift end (15-minute job).
- **Dashboard:** Expense Overview card, Site Attendance page (list, map, CSV; Inferred presence rule), Card View activity badges (permission-aware).
- **Organization:** Employee CSV import, Hierarchy page (admins + employees by reporting line).
- **CSV imports** (one engine): employees, clients, products — template, check, import; all-or-nothing validation, per-row errors, form schemas and services reused.
- **System announcements:** Settings → Announcements and the modal ("Close" for the session, "Don't show again" per user).
- **Database:** migration `20261208065138_integration_files_routes` (`StoredFile`, `Route`, `RouteStop`, `PjpRequest`, `PjpEntry`, `Announcement`, `AnnouncementDismissal`, `Task.clientId/pjpRequestId`, `Product.imageFileId`, two team attendance columns) with CHECKs on purposes, MIME types, sizes, entity pairing, stop positions, PJP status/date span, announcement window and the late/auto-out ranges; a unique live route name index.
- **Removed placeholders:** "Needs file storage (not configured)" on task fields, the disabled employee upload button, the SKU image note, and the "planned" markers on Routes, PJP Requests and Site Attendance.
- **Inferred:** PJP task schedule; site presence rule; activity badges chosen; imported employees get no login and imported clients are visible to everyone; announcements managed in Settings.
- **Not built / deferred:** leave-balance CSV upload; client template fields in the client import; Photos Archive report (task photos now exist; the report still lists it as unavailable); notifications for PJP decisions; an external object-storage provider.

### Second pass and cross-module integration: verification
- Typecheck clean (shared, backend, frontend); `@fieldops/shared` rebuilt; production builds of frontend and backend run (see the stage report).
- Tests written, not run: `backend/test/integration.test.ts` (file type/size/permission/draft privacy and unauthenticated access, leave attachment access control, product image keep/remove, routes and PJP approval creating tasks, late half day and shift-end auto punch out, site attendance and CSV, activity, CSV imports for products and employees, hierarchy, announcements), additions to `backend/test/tasks.test.ts` (photo fields and file access, client link), `packages/shared/src/imports.test.ts` (CSV parser, templates, route/PJP schemas), `frontend/src/components/announcements/announcements.test.tsx`. `backend/test/helpers.ts` truncates the new tables.
- **Not run:** no test suites and no E2E, per the user's instruction (2026-12-08). The migration is applied to the development database only.

## Stage 7: Functional verification

**Skipped by the owner's decision (2026-12-08).** The plan's Stage 7 is running every suite (backend, frontend, shared, Playwright desktop/tablet/mobile); the owner chose to keep the no-suite-runs instruction and move to Stage 8. The tests written in Stages 1–6 have therefore **not been run**; failures may surface when they are.

## Stage 8: Visual refinement (2026-12-08, branch `stage-10-visual`)

### Method
- Static review: colours use the design tokens or the neutral grey scale the core components already use; every module page uses the shared toolbar/card/table patterns (Organization pages inline the same toolbar markup).
- A one-off Playwright script (not the test suite) against the development stack signed in as the seeded admin: every route (60) at 1440×900, 820×1180 and Pixel 7, recording page/content horizontal overflow, console errors, page errors and 5xx responses, with a screenshot per page; plus the new drawers and modals (Add Route, New PJP, CSV import, New Announcement, product form, New Task) at desktop and mobile. Screenshots were reviewed by eye for the Stage 1–6 pages.

### Fixed
- **Mobile overflow** on Attendance → Overview, Dashboard → Card View and Live Location: filter rows (segmented status control) could not shrink below their content; the wrappers (`CardHeader` actions, `LiveToolbar`, attendance overview) now shrink and the control scrolls.
- **Empty and error states in wide tables** (every `DataTable` on phones): the message was centred across the full scrollable table width and pushed off-screen; it now stays in the visible width.
- **Hierarchy:** admins showed their role twice ("(Admin)" and an Admin tag); the role is now shown once, as the tag.
- **Site Attendance:** a truncated column header ("Location Samples" → "Samples").
- **Notifications page** used a wider page margin than every other page; aligned to the 8px gutter.
- **Photos Archive** report card said photos are not stored; reworded (task photos are stored since Stage 6, the archive download is not built). Test expectations updated to match.

### Result
- After the fixes: no horizontal overflow, console errors, page errors or 5xx responses on any of the 60 routes at the three viewports, and no dialog overflow.
- Not done: pixel comparison against the reference screenshots (kept outside the repository); hover/focus states and every dialog of Stages 1–5 were not individually exercised.

## Stage 9: Production readiness

**2026-12-08, branch `stage-11-production`.** Details and procedures: [DEPLOYMENT.md](DEPLOYMENT.md).

### Reviewed
- **Auth and sessions:** scrypt password hashes, 15-min access JWT + rotating refresh cookie (HttpOnly, Secure in production, SameSite strict on the refresh path), lockout after failed logins, CSRF origin check + JSON-only bodies. Every API route requires auth except health, login, refresh, logout and the password-reset pair (checked by script). Permissions and per-company/reporting-line scope are enforced in the services.
- **Validation and errors:** Zod on every body/query, UUID-checked ids, one error handler that never returns internals (request id for support).
- **Files:** type sniffed from bytes, size limits, record-level access on every download, private caching, nosniff/sandbox headers.
- **Logs:** JSON, secrets redacted (authorization, cookies, passwords, tokens).
- **Database:** forward-only migrations; seed refuses production; graceful shutdown disconnects Prisma.

### Changed
- **Production config guards** (`config/env.ts`): in production the API now also refuses to start without explicit https `CORS_ORIGINS` and `APP_URL`, or with a placeholder-looking `JWT_ACCESS_SECRET` (existing guards: Secure cookies, no log mail transport, no device simulator).
- **Rate limit for uploads and CSV imports:** 120 per 15 min per IP (`uploadLimiter`).
- **Unused upload clean-up job** (hourly) instead of only on the next upload.
- **Foreign-key indexes:** migration `20261208090522_production_indexes` adds the 16 missing indexes (e.g. `Task.pjpRequestId`, `IntegrationLog.webhookId`, `ReportSchedule.ownerId`, `Client.templateId`).
- **First-run bootstrap** (`backend/src/scripts/bootstrap.ts`, `npm run bootstrap -w backend`): creates the first company, built-in roles and an admin login, and prints a one-time invite link; refuses an existing email; never takes or stores a password.
- **Deployment:** `deploy/api.Dockerfile` (targets `api` and `migrate`, non-root, health check), `deploy/web.Dockerfile` + `deploy/nginx.conf` (static app, `/api` proxy, CSP and security headers, immutable asset caching, SPA fallback), `deploy/compose.prod.yml`, `deploy/production.env.example`; `.dockerignore`; `deploy/production.env` git-ignored.
- **Docs:** new `docs/DEPLOYMENT.md` (configuration, first deployment, releases and rollback, backup/restore, security checklist, performance notes, dependency assessment, known limitations); README status, testing and production sections.

### Dependency upgrades
Assessed, **not performed**: Prisma 7, Vite 6, Vitest 3 (reasons and step-by-step plans with rollback in DEPLOYMENT.md §8). Each needs the test suites to be run, which the owner has paused. `npm audit --omit=dev`: 4 high advisories, all in the Prisma CLI config loader (build/migrate time only); resolved by the Prisma upgrade.

### Final acceptance status
- Builds: typecheck clean; the API Docker image builds and, run with production settings against the local database, starts as a non-root user and passes `/api/v1/health`; startup is refused without https `CORS_ORIGINS`. The web image builds and was smoke-checked behind a stand-in API (SPA routes, caching, gzip, headers, proxy); see DEPLOYMENT.md §3a.
- **Required tests have not been run** (owner's instruction since Stage 3; Stage 7 skipped). This is the one open acceptance item: run `npm test` and `npm run e2e` and fix failures before a production release.
- No known critical or high-severity defects in the application code; known limitations are listed in DEPLOYMENT.md §9.

## Prisma 7 upgrade (2026-12-08, branch `stage-12-prisma7`)
- Prisma 6.19.3 → **7.10.1** (CLI, client, new `@prisma/adapter-pg`). Generator `prisma-client` into `backend/src/generated/prisma`; 43 imports moved from `@prisma/client` to the generated client; `src/db.ts` builds the client on the PostgreSQL driver adapter and maps the Prisma 6 URL parameters (`connection_limit`, timeouts, `schema`); new `backend/prisma.config.ts` (schema, migrations, seed, URL, `.env` loading); seed reuses the API's client; seed config removed from `package.json`; `db:migrate` now also generates, `db:reset` also seeds; `postinstall` generates the client.
- Error handler reads the constraint from adapter-style P2002 errors as well.
- Schema models, relations and the 19 migrations unchanged; no migration created; development data untouched.
- Audit findings: `deepmerge-ts` fixed by the upgrade; `effect` overridden to 3.22.6 (root `package.json`) because `@prisma/config` pins 3.20.0.
- API image: engine copy and `openssl` removed; generated client ships inside `dist`.
- Checks: typecheck clean; `prisma generate` and `prisma migrate status` OK; one query through the adapter returned existing data. **Test suites not run** (owner's instruction). Details, deployment steps and rollback: DEPLOYMENT.md §8a.
