import { useNavigate } from '@tanstack/react-router';
import { clsx } from 'clsx';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { can } from '../../auth/AuthProvider';
import { Button, Input, Select, Spinner } from '../../components/ui';
import { usePropertyFromRoute } from '../../lib/property';
import { useBusinessDate } from '../../lib/queries';
import { addDays, dayLabel, isYmd, textOf, useAvailability, useWeekendNights, weekdayOf } from '../../lib/reservations';

const SPANS = [7, 14, 21, 31];

/** Warna sel menurut sisa kamar (tidak ikut tema). */
function cellTone(available: number, capacity: number) {
  if (capacity === 0) return 'bg-raised text-muted';
  if (available <= 0) return 'bg-danger-bg text-danger font-semibold';
  if (available / capacity <= 0.2) return 'bg-hk-vd text-hk-vd-fg';
  return 'bg-hk-vc text-hk-vc-fg';
}

export function AvailabilityPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const property = usePropertyFromRoute();
  const navigate = useNavigate();
  const bd = useBusinessDate(property.id).data?.businessDate;
  const weekend = useWeekendNights(property.id).data ?? [5, 6];
  const [start, setStart] = useState<string | null>(null);
  const [span, setSpan] = useState(14);
  const from = start ?? bd ?? '';
  const to = from ? addDays(from, span) : '';
  const avail = useAvailability(property.id, from, to, Boolean(from));
  const canCreate = can(property, 'reservation:create');
  const data = avail.data;
  const dates = data?.roomTypes[0]?.nights.map((n) => n.date) ?? [];
  const totals = dates.map((_, i) => (data?.roomTypes ?? []).reduce((s, rt) => s + Math.max(0, rt.nights[i]?.available ?? 0), 0));
  const capacity = (data?.roomTypes ?? []).reduce((s, rt) => s + rt.capacity, 0);

  const open = (date: string, roomTypeId?: string) => {
    if (!canCreate || !bd || date < bd) return;
    void navigate({ to: '/h/$code/reservations/new', params: { code: property.code }, search: { arrival: date, ...(roomTypeId ? { roomTypeId } : {}) } });
  };

  return (
    <div className="flex flex-col gap-3.5 px-6 pt-5 pb-7">
      <div className="flex flex-col gap-1">
        <div className="text-xs text-muted">{t('avail.breadcrumb')}</div>
        <h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">{t('avail.title')}</h1>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button aria-label={t('avail.prev')} onClick={() => from && setStart(addDays(from, -span))}>
          <ChevronLeft size={14} />
        </Button>
        <Input type="date" aria-label={t('avail.from')} value={from} onChange={(e) => isYmd(e.target.value) && setStart(e.target.value)} className="num w-[150px]" />
        <Button aria-label={t('avail.next')} onClick={() => from && setStart(addDays(from, span))}>
          <ChevronRight size={14} />
        </Button>
        <Button variant="ghost" onClick={() => setStart(null)}>{t('avail.today')}</Button>
        <Select aria-label={t('avail.days', { n: span })} value={span} onChange={(e) => setSpan(Number(e.target.value))}>
          {SPANS.map((n) => (
            <option key={n} value={n}>{t('avail.days', { n })}</option>
          ))}
        </Select>
        {data && data.overbookingLimit > 0 && <span className="ml-auto text-xs text-warn-fg">{t('avail.overbooking', { n: data.overbookingLimit })}</span>}
      </div>

      <div className="overflow-x-auto rounded border border-line bg-surface">
        {!data ? (
          <div className="p-4"><Spinner label={t('common.loading')} /></div>
        ) : (
          <table className={clsx('border-collapse transition-opacity', avail.isPlaceholderData && 'opacity-60')}>
            <thead>
              <tr>
                <th className="sticky left-0 z-10 min-w-[180px] border-b border-line bg-raised px-3 py-2 text-left font-medium text-muted">{t('rsv.form.roomType')}</th>
                {dates.map((d) => {
                  const l = dayLabel(d, lang);
                  const we = weekend.includes(weekdayOf(d));
                  return (
                    <th key={d} className={clsx('min-w-[46px] border-b border-l border-line-soft px-1 py-1.5 text-center font-normal', we ? 'bg-[#F1EEEA]' : 'bg-raised', d === bd && 'shadow-[inset_0_-2px_0_var(--accent)]')}>
                      <div className="text-[10px] text-muted uppercase">{l.weekday}</div>
                      <div className="num text-sm font-semibold">{l.day}</div>
                      <div className="text-[10px] text-muted">{l.month}</div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {data.roomTypes.map((rt, ri) => (
                <tr key={rt.roomTypeId}>
                  <th className="sticky left-0 z-10 border-b border-line-soft bg-surface px-3 py-2 text-left font-normal">
                    <span className="font-medium">{rt.code}</span> <span className="text-fg-2">{textOf(rt.name, lang)}</span>
                    <div className="text-xs text-muted">{t('avail.capacity', { n: rt.capacity })}</div>
                  </th>
                  {rt.nights.map((n, i) => (
                    <td key={n.date} className="border-b border-l border-line-soft p-0.5">
                      <button
                        type="button"
                        disabled={!canCreate || (bd ? n.date < bd : true)}
                        onClick={() => open(n.date, rt.roomTypeId)}
                        title={`${n.booked}/${rt.capacity}${n.held ? ` · ${t('avail.held', { n: n.held })}` : ''}`}
                        className={clsx('anim-tile num relative flex h-9 w-full items-center justify-center rounded-sm text-sm transition-[filter] enabled:cursor-pointer enabled:hover:brightness-95', cellTone(n.available, rt.capacity))}
                        style={{ animationDelay: `${Math.min(ri * 3 + i, 40) * 8}ms` }}
                      >
                        {n.available}
                        {n.held > 0 && <span className="absolute top-0.5 right-1 text-[9px] font-normal opacity-70">+{n.held}</span>}
                      </button>
                    </td>
                  ))}
                </tr>
              ))}
              <tr>
                <th className="sticky left-0 z-10 bg-raised px-3 py-2 text-left font-medium">
                  {t('avail.total')}
                  <div className="text-xs font-normal text-muted">{t('avail.capacity', { n: capacity })}</div>
                </th>
                {totals.map((v, i) => (
                  <td key={dates[i]} className="num border-l border-line-soft bg-raised px-1 py-2 text-center">
                    <div className="font-semibold">{v}</div>
                    <div className="text-[10px] text-muted">{capacity ? Math.round(((capacity - v) / capacity) * 100) : 0}%</div>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        )}
      </div>
      <p className="m-0 text-xs text-muted">{t('avail.legend')}</p>
    </div>
  );
}
