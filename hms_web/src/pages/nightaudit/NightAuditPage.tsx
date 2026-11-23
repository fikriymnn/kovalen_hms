import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { clsx } from 'clsx';
import { ChevronRight, CircleCheck, OctagonAlert, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, isApiError, unwrap } from '../../api/client';
import { can, type AccessibleProperty } from '../../auth/AuthProvider';
import { useToast } from '../../components/Toaster';
import { Button, Dialog, Spinner } from '../../components/ui';
import { useNightAuditPreview, useNightAudits, type NightAuditCheck, type NightAuditPreview, type NightAuditSummary } from '../../lib/nightaudit';
import { usePropertyFromRoute } from '../../lib/property';
import { formatDate, ph } from '../../lib/queries';
import { money } from '../../lib/reservations';

const useLang = () => (useTranslation().i18n.language === 'en' ? 'en' : 'id');
const STEPS = ['noShow', 'roomCharges', 'housekeeping', 'reports', 'close'] as const;

export const AUDIT_CHIP: Record<NightAuditSummary['status'], string> = {
  RUNNING: 'border border-warn-line bg-warn-bg text-warn-fg',
  COMPLETED: 'border border-hk-vc-line bg-hk-vc text-hk-vc-fg',
  FAILED: 'border border-danger-line bg-danger-bg text-danger',
};

export function NightAuditPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const property = usePropertyFromRoute();
  const preview = useNightAuditPreview(property.id);
  const p = preview.data;

  return (
    <div className="flex flex-col gap-4 px-6 pt-5 pb-7">
      <div className="flex flex-col gap-1">
        <div className="text-xs text-muted">{t('na.breadcrumb')}</div>
        <h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">{t('na.title')}</h1>
        {p && (
          <span className="num text-fg-2">
            {t('na.closing')} <span className="font-semibold text-fg">{formatDate(p.businessDate, lang)}</span>
            <ChevronRight size={13} className="mx-1 inline align-[-2px] text-muted" aria-hidden="true" />
            {formatDate(p.nextBusinessDate, lang)}
          </span>
        )}
      </div>
      {preview.isError && <p className="m-0 text-danger">{isApiError(preview.error) ? preview.error.message : t('errors.generic')}</p>}
      {!p ? (
        !preview.isError && <Spinner label={t('common.loading')} />
      ) : (
        <>
          {p.audit?.status === 'FAILED' && (
            <div role="alert" className="rounded border border-danger-line bg-danger-bg px-3 py-2 text-[#5C1520]">
              {t('na.failed', { date: formatDate(p.businessDate, lang, false), n: p.audit.attempts, message: p.audit.error?.message ?? '' })}
            </div>
          )}
          <div className="flex flex-wrap items-start gap-4">
            <Checklist property={property} preview={p} />
            <RunCard property={property} preview={p} />
          </div>
        </>
      )}
      <History property={property} />
    </div>
  );
}

function checkLink(property: AccessibleProperty, check: NightAuditCheck['code'], item: NightAuditCheck['items'][number]) {
  const code = property.code;
  if (check === 'OPEN_SHIFTS') return { to: '/h/$code/cashier', params: { code } } as const;
  if (check === 'HK_DISCREPANCIES') return { to: '/h/$code/housekeeping/discrepancies', params: { code } } as const;
  if (item.folioId) return { to: '/h/$code/folios/$folioId', params: { code, folioId: item.folioId } } as const;
  if (item.reservationId && (check === 'DUE_OUTS' || check === 'ZERO_RATE')) return { to: '/h/$code/reservations/$id/rooms/$lineId', params: { code, id: item.reservationId, lineId: item.id } } as const;
  if (item.reservationId) return { to: '/h/$code/reservations/$id', params: { code, id: item.reservationId } } as const;
  return null;
}

function Checklist({ property, preview }: { property: AccessibleProperty; preview: NightAuditPreview }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const checks = [...preview.checks].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'BLOCK' ? -1 : 1));
  return (
    <section className="flex min-w-[320px] flex-[999_1_520px] flex-col rounded border border-line bg-surface">
      <h2 className="m-0 border-b border-line-soft px-4 py-3 text-sm font-semibold">{t('na.checklist')}</h2>
      {checks.length === 0 ? (
        <p className="m-0 flex items-center gap-2 px-4 py-5 text-fg-2">
          <CircleCheck size={16} className="text-ok" aria-hidden="true" /> {t('na.allClear')}
        </p>
      ) : (
        <ul className="m-0 list-none p-0">
          {checks.map((c) => {
            const block = c.severity === 'BLOCK';
            const shown = open[c.code] ? c.items : c.items.slice(0, 4);
            return (
              <li key={c.code} className="border-b border-line-soft px-4 py-3 last:border-b-0">
                <div className="flex items-start gap-2.5">
                  {block ? <OctagonAlert size={16} className="mt-px flex-none text-danger" aria-hidden="true" /> : <TriangleAlert size={16} className="mt-px flex-none text-warn-fg" aria-hidden="true" />}
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="font-medium">{t(`na.check.${c.code}`)}</span>
                      <span className="num rounded-sm bg-raised px-1.5 text-xs text-fg-2">{c.count}</span>
                      <span className={clsx('text-xs', block ? 'text-danger' : 'text-muted')}>{block ? t('na.block') : t('na.warn')}</span>
                    </div>
                    <span className="text-xs text-muted">{t(`na.checkHint.${c.code}`, { limit: money(preview.settings.highBalanceLimit) })}</span>
                    {shown.length > 0 && (
                      <ul className="m-0 mt-1 flex list-none flex-col gap-0.5 p-0">
                        {shown.map((it) => {
                          const link = checkLink(property, c.code, it);
                          return (
                            <li key={it.id} className="num text-fg-2">
                              {link ? <Link {...link} className="text-fg-2 underline-offset-2 hover:text-accent hover:underline">{it.label}</Link> : it.label}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    {c.items.length > 4 && !open[c.code] && (
                      <button type="button" className="self-start text-xs text-accent hover:underline" onClick={() => setOpen((o) => ({ ...o, [c.code]: true }))}>
                        {t('na.more', { n: c.count - 4 })}
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function RunCard({ property, preview }: { property: AccessibleProperty; preview: NightAuditPreview }) {
  const { t } = useTranslation();
  const lang = useLang();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const allowed = can(property, 'night_audit:create');
  const run = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/night-audit/run', { params: { header: ph(property.id) }, body: { businessDate: preview.businessDate } })),
    onSuccess: (a) => {
      setConfirm(false);
      toast({ title: t('na.done', { date: formatDate(a.businessDate, lang, false), next: formatDate(preview.nextBusinessDate, lang, false) }), kind: 'ok' });
      void queryClient.invalidateQueries({ queryKey: ['business-date'] });
      void queryClient.invalidateQueries({ queryKey: ['night-audit'] });
      void navigate({ to: '/h/$code/night-audit/$date', params: { code: property.code, date: a.businessDate } });
    },
    onError: (e) => {
      setError(isApiError(e) ? e.message : t('errors.generic'));
      void queryClient.invalidateQueries({ queryKey: ['night-audit'] });
    },
  });
  const c = preview.counts;
  const s = preview.settings;
  const resume = preview.audit?.status === 'FAILED';
  return (
    <aside className="flex max-w-[380px] min-w-[280px] flex-[1_1_300px] flex-col gap-3 rounded border border-line bg-surface p-4">
      <h2 className="m-0 text-sm font-semibold">{t('na.summary')}</h2>
      <dl className="num m-0 grid grid-cols-[1fr_auto] gap-y-1.5">
        <dt className="text-muted">{t('na.inHouse')}</dt>
        <dd className="m-0 text-right">{c.inHouse}</dd>
        <dt className="text-muted">{t('na.roomCharges')}</dt>
        <dd className="m-0 text-right">{c.roomChargesPending}</dd>
        <dt className="text-muted">{t('na.noShows')}</dt>
        <dd className="m-0 text-right">{c.noShowCandidates}</dd>
        <dt className="text-muted">{t('na.openShifts')}</dt>
        <dd className={clsx('m-0 text-right', c.openShifts > 0 && s.requireCashierClosed && 'text-danger')}>{c.openShifts}</dd>
      </dl>
      <div className="flex flex-col gap-0.5 border-t border-line-soft pt-2.5 text-xs text-muted">
        <span>{t('na.autoNoShow')}: {s.autoNoShow ? t('na.on') : t('na.off')}</span>
        <span>{t('na.occupiedToDirty')}: {s.occupiedToDirty ? t('na.on') : t('na.off')}</span>
      </div>
      {error && !confirm && <div role="alert" className="rounded border border-danger-line bg-danger-bg px-3 py-2 text-[#5C1520]">{error}</div>}
      {allowed ? (
        <Button variant="dark" size="lg" disabled={!preview.canRun || run.isPending} onClick={() => { setError(null); setConfirm(true); }}>
          {resume ? t('na.resume') : t('na.run')}
        </Button>
      ) : (
        <p className="m-0 text-xs text-muted">{t('na.noPermission')}</p>
      )}
      {confirm && (
        <Dialog
          title={t('na.confirmTitle', { date: formatDate(preview.businessDate, lang, false) })}
          onClose={() => !run.isPending && setConfirm(false)}
          footer={
            <>
              <Button disabled={run.isPending} onClick={() => setConfirm(false)}>{t('common.cancel')}</Button>
              <Button variant="dark" data-autofocus disabled={run.isPending} onClick={() => run.mutate()}>{run.isPending ? t('na.running') : resume ? t('na.resume') : t('na.run')}</Button>
            </>
          }
        >
          <p className="m-0 text-fg-2">{t('na.confirmBody', { date: formatDate(preview.businessDate, lang, false), next: formatDate(preview.nextBusinessDate, lang, false) })}</p>
          <ol className="m-0 flex flex-col gap-1 pl-5 text-fg-2">
            {STEPS.map((step) => {
              const done = step !== 'close' && preview.audit?.steps[step];
              return (
                <li key={step} className={clsx(done && 'text-muted line-through')}>
                  {t(`na.steps.${step}`)}
                </li>
              );
            })}
          </ol>
          {run.isPending && <Spinner label={t('na.running')} />}
          {error && <div role="alert" className="rounded border border-danger-line bg-danger-bg px-3 py-2 text-[#5C1520]">{error}</div>}
        </Dialog>
      )}
    </aside>
  );
}

function History({ property }: { property: AccessibleProperty }) {
  const { t, i18n } = useTranslation();
  const lang = useLang();
  const list = useNightAudits(property.id);
  const time = (v: string | null) => (v ? new Intl.DateTimeFormat(i18n.language === 'en' ? 'en-GB' : 'id-ID', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(v)) : '—');
  return (
    <section className="overflow-x-auto rounded border border-line bg-surface">
      <h2 className="m-0 border-b border-line-soft px-4 py-3 text-sm font-semibold">{t('na.history')}</h2>
      {list.isPending ? (
        <div className="p-4"><Spinner label={t('common.loading')} /></div>
      ) : !list.data?.length ? (
        <p className="m-0 px-4 py-6 text-center text-muted">{t('na.noHistory')}</p>
      ) : (
        <table className="w-full min-w-[720px] border-collapse">
          <thead>
            <tr className="text-left text-muted">
              <th className="border-b border-line-soft px-4 py-2 font-medium">{t('na.date')}</th>
              <th className="border-b border-line-soft px-2 py-2 font-medium">{t('na.status')}</th>
              <th className="border-b border-line-soft px-2 py-2 font-medium">{t('na.by')}</th>
              <th className="border-b border-line-soft px-2 py-2 font-medium">{t('na.finished')}</th>
              <th className="border-b border-line-soft px-2 py-2 text-right font-medium">{t('na.charged')}</th>
              <th className="border-b border-line-soft px-2 py-2 text-right font-medium">{t('na.noShowCol')}</th>
              <th className="border-b border-line-soft px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {list.data.map((a) => (
              <tr key={a.id}>
                <td className="num h-[36px] border-b border-line-soft px-4">{formatDate(a.businessDate, lang)}</td>
                <td className="border-b border-line-soft px-2">
                  <span className={clsx('rounded-sm px-1.5 py-0.5 text-xs', AUDIT_CHIP[a.status])}>{t(`na.status_.${a.status}`)}</span>
                  {a.attempts > 1 && <span className="num ml-1.5 text-xs text-muted">×{a.attempts}</span>}
                </td>
                <td className="border-b border-line-soft px-2 text-fg-2">{a.startedBy?.fullName ?? '—'}</td>
                <td className="num border-b border-line-soft px-2 text-fg-2">{time(a.completedAt)}</td>
                <td className="num border-b border-line-soft px-2 text-right">{a.steps.roomCharges ? `${a.steps.roomCharges.posted} · ${money(a.steps.roomCharges.total)}` : '—'}</td>
                <td className="num border-b border-line-soft px-2 text-right">{a.steps.noShow ? a.steps.noShow.noShow + a.steps.noShow.partial : '—'}</td>
                <td className="border-b border-line-soft px-4 text-right">
                  {a.status === 'COMPLETED' && (
                    <Link to="/h/$code/night-audit/$date" params={{ code: property.code, date: a.businessDate }} className="text-accent no-underline hover:underline">
                      {t('na.viewReports')}
                    </Link>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
