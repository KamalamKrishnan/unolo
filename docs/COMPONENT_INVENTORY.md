# Component Inventory

Every reusable UI piece, where it lives and when to use it. Modules must compose these and never re-implement them. A live example of each is at `/design-system` (shown in the sidebar in dev builds).

Import UI primitives from `@/components/ui`, charts from `@/components/charts`, maps from `@/components/map`.

## Layout & navigation
| Component | File | Use for | Notes |
|---|---|---|---|
| `AppLayout` | `layouts/AppLayout.tsx` | Root shell for all signed-in pages | Fixed 224px sidebar ≥768px (collapsible to 64px, persisted in localStorage); overlay drawer <768px; skip-link; `<main id="main">` scroll container |
| `Sidebar` | `layouts/Sidebar.tsx` | Primary navigation | Generated from `config/navigation.ts`; filtered by permissions + enabled modules; switches to the Settings menu under `/settings/*`; tooltips when collapsed |
| `Header` | `layouts/Header.tsx` | Top bar | Plan badge, notifications popover (category chips, empty state), account drawer (role, data scope, Settings / Log out, Billing & Support "Not configured") |
| `ModuleLayout` | `layouts/ModuleLayout.tsx` | Any module with sub-tabs | Renders permitted tabs as `RouteTabs` + canvas with 8px gutter |
| `SettingsLayout` | `layouts/ModuleLayout.tsx` | `/settings/*` pages | Canvas without tab bar |
| `RouteTabs` | `ui/Tabs.tsx` | Module sub-navigation (changes URL) | Icon + label, blue underline on active |
| `Tabs` | `ui/Tabs.tsx` | In-page tab state (no URL change) | ARIA tablist, ←/→/Home/End keys |
| `SegmentedControl` | `ui/Tabs.tsx` | List/Map toggles, status counters ("10 All Employees") | Radio semantics; optional count chip |
| `PageHeader` | `ui/PageHeader.tsx` | Title row of every page | Variants `card` (white title bar), `plain`, `bar` (full-width with back arrow); `count`, `subtitle`, `breadcrumbs`, `actions` |
| `Breadcrumbs` | `ui/PageHeader.tsx` | Nested pages (template editor, detail pages) | `aria-current` on last crumb |
| `Pagination` | `ui/Pagination.tsx` | Under any list | "Rows per page", "1–16 of 16", round ‹ › buttons |

## Actions
| Component | Use for | Notes |
|---|---|---|
| `Button` | All text buttons | `primary` / `outline` / `soft` / `ghost` / `danger` / `link`; sizes `sm` 32px, `md` 36px (default), `lg` 40px; `loading` disables and shows spinner; `leftIcon` / `rightIcon` |
| `ButtonLink` | Navigation that looks like a button | Renders `<a>`; never nest `<Button>` inside `<Link>` |
| `IconButton` | Toolbar icon actions (upload, download, filter, refresh, row menu) | `label` is required (accessible name + tooltip); `outline` / `ghost` / `round`; `active`; `badge` count |
| `DropdownMenu` | Row action menus, overflow menus | Items, labels, separators, `danger`, `disabled`; keyboard navigable; repositions instead of clipping |

## Form controls
All controls share `Field` (label, required `*`, hint, error with `role="alert"`, character counter) and `controlClass` (38px, 6px radius, blue focus ring), so they line up in any grid.

| Component | Use for | Notes |
|---|---|---|
| `TextField` | Single-line input | `leftIcon`, `rightSlot`, `maxLength` + `showCount` → "0/45" |
| `PasswordField` | Passwords | Show/hide toggle with `aria-pressed` |
| `TextareaField` | Multi-line text | Counter support |
| `Select` | Single choice | Radix; `field` (forms) or `pill` (card filters like "This Week"); portal + collision handling |
| `MultiSelect` | Multiple choice (filters, team visibility) | Popover checkbox list, search when >6 options, select/clear all |
| `Checkbox` | Boolean, row selection | Native input, `indeterminate` supported |
| `Switch` | On/off settings (Active, module toggles) | `role="switch"` |
| `RadioGroup` | Small exclusive choices | `fieldset` + `legend` |
| `DatePicker` | Single date (DD-MM-YYYY) | `stepper` adds ‹ › day buttons (Timeline); `minDate` / `maxDate` |
| `DateRangePicker` | Date ranges ("01-12-2026 to 02-12-2026") | Draft + Apply/Cancel, optional presets |
| `SearchInput` | List and card search | `outline` (toolbars) or `filled` (inside cards); debounced; Esc clears |

## Data display
| Component | Use for | Notes |
|---|---|---|
| `DataTable` | Every tabular list | TanStack Table. Client or server pagination/sorting, row selection with bulk-action bar, column visibility, row click, sticky header, horizontal scroll inside the card, skeleton / empty / error states. `caption` required |
| `Card`, `CardHeader`, `CardBody` | Every content block | White, 1px `#DEE2E6`, 8px radius, no shadow. `CardHeader` has optional ⓘ tooltip and actions |
| `StatCard` | KPI tiles (Expense Overview) | Value, % delta with up/down arrow (colour flips for cost metrics), "Yesterday" footnote pill |
| `DotStat` | Coloured-dot counts (Real Time Status) | |
| `Badge` | Statuses | `success` / `danger` / `warning` / `info` / `neutral` / `violet`; `soft` or `outline`; optional dot. Always has text |
| `Tag` | Small grey labels ("Manual") | |
| `Avatar` | People and companies | Initials on light blue, or image |
| `PersonCell` | First column of people tables | Avatar + name + subtitle + optional left status bar |

## Overlays
| Component | Use for | Notes |
|---|---|---|
| `Modal` | Create/edit forms, details | Sizes 400/480/640/800px; height capped to the viewport with scrolling body; `dismissible={false}` while saving |
| `ConfirmDialog` | Every destructive or irreversible action | Async `onConfirm`: spinner while pending, closes on success, shows error inline on failure |
| `Drawer` | Side panels (create client, account) | Right/left, configurable width, full-width on phones; optional custom header |
| `FilterDrawer` | Filtering lists | Declarative fields (`multi`, `text`, `dateRange`); edits a draft until Apply; `activeFilterCount()` for button badges |
| `Popover` | Notification list, column picker, custom pickers | Collision-aware, scrolls when taller than available space |
| `Tooltip` | Explaining icon-only or disabled controls | Requires `TooltipProvider` (in `app/Providers.tsx`) |

## Feedback
| Component | Use for | Notes |
|---|---|---|
| `ToastProvider` / `useToast()` | Result of every mutation | `success` / `error` / `info`; top-right; `aria-live`; errors stay 7s |
| `Spinner` | Inline loading | |
| `Skeleton`, `SkeletonText`, `CardSkeleton` | Loading placeholders shaped like the final content | Shimmer |
| `EmptyState` | No data ("Nothing to show") | Title, description, optional action |
| `ErrorState` | Failed loads | Retry button |
| `NotConfiguredState` | Integrations deliberately off (SSO, SMS, Chats, Billing, Support) | Says plainly that the feature is unavailable; never fakes success |

## Charts — `components/charts`
| Component | Use for |
|---|---|
| `LineChart` | Trends over time (Daily Average Working Hours) |
| `BarChart` | Comparisons per period/category; `stacked` option |
| `DonutChart` | Part-to-whole with ≤6 slices |
| `GaugeChart` | In/out share with centred total (Real Time Status) |

Categorical palette `CHART_COLORS` (validated for colour-blind separation and contrast); `STATUS_COLORS` reserved for state. Every chart takes a required `ariaLabel`, shows a hover tooltip, and renders `EmptyState` when there is no data.

## Map — `components/map`
| Export | Use for | Notes |
|---|---|---|
| `MapView` | All maps | Provider-agnostic props: `markers` (labelled dots or numbered pins, tones, popups), `polylines` (routes / location history), `circles` (geofences), `selectedId`, `onMarkerClick`, `onMapClick` (location picker), auto fit-to-data. Lazy-loaded |
| `LeafletMapView` | OpenStreetMap implementation | Chosen in `config/maps.ts`; a Google provider can be registered there without touching pages |

## Access control
| Export | File | Use for |
|---|---|---|
| Permission model | `packages/shared/src/permissions.ts` | `ModuleKey` × `Action` keys, built-in roles (Admin, Marketing Person), default grants, data scope (`all` / `own`). Shared with the backend |
| `usePermissions()` | `hooks/usePermission.tsx` | `can('orders:create')`, `canAny`, `canAll`, `isModuleEnabled`, `scope` |
| `<Can permission>` | `hooks/usePermission.tsx` | Hide an action the user may not perform |
| `RequirePermission` | `pages/system/SystemPages.tsx` | Route guard (applied automatically from the nav registry) |

## Configuration
| File | Controls |
|---|---|
| `config/brand.ts` | Product name, short mark, logo URL, brand colours (written to CSS variables at boot; Tailwind reads the variables). Overridable with `VITE_BRAND_*` env vars |
| `config/navigation.ts` | Sidebar modules, sub-tabs, settings menu, icons, required permissions, roadmap stage |
| `config/maps.ts` | Map provider, tile URL, attribution, default centre |
| `tailwind.config.ts` | Design tokens (colours, type sizes, sidebar/header dimensions, shadows) |

## System pages
`PlannedScreen` (audited screen not built yet, states its stage), `NotConfiguredScreen`, `ForbiddenPage` (403), `NotFoundPage` (404).
