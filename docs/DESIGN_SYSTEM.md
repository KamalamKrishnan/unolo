# Design System

Values measured from computed styles on the reference at 1440×900. Implementation lives in `frontend/tailwind.config.ts` + `frontend/src/styles/index.css`.

## Colour tokens
| Token | Value | Use |
|---|---|---|
| `canvas` | `#E8EAED` | App background behind cards |
| `surface` | `#FFFFFF` | Sidebar, header, cards, tables |
| `border` | `#DEE2E6` | Card borders (1px) |
| `border-subtle` | `#F3F4F6` | Dividers, row separators |
| `border-input` | `#D1D5DB` | Outlined pills/badges, inputs |
| `text` | `#212529` | Primary text |
| `text-table` | `#42444A` | Table header + cell text |
| `text-muted` | `#6B7280` | Secondary/helper text |
| `nav-idle` | `#4B5563` | Sidebar idle item |
| `tab-idle` | `#475569` | Sub-tab idle |
| `nav-active-bg` | `#E5E7EB` | Sidebar active item bg |
| `nav-active` | `#1976D2` | Sidebar active text/icon |
| `primary` | `#2563EB` | Primary buttons, active tab, links |
| `primary-hover` | `#1D4ED8` | |
| `success` | `#40A636` | Punched in, Present, gauge |
| `danger` | `#F54747` | Punched out, Absent, badges |
| `warning` | `#F59E0B` | Battery mid, pending |
| `violet` | `#7C3AED` on `#EDE9FE` | June (AI) button |
| `login-blue` | `#1A4BFF` | Login hero panel |
| `navy` | `#0F2147` | Account drawer header |
| `search-bg` | `#EDEDED` | Filled search inputs on dashboard cards |

Status chips (muster): P `#40A636` on `#E8F6E6`; A `#F54747` on `#FDECEC`; WO `#6B7280` on `#F3F4F6`; PH `#2563EB` on `#E8EEFD`; NR outline grey; CL `#374151` on `#E5E7EB`.

## Typography
Reference uses **SF UI Text** (proprietary Apple font) with fallback Helvetica/Arial, and **Inter** for tabs/header. We use **Inter** throughout (Google Fonts, OFL) with `-apple-system, "SF Pro Text"` first in the stack so Apple devices render close to the reference.

| Role | Size / line | Weight |
|---|---|---|
| Page/card title bar | 18 / 28 | 500 |
| Card title | 16 / 24 | 500 |
| Body | 14 / 20 | 400 |
| Nav item, tab | 14 / 20 | 400 (nav), 500 (tab) |
| Table header | 13.6 / — | 600 |
| Table cell | 12.8 / 18 | 500 |
| Button | 12–14 / 16–20 | 500 |
| KPI number | 24 | 500–600 |
| Helper / counter | 12 | 400 |

## Shape & spacing
- Radius: cards 6–8px (`rounded-lg`), buttons/inputs/nav items 8px, pills full.
- Shadows: none on cards (border only). Drawers/menus/modals: `0 10px 30px rgba(0,0,0,.15)`.
- Spacing base 4px. Card padding 8–16px; canvas gutter 8px between cards; page padding 8px.
- Sidebar width 224px (collapsed 64px). Header height 55px. Sub-tab bar 46px, tab padding 12×16.

## Components
- **Button primary:** h-36, px-16, `primary` bg, white text 12–14/500, radius 8, leading icon 16px.
- **Button outlined:** h-36, white bg, 1px `border-input`, text `text`.
- **Icon button:** 36×36 outlined square radius 8; round variant (filter) 32×32 with blue outline.
- **Select (pill):** h-36, rounded-full outline, chevron; used in dashboard cards ("All", "This Week").
- **Input:** h-38, 1px `border-input`, radius 6, leading icon, placeholder `#9CA3AF`; character counter below-left.
- **Search (filled):** `search-bg`, no border, radius 8, 40px left padding for icon.
- **Card:** white, 1px `border`, radius 6–8, header row (title + actions) with bottom divider.
- **Table:** header row 56px with `#F9FAFB` bg, cells 55–70px rows, checkbox col 48px, avatar 40px circle (initials, light-blue `#E0F2FE` bg, `#0EA5E9` text), left 3px status bar on employee rows, footer with rows-per-page + range + round prev/next.
- **Tabs:** icon + label, active blue + 2px underline.
- **Drawer:** right side, 400–560px, header with title + ×, footer actions.
- **Modal:** centred, 480px, radius 8, header (icon+title+×), body, footer right-aligned (outlined + primary).
- **Toast:** bottom-centre/top-right, success green / error red.
- **Skeleton:** `#E5E7EB` → `#F3F4F6` shimmer blocks.

## Icons
Outline icons, 1.5–2px stroke, 16–20px. Implemented with **lucide-react**.

## Motion
150ms colour/background transitions on hover; drawers slide 200ms; no decorative animation.

## Accessibility adjustments (Stage 3 QA)
An axe-core check runs in the E2E suite. Where a measured or chosen value failed WCAG AA text contrast (4.5:1), the following changes were made. Layout, sizes and the main colours are unchanged.

| Element | Reference / first choice | Implemented | Ratio |
|---|---|---|---|
| Active sidebar text on `#E5E7EB` | `#1976D2` (3.71:1) | **`#1565C0`**, approved by the owner (`VITE_BRAND_NAV_ACTIVE` to change) | 4.67:1, passes AA |
| Soft button / selected segment / active chip text on primary tint | `#2563EB` | `#1D4ED8` (`info-ink`) | 4.48 → 5.9 |
| Danger button fill behind white text | `#F54747` | `#DC2626` (`danger-strong`); `#F54747` kept for dots and status | 3.57 → 4.8 |
| Placeholder text | `#9CA3AF` | `#6B7280` (`ink-placeholder`) | 2.5 → 4.8 |
| Success text and count chips | `#40A636` | `#2F7D27` (`success-ink`); `#40A636` kept for dots and gauges | 3.12 → 5.0 |
| Avatar initials `#0EA5E9` on `#E0F2FE` | `#0EA5E9` | **Kept**: decorative (`aria-hidden`), always next to the visible name | 2.41 (exempt) |

Other rules:
- Every icon-only button has visually hidden text for its accessible name.
- Scrollable regions are focusable.
- Chart internals are hidden behind a labelled `role="img"` wrapper.
- Focus is always visible: a 2px primary outline on `:focus-visible`.

## Brand
The reference's logo, illustrations and product name are **not** used. This project uses an original wordmark and neutral illustrations.
