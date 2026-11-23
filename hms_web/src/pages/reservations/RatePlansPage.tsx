import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { ChevronLeft, ChevronRight, Coffee, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, isApiError, unwrap } from '../../api/client';
import { can, type AccessibleProperty } from '../../auth/AuthProvider';
import { useToast } from '../../components/Toaster';
import { Button, Field, Input, Select, Spinner } from '../../components/ui';
import { usePropertyFromRoute } from '../../lib/property';
import { ph, useBusinessDate, useRoomTypes, type RoomType } from '../../lib/queries';
import { addDays, money, parseMoney, textOf, useRatePlans, useTransactionCodes, useWeekendNights, weekdayOf, type RatePlan } from '../../lib/reservations';

type Tab = 'general' | 'prices' | 'calendar';
type Policy = RatePlan['cancelPenalty'];
const POLICIES: Policy[] = ['NONE', 'FIRST_NIGHT', 'PERCENT', 'FULL'];

function useInvalidatePlans() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['rate-plans'] });
    void queryClient.invalidateQueries({ queryKey: ['rate-days'] });
  };
}

export function RatePlansPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const property = usePropertyFromRoute();
  const plans = useRatePlans(property.id, true);
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const [tab, setTab] = useState<Tab>('general');
  const canEdit = can(property, 'rate_plan:update');
  const canCreate = can(property, 'rate_plan:create');
  const plan = selected && selected !== 'new' ? plans.data?.find((p) => p.id === selected) : undefined;
  const current = selected ?? plans.data?.[0]?.id ?? null;
  const shown = plan ?? (current && current !== 'new' ? plans.data?.find((p) => p.id === current) : undefined);

  return (
    <div className="flex flex-col gap-3.5 px-6 pt-5 pb-7">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="text-xs text-muted">{t('rates.breadcrumb')}</div>
          <h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">{t('rates.title')}</h1>
        </div>
        {canCreate && (
          <Button variant="primary" onClick={() => { setSelected('new'); setTab('general'); }}>
            <Plus size={14} /> {t('rates.new')}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-start gap-4">
        <ul className="m-0 flex max-w-[300px] min-w-[220px] flex-[1_1_240px] list-none flex-col overflow-hidden rounded border border-line bg-surface p-0">
          {plans.isPending && <li className="p-4"><Spinner label={t('common.loading')} /></li>}
          {(plans.data ?? []).map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => setSelected(p.id)}
                className={clsx(
                  'flex w-full cursor-pointer flex-col gap-0.5 border-b border-line-soft px-3.5 py-2.5 text-left hover:bg-raised',
                  current === p.id && 'bg-[color-mix(in_srgb,var(--accent)_6%,white)] shadow-[inset_3px_0_0_var(--accent)]',
                  !p.isActive && 'text-muted',
                )}
              >
                <span className="flex items-center gap-1.5">
                  <span className="font-mono text-xs font-semibold">{p.code}</span>
                  {p.includesBreakfast && <Coffee size={12} className="text-muted" aria-label={t('rates.breakfast')} />}
                  {p.restricted && <span className="rounded-sm border border-line px-1 text-[10px] text-fg-2">{t('rates.contractTag')}</span>}
                  {!p.isActive && <span className="text-[11px]">({t('rates.inactiveTag')})</span>}
                </span>
                <span className="font-medium">{textOf(p.name, lang)}</span>
                <span className="text-xs text-muted">
                  {p.freeCancelDays === null ? t(`rates.policy.${p.cancelPenalty}`) : `H-${p.freeCancelDays}`} · {t('rates.depositPolicy')}: {t(`rates.policy.${p.deposit}`)}
                </span>
              </button>
            </li>
          ))}
        </ul>

        <div className="flex min-w-0 flex-[999_1_560px] flex-col rounded border border-line bg-surface">
          {current === 'new' ? (
            <GeneralForm key="new" property={property} onSaved={(id) => setSelected(id)} canEdit={canCreate} />
          ) : !shown ? (
            <p className="m-0 p-6 text-muted">{plans.isPending ? '' : t('rates.empty')}</p>
          ) : (
            <>
              <div role="tablist" className="flex gap-0.5 border-b border-line px-3 pt-2">
                {(['general', 'prices', 'calendar'] as Tab[]).map((k) => (
                  <button
                    key={k}
                    role="tab"
                    type="button"
                    aria-selected={tab === k}
                    onClick={() => setTab(k)}
                    className={clsx('-mb-px cursor-pointer border-b-2 px-3 py-2 transition-colors', tab === k ? 'border-accent font-medium text-fg' : 'border-transparent text-muted hover:text-fg')}
                  >
                    {t(`rates.tabs.${k}`)}
                  </button>
                ))}
                <span className="ml-auto self-center font-mono text-xs text-muted">v{shown.version}</span>
              </div>
              {!canEdit && <p className="m-0 px-4 pt-3 text-xs text-muted">{t('rates.readOnly')}</p>}
              {tab === 'general' && <GeneralForm key={`${shown.id}-${shown.version}`} property={property} plan={shown} canEdit={canEdit} onSaved={() => undefined} />}
              {tab === 'prices' && <PricesForm key={`${shown.id}-${shown.version}`} property={property} plan={shown} canEdit={canEdit} />}
              {tab === 'calendar' && <Calendar key={shown.id} property={property} plan={shown} canEdit={canEdit} />}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------- Umum ----------
function GeneralForm({ property, plan, canEdit, onSaved }: { property: AccessibleProperty; plan?: RatePlan; canEdit: boolean; onSaved: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const toast = useToast();
  const invalidate = useInvalidatePlans();
  const codes = useTransactionCodes(property.id, 'ROOM');
  const [v, setV] = useState({
    code: plan?.code ?? '',
    nameId: plan?.name.id ?? '',
    nameEn: plan?.name.en ?? '',
    transactionCodeId: plan?.transactionCodeId ?? '',
    includesBreakfast: plan?.includesBreakfast ?? false,
    minStay: plan?.minStay ?? 1,
    freeCancelDays: plan?.freeCancelDays === null || plan?.freeCancelDays === undefined ? (plan ? '' : '1') : String(plan.freeCancelDays),
    cancelPenalty: plan?.cancelPenalty ?? ('FIRST_NIGHT' as Policy),
    cancelPercent: plan?.cancelPercent ? String(Number(plan.cancelPercent)) : '',
    noShowPenalty: plan?.noShowPenalty ?? ('FIRST_NIGHT' as Policy),
    noShowPercent: plan?.noShowPercent ? String(Number(plan.noShowPercent)) : '',
    deposit: plan?.deposit ?? ('NONE' as Policy),
    depositPercent: plan?.depositPercent ? String(Number(plan.depositPercent)) : '',
    isActive: plan?.isActive ?? true,
    restricted: plan?.restricted ?? false,
  });
  const [error, setError] = useState<string | null>(null);
  const trxId = v.transactionCodeId || codes.data?.find((c) => c.code === 'RM')?.id || codes.data?.[0]?.id || '';
  const set = (patch: Partial<typeof v>) => setV((s) => ({ ...s, ...patch }));

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        code: v.code.trim().toUpperCase(),
        name: { id: v.nameId.trim(), ...(v.nameEn.trim() ? { en: v.nameEn.trim() } : {}) },
        transactionCodeId: trxId,
        includesBreakfast: v.includesBreakfast,
        minStay: v.minStay,
        freeCancelDays: v.freeCancelDays.trim() === '' ? null : Number(v.freeCancelDays),
        cancelPenalty: v.cancelPenalty,
        cancelPercent: v.cancelPenalty === 'PERCENT' ? v.cancelPercent : null,
        noShowPenalty: v.noShowPenalty,
        noShowPercent: v.noShowPenalty === 'PERCENT' ? v.noShowPercent : null,
        deposit: v.deposit,
        depositPercent: v.deposit === 'PERCENT' ? v.depositPercent : null,
        sortOrder: plan?.sortOrder ?? 0,
        restricted: v.restricted,
      };
      if (plan) {
        return unwrap(await api.PATCH('/api/v1/rate-plans/{id}', { params: { header: ph(property.id), path: { id: plan.id } }, body: { version: plan.version, ...body, isActive: v.isActive } }));
      }
      return unwrap(await api.POST('/api/v1/rate-plans', { params: { header: ph(property.id) }, body }));
    },
    onSuccess: (p) => {
      toast({ title: plan ? t('rates.saved', { code: p.code }) : t('rates.created', { code: p.code }), kind: 'ok' });
      invalidate();
      onSaved(p.id);
    },
    onError: (e) => setError(isApiError(e) ? e.message : t('errors.generic')),
  });

  const ro = !canEdit;
  return (
    <form
      className="flex flex-col gap-4 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        save.mutate();
      }}
    >
      <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3">
        <Field label={t('rates.code')} htmlFor="rp-code">
          <Input id="rp-code" disabled={ro} autoFocus={!plan} className="font-mono uppercase" value={v.code} onChange={(e) => set({ code: e.target.value })} />
        </Field>
        <Field label={t('rates.nameId')} htmlFor="rp-name">
          <Input id="rp-name" disabled={ro} value={v.nameId} onChange={(e) => set({ nameId: e.target.value })} />
        </Field>
        <Field label={t('rates.nameEn')} htmlFor="rp-name-en">
          <Input id="rp-name-en" disabled={ro} value={v.nameEn} onChange={(e) => set({ nameEn: e.target.value })} />
        </Field>
        <Field label={t('rates.trxCode')} htmlFor="rp-trx">
          <Select id="rp-trx" disabled={ro} value={trxId} onChange={(e) => set({ transactionCodeId: e.target.value })}>
            {(codes.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>{c.code} · {textOf(c.name as { id: string }, lang)}</option>
            ))}
          </Select>
        </Field>
        <Field label={t('rates.minStay')} htmlFor="rp-min">
          <Input id="rp-min" disabled={ro} type="number" min={1} max={90} className="num" value={v.minStay} onChange={(e) => set({ minStay: Math.max(1, Number(e.target.value) || 1) })} />
        </Field>
        <label className="flex items-center gap-2 self-end pb-2">
          <input type="checkbox" disabled={ro} checked={v.includesBreakfast} onChange={(e) => set({ includesBreakfast: e.target.checked })} /> {t('rates.breakfast')}
        </label>
        <label className="flex items-center gap-2 self-end pb-2" title={t('rates.restrictedHint')}>
          <input type="checkbox" disabled={ro} checked={v.restricted} onChange={(e) => set({ restricted: e.target.checked })} /> {t('rates.restricted')}
        </label>
      </div>

      <fieldset className="m-0 grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3 rounded border border-line-soft p-3">
        <legend className="px-1 font-medium">{t('rates.cancelPolicy')}</legend>
        <Field label={t('rates.freeCancel')} htmlFor="rp-free" hint={t('rates.freeCancelNone')}>
          <Input id="rp-free" disabled={ro} type="number" min={0} max={365} className="num" value={v.freeCancelDays} onChange={(e) => set({ freeCancelDays: e.target.value })} />
        </Field>
        <Field label={t('rates.penalty')} htmlFor="rp-pen">
          <Select id="rp-pen" disabled={ro} value={v.cancelPenalty} onChange={(e) => set({ cancelPenalty: e.target.value as Policy })}>
            {POLICIES.map((p) => <option key={p} value={p}>{t(`rates.policy.${p}`)}</option>)}
          </Select>
        </Field>
        {v.cancelPenalty === 'PERCENT' && (
          <Field label={`${t('rates.percent')} (%)`} htmlFor="rp-pen-pct">
            <Input id="rp-pen-pct" disabled={ro} inputMode="decimal" className="num" value={v.cancelPercent} onChange={(e) => set({ cancelPercent: e.target.value })} />
          </Field>
        )}
        <Field label={t('rates.noShowPenalty')} htmlFor="rp-ns" hint={t('rates.noShowHint')}>
          <Select id="rp-ns" disabled={ro} value={v.noShowPenalty} onChange={(e) => set({ noShowPenalty: e.target.value as Policy })}>
            {POLICIES.map((p) => <option key={p} value={p}>{t(`rates.policy.${p}`)}</option>)}
          </Select>
        </Field>
        {v.noShowPenalty === 'PERCENT' && (
          <Field label={`${t('rates.percent')} no-show (%)`} htmlFor="rp-ns-pct">
            <Input id="rp-ns-pct" disabled={ro} inputMode="decimal" className="num" value={v.noShowPercent} onChange={(e) => set({ noShowPercent: e.target.value })} />
          </Field>
        )}
      </fieldset>

      <fieldset className="m-0 grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3 rounded border border-line-soft p-3">
        <legend className="px-1 font-medium">{t('rates.depositPolicy')}</legend>
        <Field label={t('rates.depositPolicy')} htmlFor="rp-dep">
          <Select id="rp-dep" disabled={ro} value={v.deposit} onChange={(e) => set({ deposit: e.target.value as Policy })}>
            {POLICIES.map((p) => <option key={p} value={p}>{t(`rates.policy.${p}`)}</option>)}
          </Select>
        </Field>
        {v.deposit === 'PERCENT' && (
          <Field label={`${t('rates.percent')} (%)`} htmlFor="rp-dep-pct">
            <Input id="rp-dep-pct" disabled={ro} inputMode="decimal" className="num" value={v.depositPercent} onChange={(e) => set({ depositPercent: e.target.value })} />
          </Field>
        )}
      </fieldset>

      {plan && (
        <label className="flex items-center gap-2">
          <input type="checkbox" disabled={ro} checked={v.isActive} onChange={(e) => set({ isActive: e.target.checked })} /> {t('rates.active')}
        </label>
      )}
      {error && <div role="alert" className="rounded border border-danger-line bg-danger-bg px-3 py-2 text-[#5C1520]">{error}</div>}
      {canEdit && (
        <div className="flex justify-end">
          <Button type="submit" variant="primary" disabled={save.isPending || !v.code.trim() || !v.nameId.trim() || !trxId}>
            {t('common.save')}
          </Button>
        </div>
      )}
    </form>
  );
}

// ---------- Harga dasar ----------
type PriceRow = { weekday: string; weekend: string; extraAdult: string; extraChild: string };
const num = (v: string | null | undefined) => (v === null || v === undefined ? '' : String(Number(v)));

function PricesForm({ property, plan, canEdit }: { property: AccessibleProperty; plan: RatePlan; canEdit: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const toast = useToast();
  const invalidate = useInvalidatePlans();
  const types = useRoomTypes(property.id);
  const [rows, setRows] = useState<Record<string, PriceRow>>(() =>
    Object.fromEntries(plan.prices.map((p) => [p.roomTypeId, { weekday: num(p.weekdayAmount), weekend: num(p.weekendAmount), extraAdult: num(p.extraAdultAmount), extraChild: num(p.extraChildAmount) }])),
  );
  const [error, setError] = useState<string | null>(null);
  const row = (id: string): PriceRow => rows[id] ?? { weekday: '', weekend: '', extraAdult: '', extraChild: '' };
  const setRow = (id: string, patch: Partial<PriceRow>) => setRows((s) => ({ ...s, [id]: { ...row(id), ...patch } }));
  const invalid = (v: string) => v.trim() !== '' && !parseMoney(v);
  const anyInvalid = Object.values(rows).some((r) => invalid(r.weekday) || invalid(r.weekend) || invalid(r.extraAdult) || invalid(r.extraChild));

  const save = useMutation({
    mutationFn: async () => {
      const prices = Object.entries(rows)
        .filter(([, r]) => r.weekday.trim())
        .map(([roomTypeId, r]) => ({
          roomTypeId,
          weekdayAmount: parseMoney(r.weekday)!,
          weekendAmount: r.weekend.trim() ? parseMoney(r.weekend)! : null,
          extraAdultAmount: parseMoney(r.extraAdult || '0')!,
          extraChildAmount: parseMoney(r.extraChild || '0')!,
        }));
      return unwrap(await api.PUT('/api/v1/rate-plans/{id}/prices', { params: { header: ph(property.id), path: { id: plan.id } }, body: { version: plan.version, prices } }));
    },
    onSuccess: () => {
      toast({ title: t('rates.pricesSaved', { code: plan.code }), kind: 'ok' });
      invalidate();
    },
    onError: (e) => setError(isApiError(e) ? e.message : t('errors.generic')),
  });

  const cell = (id: string, k: keyof PriceRow, label: string) => (
    <td className="border-b border-line-soft px-2 py-1.5">
      <Input aria-label={label} disabled={!canEdit} inputMode="numeric" className="num w-full min-w-[96px] text-right" value={row(id)[k]} invalid={invalid(row(id)[k])} onChange={(e) => setRow(id, { [k]: e.target.value })} placeholder={k === 'weekday' ? t('rates.notSold') : k === 'weekend' ? row(id).weekday : '0'} />
    </td>
  );

  return (
    <div className="flex flex-col gap-3 p-4">
      <p className="m-0 text-xs text-muted">{t('rates.pricesHint')}</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px] border-collapse">
          <thead>
            <tr className="text-left text-muted">
              <th className="border-b border-line px-2 py-2 font-medium">{t('rates.roomType')}</th>
              <th className="border-b border-line px-2 py-2 text-right font-medium">{t('rates.weekday')}</th>
              <th className="border-b border-line px-2 py-2 text-right font-medium">{t('rates.weekend')}</th>
              <th className="border-b border-line px-2 py-2 text-right font-medium">{t('rates.extraAdult')}</th>
              <th className="border-b border-line px-2 py-2 text-right font-medium">{t('rates.extraChild')}</th>
            </tr>
          </thead>
          <tbody>
            {(types.data ?? []).map((rt) => (
              <tr key={rt.id}>
                <td className="border-b border-line-soft px-2 py-1.5">
                  <span className="font-medium">{rt.code}</span> <span className="text-fg-2">{textOf(rt.name, lang)}</span>
                </td>
                {cell(rt.id, 'weekday', `${rt.code} ${t('rates.weekday')}`)}
                {cell(rt.id, 'weekend', `${rt.code} ${t('rates.weekend')}`)}
                {cell(rt.id, 'extraAdult', `${rt.code} ${t('rates.extraAdult')}`)}
                {cell(rt.id, 'extraChild', `${rt.code} ${t('rates.extraChild')}`)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error && <div role="alert" className="rounded border border-danger-line bg-danger-bg px-3 py-2 text-[#5C1520]">{error}</div>}
      {canEdit && (
        <div className="flex justify-end">
          <Button variant="primary" disabled={save.isPending || anyInvalid} onClick={() => { setError(null); save.mutate(); }}>
            {t('common.save')}
          </Button>
        </div>
      )}
    </div>
  );
}

// ---------- Kalender ----------
type Mode = 'price' | 'close' | 'open' | 'minStay';
const monthStart = (ymd: string) => `${ymd.slice(0, 7)}-01`;
function addMonths(first: string, n: number) {
  const d = new Date(`${first}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}

function Calendar({ property, plan, canEdit }: { property: AccessibleProperty; plan: RatePlan; canEdit: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const toast = useToast();
  const invalidate = useInvalidatePlans();
  const types = useRoomTypes(property.id);
  const bd = useBusinessDate(property.id).data?.businessDate;
  const weekend = useWeekendNights(property.id).data ?? [5, 6];
  const [month, setMonth] = useState<string | null>(null);
  const [typeId, setTypeId] = useState<string | null>(null);
  const first = month ?? (bd ? monthStart(bd) : '');
  const roomTypeId = typeId ?? plan.prices[0]?.roomTypeId ?? types.data?.[0]?.id ?? '';
  const last = first ? addDays(addMonths(first, 1), -1) : '';

  const days = useQuery({
    queryKey: ['rate-days', plan.id, first, roomTypeId],
    enabled: Boolean(first && roomTypeId),
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/rate-plans/{id}/days', { params: { header: ph(property.id), path: { id: plan.id }, query: { from: first, to: last, roomTypeId } } })),
  });
  const dayMap = useMemo(() => new Map((days.data ?? []).map((d) => [d.date, d])), [days.data]);
  const price = plan.prices.find((p) => p.roomTypeId === roomTypeId);

  // bulk form
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [mode, setMode] = useState<Mode>('price');
  const [amount, setAmount] = useState('');
  const [minStay, setMinStay] = useState('');
  const [applyTypes, setApplyTypes] = useState<string[] | null>(null);
  const targets = applyTypes ?? [roomTypeId];
  const from = range?.from ?? '';
  const to = range?.to ?? '';

  const pick = (date: string, extend: boolean) => {
    if (!canEdit || (bd && date < bd)) return;
    if (extend && range) setRange(date < range.from ? { from: date, to: range.to } : { from: range.from, to: date });
    else setRange({ from: date, to: date });
  };

  const apply = useMutation({
    mutationFn: async () => {
      const patch =
        mode === 'price' ? { amount: amount.trim() ? parseMoney(amount)! : null } : mode === 'close' ? { closed: true } : mode === 'open' ? { closed: false } : { minStay: minStay.trim() ? Number(minStay) : null };
      return unwrap(
        await api.PUT('/api/v1/rate-plans/{id}/days', {
          params: { header: ph(property.id), path: { id: plan.id } },
          body: { version: plan.version, roomTypeIds: targets, from, to, ...(weekdays.length ? { weekdays } : {}), ...patch },
        }),
      );
    },
    onSuccess: (r) => {
      toast({ title: t('rates.bulkSaved', { n: r.updated }), kind: 'ok' });
      invalidate();
    },
    onError: (e) => toast({ title: isApiError(e) ? e.message : t('errors.generic'), kind: 'error' }),
  });

  // grid Senin..Minggu
  const lead = first ? (weekdayOf(first) + 6) % 7 : 0;
  const cells: (string | null)[] = [...Array<null>(lead).fill(null)];
  for (let d = first; d && d <= last; d = addDays(d, 1)) cells.push(d);
  const monthName = first ? new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${first}T00:00:00Z`)) : '';
  const weekdayNames = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'id-ID', { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 10, 23 + i))));

  const effective = (date: string) => {
    const special = dayMap.get(date)?.amount;
    if (special) return { value: special, special: true };
    if (!price) return null;
    const we = weekend.includes(weekdayOf(date));
    return { value: we ? (price.weekendAmount ?? price.weekdayAmount) : price.weekdayAmount, special: false };
  };
  const short = (v: string) =>
    Number(v) >= 1_000_000 ? `${(Number(v) / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}${t('rates.million')}` : `${Math.round(Number(v) / 1000)}${t('rates.thousand')}`;

  return (
    <div className="flex flex-wrap items-start gap-4 p-4">
      <div className="flex min-w-[320px] flex-[999_1_420px] flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label={t('rates.roomType')} value={roomTypeId} onChange={(e) => setTypeId(e.target.value)}>
            {(types.data ?? []).map((rt: RoomType) => (
              <option key={rt.id} value={rt.id}>{rt.code} · {textOf(rt.name, lang)}</option>
            ))}
          </Select>
          <span className="ml-auto flex items-center gap-1">
            <Button aria-label={t('avail.prev')} onClick={() => setMonth(addMonths(first, -1))}><ChevronLeft size={14} /></Button>
            <span className="min-w-[130px] text-center font-medium capitalize">{monthName}</span>
            <Button aria-label={t('avail.next')} onClick={() => setMonth(addMonths(first, 1))}><ChevronRight size={14} /></Button>
          </span>
        </div>
        <div className={clsx('grid grid-cols-7 gap-1 transition-opacity', days.isFetching && 'opacity-60')}>
          {weekdayNames.map((w) => (
            <div key={w} className="pb-1 text-center text-[11px] text-muted uppercase">{w}</div>
          ))}
          {cells.map((d, i) => {
            if (!d) return <div key={`x${i}`} />;
            const e = effective(d);
            const info = dayMap.get(d);
            const past = bd ? d < bd : false;
            const inRange = range && d >= range.from && d <= range.to;
            return (
              <button
                key={d}
                type="button"
                disabled={past || !canEdit}
                onClick={(ev) => pick(d, ev.shiftKey)}
                className={clsx(
                  'flex h-[62px] flex-col items-start justify-between rounded-sm border p-1.5 text-left transition-colors',
                  info?.closed ? 'border-danger-line bg-danger-bg' : e?.special ? 'border-hk-occ-line bg-hk-occ' : weekend.includes(weekdayOf(d)) ? 'border-line-soft bg-[#F1EEEA]' : 'border-line-soft bg-surface',
                  past && 'opacity-45',
                  inRange && 'outline-2 outline-offset-[-2px] outline-accent',
                  !past && canEdit && 'cursor-pointer hover:border-control',
                )}
              >
                <span className="num flex w-full justify-between text-xs">
                  <span className="font-semibold">{Number(d.slice(8))}</span>
                  {info?.minStay && <span className="rounded-sm bg-fg px-1 text-[10px] text-white">min {info.minStay}</span>}
                </span>
                <span className={clsx('num text-[11px]', info?.closed ? 'font-semibold text-danger' : 'text-fg-2')}>{info?.closed ? t('rates.closed') : e ? short(e.value) : '—'}</span>
              </button>
            );
          })}
        </div>
        <p className="m-0 text-xs text-muted">
          <span className="mr-1 inline-block size-2.5 rounded-sm border border-hk-occ-line bg-hk-occ align-middle" /> {t('rates.special')}
          <span className="mr-1 ml-3 inline-block size-2.5 rounded-sm border border-danger-line bg-danger-bg align-middle" /> {t('rates.closed')}
          <span className="ml-3">{t('rates.shiftHint')}</span>
        </p>
      </div>

      {canEdit && (
        <form
          className="flex max-w-[320px] min-w-[260px] flex-[1_1_280px] flex-col gap-3 rounded border border-line-soft bg-raised p-3"
          onSubmit={(e) => {
            e.preventDefault();
            apply.mutate();
          }}
        >
          <h3 className="m-0 text-sm font-semibold">{t('rates.bulk')}</h3>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('rates.bulkFrom')} htmlFor="b-from">
              <Input id="b-from" type="date" min={bd} className="num w-full min-w-0" value={from} onChange={(e) => setRange({ from: e.target.value, to: to && to >= e.target.value ? to : e.target.value })} />
            </Field>
            <Field label={t('rates.bulkTo')} htmlFor="b-to">
              <Input id="b-to" type="date" min={from || bd} className="num w-full min-w-0" value={to} onChange={(e) => setRange({ from: from || e.target.value, to: e.target.value })} />
            </Field>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="font-medium">{t('rates.bulkDays')}</span>
            <div className="flex flex-wrap gap-1">
              {[1, 2, 3, 4, 5, 6, 0].map((wd, i) => (
                <button
                  key={wd}
                  type="button"
                  aria-pressed={weekdays.includes(wd)}
                  onClick={() => setWeekdays((s) => (s.includes(wd) ? s.filter((x) => x !== wd) : [...s, wd]))}
                  className={clsx('cursor-pointer rounded-sm border px-1.5 py-0.5 text-xs', weekdays.includes(wd) ? 'border-fg bg-fg text-white' : 'border-control bg-surface')}
                >
                  {weekdayNames[i]}
                </button>
              ))}
            </div>
          </div>
          <Field label={t('rates.bulkMode')} htmlFor="b-mode">
            <Select id="b-mode" value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
              <option value="price">{t('rates.modePrice')}</option>
              <option value="close">{t('rates.modeClose')}</option>
              <option value="open">{t('rates.modeOpen')}</option>
              <option value="minStay">{t('rates.modeMinStay')}</option>
            </Select>
          </Field>
          {mode === 'price' && (
            <Field label={t('rates.modePrice')} htmlFor="b-amount">
              <Input id="b-amount" inputMode="numeric" className="num" value={amount} invalid={Boolean(amount.trim()) && !parseMoney(amount)} onChange={(e) => setAmount(e.target.value)} placeholder={price ? money(price.weekdayAmount) : ''} />
              <span className="text-xs text-muted">{t('rates.amountHint')}</span>
            </Field>
          )}
          {mode === 'minStay' && (
            <Field label={t('rates.modeMinStay')} htmlFor="b-min">
              <Input id="b-min" type="number" min={1} max={90} className="num" value={minStay} onChange={(e) => setMinStay(e.target.value)} />
              <span className="text-xs text-muted">{t('rates.minStayHint')}</span>
            </Field>
          )}
          <div className="flex flex-col gap-1.5">
            <span className="font-medium">{t('rates.applyTo')}</span>
            {(types.data ?? []).map((rt) => (
              <label key={rt.id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={targets.includes(rt.id)}
                  onChange={(e) => setApplyTypes(e.target.checked ? [...targets, rt.id] : targets.filter((x) => x !== rt.id))}
                />
                {rt.code}
              </label>
            ))}
          </div>
          <Button type="submit" variant="primary" disabled={!from || !to || !targets.length || apply.isPending || (mode === 'price' && Boolean(amount.trim()) && !parseMoney(amount))}>
            {t('rates.apply')}
          </Button>
        </form>
      )}
    </div>
  );
}
