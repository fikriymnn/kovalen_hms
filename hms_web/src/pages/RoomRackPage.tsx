import { clsx } from 'clsx';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../components/Toaster';
import { Spinner } from '../components/ui';
import { usePropertyFromRoute } from '../lib/property';
import { useRooms } from '../lib/queries';
import { GROUP_BAR, GROUP_TILE, HK_CODE, HK_GROUP, groupByFloor, rackStats, type RackGroup } from '../lib/rack';
import { useCountUp } from '../lib/useCountUp';
import { useRealtimeEvent } from '../realtime/RealtimeProvider';
import { useNavigate } from '@tanstack/react-router';
import { LogIn } from 'lucide-react';
import { can } from '../auth/AuthProvider';
import { useStays, type Stay } from '../lib/frontdesk';
import { formatDate } from '../lib/queries';

type Filter = 'ALL' | RackGroup;
const FILTERS: Filter[] = ['ALL', 'READY', 'DIRTY', 'OCC', 'OOO'];

export function RoomRackPage() {
  const { t, i18n } = useTranslation();
  const property = usePropertyFromRoute();
  const rooms = useRooms(property.id);
  const toast = useToast();
  const [filter, setFilter] = useState<Filter>('ALL');
  const [flash, setFlash] = useState<{ id: string; n: number } | null>(null);
  const progress = useCountUp();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const navigate = useNavigate();
  const canStays = can(property, 'stay:read');
  const inHouse = useStays(property.id, 'in_house', canStays);
  const arrivals = useStays(property.id, 'arrivals', canStays);
  const stayByRoom = useMemo(() => {
    const m = new Map<string, { stay: Stay; kind: 'in' | 'arr' }>();
    for (const s of arrivals.data ?? []) if (s.room) m.set(s.room.id, { stay: s, kind: 'arr' });
    for (const s of inHouse.data ?? []) if (s.room) m.set(s.room.id, { stay: s, kind: 'in' });
    return m;
  }, [inHouse.data, arrivals.data]);
  const short = (ymd: string) => formatDate(ymd, lang, false).replace(/\s\d{4}$/, '');

  useRealtimeEvent((e) => {
    if (e.propertyId !== property.id) return;
    if ((e.type === 'room.updated' || e.type === 'room.created') && typeof e.payload.id === 'string') {
      const id = e.payload.id;
      const number = rooms.data?.find((r) => r.id === id)?.number ?? '';
      setFlash((f) => ({ id, n: (f?.n ?? 0) + 1 }));
      toast({ title: t('rack.updated', { number }), kind: 'info' });
    } else if (e.type === 'room.bulk_created') {
      toast({ title: t('rack.added', { count: Number(e.payload.count) }), kind: 'ok' });
    }
  });

  const data = useMemo(() => rooms.data ?? [], [rooms.data]);
  const stats = useMemo(() => rackStats(data), [data]);
  const floors = useMemo(() => groupByFloor(filter === 'ALL' ? data : data.filter((r) => HK_GROUP[r.hkStatus] === filter)), [data, filter]);

  if (rooms.isPending) return <div className="p-6"><Spinner label={t('common.loading')} /></div>;
  if (rooms.isError) return <div className="p-6 text-danger">{rooms.error.message}</div>;

  const kpis = [
    { label: t('rack.occupancy'), value: `${Math.round(stats.occupancyPct * progress)}%`, sub: t('rack.ofRooms', { n: stats.counts.OCC, total: stats.total }), dark: true },
    { label: t('rack.ready'), value: String(Math.round(stats.counts.READY * progress)), sub: t('rack.waitingHk', { n: stats.counts.DIRTY }) },
    { label: t('rack.dirty'), value: String(Math.round(stats.counts.DIRTY * progress)), sub: t('hk.VACANT_DIRTY') },
    { label: t('rack.ooo'), value: String(Math.round(stats.counts.OOO * progress)), sub: t('rack.oooSub') },
  ];
  let tileIndex = 0;

  return (
    <div className="flex flex-col gap-4 px-6 pt-5 pb-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="m-0 text-2xl font-semibold tracking-[-0.02em]">{t('rack.title')}</h1>
          <span className="text-muted">{t('rack.summary', { total: stats.total, occ: stats.counts.OCC })}</span>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-3 max-lg:grid-cols-2">
        {kpis.map((k, i) => (
          <div
            key={k.label}
            className={clsx('anim-rise flex flex-col gap-1 rounded px-4 py-3.5', k.dark ? 'border border-side-line bg-side text-side-strong' : 'border border-line bg-surface')}
            style={{ animationDelay: `${i * 0.07}s` }}
          >
            <span className={clsx('text-xs', k.dark ? 'text-side-muted' : 'text-muted')}>{k.label}</span>
            <span className="num text-[30px] leading-tight font-semibold tracking-[-0.02em]">{k.value}</span>
            <span className={clsx('text-xs', k.dark ? 'text-side-muted' : 'text-muted')}>{k.sub}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-2">
        <div aria-hidden="true" className="flex h-2 overflow-hidden rounded bg-line">
          {(['OCC', 'READY', 'DIRTY', 'OOO'] as RackGroup[]).map((g) => (
            <span
              key={g}
              className="block h-full transition-[width] duration-700 ease-out"
              style={{ background: GROUP_BAR[g], width: `${stats.total ? (stats.counts[g] / stats.total) * 100 * progress : 0}%` }}
            />
          ))}
        </div>
        <div role="group" aria-label="Filter" className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => {
            const on = filter === f;
            const count = f === 'ALL' ? stats.total : stats.counts[f];
            return (
              <button
                key={f}
                type="button"
                aria-pressed={on}
                onClick={() => setFilter(f)}
                className={clsx(
                  'flex h-[30px] cursor-pointer items-center gap-2 rounded border px-[11px] transition-colors',
                  on ? 'border-fg bg-fg text-white' : 'border-control bg-surface text-fg hover:bg-raised',
                )}
              >
                {f !== 'ALL' && <span className={clsx('size-2.5 rounded-[2px] border', GROUP_TILE[f])} />}
                {t(`hk.filter.${f}`)}
                <span className={clsx('num', on ? 'text-[#D9D6D1]' : 'text-muted')}>{count}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col rounded border border-line bg-surface">
        {data.length === 0 && <p className="m-0 p-6 text-muted">{t('rack.noRooms')}</p>}
        {data.length > 0 && floors.length === 0 && <p className="m-0 p-6 text-muted">{t('rack.empty')}</p>}
        {floors.map((floor) => (
          <div key={floor.key} className="flex items-start gap-4 border-b border-line-soft px-4 py-3 last:border-b-0">
            <div className="w-[76px] flex-none pt-1.5">
              <div className="font-semibold">{floor.code ? t('rack.floor', { code: floor.code }) : t('rack.noFloor')}</div>
              <div className="text-xs text-muted">{t('rack.floorSummary', { occ: floor.occupied, total: floor.rooms.length })}</div>
            </div>
            <div className="grid min-w-0 flex-1 grid-cols-[repeat(auto-fill,minmax(116px,1fr))] gap-1.5">
              {floor.rooms.map((r) => {
                const g = HK_GROUP[r.hkStatus];
                const i = tileIndex++;
                const flashing = flash?.id === r.id;
                const st = stayByRoom.get(r.id);
                return (
                  <button
                    key={flashing ? `${r.id}-${flash.n}` : r.id}
                    type="button"
                    onClick={() => st && void navigate(st.kind === 'in'
                      ? { to: '/h/$code/reservations/$id/rooms/$lineId', params: { code: property.code, id: st.stay.reservation.id, lineId: st.stay.id } }
                      : { to: '/h/$code/reservations/$id', params: { code: property.code, id: st.stay.reservation.id } })}
                    title={st ? `${st.stay.guestName ?? st.stay.guest.fullName} · ${st.stay.reservation.number}` : undefined}
                    aria-label={`${r.number}, ${r.roomType.code}, ${t(`hk.${r.hkStatus}`)}${st ? `, ${st.stay.guestName ?? st.stay.guest.fullName}` : ''}`}
                    className={clsx('tile anim-tile flex min-h-[78px] cursor-pointer flex-col gap-0.5 rounded border px-[9px] py-2 text-left', GROUP_TILE[g], flashing && 'anim-flash', r.hkStatus === 'OCCUPIED_DIRTY' && 'border-b-[3px] border-b-hk-vd-line')}
                    style={{ animationDelay: flashing ? '0s' : `${(i * 0.018).toFixed(3)}s` }}
                  >
                    <span className="flex items-baseline justify-between">
                      <span className="num text-base font-semibold">{r.number}</span>
                      <span className="flex items-center gap-1 font-mono text-[11px] font-medium">
                        {r.dnd && <span className="rounded-sm bg-fg px-1 text-[10px] text-white" title={t('hkb.flag.dnd')}>DND</span>}
                        {r.makeUpRoom && <span className="rounded-sm border border-current px-1 text-[10px]" title={t('hkb.flag.makeUpRoom')}>MUR</span>}
                        {HK_CODE[r.hkStatus]}
                      </span>
                    </span>
                    {st?.kind === 'in' ? (
                      <>
                        <span className="truncate text-xs font-medium">{st.stay.guestName ?? st.stay.guest.fullName}</span>
                        <span className="num text-[11px] opacity-80">→ {short(st.stay.departureDate)}</span>
                      </>
                    ) : st?.kind === 'arr' ? (
                      <>
                        <span className="text-[11px] opacity-80">{(r.roomType as { name?: Record<string, string> }).name?.[lang] ?? r.roomType.code}</span>
                        <span className="flex items-center gap-1 truncate text-xs font-medium"><LogIn size={11} className="flex-none" /> {st.stay.guestName ?? st.stay.guest.fullName}</span>
                      </>
                    ) : (
                      <>
                        <span className="text-[11px] opacity-80">{(r.roomType as { name?: Record<string, string> }).name?.[lang] ?? r.roomType.code}</span>
                        <span className="truncate text-xs">{r.notes ?? ''}</span>
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <span className="text-xs text-muted">{t('rack.legend')}</span>
    </div>
  );
}
