import { Link, useNavigate } from '@tanstack/react-router';
import { clsx } from 'clsx';
import { Plus, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { can } from '../../auth/AuthProvider';
import { Button, Kbd, Spinner } from '../../components/ui';
import { usePropertyFromRoute } from '../../lib/property';
import { formatDate, useBusinessDate } from '../../lib/queries';
import { STATUS_CHIP, useReservations, type ReservationFilter, type ReservationStatus } from '../../lib/reservations';

type Tab = 'arrivals' | 'inHouse' | 'upcoming' | 'tentative' | 'cancelled' | 'all';
const TABS: Tab[] = ['arrivals', 'inHouse', 'upcoming', 'tentative', 'cancelled', 'all'];

export function StatusChip({ status }: { status: ReservationStatus }) {
  const { t } = useTranslation();
  return <span className={clsx('inline-block rounded-sm px-2 py-0.5 text-xs whitespace-nowrap', STATUS_CHIP[status])}>{t(`rsv.status_.${status}`)}</span>;
}

/** Ketik lalu tunggu sebentar sebelum mencari. */
function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

export function ReservationsPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const property = usePropertyFromRoute();
  const navigate = useNavigate();
  const bd = useBusinessDate(property.id).data?.businessDate;
  const [tab, setTab] = useState<Tab>('arrivals');
  const [q, setQ] = useState('');
  const query = useDebounced(q);
  const searchRef = useRef<HTMLInputElement>(null);
  const canCreate = can(property, 'reservation:create');

  const filter = useMemo<ReservationFilter>(() => {
    if (query) return { q: query };
    switch (tab) {
      case 'arrivals':
        return { arrivalFrom: bd, arrivalTo: bd, status: 'TENTATIVE,CONFIRMED,GUARANTEED' };
      case 'inHouse':
        return { stayDate: bd, status: 'CONFIRMED,GUARANTEED,CHECKED_IN' };
      case 'upcoming':
        return { arrivalFrom: bd, status: 'TENTATIVE,CONFIRMED,GUARANTEED' };
      case 'tentative':
        return { status: 'TENTATIVE' };
      case 'cancelled':
        return { status: 'CANCELLED,NO_SHOW' };
      default:
        return {};
    }
  }, [tab, bd, query]);

  const list = useReservations(property.id, filter);
  const items = list.data?.items ?? [];

  // N = reservasi baru, / = cari
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest('input, textarea, select, [contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'n' && canCreate) {
        e.preventDefault();
        void navigate({ to: '/h/$code/reservations/new', params: { code: property.code } });
      } else if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, property.code, canCreate]);

  const visible = items;

  return (
    <div className="flex flex-col gap-3.5 px-6 pt-5 pb-7">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="text-xs text-muted">{t('rsv.breadcrumb')}</div>
          <h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">{t('rsv.title')}</h1>
        </div>
        {canCreate && (
          <Link to="/h/$code/reservations/new" params={{ code: property.code }} className="no-underline">
            <Button variant="primary" tabIndex={-1}>
              <Plus size={14} /> {t('rsv.new')} <Kbd dark>N</Kbd>
            </Button>
          </Link>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div role="tablist" className="flex flex-wrap gap-1 rounded border border-line bg-surface p-0.5">
          {TABS.map((k) => (
            <button
              key={k}
              role="tab"
              type="button"
              aria-selected={!query && tab === k}
              onClick={() => {
                setTab(k);
                setQ('');
              }}
              className={clsx('cursor-pointer rounded-sm px-2.5 py-1 transition-colors', !query && tab === k ? 'bg-fg text-white' : 'text-fg-2 hover:bg-raised')}
            >
              {t(`rsv.tabs.${k}`)}
            </button>
          ))}
        </div>
        <label className="flex h-8 max-w-[360px] min-w-[240px] flex-1 items-center gap-2 rounded border border-control bg-surface px-2.5 text-muted">
          <Search size={14} aria-hidden="true" />
          <input ref={searchRef} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('rsv.search')} placeholder={t('rsv.search')} className="min-w-0 flex-1 border-0 bg-transparent text-fg outline-0" />
          <Kbd>/</Kbd>
        </label>
        <span className="ml-auto text-muted">{list.data ? t('rsv.count', { count: list.data.total }) : ''}</span>
      </div>

      <div className="overflow-x-auto rounded border border-line bg-surface">
        {list.isPending ? (
          <div className="p-4"><Spinner label={t('common.loading')} /></div>
        ) : visible.length === 0 ? (
          <p className="m-0 p-6 text-center text-muted">{t('rsv.empty')}</p>
        ) : (
          <table className={clsx('w-full min-w-[860px] border-collapse transition-opacity', list.isPlaceholderData && 'opacity-60')}>
            <thead>
              <tr className="bg-raised text-left text-muted">
                <th className="border-b border-line px-3 py-2 font-medium">{t('rsv.number')}</th>
                <th className="border-b border-line px-3 py-2 font-medium">{t('rsv.guest')}</th>
                <th className="border-b border-line px-3 py-2 font-medium">{t('rsv.stay')}</th>
                <th className="border-b border-line px-3 py-2 font-medium">{t('rsv.rooms')}</th>
                <th className="border-b border-line px-3 py-2 text-right font-medium">{t('rsv.pax')}</th>
                <th className="border-b border-line px-3 py-2 font-medium">{t('rsv.source')}</th>
                <th className="border-b border-line px-3 py-2 font-medium">{t('rsv.status')}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r, i) => (
                <tr
                  key={r.id}
                  onClick={() => void navigate({ to: '/h/$code/reservations/$id', params: { code: property.code, id: r.id } })}
                  className="anim-tile cursor-pointer hover:bg-raised"
                  style={{ animationDelay: `${Math.min(i, 12) * 18}ms` }}
                >
                  <td className="h-[38px] border-b border-line-soft px-3">
                    <Link to="/h/$code/reservations/$id" params={{ code: property.code, id: r.id }} className="num font-mono text-xs font-medium text-fg no-underline hover:underline" onClick={(e) => e.stopPropagation()}>
                      {r.number}
                    </Link>
                  </td>
                  <td className="border-b border-line-soft px-3">
                    <span className="font-medium">{r.guest.fullName}</span>
                    {r.guest.isVip && <span className="ml-1.5 rounded-sm bg-accent px-1 text-[10px] font-semibold text-white">{t('rsv.vip')}</span>}
                    {r.guest.phone && <span className="num ml-2 text-xs text-muted">{r.guest.phone}</span>}
                    {(r.group || r.company) && <span className="ml-2 text-xs text-muted">{r.group ? r.group.number : r.company?.name}</span>}
                  </td>
                  <td className="num border-b border-line-soft px-3 whitespace-nowrap">
                    {formatDate(r.arrivalDate, lang, false)} – {formatDate(r.departureDate, lang, false)}
                    <span className="ml-1.5 text-xs text-muted">{t('rsv.nights', { count: r.nights })}</span>
                  </td>
                  <td className="border-b border-line-soft px-3">
                    <span className="num">{r.roomCount}×</span> {r.roomTypes.join(', ')}
                    <span className="num ml-1.5 text-xs text-muted">{r.roomNumbers.length ? r.roomNumbers.join(', ') : t('rsv.unassigned')}</span>
                  </td>
                  <td className="num border-b border-line-soft px-3 text-right text-fg-2">{t('rsv.paxValue', { adults: r.adults, children: r.children })}</td>
                  <td className="border-b border-line-soft px-3 text-fg-2">
                    {t(`rsv.source_.${r.source}`)}
                    {r.channelRef && <span className="ml-1 font-mono text-[11px] text-muted">{r.channelRef}</span>}
                  </td>
                  <td className="border-b border-line-soft px-3"><StatusChip status={r.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {list.data && list.data.total > visible.length && <p className="m-0 text-xs text-muted">{t('rsv.moreHint', { shown: visible.length, total: list.data.total })}</p>}
    </div>
  );
}
