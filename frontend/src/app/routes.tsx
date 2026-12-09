import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, type RouteObject } from 'react-router-dom';
import { AppLayout } from '@/layouts/AppLayout';
import { ModuleLayout, SettingsLayout } from '@/layouts/ModuleLayout';
import { MODULE_NAV, SETTINGS_NAV } from '@/config/navigation';
import { NotConfiguredScreen, NotFoundPage, PlannedScreen, RequirePermission } from '@/pages/system/SystemPages';
import { CardSkeleton } from '@/components/ui';

import { RedirectIfAuthenticated, RequireAuth } from './RouteGuards';

const DesignSystemPage = lazy(() => import('@/pages/design-system/DesignSystemPage'));
const LoginPage = lazy(() => import('@/pages/auth/LoginPage'));
const ForgotPasswordPage = lazy(() => import('@/pages/auth/PasswordPages').then((m) => ({ default: m.ForgotPasswordPage })));
const ResetPasswordPage = lazy(() => import('@/pages/auth/PasswordPages').then((m) => ({ default: m.ResetPasswordPage })));

/**
 * Built screens register here by path. Anything in the navigation registry without an
 * entry renders <PlannedScreen>, so no nav item is ever a dead link.
 */
const EmployeesPage = lazy(() => import('@/pages/organization/EmployeesPage'));
const EmployeeFormPage = lazy(() => import('@/pages/organization/EmployeeFormPage'));
const AdminsPage = lazy(() => import('@/pages/organization/AdminsPage'));
const RolesPage = lazy(() => import('@/pages/organization/RolesPage'));
const DesignationsPage = lazy(() => import('@/pages/organization/SimpleListPages').then((m) => ({ default: m.DesignationsPage })));
const TeamsPage = lazy(() => import('@/pages/organization/SimpleListPages').then((m) => ({ default: m.TeamsPage })));
const HierarchyPage = lazy(() => import('@/pages/organization/HierarchyPage'));

const AccountSettingsPage = lazy(() => import('@/pages/settings/AccountModulesPages').then((m) => ({ default: m.AccountSettingsPage })));
const ModulesSettingsPage = lazy(() => import('@/pages/settings/AccountModulesPages').then((m) => ({ default: m.ModulesSettingsPage })));
const CustomFieldsSettingsPage = lazy(() => import('@/pages/settings/ListSettingsPages').then((m) => ({ default: m.CustomFieldsSettingsPage })));
const SiteTypesSettingsPage = lazy(() => import('@/pages/settings/ListSettingsPages').then((m) => ({ default: m.SiteTypesSettingsPage })));
const ExpenseSettingsPage = lazy(() => import('@/pages/settings/ListSettingsPages').then((m) => ({ default: m.ExpenseSettingsPage })));
const ApiTokensSettingsPage = lazy(() => import('@/pages/settings/ListSettingsPages').then((m) => ({ default: m.ApiTokensSettingsPage })));
const AnnouncementsSettingsPage = lazy(() => import('@/pages/settings/AnnouncementsSettingsPage').then((m) => ({ default: m.AnnouncementsSettingsPage })));
const SsoSettingsPage = lazy(() => import('@/pages/settings/SsoSettingsPage').then((m) => ({ default: m.SsoSettingsPage })));
const LeavesHolidaysSettingsPage = lazy(() => import('@/pages/settings/LeavesHolidaysPage'));
const TaskTemplatesSettingsPage = lazy(() => import('@/pages/settings/TaskTemplatesPages').then((m) => ({ default: m.TaskTemplatesSettingsPage })));
const TaskTemplateBuilderPage = lazy(() => import('@/pages/settings/TaskTemplatesPages').then((m) => ({ default: m.TaskTemplateBuilderPage })));
const AttendanceRulesSettingsPage = lazy(() => import('@/pages/settings/TeamSettingsPages').then((m) => ({ default: m.AttendanceRulesSettingsPage })));
const LocationTrackingSettingsPage = lazy(() => import('@/pages/settings/TeamSettingsPages').then((m) => ({ default: m.LocationTrackingSettingsPage })));
const OdometerSettingsPage = lazy(() => import('@/pages/settings/TeamSettingsPages').then((m) => ({ default: m.OdometerSettingsPage })));
const ComplianceSettingsPage = lazy(() => import('@/pages/settings/TeamSettingsPages').then((m) => ({ default: m.ComplianceSettingsPage })));
const ClientTemplatesSettingsPage = lazy(() => import('@/pages/settings/ClientTemplatesPage'));
const CommunicationRulesSettingsPage = lazy(() => import('@/pages/settings/CommunicationRulesPage'));
const IntegrationsSettingsPage = lazy(() => import('@/pages/settings/IntegrationsPage'));

const AttendanceOverviewPage = lazy(() => import('@/pages/attendance/OverviewPage'));
const ShiftsPage = lazy(() => import('@/pages/attendance/ShiftsPage'));
const MusterPage = lazy(() => import('@/pages/attendance/MusterPage'));
const RosterPage = lazy(() => import('@/pages/attendance/RosterPage'));
const RegularisationPage = lazy(() => import('@/pages/attendance/RegularisationPage'));
const PunchesPage = lazy(() => import('@/pages/attendance/PunchesPage'));
const LeaveOverviewPage = lazy(() => import('@/pages/leaves/OverviewPage'));
const LeaveRequestsPage = lazy(() => import('@/pages/leaves/RequestsPage'));
const LeaveBalancePage = lazy(() => import('@/pages/leaves/BalancePage'));
const CompOffPage = lazy(() => import('@/pages/leaves/CompOffPage'));
const DashboardOverviewPage = lazy(() => import('@/pages/dashboard/OverviewPage'));
const LiveLocationPage = lazy(() => import('@/pages/dashboard/LiveLocationPage'));
const TimelinePage = lazy(() => import('@/pages/dashboard/TimelinePage'));
const CardViewPage = lazy(() => import('@/pages/dashboard/CardViewPage'));
const CompliancePage = lazy(() => import('@/pages/dashboard/CompliancePage'));
const SiteAttendancePage = lazy(() => import('@/pages/dashboard/SiteAttendancePage'));
const TasksOverviewPage = lazy(() => import('@/pages/tasks/OverviewPage'));
const TasksManagementPage = lazy(() => import('@/pages/tasks/ManagementPage'));
const TasksRoutesPage = lazy(() => import('@/pages/tasks/RoutesPage'));
const PjpRequestsPage = lazy(() => import('@/pages/tasks/PjpRequestsPage'));
const ClientsPage = lazy(() => import('@/pages/clients/ClientsPage'));
const SitesPage = lazy(() => import('@/pages/clients/SitesPage'));
const GeofencesPage = lazy(() => import('@/pages/clients/GeofencesPage'));
const OrdersOverviewPage = lazy(() => import('@/pages/orders/OverviewPage'));
const OrdersPage = lazy(() => import('@/pages/orders/OrdersPage'));
const ProductsPage = lazy(() => import('@/pages/orders/ProductsPage'));
const ReceiptTemplatePage = lazy(() => import('@/pages/orders/ReceiptTemplatePage'));
const OrdersSettingsPage = lazy(() => import('@/pages/settings/OrdersSettingsPage'));
const ExpenseOverviewPage = lazy(() => import('@/pages/expenses/OverviewPage'));
const ExpenseRequestsPage = lazy(() => import('@/pages/expenses/RequestsPage'));
const DownloadReportsPage = lazy(() => import('@/pages/reports/DownloadReportsPage'));
const ScheduledReportsPage = lazy(() => import('@/pages/reports/ScheduledReportsPage'));
const CustomReportsPage = lazy(() => import('@/pages/reports/CustomReportsPage'));
const NotificationsPage = lazy(() => import('@/pages/notifications/NotificationsPage'));
const TargetsOverviewPage = lazy(() => import('@/pages/targets/OverviewPage'));
const TargetsPage = lazy(() => import('@/pages/targets/TargetsPage'));

const SCREENS: Record<string, () => ReactNode> = {
  '/': () => <DashboardOverviewPage />,
  '/dashboard/live-location': () => <LiveLocationPage />,
  '/dashboard/timeline': () => <TimelinePage />,
  '/dashboard/card-view': () => <CardViewPage />,
  '/dashboard/compliance': () => <CompliancePage />,
  '/dashboard/site-attendance': () => <SiteAttendancePage />,
  '/tasks': () => <TasksOverviewPage />,
  '/tasks/management': () => <TasksManagementPage />,
  '/tasks/routes': () => <TasksRoutesPage />,
  '/tasks/pjp-requests': () => <PjpRequestsPage />,
  '/clients-sites/clients': () => <ClientsPage />,
  '/clients-sites/sites': () => <SitesPage />,
  '/clients-sites/geofences': () => <GeofencesPage />,
  '/targets': () => <TargetsOverviewPage />,
  '/targets/list': () => <TargetsPage />,
  '/orders': () => <OrdersOverviewPage />,
  '/orders/list': () => <OrdersPage />,
  '/orders/products': () => <ProductsPage />,
  '/orders/receipt-template': () => <ReceiptTemplatePage />,
  '/settings/orders': () => <OrdersSettingsPage />,
  '/expenses': () => <ExpenseOverviewPage />,
  '/expenses/requests': () => <ExpenseRequestsPage />,
  '/reports': () => <DownloadReportsPage />,
  '/reports/scheduled': () => <ScheduledReportsPage />,
  '/reports/custom': () => <CustomReportsPage />,
  '/attendance': () => <AttendanceOverviewPage />,
  '/attendance/shifts': () => <ShiftsPage />,
  '/attendance/muster': () => <MusterPage />,
  '/attendance/rosters': () => <RosterPage />,
  '/attendance/regularisation': () => <RegularisationPage />,
  '/attendance/punches': () => <PunchesPage />,
  '/leaves': () => <LeaveOverviewPage />,
  '/leaves/requests': () => <LeaveRequestsPage />,
  '/leaves/balance': () => <LeaveBalancePage />,
  '/leaves/comp-off': () => <CompOffPage />,
  '/settings': () => <AccountSettingsPage />,
  '/settings/modules': () => <ModulesSettingsPage />,
  '/settings/custom-fields': () => <CustomFieldsSettingsPage />,
  '/settings/site-types': () => <SiteTypesSettingsPage />,
  '/settings/expense': () => <ExpenseSettingsPage />,
  '/settings/api-tokens': () => <ApiTokensSettingsPage />,
  '/settings/announcements': () => <AnnouncementsSettingsPage />,
  '/settings/sso': () => <SsoSettingsPage />,
  '/settings/leaves-holidays': () => <LeavesHolidaysSettingsPage />,
  '/settings/tasks': () => <TaskTemplatesSettingsPage />,
  '/settings/attendance': () => <AttendanceRulesSettingsPage />,
  '/settings/location-tracking': () => <LocationTrackingSettingsPage />,
  '/settings/odometer': () => <OdometerSettingsPage />,
  '/settings/compliance': () => <ComplianceSettingsPage />,
  '/settings/client-templates': () => <ClientTemplatesSettingsPage />,
  '/settings/communication-rules': () => <CommunicationRulesSettingsPage />,
  '/settings/integrations': () => <IntegrationsSettingsPage />,
  '/organization/employees': () => <EmployeesPage />,
  '/organization/admins': () => <AdminsPage />,
  '/organization/roles': () => <RolesPage />,
  '/organization/designations': () => <DesignationsPage />,
  '/organization/teams': () => <TeamsPage />,
  '/organization/hierarchy': () => <HierarchyPage />,
};

/** Full-page routes outside the module tab bar (create/edit pages), each with its own permission. */
const DETAIL_ROUTES: RouteObject[] = [
  { path: 'organization/employees/new', element: <RequirePermission permission="organization:create">{withSuspenseLazy(<EmployeeFormPage />)}</RequirePermission> },
  { path: 'organization/employees/:id', element: <RequirePermission permission="organization:view">{withSuspenseLazy(<EmployeeFormPage />)}</RequirePermission> },
];

const withSuspense = (node: ReactNode) => <Suspense fallback={<CardSkeleton height={320} />}>{node}</Suspense>;
function withSuspenseLazy(node: ReactNode) {
  return <Suspense fallback={<CardSkeleton height={320} className="m-2" />}>{node}</Suspense>;
}

/** Module routes are relative to "/" so the dashboard index tab ("/") nests cleanly. */
const toRel = (path: string) => (path === '/' ? '' : path.replace(/^\//, ''));

const moduleRoutes: RouteObject[] = MODULE_NAV.map((m) => ({
  element: <ModuleLayout module={m} />,
  children: m.tabs.map((t) => {
    const screen = SCREENS[t.path];
    const element = <RequirePermission permission={t.permission}>{screen ? withSuspense(screen()) : <PlannedScreen title={t.label} stage={t.plannedStage ?? m.plannedStage} />}</RequirePermission>;
    return t.path === '/' ? { index: true, element } : { path: toRel(t.path), element };
  }),
}));

const settingsRoutes: RouteObject = {
  path: 'settings',
  element: <SettingsLayout />,
  children: SETTINGS_NAV.map((s) => {
    const screen = SCREENS[s.path];
    const body = s.notConfigured ? (
      <NotConfiguredScreen title={s.label} integration={s.label} description={`No ${s.label} provider is connected to this workspace, so ${s.label} features are unavailable. Nothing is sent or charged.`} />
    ) : screen ? (
      withSuspense(screen())
    ) : (
      <PlannedScreen title={s.label} stage="Stage 5 (Settings)" />
    );
    const element = <RequirePermission permission={s.permission}>{body}</RequirePermission>;
    return s.path === '/settings' ? { index: true, element } : { path: s.path.replace('/settings/', ''), element };
  }).concat([
    { path: 'tasks/new', element: <RequirePermission permission="settings:edit">{withSuspense(<TaskTemplateBuilderPage />)}</RequirePermission> },
    { path: 'tasks/:id', element: <RequirePermission permission="settings:view">{withSuspense(<TaskTemplateBuilderPage />)}</RequirePermission> },
  ]),
};

const publicPage = (node: ReactNode) => (
  <RedirectIfAuthenticated>
    <Suspense fallback={null}>{node}</Suspense>
  </RedirectIfAuthenticated>
);

export const routes: RouteObject[] = [
  { path: '/login', element: publicPage(<LoginPage />) },
  { path: '/forgot-password', element: publicPage(<ForgotPasswordPage />) },
  // Reset links work whether or not someone is signed in on this browser.
  { path: '/reset-password', element: <Suspense fallback={null}><ResetPasswordPage /></Suspense> },
  {
    path: '/',
    element: (
      <RequireAuth>
        <AppLayout />
      </RequireAuth>
    ),
    children: [
      ...moduleRoutes,
      ...DETAIL_ROUTES,
      settingsRoutes,
      { path: 'notifications', element: withSuspense(<NotificationsPage />) },
      { path: 'design-system', element: withSuspense(<DesignSystemPage />) },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export const createRouter = () => createBrowserRouter(routes);
