# Reference Audit

**Reference:** https://panel.unolo.com/ (field-force management panel)
**Audit date:** 2026-12-02
**Method:** Scripted Chromium (Playwright) using a session from a manual login by the account owner. Read-only: pages were loaded by URL, sub-tabs were clicked, and creation dialogs were opened and closed with Escape. **No Save, Submit, Delete, Notify or Approve action was triggered.**
**Viewports captured:** 1440×900 (primary), 820×1180 (tablet), 390×844 (mobile).

> Privacy: the audited account is a live production tenant containing real employee names, phone numbers and GPS positions. None of that data is reproduced in this repository. Screenshots are kept outside the repo. All seed data in this project is fictional.

## 1. Summary of findings

| Area | Finding |
|---|---|
| Product type | B2B SaaS admin panel for managing a mobile field workforce: attendance, live GPS, tasks/visits, orders, expenses, leaves, clients/sites, reports. Employees use a separate mobile app (out of scope; its effects appear as data in the panel). |
| Auth | Email + password login at `/login?redirect=…`, "Forgot Password?" (`/forgot-password`), "Continue with Single Sign-On". Unauthenticated access to any route redirects to login. |
| Reference stack (observed, not copied) | Next.js app (`/_next/static`), Material UI components (MUI DataGrid, Drawer, Popover), Tailwind utility colours, REST API at `apikiara.*/api/v1/*`, a GraphQL endpoint, Firebase/Firestore realtime listeners (live location), Google Maps, Sentry, GA, Userpilot, Freshworks chat widget. |
| Layout | Fixed white left sidebar (224px) + top header (≈55px) + horizontal module sub-tab bar (≈46px) + grey canvas (`#E8EAED`) with white bordered cards. |
| Modules (sidebar) | Dashboard, Attendance, Organization, Tasks, Targets, Order, Expenses, Clients & Sites, Reports · June (AI assistant), Support, Settings. A **Leaves** module exists at `/leaves/*` and appears in the sidebar for some entitlement states. |
| Entitlement-driven nav | On one load the sidebar rendered a different item set (Leaves, Sites shown; Order, Expenses, Clients & Sites hidden). Nav items are driven by `/admin/entitlements` + `/preferences/modules`. We reproduce this via a **Modules** setting that toggles nav items. |
| Realtime | Dashboard live data (punch status, last location, battery, GPS) refreshes via Firestore listeners. We will use polling (React Query `refetchInterval`) — documented deviation. |
| Maps | Google Maps on Live Location, Timeline, Site Attendance, Clients/Sites/Geofences map views. We will use Leaflet + OpenStreetMap tiles (no API key required) — documented deviation. |
| AI assistant "June" | Chat UI at `/june` backed by a separate service (`june.*`). Requires an LLM. **Not reproduced functionally in phase 1**; see FEATURE_MATRIX. |

## 2. Global chrome

### 2.1 Sidebar
- Top: company logo + truncated company name (uppercase, ellipsis) + collapse toggle icon (panel icon).
- Primary group: Dashboard `/`, Attendance `/attendance`, Organization `/organization/field_executive`, Tasks `/tasks/overview`, Targets `/targets`, Order `/order`, Expenses `/expense`, Clients & Sites `/clients_sites/clients`, Reports `/reports`. (Leaves `/leaves/overview` conditional.)
- Divider, then secondary group: June `/june`, Support (button – opens help/chat widget), Settings `/settings`.
- Item: 36px tall, 8px padding, 8px radius, 14px text, 20px outline icon, idle text `#4B5563`; active bg `#E5E7EB`, active text/icon `#1976D2`.
- **Settings mode:** on `/settings/*` the sidebar is replaced by a Settings nav with a "← Settings" back header and 19 items (see PAGE_INVENTORY §11).
- Mobile (<md): sidebar becomes an overlay drawer with × close; header shows icon-only buttons.

### 2.2 Header (white, bottom border)
- Left: plan badge ("Standard", outlined pill, 8px radius).
- Right: "June" button (violet tint `#EDE9FE` / `#7C3AED`), [Tasks module only: "Chats" button], notifications bell with red count badge, account button (user icon + admin email, outlined, blue text).
- **Notifications popover:** title "Notifications", "Edit Preferences" link, category chips: Leaves, Attendance, Expense, Geofence, GPS; empty state "No data".
- **Account drawer (right, ~400px):** dark navy top section (avatar initials circle, company name, email) with two buttons Settings | Log out; then sections: SUBSCRIPTION (plan pill, Billing link), NEED HELP? (Talk with us, Write to us, Feedback), RESOURCES (FAQ, Documentation, Videos), "Show me how" guided tours (Add an employee, Add an admin, Create a client, Create a task), NEWS ROOM (What's New), MOBILE (store link).

### 2.3 Module sub-tab bar
Horizontal tabs below the header, each with a 16px icon + label (14px/500, Inter). Active: blue `#2563EB` text + 2px bottom border; idle `#475569`. Every module except June/Settings uses it. Tab clicks change the route.

### 2.4 Global modal on load
"Leave Policy Expiring Soon" announcement dialog (warning icon, bullet copy, "Don't show this reminder again for this cycle" checkbox, Remind me later / View Expiring Policy). Represents a generic **system announcement** pattern.

## 3. Interaction patterns observed
- **Tables:** MUI DataGrid style — checkbox column, avatar+name+subtext first column, sortable headers, column menu ("Open menu for…"), resizable columns, column-visibility (sliders icon), "Rows per page" select (10/20/…), "1–16 of 16" range, prev/next circle buttons. Row selection reveals bulk actions (e.g. Revoke Access, Delete, Reset Device(s), Resend Invite(s); Delete / Move to site; Mark Present/Absent/WO/PH).
- **Toolbar buttons:** icon-only square outlined buttons (upload, download, filter, refresh) + primary "+ Add" button.
- **Filter drawer:** right-side drawer with "Close filters", "Saved Filters", per-column multi-select sections, Clear / Apply, "Save Filter".
- **Create flows:** either a full page (New employee: left section nav + right form + sticky footer Cancel/Previous/Next/Save; New site) or a right drawer (New Client) or a centred modal (Add Site Type, Add Custom Field, Add Rule, Create Leave Type).
- **Validation:** character counters ("0/45", "0 / 50"), helper text ("This must be between 3 and 50 characters"), required asterisks.
- **Date controls:** month picker (`MMMM YYYY`), year picker, date range input ("01-12-2026 to 02-12-2026") with calendar icon, prev/next day arrows (Timeline).
- **Empty states:** "Nothing To Show", "Nothing to show.", "No data", "(0)" counts in titles.
- **Loading states:** grey skeleton blocks shaped like the final cards/charts/table rows.
- **List/Map toggles** on Clients, Sites, Geofences, Site Attendance.

## 4. Unverified / inaccessible
- Billing page, SSO flow, Forgot-password flow beyond the link, "Talk with us"/Freshworks widget, mobile app.
- Behaviour after Save/Submit/Delete on any form (not exercised by design). Outcomes are inferred as standard CRUD and marked "interpreted" in FEATURE_MATRIX.
- Detail pages that require clicking a specific record (employee detail, client detail, task detail, order detail) were not opened. Their structure is **unknown** and will be designed minimally and flagged.
- Settings → Additional Settings (Expenses) rendered blank during capture.
- Contents of most dropdown option lists (only those visible in captured text are documented).
- Live Location / Timeline realtime update cadence.
