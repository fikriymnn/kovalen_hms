import { useMutation, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, isApiError, unwrap } from '../../api/client';
import { can, type AccessibleProperty } from '../../auth/AuthProvider';
import { useToast } from '../../components/Toaster';
import { Button, Field, Input, Spinner } from '../../components/ui';
import { useCurrentShift, useShifts, type CashierShift } from '../../lib/frontdesk';
import { usePropertyFromRoute } from '../../lib/property';
import { ph } from '../../lib/queries';
import { money, parseMoney } from '../../lib/reservations';

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: ['cashier-shift'] });
}

export function CashierPage() {
  const { t } = useTranslation();
  const property = usePropertyFromRoute();
  const current = useCurrentShift(property.id);
  const seeAll = can(property, 'cashier_shift:approve');
  const all = useShifts(property.id, seeAll);

  return (
    <div className="flex flex-col gap-4 px-6 pt-5 pb-7">
      <div className="flex flex-col gap-1">
        <div className="text-xs text-muted">{t('cashier.breadcrumb')}</div>
        <h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">{t('cashier.title')}</h1>
      </div>
      {current.isPending ? (
        <Spinner label={t('common.loading')} />
      ) : current.data ? (
        <ShiftCard property={property} shift={current.data} />
      ) : (
        <OpenShift property={property} />
      )}
      {seeAll && (all.data?.length ?? 0) > 0 && (
        <section className="overflow-x-auto rounded border border-line bg-surface">
          <h2 className="m-0 border-b border-line-soft px-4 py-3 text-sm font-semibold">{t('cashier.all')}</h2>
          <table className="w-full min-w-[640px] border-collapse">
            <thead>
              <tr className="text-left text-muted">
                <th className="border-b border-line-soft px-4 py-2 font-medium">No.</th>
                <th className="border-b border-line-soft px-2 py-2 font-medium">{t('cashier.cashier')}</th>
                <th className="border-b border-line-soft px-2 py-2 font-medium">{t('cashier.status')}</th>
                <th className="border-b border-line-soft px-2 py-2 text-right font-medium">{t('cashier.expected')}</th>
                <th className="border-b border-line-soft px-2 py-2 text-right font-medium">{t('cashier.counted')}</th>
                <th className="border-b border-line-soft px-4 py-2 text-right font-medium">{t('cashier.difference')}</th>
              </tr>
            </thead>
            <tbody>
              {all.data!.map((s) => {
                const diff = s.difference === null ? null : Number(s.difference);
                return (
                  <tr key={s.id}>
                    <td className="h-[36px] border-b border-line-soft px-4 font-mono text-xs">{s.number}</td>
                    <td className="border-b border-line-soft px-2">{s.user.fullName}</td>
                    <td className="border-b border-line-soft px-2">
                      <span className={clsx('rounded-sm px-1.5 py-0.5 text-xs', s.status === 'OPEN' ? 'bg-hk-vc text-hk-vc-fg' : 'bg-hk-ooo text-hk-ooo-fg')}>{t(`cashier.${s.status}`)}</span>
                    </td>
                    <td className="num border-b border-line-soft px-2 text-right">{money(s.expectedCash)}</td>
                    <td className="num border-b border-line-soft px-2 text-right">{money(s.countedCash)}</td>
                    <td className={clsx('num border-b border-line-soft px-4 text-right', diff && diff < 0 ? 'text-danger' : diff && diff > 0 ? 'text-warn-fg' : 'text-muted')}>{money(s.difference)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

function OpenShift({ property }: { property: AccessibleProperty }) {
  const { t } = useTranslation();
  const toast = useToast();
  const invalidate = useInvalidate();
  const [cash, setCash] = useState('');
  const [error, setError] = useState<string | null>(null);
  const parsed = cash.trim() ? parseMoney(cash) : '0';
  const open = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/cashier-shifts', { params: { header: ph(property.id) }, body: { openingCash: parsed! } })),
    onSuccess: (s) => {
      toast({ title: t('cashier.openOk', { number: s.number }), kind: 'ok' });
      invalidate();
    },
    onError: (e) => setError(isApiError(e) ? e.message : t('errors.generic')),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (parsed) open.mutate();
  };
  if (!can(property, 'cashier_shift:create')) return <p className="m-0 text-muted">{t('cashier.noShift')}</p>;
  return (
    <form onSubmit={submit} className="anim-rise flex max-w-[420px] flex-col gap-3 rounded border border-line bg-surface p-4" style={{ animationDuration: '.3s' }}>
      <p className="m-0 text-fg-2">{t('cashier.noShift')}</p>
      <Field label={t('cashier.openingCash')} htmlFor="sh-open">
        <Input id="sh-open" autoFocus inputMode="numeric" className="num text-base" value={cash} invalid={!parsed} onChange={(e) => setCash(e.target.value)} placeholder="0" />
      </Field>
      {error && <div role="alert" className="rounded border border-danger-line bg-danger-bg px-3 py-2 text-[#5C1520]">{error}</div>}
      <Button type="submit" variant="primary" disabled={!parsed || open.isPending}>{t('cashier.open')}</Button>
    </form>
  );
}

function ShiftCard({ property, shift }: { property: AccessibleProperty; shift: CashierShift }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const invalidate = useInvalidate();
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const parsed = parseMoney(counted);
  const diff = parsed ? Number(parsed) - Number(shift.expectedCash) : null;
  const time = new Intl.DateTimeFormat(i18n.language === 'en' ? 'en-GB' : 'id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(shift.openedAt));
  const close = useMutation({
    mutationFn: async () =>
      unwrap(await api.POST('/api/v1/cashier-shifts/{id}/close', { params: { header: ph(property.id), path: { id: shift.id } }, body: { countedCash: parsed!, note: note.trim() || null } })),
    onSuccess: (s) => {
      toast({ title: t('cashier.closeOk', { number: s.number }), kind: 'ok' });
      invalidate();
    },
    onError: (e) => setError(isApiError(e) ? e.message : t('errors.generic')),
  });
  return (
    <div className="flex flex-wrap items-start gap-4">
      <section className="flex min-w-[320px] flex-[999_1_480px] flex-col rounded border border-line bg-surface">
        <div className="flex items-baseline justify-between border-b border-line-soft px-4 py-3">
          <span className="text-sm font-semibold">{t('cashier.current')} · <span className="font-mono text-xs">{shift.number}</span></span>
          <span className="text-xs text-muted">{t('cashier.openedAt', { time })}</span>
        </div>
        {shift.summary.length === 0 ? (
          <p className="m-0 px-4 py-6 text-center text-muted">{t('cashier.noTx')}</p>
        ) : (
          <table className="w-full border-collapse">
            <thead>
              <tr className="text-left text-muted">
                <th className="border-b border-line-soft px-4 py-2 font-medium">{t('cashier.method')}</th>
                <th className="border-b border-line-soft px-2 py-2 text-right font-medium">{t('cashier.count')}</th>
                <th className="border-b border-line-soft px-4 py-2 text-right font-medium">{t('cashier.amount')}</th>
              </tr>
            </thead>
            <tbody>
              {shift.summary.map((s) => (
                <tr key={s.code}>
                  <td className="h-[36px] border-b border-line-soft px-4">
                    <span className="font-mono text-xs font-medium">{s.code}</span>
                    {s.isCash && <span className="ml-1.5 rounded-sm bg-hk-vc px-1 text-[10px] text-hk-vc-fg">{t('cashier.cash')}</span>}
                  </td>
                  <td className="num border-b border-line-soft px-2 text-right text-muted">{s.count}</td>
                  <td className="num border-b border-line-soft px-4 text-right font-medium">{money(s.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          if (parsed) close.mutate();
        }}
        className="flex max-w-[380px] min-w-[280px] flex-[1_1_300px] flex-col gap-3 rounded border border-line bg-surface p-4"
      >
        <dl className="num m-0 grid grid-cols-[1fr_auto] gap-y-1.5">
          <dt className="text-muted">{t('cashier.openingCash')}</dt>
          <dd className="m-0 text-right">{money(shift.openingCash)}</dd>
          <dt className="font-semibold">{t('cashier.expected')}</dt>
          <dd className="m-0 text-right text-lg font-semibold">Rp {money(shift.expectedCash)}</dd>
        </dl>
        <p className="m-0 text-xs text-muted">{t('cashier.closeHint')}</p>
        <Field label={t('cashier.counted')} htmlFor="sh-count">
          <Input id="sh-count" inputMode="numeric" className="num text-base" value={counted} invalid={Boolean(counted) && !parsed} onChange={(e) => setCounted(e.target.value)} />
        </Field>
        {diff !== null && (
          <div className="flex justify-between">
            <span className="text-muted">{t('cashier.difference')}</span>
            <span className={clsx('num font-semibold', diff < 0 ? 'text-danger' : diff > 0 ? 'text-warn-fg' : 'text-ok')}>{diff > 0 ? '+' : ''}{money(diff)}</span>
          </div>
        )}
        <Field label={t('cashier.note')} htmlFor="sh-note">
          <Input id="sh-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {error && <div role="alert" className="rounded border border-danger-line bg-danger-bg px-3 py-2 text-[#5C1520]">{error}</div>}
        <Button type="submit" variant="dark" disabled={!parsed || close.isPending}>{t('cashier.close')}</Button>
      </form>
    </div>
  );
}
