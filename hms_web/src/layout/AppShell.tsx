import { Link, Outlet, useNavigate, useParams } from '@tanstack/react-router';
import { clsx } from 'clsx';
import { Search } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { session } from '../api/client';
import { can, useAuth, type AccessibleProperty } from '../auth/AuthProvider';
import { Banner, Kbd, Logo } from '../components/ui';
import { remember } from '../lib/device';
import { formatDate, useBusinessDate, useLicense } from '../lib/queries';
import { RealtimeProvider, useRealtime, useRealtimeEvent } from '../realtime/RealtimeProvider';
import { applyTheme } from '../theme/themes';

/** Layout untuk satu hotel: /h/$code/... */
export function PropertyLayout() {
  const { code } = useParams({ strict: false }) as { code: string };
  const { user } = useAuth();
  const navigate = useNavigate();
  const property = user?.properties.find((p) => p.code === code);

  useEffect(() => {
    if (!property) {
      void navigate({ to: '/' });
      return;
    }
    session.setProperty(property.id);
    remember('hms.lastProperty', property.code);
    applyTheme(property.theme);
  }, [property, navigate]);

  if (!property) return null;
  return (
    <RealtimeProvider propertyId={property.id}>
      <Shell property={property}>
        <Outlet />
      </Shell>
    </RealtimeProvider>
  );
}

function NavSection({ label }: { label: string }) {
  return <span className="px-3 pt-3.5 pb-1 text-[11px] tracking-[0.06em] text-side-muted uppercase">{label}</span>;
}

function NavItem({ to, code, children, disabled, badge }: { to?: string; code: string; children: ReactNode; disabled?: boolean; badge?: ReactNode }) {
  const base = 'flex items-center gap-2.5 rounded px-3 py-2 no-underline transition-colors';
  if (disabled || !to) {
    return (
      <span className={clsx(base, 'cursor-default text-side-muted')} aria-disabled="true">
        {children}
        {badge}
      </span>
    );
  }
  return (
    <Link
      to={to}
      params={{ code }}
      className={clsx(base, 'text-side-fg hover:bg-side-hover hover:text-side-strong')}
      activeProps={{ className: '!bg-side-raised !text-side-strong font-medium shadow-[inset_3px_0_0_var(--side-accent)]', 'aria-current': 'page' }}
    >
      {children}
      {badge}
    </Link>
  );
}

function Shell({ property, children }: { property: AccessibleProperty; children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const { user, logout, reloadProfile } = useAuth();
  const businessDate = useBusinessDate(property.id);
  const license = useLicense();
  const realtime = useRealtime();
  const searchRef = useRef<HTMLInputElement>(null);
  const soon = <span className="ml-auto text-[10px] tracking-wide text-side-muted uppercase">{t('nav.soon')}</span>;

  // Tema diganti user lain → ambil ulang profil (berisi tema), lalu terapkan
  useRealtimeEvent((e) => {
    if (e.type === 'setting.updated' && e.payload.key === 'appearance.theme') void reloadProfile();
  });

  // Ctrl+K: fokus ke pencarian
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const lic = license.data;
  const lang = i18n.language === 'en' ? 'en' : 'id';
  let banner: ReactNode = null;
  if (lic?.mode === 'READ_ONLY') banner = <Banner tone="danger">{t('license.READ_ONLY', { status: lic.status })}</Banner>;
  else if (lic?.status === 'GRACE') banner = <Banner tone="danger">{t('license.GRACE')}</Banner>;
  else if (lic?.status === 'EXPIRING') banner = <Banner tone="warn">{t('license.EXPIRING', { days: lic.daysLeft, date: formatDate(lic.expiresAt, lang, false) })}</Banner>;
  else if (lic?.status === 'MAINTENANCE_EXPIRED') banner = <Banner tone="neutral">{t('license.MAINTENANCE_EXPIRED')}</Banner>;

  const rt = {
    connected: { cls: 'text-ok', dot: 'bg-ok anim-pulse', label: t('header.realtime') },
    connecting: { cls: 'text-muted', dot: 'bg-control', label: t('header.reconnecting') },
    reconnecting: { cls: 'text-warn-fg', dot: 'bg-[#D19A35]', label: t('header.reconnecting') },
    offline: { cls: 'text-danger', dot: 'bg-danger', label: t('header.offline') },
  }[realtime.state];

  return (
    <div className="flex min-h-screen flex-col">
      {banner}
      <div className="flex flex-1 flex-wrap">
        <nav aria-label="Menu utama" className="flex max-w-[240px] print:hidden min-w-[210px] flex-[1_1_220px] flex-col gap-0.5 border-r border-side-line bg-side px-2.5 py-4">
          <div className="flex items-center gap-2.5 px-2 pb-4">
            <Logo size={26} />
            <span className="text-sm font-semibold text-side-strong">{t('app.name')}</span>
          </div>
          <Link to="/" onClick={() => sessionStorage.setItem('hms.chooseProperty', '1')} className="mb-3.5 flex flex-col gap-0.5 rounded border border-side-line px-3 py-2 no-underline transition-colors hover:bg-side-hover" title={t('nav.switchHotel')}>
            <span className="font-mono text-[11px] text-side-accent">{property.code}</span>
            <span className="font-medium text-side-strong">{property.name}</span>
          </Link>

          <NavSection label={t('nav.frontOffice')} />
          <NavItem code={property.code} disabled badge={soon}>{t('nav.dashboard')}</NavItem>
          {can(property, 'stay:read') && <NavItem to="/h/$code/front-desk" code={property.code}>{t('nav.frontDesk')}</NavItem>}
          {can(property, 'room:read') && <NavItem to="/h/$code/rack" code={property.code}>{t('nav.roomRack')}</NavItem>}
          {can(property, 'reservation:read') && <NavItem to="/h/$code/reservations" code={property.code}>{t('nav.reservations')}</NavItem>}
          {can(property, 'reservation:read') && <NavItem to="/h/$code/availability" code={property.code}>{t('nav.availability')}</NavItem>}
          {can(property, 'group:read') && <NavItem to="/h/$code/groups" code={property.code}>{t('nav.groups')}</NavItem>}
          {can(property, 'cashier_shift:read') && <NavItem to="/h/$code/cashier" code={property.code}>{t('nav.cashier')}</NavItem>}

          <NavSection label={t('nav.operations')} />
          {can(property, 'housekeeping:read') ? <NavItem to="/h/$code/housekeeping" code={property.code}>{t('nav.housekeeping')}</NavItem> : <NavItem code={property.code} disabled badge={soon}>{t('nav.housekeeping')}</NavItem>}
          {can(property, 'night_audit:read') ? <NavItem to="/h/$code/night-audit" code={property.code}>{t('nav.nightAudit')}</NavItem> : <NavItem code={property.code} disabled badge={soon}>{t('nav.nightAudit')}</NavItem>}

          <NavSection label={t('nav.backOffice')} />
          <NavItem code={property.code} disabled badge={soon}>{t('nav.accounting')}</NavItem>
          {can(property, 'city_ledger:read') && <NavItem to="/h/$code/city-ledger" code={property.code}>{t('nav.cityLedger')}</NavItem>}
          {can(property, 'company:read') && <NavItem to="/h/$code/companies" code={property.code}>{t('nav.companies')}</NavItem>}
          {can(property, 'rate_plan:read') && <NavItem to="/h/$code/rate-plans" code={property.code}>{t('nav.ratePlans')}</NavItem>}
          {can(property, 'room:read') && <NavItem to="/h/$code/rooms" code={property.code}>{t('nav.rooms')}</NavItem>}
          {can(property, 'setting:read') && <NavItem to="/h/$code/appearance" code={property.code}>{t('nav.appearance')}</NavItem>}

          <div className="mt-auto flex flex-col gap-0.5 border-t border-side-line px-3 pt-3.5">
            <span className="text-side-strong">{user?.fullName}</span>
            <span className="text-xs text-side-muted">{property.role.name[lang] ?? property.role.code}</span>
            <button type="button" onClick={() => void logout()} className="mt-1.5 cursor-pointer self-start text-xs text-side-accent hover:underline">
              {t('common.logout')}
            </button>
          </div>
        </nav>

        <div className="flex min-w-0 flex-[999_1_600px] flex-col">
          <header className="flex min-h-[52px] print:hidden flex-wrap items-center gap-3.5 border-b border-line bg-surface px-6">
            <label className="flex h-[34px] max-w-[440px] flex-[1_1_280px] items-center gap-2 rounded border border-control px-2.5 text-muted">
              <Search size={14} aria-hidden="true" />
              <input ref={searchRef} aria-label={t('header.searchPlaceholder')} placeholder={t('header.searchPlaceholder')} className="min-w-0 flex-1 border-0 bg-transparent text-fg outline-0" />
              <Kbd>Ctrl K</Kbd>
            </label>
            <div className="ml-auto flex flex-wrap items-center gap-[18px]">
              <span className="flex flex-col leading-tight">
                <span className="text-[11px] text-muted">{t('header.businessDate')}</span>
                <span className="num font-semibold">{formatDate(businessDate.data?.businessDate, lang)}</span>
              </span>
              <span className={clsx('flex items-center gap-[7px] font-medium', rt.cls)}>
                <span className={clsx('size-2 rounded-full', rt.dot)} />
                {rt.label}
              </span>
            </div>
          </header>
          <main className="flex flex-1 flex-col">{children}</main>
        </div>
      </div>
    </div>
  );
}
