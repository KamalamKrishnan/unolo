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
