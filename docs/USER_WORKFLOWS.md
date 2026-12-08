# User Workflows

Actors: **Owner/Admin** (full access), **Manager admin** (role-limited, sees own reportees), **Field employee** (uses mobile app; in this project represented by seeded data and a small simulated-device API).

Steps marked (I) are interpreted — the reference UI was seen but the action was not executed.

## W1. Sign in and monitor the day
1. Open app → redirected to `/login?redirect=/`.
2. Enter email + password → Login → land on Dashboard Overview.
3. Read Real Time Status (punched in/out), Staffing Strength, Teamwise Attendance.
4. Filter Employees table by status, search by name.
5. Switch to **Live Location** → filter by battery/GPS → click an employee's **Timeline** → Timeline tab opens for that employee and today.
6. In Timeline, step dates with ‹ ›, Apply; read metrics and stop list; map shows route.

## W2. Onboard an employee
1. Organization → Employees → **+ Add** → `/organization/field_executive/create`.
2. Fill Basic Details (first/last name, phone with country code, email, reporting manager; optional internal ID). Validation: required fields, max lengths 45/45/60.
3. Next → Additional Details / Work Location / Leave & Holidays / Custom Fields (I).
4. Save → toast → returns to list; new row visible; count increments (I).
5. Edit: click row → same form pre-filled (I). Delete: select rows → Delete → confirm (I).

## W3. Manage org structure
- Teams → Add team (name) → appears in list; assign employees via employee form.
- Designation → Add.
- Roles → Add role with description and permissions (I).
- Admins → Add admin (name, email, role, reports-to, visibility) (I).

## W4. Attendance administration
1. Attendance → Shifts → Add Shift (name, start, end) (I); assign shift per weekday per employee.
2. Attendance Muster → choose date range → read per-day codes and totals → Legend.
3. Mass Action → select cells/rows → Mark Present/Absent/WO/PH → muster updates with "Admin Override" marker (I).
4. Regularisation Request → review → Approve/Reject (with reason) (I) → muster reflects approval.
5. Attendance Punches → audit raw punch events.
6. Download muster CSV.

## W5. Leave administration
1. Settings → Leaves & Holidays → Create Leave Type → define Leave Policy → Approval flow (I).
2. Holidays → create holidays → group into Holiday Plan → assign plan to employees.
3. Leaves → Leave Requests → approve/reject (I) → balance updates → notification created.
4. Leave Balance → Adjust leave balance (I) → transaction recorded → View transactions.

## W6. Tasks
1. Settings → Tasks → Create Task Template → add sections and fields (Text, Number, Date, Dropdown…) → Save.
2. Tasks → Tasks Management → New Task → choose template, employee, client, schedule (I).
3. Reschedule / Reassign / Delete selected tasks (I).
4. Tasks Overview shows completion analytics.

## W7. Clients & sites
1. Clients & Sites → Clients → Create Clients → drawer form (name, contact, address with map pin, category…) → Save (I).
2. Filter drawer → filter by fields → Apply; Save Filter (P2).
3. Sites → Add Site → page with map + details → SAVE (I).
4. Settings → Site Types → Add Site Type (3–50 chars).

## W8. Orders & expenses
1. Order → Products → Add product (SKU name, ID, price, tax, discount).
2. Orders list shows orders (from field), totals; filter.
3. Expenses → Expense Requests → approve/reject claim (I) → Overview KPIs change.
4. Settings → Expense → Create Category with limits; toggle status / advances.

## W8a. Targets
1. Targets → Targets → Create Target → name, metric (Order value / Orders placed / Collections / Tasks completed), target amount or count, assign to an employee or a team, period (a month, a quarter or custom dates) → Create (I).
2. Progress fills in automatically as orders, payments and tasks are recorded; the row shows Achieved, a progress bar with a time-elapsed marker, and the status (In progress with On track / Behind, Achieved, Missed, Upcoming) (I).
3. Click a target → detail drawer with contributions per team member → Edit; or row actions → Delete (I).
4. Targets → Overview → choose a month → counts, average progress, progress by metric, "Needs attention" and "Leading" lists; click a target to open it (I).
5. Reports → Targets Report → choose dates → file with each overlapping target, its goal, achievement to date and status (I).

## W9. Reports
1. Reports → Download Reports → click a card (e.g. Attendance Details) → choose date range, employees/teams → Download → CSV/XLSX file (I).
2. Schedule Reports → Add → report (or a custom report), filters, frequency and time, period covered, format → the schedule runs as you; Run Now or wait, then Run history → Download (I). No recipients: email delivery isn't configured, so files stay in the run history for 30 days.
3. Custom Reports → Add folder → Create Report → based on a report, choose and order columns, filters, default period, format → Create; later Download (choose the period), Move, Edit or Delete (I).

## W9a. Notifications
1. A Marketing Person applies for leave → their reporting manager's bell shows an unread count → open it → "Leave request from …" under Today → click → Leave Requests filtered to that employee; the notification is now read (I).
2. The manager approves → the employee's bell shows "Leave request approved" → Notifications page → Mark as read / Mark as unread; Mark all as read (per category or all) (I).
3. Bell → Edit Preferences → turn a category off → Save: no new notifications of that kind arrive; existing ones stay (I).
4. Also raised: comp off and regularisation requests and decisions, expense claims (submitted, forwarded by a manager, approved, rejected, paid), orders (placed, approved, rejected, cancelled by someone else), tasks assigned to an employee, GPS/location problems from the phone (once per employee, day and problem), and arrivals at / departures from "In-Out Notification" geofences (I).

## W10. Account & platform settings
1. Settings → Account → change timezone/currency → auto-save toast (I); upload logo; Change Password modal.
2. Settings → Modules → toggle a module → its sidebar item hides/shows.
3. Settings → API Access Tokens → Create New Key (name, module permissions) → token shown once → Revoke.
4. Header bell → notifications list → category filter → mark read.
5. Account button → drawer → Log out → back to login.

## W10a. Field and integration settings (built 2026-12-08)
1. Settings → Attendance → choose a team → turn on "Punch only inside a geofence" → Save. A punch from outside every restriction geofence is refused with a message; Copy Team Settings applies the same rules to other teams (I).
2. Settings → Attendance → Automatic punch out → 12 hours → Save. A punch-in left open for 12 hours gets a punch out marked "Auto punch-out" in Attendance → Punches (I).
3. Settings → Location Tracking → turn tracking off for a team → the field app stops sending samples (the server refuses them). Interval and minimum movement reach the app through its config (I).
4. Settings → Odometer → enable readings at punch in/out with a photo → the field app asks for them (I; the panel does not record readings).
5. Settings → Client Templates → New Template (fields, teams) → Clients → New Client → choose the template → fill its fields → Save; required fields are enforced. Templates → Mapping → New Mapping (from → to, field by field) → open a client → Convert template (I).
6. Settings → Communication Rules → Add Rule (when, send to, Email, teams). The page says whether email is configured; each message appears in the Delivery Log as "Logged (dev)" or "Not sent". SMS and WhatsApp are disabled (not configured) (I).
7. Settings → Compliance → set the bad-days limit → Dashboard → Compliance shows Bad Days and Flagged (I).
8. Settings → Integrations: connectors show "Not configured". Webhooks → Add Webhook (URL, events) → copy the secret (shown once) → Send test → Logs show the delivery, retries and HTTP status → Replay (I).
