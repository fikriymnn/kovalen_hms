import { Navigate, Outlet, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from './auth/AuthProvider';
import { Spinner } from './components/ui';
import { PropertyLayout } from './layout/AppShell';
import { recall } from './lib/device';
import { AppearancePage } from './pages/AppearancePage';
import { ChangePasswordPage } from './pages/ChangePasswordPage';
import { LoginPage } from './pages/LoginPage';
import { RoomRackPage } from './pages/RoomRackPage';
import { RoomsPage } from './pages/RoomsPage';
import { SelectPropertyPage } from './pages/SelectPropertyPage';

function Loading() {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-screen items-center justify-center">
      <Spinner label={t('common.loading')} />
    </div>
  );
}

/** Halaman yang butuh login; user yang wajib ganti password diarahkan dulu ke sana. */
function RequireAuth({ children, allowPasswordChange = false }: { children: ReactNode; allowPasswordChange?: boolean }) {
  const { status, user } = useAuth();
  if (status === 'loading') return <Loading />;
  if (status === 'anonymous' || !user) return <Navigate to="/login" />;
  if (user.mustChangePassword && !allowPasswordChange) return <Navigate to="/ganti-password" />;
  return <>{children}</>;
}

function GuestOnly({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  if (status === 'loading') return <Loading />;
  if (status === 'authenticated') return <Navigate to="/" />;
  return <>{children}</>;
}

/** Satu hotel → langsung dibuka; hotel terakhir di perangkat ini juga langsung dibuka. */
function Home() {
  const { user } = useAuth();
  const properties = user?.properties ?? [];
  const last = recall('hms.lastProperty');
  const auto = properties.length === 1 ? properties[0] : properties.find((p) => p.code === last);
  if (auto && !sessionStorage.getItem('hms.chooseProperty')) return <Navigate to="/h/$code/rack" params={{ code: auto.code }} />;
  sessionStorage.removeItem('hms.chooseProperty');
  return <SelectPropertyPage />;
}

const rootRoute = createRootRoute({ component: () => <Outlet /> });

const loginRoute = createRoute({ getParentRoute: () => rootRoute, path: '/login', component: () => <GuestOnly><LoginPage /></GuestOnly> });
const changePasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/ganti-password',
  component: () => <RequireAuth allowPasswordChange><ChangePasswordPage /></RequireAuth>,
});
const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: () => <RequireAuth><Home /></RequireAuth> });
const propertyRoute = createRoute({ getParentRoute: () => rootRoute, path: '/h/$code', component: () => <RequireAuth><PropertyLayout /></RequireAuth> });
const propertyIndexRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/', component: () => <Navigate to="/h/$code/rack" params={(p) => ({ code: String(p.code) })} /> });
const rackRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/rack', component: RoomRackPage });
const roomsRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/rooms', component: RoomsPage });
const appearanceRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/appearance', component: AppearancePage });

const routeTree = rootRoute.addChildren([
  loginRoute,
  changePasswordRoute,
  homeRoute,
  propertyRoute.addChildren([propertyIndexRoute, rackRoute, roomsRoute, appearanceRoute]),
]);

export const router = createRouter({ routeTree, defaultPreload: 'intent' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
