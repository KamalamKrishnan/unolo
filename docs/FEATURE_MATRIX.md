# Feature Matrix

**Source:** V = verified UI on reference · I = interpreted behaviour (UI seen, outcome not exercised) · U = unknown.
**Plan:** P1 = first build, P2 = second pass, X = out of scope / deferred (reason given).
**Status** is updated in `IMPLEMENTATION_PROGRESS.md`.

| # | Module | Feature | Source | Plan | Notes |
|---|---|---|---|---|---|
| 1 | Auth | Email/password login, redirect param | V | P1 | JWT in httpOnly cookie |
| 2 | Auth | Logout (account drawer) | V | P1 | |
| 3 | Auth | Forgot password | I | P2 | Token email → dev log transport |
| 4 | Auth | SSO | U | X | Needs an IdP; button shown disabled with tooltip |
| 5 | Auth | Change password (Settings → Account) | V | P1 | |
| 6 | Shell | Sidebar, collapse, mobile drawer, active state | V | P1 | Collapse persisted in localStorage |
| 7 | Shell | Module-driven nav (Settings → Modules) | V | P1 | |
| 8 | Shell | Notifications popover + categories + count | V | P1 | Generated from leave/expense/regularisation events |
| 9 | Shell | Account drawer (settings, logout, help links) | V | P1 | External help links point to project docs |
| 10 | Shell | System announcement modal w/ "don't show again" | V | P2 | |
| 11 | Dashboard | Realtime status, gauge, inactive, staffing, teamwise | V | P1 | Computed from attendance + location pings |
| 12 | Dashboard | Employees table + Off-duty table (filter, search) | V | P1 | |
| 13 | Dashboard | Expense overview, daily avg hours chart, task status | V | P1 | |
| 14 | Dashboard | Attendance Status download | I | P1 | CSV export |
| 15 | Dashboard | Live Location list + map + filters | V | P1 | Leaflet/OSM instead of Google Maps; polling 30s |
| 16 | Dashboard | Timeline (metrics, events, route map, date nav) | V | P1 | From seeded location pings/events |
| 17 | Dashboard | Timeline "Play" route animation | V | P2 | |
| 18 | Dashboard | Card View | V | P1 | |
| 19 | Dashboard | Compliance Status (+ Notify) | V/I | P2 | Notify creates a notification record |
| 20 | Dashboard | Site Attendance list/map + CSV | V | P2 | |
| 21 | Attendance | Overview charts | V | P1 | |
| 22 | Attendance | Shifts CRUD + weekly assignment grid | V/I | P1 | |
| 23 | Attendance | Attendance Muster grid, legend, date range, download | V | P1 | |
| 24 | Attendance | Muster mass action (Mark P/A/WO/PH) | I | P1 | Admin override flag |
| 25 | Attendance | Roster grid + Add Roster | V/I | P2 | |
| 26 | Attendance | Regularisation requests (approve/reject) | V/I | P1 | |
| 27 | Attendance | Attendance punches log | V | P1 | |
| 28 | Leaves | Overview charts | V | P1 | |
| 29 | Leaves | Leave requests (approve/reject) | V/I | P1 | |
| 30 | Leaves | Leave balance (+ adjust, transactions) | V/I | P1 | Upload = CSV import P2 |
| 31 | Leaves | Comp-off credit requests | V/I | P2 | |
| 32 | Org | Employees list, search, sort, filter drawer, pagination | V | P1 | |
| 33 | Org | New/Edit employee multi-section page | V/I | P1 | Sections beyond Basic designed minimally (U) |
| 34 | Org | Employee bulk: delete, revoke access, reset device, resend invite | V/I | P1 | Revoke/reset/resend update flags + toast |
| 35 | Org | Employees CSV download / upload | V/I | P1 / P2 | |
| 36 | Org | Admins list + add/edit + hierarchy view | V/I | P1 / P2 | Hierarchy view P2 |
| 37 | Org | Roles CRUD (with permission matrix) | V/I | P1 | Permissions drive RBAC |
| 38 | Org | Designations CRUD | V | P1 | |
| 39 | Org | Teams CRUD + hierarchy | V | P1 / P2 | |
| 40 | Tasks | Overview analytics | V | P1 | |
| 41 | Tasks | Tasks management table, new task, reschedule, reassign, delete | V/I | P1 | |
| 42 | Tasks | Routes, PJP requests | V | P2 | |
| 43 | Tasks | Chats | U | X | Requires mobile app counterpart |
| 44 | Settings | Task template form builder | V | P1 | Field types listed in PAGE_INVENTORY |
| 45 | Targets | Create/list targets + overview | V/I | P2 | Empty in reference; minimal interpretation |
| 46 | Order | Products CRUD | V | P1 | Built 2026-12-05: the reference columns, search, filter drawer (category, tax, discount), sort, add/edit drawer, delete (soft), CSV. SKU IDs unique per company ignoring case. Not built: SKU images (need file storage) and the upload button (CSV import, deferred in every module) |
| 47 | Order | Orders list, totals, filter | V | P1 | Built 2026-12-05: the reference columns, search, date range, Orders / SKU Details toggle, filter drawer (status, team, employee), sort, Total Quantity / Total Value, CSV for both views. No panel order creation (the reference has none): orders come from the field-app API, the development simulator and the seed. **Inferred** (reference tenant had no orders): statuses Pending → Approved / Rejected, Cancelled, with approve/reject/cancel in an order drawer; the SKU Details columns; the order drawer and printable receipt; payments (collections) as records with amount and date |
| 48 | Order | Overview charts | V | P2 | Built 2026-12-05: the four KPI cards with change against yesterday, Orders Overview line, Order Stats by team and by status, Top Performing Products by value with search, Orders Summary grouped by product with date range and CSV. **Inferred:** the KPI definitions, metric options (Order Quantity, Order Value) and periods (This Week, This Month); the summary groups by product only (the only grouping seen) |
| 49 | Order | Receipt template edit/reset | V | P2 | Built 2026-12-05: in-place editing of title, company name, address and terms on the reference layout, Save, Reset to default; the logo comes from Settings → Account |
| 50 | Expense | Overview KPIs + charts | V | P1 | Built 2026-12-07: the four reference KPI cards (Total Pending Expenses, Approved Expenses, Overdue Pending Requests, Overdue Approved Requests) as "count (₹amount)" with change against yesterday and a "Yesterday" chip; Expenses Overview line (metric, period); Pie Chart by category (metric, period); Top Expenses by Teams with search and period. **Inferred** (reference tenant had no claims): Pending = not yet decided (claimed amount); Approved = approved and not yet paid (approved amount); overdue = pending or unpaid longer than the Additional Settings thresholds; "yesterday" is a snapshot at the end of yesterday, rebuilt from claim timestamps; metrics Claimed Amount / Approved Amount / Number of Requests; periods This Week / This Month; charts group by expense date; a rise is shown red (these are costs) |
| 51 | Expense | Expense requests list, approve/reject, CSV | V/I | P1 | Built 2026-12-07: the reference columns (Expense Date, Employee Name, Designation, Description, Category, Distance Travelled, Claimed Amount, Last Approved Amount, Comment, Team, Pending With) plus Status; search, date range, filter drawer (status, category, team, employee), sort, pagination, column toggle, Total Claimed / Total Approved, Download CSV. Claim drawer with receipts (images inline, PDFs in a new tab) and history; Approve (full or partial), Reject, Mark as Paid. No panel claim creation (as in the reference): claims come from the field-app API, the development simulator and the seed. **Inferred:** statuses Pending → Approved → Paid, Rejected, Withdrawn (by the employee); two-step approval (the reporting manager first when they can approve expenses, then an admin; an all-scope approver's decision is final); a partial approval needs a comment and later approvers can't exceed the previous approval; "Last Approved Amount" = the latest approver's amount; "Pending With" = the manager's name or "Admin"; "Awaiting My Approval" toggle; payment recorded with date and optional reference (no money is moved) |
| 52 | Clients | Clients list, filter drawer, saved filters, create/edit drawer, delete | V | P1 | Built 2026-12-05 (list, sort, search, filter drawer, create/edit drawer with map pin, visibility, delete, CSV). Saved filters P2; fixed fields until Client Templates (row 64) |
| 53 | Clients | Map view | V | P2 | Built 2026-12-05 (list beside map, up to 2000 pins, radius on selection) |
| 54 | Clients | Move to site / convert | I | P2 | Built 2026-12-05: "Move to site" (interpreted: client becomes a site and leaves Clients). The reference "Convert" button (client template mapping) waits for row 64 |
| 55 | Sites | Sites list/map, add/edit, delete | V | P1 | Built 2026-12-05. Deviation: add/edit in a drawer (reference: full page); circle radius only, no polygon drawing |
| 56 | Geofences | List/map, create, purpose filter, delete, convert | V | P2 | Built 2026-12-05 (convert both ways). Purposes are labels: alerts and restrictions need Notifications/attendance rules. Reference "Tiers" and "Location Type" columns not built (meaning unknown; circles only) |
| 57 | Reports | Download report catalogue → generate CSV/XLSX for date range | V/I | P1 | Each report card → parameter modal → file |
| 58 | Reports | Scheduled reports CRUD | V/I | P2 | Scheduler runs in backend (node-cron) |
| 59 | Reports | Custom reports + folders | V | P2 | |
| 60 | Settings | Account (timezone, currency, display tz, logo, password) | V | P1 | |
| 61 | Settings | Attendance / Location / Odo / Orders team-level settings | V/I | P2 | Orders built 2026-12-05 (a table per team, not JSON): Collection Module, Discount Allowed and "Do not allow order outside task" are enforced by the order API; Copy Team Settings. OTP and Custom recipients are shown disabled: they need SMS and customer email. Attendance, Location and Odometer still to come |
| 62 | Settings | Leaves & Holidays: leave types, policies, approval, holidays, holiday plans | V/I | P1 | |
| 63 | Settings | Expense categories & limits | V | P1 | Built 2026-12-03, extended 2026-12-07: per-claim and monthly limits, receipt required, Status and Enable For Advances toggles, now enforced by the claim API (monthly limit checked under a per-employee lock); a category used by claims can't be deleted (turn it off instead). **Inferred:** an optional rate per km (claim amount = distance × rate, which fills "Distance Travelled"); the Additional Settings tab (blank in the reference): route to the reporting manager first, pending and approved overdue thresholds, how far back a claim may be dated. Advances themselves are not built |
| 64 | Settings | Client templates + mapping | V | P2 | |
| 65 | Settings | Site types CRUD | V | P1 | |
| 66 | Settings | Communication rules CRUD | V | P2 | Delivery is logged, not sent |
| 67 | Settings | Custom fields (employees) CRUD | V | P1 | |
| 68 | Settings | SMS usage | V | X | No SMS provider; page shows zero usage |
| 69 | Settings | AI connectors | V | X | Depends on June |
| 70 | Settings | API access tokens create/revoke | V | P1 | Hashed tokens, shown once |
| 71 | Settings | Compliance threshold | V | P2 | |
| 72 | Settings | Integrations / Webhooks / Logs | V | P2 | Webhooks: real outbound POST on events |
| 73 | Settings | Modules enable/disable | V | P1 | |
| 74 | June | AI assistant chat | V | X (P3 optional) | Needs an LLM provider + key; can be added with Claude API later |
| 75 | Support | Help widget | U | X | Third-party |
| 76 | Billing | Subscription/billing | U | X | Not visible |
