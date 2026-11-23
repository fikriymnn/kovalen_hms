import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { clsx } from 'clsx';
import { LogIn, LogOut, Star } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, unwrap } from '../../api/client';
import { can, type AccessibleProperty } from '../../auth/AuthProvider';
import { useToast } from '../../components/Toaster';
import { Button, Dialog, Field, Input, Select, Spinner } from '../../components/ui';
import { OCCUPIED_STATUSES, TASK_CHIP, VACANT_STATUSES, useBoard, useRoomHistory, type BoardRoom } from '../../lib/housekeeping';
import { usePropertyFromRoute } from '../../lib/property';
import { formatDate, ph } from '../../lib/queries';
import { GROUP_TILE, HK_CODE, HK_GROUP, type RackGroup } from '../../lib/rack';
import { ErrorBox, errText } from '../frontdesk/StayPage';
import { BlockDialog } from './BlocksPage';
import { HkHeader } from './HkTabs';

type Filter = 'ALL' | RackGroup | 'DUE_OUT' | 'ARRIVAL' | 'FLAG';
const FILTERS: Filter[] = ['ALL', 'DIRTY', 'READY', 'OCC', 'OOO', 'ARRIVAL', 'DUE_OUT', 'FLAG'];
const useLang = () => (useTranslation().i18n.language === 'en' ? 'en' : 'id');

export function useInvalidateHk() {
  const queryClient = useQueryClient();
  return () => {
    for (const k of [['housekeeping'], ['rooms'], ['availability']]) void queryClient.invalidateQueries({ queryKey: k });
  };
}

function matches(r: BoardRoom, f: Filter) {
  if (f === 'ALL') return true;
  if (f === 'DUE_OUT') return r.dueOut;
  if (f === 'ARRIVAL') return Boolean(r.arrival);
  if (f === 'FLAG') return r.dnd || r.makeUpRoom || r.turndown || r.openDiscrepancy;
  return HK_GROUP[r.hkStatus] === f;
}

export function BoardPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const property = usePropertyFromRoute();
  const board = useBoard(property.id);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [openId, setOpenId] = useState<string | null>(null);
  const rooms = useMemo(() => board.data?.rooms ?? [], [board.data]);
  const floors = useMemo(() => {
    const out: { key: string; label: string; rooms: BoardRoom[] }[] = [];
    for (const r of rooms.filter((x) => matches(x, filter))) {
      const key = r.floor?.id ?? '-';
      let f = out.find((x) => x.key === key);
      if (!f) out.push((f = { key, label: r.floor ? t('rack.floor', { code: r.floor.code }) : t('rack.noFloor'), rooms: [] }));
      f.rooms.push(r);
    }
    return out;
  }, [rooms, filter, t]);
  const count = (f: Filter) => rooms.filter((r) => matches(r, f)).length;
  const open = rooms.find((r) => r.id === openId) ?? null;

  return (
    <div className="flex flex-col gap-4 px-6 pt-5 pb-7">
      <HkHeader property={property} title={t('hkb.title')} />
      {board.isPending ? (
        <Spinner label={t('common.loading')} />
      ) : board.isError ? (
        <p className="m-0 text-danger">{errText(board.error, t('errors.generic'))}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
                className={clsx('rounded border px-2.5 py-1 transition-colors', filter === f ? 'border-fg bg-fg text-white' : 'border-control bg-surface text-fg-2 hover:bg-raised')}
              >
                {t(`hkb.filter.${f}`)} <span className="num opacity-70">{count(f)}</span>
              </button>
            ))}
            <span className="ml-auto text-xs text-muted">
              {t('header.businessDate')} <span className="num font-medium text-fg">{formatDate(board.data!.businessDate, lang)}</span>
              {board.data!.requireInspection && <> · {t('hkb.requireInspection')}</>}
            </span>
          </div>
          <div className="flex flex-col rounded border border-line bg-surface">
            {floors.length === 0 && <p className="m-0 p-6 text-muted">{t('rack.empty')}</p>}
            {floors.map((f) => (
              <div key={f.key} className="flex items-start gap-4 border-b border-line-soft px-4 py-3 last:border-b-0">
                <div className="w-[76px] flex-none pt-1.5 font-semibold">{f.label}</div>
                <div className="grid min-w-0 flex-1 grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-1.5">
                  {f.rooms.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setOpenId(r.id)}
                      aria-label={`${r.number}, ${t(`hk.${r.hkStatus}`)}`}
                      className={clsx('tile flex min-h-[84px] cursor-pointer flex-col gap-0.5 rounded border px-[9px] py-2 text-left', GROUP_TILE[HK_GROUP[r.hkStatus]], r.hkStatus === 'OCCUPIED_DIRTY' && 'border-b-[3px] border-b-hk-vd-line')}
                    >
                      <span className="flex items-baseline justify-between gap-1">
                        <span className="num text-base font-semibold">{r.number}</span>
                        <span className="font-mono text-[11px] font-medium">{HK_CODE[r.hkStatus]}</span>
                      </span>
                      <span className="flex flex-wrap items-center gap-1 text-[11px]">
                        <span className="opacity-80">{r.roomType.code}</span>
                        {r.dueOut && <span className="flex items-center gap-0.5 font-medium"><LogOut size={11} aria-hidden="true" />{t('hkb.dueOut')}</span>}
                        {r.arrival && <span className="flex items-center gap-0.5 font-medium"><LogIn size={11} aria-hidden="true" />{t('hkb.arrival')}</span>}
                        {(r.stay?.isVip || r.arrival?.isVip) && <Star size={11} aria-label="VIP" />}
                      </span>
                      <span className="flex flex-wrap gap-1">
                        {r.dnd && <span className="rounded-sm bg-fg px-1 text-[10px] text-white">DND</span>}
                        {r.makeUpRoom && <span className="rounded-sm border border-current px-1 text-[10px]">MUR</span>}
                        {r.turndown && <span className="rounded-sm border border-current px-1 text-[10px]">TD</span>}
                        {r.openDiscrepancy && <span className="rounded-sm bg-danger px-1 text-[10px] text-white">{t('hkb.disc')}</span>}
                      </span>
                      {r.assignment && <span className="truncate text-[11px] opacity-80">{r.assignment.attendant.fullName} · {t(`hkb.task_.${r.assignment.status}`)}</span>}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <p className="m-0 text-xs text-muted">{t('rack.legend')}</p>
        </>
      )}
      {open && <RoomPanel key={`${open.id}-${open.version}`} property={property} room={open} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function RoomPanel({ property, room, onClose }: { property: AccessibleProperty; room: BoardRoom; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = useLang();
  const toast = useToast();
  const invalidate = useInvalidateHk();
  const history = useRoomHistory(property.id, room.id);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [observed, setObserved] = useState<'VACANT' | 'OCCUPIED' | 'SLEEP_OUT'>(room.fo === 'OCCUPIED' ? 'VACANT' : 'OCCUPIED');
  const [blockOpen, setBlockOpen] = useState(false);
  const canUpdate = can(property, 'housekeeping:update');
  const blocked = room.hkStatus === 'OUT_OF_ORDER' || room.hkStatus === 'OUT_OF_SERVICE';
  const options = (room.fo === 'OCCUPIED' ? OCCUPIED_STATUSES : VACANT_STATUSES).filter((s) => s !== 'INSPECTED' || can(property, 'housekeeping:approve'));
  const onErr = (e: unknown) => setError(errText(e, t('errors.generic')));
  const status = useMutation({
    mutationFn: async (s: (typeof options)[number]) =>
      unwrap(await api.POST('/api/v1/housekeeping/rooms/{id}/status', { params: { header: ph(property.id), path: { id: room.id } }, body: { version: room.version, status: s, note: note.trim() || null } })),
    onSuccess: (r) => {
      toast({ title: t('hkb.statusOk', { room: r.number, status: t(`hk.${r.hkStatus}`) }), kind: 'ok' });
      invalidate();
    },
    onError: onErr,
  });
  const flag = useMutation({
    mutationFn: async (body: { dnd?: boolean; makeUpRoom?: boolean; turndown?: boolean }) =>
      unwrap(await api.POST('/api/v1/housekeeping/rooms/{id}/flags', { params: { header: ph(property.id), path: { id: room.id } }, body })),
    onSuccess: invalidate,
    onError: onErr,
  });
  const report = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/housekeeping/discrepancies', { params: { header: ph(property.id) }, body: { roomId: room.id, observed, note: note.trim() || null } })),
    onSuccess: (d) => {
      toast({ title: t('hkb.discOk', { room: room.number, kind: t(`hkb.kind_.${d.kind}`) }), kind: 'warn' });
      invalidate();
    },
    onError: onErr,
  });
  const time = (v: string) => new Intl.DateTimeFormat(i18n.language === 'en' ? 'en-GB' : 'id-ID', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(v));
  const guest = room.stay ?? room.arrival;

  return (
    <Dialog title={t('hkb.panelTitle', { room: room.number, type: room.roomType.code })} onClose={onClose} width={560}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={clsx('rounded-sm border px-2 py-0.5 text-xs', GROUP_TILE[HK_GROUP[room.hkStatus]])}>{t(`hk.${room.hkStatus}`)}</span>
        <span className="text-xs text-muted">{t(`hkb.fo_.${room.fo}`)}</span>
        {guest && (
          <Link
            to={room.stay ? '/h/$code/reservations/$id/rooms/$lineId' : '/h/$code/reservations/$id'}
            params={room.stay ? { code: property.code, id: room.stay.reservationId, lineId: room.stay.lineId } : { code: property.code, id: guest.reservationId }}
            className="text-accent no-underline hover:underline"
          >
            {guest.guestName}
          </Link>
        )}
        {guest && <span className="num text-xs text-muted">{formatDate(guest.arrivalDate, lang, false)} – {formatDate(guest.departureDate, lang, false)}</span>}
      </div>
      {room.block && (
        <p className="m-0 rounded border border-hk-ooo-line bg-hk-ooo px-3 py-2 text-fg-2">
          {room.block.kind} · {formatDate(room.block.fromDate, lang, false)} – {formatDate(room.block.toDate, lang, false)} · {room.block.reason}
        </p>
      )}
      {room.assignment && (
        <p className="m-0 text-fg-2">
          {t('hkb.assignedTo', { name: room.assignment.attendant.fullName })} · {t(`hkb.taskType_.${room.assignment.task}`)}{' '}
          <span className={clsx('rounded-sm px-1.5 py-0.5 text-xs', TASK_CHIP[room.assignment.status])}>{t(`hkb.task_.${room.assignment.status}`)}</span>
        </p>
      )}

      {canUpdate && (
        <>
          <Field label={t('hkb.note')} htmlFor="hk-note">
            <Input id="hk-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('hkb.notePlaceholder')} />
          </Field>
          {!blocked && (
            <div className="flex flex-wrap gap-1.5">
              {options.map((s) => (
                <Button key={s} variant={s === room.hkStatus ? 'dark' : 'secondary'} disabled={s === room.hkStatus || status.isPending} onClick={() => { setError(null); status.mutate(s); }}>
                  <span className="font-mono text-xs">{HK_CODE[s]}</span> {t(`hk.${s}`)}
                </Button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-3">
            {(['dnd', 'makeUpRoom', 'turndown'] as const).map((k) => (
              <label key={k} className="flex items-center gap-1.5">
                <input type="checkbox" checked={room[k]} disabled={flag.isPending} onChange={(e) => flag.mutate({ [k]: e.target.checked })} /> {t(`hkb.flag.${k}`)}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-2 border-t border-line-soft pt-3">
            <Field label={t('hkb.observed')} htmlFor="hk-obs">
              <Select id="hk-obs" value={observed} onChange={(e) => setObserved(e.target.value as typeof observed)}>
                {(['VACANT', 'OCCUPIED', 'SLEEP_OUT'] as const).map((o) => (
                  <option key={o} value={o}>{t(`hkb.observed_.${o}`)}</option>
                ))}
              </Select>
            </Field>
            <Button disabled={report.isPending} onClick={() => { setError(null); report.mutate(); }}>{t('hkb.reportDisc')}</Button>
            {can(property, 'housekeeping:create') && !room.block && (
              <Button className="ml-auto" onClick={() => setBlockOpen(true)}>{t('hkb.blocks.new')}</Button>
            )}
          </div>
        </>
      )}
      <ErrorBox error={error} />

      <div className="flex flex-col gap-1 border-t border-line-soft pt-3">
        <span className="text-xs font-medium text-muted">{t('hkb.history')}</span>
        {history.isPending ? (
          <Spinner label={t('common.loading')} />
        ) : !history.data?.length ? (
          <span className="text-xs text-muted">{t('hkb.noHistory')}</span>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-xs">
            {history.data.map((h) => (
              <li key={h.id} className="num flex flex-wrap gap-x-2 text-fg-2">
                <span className="text-muted">{time(h.createdAt)}</span>
                <span className="font-mono">{HK_CODE[h.fromStatus]} → {HK_CODE[h.toStatus]}</span>
                <span>{t(`hkb.source_.${h.source}`)}{h.user ? ` · ${h.user.fullName}` : ''}</span>
                {h.note && <span className="text-muted">{h.note}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      {blockOpen && <BlockDialog property={property} roomId={room.id} onClose={() => setBlockOpen(false)} />}
    </Dialog>
  );
}
