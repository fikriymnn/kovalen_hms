import { Link, useParams } from '@tanstack/react-router';
import { clsx } from 'clsx';
import { ArrowLeft, Printer } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../../api/client';
import { type AccessibleProperty } from '../../auth/AuthProvider';
import { Button, Spinner } from '../../components/ui';
import {
  percent,
  REPORT_KINDS,
  useNightAudit,
  useNightAuditReport,
  type FlashFigures,
  type HighBalanceReport,
  type ManagerFlash,
  type NoShowCancelReport,
  type OccupancyReport,
  type RateVarianceReport,
  type ReportKind,
  type RevenueReport,
  type TrialBalance,
} from '../../lib/nightaudit';
import { usePropertyFromRoute } from '../../lib/property';
import { formatDate } from '../../lib/queries';
import { money, textOf } from '../../lib/reservations';
import { AUDIT_CHIP } from './NightAuditPage';

const useLang = () => (useTranslation().i18n.language === 'en' ? 'en' : 'id');

// ---------- Tabel padat ----------
const th = 'border-b border-line-soft px-2 py-2 font-medium first:pl-4 last:pr-4';
const td = 'h-[34px] border-b border-line-soft px-2 first:pl-4 last:pr-4';

function Table({ head, children, foot, min = 640 }: { head: { label: string; right?: boolean }[]; children: ReactNode; foot?: ReactNode; min?: number }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse" style={{ minWidth: min }}>
        <thead>
          <tr className="text-left text-muted">
            {head.map((h, i) => (
              <th key={i} className={clsx(th, h.right && 'text-right')}>{h.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
        {foot && <tfoot className="font-semibold">{foot}</tfoot>}
      </table>
    </div>
  );
}

function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="flex flex-col rounded border border-line bg-surface break-inside-avoid print:border-0">
      <div className="flex items-baseline justify-between gap-3 border-b border-line-soft px-4 py-3">
        <h2 className="m-0 text-sm font-semibold">{title}</h2>
        {aside && <span className="text-xs text-muted">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="m-0 px-4 py-6 text-center text-muted">{children}</p>;

export function NightAuditReportPage() {
  const { t, i18n } = useTranslation();
  const lang = useLang();
  const property = usePropertyFromRoute();
  const { date } = useParams({ strict: false }) as { date: string };
  const audit = useNightAudit(property.id, date);
  const [kind, setKind] = useState<ReportKind>('MANAGER_FLASH');
  const a = audit.data;
  const time = (v: string | null) => (v ? new Intl.DateTimeFormat(i18n.language === 'en' ? 'en-GB' : 'id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(v)) : '—');

  return (
    <div className="flex flex-col gap-4 px-6 pt-5 pb-7 print:p-0">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Link to="/h/$code/night-audit" params={{ code: property.code }} className="flex items-center gap-1 text-xs text-muted no-underline hover:text-fg print:hidden">
            <ArrowLeft size={12} /> {t('na.reports.back')}
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">
              {t(`na.reports.kind.${kind}`)} · <span className="num">{formatDate(date, lang)}</span>
            </h1>
            {a && <span className={clsx('rounded-sm px-1.5 py-0.5 text-xs print:hidden', AUDIT_CHIP[a.status])}>{t(`na.status_.${a.status}`)}</span>}
          </div>
          {a && (
            <span className="text-xs text-muted">
              {property.name} · {t('na.reports.snapshot', { time: time(a.completedAt), name: a.startedBy?.fullName ?? '—' })}
            </span>
          )}
        </div>
        <Button className="print:hidden" onClick={() => window.print()}>
          <Printer size={14} /> {t('na.reports.print')}
        </Button>
      </div>
      {audit.isError && <p className="m-0 text-muted">{isApiError(audit.error, 'NOT_FOUND') ? t('na.reports.notFound') : t('errors.generic')}</p>}
      {a && (
        <>
          <div role="tablist" className="flex flex-wrap gap-1 border-b border-line print:hidden">
            {REPORT_KINDS.filter((k) => a.reports.includes(k)).map((k) => (
              <button
                key={k}
                role="tab"
                type="button"
                aria-selected={kind === k}
                onClick={() => setKind(k)}
                className={clsx('-mb-px border-b-2 px-3 py-2 transition-colors', kind === k ? 'border-accent font-medium text-fg' : 'border-transparent text-muted hover:text-fg')}
              >
                {t(`na.reports.kind.${k}`)}
              </button>
            ))}
          </div>
          <Report property={property} date={date} kind={kind} />
        </>
      )}
    </div>
  );
}

function Report({ property, date, kind }: { property: AccessibleProperty; date: string; kind: ReportKind }) {
  const { t } = useTranslation();
  const r = useNightAuditReport(property.id, date, kind);
  if (r.isPending) return <Spinner label={t('common.loading')} />;
  if (r.isError) return <p className="m-0 text-muted">{t('errors.generic')}</p>;
  const data = r.data.data;
  switch (kind) {
    case 'MANAGER_FLASH':
      return <Flash data={data as ManagerFlash} />;
    case 'OCCUPANCY':
      return <Occupancy data={data as OccupancyReport} />;
    case 'REVENUE':
      return <Revenue data={data as RevenueReport} />;
    case 'TRIAL_BALANCE':
      return <Trial data={data as TrialBalance} />;
    case 'HIGH_BALANCE':
      return <HighBalance property={property} data={data as HighBalanceReport} />;
    case 'RATE_VARIANCE':
      return <RateVariance property={property} data={data as RateVarianceReport} />;
    case 'NO_SHOW_CANCEL':
      return <NoShowCancel property={property} data={data as NoShowCancelReport} />;
  }
}

// ---------- Manager flash ----------
type FlashRow = { key: string; get: (f: FlashFigures) => string | number; money?: boolean };

function Flash({ data }: { data: ManagerFlash }) {
  const { t } = useTranslation();
  const lang = useLang();
  const rows: { title: string; items: FlashRow[] }[] = [
    {
      title: t('na.flash.rooms'),
      items: [
        { key: 'availableRooms', get: (f) => f.availableRooms },
        { key: 'roomsSold', get: (f) => f.roomsSold },
        { key: 'compRooms', get: (f) => f.compRooms },
        { key: 'oooRooms', get: (f) => f.oooRooms },
        { key: 'occupancy', get: (f) => percent(f.occupancy, lang) },
        { key: 'adr', get: (f) => f.adr, money: true },
        { key: 'revpar', get: (f) => f.revpar, money: true },
      ],
    },
    {
      title: t('na.flash.revenue'),
      items: [
        { key: 'roomChargeRevenue', get: (f) => f.roomChargeRevenue, money: true },
        { key: 'roomRevenue', get: (f) => f.roomRevenue, money: true },
        { key: 'otherRevenue', get: (f) => f.otherRevenue, money: true },
        { key: 'totalRevenue', get: (f) => f.totalRevenue, money: true },
        { key: 'serviceAndTax', get: (f) => f.serviceAndTax, money: true },
        { key: 'payments', get: (f) => f.payments, money: true },
      ],
    },
    {
      title: t('na.flash.movement'),
      items: [
        { key: 'guests', get: (f) => `${f.adults} / ${f.children}` },
        { key: 'arrivals', get: (f) => f.arrivals },
        { key: 'departures', get: (f) => f.departures },
        { key: 'noShows', get: (f) => f.noShows },
        { key: 'cancellations', get: (f) => f.cancellations },
      ],
    },
  ];
  const head = [{ label: '' }, { label: t('na.flash.today'), right: true }, { label: t('na.flash.mtd'), right: true }, { label: t('na.flash.ytd'), right: true }];
  return (
    <div className="flex flex-wrap items-start gap-4">
      <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-4">
        {rows.map((group) => (
          <Section key={group.title} title={group.title}>
            <Table head={head} min={480}>
              {group.items.map((row) => (
                <tr key={row.key}>
                  <td className={td}>{t(`na.flash.${row.key}`)}</td>
                  {[data.today, data.mtd, data.ytd].map((f, i) => {
                    const v = row.get(f);
                    return (
                      <td key={i} className={clsx(td, 'num text-right', i === 0 && 'font-medium')}>
                        {row.money ? money(v as string) : v}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </Table>
          </Section>
        ))}
      </div>
      <aside className="flex max-w-[360px] min-w-[260px] flex-[1_1_280px] flex-col gap-4">
        <Section title={t('na.flash.paymentsBy')}>
          {data.payments.length === 0 ? (
            <Empty>{t('na.reports.empty')}</Empty>
          ) : (
            <Table head={[{ label: t('na.col.code') }, { label: t('na.col.count'), right: true }, { label: t('na.col.amount'), right: true }]} min={0}>
              {data.payments.map((p) => (
                <tr key={p.code}>
                  <td className={clsx(td, 'font-mono text-xs')}>{p.code}</td>
                  <td className={clsx(td, 'num text-right text-muted')}>{p.count}</td>
                  <td className={clsx(td, 'num text-right')}>{money(p.amount)}</td>
                </tr>
              ))}
            </Table>
          )}
          <div className="num flex justify-between border-t border-line-soft px-4 py-2 text-fg-2">
            <span>{t('na.flash.deposits')}</span>
            <span>{money(data.deposits)}</span>
          </div>
        </Section>
        <Section title={t('na.flash.tomorrow', { date: formatDate(data.tomorrow.date, lang) })}>
          <dl className="num m-0 grid grid-cols-[1fr_auto] gap-y-1.5 px-4 py-3">
            <dt className="text-muted">{t('na.flash.arrivals')}</dt>
            <dd className="m-0 text-right">{data.tomorrow.arrivals}</dd>
            <dt className="text-muted">{t('na.flash.departures')}</dt>
            <dd className="m-0 text-right">{data.tomorrow.departures}</dd>
            <dt className="text-muted">{t('na.flash.booked')}</dt>
            <dd className="m-0 text-right">{data.tomorrow.roomsBooked}</dd>
            <dt className="text-muted">{t('na.flash.occupancy')}</dt>
            <dd className="m-0 text-right font-medium">{percent(data.tomorrow.occupancy, lang)}</dd>
          </dl>
        </Section>
      </aside>
    </div>
  );
}

// ---------- Occupancy ----------
function Occupancy({ data }: { data: OccupancyReport }) {
  const { t } = useTranslation();
  const lang = useLang();
  const sum = (k: 'totalRooms' | 'oooRooms' | 'roomsSold' | 'adults' | 'children') => data.rows.reduce((s, r) => s + r[k], 0);
  const revenue = data.rows.reduce((s, r) => s + Number(r.revenue), 0);
  const sold = sum('roomsSold');
  const available = sum('totalRooms') - sum('oooRooms');
  return (
    <Section title={t('na.reports.kind.OCCUPANCY')}>
      <Table
        head={[
          { label: t('na.col.roomType') },
          { label: t('na.col.rooms'), right: true },
          { label: 'OOO', right: true },
          { label: t('na.flash.roomsSold'), right: true },
          { label: t('na.flash.occupancy'), right: true },
          { label: t('na.flash.roomChargeRevenue'), right: true },
          { label: 'ADR', right: true },
          { label: t('na.flash.guests'), right: true },
        ]}
        foot={
          <tr>
            <td className={td}>{t('na.col.total')}</td>
            <td className={clsx(td, 'num text-right')}>{sum('totalRooms')}</td>
            <td className={clsx(td, 'num text-right')}>{sum('oooRooms')}</td>
            <td className={clsx(td, 'num text-right')}>{sold}</td>
            <td className={clsx(td, 'num text-right')}>{percent(available ? ((sold / available) * 100).toFixed(2) : '0', lang)}</td>
            <td className={clsx(td, 'num text-right')}>{money(revenue)}</td>
            <td className={clsx(td, 'num text-right')}>{money(sold ? Math.round((revenue / sold) * 100) / 100 : 0)}</td>
            <td className={clsx(td, 'num text-right')}>{sum('adults')} / {sum('children')}</td>
          </tr>
        }
      >
        {data.rows.map((r) => (
          <tr key={r.roomTypeId}>
            <td className={clsx(td, 'font-mono text-xs font-medium')}>{r.code}</td>
            <td className={clsx(td, 'num text-right')}>{r.totalRooms}</td>
            <td className={clsx(td, 'num text-right text-muted')}>{r.oooRooms}</td>
            <td className={clsx(td, 'num text-right')}>{r.roomsSold}</td>
            <td className={clsx(td, 'num text-right')}>{percent(r.occupancy, lang)}</td>
            <td className={clsx(td, 'num text-right')}>{money(r.revenue)}</td>
            <td className={clsx(td, 'num text-right')}>{money(r.adr)}</td>
            <td className={clsx(td, 'num text-right text-muted')}>{r.adults} / {r.children}</td>
          </tr>
        ))}
      </Table>
    </Section>
  );
}

// ---------- Revenue ----------
function Revenue({ data }: { data: RevenueReport }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-4">
      <Section title={t('na.rev.charges')}>
        {data.charges.length === 0 ? (
          <Empty>{t('na.reports.empty')}</Empty>
        ) : (
          <Table
            head={[{ label: t('na.col.code') }, { label: t('na.col.group') }, { label: t('na.col.count'), right: true }, { label: t('na.col.base'), right: true }, { label: t('na.col.tax'), right: true }, { label: t('na.col.total'), right: true }]}
            foot={
              <tr>
                <td className={td} colSpan={3}>{t('na.col.total')}</td>
                <td className={clsx(td, 'num text-right')}>{money(data.totals.base)}</td>
                <td className={clsx(td, 'num text-right')}>{money(data.totals.tax)}</td>
                <td className={clsx(td, 'num text-right')}>{money(data.totals.total)}</td>
              </tr>
            }
          >
            {data.charges.map((c) => (
              <tr key={c.code}>
                <td className={clsx(td, 'font-mono text-xs font-medium')}>{c.code}</td>
                <td className={clsx(td, 'text-xs text-muted')}>{c.group}</td>
                <td className={clsx(td, 'num text-right text-muted')}>{c.count}</td>
                <td className={clsx(td, 'num text-right')}>{money(c.base)}</td>
                <td className={clsx(td, 'num text-right text-fg-2')}>{money(c.tax)}</td>
                <td className={clsx(td, 'num text-right')}>{money(c.total)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
      <Section title={t('na.rev.payments')}>
        {data.payments.length === 0 ? (
          <Empty>{t('na.reports.empty')}</Empty>
        ) : (
          <Table
            head={[{ label: t('na.col.code') }, { label: t('na.col.group') }, { label: t('na.col.count'), right: true }, { label: t('na.col.amount'), right: true }]}
            foot={
              <tr>
                <td className={td} colSpan={3}>{t('na.col.total')}</td>
                <td className={clsx(td, 'num text-right')}>{money(data.totals.payments)}</td>
              </tr>
            }
            min={480}
          >
            {data.payments.map((p) => (
              <tr key={p.code}>
                <td className={clsx(td, 'font-mono text-xs font-medium')}>{p.code}</td>
                <td className={clsx(td, 'text-xs text-muted')}>{p.group}</td>
                <td className={clsx(td, 'num text-right text-muted')}>{p.count}</td>
                <td className={clsx(td, 'num text-right')}>{money(p.amount)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
    </div>
  );
}

// ---------- Trial balance ----------
function Trial({ data }: { data: TrialBalance }) {
  const { t } = useTranslation();
  const lang = useLang();
  const signed = (v: string) => (Number(v) < 0 ? `(${money(Math.abs(Number(v)))})` : money(v));
  return (
    <Section title={t('na.reports.kind.TRIAL_BALANCE')} aside={<span className={data.balanced ? 'text-ok' : 'text-danger'}>{data.balanced ? t('na.tb.balanced') : t('na.tb.unbalanced')}</span>}>
      <Table
        head={[{ label: t('na.col.account') }, { label: t('na.tb.opening'), right: true }, { label: t('na.tb.debit'), right: true }, { label: t('na.tb.credit'), right: true }, { label: t('na.tb.closing'), right: true }]}
        foot={
          <tr>
            <td className={td}>{t('na.col.total')}</td>
            <td className={clsx(td, 'num text-right')}>{signed(data.totals.opening)}</td>
            <td className={clsx(td, 'num text-right')}>{money(data.totals.debit)}</td>
            <td className={clsx(td, 'num text-right')}>{money(data.totals.credit)}</td>
            <td className={clsx(td, 'num text-right')}>{signed(data.totals.closing)}</td>
          </tr>
        }
        min={720}
      >
        {data.rows.map((r) => (
          <tr key={r.accountId ?? r.code}>
            <td className={td}>
              <span className="font-mono text-xs text-muted">{r.code}</span> {textOf(r.name as { id: string }, lang)}
            </td>
            <td className={clsx(td, 'num text-right text-fg-2')}>{signed(r.opening)}</td>
            <td className={clsx(td, 'num text-right')}>{Number(r.debit) ? money(r.debit) : ''}</td>
            <td className={clsx(td, 'num text-right')}>{Number(r.credit) ? money(r.credit) : ''}</td>
            <td className={clsx(td, 'num text-right font-medium')}>{signed(r.closing)}</td>
          </tr>
        ))}
      </Table>
      <p className="m-0 px-4 py-2 text-xs text-muted">{t('na.tb.hint')}</p>
    </Section>
  );
}

// ---------- High balance ----------
function HighBalance({ property, data }: { property: AccessibleProperty; data: HighBalanceReport }) {
  const { t } = useTranslation();
  return (
    <Section title={t('na.reports.kind.HIGH_BALANCE')} aside={data.limit > 0 ? t('na.hb.limit', { limit: money(data.limit) }) : null}>
      {data.limit <= 0 ? (
        <Empty>{t('na.hb.off')}</Empty>
      ) : data.rows.length === 0 ? (
        <Empty>{t('na.reports.empty')}</Empty>
      ) : (
        <Table head={[{ label: t('na.col.folio') }, { label: t('na.col.room') }, { label: t('na.col.name') }, { label: t('na.col.balance'), right: true }, { label: t('na.hb.creditLimit'), right: true }]}>
          {data.rows.map((r) => (
            <tr key={r.folioId}>
              <td className={td}>
                <Link to="/h/$code/folios/$folioId" params={{ code: property.code, folioId: r.folioId }} className="font-mono text-xs text-accent no-underline hover:underline">{r.number}</Link>
              </td>
              <td className={clsx(td, 'num')}>{r.room ?? '—'}</td>
              <td className={td}>{r.name}</td>
              <td className={clsx(td, 'num text-right font-medium')}>{money(r.balance)}</td>
              <td className={clsx(td, 'num text-right text-muted')}>{r.creditLimit ? money(r.creditLimit) : '—'}</td>
            </tr>
          ))}
        </Table>
      )}
    </Section>
  );
}

// ---------- Rate variance ----------
function RateVariance({ property, data }: { property: AccessibleProperty; data: RateVarianceReport }) {
  const { t } = useTranslation();
  const lang = useLang();
  return (
    <Section title={t('na.reports.kind.RATE_VARIANCE')} aside={t('na.rv.checked', { n: data.checked })}>
      {data.rows.length === 0 ? (
        <Empty>{t('na.rv.none')}</Empty>
      ) : (
        <Table
          head={[
            { label: t('na.col.room') },
            { label: t('na.col.guest') },
            { label: t('na.col.reservation') },
            { label: t('na.col.rate') },
            { label: t('na.rv.rack'), right: true },
            { label: t('na.rv.actual'), right: true },
            { label: t('na.rv.variance'), right: true },
            { label: t('na.rv.reason') },
          ]}
          min={820}
        >
          {data.rows.map((r) => (
            <tr key={`${r.reservationId}-${r.room}`}>
              <td className={clsx(td, 'num font-medium')}>{r.room ?? '—'}</td>
              <td className={td}>{r.guest}</td>
              <td className={td}>
                <Link to="/h/$code/reservations/$id" params={{ code: property.code, id: r.reservationId }} className="font-mono text-xs text-accent no-underline hover:underline">{r.number}</Link>
              </td>
              <td className={clsx(td, 'font-mono text-xs')}>{r.ratePlan} · {r.roomType}</td>
              <td className={clsx(td, 'num text-right text-fg-2')}>{money(r.rack)}</td>
              <td className={clsx(td, 'num text-right')}>{money(r.actual)}</td>
              <td className={clsx(td, 'num text-right', Number(r.variance) < 0 ? 'text-danger' : 'text-ok')}>
                {Number(r.variance) > 0 ? '+' : ''}{money(r.variance)} <span className="text-xs text-muted">({percent(r.variancePct, lang)})</span>
              </td>
              <td className={clsx(td, 'text-xs text-fg-2')}>{t(`na.rv.reason_.${r.reason}`)}</td>
            </tr>
          ))}
        </Table>
      )}
    </Section>
  );
}

// ---------- No-show & pembatalan ----------
function NoShowCancel({ property, data }: { property: AccessibleProperty; data: NoShowCancelReport }) {
  const { t } = useTranslation();
  return (
    <Section title={t('na.reports.kind.NO_SHOW_CANCEL')}>
      {data.rows.length === 0 ? (
        <Empty>{t('na.reports.empty')}</Empty>
      ) : (
        <Table
          head={[
            { label: t('na.col.reservation') },
            { label: t('na.col.guest') },
            { label: t('na.status') },
            { label: t('na.ns.source') },
            { label: t('na.col.rooms'), right: true },
            { label: t('na.ns.penalty'), right: true },
            { label: t('na.ns.deposits'), right: true },
            { label: t('na.ns.penaltyFolio') },
          ]}
          min={820}
        >
          {data.rows.map((r) => (
            <tr key={r.reservationId}>
              <td className={td}>
                <Link to="/h/$code/reservations/$id" params={{ code: property.code, id: r.reservationId }} className="font-mono text-xs text-accent no-underline hover:underline">{r.number}</Link>
              </td>
              <td className={td}>
                {r.guest}
                {r.reason && <span className="block text-xs text-muted">{r.reason}</span>}
              </td>
              <td className={clsx(td, 'text-xs')}>{t(`na.ns.status_.${r.status}`)}</td>
              <td className={clsx(td, 'text-xs text-muted')}>{t(`na.ns.source_.${r.source}`)}</td>
              <td className={clsx(td, 'num text-right')}>{r.rooms}</td>
              <td className={clsx(td, 'num text-right')}>{money(r.penalty)}</td>
              <td className={clsx(td, 'num text-right text-fg-2')}>{money(r.deposits)}</td>
              <td className={clsx(td, 'font-mono text-xs')}>{r.penaltyFolio ?? '—'}</td>
            </tr>
          ))}
        </Table>
      )}
    </Section>
  );
}
