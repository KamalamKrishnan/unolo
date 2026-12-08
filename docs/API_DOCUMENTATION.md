# API Documentation

Base URL: `/api/v1`. All request and response bodies are JSON. Validation schemas live in `packages/shared` and are shared with the frontend.

## Conventions

**Authentication:** session cookies set by `/auth/login`.

| Cookie | Contents | Scope | Lifetime |
|---|---|---|---|
| `fo_at` | Access JWT (HS256) | `Path=/api`, HttpOnly, SameSite=Lax | 15 min (`ACCESS_TOKEN_TTL_MIN`) |
| `fo_rt` | Opaque refresh token (stored server-side as SHA-256) | `Path=/api/v1/auth`, HttpOnly, SameSite=Strict | 7 days (`REFRESH_TOKEN_TTL_DAYS`) |

Both cookies are `Secure` when `COOKIE_SECURE=true` (required in production). Non-browser clients may send `Authorization: Bearer <access token>` instead.

**CSRF protection** (applies to POST, PUT, PATCH and DELETE):
- An `Origin` header that is present must be listed in `CORS_ORIGINS`; otherwise **403**.
- A request with a body must use `Content-Type: application/json`; otherwise **415**.

**Errors** all use the same shape:
```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Some fields are invalid.", "fields": { "email": "Enter a valid email address" }, "requestId": "…" } }
```

| Status | `code` |
|---|---|
| 400 | `VALIDATION_ERROR`, `BAD_REQUEST`, `BAD_JSON` |
| 401 | `UNAUTHORIZED` |
| 403 | `FORBIDDEN`, `ACCOUNT_INACTIVE` |
| 404 | `NOT_FOUND` |
| 413 | `PAYLOAD_TOO_LARGE` |
| 415 | `UNSUPPORTED_MEDIA_TYPE` |
| 423 | `ACCOUNT_LOCKED` |
| 429 | `TOO_MANY_REQUESTS` |
| 500 | `INTERNAL_ERROR` (details are logged, never returned) |
| 503 | `NOT_CONFIGURED` |

Every response carries an `X-Request-Id` header, which also appears in the server logs.

**Rate limits:**

| Scope | Limit |
|---|---|
| All `/api` routes | 600 requests/min per IP |
| `POST /auth/login` | 20 per 15 min per IP (`LOGIN_RATE_LIMIT`) |
| Password endpoints | 10 per 15 min per IP |

**Authorization:** `requirePermission('module:action')` checks the role's permission keys and whether the module is enabled for the company. Without them the response is **403**. Permissions are re-read on every request, so role changes, deactivation and password changes take effect immediately.

## Endpoints

### `GET /health`
No auth. Responds **200** `{ "status": "ok", "db": "ok", "dbLatencyMs": 3, "uptimeSec": 120 }`, or **503** `{ "status": "degraded", "db": "unreachable" }`.

### `POST /auth/login`
Body: `{ "email": string, "password": string }`. Email matching is case-insensitive.
- **200:** sets the `fo_at` and `fo_rt` cookies and returns a `SessionDTO` (below).
- **401:** `Incorrect email or password.` The same message is used for unknown emails, and timing is equalised.
- **423:** locked after 5 failed attempts, for 15 minutes.
- **403:** `ACCOUNT_INACTIVE`.

```json
{
  "user": { "id": "uuid", "name": "Meera Iyer", "email": "admin@example.com", "roleKey": "ADMIN", "roleLabel": "Admin",
            "permissions": ["dashboard:view", "..."], "scope": "all" },
  "company": { "id": "uuid", "name": "Northwind Field Services", "plan": "Standard",
               "enabledModules": ["dashboard", "..."], "timezone": "Asia/Kolkata", "currency": "INR" }
}
```

### `POST /auth/refresh`
No body. Uses the `fo_rt` cookie.
- **200:** rotates both cookies and returns a `SessionDTO`.
- **401:** missing, expired or revoked token. Presenting a token that was already rotated revokes the whole token family (theft detection).

### `POST /auth/logout`
No body. Revokes the refresh-token family and clears the cookies. Responds **204**.

### `GET /auth/me`
Requires auth. Responds **200** with a `SessionDTO`, or **401**.

### `POST /auth/change-password`
Requires auth. Body: `{ "currentPassword", "newPassword" }`. The new password needs 8–128 characters with at least one letter and one number, and must differ from the current one.
- **204:** this session stays signed in with a fresh access token; every other session is revoked.
- **400:** field errors, e.g. `currentPassword: "Current password is incorrect."`.

### `POST /auth/forgot-password`
Body: `{ "email" }`.
- **202:** always the same message, so the response doesn't reveal which accounts exist.
- **503 `NOT_CONFIGURED`:** no email transport is configured. In development `MAIL_TRANSPORT=log` writes the reset link to the server log instead; the link is valid for 60 minutes.

### `POST /auth/reset-password`
Body: `{ "token", "newPassword" }`.
- **204:** sets the new password, unlocks the account and signs out all sessions.
- **400:** invalid, used or expired token.

## Audit log
These events are written to `AuditLog` with IP and user agent. Secrets are never recorded.
- Login: `login.success`, `login.failed`, `login.lockout`, `login.locked`, `login.inactive`
- Session: `logout`, `session.reuse_detected`
- Password: `password.changed`, `password.reset_requested`, `password.reset`

## Organization

All organization endpoints require sign-in plus an `organization:*` permission: `view` for reads, `create`, `edit`, `delete`, and `export` for CSV. Every query is scoped to the caller's company; records from another company return **404**.

### List conventions
List endpoints accept `page` (0-based), `pageSize` (10, 20, 50 or 100), `search` and `sort=field:asc|desc`. They return `{ data, total, page, pageSize }`. Array filters take comma-separated UUIDs, e.g. `teamId=a,b`.

### Employees: `/employees`

| Method & path | Permission | Notes |
|---|---|---|
| `GET /employees` | view | Filters: `teamId`, `designationId`, `reportingManagerId`, `status=all\|active\|inactive`. Sort: `name`, `employeeId`, `joiningDate`, `team`, `designation`, `createdAt`. Search matches name, email, employee ID, user ID and phone; every word must match |
| `GET /employees/export.csv` | export | Same filters; up to 10,000 rows; UTF-8 with BOM; cells that could run as spreadsheet formulas are neutralised |
| `GET /employees/:id` | view | `EmployeeDTO` |
| `POST /employees` | create | Body below. **201** `{ employee, inviteUrl? }` |
| `PUT /employees/:id` | edit | Same body. Turning `loginAccess` on creates a Marketing Person login and returns `inviteUrl`; turning it off (or deactivating the employee) disables the login and ends its sessions |
| `DELETE /employees/:id` | delete | Soft delete. Retires the login and frees the email and employee ID for reuse. **204** |
| `POST /employees/bulk` | edit (delete for `delete`) | `{ action: "delete" \| "revokeAccess" \| "resetDevice" \| "resendInvite", ids: uuid[] }` returns `{ action, affected, skipped, invites? }` |

Employee body:

| Field | Rules |
|---|---|
| `firstName`, `lastName` | 1–45 characters, required |
| `email` | Valid, ≤ 60 characters, unique per company (case-insensitive) |
| `countryCode` | `+` followed by 1–4 digits |
| `phone` | 6–15 digits; spaces and dashes are stripped |
| `reportingManagerId` | An admin in the company, required |
| `internalId` | ≤ 45 characters, unique per company |
| `teamId`, `designationId` | Optional |
| `joiningDate` | Optional, `YYYY-MM-DD` |
| `active`, `loginAccess` | Booleans |

Duplicate email or employee ID returns **409** with `fields.email` or `fields.internalId`.

**Invite links:** `inviteUrl` (`/reset-password?token=…&invite=1`) is a one-time link to set a password, valid for 7 days. Issuing a new one voids older unused links. It is returned once to the admin, who shares it; email delivery isn't configured yet.

### Admins: `/admins`

`GET` (filters `roleId`; sort `name`, `internalId`, `role`, `createdAt`), `GET /:id`, `POST`, `PUT /:id`, `DELETE /:id`, and `POST /:id/invite` (a new link, only if the admin has never signed in).

Body: `{ name, email, roleId, internalId?, designationId?, reportsToId?, active }`.

Rules:
- The Marketing Person role is not allowed for admins.
- An admin cannot report to themselves or create a reporting loop.
- You cannot change your own role, deactivate yourself or delete yourself.
- The last active user with the built-in Admin role cannot be demoted, deactivated or deleted.
- Admins with direct reportees cannot be deleted until those reportees are reassigned.
- `AdminDTO` includes `directReportees` and `totalReportees` (recursive).

### Roles: `/roles`

`GET` lists roles with `userCount`. `POST` and `PUT /:id` take `{ name, description?, permissions: Permission[], scope: "all" | "own" }` and return the updated list. `DELETE /:id`.

- The built-in Admin role is locked (**409 `ROLE_LOCKED`**).
- Other built-in roles keep their name, but their permissions and scope can be changed.
- Roles still assigned to users cannot be deleted.
- Unknown permission keys are rejected.

### Designations and teams

`/designations` and `/teams` support `GET`, `POST`, `PUT /:id` and `DELETE /:id`.

- Names are unique per company (case-insensitive) and 2–80 characters.
- Teams take an optional `parentId`; cycles are rejected.
- Anything still in use cannot be deleted: a designation assigned to anyone, or a team with employees or sub-teams (**409** with an explanation).

### `GET /organization/options`

Returns `{ teams, designations, managers, roles }` for forms and filters. `managers` lists active admins only.

## Settings

Reads need `settings:view`; changes need `settings:edit`. Only the built-in Admin role has these by default. Marketing Persons and API keys get **403**.

| Area | Endpoints | Rules |
|---|---|---|
| Account | `GET` / `PUT /settings/account` `{ timezone, currency, displayInCompanyTz }` | Timezone: any IANA zone the server can use (aliases such as Asia/Kolkata and Asia/Calcutta both work). Currency: an ISO 4217 code |
| Logo | `PUT /settings/logo` `{ dataUrl }`, `DELETE /settings/logo`, `GET /settings/logo` (any signed-in user) | PNG or JPEG, ≤ 250 KB, ≤ 500×500. The real bytes and dimensions are checked, not just the declared type. Stored in the database; the URL in the session is `/api/v1/settings/logo?v=<timestamp>` |
| Modules | `PUT /settings/modules` `{ enabledModules }` | Dashboard, Organization and Settings cannot be turned off. A module that is off is hidden in navigation and returns 403 from its API, including for API keys |
| Custom fields | `GET`, `POST`, `PUT /:id`, `DELETE /:id`, `POST /settings/custom-fields/reorder` `{ ids }` | Types: text, number, date, dropdown (2–50 unique options), checkbox. The type can't change after creation (409 `TYPE_LOCKED`) |
| Site types | `GET`, `POST`, `PUT /:id`, `DELETE /:id` on `/settings/site-types` | Name 3–50 characters, unique |
| Expense categories | `GET`, `POST`, `PUT /:id`, `PATCH /:id` `{ active?, enableForAdvances? }`, `DELETE /:id` | Optional `perClaimLimit` and `monthlyLimit` (2 decimals; monthly ≥ per-claim); `receiptRequired`; optional `ratePerKm` (above 0, at most 10,000) for categories paid per km. A category used by any claim can't be deleted (409; turn it off instead) |
| Leave types | `/settings/leave-types` (CRUD) | Category: regular, comp_off or auto_earned. Can't be deleted while used in a policy |
| Leave policies | `/settings/leave-policies` (CRUD; create and update return the full list) | `{ name, cycleStartMonth 1–12, approvalFlow: manager \| manager_then_admin \| admin, rules: [{ leaveTypeId, daysPerYear, carryForwardMax ≤ daysPerYear, allowHalfDay }] }`. Each type appears once; days in whole or half steps. Can't be deleted while assigned to employees |
| Holidays | `/settings/holidays?year=2026` (CRUD) | `{ name, date, optional }`, unique per name and date. Deleting a holiday removes it from every plan |
| Holiday plans | `/settings/holiday-plans` (CRUD) | `{ name, holidayIds[] }`. Can't be deleted while assigned to employees |
| Task templates | `GET /settings/task-templates?search=`, `GET /:id`, `POST`, `PUT /:id`, `PATCH /:id` `{ active }`, `DELETE /:id` | `{ name, description?, active, teamIds[] (empty = all teams), sections: [{ id, title, fields: [{ id, label, type, required, options[] }] }] }`, at least one field. Field types: text, number, date, time, dropdown, checkbox, contact, address, image, file, location. Dropdown and checkbox fields need options; ids must be unique |
| API access tokens | `GET`, `POST /settings/api-keys` `{ name, modules[] }` → `{ apiKey, key }` (key shown once), `POST /:id/revoke` | See below |
| Attendance rules | `GET /settings/attendance`, `PUT /settings/attendance/:teamId`, `POST /settings/attendance/copy` `{ fromTeamId, toTeamIds[] }` | `{ punchInsideGeofence, blockEarlyPunchOut, autoPunchOutHours: 1–24 \| null, requireLocation }`. GET lists every team with `saved` and its settings (defaults when not saved) |
| Location tracking | Same shape on `/settings/location-tracking` | `{ trackingEnabled, intervalSec: 30 \| 60 \| 120 \| 300 \| 600 \| 900, onlyWhilePunchedIn, minDistanceM 0–500 }` |
| Odometer | Same shape on `/settings/odometer` | `{ enabled, readingAtPunchIn, readingAtPunchOut, photoRequired, unit: km \| mi, maxDailyDistance 1–2000 }`; when enabled at least one reading is required |
| Compliance | `GET` / `PUT /settings/compliance` `{ badDaysLimit 1–30 }` | Default 3 |
| Client templates | `GET`, `POST`, `PUT /:id`, `DELETE /:id` on `/settings/client-templates`; mappings `GET`, `POST`, `PUT /:id`, `DELETE /:id` on `/settings/client-templates/mappings` | See "Client templates" below |
| Communication rules | `GET /settings/communication` → `{ rules, emailTransport: log \| none }`, `GET /settings/communication/logs`, `POST`, `PUT /:id`, `DELETE /:id` on `/settings/communication/rules` | `{ recipient: employee \| reporting_manager \| custom, contact (email, custom only), event, channel: email, teamIds[] (empty = all), active }`. `sms` and `whatsapp` are rejected (not configured) |
| Integrations | `GET /settings/integrations` (catalogue, all `not_configured`), webhooks `GET`, `POST`, `PUT /:id`, `DELETE /:id`, `POST /:id/rotate-secret`, `POST /:id/test` on `/settings/integrations/webhooks`; `GET /settings/integrations/logs?status=&search=`, `POST /settings/integrations/logs/:id/replay` | See "Webhooks" below |

### Employee links to Settings
`POST` and `PUT /employees` also accept:
- `leavePolicyId` and `holidayPlanId`
- `customFields: { [customFieldId]: value }`

Values are checked against the active field definitions:
- Required fields must be filled.
- Dropdown values must be one of the options.
- Unknown field ids are dropped.
- Values of inactive fields are kept but not shown.
- Errors come back as `fields["customFields.<id>"]`.

### Field app settings: `GET /tracking/config`
Any signed-in user linked to an employee. Returns `{ team, attendance, location, odometer }` for the caller's team (defaults without a team). The rules are also applied by the server:
- `POST /attendance/device/punch`: location required (requireLocation or punchInsideGeofence); inside a live **restriction** geofence (not applied while none exists, **Inferred**); no OUT before the scheduled shift end (overnight shifts end the next day).
- `POST /tracking/locations`: **400** while the team's tracking is off.
- Auto punch out: every 15 minutes, a punch-in left open longer than `autoPunchOutHours` gets an OUT at punch-in + hours with source `auto`.

### Client templates
- Template: `{ name ≤ 60 (unique, case-insensitive), description?, teamIds[] (empty = all teams), fields: [{ key, label, type: text \| number \| date \| dropdown \| checkbox, required, options[] }] }`, 1–40 fields with unique keys and labels; dropdowns need 2–50 unique options. At most 50 templates. Deleting a template used by clients is **409**; its mappings go with it.
- Clients: `POST` / `PUT /clients` accept `templateId` (null removes it) and `templateValues: { [key]: value }`. Values are checked against the template (required, number, `YYYY-MM-DD` date, dropdown option, boolean); errors come back as `fields["templateValues.<key>"]`. Leaving `templateId` out of a `PUT` keeps the current template and values. `GET /clients/options` lists the templates the caller may use (all-scope: all; others: their teams' and all-team templates).
- Mapping: `{ sourceTemplateId, targetTemplateId (different), fieldMap: { targetKey: sourceKey } }`; one per pair; a target field is filled only from the same type (text accepts any). Fields removed from a template are dropped from its mappings.
- `POST /clients/:id/convert-template` `{ targetTemplateId }` (`clients:edit`): needs a mapping from the client's current template; the mapped values must satisfy the target template.

### Webhooks
- Events: `leave.submitted/approved/rejected`, `regularisation.submitted/approved/rejected`, `expense.submitted/approved/rejected/paid`, `order.placed/approved/rejected/cancelled`, `task.assigned`, raised with the in-app notifications after the change is saved.
- Create returns the secret once (`whsec_…`); lists show the last 4 characters. The secret is stored (it is needed to sign) and can be rotated.
- Delivery: `POST` with JSON `{ id, event, occurredAt, data: { <entity>: { id, summary, employee, … } } }` and headers `X-FieldOps-Event`, `X-FieldOps-Delivery` (event id), `X-FieldOps-Signature: t=<unix>,v1=<hex>` where `v1 = HMAC-SHA256(secret, "<t>.<raw body>")`. 5 s timeout, redirects not followed; any 2xx is success.
- Retries: up to 5 attempts, 30 s, 2 min, 8 min, 32 min apart (a dispatcher runs every 30 s and claims each delivery so it is sent once). Switching a webhook off or deleting it ends its pending deliveries.
- `POST /:id/test` sends `webhook.test` once (even when switched off) and returns the log entry. Replay sends a finished delivery again as a new event (new id, `replayed: true`).
- Destinations: in production only https URLs that resolve to public addresses; elsewhere http and local addresses are allowed for development. Credentials in the URL are refused.

### API keys
Send `Authorization: Bearer fo_live_…` with each request.
- A key can **view and export** the modules it was given, but only while those modules are enabled. It cannot make changes, and it never has access to Settings.
- An `Authorization` header takes precedence over a session cookie.
- Only a SHA-256 hash of the key is stored. `lastUsedAt` is updated at most once a minute.
- Revocation takes effect on the very next request.

## Attendance

Every attendance query is limited to the employees the caller may see:
- **All-scope roles** (Admin) see the whole company.
- **Own-scope roles** (Marketing Person) see their own employee record plus anyone who reports to them.

Calendar views (muster, roster, overview, weekly shifts, pickers) list **active** employees only. Punch and regularisation history also includes deactivated employees.

All days are calendar days in the **company timezone** (Settings → Account). Dates are `YYYY-MM-DD`, times are `HH:MM` (24-hour), and stored instants are UTC.

| Permission | Allows |
|---|---|
| `attendance:view` | Every `GET` below |
| `attendance:create` | Raise or cancel a regularisation; device-simulator punches |
| `attendance:edit` | Shifts, weekly patterns, roster, marking the muster |
| `attendance:delete` | Deleting shifts |
| `attendance:approve` | Approving or rejecting regularisations |
| `attendance:export` | Muster CSV |

List endpoints take `page` (from 0), `pageSize` (10/20/50/100), `search` (name or employee ID) and `teamId` (comma-separated). They return `{ data, total, page, pageSize }`.

| Area | Endpoints | Rules |
|---|---|---|
| Config | `GET /attendance/config` → `{ deviceSimulator }` | Whether the development simulator is on |
| Employee picker | `GET /attendance/employees?search=` → `[{ id, name, code, self }]` | Up to 500 active employees in scope. `self` marks the caller's own record |
| Overview | `GET /attendance/overview?days=7..31&teamId=` | Today's totals (employees, punched in, punched out, not marked, off duty), the off-duty list, live status per employee, and a daily series (present, absent, weekly off, holiday, average hours) |
| Shifts | `GET`, `POST`, `PUT /:id`, `DELETE /:id` on `/attendance/shifts` | `{ name ≤ 40, startTime, endTime ≠ startTime, graceMinutes 0–240, isDefault }`. An end time earlier than the start means the shift crosses midnight. Names are unique (case-insensitive), and there is exactly one default. `employeeCount` includes employees who use the default implicitly. Delete returns 409 for the default shift or a shift in use (weekly pattern or roster) |
| Weekly shifts | `GET /attendance/weekly-shifts`; `PUT` `{ employeeIds[], pattern[7] }` | `pattern[weekday]` (0 = Sunday) is a shift id, or `null` for a weekly off. Without a pattern, an employee works the default shift Monday–Saturday |
| Roster | `GET /attendance/roster?from&to` (≤ 31 days); `PUT` `{ entries: [{ employeeId, date, shiftId }] }` (≤ 2000) | `shiftId`: a shift id, `null` (weekly off), or `"pattern"` to remove the date-specific entry. Cells report `source: roster \| weekly` |
| Muster | `GET /attendance/muster?from&to` (≤ 31 days) | Per employee and day: `{ status, override, pendingRequest, firstIn, lastOut }` plus totals |
| Mark | `POST /attendance/muster/mark` `{ entries[], status: P\|A\|WO\|PH\|HD\|clear, note? }` | Admin override. `clear` restores the computed status. Future dates and days before joining are rejected (400) |
| Export | `GET /attendance/muster/export.csv?from&to` | CSV of up to 2000 employees with totals and a legend. Formula-injection safe |
| Punches | `GET /attendance/punches?from&to` (≤ 93 days) `&type=IN\|OUT\|all` | Newest first, with the local date and time, source, address, site, coordinates and photo URL |
| Device simulator | `POST /attendance/device/punch` `{ employeeId, type, occurredAt?, lat?, lng?, address?, siteName? }` | **404 unless `ENABLE_DEVICE_SIMULATOR=true`** (startup refuses it in production). Own-scope users may punch only for themselves. Punches alternate IN → OUT within a day (otherwise 409) and can't be in the future |
| Regularisation | `GET /attendance/regularisations?status=pending\|approved\|rejected\|cancelled\|all` | Each item has `canDecide`, `canCancel` and `pendingWith` (the reporting manager) |
| | `POST /attendance/regularisations` `{ employeeId?, date, session: full\|first_half\|second_half, inTime < outTime, reason }` | Own-scope users always request for themselves (another `employeeId` → 403). The date must be within the last 60 days, not in the future and not before joining. Only one pending request per day (409) |
| | `POST /:id/decision` `{ decision: approve\|reject, rejectReason? }` | Rejecting needs a reason. Allowed for all-scope approvers, or the employee's reporting manager; never for your own request. Approving writes the day into the muster: a full day becomes `P` and a half session `HD`, with the requested times. A request that is already decided → 409 |
| | `POST /:id/cancel` | The person who raised the request, or the employee, while it is pending |

### How a day's status is computed
The first rule that applies wins:
1. A future day, or a day before the joining date, is `-`.
2. An admin or regularisation override.
3. A non-optional holiday in the employee's holiday plan is `PH`.
4. The scheduled shift comes from the roster entry, then the weekly pattern, then the default (Sunday off). On a day with no shift, punches make it `P` and otherwise it is `WO`.
5. Approved leave: `L` for a full day, `HD` for a half-day session.
6. Any punch-in makes it `P`. A finished day (last punch is OUT) with less than half the shift worked is `HD`.
7. No punches: `NR` (no record) today, `A` for past days.

## Leaves

Leave data uses the same employee scope as Attendance: Admins see the company; a Marketing Person sees their own record and their reports.

| Permission | Allows |
|---|---|
| `leaves:view` | Every `GET` below except the preview |
| `leaves:create` | Apply for leave, request a comp off, preview, cancel your own request |
| `leaves:approve` | Approve or reject leave and comp-off requests |
| `leaves:edit` | Adjust balances |
| `leaves:export` | Balance CSV |

| Area | Endpoints | Rules |
|---|---|---|
| Overview | `GET /leaves/overview?month=YYYY-MM&year=&teamId=` | Approved days in the month by leave type, approved days per month of the year (a request is spread evenly over its calendar days), pending leave and comp-off counts, and who is on leave today |
| Employee picker | `GET /leaves/employees?search=` | Same list as the attendance picker, under `leaves:view` |
| Apply form | `GET /leaves/options?employeeId=` | The employee's policy, and per leave type: `allowHalfDay`, `balance`, `available` (balance minus pending). Own-scope users always get their own record. 400 if the employee has no leave policy |
| | `GET /leaves/preview?employeeId&fromDate&toDate&session` → `{ days }` | Working days the request would be charged |
| Requests | `GET /leaves/requests?status=pending\|approved\|rejected\|cancelled\|all` | Each item has `days`, `canDecide`, `canCancel` and `pendingWith` |
| | `POST /leaves/requests` `{ employeeId?, leaveTypeId, fromDate, toDate, session: full\|first_half\|second_half, reason }` | Own-scope users apply for themselves. Checks, in order: the type is in the employee's policy; half days are allowed for it and cover a single date; the dates are not before joining; they stay within one leave year; at most 60 calendar days; no overlap with a pending or approved request (409); at least one working day; enough `available` balance |
| | `POST /leaves/requests/:id/decision` `{ decision, remarks? }` | Rejecting needs remarks (≥ 3 characters). Who may decide depends on the policy's approval flow (below); never your own request. Already decided → 409 |
| | `POST /leaves/requests/:id/cancel` | The person who applied, or the employee: while pending, or once approved but before the leave starts |
| Balances | `GET /leaves/balances?search&teamId&leaveTypeId` | One row per employee (paginated) with the policy, the current leave year and an item per leave type: `granted, carriedForward, credited, adjusted, entitlement, expired, consumed, pending, balance, available` |
| | `GET /leaves/balances/export.csv` | Up to 2000 employees, one line per leave type. Formula-injection safe |
| | `GET /leaves/balances/:employeeId/transactions?leaveTypeId=` | The movements behind the current year's balance: expired, carried forward, granted, comp-off credits, adjustments and leave taken, oldest first |
| | `POST /leaves/balances/adjust` `{ employeeId, leaveTypeId, days, reason }` | `days` is signed, non-zero, in whole or half steps, within ±366. Recorded against the current leave year. A deduction may not take `available` below zero |
| Comp off | `GET /leaves/comp-off?status=` | As for requests, plus `workedDate`, the leave type credited and the policy |
| | `POST /leaves/comp-off` `{ employeeId?, workedDate, duration: full\|half, reason }` | The policy needs a Compensatory Off type. The date must be in the past and within 60 days, a weekly off or holiday for the employee, and have a punch-in. One pending or approved claim per day (409) |
| | `POST /leaves/comp-off/:id/decision`, `POST /leaves/comp-off/:id/cancel` | As for leave requests; cancel only while pending |

### Approval flows
Set per leave policy (Settings → Leaves & Holidays):
- **manager:** the employee's reporting manager, or any all-scope approver.
- **manager_then_admin:** the reporting manager approves step 1, then an all-scope approver gives final approval. An all-scope approver acting at step 1 completes both steps.
- **admin:** all-scope approvers only.

Approvers need `leaves:approve`. Nobody can decide their own request.

### How balances are computed
Balances are computed from the records on every read; nothing is stored as a running total.
- **Leave year:** starts on the 1st of the policy's `cycleStartMonth`.
- **Granted:**
  - `regular` types get `daysPerYear`, pro-rated by the months left in the year, counting the joining month, when the employee joined during the year.
  - `auto_earned` types accrue monthly (`daysPerYear / 12` for each month started so far, from the joining month).
  - `comp_off` types get nothing up front.
  - Results are rounded down to the half day.
- **Carried forward:** last year's closing balance (its grant, credits and adjustments, minus leave taken), up to the rule's `carryForwardMax`. The rest is **expired**.
- **Credited:** approved comp offs, counted in the leave year they were **approved** in.
- **Entitlement** = granted + carried forward + credited + adjusted.
- **Balance** = entitlement − consumed (approved leave starting this year).
- **Available** = balance − pending.
- **Charged days:** working days only. Weekly offs (roster, then weekly pattern, then default) and non-optional holidays in the employee's holiday plan are not charged. A half-day session is 0.5.

## Dashboard and tracking

The dashboard reads use the same employee scope as Attendance. The tracking endpoints are what the mobile app writes to: location samples, phone health, and the reminders it fetches.

| Permission | Allows |
|---|---|
| `dashboard:view` | Every dashboard `GET` below |
| `dashboard:export` | Attendance Status CSV |
| `dashboard:edit` | Send compliance reminders |
| `attendance:create` | Upload location samples and phone health. The Attendance module must be on |
| signed in, with an employee record | Read and mark your own reminders |

| Area | Endpoints | Rules |
|---|---|---|
| Live status | `GET /dashboard/live?teamId=` | One row per active employee (up to 2000): today's punch `state` (`in`, `out`, `none`), day `status`, `offReason` (Weekly Off, Public Holiday, On Leave), first punch-in, last punch-out, the latest punch's `punchSource`, `lastLocation` and `inactive`. Times come as `{ at (ISO), date, time }` in the company time zone |
| Overview | `GET /dashboard/overview?teamId=` | The live rows, plus `totals` (punched in, out, not punched, off duty, inactive), `staffing` (`present` / `expected`), `teams` (in and out per team) and `offDuty` |
| | `GET /dashboard/working-hours?month=YYYY-MM` | Average hours per day of the month, up to today, over employees who worked that day. Future months: 400 |
| | `GET /dashboard/attendance-status.csv?teamId=` | Today's status per employee: team, phone, punch times and source, inactive, last location, coordinates, last seen, battery. Formula-injection safe; audited |
| Timeline | `GET /dashboard/timeline?employeeId&date` | One employee-day: `status`, `metrics` (attendance minutes including a punch-in still open today, tracked minutes, GPS distance in km, sample count), `device` (latest phone report within 7 days), `path` (GPS samples) and `events` (punches, halts, travel, gaps) in time order. Future dates: 400. Outside your scope: 404. Deactivated employees' history stays visible |
| | `GET /dashboard/employees?search=` | Employee picker, under `dashboard:view` |
| Compliance | `GET /dashboard/compliance?days=3..14&filter=all\|bad_app\|bad_location&teamId=` | Per employee: app version, device, the latest report's app and location state (`good`, `bad`, `none`), per-day states, and when they were last reminded. `badApp` and `badLocation` count people with bad settings **yesterday**, whatever the filter |
| | `POST /dashboard/compliance/notify` `{ employeeIds, kind: app\|location }` → `{ sent, skipped }` | Stores a reminder per visible employee, naming the problems from their latest report of that kind. Anyone already reminded about the same kind within 60 minutes is skipped. Audited |
| Tracking (mobile app) | `POST /tracking/locations` `{ employeeId?, pings: [{ recordedAt, lat, lng, accuracyM?, battery?, gpsOn?, address? }] }` → `{ accepted, duplicates, rejected }` | Up to 500 samples per upload. Leave out `employeeId` to upload for yourself. Only all-scope callers (API keys, admins) may name someone else; own-scope callers get 404 for others. Samples more than a minute in the future or older than 7 days are rejected. A sample already stored (same employee and `recordedAt`) counts as a duplicate, so offline batches can be re-sent safely |
| | `POST /tracking/device-status` `{ employeeId?, reportedAt?, appVersion?, manufacturer?, model?, osVersion?, issues: [...] }` | Merged into that employee's company-local day. Issues accumulate, so a day stays bad once any report was bad. Version and device come from the latest report. Issue codes: `battery_optimisation`, `autostart_off`, `background_restricted`, `notifications_off` (app); `location_permission`, `gps_off`, `precise_location_off` (location). At most 2 days old |
| | `GET /tracking/notifications`, `POST /tracking/notifications/:id/read` | Your own reminders, unread first, up to 50. There is no push provider: the app fetches these when it syncs |

### Live status rules
- **Last location:** the newer of the latest GPS sample (last 7 days) and today's latest punch that has coordinates. `source` says which one.
- **Inactive:** punched in, with nothing from the phone for 30 minutes since the later of the punch-in and the last sample.
- **Staffing strength:** employees who punched in today, out of those expected today. Expected excludes anyone not yet joined and anyone on a weekly off, public holiday or approved leave who hasn't punched.
- Data refreshes by polling: every 30 seconds on Live Location, Card View and today's Timeline; every minute on the Overview. The reference pushes updates instead (see REFERENCE_AUDIT, "Realtime").

### How the timeline is built
From the day's samples, in time order:
- **Halt:** a run of GPS samples that stays within 150 m of its first sample for at least 10 minutes. Its position is the run's average; its address is the first one any sample carried.
- **Gap:** consecutive samples more than 15 minutes apart, or samples sent with GPS off (their position is stale). Adjacent gaps merge, and `gpsOff` marks the ones with GPS switched off.
- **Travel:** everything else between halts. Distance is the sum of straight lines between samples, skipping jumps faster than 200 km/h (GPS glitches). Under 100 m counts as drift and is dropped.
- **Time tracked:** the sum of sample-to-sample intervals that are 15 minutes or less, with GPS on.
- **GPS distance:** the sum of the travel distances.

## Tasks

A task is scheduled work for one employee, or for a team: an open team task belongs to whoever in the team starts it first. Its form is a task type built in Settings → Tasks (none for a "Default task"). Schedules are entered as a company-local date, start time and end time.

Scope: all-scope callers see every task. Own-scope callers see the tasks of employees they may see (themselves and their reports) plus open tasks for their own team, and may only assign to those employees or their own team.

| Permission | Allows |
|---|---|
| `tasks:view` | Every `GET` below except the CSV |
| `tasks:create` | New tasks, and starting or completing your own tasks from the mobile app (and the device simulator) |
| `tasks:edit` | Edit, reschedule and reassign |
| `tasks:delete` | Delete |
| `tasks:export` | CSV |

| Area | Endpoints | Rules |
|---|---|---|
| List | `GET /tasks?from&to&status&templateId&teamId&search&page&pageSize` | Tasks scheduled in the company-local days `from`–`to` (at most 93), earliest first. `status`: `not_started`, `delayed`, `in_progress`, `completed` or `all`. Search matches employee name or ID, task type, address and Internal Task ID. The team filter covers open team tasks and the team's employees |
| | `GET /tasks/:id` | One task with its form (`sections`) and submitted `values`. `editable` is true until it starts. Outside your scope: 404 |
| | `GET /tasks.csv?…` | The same filters, up to 10,000 rows, with form values as "Label: value" pairs. Formula-injection safe; audited |
| | `GET /tasks/options`, `GET /tasks/employees?search=`, `GET /tasks/config` | Active task types (with their team limits) and the teams you may assign to; the employee picker; whether the device simulator is on |
| Change | `POST /tasks`, `PUT /tasks/:id` `{ templateId?, assigneeType: employee\|team, employeeId?, teamId?, date, startTime, endTime, address?, lat?, lng?, notes?, internalId? }` | End after start, same day. Employees must be active and in your scope. A task type must be active (a task keeps an inactive one it already uses) and, if limited to teams, available to the assignee's team. Internal Task ID is unique per company among tasks not deleted. Editing a task that has started: 409. Audited |
| | `POST /tasks/bulk/reschedule` `{ ids, date, startTime, endTime }`, `POST /tasks/bulk/reassign` `{ ids, assigneeType, employeeId?, teamId? }` → `{ updated, skipped }` | Up to 200 tasks. Tasks that have started, are outside your scope, or (reassign) whose task type isn't available to the new team are skipped. Audited |
| | `POST /tasks/bulk/delete` `{ ids }` → `{ updated, skipped }` | Soft delete, any status. Audited |
| Overview | `GET /tasks/overview?from&to&teamId&templateId` | `counts` per status, `completionRate`, `onTimeRate` (started no later than scheduled, of started tasks), `avgDurationMinutes` (start to completion), `daily` status counts for every day in the range, `byTemplate` (top 6, the rest as "Other"), and per-employee `employees` summaries (completed, average per day with tasks, average and total duration, forms submitted) |
| Mobile app | `GET /tracking/tasks?date=` | Your tasks for a company-local day, with open tasks for your team |
| | `POST /tracking/tasks/:id/start` `{ at?, lat?, lng? }` | Your task, or an open task for your team (it becomes yours). Already started: 409. `at` more than 5 minutes in the future: 400 |
| | `POST /tracking/tasks/:id/complete` `{ at?, lat?, lng?, values }` | Must be started (409 otherwise) and not before its start. `values` are checked against the form: errors come back as `values.<fieldId>`. Image and file fields are skipped: there is no file storage yet |
| Simulator | `POST /tasks/:id/simulate` `{ action: start }` or `{ action: complete, values }` | Development only (`ENABLE_DEVICE_SIMULATOR`), otherwise 404. Starts or completes the task as its assignee: all-scope callers for anyone, others only for themselves |

### Statuses
Stored as `not_started`, `in_progress` or `completed`. **Delayed** is worked out when read: not started, and the scheduled start has passed. **Start delayed time** is how much later than scheduled a task started; **task duration** is start to completion.

### Form values
| Field type | Value |
|---|---|
| Text, Address | text, up to 1000 characters |
| Number | a number |
| Date | `YYYY-MM-DD` |
| Time | `HH:MM` (24-hour) |
| Contact | 6–15 digits, optional leading `+` (spaces and dashes are removed) |
| Dropdown | one of the options |
| Checkbox | a list of options |
| Location | `{ lat, lng }` |
| Image, File | not stored (file storage isn't configured) |

## Clients & Sites

**Clients** are customer places field staff visit. **Sites** are the company's own places (warehouses, stores, offices), each with a site type from Settings → Site Types. **Geofences** are circular areas with a purpose. Every place has a pin (latitude, longitude) and a radius in metres (10–5000). Clients may have no pin yet; sites and geofences always have one.

Scope: all-scope callers see every client. Own-scope callers see clients visible to everyone, to their team or a report's team, to themselves or a report, and the clients they created. They can change only the clients they created; others come back with `editable: false`. They can only make a client visible to their own teams and to employees they manage. Sites and geofences are company-wide: everyone with `clients:view` sees all of them.

API access tokens can read (and export, if granted) but never change Clients & Sites: records keep who created and changed them.

| Permission | Allows |
|---|---|
| `clients:view` | Every `GET` below except the CSVs |
| `clients:create` | New clients, sites and geofences |
| `clients:edit` | Edit; move clients to sites; convert sites ↔ geofences |
| `clients:delete` | Delete (soft) |
| `clients:export` | CSVs |

| Area | Endpoints | Rules |
|---|---|---|
| Clients | `GET /clients?search&category&city&teamId&location&sort&page&pageSize` | Search matches name, Client ID, contact name and number, address, city and pin code (every word must match). `category` and `city` take comma-separated values. `teamId`: visible to those teams (everyone-visible clients included). `location`: `all`, `has` (has a pin) or `none`. `sort`: `name`, `code`, `city`, `category`, `createdAt`, `updatedAt` with `:asc`/`:desc`; unknown fields fall back to name |
| | `GET /clients/:id`, `GET /clients/options` | One client (404 outside your scope); the categories and cities in use, and the teams and employees you may make clients visible to |
| | `GET /clients/map?…` | The same filters: up to 2000 pins as `{ points, total, withoutLocation }` |
| | `GET /clients.csv?…` | The same filters and sort, up to 10,000 rows. Formula-injection safe; audited |
| | `POST /clients`, `PUT /clients/:id` `{ name, code?, visibility: everyone\|teams\|employees, visibleTeamIds?, visibleEmployeeIds?, contactName, countryCode?, contactNumber?, email?, address?, city?, state?, country?, pincode?, lat?, lng?, radius?, canOverrideAddress?, category?, description? }` | Name 2–100 and contact name required. Latitude and longitude come as a pair. A contact number needs a country code. Category and city can't contain commas (they are filters). Visibility lists are required for their mode and cleared otherwise. Client ID is unique per company among clients not deleted (case-insensitive). Own-scope: 403 when editing someone else's client. Audited |
| | `POST /clients/bulk/delete` `{ ids }` | Up to 200. Own-scope callers' other people's clients are skipped. Audited |
| | `POST /clients/bulk/move-to-site` `{ ids, siteTypeId? }` | Each client becomes a site (name, ID, address, pin, radius, contact kept) and is removed from Clients, one transaction per client. Skipped: no pin, Client ID already used as a Site ID, or (own-scope) not yours. Audited |
| Sites | `GET /sites?search&siteTypeId&sort&page&pageSize`, `GET /sites/:id`, `GET /sites/map?…`, `GET /sites.csv?…`, `GET /sites/options` | Search matches name, Site ID, address, city, contact and site type. `sort`: `name`, `code`, `siteType`, `createdAt`, `updatedAt`. Options: the site types (readable without Settings access) |
| | `POST /sites`, `PUT /sites/:id` `{ name, code?, siteTypeId?, address?, city?, pincode?, lat, lng, radius?, email?, description?, contactName?, countryCode?, contactNumber? }` | Pin required. Site ID unique per company among sites not deleted. Audited |
| | `POST /sites/bulk/delete` `{ ids }`, `POST /sites/bulk/convert` `{ ids, purpose }` | Convert: each site becomes a geofence with the same name, pin, radius and description, and is removed from Sites. Audited |
| Geofences | `GET /geofences?search&purpose&sort&page&pageSize`, `GET /geofences/:id`, `GET /geofences/map?…`, `GET /geofences.csv?…`, `GET /geofences/counts?search` | `purpose`: `notification` (In-Out Notification), `restriction` (Work Restriction), `territory` or `all`. `sort`: `name`, `purpose`, `radius`, `createdAt`, `updatedAt`. Counts per purpose for the filter chips |
| | `POST /geofences`, `PUT /geofences/:id` `{ name, purpose, address?, lat, lng, radius?, description? }` | Default radius 300 m. Audited |
| | `POST /geofences/bulk/delete` `{ ids }`, `POST /geofences/bulk/convert` `{ ids, siteTypeId? }` | Convert: each geofence becomes a site and is removed from Geofences. Audited |

Bulk results: `{ done, skipped: [{ name, reason }] }`.

**Site types in use:** `DELETE /settings/site-types/:id` returns 409 while live sites use the type ("N sites use this site type"). Deleted sites are detached so the type can then be removed.

**Not built yet:** geofence purposes are labels. Arrival/departure alerts and punch restrictions based on them need Notifications and attendance rules. Clients use fixed fields: Client Templates (Settings) and custom client fields are a second-pass item. There is no address search (it needs a geocoding service); pins are placed on the map or typed.

## Order (Orders & Products)

**Products** are a company-wide catalogue. **Orders** are placed in the field (the mobile app's API below, the development simulator, or the seed); the panel views, approves, rejects and cancels them but never creates or edits them, as in the reference.

Scope: all-scope callers see every order. Own-scope callers see orders placed by themselves and their reports. Products are visible to everyone with `orders:view`.

API access tokens can read (and export, if granted) but never write: products, order placement, approvals and cancellations all return 403.

| Permission | Allows |
|---|---|
| `orders:view` | Every `GET` below except the CSVs; reading the receipt template |
| `orders:create` | Placing orders, adding collections and cancelling your own pending orders (field app); the simulator |
| `orders:edit` | Adding and changing products; editing and resetting the receipt template |
| `orders:delete` | Deleting products (soft) |
| `orders:approve` | Approving and rejecting pending orders; cancelling pending or approved orders |
| `orders:export` | CSVs |
| `settings:view` / `settings:edit` | Settings → Orders (per team) |

**Money** is sent and returned as decimal strings with two places (`"1234.50"`); requests may also send numbers. Amounts are computed exactly (whole paise, half-up rounding) and stored as `numeric(14,2)`. Per line: selling price = list price × (1 − discount %), rounded to the paisa; taxable = selling price × quantity; tax = taxable × tax %, rounded once per line; amount = taxable + tax (tax is added on top). An order's sub total is the sum of taxable amounts; total = sub total + tax.

| Area | Endpoints | Rules |
|---|---|---|
| Products | `GET /products?search&category&tax&discount&sort&page&pageSize` | Search matches SKU name, SKU ID, description and category (every word). `category`: comma-separated. `tax`, `discount`: `all`, `yes`, `no`. `sort`: `name`, `code`, `category`, `listPrice`, `taxPct`, `maxDiscountPct`, `createdAt` |
| | `GET /products/:id`, `GET /products/options`, `GET /products.csv?…` | Options: categories in use. CSV: up to 10,000 rows, audited |
| | `POST /products`, `PUT /products/:id` `{ name, code, description?, category?, listPrice, taxApplicable, taxPct?, discountApplicable, maxDiscountPct? }` | SKU name 2–100; SKU ID 1–45 (letters, numbers, `- _ . /`), unique per company among live products ignoring case; list price 0–10,000,000 with at most 2 decimals; percentages 0–100. Tax % (and max discount %) required and above 0 when its option is on, and stored as 0 when off; a blank value counts as not given. Changing a product never alters past orders. Audited |
| | `POST /products/bulk/delete` `{ ids }` | Up to 200; soft delete (past order lines keep their copy). Returns `{ deleted, skipped }`. Audited |
| Orders | `GET /orders?from&to&search&status&teamId&employeeId&taskId&sort&page&pageSize` | `from`/`to` (company days, at most 93 days) required. Search matches invoice number, client, employee and team. `status`: comma-separated `pending`, `approved`, `rejected`, `cancelled`. `teamId` is the employee's team when the order was placed. `sort`: `orderedAt` (default, newest first), `invoiceNumber`, `employee`, `client`, `team`, `skuCount`, `quantity`, `total`, `collected`, `status`. The response adds `totals: { quantity, value }` over every matching order except rejected and cancelled ones |
| | `GET /orders/sku?…` | "SKU Details": one row per product line of the matching orders; a search word must match the line's SKU name or ID, or its order. `sort`: `orderedAt`, `invoiceNumber`, `product`, `code`, `quantity`, `amount`. Totals over lines of live orders |
| | `GET /orders/:id` | Lines (with the product copy and prices), payments, client address and phone, task, decision, and `canDecide` / `canCancel` for the caller. 404 outside your scope |
| | `GET /orders.csv?…`, `GET /orders/sku.csv?…` | The same filters and sort, up to 10,000 rows, audited |
| | `GET /orders/options` | Teams, and the employees in your scope (filters and the simulator) |
| | `POST /orders/:id/decision` `{ decision: approve\|reject, remarks? }` | Pending orders only (409 otherwise); a reason (3+ characters) is required to reject. Nobody decides their own order (403). Atomic: a second decision gets 409. Audited |
| | `POST /orders/:id/cancel` `{ remarks? }` | The person who placed the order may cancel it while pending (`orders:create`); approvers may cancel others' pending or approved orders. Rejected and cancelled orders are final (409). Audited |
| Overview | `GET /orders/overview/kpis` | Today and yesterday (company time): `orders`, `value`, `avgProductPrice` (taxable value ÷ units), `avgDiscountPct` (discount ÷ list value), `avgDiscount` (discount ÷ orders) |
| | `GET /orders/overview/trend?period=week\|month&metric=quantity\|value` | One point per day of this week (Monday first) or this month; days still to come have `value: null` |
| | `GET /orders/overview/stats?period&metric` | `byTeam` (live orders) and `byStatus` (every order) |
| | `GET /orders/overview/top-products?period&search` | Top 10 products by value |
| | `GET /orders/overview/summary?from&to&search&sort&page&pageSize`, `…/summary.csv` | Grouped by product: orders, quantity, value. `sort`: `value` (default), `name`, `code`, `orders`, `quantity` |
| Receipt template | `GET /orders/receipt-template`, `PUT /orders/receipt-template` `{ title, companyName, address?, terms? }`, `POST /orders/receipt-template/reset` | No saved template means the default (`isDefault: true`; company name from Settings → Account). The logo URL is the company logo. Audited |
| Settings → Orders | `GET /settings/orders` | Every team with `{ collectionEnabled, discountAllowed, onlyFromTasks, saved }`; teams never saved use the defaults (collections on, discounts on, orders outside tasks allowed) |
| | `PUT /settings/orders/:teamId` `{ collectionEnabled, discountAllowed, onlyFromTasks }`, `POST /settings/orders/copy` `{ fromTeamId, toTeamIds }` | Copy replaces the other teams' settings with the source team's. Audited |
| Field app | `GET /tracking/orders?date` | The caller's orders for a company day |
| | `POST /tracking/orders` `{ clientId, taskId?, items: [{ productId, quantity, discountPct? }], payments?: [{ amount, paidAt?, mode?, reference? }], notes?, at?, lat?, lng? }` | Places an order as the signed-in employee (403 for API tokens; 400 without a linked active employee). Checks, reported per field: the client is visible to the employee (everyone, their team, them, or created by them); a task must be their own and started, and is required when their team allows orders from tasks only; products must be live, each at most once; a discount needs the team's Discount Allowed, a product with discount applicable, and at most its max discount %; collections need the team's Collection Module and can't exceed the total; times can't be in the future. Prices come from the products. Invoice numbers (`INV-000123`) come from a per-company counter incremented atomically in the same transaction, so concurrent orders never share one. Starts `pending`. Audited |
| | `POST /tracking/orders/:id/payments` `{ amount, paidAt?, mode?, reference? }` | Your own pending or approved order; the Collection Module must be on. Added with one conditional update, so concurrent collections can't exceed the balance due (400 with the balance). `collected` is always the sum of the payment records. Audited |
| | `POST /tracking/orders/:id/cancel` `{ remarks? }` | As `POST /orders/:id/cancel` |
| Simulator | `POST /orders/simulate` `{ employeeId?, clientId?, taskId?, items?, payments? }` | **404 unless `ENABLE_DEVICE_SIMULATOR=true`.** Places an order as the mobile app would, with the same checks. All-scope callers may act for any active employee; others act as themselves. Left-out parts are picked at random within the employee's limits. `GET /orders/config` returns `{ deviceSimulator }` |

**Inferred** (the reference tenant had no orders, so only the list layouts, columns and settings were seen): the four statuses and who may change them, the order drawer, the SKU Details columns, the overview's metric and period options and KPI definitions, and payments as records.

**Not built yet:** SKU images (need file storage), product CSV import, OTP verification while placing orders (needs SMS), emailing invoices to customers (Custom recipients), custom fields for orders and products, the "Order" field type in task forms, Order and Sales reports (Reports module), and order badges on Dashboard Card View.

## Expenses

**Claims** are submitted in the field (the mobile app's API below, the development simulator, or the seed). The panel views, approves, rejects and marks them as paid but never creates or edits them, as in the reference.

Scope: all-scope callers see every claim. Own-scope callers see their own claims and their reportees' (employees whose reporting manager they are). API access tokens can read and export (if granted) but never write.

| Permission | Allows |
|---|---|
| `expenses:view` | Every `GET` below except the CSV, including receipts |
| `expenses:create` | Submitting, editing and withdrawing your own claims, uploading receipts (field app); the simulator |
| `expenses:approve` | Approving and rejecting claims you may decide (see below); marking approved claims as paid (all-scope only) |
| `expenses:export` | CSV |
| `settings:view` / `settings:edit` | Categories and Additional Settings |

**Money** travels as decimal strings with two places, computed exactly in paise (as for orders) and stored as `numeric(12,2)`. For a category with `ratePerKm`, the claim amount is `distanceKm × ratePerKm`, rounded half up to the paisa; the category's rate at submission is kept on the claim.

**Statuses and approval (inferred):**
- A new claim is `pending`. If Additional Settings → "Send claims to the reporting manager first" is on and the employee's reporting manager is an active user whose role has `expenses:approve`, the claim waits for them (`pendingWith` = their name); otherwise it waits for any admin (`pendingWith` = `"Admin"`).
- The manager it waits for may approve (full or partial; it then waits for an admin, still `pending`, with `lastApproved` set) or reject. Any all-scope approver may decide at any stage, and their approval is final (`approved`).
- An approval can't exceed the previous approval (or the claim), and approving less needs a comment. Rejecting needs a reason (3+ characters). Nobody decides their own claim.
- `approved` → `paid` by an all-scope approver, with a payment date (not in the future, not before approval) and an optional reference. Nothing is transferred by the app.
- The employee may edit a pending claim until someone has approved part of it, and withdraw it while pending (`withdrawn`). Rejected, withdrawn and paid claims are final.
- Every status change is a conditional update on a version number, so concurrent decisions get 409. Each step is recorded in the claim's history and audited.

| Area | Endpoints | Rules |
|---|---|---|
| Claims | `GET /expenses?from&to&search&status&categoryId&teamId&employeeId&actionable&sort&page&pageSize` | `from`/`to` are expense dates, at most 93 days. Search matches description, category, team, employee name and ID (every word). `status`: comma-separated `pending`, `approved`, `rejected`, `paid`, `withdrawn`. `teamId` is the employee's team at submission. `actionable=mine`: pending claims waiting for you (and, for all-scope approvers, those waiting for any admin), never your own. `sort`: `expenseDate` (default, newest first), `employee`, `category`, `distanceKm`, `claimed`, `lastApproved`, `team`, `status`, `submittedAt`. The response adds `totals: { claimed, approved }` over every matching claim except rejected and withdrawn ones. Each row has `overdue` |
| | `GET /expenses/:id` | Receipts (with URLs), history (action, actor, amount, comment, time), payment details, `canDecide`, `canPay` and `maxApprovable` for the caller. 404 outside your scope |
| | `GET /expenses/:id/attachments/:attachmentId` | The receipt bytes, for callers who can see the claim (404 otherwise). `Content-Type` is the type detected on upload, with `nosniff`; images are served under a sandboxing CSP. `Cache-Control: private` |
| | `GET /expenses.csv?…` | The same filters and sort, up to 10,000 rows, audited. Columns: Expense Date, Employee Name, Employee ID, Designation, Description, Category, Distance Travelled (km), Claimed Amount, Last Approved Amount, Approved Amount, Status, Comment, Team, Pending With, Submitted At, Paid On, Payment Reference |
| | `GET /expenses/options` | Teams, employees in your scope (with `active`), and categories (with `active`) |
| | `POST /expenses/:id/decision` `{ decision: approve\|reject, amount?, comment? }` | See the approval rules above. `amount` defaults to `maxApprovable`. Audited |
| | `POST /expenses/:id/pay` `{ paidOn, reference? }` | Approved claims only (409 otherwise). Audited |
| Overview | `GET /expenses/overview/kpis` | `now` and `yesterday` (end of yesterday, company time), each with `pending`, `approved`, `overduePending`, `overdueApproved` as `{ count, amount }`, plus the two thresholds. Pending uses the claimed amount; approved means approved and unpaid, with the approved amount. Snapshots are rebuilt from the claims' submitted, decided, approved and paid times |
| | `GET /expenses/overview/trend?period=week\|month&metric=claimed\|approved\|count` | One point per expense date of this week (Monday first) or this month; days still to come have `value: null`. Claimed and count leave out rejected and withdrawn claims; approved counts approved and paid claims |
| | `GET /expenses/overview/by-category?period&metric` | Categories with a value above zero, largest first |
| | `GET /expenses/overview/top-teams?period&search` | Top 10 teams by claimed amount: `count`, `claimed`, `approved` |
| Additional Settings | `GET /settings/expense-settings`, `PUT /settings/expense-settings` `{ managerApproval, pendingOverdueDays 1–90, approvedOverdueDays 1–90, submissionWindowDays 1–365 }` | Defaults: on, 7, 15, 30. Audited |
| Field app | `GET /tracking/expense-categories` | Active categories with limits, rate per km and receipt rule |
| | `GET /tracking/expenses?from&to` | The caller's claims with expense dates in the range (at most 93 days, 200 claims) |
| | `POST /tracking/expense-attachments` `{ name, dataUrl }` | Uploads a receipt before submitting. PNG, JPEG or PDF, detected from the bytes (the declared type is ignored), at most 700 KB (the JSON body limit is 1 MB). Returns `{ id, name, mime, size }`. Files not attached to a claim within a day are removed; at most 20 waiting per employee |
| | `POST /tracking/expenses` `{ categoryId, expenseDate, description, amount?, distanceKm?, attachmentIds? }` | As the signed-in employee (403 for API tokens). Checked per field: the category is active; the date is not in the future and within the submission window; the amount (or, for per-km categories, the distance) is given and within the per-claim limit; receipts are required when the category says so, belong to you and aren't on another claim (at most 3); the monthly category limit (claims that aren't rejected or withdrawn, at their approved amount once decided) is checked under a per-employee, per-category lock, so concurrent claims can't exceed it. Audited |
| | `PUT /tracking/expenses/:id` `{ …same }` | Your own pending claim with no approval yet (409 otherwise). The receipt list replaces the previous one; receipts left out are deleted. Audited |
| | `POST /tracking/expenses/:id/withdraw` `{ comment? }` | Your own pending claim. Audited |
| Simulator | `POST /expenses/simulate` `{ employeeId?, categoryId? }` | **404 unless `ENABLE_DEVICE_SIMULATOR=true`.** Submits a claim as the mobile app would, with the same checks: an amount within the per-claim and remaining monthly limit, dated up to two days back, with a generated sample PDF receipt when the category requires one. All-scope callers may act for any active employee; others act as themselves. `GET /expenses/config` returns `{ deviceSimulator }` |

**Inferred** (the reference tenant had no claims; the overview, list columns and category settings were seen, and Additional Settings rendered blank): the statuses, the two-step approval and partial approval, payment records, the overview KPI definitions and chart options, the per-km rate, and the Additional Settings options.

**Not built yet:** advances (the "Enable For Advances" flag is stored only), multi-currency claims, notifications to approvers (Notifications module), the Expense Overview card on the Dashboard and expense badges on Card View (Dashboard second pass).

## Reports

Every report is built on the server from live data, with the caller's scope: all-scope callers get every employee, own-scope callers themselves and their reportees. Filters only narrow that scope (an employee outside it yields no rows). Nothing is cached or pre-generated.

| Permission | Allows |
|---|---|
| `reports:view` | The catalogue, options, custom reports, your schedules and their run history |
| `reports:export` | Downloading files (catalogue, custom reports, scheduled runs) |
| `reports:create` | Creating custom reports; managing your own custom reports and your own schedules (add, edit, pause, delete, run now) |
| `reports:edit` | Editing others' custom reports; adding, renaming and reordering folders. With all scope, managing everyone's schedules |
| `reports:delete` | Deleting others' custom reports; deleting folders |

The Marketing Person role has `reports:view`, `reports:export` and `reports:create` (migration `20261207065258_reports` adds them to existing roles). A report also needs its source module: `view` permission on it and the module enabled (for example Expense Claims needs `expenses:view`). Reports the caller can't run aren't listed and return 403. API tokens can read and download, never write.

**Catalogue** (`key`: title, source module, longest period):

| Group | Reports |
|---|---|
| Attendance | `attendance-summary` Summary (93 days), `attendance-details` Attendance Details (31), `punch-details` Punch Details (31) |
| Location & Travel | `location-details` Location Details (7), `timeline-details` Timeline Details (31), `geofence-in-out` Geofence In/Out (31) |
| Productivity | `tasks` Tasks/Photos/Forms (93, status filter), `photos-archive` Photos Archive (unavailable) |
| Sales | `orders` Order Reports (93, status), `sales` Sales (93, status), `targets` Targets (unavailable) |
| Expenses | `expense-claims` Expense Claims (93, status), `expense-summary` Expense Summary (93) |
| Leaves | `leave-requests` Leave Requests (93, status), `leave-balances` Leave Balances (as of a date) |

Unavailable reports carry an `unavailable` reason and are refused with 400: no file is produced without reliable data. Each definition (`GET /reports/catalogue`) lists its columns with their types.

**Files:** XLSX (one sheet, frozen header, filter, number formats: dates dd-mm-yyyy, money with two decimals, hours with two decimals) or CSV (UTF-8 with BOM, CRLF; dates `YYYY-MM-DD`, times `HH:MM`, date-times `YYYY-MM-DD HH:MM` in company time, money with two decimals). Cells starting with `=`, `+`, `-`, `@` are neutralised in CSV, and XLSX uses inline strings (never formulas). Files are named after the report and period, for example `order-reports-2026-12-01-to-2026-12-07.csv` or `leave-balances-as-of-2026-12-07.xlsx`, and served with `Content-Disposition: attachment`, `nosniff` and `Cache-Control: private, no-store`. A report over 50,000 rows is refused with 400 `REPORT_TOO_LARGE`; an empty period gives the header only. Every download is audited.

| Area | Endpoints | Rules |
|---|---|---|
| Catalogue | `GET /reports/catalogue` | The reports you can see, with columns and status options |
| | `GET /reports/options` | Teams and employees in your scope (with `code`, `active`), company-local `today`, and `emailDelivery` (false: no mail provider) |
| | `GET /reports/download?report&from&to&format&teamId&employeeId&status` | `format`: `xlsx` or `csv`. `teamId`, `employeeId`, `status`: comma-separated. Errors per field: "End date must be on or after the start date", "Choose at most N days for this report", "Choose statuses from the list", "This report has no status filter". As-of reports use `to` |
| Custom reports | `GET /reports/custom` | `{ folders, reports }`: folders in order with report counts; reports you can run, with `canEdit`, `canDelete`, `canRun` and `scheduledByMe` |
| | `POST /reports/custom` `{ name, description?, folderId?, report, columns[], teamId[], employeeId[], status[], range, format }` | `columns`: 1–60 keys of the report, each once, in file order. `range`: a period preset (`today`, `yesterday`, `last7`, `thisWeek`, `lastWeek`, `last30`, `thisMonth`, `lastMonth`) the report can cover. Names are unique per company |
| | `PUT /reports/custom/:id` `{ …same }`, `PATCH /reports/custom/:id/folder` `{ folderId }`, `DELETE /reports/custom/:id` | The creator (with `reports:create`), or `reports:edit` / `reports:delete`. Deleting removes its schedules |
| | `GET /reports/custom/:id/download?from&to&format` | The saved columns and filters with your scope; the period is checked against the report's maximum |
| Folders | `POST /reports/folders` `{ name }`, `PUT /reports/folders/:id` `{ name }`, `POST /reports/folders/reorder` `{ ids }` | `reports:edit`. Reorder must list every folder once |
| | `DELETE /reports/folders/:id` | `reports:delete`. Its reports become Uncategorised |
| Schedules | `GET /reports/schedules` | Your own; all-scope callers with `reports:edit` see everyone's (`owner`, `canManage`). Each has `nextRunAt` (null when paused) and `lastRun` |
| | `POST /reports/schedules` `{ name, report? , customReportId?, teamId[], employeeId[], status[], range, format, frequency, weekday?, monthDay?, time, active }` | Exactly one of `report` and `customReportId`. `frequency`: `daily`, `weekly` (`weekday` 0–6, Sunday first) or `monthly` (`monthDay` 1–31; shorter months run on their last day). `time` `HH:MM` in the company time zone |
| | `PUT /reports/schedules/:id`, `PATCH /reports/schedules/:id` `{ active }`, `DELETE /reports/schedules/:id` | Managers of the schedule. Resuming sets the next run from now |
| | `POST /reports/schedules/:id/run` | Runs now (`trigger: manual`) and returns the run |
| | `GET /reports/schedules/:id/runs` | The last 50 runs: trigger, status (`running`, `succeeded`, `failed`), period, row count, file name, size, error, `downloadable` |
| | `GET /reports/schedules/:id/runs/:runId/file` | `reports:export`. 410 once the file has expired |

**How schedules run:** the API checks every minute for active schedules whose `nextRunAt` has passed. Each one is claimed by moving `nextRunAt` forward with a conditional update, so it runs once even with several API processes; occurrences missed while the API was down run once, then the timetable continues. A run executes as the owner, with the owner's permissions and scope at that moment: a deactivated owner ("The owner of this schedule can no longer sign in.") or one without `reports:export` fails the run with that message. The period is the schedule's preset, relative to the run date. Files are kept for 30 days (`REPORT_RUN_RETENTION_DAYS`), then removed while the run record stays; runs left `running` for over an hour (a crash) are marked failed.

**Delivery:** no email provider is configured (`MAIL_TRANSPORT` is `log` or `off`), so files are delivered to the run history only; the UI says so. Email delivery waits for a mail provider.

**Inferred:** the column sets of every report (the reference showed only card titles), the Expenses and Leaves groups, the Geofence In/Out rules (a visit runs from the first to the last GPS sample inside a geofence, and ends at a sample outside, a tracking gap longer than the timeline's gap, or the end of the day), sharing custom reports across the company, and running schedules with the owner's access.

**Not built:** Photos Archive (photos are not stored yet), Targets (module not built), the reference "VASA" card (meaning unknown), email delivery of schedules.

## Targets

**Inferred** (the reference tenant had no targets). A target is a goal for one employee or one team, on one metric, over a period. What has been achieved is computed on every read; status is derived and never stored.

| Metric | Counts (in the company time zone, within the period) |
|---|---|
| `order_value` | Sum of order totals placed, orders pending or approved |
| `order_count` | Orders placed, pending or approved |
| `collections` | Payments recorded, on orders that are not rejected or cancelled |
| `tasks_completed` | Tasks completed |

Team targets count the team's current members. Status: `upcoming` (not started), `in_progress`, `achieved` (achievement reached the target, at any time), `missed` (ended short). `onTrack` (in progress only): progress ≥ the share of the period elapsed.

**Access:** `targets:view` to read; `targets:create` / `targets:edit` / `targets:delete` to write. All-scope users see every target; others see targets of employees in their scope (themselves and reportees) and of those employees' teams, and can't create, edit or delete a target set for themselves. The assignee must be in the writer's scope. API tokens can read only.

| Endpoint | Rules |
|---|---|
| `GET /targets/overview?month=YYYY-MM` | Targets overlapping the month (default this month): `counts` per status and `total`, `averageProgress` and `onTrack` / `behind` of those in progress, `byMetric`, `needsAttention` (furthest behind schedule), `leading` (highest progress) |
| `GET /targets/options` | Employees (active, in scope) and teams for the form, and the company-local `today` |
| `GET /targets?search&status&metric&assigneeType&teamId&employeeId&from&to&page&pageSize&sort` | `status`, `metric`, `teamId`, `employeeId`: comma-separated. `from`/`to`: targets whose period overlaps. `teamId` matches team targets and employees in the team. `sort`: `name`, `metric`, `startDate` (default, newest first), `endDate`, `progress`, `createdAt` |
| `GET /targets/:id` | The target plus `contributions` per employee (the employee, or each current team member) |
| `POST /targets` `{ name, description?, metric, assigneeType, employeeId?, teamId?, periodType, startDate, endDate, targetValue }` | `periodType` `month` / `quarter` must cover exactly one calendar month / quarter; `custom` up to 366 days. `targetValue`: an amount above 0 (2 decimals) for money metrics, a whole number 1–1,000,000 otherwise. Returns 201 with the detail |
| `PUT /targets/:id` `{ …same }` | |
| `POST /targets/delete` `{ ids }` | Soft delete; returns `{ deleted, skipped }` (skipped: not found or not allowed) |

Each target DTO: `id, name, description, metric, assigneeType, employee, team, periodType, startDate, endDate, targetValue, achieved, progressPct, elapsedPct, status, onTrack, createdBy, createdAt, updatedAt, canEdit, canDelete`. The **Targets Report** (`report=targets` in Reports) lists the same figures for targets overlapping the chosen dates, with a status filter.

## Notifications

The signed-in user's own in-app notifications (the bell). Every endpoint needs only a session and works on the caller's rows and nobody else's: another user's notification id gives 404. API tokens are refused (403). A notification is shown only while its category's module is enabled and the caller's role can view it (`leaves` → `leaves:view`, `attendance` → `attendance:view`, `expense` → `expenses:view`, `geofence` and `gps` → `dashboard:view`, `orders` → `orders:view`, `tasks` → `tasks:view`); hidden ones are not counted either. Notifications older than 90 days are removed. Nothing is sent by email or SMS.

| Endpoint | Rules |
|---|---|
| `GET /notifications?category&unread&before&limit` | Newest first. `limit` 1–50 (default 20); `unread=true` for unread only; `before` is the previous page's `nextCursor`. Returns `{ data, nextCursor, unread, categories }`: each item has `id, category, type, title, body, link` (an in-app path), `actor` (who caused it), `createdAt`, `readAt`; `unread` is `{ total, byCategory }`; `categories` are the ones the caller can receive. A malformed cursor gives 400 |
| `GET /notifications/unread-count` | `{ total, byCategory }` |
| `POST /notifications/:id/read` `{ read: boolean }` | Marks one read or unread; returns the new counts |
| `POST /notifications/read-all` `{ category? }` | Marks all (or one category's) unread notifications read; returns `{ updated, unread }` |
| `GET /notifications/preferences`, `PUT /notifications/preferences` `{ muted: [category] }` | Categories the user doesn't want new notifications for (each once). Muting stops delivery; existing notifications stay |

**Events** (written after the change is saved; a failure is logged and never fails the request; each event reaches a person once, keyed by `dedupeKey`; the person who acted is never notified):

| Category | `type` | Who |
|---|---|---|
| leaves | `leave.submitted`, `compoff.submitted` | The reporting manager if they can approve leaves (and the policy isn't admin-only), otherwise all-scope users with `leaves:approve` |
| | `leave.forwarded`, `compoff.forwarded` | Two-step policies, after the manager approves: all-scope users with `leaves:approve` |
| | `leave.approved/rejected`, `compoff.approved/rejected` | The employee and whoever submitted it for them |
| attendance | `regularisation.submitted` | The reporting manager if they have `attendance:approve`, otherwise all-scope approvers |
| | `regularisation.approved/rejected` | The employee and the submitter |
| expense | `expense.submitted`, `expense.forwarded` | The claim's named approver (`pendingWith`), otherwise all-scope users with `expenses:approve` |
| | `expense.approved/rejected/paid` | The employee |
| orders | `order.placed` | All-scope users with `orders:approve` and the reporting manager if they have it |
| | `order.approved/rejected/cancelled` | The employee (cancelled: only when someone else cancelled it) |
| tasks | `task.assigned` | The employee a task is assigned to (create, edit with a new assignee, reassign); not for team tasks |
| gps | `gps.gps_off`, `gps.location_permission`, `gps.precise_location_off` | All-scope users with `dashboard:view` and the reporting manager if they have it; once per employee, day and problem |
| geofence | `geofence.entered`, `geofence.exited` | As GPS. Computed from uploaded GPS samples against "In-Out Notification" geofences; the state before a batch comes from the last stored sample (outside if none). Samples uploaded out of order after later ones are not re-evaluated |

Recipients must also be active users of the company who can view the category's module and haven't muted it.

**Inferred:** the recipients above, the Orders and Tasks categories, the texts, retention, and polling every 30 s.

## Stage 6: integration endpoints (2026-12-08)

### Shared file storage: `/files`

Files are stored in the database (`StoredFile`); **no external storage provider is configured** and none is assumed. Nothing is ever served from a public URL.

| Method & path | Permission | Notes |
|---|---|---|
| `POST /files` `{purpose, name, dataUrl}` | `leave_attachment`: `leaves:create` · `product_image`: `orders:edit` · `task_photo`/`task_file`: `tasks:create` or `tasks:edit` | Returns a **draft** `{id, name, mime, size, url}` (201). Route body limit 3 MB. API keys can't upload |
| `GET /files/:id` (`?download=1` for attachment) | Signed in | Served only if the caller may see the record it belongs to (below); otherwise **404** (no existence leak) |

- **Validation:** the type comes from the file's bytes (PNG, JPEG, PDF signatures); the declared type and extension are ignored. Per purpose: `product_image` and `task_photo` PNG/JPEG; `leave_attachment` and `task_file` PNG/JPEG/PDF. Size: product image 1 MB, others 2 MB (database CHECK caps every file at 5 MB and `size = octet_length(bytes)`). Names are sanitised (path separators, quotes, control characters).
- **Drafts:** usable only by the uploader, attached when the record is saved (`setAttachedFiles` inside the record's transaction); someone else's draft, or a file already attached elsewhere, is refused with 400 "Upload the files again". Drafts older than 24 h are deleted; at most 20 waiting drafts per user (429).
- **Who may download:** leave → `leaves:view` and the employee in the caller's scope; product → `orders:view`; task → `tasks:view` and the task in the caller's task scope; draft → its uploader.
- **Headers:** `Content-Type` from the stored (sniffed) type, `X-Content-Type-Options: nosniff`, `Cache-Control: private, max-age=300`, a sandboxing CSP for images, `Content-Disposition` with an encoded file name.
- **Uses:** leave requests `attachmentIds` (≤ 3) → `attachments: StoredFileDTO[]`; products `imageFileId` (omit = keep, `null` = remove; the old file is deleted) → `imageUrl`; task image/file fields take arrays of file ids (≤ 3) on completion → `TaskDetailDTO.files[fieldId]`. Expense receipts keep their own table but share the same sniffing and decoding code.

### Tasks: client link

`POST/PUT /tasks` accept `clientId` (a client the caller can see; 400 otherwise). A blank address/location is filled from the client. `TaskDTO.client: {id, name} | null`; search and CSV include the client name. `GET /tasks/clients?search=` (`tasks:view`) lists up to 500 visible clients for the picker.

### Routes and PJP requests

| Method & path | Permission | Notes |
|---|---|---|
| `GET /routes?search&status=active\|inactive\|all&page&pageSize` | `tasks:view` | `RouteDTO` with ordered `stops` (deleted clients drop out) |
| `GET /routes/:id` | `tasks:view` | |
| `POST /routes`, `PUT /routes/:id` `{name, description?, active, clientIds[1..25]}` | `tasks:edit` | Names unique per company ignoring case (live routes); stops must be clients the caller can see, no repeats |
| `DELETE /routes/:id` | `tasks:edit` | Soft delete; 409 while a pending plan uses it |
| `GET /pjp-requests/options` | `tasks:view` | Active routes with stop counts |
| `GET /pjp-requests?search&teamId&status&page&pageSize` | `tasks:view` | Employees in scope; each row has `canDecide`, `canCancel` |
| `POST /pjp-requests` `{employeeId, fromDate, toDate, notes?, entries:[{date, routeId}]}` | `tasks:create` | ≤ 31 days, entries inside the range, one per day, active routes, not starting in the past; 409 if the employee already has a pending/approved plan overlapping it |
| `POST /pjp-requests/:id/decision` `{decision: approve\|reject, remarks?}` | `tasks:edit` | Not your own plan. Approval creates tasks (below) and returns `{pjp, tasksCreated}`; 409 if no longer pending |
| `POST /pjp-requests/:id/cancel` | `tasks:view` + submitter, the employee, or `tasks:edit` | Pending only |

**Inferred:** approval creates one task per route stop for each planned day from today on, from 09:00 in 30-minute slots in route order, `source: "pjp"`, linked to the client and the plan, with the client's address/location; the employee is notified (`task.assigned`).

### Attendance rules additions

`/settings/attendance/:teamId` gains `halfDayIfLateByMinutes` (1–600 or null) and `autoPunchOutAfterShiftMinutes` (0–720 or null). Muster cells gain `lateMinutes` (minutes after shift start + the shift's grace; null when on time or no shift).

- **Half day if late:** a worked day whose first punch-in is later than shift start + grace by more than the limit is `HD` (overrides, leave and holidays still win).
- **Automatic punch out after shift end:** the 15-minute job adds an `OUT` (source `auto`) at scheduled shift end + N minutes for a punch-in still open after that time; days without a shift, and punch-ins after that time, are left to the hours-based rule.

### Dashboard additions

| Method & path | Permission | Notes |
|---|---|---|
| `GET /dashboard/site-attendance?date&teamId&search` | `dashboard:view` | `{siteCount, sitesVisited, employeesSeen, rows[], truncated}`; clients in the caller's client scope with a location; employees in scope |
| `GET /dashboard/site-attendance.csv` | `dashboard:export` | Audited |
| `GET /dashboard/activity` | `dashboard:view` | Today's tasks (`{total, completed}`), orders and expense claims per employee; each module only if the caller can view it |

**Inferred (site attendance):** a GPS-on location sample or a punch location within the client's radius counts as presence; one row per employee and site (first/last seen, minutes between, samples); at most 100,000 samples per day.

### CSV imports: `/imports/:kind` (`employees`, `clients`, `products`)

| Method & path | Permission | Notes |
|---|---|---|
| `GET /imports/:kind/template` | `organization:create` / `clients:create` / `orders:edit` | Header plus a synthetic example row |
| `POST /imports/:kind` `{csv, dryRun=true}` | same | Route body limit 2 MB; text ≤ ~1 MB; ≤ 500 rows. Returns `ImportResultDTO {total, valid, created, errors[{row, column, message}], preview}` |

Headers are matched by name (any order, case-insensitive). Each row is mapped to the same input schema as the form and saved through the same service, so every form rule applies. **Nothing is saved unless every row is valid**; a row that fails at save time (e.g. a duplicate created meanwhile) is reported and the rest are kept. Duplicates within the file and against existing records are reported per row. Employees: team/designation by name, reporting manager by login email; **Inferred:** imported employees get no login. Clients: **Inferred:** visibility "everyone", template fields not imported. API keys can't import. Successful imports are audited (`import.<kind>`).

### Organization hierarchy: `GET /organization/hierarchy`

`organization:view`. `{nodes: OrgChartNode[]}`: active admin logins (`u:<userId>`, parent = "reports to") and active employees (`e:<employeeId>`, parent = reporting manager). A user with an employee record appears once, as the employee. Reporting cycles are cut so every node has a root.

### Announcements

| Method & path | Permission | Notes |
|---|---|---|
| `GET /settings/announcements` | `settings:view` | With `state` (`live`, `scheduled`, `ended`, `off`) and `dismissedCount` |
| `POST /settings/announcements`, `PUT /settings/announcements/:id` `{title, body, startsAt, endsAt?, active}` | `settings:edit` | `endsAt` after `startsAt` (also a DB CHECK); audited |
| `DELETE /settings/announcements/:id` | `settings:edit` | |
| `GET /announcements/live` | Signed in | Active, inside the window, not dismissed by the caller; newest first, at most 5 |
| `POST /announcements/:id/dismiss` | Signed in | "Don't show again" for the caller (204) |
