# Page Inventory

Legend: **Verified** = captured with layout + controls. **Partial** = route captured, some content still loading or unexplored. **Unknown** = referenced but not opened.
Every page shares the global chrome (sidebar, header, sub-tab bar) described in REFERENCE_AUDIT §2, unless noted.

## 0. Public
| Route | Name | Status | Content |
|---|---|---|---|
| `/login?redirect=` | Login | Verified | 50/50 split. Left: blue `#1A4BFF` panel, logo, 3-slide carousel (product card illustration, heading "Meet real time tracking software", sub-copy, prev/next round buttons, dot pager). Right: "Login" h1, Email (mail icon, ph "Enter Username"), Password (lock icon, eye toggle, ph "Enter Password"), "Forgot Password?" link, full-width blue Login button, "Continue with Single Sign-On ↗", footer "© 2026 … All rights reserved." |
| `/forgot-password` | Forgot password | Unknown | Linked only. |

## 1. Dashboard (`/`, tabs)
| Route | Tab | Status | Content |
|---|---|---|---|
| `/` | Overview | Verified | Title bar "Realtime Dashboard" + primary "⤓ Attendance Status" (download). Row 1: **Real Time Status** card (Punched In / Punched Out counts with green/red dots, semicircle gauge, "N All Employees"); **Punched In (Inactive) Employees** (big number, info tooltip); **Staffing Strength** ("8 / 9"); **Teamwise Attendance** (list of teams, green/red counts). Row 2: **Employees (N)** table (status select "All", "Search Here"; cols Employee [avatar, name, (emp id), coloured left status bar], Attendance ["Punched In : Today at 8:53 AM", "Manual" chip], Last Location [address, "25 minutes ago"]); **Off Duty Employees (N)** (two selects, search; cols Employee, Team Name, Status e.g. "Weekly Off"). Row 3: **Expense Overview** ("This Month" select, empty "Nothing to show"); **Daily Average Working Hours** (line/bar chart by day of month, y 0–8); **Task Status Overview** (Not Yet Started, Delayed, In Progress, Completed, Total). |
| `/dashboard/live_location` | Live Location | Verified | Header "Employees (N)" + segmented counters [N All Employees (blue) · N Punched In (green) · N Punched Out (red)]. Toolbar: clear ×, "Search Employee…", Battery select, GPS select, Show Clients checkbox, Show Sites checkbox, filter round button. Left list (≈390px) of employee cards: avatar, name, (id), phone, battery % icon (colour by level), GPS pin; tinted status row "Punched IN : Today at 8:53 AM" + blue "Timeline ↗" button; address row. Right: map with name-labelled markers (green in / red out). |
| `/dashboard/timeline` | Timeline | Verified | Toolbar: "× Hide Details", employee select (avatar), date with ‹ › and calendar, Apply, visit navigator ‹ All Visits › + "Play", filter, "⚙ Show / Hide". Left panel: 6 metric tiles (Attendance Status, Attendance Hours, Time Tracked, GPS Distance, Odometer Reading, Activities); Location Setting / App Setup chips; device Manufacturer/Model; vertical timeline of events (Punch In, Travel N KM, Halt N, with time, duration, battery %, address, photo accordion "Photo (Odometer) (1)", "User Punched In · Manual"). Right: map with numbered stop markers and route polyline. |
| `/dashboard/card_view` | Card View | Verified | Same data as Live Location rendered as card grid with activity percentage badges (Tasks / Orders / Forms). |
| `/dashboard/compliance_status` | Compliance Status | Verified | KPI cards "No of People having bad app settings yesterday", "…bad location settings yesterday" with Notify All / View Names. Table "Compliance Status": Employee, App Version, App Setting, Location Setting; status chips Good / Bad / No Data; "Evidence"; per-day columns (Dec 01, Dec 02); row "Notify". |
| `/dashboard/site_attendance_beta` | Site Attendance | Partial | Download CSV, Site / Site Pool selector, List View / Map View toggle. |

## 2. Attendance (`/attendance`, tabs)
| Route | Tab | Status | Content |
|---|---|---|---|
| `/attendance` | Overview | Verified | Title "Overview" + filter. Cards: Real time Status (N) chart; Off Duty Employees (N) table with select + search; Attendance Overview (status select "Present", period "This Week", % toggle) chart; Average Working Hours (period) chart; further rows below fold incl. table (Employee, Punched In, Punched Out, Location, Status). |
| `/attendance/shifts` | Shifts | Verified | "Shifts" + "Add Shift"; shift legend chip "default 09:00 AM - 06:00 PM"; weekly grid table: Employee × Monday…Sunday with shift name or "Weekly Off"; pagination. |
| `/attendance/statusV2` | Attendance Muster | Verified | Title + Download + filter. Toolbar: Mass Action toggle, Search, date range, column settings, Legend, refresh. Table: Employee Name (sticky), one column per date (status chips P / A / WO / PH / NR / CL with colour), summary cols Present, Absent, Weekly Off, Public Holidays, On Leave, Total. Legend side panel (Present P green, Absent A red, Weekly Off WO grey, Public Holiday PH blue, No record NR, Compensatory Leave CL, Pending Request (yellow corner), Approved Request (green corner), Admin Override (blue corner)). Mass action: Mark Present / Absent / WO / PH, Select / Deselect All. |
| `/attendance/rosters` | Roster | Verified | "Rosters" + "Add Roster"; grid Employee × dates with "Weekly Off" entries; pagination with first/last. |
| `/attendance/override` | Regularisation Request | Verified | "Regularisation Request (N)" table: Employee Name, Date, Session, From, To, Team, Reason, Reject Reason, Submission Date, Pending With, Status. |
| `/attendance/record` | Attendance Punches | Verified | "Attendance Punches (N)": Employee Name, Event Type, Punch Type, Address, Attendance Site Name, Event Occurred At, Date, Photo. |

## 3. Leaves (`/leaves`, tabs)
| Route | Tab | Status | Content |
|---|---|---|---|
| `/leaves/overview` | Overview | Verified | "Approved Leaves by Type" (month picker) chart; "Approved Leaves" (year picker) chart. |
| `/leaves/leave-requests` | Leaves Requests | Verified | "Leave Requests (N)": Employee Name, Team Name, Duration, Session, Leave Type, Remarks, Reason, Attachment, Submission Date, Pending With. |
| `/leaves/leave-balance` | Leave Balance | Verified | Upload / Download / "Adjust leave balance"; table: Employees, Designation, Leave Policy, Leave Type, Granted, Carried Forward, Entitlement, Expired, Consumed, Manage Leaves, Balance, Transactions (View). |
| `/leaves/comp_off-request` | Comp Off Credit Request | Verified | Employees, Team Name, Working days, Remarks, Reason, Duration, Pending With, Leave Policy, Status, Action. |

## 4. Organization (`/organization`, tabs)
| Route | Tab | Status | Content |
|---|---|---|---|
| `/organization/field_executive` | Employees | Verified | "Employees (N)", search "Search Here..", icon buttons Upload / Download / Filter / Refresh, "+ Add". Table cols: ☐, Employee (avatar initials, name, email), User ID, Employee ID, Phone Number (with country code), Joining Date (DD-MM-YYYY), Reporting Manager, Team, Designation, Leave Policy, Leave Policy Status, Holiday Plan. Bulk: Revoke Access, Delete, Reset Device(s), Resend Invite(s). Filter drawer: Employee, Employee ID, Team, Reporting Manager… multi-selects. |
| `/organization/field_executive/create` | New employee | Verified | Full page. Header ← "New employee" / "Add a new member to the roster". Left card: avatar placeholder, "New employee · Fill in the details · ● Active", section nav (Basic Details, Additional Details, Work Location, Leave & Holidays, Custom Fields), Active toggle. Right "Basic Details": Profile picture Upload (JPEG/PNG), First name* (0/45), Last name* (0/45), Phone* (country code +91 + number), Email address* (0/60), Reporting manager* (select), Internal Employee ID (0/45), User ID (auto-generated). Footer: Cancel · Previous · Next · Save. Other sections Unknown in detail. |
| `/organization/access-control` | Admins | Verified | "Admins (N)", Org Hierarchy / List toggle, Filter, Upload, Download, Add. Cols: Admin Name, Admin ID, Role, Designation, Employee Visibility, Admin Visibility, Reports To, Direct Reportees, Total Reportees, Action. |
| `/organization/roles` | Roles | Verified | "Roles (N)" + Add: Role Name, Description, Action. |
| `/organization/designation` | Designation | Verified | Add; Categories, Action. |
| `/organization/teams` | Teams | Verified | "Total Teams (N)", Team List / Team Hierarchy toggle, Add; Team Name, Action. |

## 5. Tasks (`/tasks`, tabs) — header adds "Chats"
| Route | Tab | Status | Content |
|---|---|---|---|
| `/tasks/overview` | Overview | Partial | KPI strip (gauge + 4 stats); Tasks Overview bar chart (period); Top Performing Employees list (search, period, metric select); Task Distribution pie; two mini stat cards; Task Summary table (Choose Custom Task, search, date range, Employee/Team toggle, Choose Task Status) cols Employee, Task Completed, Avg tasks / Day, Average Duration, Total Duration, Total Photos/Forms. |
| `/tasks/tasks-management` | Tasks Management | Verified | Banner "Try BEAT Plan" (closable). Actions Reschedule / Reassign / Delete (bulk), "Sample Task" (task-type select), "New Task". Wide table: Custom Task Type, Start/End Time, Completion Status, Scheduled Start/End, Employee Name, Assignee Type, Team Name, Assignment Source, Created By, Start Delayed Time, Task Duration, Address, Internal Task ID, Created At, Last Modified, + dynamic template field columns; "View Photo". |
| `/tasks/routes` | Routes | Verified | "Routes (N)": Route Name, Category, Action. |
| `/tasks/pjp-requests` | PJP Requests | Verified | "PJP Requests (N)": Employee Name, Journey Date, Date of submission, Approved/Rejected, Status, Action. |

## 6. Targets (`/targets`)
| Route | Tab | Status | Content |
|---|---|---|---|
| `/targets` | Overview / Targets | Partial | Two tabs + "+ Create Target". Empty in this tenant. |

## 7. Order (`/order`, tabs)
| Route | Tab | Status | Content |
|---|---|---|---|
| `/order` | Overview | Partial | Charts with filters; search; product search. |
| `/order/orders` | Orders | Verified | "Orders (N)", Total Quantity, Total Value (₹); SKU Details, Filter. Cols: Date, Order Invoice Number, Employee Name, Client Name, Team Name, Number of SKUs, Quantity, Total Order Amount (₹), Collection Amount (₹), Order Status. |
| `/order/products` | Products | Verified | "Products (N)", Add, Filter. Cols: SKU Name, SKU Images, SKU ID, SKU Description, Category, List Price, Tax Applicable, Tax %, Discount Applicable, Max Discount Rate %. |
| `/order/receipt_template` | Receipt Template | Verified | Editable receipt preview (RECEIPT TITLE, company, Client Information, Payments Made, Terms And Conditions), SAVE, RESET TO DEFAULT. |

## 8. Expenses (`/expense`, tabs)
| Route | Tab | Status | Content |
|---|---|---|---|
| `/expense` | Expense Overview | Verified | Title + filter. 4 KPI cards (Total Pending Expenses, Approved Expenses, Overdue Pending Requests, Overdue Approved Requests) each "count(₹amount)" + % delta + "Yesterday" pill. Expenses Overview chart (metric select, period), Pie Chart (metric, period), Top Expenses by Teams list (search, period). Empty: "Nothing To Show". |
| `/expense/expense_request_v1` | Expense Requests | Verified | Download Csv. Cols: Expense Date, Employee Name, Designation, Description, Category, Distance Travelled, Claimed Amount, Last Approved Amount, Comment, Team, Pending With. |

## 9. Clients & Sites (`/clients_sites`, tabs)
| Route | Tab | Status | Content |
|---|---|---|---|
| `/clients_sites/clients` | Clients | Verified | Filter drawer (Saved Filters; per-field filters), List / Map, Convert, "Create Clients". Cols: Name, Visible to, Client ID, Contact Name, Contact Number, Address, Category, Description, Email, City, Pincode, Associated Beats, Created By, Created Date, Last Modified Date, Last Modified By, Otp Verified, Action. Bulk: Delete, Move to site. |
| (drawer) | New Client | Verified | Template select; Basic Information: Profile Picture (5MB JPEG/PNG), Name*, Client ID (optional), Visibility (Everyone); Section 1: Contact* (Contact Name, Code India +91, Contact Number), Address (map picker "Click to select location", Search Google, Latitude, Longitude, Address Line 1/2, City, District, State, Country, Pin Code, Radius (meters), "Employee can override the address"), Category, Description, Email, City, Pincode. Cancel / Save. |
| `/clients_sites/sites` | Sites | Verified | Search, List / Map, Add Site. Cols: Site, Site ID, Site Type, Address, Email, Description, Contact Person, Contact Number, Latitude, Longitude. Bulk: Delete, Convert to Geofence. |
| `/clients_sites/sites/site_polygon/create` | Add Site | Partial | Full page: City Details, Address, phone code, map; BACK / SAVE. |
| `/clients_sites/geofences` | Geofences | Verified | List / Map, Create Geofence, purpose filter chips (All, In-Out Notification, Work Restriction, Territory). Cols: Geofence, Address, Purpose, Tiers, Location Type, Latitude, Longitude, Radius, Actions. Bulk: Delete, Convert to Site. |

## 10. Reports (`/reports`, tabs)
| Route | Tab | Status | Content |
|---|---|---|---|
| `/reports` | Download Reports | Verified | Grouped card grid. **Attendance:** Summary, Attendance Details, VASA. **Location & Travel:** Location Details, Timeline Details, Geofence In/Out Report. **Productivity:** Tasks/Photos/Forms, Photos Archive. **Sales:** Order Reports, Sales Report, Targets Report. (More groups below fold – Unknown.) Each card: icon, title, description. |
| `/reports/schedule` | Schedule Reports | Verified | "Scheduled Reports" list (Report Name), ADD. |
| `/reports/custom_reports` | Custom Reports | Verified | Folder sidebar (Add, Reorder, Rename, Move, Delete, Hide list) + table: Name, Download, Modules, Description, Last Modified, Schedule by you, Actions (Edit/Delete); Create Report. |

## 11. Settings (`/settings/*`, own sidebar)
Settings nav: Account, Attendance, Leaves & Holidays, Location Tracking, Odometer, Expense, Client Templates, Orders, Site Types, Tasks, Communication Rules, Custom Fields, SMS, AI Connectors, API Access Tokens, Compliance, Integrations, Modules.

| Route | Page | Status | Content |
|---|---|---|---|
| `/settings` | Account | Verified | Timezone select, Currency select, Display User Data Timezone select, Update company logo (dashed upload tile, ≤500×500, ≤250kb, PNG/JPG), Change Password button. |
| `/settings/attendance` | Attendance | Partial | Team selector, radios, many selects (explicit login, manual auto sign-out after, forbid punch-out before shift end, authentication…), Save, Copy Team Settings, Add Rule. |
| `/settings/leaves-and-holidays` | Leaves & Holidays | Verified | Tabs Leaves / Holidays. Leaves: stepper 1 Leave Type · 2 Leave Policy · 3 Approval; leave type list (name, category, created date; edit/delete) + table Leave Type, Leave Category, Created At, Action; Create New → modal "Create Leave Type" (name, Add Description, category Regular…, Cancel/Submit). Holidays: stepper 1 Holiday · 2 Holiday Plan; Create New. |
| `/settings/location-tracking` | Location Tracking | Partial | Team selector, update frequency (min/sec), toggles; Copy Team Settings. |
| `/settings/odo` | Odometer | Partial | Team selector + selects; Copy Team Settings. |
| `/settings/expenses/expense` | Expense | Verified | Tabs Expense / Additional Settings. "Categories & Limits", Create Category. Cols: Category, Created On, Modified On, Enable For Advances (toggle), Status (toggle), Action. |
| `/settings/client-templates` (+`/mapping`) | Client Templates | Verified | Tabs Templates / Mapping. Templates: Template Name, Visible To Teams, Description, Created By, Created Date, Last Modified By, Last Modified Date, Actions. Mapping: Source Template, Target Template, …. |
| `/settings/orders` | Orders | Partial | Team selector + selects; message balance. |
| `/settings/sites` | Site Types | Verified | Add Site Type modal (name 3–50 chars, counter, Save). Cols: Site Name, Action. |
| `/settings/tasks` | Tasks | Verified | Banner "Try BEAT Plan", search, Create Task Template. Cols: Name, Status, Team Visibility, Created on, Created By, Last Modified By, Action. |
| `/settings/tasks?id=` | Edit Custom Task (form builder) | Verified | Task name, Settings, Save; field palette (Text, Number, Date, Contact, Time, Address, Forms, Order, Dropdown, Checkbox, Image, File, Client, Secondary Client, Site, Location); sections ("Section 1", Add Section); each field: name*, required checkbox; dropdown options (Add option, Upload Options). |
| `/settings/communicationRules` | Communication Rules | Verified | "Action Communication Rules", Add New Rule modal (Who to Send to*, When to Send*, How To Send*, Team*). Cols: Who to Send To ?, Contact, When to Send ?, How to Send?, Team, Action. |
| `/settings/custom-fields` | Custom Fields | Verified | Add modal "Add Custom Field (Employees)": Field Name*, Active, Required, Select Type (Text …). Cols: Sequence, Field Name, Input Type, Input Value, Active, Required, Action. |
| `/settings/sms` | SMS | Partial | Message balance + usage. |
| `/settings/ai-connectors` | AI Connectors | Partial | Toggle + MCP connection list. |
| `/settings/apiKey` | API Access Tokens | Verified | Create New Key. Cols: Key Name, Permissions ("8 modules"), Access Token, Created On, Last Used, Actions (Revoke). |
| `/settings/compliance` | Compliance | Partial | "bad settings limit" number input. |
| `/settings/integrations` | Integrations | Verified | Tabs Integrations (cards with Connect / View Details / Re-connect), Webhooks (form, SUBMIT), Integration Logs (Search Identifier, Event ID, Integration Name, Occurred At, Entity Name, Status, Retry Count, Event Replayed, Error Message, Replay Event). |
| `/settings/modules` | Modules | Verified | Table Module, Description, Action (toggle). |

## 12. Other
| Route | Page | Status | Content |
|---|---|---|---|
| `/june` | June (AI assistant) | Verified (UI) | Greeting "Good afternoon, {Company}", conversation sidebar (New, Delete conversation), suggestion cards (Today's attendance, Who's missing, Who's on leave, Build a report, Colour-code a report, Copy a spreadsheet), textarea "How can I help you today?", file upload, voice input, Send. |
| Support | Button | Unknown | Opens third-party help widget. |
