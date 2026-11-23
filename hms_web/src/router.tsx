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
import { AvailabilityPage } from './pages/reservations/AvailabilityPage';
import { RatePlansPage } from './pages/reservations/RatePlansPage';
import { ReservationDetailPage } from './pages/reservations/ReservationDetailPage';
import { EditReservationPage, NewReservationPage, WalkInPage } from './pages/reservations/ReservationFormPage';
import { CashierPage } from './pages/frontdesk/CashierPage';
import { FrontDeskPage } from './pages/frontdesk/FrontDeskPage';
import { StayPage } from './pages/frontdesk/StayPage';
import { ReservationsPage } from './pages/reservations/ReservationsPage';
import { FolioPage } from './pages/frontdesk/FolioPage';
import { CompaniesPage } from './pages/companies/CompaniesPage';
import { AgingPage, CityLedgerAccountPage, CityLedgerPage } from './pages/cityledger/CityLedgerPage';
import { GroupDetailPage, GroupsPage } from './pages/groups/GroupsPage';
import { NightAuditPage } from './pages/nightaudit/NightAuditPage';
import { AssignmentsPage } from './pages/housekeeping/AssignmentsPage';
import { BlocksPage } from './pages/housekeeping/BlocksPage';
import { BoardPage } from './pages/housekeeping/BoardPage';
import { DiscrepanciesPage } from './pages/housekeeping/DiscrepanciesPage';
import { HkSettingsPage } from './pages/housekeeping/HkSettingsPage';
import { NightAuditReportPage } from './pages/nightaudit/NightAuditReportPage';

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
const reservationsRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/reservations', component: ReservationsPage });
const newReservationRoute = createRoute({
  getParentRoute: () => propertyRoute,
  path: '/reservations/new',
  component: NewReservationPage,
  validateSearch: (s: Record<string, unknown>): { arrival?: string; roomTypeId?: string; groupId?: string } => ({
    ...(typeof s.arrival === 'string' ? { arrival: s.arrival } : {}),
    ...(typeof s.roomTypeId === 'string' ? { roomTypeId: s.roomTypeId } : {}),
    ...(typeof s.groupId === 'string' ? { groupId: s.groupId } : {}),
  }),
});
const reservationRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/reservations/$id', component: ReservationDetailPage });
const editReservationRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/reservations/$id/edit', component: EditReservationPage });
const availabilityRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/availability', component: AvailabilityPage });
const stayRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/reservations/$id/rooms/$lineId', component: StayPage });
const frontDeskRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/front-desk', component: FrontDeskPage });
const walkInRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/walk-in', component: WalkInPage });
const cashierRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/cashier', component: CashierPage });
const ratePlansRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/rate-plans', component: RatePlansPage });
const folioRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/folios/$folioId', component: FolioPage });
const groupsRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/groups', component: GroupsPage });
const groupRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/groups/$id', component: GroupDetailPage });
const companiesRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/companies', component: CompaniesPage });
const cityLedgerRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/city-ledger', component: CityLedgerPage });
const agingRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/city-ledger/aging', component: AgingPage });
const cityLedgerAccountRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/city-ledger/$id', component: CityLedgerAccountPage });
const hkBoardRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/housekeeping', component: BoardPage });
const hkAssignmentsRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/housekeeping/assignments', component: AssignmentsPage });
const hkBlocksRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/housekeeping/blocks', component: BlocksPage });
const hkDiscrepanciesRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/housekeeping/discrepancies', component: DiscrepanciesPage });
const hkSettingsRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/housekeeping/settings', component: HkSettingsPage });
const nightAuditRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/night-audit', component: NightAuditPage });
const nightAuditReportRoute = createRoute({ getParentRoute: () => propertyRoute, path: '/night-audit/$date', component: NightAuditReportPage });

const routeTree = rootRoute.addChildren([
  loginRoute,
  changePasswordRoute,
  homeRoute,
  propertyRoute.addChildren([
    propertyIndexRoute,
    rackRoute,
    roomsRoute,
    appearanceRoute,
    reservationsRoute,
    newReservationRoute,
    reservationRoute,
    editReservationRoute,
    availabilityRoute,
    ratePlansRoute,
    stayRoute,
    frontDeskRoute,
    walkInRoute,
    cashierRoute,
    folioRoute,
    groupsRoute,
    groupRoute,
    companiesRoute,
    cityLedgerRoute,
    agingRoute,
    cityLedgerAccountRoute,
    nightAuditRoute,
    hkBoardRoute,
    hkAssignmentsRoute,
    hkBlocksRoute,
    hkDiscrepanciesRoute,
    hkSettingsRoute,
    nightAuditReportRoute,
  ]),
]);

export const router = createRouter({ routeTree, defaultPreload: 'intent' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
