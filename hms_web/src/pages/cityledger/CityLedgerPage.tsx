/** City ledger: daftar akun, detail akun (invoice, pembayaran, statement) dan aging piutang. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { clsx } from 'clsx';
import { ArrowLeft, HandCoins, Printer, Search } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api, unwrap } from '../../api/client';
import { can, type AccessibleProperty } from '../../auth/AuthProvider';
import { useToast } from '../../components/Toaster';
import { Button, Dialog, Field, Input, Select, Spinner } from '../../components/ui';
import {
  autoAllocate,
  useArAccount,
  useArAccounts,
  useArAging,
  useArInvoice,
  useArInvoices,
  useArPayments,
  useArStatement,
  type ArAccount,
  type ArInvoiceSummary,
} from '../../lib/ar';
import { useAllCodes, useCurrentShift } from '../../lib/frontdesk';
import { usePropertyFromRoute } from '../../lib/property';
import { formatDate, ph, useBusinessDate } from '../../lib/queries';
import { addDays, money, parseMoney, textOf } from '../../lib/reservations';
import { ErrorBox, errText } from '../frontdesk/StayPage';

const th = 'border-b border-line px-3 py-2 font-medium';
const td = 'border-b border-line-soft px-3';

const INVOICE_CHIP = {
  OPEN: 'border border-hk-occ-line bg-hk-occ text-hk-occ-fg',
  PAID: 'border border-hk-vc-line bg-hk-vc text-hk-vc-fg',
  VOID: 'border border-line bg-surface text-muted line-through',
} as const;

function useInvalidateAr() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['ar'] });
    void queryClient.invalidateQueries({ queryKey: ['cashier-shift'] });
  };
}

const useLang = () => {
  const { i18n } = useTranslation();
  return i18n.language === 'en' ? 'en' : 'id';
};

function PageHeader({ breadcrumb, title, children }: { breadcrumb: ReactNode; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex flex-col gap-1">
        <div className="text-xs text-muted">{breadcrumb}</div>
        <h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">{title}</h1>
      </div>
      {children}
    </div>
  );
}

// ---------- Daftar akun ----------
export function CityLedgerPage() {
  const { t } = useTranslation();
  const property = usePropertyFromRoute();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [withBalance, setWithBalance] = useState(false);
  const list = useArAccounts(property.id, { q, withBalance });
  const rows = list.data ?? [];
  const sum = (k: 'outstanding' | 'overdue' | 'unapplied' | 'balance') => rows.reduce((s, a) => s + Number(a[k]), 0);

  return (
    <div className="flex flex-col gap-3.5 px-6 pt-5 pb-7">
      <PageHeader breadcrumb={t('ar.breadcrumb')} title={t('ar.title')}>
        <Link to="/h/$code/city-ledger/aging" params={{ code: property.code }} className="no-underline">
          <Button tabIndex={-1}>{t('ar.agingLink')}</Button>
        </Link>
      </PageHeader>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex h-8 max-w-[360px] min-w-[240px] flex-1 items-center gap-2 rounded border border-control bg-surface px-2.5 text-muted">
          <Search size={14} aria-hidden="true" />
          <input value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('ar.search')} placeholder={t('ar.search')} className="min-w-0 flex-1 border-0 bg-transparent text-fg outline-0" />
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={withBalance} onChange={(e) => setWithBalance(e.target.checked)} /> {t('ar.withBalance')}
        </label>
      </div>
      <div className="overflow-x-auto rounded border border-line bg-surface">
        {list.isPending ? (
          <div className="p-4"><Spinner label={t('common.loading')} /></div>
        ) : rows.length === 0 ? (
          <p className="m-0 p-6 text-center text-muted">{t('ar.empty')}</p>
        ) : (
          <table className="w-full min-w-[900px] border-collapse">
            <thead>
              <tr className="bg-raised text-left text-muted">
                <th className={th}>{t('ar.account')}</th>
                <th className={th}>{t('ar.company')}</th>
                <th className={clsx(th, 'text-right')}>{t('ar.limit')}</th>
                <th className={clsx(th, 'text-right')}>{t('ar.outstanding')}</th>
                <th className={clsx(th, 'text-right')}>{t('ar.overdue')}</th>
                <th className={clsx(th, 'text-right')}>{t('ar.unapplied')}</th>
                <th className={clsx(th, 'text-right')}>{t('ar.balance')}</th>
                <th className={clsx(th, 'text-right')}>{t('ar.available')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id} onClick={() => void navigate({ to: '/h/$code/city-ledger/$id', params: { code: property.code, id: a.id } })} className={clsx('cursor-pointer hover:bg-raised', !a.isActive && 'text-muted')}>
                  <td className={clsx(td, 'h-[38px] font-mono text-xs font-medium')}>{a.code}</td>
                  <td className={td}>
                    <span className="font-medium">{a.company.name}</span>
                    {a.creditHold && <span className="ml-1.5 rounded-sm bg-danger-bg px-1 text-[10px] text-danger">{t('ar.hold')}</span>}
                    <span className="ml-1.5 text-xs text-muted">{t('ar.terms', { n: a.termDays })}</span>
                  </td>
                  <td className={clsx(td, 'num text-right text-fg-2')}>{a.creditLimit === null ? t('ar.noLimit') : money(a.creditLimit)}</td>
                  <td className={clsx(td, 'num text-right')}>{money(a.outstanding)}</td>
                  <td className={clsx(td, 'num text-right', Number(a.overdue) > 0 && 'font-medium text-danger')}>{money(a.overdue)}</td>
                  <td className={clsx(td, 'num text-right text-fg-2')}>{money(a.unapplied)}</td>
                  <td className={clsx(td, 'num text-right font-semibold')}>{money(a.balance)}</td>
                  <td className={clsx(td, 'num text-right', a.available !== null && Number(a.available) < 0 && 'text-danger')}>{a.available === null ? '—' : money(a.available)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="num font-semibold">
                <td className="px-3 py-2" colSpan={3}>{t('ar.total')}</td>
                <td className="px-3 py-2 text-right">{money(sum('outstanding'))}</td>
                <td className="px-3 py-2 text-right">{money(sum('overdue'))}</td>
                <td className="px-3 py-2 text-right">{money(sum('unapplied'))}</td>
                <td className="px-3 py-2 text-right">{money(sum('balance'))}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        )}
      </div>
    </div>
  );
}

// ---------- Detail akun ----------
type Tab = 'invoices' | 'payments' | 'statement';
type DialogKind = 'receive' | { allocate: string } | { void: { id: string; number: string } } | { creditNote: ArInvoiceSummary } | { invoice: string } | null;

export function CityLedgerAccountPage() {
  const { t } = useTranslation();
  const property = usePropertyFromRoute();
  const { id } = useParams({ strict: false }) as { id: string };
  const account = useArAccount(property.id, id);
  const [tab, setTab] = useState<Tab>('invoices');
  const [dialog, setDialog] = useState<DialogKind>(null);
  const close = () => setDialog(null);
  if (account.isError) return <p className="p-6 text-muted">{errText(account.error, t('errors.generic'))}</p>;
  if (!account.data) return <div className="p-6"><Spinner label={t('common.loading')} /></div>;
  const a = account.data;
  const canReceive = can(property, 'city_ledger:create') && a.isActive;

  const stat = (label: string, value: string | null, tone?: string) => (
    <div className="flex min-w-[130px] flex-col gap-0.5 rounded border border-line bg-surface px-3 py-2">
      <span className="text-xs text-muted">{label}</span>
      <span className={clsx('num text-base font-semibold', tone)}>{value === null ? t('ar.noLimit') : money(value)}</span>
    </div>
  );

  return (
    <div className="flex flex-col gap-4 px-6 pt-5 pb-7">
      <div className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <div className="flex flex-col gap-1">
          <Link to="/h/$code/city-ledger" params={{ code: property.code }} className="flex items-center gap-1 text-xs text-muted no-underline hover:text-fg">
            <ArrowLeft size={12} /> {t('ar.back')}
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">{a.company.name}</h1>
            <span className="font-mono text-xs text-muted">{a.code}</span>
            {a.creditHold && <span className="rounded-sm bg-danger-bg px-1.5 text-xs text-danger">{t('ar.hold')}</span>}
          </div>
          <span className="text-xs text-muted">{t(`co.type_.${a.company.type}`)} · {t('ar.terms', { n: a.termDays })}</span>
        </div>
        {canReceive && (
          <Button variant="primary" onClick={() => setDialog('receive')}>
            <HandCoins size={14} /> {t('ar.receive')}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap gap-2.5 print:hidden">
        {stat(t('ar.balance'), a.balance)}
        {stat(t('ar.outstanding'), a.outstanding)}
        {stat(t('ar.overdue'), a.overdue, Number(a.overdue) > 0 ? 'text-danger' : undefined)}
        {stat(t('ar.unapplied'), a.unapplied)}
        {stat(t('ar.limit'), a.creditLimit)}
        {a.available !== null && stat(t('ar.available'), a.available, Number(a.available) < 0 ? 'text-danger' : undefined)}
      </div>

      <div className="flex flex-col rounded border border-line bg-surface print:border-0">
        <div role="tablist" className="flex gap-0.5 border-b border-line px-3 pt-2 print:hidden">
          {(['invoices', 'payments', 'statement'] as Tab[]).map((k) => (
            <button
              key={k}
              role="tab"
              type="button"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={clsx('-mb-px cursor-pointer border-b-2 px-3 py-2 transition-colors', tab === k ? 'border-accent font-medium text-fg' : 'border-transparent text-muted hover:text-fg')}
            >
              {t(`ar.tabs.${k}`)}
            </button>
          ))}
        </div>
        {tab === 'invoices' && <Invoices property={property} account={a} onOpen={(i) => setDialog({ invoice: i })} onCreditNote={(i) => setDialog({ creditNote: i })} />}
        {tab === 'payments' && <Payments property={property} account={a} onAllocate={(p) => setDialog({ allocate: p })} onVoid={(p) => setDialog({ void: p })} />}
        {tab === 'statement' && <Statement property={property} account={a} />}
      </div>

      {dialog === 'receive' && <ReceiveDialog property={property} account={a} onClose={close} />}
      {dialog && typeof dialog === 'object' && 'allocate' in dialog && <AllocateDialog property={property} account={a} paymentId={dialog.allocate} onClose={close} />}
      {dialog && typeof dialog === 'object' && 'void' in dialog && <VoidPaymentDialog property={property} payment={dialog.void} onClose={close} />}
      {dialog && typeof dialog === 'object' && 'creditNote' in dialog && <CreditNoteDialog property={property} invoice={dialog.creditNote} onClose={close} />}
      {dialog && typeof dialog === 'object' && 'invoice' in dialog && <InvoiceDialog property={property} invoiceId={dialog.invoice} onClose={close} />}
    </div>
  );
}

function Invoices({ property, account, onOpen, onCreditNote }: { property: AccessibleProperty; account: ArAccount; onOpen: (id: string) => void; onCreditNote: (i: ArInvoiceSummary) => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const [all, setAll] = useState(false);
  const list = useArInvoices(property.id, account.id, all ? undefined : 'OPEN');
  const canAdjust = can(property, 'city_ledger:update');
  const items = list.data?.items ?? [];
  return (
    <div className="flex flex-col">
      <label className="flex items-center gap-2 px-4 py-2 text-fg-2">
        <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> {t('ar.showAll')}
      </label>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] border-collapse">
          <thead>
            <tr className="text-left text-muted">
              <th className={th}>{t('ar.invoice')}</th>
              <th className={th}>{t('ar.date')}</th>
              <th className={th}>{t('ar.due')}</th>
              <th className={th}>{t('ar.description')}</th>
              <th className={clsx(th, 'text-right')}>{t('ar.amount')}</th>
              <th className={clsx(th, 'text-right')}>{t('ar.open')}</th>
              <th className={th}>{t('ar.status')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {list.isPending && <tr><td colSpan={8} className="p-4"><Spinner label={t('common.loading')} /></td></tr>}
            {!list.isPending && items.length === 0 && <tr><td colSpan={8} className="px-4 py-6 text-center text-muted">{t('ar.noInvoices')}</td></tr>}
            {items.map((i) => (
              <tr key={i.id} className={clsx('group', i.status === 'VOID' && 'text-muted')}>
                <td className={clsx(td, 'h-[36px]')}>
                  <button type="button" onClick={() => onOpen(i.id)} className="cursor-pointer font-mono text-xs font-medium text-fg hover:underline">{i.number}</button>
                </td>
                <td className={clsx(td, 'num')}>{formatDate(i.invoiceDate, lang, false)}</td>
                <td className={clsx(td, 'num', i.daysOverdue > 0 && 'text-danger')}>
                  {formatDate(i.dueDate, lang, false)}
                  {i.daysOverdue > 0 && <span className="ml-1.5 text-xs">{t('ar.days', { n: i.daysOverdue })}</span>}
                </td>
                <td className={td}>{i.description}</td>
                <td className={clsx(td, 'num text-right')}>{money(i.amount)}</td>
                <td className={clsx(td, 'num text-right font-medium')}>{money(i.openAmount)}</td>
                <td className={td}><span className={clsx('rounded-sm px-2 py-0.5 text-xs', INVOICE_CHIP[i.status])}>{t(`ar.status_.${i.status}`)}</span></td>
                <td className={clsx(td, 'text-right')}>
                  {canAdjust && i.status === 'OPEN' && (
                    <button type="button" onClick={() => onCreditNote(i)} className="cursor-pointer rounded px-1.5 py-0.5 text-xs text-accent opacity-0 transition-opacity group-hover:opacity-100 hover:bg-raised focus:opacity-100">
                      {t('ar.creditNote')}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Payments({ property, account, onAllocate, onVoid }: { property: AccessibleProperty; account: ArAccount; onAllocate: (id: string) => void; onVoid: (p: { id: string; number: string }) => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const list = useArPayments(property.id, account.id);
  const canAllocate = can(property, 'city_ledger:create');
  const canVoid = can(property, 'city_ledger:approve');
  const items = list.data?.items ?? [];
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[860px] border-collapse">
        <thead>
          <tr className="text-left text-muted">
            <th className={th}>{t('ar.paymentNumber')}</th>
            <th className={th}>{t('ar.date')}</th>
            <th className={th}>{t('ar.method')}</th>
            <th className={th}>{t('ar.reference')}</th>
            <th className={clsx(th, 'text-right')}>{t('ar.amount')}</th>
            <th className={clsx(th, 'text-right')}>{t('ar.unapplied')}</th>
            <th className={th}>{t('ar.by')}</th>
            <th className={th} />
          </tr>
        </thead>
        <tbody>
          {list.isPending && <tr><td colSpan={8} className="p-4"><Spinner label={t('common.loading')} /></td></tr>}
          {!list.isPending && items.length === 0 && <tr><td colSpan={8} className="px-4 py-6 text-center text-muted">{t('ar.noPayments')}</td></tr>}
          {items.map((p) => (
            <tr key={p.id} className={clsx('group', p.voided && 'text-muted')}>
              <td className={clsx(td, 'h-[36px] font-mono text-xs font-medium')}>
                <span className={clsx(p.voided && 'line-through')}>{p.number}</span>
                {p.voided && <span className="ml-1.5 rounded-sm bg-danger-bg px-1 font-sans text-[10px] text-danger">{t('ar.voided')}</span>}
              </td>
              <td className={clsx(td, 'num')}>{formatDate(p.paymentDate, lang, false)}</td>
              <td className={clsx(td, 'font-mono text-xs')}>{p.transactionCode}</td>
              <td className={td}>{p.reference ?? p.note ?? ''}{p.voidReason && <span className="ml-1 text-xs text-danger">· {p.voidReason}</span>}</td>
              <td className={clsx(td, 'num text-right')}>{money(p.amount)}</td>
              <td className={clsx(td, 'num text-right', Number(p.unappliedAmount) > 0 && 'font-medium')}>{money(p.unappliedAmount)}</td>
              <td className={clsx(td, 'text-xs text-muted')}>{p.createdBy}</td>
              <td className={clsx(td, 'text-right whitespace-nowrap')}>
                {!p.voided && canAllocate && Number(p.unappliedAmount) > 0 && (
                  <button type="button" onClick={() => onAllocate(p.id)} className="cursor-pointer rounded px-1.5 py-0.5 text-xs text-accent hover:bg-raised">{t('ar.allocate')}</button>
                )}
                {!p.voided && canVoid && (
                  <button type="button" onClick={() => onVoid({ id: p.id, number: p.number })} className="ml-1 cursor-pointer rounded px-1.5 py-0.5 text-xs text-danger opacity-0 transition-opacity group-hover:opacity-100 hover:bg-danger-bg focus:opacity-100">
                    {t('ar.voidPayment')}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Statement({ property, account }: { property: AccessibleProperty; account: ArAccount }) {
  const { t } = useTranslation();
  const lang = useLang();
  const bd = useBusinessDate(property.id).data?.businessDate;
  const defaultTo = bd ?? new Date().toISOString().slice(0, 10);
  const [from, setFrom] = useState(`${defaultTo.slice(0, 8)}01`);
  const [to, setTo] = useState(defaultTo);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && to >= from;
  const st = useArStatement(property.id, account.id, from, to, valid);
  const s = st.data;
  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <Field label={t('ar.from')} htmlFor="st-from"><Input id="st-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label={t('ar.to')} htmlFor="st-to"><Input id="st-to" type="date" value={to} max={addDays(defaultTo, 366)} onChange={(e) => setTo(e.target.value)} /></Field>
        <Button onClick={() => window.print()} disabled={!s}><Printer size={14} /> {t('ar.print')}</Button>
      </div>
      {st.isError && <ErrorBox error={errText(st.error, t('errors.generic'))} />}
      {s && (
        <div className="flex flex-col gap-2">
          <div className="hidden flex-col gap-0.5 print:flex">
            <span className="text-lg font-semibold">{t('ar.statementTitle')}</span>
            <span className="font-medium">{s.account.company.name} · {s.account.code}</span>
            {s.account.billingAddress && <span className="text-fg-2">{s.account.billingAddress}</span>}
            <span className="num text-fg-2">{formatDate(s.from, lang, false)} – {formatDate(s.to, lang, false)}</span>
          </div>
          <table className="w-full border-collapse">
            <thead>
              <tr className="text-left text-muted">
                <th className={th}>{t('ar.date')}</th>
                <th className={th}>{t('ar.invoice')}</th>
                <th className={th}>{t('ar.description')}</th>
                <th className={th}>{t('ar.due')}</th>
                <th className={clsx(th, 'text-right')}>{t('ar.debit')}</th>
                <th className={clsx(th, 'text-right')}>{t('ar.credit')}</th>
                <th className={clsx(th, 'text-right')}>{t('ar.balance')}</th>
              </tr>
            </thead>
            <tbody>
              <tr className="text-fg-2">
                <td className={clsx(td, 'h-[34px]')} colSpan={6}>{t('ar.opening')}</td>
                <td className={clsx(td, 'num text-right font-medium')}>{money(s.opening)}</td>
              </tr>
              {s.rows.length === 0 && <tr><td colSpan={7} className="px-3 py-4 text-center text-muted">{t('ar.statementEmpty')}</td></tr>}
              {s.rows.map((r, i) => (
                <tr key={`${r.number}-${r.kind}-${i}`}>
                  <td className={clsx(td, 'num h-[34px]')}>{formatDate(r.date, lang, false)}</td>
                  <td className={td}>
                    <span className="font-mono text-xs">{r.number}</span>
                    <span className="ml-1.5 text-xs text-muted">{t(`ar.kind_.${r.kind}`)}</span>
                  </td>
                  <td className={td}>{r.description}</td>
                  <td className={clsx(td, 'num')}>{r.dueDate ? formatDate(r.dueDate, lang, false) : ''}</td>
                  <td className={clsx(td, 'num text-right')}>{Number(r.debit) ? money(r.debit) : ''}</td>
                  <td className={clsx(td, 'num text-right')}>{Number(r.credit) ? money(r.credit) : ''}</td>
                  <td className={clsx(td, 'num text-right')}>{money(r.balance)}</td>
                </tr>
              ))}
              <tr className="font-semibold">
                <td className="px-3 py-2" colSpan={6}>{t('ar.closing')}</td>
                <td className="num px-3 py-2 text-right">Rp {money(s.closing)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------- Dialog ----------
function AllocationTable({ invoices, values, onChange }: { invoices: ArInvoiceSummary[]; values: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  if (!invoices.length) return <p className="m-0 text-muted">{t('ar.noInvoices')}</p>;
  return (
    <table className="w-full border-collapse">
      <thead>
        <tr className="text-left text-xs text-muted">
          <th className="border-b border-line-soft py-1 font-medium">{t('ar.invoice')}</th>
          <th className="border-b border-line-soft py-1 font-medium">{t('ar.due')}</th>
          <th className="border-b border-line-soft py-1 text-right font-medium">{t('ar.open')}</th>
          <th className="w-[140px] border-b border-line-soft py-1 text-right font-medium">{t('ar.allocated')}</th>
        </tr>
      </thead>
      <tbody>
        {invoices.map((i) => {
          const v = values[i.id] ?? '';
          const parsed = v ? parseMoney(v) : '0';
          const bad = !parsed || Number(parsed) > Number(i.openAmount);
          return (
            <tr key={i.id}>
              <td className="border-b border-line-soft py-1 font-mono text-xs">{i.number}</td>
              <td className={clsx('num border-b border-line-soft py-1', i.daysOverdue > 0 && 'text-danger')}>{formatDate(i.dueDate, lang, false)}</td>
              <td className="num border-b border-line-soft py-1 text-right">{money(i.openAmount)}</td>
              <td className="border-b border-line-soft py-1 pl-2">
                <Input
                  aria-label={`${t('ar.allocated')} ${i.number}`}
                  inputMode="numeric"
                  className="num h-7 w-full text-right"
                  value={v}
                  invalid={Boolean(v) && bad}
                  onChange={(e) => onChange({ ...values, [i.id]: e.target.value })}
                />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Alokasi yang diisi → daftar untuk API, atau null bila ada yang tidak valid */
function allocationsOf(invoices: ArInvoiceSummary[], values: Record<string, string>) {
  const out: { invoiceId: string; amount: string }[] = [];
  for (const i of invoices) {
    const v = values[i.id]?.trim();
    if (!v) continue;
    const parsed = parseMoney(v);
    if (!parsed || Number(parsed) > Number(i.openAmount)) return null;
    if (Number(parsed) > 0) out.push({ invoiceId: i.id, amount: parsed });
  }
  return out;
}

function ReceiveDialog({ property, account, onClose }: { property: AccessibleProperty; account: ArAccount; onClose: () => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const toast = useToast();
  const invalidate = useInvalidateAr();
  const codes = (useAllCodes(property.id).data ?? []).filter((c) => c.group === 'AR_PAYMENT');
  const shift = useCurrentShift(property.id, can(property, 'cashier_shift:read'));
  const open = useArInvoices(property.id, account.id, 'OPEN').data?.items ?? [];
  const [codeId, setCodeId] = useState('');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const selected = codeId || codes[0]?.id || '';
  const code = codes.find((c) => c.id === selected);
  const parsed = parseMoney(amount);
  const allocations = allocationsOf(open, values);
  const allocated = (allocations ?? []).reduce((s, a) => s + Number(a.amount), 0);
  const over = parsed ? allocated > Number(parsed) + 0.001 : false;
  const save = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/api/v1/ar/payments', {
          params: { header: ph(property.id) },
          body: { arAccountId: account.id, transactionCodeId: selected, amount: parsed!, reference: reference.trim() || null, allocations: allocations ?? [] },
        }),
      ),
    onSuccess: (p) => {
      toast({ title: t('ar.receiveOk', { number: p.number }), kind: 'ok' });
      invalidate();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={t('ar.receiveTitle', { company: account.company.name })}
      width={600}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!selected || !parsed || Number(parsed) <= 0 || !allocations || over || save.isPending} onClick={() => save.mutate()}>{t('ar.receive')}</Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('ar.method')} htmlFor="rc-code">
          <Select id="rc-code" value={selected} onChange={(e) => setCodeId(e.target.value)}>
            {codes.map((c) => <option key={c.id} value={c.id}>{c.code} · {textOf(c.name as { id: string }, lang)}</option>)}
          </Select>
        </Field>
        <Field label={t('ar.amount')} htmlFor="rc-amount" hint={`${t('ar.outstanding')}: ${money(account.outstanding)}`}>
          <Input id="rc-amount" inputMode="numeric" className="num text-base" value={amount} invalid={Boolean(amount) && !parsed} onChange={(e) => setAmount(e.target.value)} />
        </Field>
      </div>
      {code?.isCash && shift.data === null && <div className="rounded border border-warn-line bg-warn-bg px-3 py-2 text-warn-fg">{t('ar.noShiftCash')}</div>}
      <Field label={t('ar.reference')} htmlFor="rc-ref"><Input id="rc-ref" value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
      <div className="flex items-center justify-between">
        <span className="font-medium">{t('ar.allocation')}</span>
        <Button size="md" variant="ghost" disabled={!parsed} onClick={() => setValues(autoAllocate(open, Number(parsed)))}>{t('ar.allocateAuto')}</Button>
      </div>
      <AllocationTable invoices={open} values={values} onChange={setValues} />
      <p className={clsx('num m-0 text-right text-xs', over ? 'text-danger' : 'text-muted')}>
        {t('ar.allocated')}: {money(allocated)} · {t('ar.remaining')}: {money(Math.max(Number(parsed ?? 0) - allocated, 0))}
      </p>
      <ErrorBox error={error} />
    </Dialog>
  );
}

function AllocateDialog({ property, account, paymentId, onClose }: { property: AccessibleProperty; account: ArAccount; paymentId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const invalidate = useInvalidateAr();
  const payments = useArPayments(property.id, account.id).data?.items ?? [];
  const p = payments.find((x) => x.id === paymentId);
  const open = useArInvoices(property.id, account.id, 'OPEN').data?.items ?? [];
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const remaining = Number(p?.unappliedAmount ?? 0);
  const allocations = allocationsOf(open, values);
  const allocated = (allocations ?? []).reduce((s, a) => s + Number(a.amount), 0);
  const save = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/ar/payments/{id}/allocations', { params: { header: ph(property.id), path: { id: paymentId } }, body: { allocations: allocations! } })),
    onSuccess: () => {
      toast({ title: t('ar.allocateOk'), kind: 'ok' });
      invalidate();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={t('ar.allocateTitle', { number: p?.number ?? '', amount: money(remaining) })}
      width={560}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!allocations?.length || allocated > remaining + 0.001 || save.isPending} onClick={() => save.mutate()}>{t('ar.allocate')}</Button>
        </>
      }
    >
      <div className="flex justify-end">
        <Button variant="ghost" onClick={() => setValues(autoAllocate(open, remaining))}>{t('ar.allocateAuto')}</Button>
      </div>
      <AllocationTable invoices={open} values={values} onChange={setValues} />
      <p className={clsx('num m-0 text-right text-xs', allocated > remaining + 0.001 ? 'text-danger' : 'text-muted')}>
        {t('ar.allocated')}: {money(allocated)} / {money(remaining)}
      </p>
      <ErrorBox error={error} />
    </Dialog>
  );
}

function VoidPaymentDialog({ property, payment, onClose }: { property: AccessibleProperty; payment: { id: string; number: string }; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const invalidate = useInvalidateAr();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/ar/payments/{id}/void', { params: { header: ph(property.id), path: { id: payment.id } }, body: { reason: reason.trim() } })),
    onSuccess: (p) => {
      toast({ title: t('ar.voidOk', { number: p.number }), kind: 'ok' });
      invalidate();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={t('ar.voidTitle', { number: payment.number })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="danger" disabled={reason.trim().length < 3 || save.isPending} onClick={() => save.mutate()}>{t('ar.voidPayment')}</Button>
        </>
      }
    >
      <p className="m-0 text-fg-2">{t('ar.voidHint')}</p>
      <Field label={t('ar.voidReason')} htmlFor="vp-reason"><Input id="vp-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <ErrorBox error={error} />
    </Dialog>
  );
}

function CreditNoteDialog({ property, invoice, onClose }: { property: AccessibleProperty; invoice: ArInvoiceSummary; onClose: () => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const toast = useToast();
  const invalidate = useInvalidateAr();
  const codes = (useAllCodes(property.id).data ?? []).filter((c) => c.group === 'AR_ADJUSTMENT');
  const [codeId, setCodeId] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const selected = codeId || codes[0]?.id || '';
  const parsed = parseMoney(amount);
  const over = parsed ? Number(parsed) > Number(invoice.openAmount) : false;
  const save = useMutation({
    mutationFn: async () =>
      unwrap(await api.POST('/api/v1/ar/credit-notes', { params: { header: ph(property.id) }, body: { invoiceId: invoice.id, transactionCodeId: selected, amount: parsed!, reason: reason.trim() } })),
    onSuccess: (n) => {
      toast({ title: t('ar.creditNoteOk', { number: n.number }), kind: 'ok' });
      invalidate();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={t('ar.creditNoteTitle', { number: invoice.number })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!selected || !parsed || Number(parsed) <= 0 || over || reason.trim().length < 3 || save.isPending} onClick={() => save.mutate()}>{t('ar.creditNote')}</Button>
        </>
      }
    >
      <p className="m-0 text-fg-2">{t('ar.creditNoteHint')}</p>
      <Field label={t('ar.code')} htmlFor="cn-code">
        <Select id="cn-code" value={selected} onChange={(e) => setCodeId(e.target.value)}>
          {codes.map((c) => <option key={c.id} value={c.id}>{c.code} · {textOf(c.name as { id: string }, lang)}</option>)}
        </Select>
      </Field>
      <Field label={t('ar.amount')} htmlFor="cn-amount" hint={`${t('ar.open')}: ${money(invoice.openAmount)}`}>
        <Input id="cn-amount" inputMode="numeric" className="num text-base" value={amount} invalid={(Boolean(amount) && !parsed) || over} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      <Field label={t('ar.reason')} htmlFor="cn-reason"><Input id="cn-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <ErrorBox error={error} />
    </Dialog>
  );
}

function InvoiceDialog({ property, invoiceId, onClose }: { property: AccessibleProperty; invoiceId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const inv = useArInvoice(property.id, invoiceId);
  const i = inv.data;
  return (
    <Dialog title={t('ar.invoiceTitle', { number: i?.number ?? '' })} width={620} onClose={onClose} footer={<Button onClick={onClose}>{t('common.close')}</Button>}>
      {!i ? (
        <Spinner label={t('common.loading')} />
      ) : (
        <>
          <dl className="num m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted">{t('ar.company')}</dt>
            <dd className="m-0">{i.account.companyName}</dd>
            <dt className="text-muted">{t('ar.folio')}</dt>
            <dd className="m-0">{i.folio ? `${i.folio.number} · ${i.folio.name}` : '—'}</dd>
            <dt className="text-muted">{t('ar.date')}</dt>
            <dd className="m-0">{formatDate(i.invoiceDate, lang, false)} · {t('ar.due')} {formatDate(i.dueDate, lang, false)}</dd>
            <dt className="text-muted">{t('ar.status')}</dt>
            <dd className="m-0">{t(`ar.status_.${i.status}`)} · {t('ar.open')} Rp {money(i.openAmount)}</dd>
          </dl>
          <section className="flex flex-col gap-1">
            <h3 className="m-0 text-xs font-semibold text-muted uppercase">{t('ar.folioLines')}</h3>
            <table className="w-full border-collapse">
              <tbody>
                {i.folioLines.map((l, n) => (
                  <tr key={n}>
                    <td className="num border-b border-line-soft py-1 pr-2 whitespace-nowrap">{formatDate(l.businessDate, lang, false)}</td>
                    <td className="border-b border-line-soft py-1 pr-2 font-mono text-xs">{l.code}</td>
                    <td className="border-b border-line-soft py-1">{l.description}</td>
                    <td className="num border-b border-line-soft py-1 text-right">{money(l.amount)}</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td colSpan={3} className="py-1">{t('ar.amount')}</td>
                  <td className="num py-1 text-right">{money(i.amount)}</td>
                </tr>
              </tbody>
            </table>
          </section>
          <section className="flex flex-col gap-1">
            <h3 className="m-0 text-xs font-semibold text-muted uppercase">{t('ar.settlements')}</h3>
            {i.settlements.length === 0 && <p className="m-0 text-muted">{t('ar.noSettlements')}</p>}
            {i.settlements.map((s) => (
              <div key={`${s.kind}-${s.id}`} className={clsx('num flex justify-between gap-3', s.voided && 'text-muted line-through')}>
                <span>
                  <span className="font-mono text-xs">{s.number}</span> <span className="text-xs text-muted">{t(`ar.kind_.${s.kind}`)} · {formatDate(s.date, lang, false)}</span>
                </span>
                <span>{money(s.amount)}</span>
              </div>
            ))}
          </section>
        </>
      )}
    </Dialog>
  );
}

// ---------- Aging ----------
export function AgingPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const property = usePropertyFromRoute();
  const navigate = useNavigate();
  const aging = useArAging(property.id);
  const cols = ['current', 'd1to30', 'd31to60', 'd61to90', 'over90'] as const;
  const data = aging.data;
  const max = Math.max(1, ...cols.map((c) => Number(data?.totals[c] ?? 0)));
  return (
    <div className="flex flex-col gap-3.5 px-6 pt-5 pb-7">
      <PageHeader breadcrumb={t('ar.agingBreadcrumb')} title={t('ar.agingTitle')}>
        <span className="text-muted">{data ? t('ar.asOf', { date: formatDate(data.asOf, lang) }) : ''}</span>
      </PageHeader>
      {data && (
        <div className="flex flex-wrap gap-2.5">
          {cols.map((c) => (
            <div key={c} className="flex min-w-[150px] flex-1 flex-col gap-1 rounded border border-line bg-surface px-3 py-2">
              <span className="text-xs text-muted">{t(`ar.${c}`)}</span>
              <span className={clsx('num text-base font-semibold', c !== 'current' && Number(data.totals[c]) > 0 && 'text-danger')}>{money(data.totals[c])}</span>
              <span className="h-1 rounded-sm bg-raised">
                <span className={clsx('block h-1 rounded-sm', c === 'current' ? 'bg-accent' : 'bg-danger')} style={{ width: `${(Number(data.totals[c]) / max) * 100}%` }} />
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="overflow-x-auto rounded border border-line bg-surface">
        {aging.isPending ? (
          <div className="p-4"><Spinner label={t('common.loading')} /></div>
        ) : !data || data.rows.length === 0 ? (
          <p className="m-0 p-6 text-center text-muted">{t('ar.agingEmpty')}</p>
        ) : (
          <table className="w-full min-w-[900px] border-collapse">
            <thead>
              <tr className="bg-raised text-left text-muted">
                <th className={th}>{t('ar.company')}</th>
                {cols.map((c) => <th key={c} className={clsx(th, 'text-right')}>{t(`ar.${c}`)}</th>)}
                <th className={clsx(th, 'text-right')}>{t('ar.unapplied')}</th>
                <th className={clsx(th, 'text-right')}>{t('ar.balance')}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.account.id} onClick={() => void navigate({ to: '/h/$code/city-ledger/$id', params: { code: property.code, id: r.account.id } })} className="cursor-pointer hover:bg-raised">
                  <td className={clsx(td, 'h-[38px]')}>
                    <span className="font-medium">{r.account.companyName}</span> <span className="font-mono text-xs text-muted">{r.account.code}</span>
                  </td>
                  {cols.map((c) => <td key={c} className={clsx(td, 'num text-right', c !== 'current' && Number(r[c]) > 0 && 'text-danger')}>{Number(r[c]) ? money(r[c]) : ''}</td>)}
                  <td className={clsx(td, 'num text-right text-fg-2')}>{Number(r.unapplied) ? money(r.unapplied) : ''}</td>
                  <td className={clsx(td, 'num text-right font-semibold')}>{money(r.balance)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="num font-semibold">
                <td className="px-3 py-2">{t('ar.total')}</td>
                {cols.map((c) => <td key={c} className="px-3 py-2 text-right">{money(data.totals[c])}</td>)}
                <td className="px-3 py-2 text-right">{money(data.totals.unapplied)}</td>
                <td className="px-3 py-2 text-right">{money(data.totals.balance)}</td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>
    </div>
  );
}
