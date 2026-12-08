# Architecture

## Stack
| Layer | Choice | Why |
|---|---|---|
| Frontend | React 18 + TypeScript + Vite | SPA admin panel; no SEO need, fast dev loop |
| Styling | Tailwind CSS with tokens from DESIGN_SYSTEM | Reference itself uses Tailwind colour scale |
| Routing | React Router 6 (nested layouts) | Module → sub-tab routes map 1:1 to reference URLs |
| Data | TanStack Query + typed fetch client | Caching, polling for "realtime" views |
| Forms | react-hook-form + zod (schemas shared with backend) | Real validation |
| Tables | TanStack Table (headless) styled to reference | Sorting, selection, column visibility, server pagination |
| Charts | Recharts | |
| Maps | Leaflet + react-leaflet + OSM tiles | No API key; swap to Google Maps possible |
| Icons | lucide-react | |
| Backend | Node 20+ / Express / TypeScript | |
| Validation | zod (in `packages/shared`) | One schema for client + server |
| ORM / DB | Prisma 7 + PostgreSQL 16 (Docker in dev) | Client generated into `backend/src/generated/prisma`; connects via `@prisma/adapter-pg` (`backend/src/db.ts`); CLI settings in `backend/prisma.config.ts` |
| Auth | Access JWT (15m) + refresh token (7d, rotated with reuse detection, SHA-256 hashed in DB) in httpOnly cookies; passwords hashed with Node's built-in scrypt (OWASP parameters, runs off the event loop) | No native build step; bcrypt in pure JS blocked the event loop under concurrent logins |
| RBAC | Role → permission set (`module:action`), checked by middleware; data scoping by reporting tree | |
| Security | helmet, CORS allow-list, express-rate-limit on auth, zod on every input | |
| Files | Local disk `uploads/` in dev, S3-compatible adapter in prod | Logos, photos, attachments |
| Exports | CSV (native) + XLSX (own writer, `backend/src/utils/xlsx.ts`) | Deviation (2026-12-07): exceljs was planned, but it has had no release since 2023 and pulls in old dependencies. The writer builds a single-sheet workbook with zlib: inline strings (no formulas, so no formula injection), number formats for dates, money and hours, a frozen header row and a filter |
| Jobs | A one-minute interval in the API process | Deviation (2026-12-07): no node-cron dependency; schedules store their next run time, and the interval claims due runs with a conditional update, so several API processes never run the same occurrence twice. Scheduled reports; removing notifications older than 90 days (hourly); auto sign-out later |
| Notifications | Rows in `UserNotification`, written after the action that caused them is saved | Added 2026-12-07. In-app only (no email/SMS provider). Delivery never fails the action: errors are logged. A unique `(userId, dedupeKey)` makes each event land once per person. The unread count is polled every 30 s (no WebSocket) |
| Tests | Vitest + Supertest (API), Vitest + RTL (UI), Playwright (E2E) | |

## Repository layout (npm workspaces)
```
/
  frontend/            React app
    src/
      app/             router, providers
      layouts/         AppLayout (sidebar+header), SettingsLayout, ModuleTabsLayout, AuthLayout
      components/ui/   Button, Input, Select, Card, Table, Drawer, Modal, Tabs, Toast, Skeleton…
      components/      domain components (EmployeeAvatar, StatusChip, MapView…)
      pages/<module>/  one folder per module, one file per tab
      services/        API clients per resource
      hooks/ contexts/ utils/ styles/
  backend/
    src/
      config/ middleware/ routes/ controllers/ services/ validators/ utils/ jobs/
    prisma/            schema.prisma, migrations/, seed.ts
  packages/shared/     zod schemas, enums, DTO types
  e2e/                 Playwright tests
  docs/
  docker-compose.yml   postgres (+ api + web for prod-like run)
```

## Core data model (Prisma, abbreviated)
Multi-tenant by `companyId` on every business table.

- **Company** (name, timezone, currency, displayTz, logoUrl, enabledModules[])
- **Admin** (email unique, passwordHash, name, roleId, reportsToId, visibility scopes) — panel users
- **Role** (name, description, permissions: string[]) · **Designation** · **Team** (parentId for hierarchy)
- **Employee** (firstName, lastName, email, phone, countryCode, internalId, userCode, joiningDate, teamId, designationId, reportingAdminId, shiftId, leavePolicyId, holidayPlanId, active, loginEnabled, deviceInfo, customFields JSON, deletedAt)
- **CustomField** (entity, name, type, options, active, required, sequence)
- **Shift** (name, start, end) · **ShiftAssignment** (employeeId, weekday, shiftId | weeklyOff) · **Roster** (employeeId, date, shiftId | weeklyOff)
- **AttendanceRecord** (employeeId, date, status P/A/WO/PH/L/CL/NR, punchIn, punchOut, source, overriddenById)
- **PunchEvent** (employeeId, type IN/OUT, method, lat, lng, address, siteId, occurredAt, photoUrl)
- **LocationPing** (employeeId, lat, lng, battery, gpsOn, accuracy, recordedAt) — indexed (employeeId, recordedAt)
- **TimelineEvent** (employeeId, type PUNCH/HALT/TRAVEL/TASK/ORDER, start, end, distanceKm, lat, lng, address, meta)
- **RegularisationRequest** (employeeId, date, session, from, to, reason, status, rejectReason, pendingWithId)
- **LeaveType** · **LeavePolicy** (rules JSON) · **LeaveBalance** · **LeaveTransaction** · **LeaveRequest** · **CompOffRequest** · **Holiday** · **HolidayPlan**
- **TaskTemplate** (name, status, teamVisibility, sections/fields JSON) · **Task** (templateId, employeeId, clientId, scheduledStart/End, start/end, status, data JSON, address)
- **Route** · **PjpRequest**
- **Client** (name, code, visibility, contact, address fields, lat/lng, radius, categoryId, templateId, customData JSON) · **ClientCategory** · **ClientTemplate** · **SavedFilter**
- **Site** (name, code, siteTypeId, address, lat/lng, polygon) · **SiteType** · **Geofence** (purpose, radius, lat/lng)
- **Product** (sku, name, description, category, price, taxApplicable, taxPct, discountApplicable, maxDiscountPct) · **Order** (invoiceNo, employeeId, clientId, status, total, collected) · **OrderItem**
- **ExpenseCategory** (limits JSON, enabledForAdvances, active) · **ExpenseClaim** (employeeId, date, categoryId, description, distanceKm, claimed, approved, comment, status, pendingWithId)
- **Target**
- **ReportSchedule** · **CustomReport** · **ReportFolder**
- **Notification** (adminId, category, title, body, readAt, link)
- **CommunicationRule** · **ApiKey** (name, prefix, hash, permissions, lastUsedAt, revokedAt) · **Webhook** · **IntegrationLog**
- **RefreshToken** · **AuditLog**

## API (REST, `/api/v1`)
`/auth` (login, logout, refresh, me, change-password, forgot/reset) · `/dashboard/*` (overview, live, working-hours, attendance-status.csv, timeline, employees, compliance, compliance/notify) · `/tracking/*` (locations, device-status, notifications, tasks: list, start, complete) · `/employees` · `/admins` · `/roles` · `/designations` · `/teams` · `/custom-fields` · `/shifts` · `/rosters` · `/attendance` (muster, punches, overrides, mass-action) · `/regularisations` · `/leave-types` · `/leave-policies` · `/leave-requests` · `/leave-balances` · `/comp-offs` · `/holidays` · `/holiday-plans` · `/task-templates` · `/tasks` (list, detail, csv, options, employees, overview, bulk reschedule/reassign/delete, simulate) · `/routes` · `/pjp` · `/targets` · `/products` · `/orders` · `/expense-categories` · `/expenses` · `/clients` · `/client-categories` · `/client-templates` · `/sites` · `/site-types` · `/geofences` · `/reports` (catalogue, generate, schedules, custom) · `/notifications` · `/settings/*` · `/api-keys` · `/webhooks` · `/files` · `/health`.

List endpoints share `?page&pageSize&sort=field:asc&search=&filter[field]=` and return `{ data, total, page, pageSize }`.

A **device simulator** endpoint set (`/device/*`, API-key auth) lets tests and demos post punches, pings and expenses as a field employee would from the mobile app.

## Background jobs and outbound events (added 2026-12-08)
Jobs run inside the API process on `setInterval` (unref'd; started in `server.ts`, never in tests):
- report scheduler (every minute), notification clean-up (hourly)
- auto punch out (`services/attendance/punchRules.ts`, every 15 min; hours-based and after shift end)
- unused upload clean-up (`services/files/files.service.ts`, hourly: drafts older than 24 h)
- webhook dispatcher (`services/integrations/webhooks.service.ts`, every 30 s): retries due deliveries; each delivery row is claimed with a conditional update so concurrent runs never send it twice.

Business events: the notification events (`services/notifications/events.ts`) call `publish()` (`services/integrations/bus.ts`) after the change is saved. `publish` queues webhook deliveries (`IntegrationLog`) and runs communication rules (`CommunicationLog`); it never throws, so an event cannot fail the request that raised it.

Per-team field settings live in `TeamAttendanceSettings`, `TeamLocationSettings`, `TeamOdometerSettings` (one row per team; defaults from `@fieldops/shared` when absent). `Company.complianceBadDaysLimit` holds the compliance threshold. Client templates: `ClientTemplate`, `ClientTemplateMapping`, `Client.templateId` / `templateValues`.

## File storage, imports and journeys (added 2026-12-08, Stage 6)
- **Shared file storage** (`services/files/files.service.ts`, `routes/files.ts`): `StoredFile` rows hold the bytes in PostgreSQL (`bytea`) because no external storage provider is configured; swapping in object storage later only changes `storeFile`/`readFile`. Upload → draft (uploader-only) → attached inside the owning record's transaction (`setAttachedFiles`, entity `leave` | `product` | `task`) → downloaded through `GET /files/:id`, which re-checks access to the owning record on every request. Types are sniffed from bytes; per-purpose rules live in `@fieldops/shared` (`FILE_RULES`) and are enforced again by DB CHECKs. Expense receipts (`ExpenseAttachment`, Stage 1) keep their own table but reuse the same sniff/decode helpers. Frontend: `components/files` (`FileUploadField`, `ImageField`, `FileList`, `Thumb`).
- **CSV imports** (`services/imports/imports.service.ts`, `routes/imports.ts`, `components/imports`): one engine for employees, clients and products; `parseCsv`/templates in `@fieldops/shared/imports`. Rows go through the form's zod schema and the module's own create service.
- **Routes / PJP** (`services/tasks/routes.service.ts`, `routes/journeys.ts`): `Route` + `RouteStop` (ordered clients), `PjpRequest` + `PjpEntry` (one route per day). Approval writes `Task` rows (`source = 'pjp'`, `clientId`, `pjpRequestId`).
- **Announcements**: `Announcement` + `AnnouncementDismissal` (per user); modal mounted in `layouts/AppLayout.tsx`.
- **Attendance rules**: `TeamAttendanceSettings.halfDayIfLateByMinutes` is applied in the muster engine (`computeDay`, via `loadCalendar`); `autoPunchOutAfterShiftMinutes` by `runShiftEndPunchOut` in the 15-minute auto punch-out job.

## Documented deviations from reference
1. Google Maps → Leaflet/OSM. 2. Firestore realtime → 30s polling. 3. June AI assistant, SMS, SSO, Chats, Support widget, Billing → out of scope phase 1. 4. Fonts: Inter instead of proprietary SF UI Text. 5. Original branding.
