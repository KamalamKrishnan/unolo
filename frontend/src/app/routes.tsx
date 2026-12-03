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
const SCREENS: Record<string, () => ReactNode> = {};

const withSuspense = (node: ReactNode) => <Suspense fallback={<CardSkeleton height={320} />}>{node}</Suspense>;

/** Module routes are relative to "/" so the dashboard index tab ("/") nests cleanly. */
const toRel = (path: string) => (path === '/' ? '' : path.replace(/^\//, ''));

const moduleRoutes: RouteObject[] = MODULE_NAV.map((m) => ({
  element: <ModuleLayout module={m} />,
  children: m.tabs.map((t) => {
    const screen = SCREENS[t.path];
    const element = <RequirePermission permission={t.permission}>{screen ? withSuspense(screen()) : <PlannedScreen title={t.label} stage={m.plannedStage} />}</RequirePermission>;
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
  }),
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
      settingsRoutes,
      { path: 'design-system', element: withSuspense(<DesignSystemPage />) },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export const createRouter = () => createBrowserRouter(routes);
