/**
 * Navigation registry: sidebar items, module sub-tabs, settings menu and their permissions.
 * Routes are generated from this file (see app/routes.tsx), so a nav item can never point
 * to a missing route, and permission checks live in one place.
 */
import {
  BarChart3,
  Bell,
  Building2,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  ChartColumn,
  ClipboardCheck,
  ClipboardList,
  Clock,
  CreditCard,
  FileBarChart,
  FileCheck2,
  FileClock,
  FileText,
  Fingerprint,
  FolderOpen,
  Gauge,
  Info,
  KeyRound,
  LayoutDashboard,
  LayoutList,
  LifeBuoy,
  ListChecks,
  ListPlus,
  MapPin,
  MapPinned,
  Megaphone,
  MessageSquare,
  Network,
  Package,
  PencilLine,
  Plug,
  Receipt,
  Route,
  Settings,
  Shapes,
  ShieldCheck,
  ShoppingCart,
  Store,
  Target,
  Truck,
  UserCheck,
  UserCog,
  UserRound,
  UsersRound,
  Wallet,
  Waypoints,
  type LucideIcon,
} from 'lucide-react';
import type { ModuleKey, Permission } from '@fieldops/shared';

export interface TabDef {
  label: string;
  path: string;
  icon: LucideIcon;
  permission: Permission;
  /** Match the path exactly (index tabs). */
  end?: boolean;
  /** Overrides the module's plannedStage when this tab depends on another module. */
  plannedStage?: string;
}

export interface ModuleDef {
  key: ModuleKey;
  label: string;
  icon: LucideIcon;
  /** Additional URL prefixes that should mark this module active. */
  matchPrefixes: string[];
  tabs: TabDef[];
  /** Roadmap stage in which this module's screens are built (shown on placeholders). */
  plannedStage: string;
}

export const MODULE_NAV: ModuleDef[] = [
  {
    key: 'dashboard',
    label: 'Dashboard',
    icon: LayoutDashboard,
    matchPrefixes: ['/dashboard'],
    plannedStage: 'Stage 5 (Dashboard)',
    tabs: [
      { label: 'Overview', path: '/', icon: BarChart3, permission: 'dashboard:view', end: true },
      { label: 'Live Location', path: '/dashboard/live-location', icon: MapPin, permission: 'dashboard:view' },
      { label: 'Timeline', path: '/dashboard/timeline', icon: MapPinned, permission: 'dashboard:view' },
      { label: 'Card View', path: '/dashboard/card-view', icon: LayoutList, permission: 'dashboard:view' },
      { label: 'Compliance Status', path: '/dashboard/compliance', icon: Info, permission: 'dashboard:view' },
      { label: 'Site Attendance', path: '/dashboard/site-attendance', icon: MapPin, permission: 'dashboard:view' },
    ],
  },
  {
    key: 'attendance',
    label: 'Attendance',
    icon: UserCheck,
    matchPrefixes: ['/attendance'],
    plannedStage: 'Stage 5 (Attendance)',
    tabs: [
      { label: 'Overview', path: '/attendance', icon: BarChart3, permission: 'attendance:view', end: true },
      { label: 'Shifts', path: '/attendance/shifts', icon: Clock, permission: 'attendance:view' },
      { label: 'Attendance Muster', path: '/attendance/muster', icon: PencilLine, permission: 'attendance:view' },
      { label: 'Roster', path: '/attendance/rosters', icon: CalendarRange, permission: 'attendance:view' },
      { label: 'Regularisation Request', path: '/attendance/regularisation', icon: Fingerprint, permission: 'attendance:view' },
      { label: 'Attendance Punches', path: '/attendance/punches', icon: ClipboardList, permission: 'attendance:view' },
    ],
  },
  {
    key: 'leaves',
    label: 'Leaves',
    icon: CalendarDays,
    matchPrefixes: ['/leaves'],
    plannedStage: 'Stage 5 (Leaves)',
    tabs: [
      { label: 'Overview', path: '/leaves', icon: BarChart3, permission: 'leaves:view', end: true },
      { label: 'Leave Requests', path: '/leaves/requests', icon: FileClock, permission: 'leaves:view' },
      { label: 'Leave Balance', path: '/leaves/balance', icon: CalendarClock, permission: 'leaves:view' },
      { label: 'Comp Off Credit Request', path: '/leaves/comp-off', icon: CalendarCheck, permission: 'leaves:view' },
    ],
  },
  {
    key: 'organization',
    label: 'Organization',
    icon: Building2,
    matchPrefixes: ['/organization'],
    plannedStage: 'Stage 5 (Organization)',
    tabs: [
      { label: 'Employees', path: '/organization/employees', icon: UsersRound, permission: 'organization:view' },
      { label: 'Admins', path: '/organization/admins', icon: ShieldCheck, permission: 'organization:view' },
      { label: 'Roles', path: '/organization/roles', icon: UserCog, permission: 'organization:view' },
      { label: 'Designation', path: '/organization/designations', icon: Building2, permission: 'organization:view' },
      { label: 'Teams', path: '/organization/teams', icon: Waypoints, permission: 'organization:view' },
      { label: 'Hierarchy', path: '/organization/hierarchy', icon: Network, permission: 'organization:view' },
    ],
  },
  {
    key: 'tasks',
    label: 'Tasks',
    icon: ListChecks,
    matchPrefixes: ['/tasks'],
    plannedStage: 'Stage 5 (Tasks)',
    tabs: [
      { label: 'Overview', path: '/tasks', icon: BarChart3, permission: 'tasks:view', end: true },
      { label: 'Tasks Management', path: '/tasks/management', icon: ClipboardCheck, permission: 'tasks:view' },
      { label: 'Routes', path: '/tasks/routes', icon: Route, permission: 'tasks:view' },
      { label: 'PJP Requests', path: '/tasks/pjp-requests', icon: Clock, permission: 'tasks:view' },
    ],
  },
  {
    key: 'targets',
    label: 'Targets',
    icon: Target,
    matchPrefixes: ['/targets'],
    plannedStage: 'Stage 5 (Targets)',
    tabs: [
      { label: 'Overview', path: '/targets', icon: BarChart3, permission: 'targets:view', end: true },
      { label: 'Targets', path: '/targets/list', icon: Target, permission: 'targets:view' },
    ],
  },
  {
    key: 'orders',
    label: 'Order',
    icon: ShoppingCart,
    matchPrefixes: ['/orders'],
    plannedStage: 'Stage 5 (Orders)',
    tabs: [
      { label: 'Overview', path: '/orders', icon: BarChart3, permission: 'orders:view', end: true },
      { label: 'Orders', path: '/orders/list', icon: Receipt, permission: 'orders:view' },
      { label: 'Products', path: '/orders/products', icon: Package, permission: 'orders:view' },
      { label: 'Receipt Template', path: '/orders/receipt-template', icon: FileText, permission: 'orders:edit' },
    ],
  },
  {
    key: 'expenses',
    label: 'Expenses',
    icon: Receipt,
    matchPrefixes: ['/expenses'],
    plannedStage: 'Stage 5 (Expenses)',
    tabs: [
      { label: 'Expense Overview', path: '/expenses', icon: FileText, permission: 'expenses:view', end: true },
      { label: 'Expense Requests', path: '/expenses/requests', icon: Receipt, permission: 'expenses:view' },
    ],
  },
  {
    key: 'clients',
    label: 'Clients & Sites',
    icon: Store,
    matchPrefixes: ['/clients-sites'],
    plannedStage: 'Stage 5 (Clients & Sites)',
    tabs: [
      { label: 'Clients', path: '/clients-sites/clients', icon: UsersRound, permission: 'clients:view' },
      { label: 'Sites', path: '/clients-sites/sites', icon: Building2, permission: 'clients:view' },
      { label: 'Geofences', path: '/clients-sites/geofences', icon: MapPinned, permission: 'clients:view' },
    ],
  },
  {
    key: 'reports',
    label: 'Reports',
    icon: ChartColumn,
    matchPrefixes: ['/reports'],
    plannedStage: 'Stage 5 (Reports)',
    tabs: [
      { label: 'Download Reports', path: '/reports', icon: FileBarChart, permission: 'reports:view', end: true },
      { label: 'Schedule Reports', path: '/reports/scheduled', icon: CalendarClock, permission: 'reports:view' },
      { label: 'Custom Reports', path: '/reports/custom', icon: FolderOpen, permission: 'reports:view' },
    ],
  },
];

export interface SettingsItem {
  label: string;
  path: string;
  icon: LucideIcon;
  permission: Permission;
  /** Integration that is intentionally not configured in this release. */
  notConfigured?: boolean;
}

export const SETTINGS_NAV: SettingsItem[] = [
  { label: 'Account', path: '/settings', icon: UserRound, permission: 'settings:view' },
  { label: 'Attendance', path: '/settings/attendance', icon: CalendarDays, permission: 'settings:view' },
  { label: 'Leaves & Holidays', path: '/settings/leaves-holidays', icon: CalendarCheck, permission: 'settings:view' },
  { label: 'Location Tracking', path: '/settings/location-tracking', icon: MapPin, permission: 'settings:view' },
  { label: 'Odometer', path: '/settings/odometer', icon: Gauge, permission: 'settings:view' },
  { label: 'Expense', path: '/settings/expense', icon: Wallet, permission: 'settings:view' },
  { label: 'Client Templates', path: '/settings/client-templates', icon: FileText, permission: 'settings:view' },
  { label: 'Orders', path: '/settings/orders', icon: Truck, permission: 'settings:view' },
  { label: 'Site Types', path: '/settings/site-types', icon: Shapes, permission: 'settings:view' },
  { label: 'Tasks', path: '/settings/tasks', icon: FileCheck2, permission: 'settings:view' },
  { label: 'Communication Rules', path: '/settings/communication-rules', icon: Bell, permission: 'settings:view' },
  { label: 'Announcements', path: '/settings/announcements', icon: Megaphone, permission: 'settings:view' },
  { label: 'Custom Fields', path: '/settings/custom-fields', icon: ListPlus, permission: 'settings:view' },
  { label: 'SMS', path: '/settings/sms', icon: MessageSquare, permission: 'settings:view', notConfigured: true },
  { label: 'API Access Tokens', path: '/settings/api-tokens', icon: KeyRound, permission: 'settings:view' },
  { label: 'Single Sign-On', path: '/settings/sso', icon: ShieldCheck, permission: 'settings:view' },
  { label: 'Compliance', path: '/settings/compliance', icon: CreditCard, permission: 'settings:view' },
  { label: 'Integrations', path: '/settings/integrations', icon: Plug, permission: 'settings:view' },
  { label: 'Modules', path: '/settings/modules', icon: BarChart3, permission: 'settings:edit' },
];

/** Secondary sidebar group. `assistant` slot is reserved for a future AI assistant entry. */
export const SECONDARY_NAV = {
  support: { label: 'Support', icon: LifeBuoy },
  settings: { label: 'Settings', icon: Settings, path: '/settings', permission: 'settings:view' as Permission },
};

export function moduleForPath(pathname: string): ModuleDef | undefined {
  return MODULE_NAV.find(
    (m) => m.tabs.some((t) => (t.end ? pathname === t.path : pathname === t.path || pathname.startsWith(t.path + '/'))) || m.matchPrefixes.some((p) => pathname.startsWith(p)),
  );
}
