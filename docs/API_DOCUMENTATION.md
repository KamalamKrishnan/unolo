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
