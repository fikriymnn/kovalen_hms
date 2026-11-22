/**
 * Kamar menginap: folio (tagihan, pembayaran, void, pindah), pindah kamar, ubah tanggal keluar, check-out.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { clsx } from 'clsx';
import { ArrowLeft, ArrowRightLeft, BedDouble, CalendarClock, CreditCard, HandCoins, LogOut, Plus, Receipt, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, isApiError, unwrap } from '../../api/client';
import { can, type AccessibleProperty } from '../../auth/AuthProvider';
import { useToast } from '../../components/Toaster';
import { Button, Dialog, Field, Input, Select, Spinner } from '../../components/ui';
import { useAllCodes, useCurrentShift, useFolio, useFolios, type Folio, type FolioLine } from '../../lib/frontdesk';
import { usePropertyFromRoute } from '../../lib/property';
import { formatDate, ph, useBusinessDate, useRooms } from '../../lib/queries';
import { addDays, money, parseMoney, textOf, useReservation, type Reservation } from '../../lib/reservations';
import { StatusChip } from '../reservations/ReservationsPage';

type Line = Reservation['rooms'][number];
type DialogKind = 'charge' | 'payment' | 'refund' | 'newFolio' | 'move' | 'departure' | 'checkout' | { void: FolioLine } | { transfer: FolioLine } | null;

const CHARGE_GROUPS = new Set(['ROOM', 'FNB', 'OTHER_REVENUE', 'PAID_OUT']);

function useRefresh(reservationId: string) {
  const queryClient = useQueryClient();
  return () => {
    for (const k of [['reservation', reservationId], ['folios'], ['folio'], ['stays'], ['rooms'], ['cashier-shift'], ['reservations'], ['availability']]) {
      void queryClient.invalidateQueries({ queryKey: k });
    }
  };
}

const errText = (e: unknown, fallback: string) => (isApiError(e) ? e.message : fallback);

export function StayPage() {
  const { t } = useTranslation();
  const property = usePropertyFromRoute();
  const { id, lineId } = useParams({ strict: false }) as { id: string; lineId: string };
  const rsv = useReservation(property.id, id);
  const line = rsv.data?.rooms.find((l) => l.id === lineId);
  if (rsv.isError) return <p className="p-6 text-muted">{errText(rsv.error, t('errors.generic'))}</p>;
  if (!rsv.data || !line) return <div className="p-6"><Spinner label={t('common.loading')} /></div>;
  return <Stay property={property} r={rsv.data} line={line} />;
}

function Stay({ property, r, line }: { property: AccessibleProperty; r: Reservation; line: Line }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const folios = useFolios(property.id, line.id);
  const [selected, setSelected] = useState<string | null>(null);
  const folioId = selected ?? folios.data?.[0]?.id ?? null;
  const folio = useFolio(property.id, folioId);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const inHouse = line.status === 'CHECKED_IN';
  const canStay = can(property, 'stay:update') && inHouse;
  const canPost = can(property, 'folio:create');
  const canFix = can(property, 'folio:update');
  const totalBalance = (folios.data ?? []).reduce((s, f) => s + Number(f.balance), 0);
  const close = () => setDialog(null);

  return (
    <div className="flex flex-col gap-4 px-6 pt-5 pb-7">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Link to="/h/$code/reservations/$id" params={{ code: property.code, id: r.id }} className="flex items-center gap-1 text-xs text-muted no-underline hover:text-fg">
            <ArrowLeft size={12} /> {t('stay.back', { number: r.number })}
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">{t('stay.title', { room: line.room?.number ?? '—' })}</h1>
            <StatusChip status={line.status} />
            <span className="text-fg-2">{line.guestName ?? r.guest.fullName}</span>
          </div>
          <span className="num text-xs text-muted">
            {line.roomType.code} · {line.ratePlan.code} · {formatDate(line.arrivalDate, lang)} – {formatDate(line.departureDate, lang)} · {t('rsv.nights', { count: line.nights.length })}
          </span>
        </div>
        {canStay && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setDialog('move')}><BedDouble size={14} /> {t('stay.moveRoom')}</Button>
            <Button onClick={() => setDialog('departure')}><CalendarClock size={14} /> {t('stay.changeDeparture')}</Button>
            <Button variant={totalBalance === 0 ? 'primary' : 'secondary'} onClick={() => setDialog('checkout')}><LogOut size={14} /> {t('stay.checkOut')}</Button>
          </div>
        )}
      </div>

      {!inHouse && line.status !== 'CHECKED_OUT' && <p className="m-0 rounded border border-line bg-raised px-3 py-2 text-fg-2">{t('stay.notInHouse')}</p>}

      <div className="flex flex-col rounded border border-line bg-surface">
        <div className="flex flex-wrap items-center gap-1 border-b border-line px-3 pt-2">
          {(folios.data ?? []).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setSelected(f.id)}
              className={clsx('-mb-px flex cursor-pointer flex-col items-start border-b-2 px-3 py-1.5 text-left transition-colors', folioId === f.id ? 'border-accent' : 'border-transparent hover:bg-raised')}
            >
              <span className="text-xs text-muted">{f.number}</span>
              <span className="flex items-baseline gap-2">
                <span className="font-medium">{f.name}</span>
                <span className={clsx('num text-xs', Number(f.balance) > 0 ? 'text-fg' : 'text-muted')}>{money(f.balance)}</span>
              </span>
            </button>
          ))}
          {canPost && inHouse && (
            <button type="button" onClick={() => setDialog('newFolio')} className="ml-1 flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-accent hover:bg-raised">
              <Plus size={14} /> {t('stay.newFolio')}
            </button>
          )}
          {folio.data && folio.data.status === 'OPEN' && canPost && (
            <span className="mb-1.5 ml-auto flex gap-2">
              {Number(folio.data.totals.balance) < 0 && can(property, 'folio:update') && (
                <Button onClick={() => setDialog('refund')}><HandCoins size={14} /> {t('stay.refund')}</Button>
              )}
              <Button onClick={() => setDialog('charge')}><Receipt size={14} /> {t('stay.charge')}</Button>
              <Button variant="primary" onClick={() => setDialog('payment')}><CreditCard size={14} /> {t('stay.payment')}</Button>
            </span>
          )}
        </div>
        {!folio.data ? (
          <div className="p-4">{folios.data?.length === 0 ? <span className="text-muted">{t('stay.notInHouse')}</span> : <Spinner label={t('common.loading')} />}</div>
        ) : (
          <FolioTable folio={folio.data} canFix={canFix && folio.data.status === 'OPEN'} hasOthers={(folios.data?.length ?? 0) > 1} onVoid={(l) => setDialog({ void: l })} onTransfer={(l) => setDialog({ transfer: l })} />
        )}
      </div>

      {dialog === 'charge' && folio.data && <ChargeDialog property={property} folio={folio.data} reservationId={r.id} onClose={close} />}
      {dialog === 'payment' && folio.data && <PaymentDialog property={property} folio={folio.data} reservationId={r.id} onClose={close} />}
      {dialog === 'refund' && folio.data && <RefundDialog property={property} folio={folio.data} reservationId={r.id} onClose={close} />}
      {dialog === 'newFolio' && <NewFolioDialog property={property} reservationId={r.id} lineId={line.id} onCreated={setSelected} onClose={close} />}
      {dialog === 'move' && <MoveDialog property={property} r={r} line={line} onClose={close} />}
      {dialog === 'departure' && <DepartureDialog property={property} r={r} line={line} onClose={close} />}
      {dialog === 'checkout' && <CheckOutDialog property={property} r={r} line={line} balance={totalBalance} onClose={close} />}
      {dialog && typeof dialog === 'object' && 'void' in dialog && <VoidDialog property={property} reservationId={r.id} line={dialog.void} onClose={close} />}
      {dialog && typeof dialog === 'object' && 'transfer' in dialog && folioId && (
        <TransferDialog property={property} reservationId={r.id} line={dialog.transfer} fromId={folioId} folios={folios.data ?? []} onClose={close} />
      )}
    </div>
  );
}

function FolioTable({ folio, canFix, hasOthers, onVoid, onTransfer }: { folio: Folio; canFix: boolean; hasOthers: boolean; onVoid: (l: FolioLine) => void; onTransfer: (l: FolioLine) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const bal = Number(folio.totals.balance);
  return (
    <div className="flex flex-col">
      {folio.status === 'CLOSED' && (
        <div className="border-b border-line-soft bg-raised px-4 py-2 text-fg-2">{t('stay.closedInvoice', { invoice: folio.invoiceNumber ?? '—' })}</div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse">
          <thead>
            <tr className="text-left text-muted">
              <th className="w-[92px] border-b border-line-soft px-4 py-2 font-medium">{t('stay.date')}</th>
              <th className="w-[80px] border-b border-line-soft px-2 py-2 font-medium">{t('stay.code')}</th>
              <th className="border-b border-line-soft px-2 py-2 font-medium">{t('stay.description')}</th>
              <th className="border-b border-line-soft px-2 py-2 text-right font-medium">{t('stay.tax')}</th>
              <th className="border-b border-line-soft px-2 py-2 text-right font-medium">{t('stay.amount')}</th>
              <th className="w-[150px] border-b border-line-soft px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {folio.lines.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-muted">{t('stay.noLines')}</td>
              </tr>
            )}
            {folio.lines.map((l) => {
              const dead = Boolean(l.voidedBy) || l.transferred;
              const negative = Number(l.amount) < 0;
              const fixable = canFix && !dead && !l.voidOfId;
              return (
                <tr key={l.id} className={clsx('group', (dead || l.voidOfId) && 'text-muted')}>
                  <td className="num h-[36px] border-b border-line-soft px-4">{formatDate(l.businessDate, lang, false).replace(/\s\d{4}$/, '')}</td>
                  <td className="border-b border-line-soft px-2 font-mono text-xs">{l.code}</td>
                  <td className="border-b border-line-soft px-2">
                    <span className={clsx(dead && 'line-through')}>{l.description}</span>
                    {l.reference && <span className="ml-1.5 text-xs text-muted">· {l.reference}</span>}
                    {l.voidedBy && <span className="ml-1.5 rounded-sm bg-danger-bg px-1 text-[10px] text-danger">{t('stay.voided')}</span>}
                    {l.transferred && <span className="ml-1.5 rounded-sm bg-raised px-1 text-[10px]">{t('stay.transferred')}</span>}
                    {l.createdBy && <span className="ml-1.5 text-[11px] text-muted opacity-0 transition-opacity group-hover:opacity-100">{l.createdBy}</span>}
                  </td>
                  <td className="num border-b border-line-soft px-2 text-right text-muted">{Number(l.taxAmount) ? money(l.taxAmount) : ''}</td>
                  <td className={clsx('num border-b border-line-soft px-2 text-right font-medium', negative && !dead && 'text-ok')}>{money(l.amount)}</td>
                  <td className="border-b border-line-soft px-4 text-right">
                    {fixable && (l.kind === 'CHARGE' || l.kind === 'PAYMENT') && !l.code.startsWith('DEPAPP') && (
                      <button type="button" onClick={() => onVoid(l)} className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-xs text-danger opacity-0 transition-opacity group-hover:opacity-100 hover:bg-danger-bg focus:opacity-100">
                        <Undo2 size={12} /> {t('stay.void')}
                      </button>
                    )}
                    {fixable && hasOthers && (l.kind === 'CHARGE' || (l.kind === 'TRANSFER' && !negative)) && (
                      <button type="button" onClick={() => onTransfer(l)} className="ml-1 inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-xs text-accent opacity-0 transition-opacity group-hover:opacity-100 hover:bg-raised focus:opacity-100">
                        <ArrowRightLeft size={12} /> {t('stay.transfer')}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <dl className="num m-0 grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 self-end px-4 py-3">
        <dt className="text-muted">{t('stay.charges')}</dt>
        <dd className="m-0 text-right">{money(folio.totals.charges)}</dd>
        <dt className="text-muted">{t('stay.payments')}</dt>
        <dd className="m-0 text-right">{money(folio.totals.payments)}</dd>
        <dt className="border-t border-line pt-1.5 font-semibold">{t('stay.balance')}</dt>
        <dd className={clsx('m-0 border-t border-line pt-1.5 text-right text-lg font-semibold', bal > 0 ? 'text-fg' : bal < 0 ? 'text-ok' : 'text-muted')}>Rp {money(folio.totals.balance)}</dd>
      </dl>
    </div>
  );
}

// ---------- Dialog ----------
function ErrorBox({ error }: { error: string | null }) {
  return error ? <div role="alert" className="rounded border border-danger-line bg-danger-bg px-3 py-2 text-[#5C1520]">{error}</div> : null;
}

function ChargeDialog({ property, folio, reservationId, onClose }: { property: AccessibleProperty; folio: Folio; reservationId: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const toast = useToast();
  const refresh = useRefresh(reservationId);
  const codes = (useAllCodes(property.id).data ?? []).filter((c) => CHARGE_GROUPS.has(c.group));
  const [codeId, setCodeId] = useState('');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const selected = codeId || codes[0]?.id || '';
  const parsed = parseMoney(amount);
  const save = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/api/v1/folios/{id}/charges', {
          params: { header: ph(property.id), path: { id: folio.id } },
          body: { transactionCodeId: selected, amount: parsed!, ...(description.trim() ? { description: description.trim() } : {}) },
        }),
      ),
    onSuccess: (f) => {
      const last = f.lines.at(-1);
      toast({ title: t('stay.chargeOk', { amount: money(last?.amount) }), kind: 'ok' });
      refresh();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={`${t('stay.chargeTitle')} · ${folio.number}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!selected || !parsed || Number(parsed) <= 0 || save.isPending} onClick={() => save.mutate()}>{t('stay.charge')}</Button>
        </>
      }
    >
      <Field label={t('stay.chargeCode')} htmlFor="ch-code">
        <Select id="ch-code" value={selected} onChange={(e) => setCodeId(e.target.value)}>
          {codes.map((c) => (
            <option key={c.id} value={c.id}>{c.code} · {textOf(c.name as { id: string }, lang)}</option>
          ))}
        </Select>
      </Field>
      <Field label={t('stay.amount')} htmlFor="ch-amount">
        <Input id="ch-amount" inputMode="numeric" className="num text-base" value={amount} invalid={Boolean(amount) && !parsed} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      <Field label={t('stay.description')} htmlFor="ch-desc">
        <Input id="ch-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <p className="m-0 text-xs text-muted">{t('stay.taxNote')}</p>
      <ErrorBox error={error} />
    </Dialog>
  );
}

function PaymentDialog({ property, folio, reservationId, onClose }: { property: AccessibleProperty; folio: Folio; reservationId: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const toast = useToast();
  const refresh = useRefresh(reservationId);
  const shift = useCurrentShift(property.id);
  const codes = (useAllCodes(property.id).data ?? []).filter((c) => c.group === 'PAYMENT');
  const [codeId, setCodeId] = useState('');
  const balance = Number(folio.totals.balance);
  const [amount, setAmount] = useState(balance > 0 ? String(balance) : '');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const selected = codeId || codes[0]?.id || '';
  const parsed = parseMoney(amount);
  const save = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/api/v1/folios/{id}/payments', {
          params: { header: ph(property.id), path: { id: folio.id } },
          body: { transactionCodeId: selected, amount: parsed!, reference: reference.trim() || null },
        }),
      ),
    onSuccess: () => {
      toast({ title: t('stay.paymentOk', { amount: money(parsed) }), kind: 'ok' });
      refresh();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={`${t('stay.paymentTitle')} · ${folio.number}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!selected || !parsed || Number(parsed) <= 0 || save.isPending} onClick={() => save.mutate()}>{t('stay.payment')}</Button>
        </>
      }
    >
      {shift.data === null && (
        <div className="flex items-center justify-between gap-2 rounded border border-warn-line bg-warn-bg px-3 py-2 text-warn-fg">
          <span>{t('stay.noShift')}</span>
          <Link to="/h/$code/cashier" params={{ code: property.code }} className="font-medium text-warn-fg">{t('stay.openShift')}</Link>
        </div>
      )}
      <Field label={t('stay.paymentCode')} htmlFor="pay-code">
        <Select id="pay-code" value={selected} onChange={(e) => setCodeId(e.target.value)}>
          {codes.map((c) => (
            <option key={c.id} value={c.id}>{c.code} · {textOf(c.name as { id: string }, lang)}</option>
          ))}
        </Select>
      </Field>
      <Field label={t('stay.amount')} htmlFor="pay-amount" hint={balance > 0 ? `${t('stay.balance')}: ${money(balance)}` : undefined}>
        <Input id="pay-amount" inputMode="numeric" className="num text-base" value={amount} invalid={Boolean(amount) && !parsed} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      <Field label={t('stay.reference')} htmlFor="pay-ref">
        <Input id="pay-ref" value={reference} onChange={(e) => setReference(e.target.value)} />
      </Field>
      <ErrorBox error={error} />
    </Dialog>
  );
}

function RefundDialog({ property, folio, reservationId, onClose }: { property: AccessibleProperty; folio: Folio; reservationId: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const toast = useToast();
  const refresh = useRefresh(reservationId);
  const shift = useCurrentShift(property.id);
  const codes = (useAllCodes(property.id).data ?? []).filter((c) => c.group === 'PAYMENT');
  const credit = -Number(folio.totals.balance);
  const [codeId, setCodeId] = useState('');
  const [amount, setAmount] = useState(String(credit));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const selected = codeId || codes[0]?.id || '';
  const parsed = parseMoney(amount);
  const save = useMutation({
    mutationFn: async () =>
      unwrap(await api.POST('/api/v1/folios/{id}/refunds', { params: { header: ph(property.id), path: { id: folio.id } }, body: { transactionCodeId: selected, amount: parsed!, reason: reason.trim() } })),
    onSuccess: () => {
      toast({ title: t('stay.refundOk', { amount: money(parsed) }), kind: 'ok' });
      refresh();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={`${t('stay.refundTitle')} · ${folio.number}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!selected || !parsed || Number(parsed) <= 0 || Number(parsed) > credit || reason.trim().length < 3 || save.isPending} onClick={() => save.mutate()}>
            {t('stay.refund')}
          </Button>
        </>
      }
    >
      {shift.data === null && <div className="rounded border border-warn-line bg-warn-bg px-3 py-2 text-warn-fg">{t('stay.noShift')}</div>}
      <Field label={t('stay.paymentCode')} htmlFor="rf-code">
        <Select id="rf-code" value={selected} onChange={(e) => setCodeId(e.target.value)}>
          {codes.map((c) => <option key={c.id} value={c.id}>{c.code} · {textOf(c.name as { id: string }, lang)}</option>)}
        </Select>
      </Field>
      <Field label={t('stay.amount')} htmlFor="rf-amount" hint={`${t('stay.credit')}: ${money(credit)}`}>
        <Input id="rf-amount" inputMode="numeric" className="num text-base" value={amount} invalid={Boolean(amount) && (!parsed || Number(parsed) > credit)} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      <Field label={t('stay.reason')} htmlFor="rf-reason">
        <Input id="rf-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <ErrorBox error={error} />
    </Dialog>
  );
}

function VoidDialog({ property, reservationId, line, onClose }: { property: AccessibleProperty; reservationId: string; line: FolioLine; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh(reservationId);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/folio-lines/{id}/void', { params: { header: ph(property.id), path: { id: line.id } }, body: { reason: reason.trim() } })),
    onSuccess: () => {
      toast({ title: t('stay.voidOk'), kind: 'ok' });
      refresh();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={t('stay.voidTitle', { code: line.code, amount: money(Math.abs(Number(line.amount))) })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="danger" disabled={reason.trim().length < 3 || save.isPending} onClick={() => save.mutate()}>{t('stay.void')}</Button>
        </>
      }
    >
      <p className="m-0 text-fg-2">{line.description}</p>
      <Field label={t('stay.voidReason')} htmlFor="void-reason">
        <Input id="void-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <ErrorBox error={error} />
    </Dialog>
  );
}

function TransferDialog({ property, reservationId, line, fromId, folios, onClose }: { property: AccessibleProperty; reservationId: string; line: FolioLine; fromId: string; folios: { id: string; number: string; name: string; status: string }[]; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh(reservationId);
  const targets = folios.filter((f) => f.id !== fromId && f.status === 'OPEN');
  const [to, setTo] = useState(targets[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/folio-lines/{id}/transfer', { params: { header: ph(property.id), path: { id: line.id } }, body: { toFolioId: to } })),
    onSuccess: () => {
      toast({ title: t('stay.transferOk', { folio: targets.find((f) => f.id === to)?.number ?? '' }), kind: 'ok' });
      refresh();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={t('stay.transferTitle', { code: line.code, amount: money(line.amount) })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!to || save.isPending} onClick={() => save.mutate()}>{t('stay.transfer')}</Button>
        </>
      }
    >
      <Field label={t('stay.toFolio')} htmlFor="tr-to">
        <Select id="tr-to" value={to} onChange={(e) => setTo(e.target.value)}>
          {targets.map((f) => <option key={f.id} value={f.id}>{f.number} · {f.name}</option>)}
        </Select>
      </Field>
      <ErrorBox error={error} />
    </Dialog>
  );
}

function NewFolioDialog({ property, reservationId, lineId, onCreated, onClose }: { property: AccessibleProperty; reservationId: string; lineId: string; onCreated: (id: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh(reservationId);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/folios', { params: { header: ph(property.id) }, body: { reservationRoomId: lineId, name: name.trim() } })),
    onSuccess: (f) => {
      toast({ title: t('stay.newFolioOk', { number: f.number }), kind: 'ok' });
      refresh();
      onCreated(f.id);
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={t('stay.newFolio')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>{t('common.save')}</Button>
        </>
      }
    >
      <Field label={t('stay.newFolioName')} htmlFor="nf-name">
        <Input id="nf-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="PT …" />
      </Field>
      <ErrorBox error={error} />
    </Dialog>
  );
}

function MoveDialog({ property, r, line, onClose }: { property: AccessibleProperty; r: Reservation; line: Line; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh(r.id);
  const rooms = (useRooms(property.id).data ?? [])
    .filter((x) => (x.hkStatus === 'VACANT_CLEAN' || x.hkStatus === 'INSPECTED') && x.id !== line.room?.id)
    .sort((a, b) => Number(b.roomTypeId === line.roomType.id) - Number(a.roomTypeId === line.roomType.id) || a.number.localeCompare(b.number, 'en', { numeric: true }));
  const [roomId, setRoomId] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const target = roomId || rooms[0]?.id || '';
  const save = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/stays/{id}/move', { params: { header: ph(property.id), path: { id: line.id } }, body: { version: r.version, roomId: target, reason: reason.trim() } })),
    onSuccess: () => {
      toast({ title: t('stay.moveOk', { room: rooms.find((x) => x.id === target)?.number ?? '' }), kind: 'ok' });
      refresh();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={t('stay.moveTitle', { room: line.room?.number ?? '' })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!target || reason.trim().length < 3 || save.isPending} onClick={() => save.mutate()}>{t('stay.moveRoom')}</Button>
        </>
      }
    >
      <Field label={t('stay.newRoom')} htmlFor="mv-room">
        <Select id="mv-room" value={target} onChange={(e) => setRoomId(e.target.value)} className="num">
          {rooms.map((x) => <option key={x.id} value={x.id}>{x.number} · {x.roomType.code}</option>)}
        </Select>
      </Field>
      <Field label={t('stay.reason')} htmlFor="mv-reason">
        <Input id="mv-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <ErrorBox error={error} />
    </Dialog>
  );
}

function DepartureDialog({ property, r, line, onClose }: { property: AccessibleProperty; r: Reservation; line: Line; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const toast = useToast();
  const refresh = useRefresh(r.id);
  const bd = useBusinessDate(property.id).data?.businessDate ?? '';
  const [date, setDate] = useState(addDays(line.departureDate, 1));
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/stays/{id}/departure', { params: { header: ph(property.id), path: { id: line.id } }, body: { version: r.version, departureDate: date } })),
    onSuccess: () => {
      toast({ title: t('stay.departureOk', { date: formatDate(date, lang) }), kind: 'ok' });
      refresh();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  const min = bd > line.arrivalDate ? bd : addDays(line.arrivalDate, 1);
  return (
    <Dialog
      title={t('stay.departureTitle')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!date || date === line.departureDate || save.isPending} onClick={() => save.mutate()}>{t('common.save')}</Button>
        </>
      }
    >
      <p className="num m-0 text-fg-2">{formatDate(line.arrivalDate, lang)} → {formatDate(line.departureDate, lang)}</p>
      <Field label={t('stay.newDeparture')} htmlFor="dp-date">
        <Input id="dp-date" type="date" min={min} value={date} onChange={(e) => setDate(e.target.value)} className="num w-[170px]" />
      </Field>
      <ErrorBox error={error} />
    </Dialog>
  );
}

function CheckOutDialog({ property, r, line, balance, onClose }: { property: AccessibleProperty; r: Reservation; line: Line; balance: number; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const toast = useToast();
  const navigate = useNavigate();
  const refresh = useRefresh(r.id);
  const bd = useBusinessDate(property.id).data?.businessDate ?? '';
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/stays/{id}/check-out', { params: { header: ph(property.id), path: { id: line.id } }, body: { version: r.version } })),
    onSuccess: () => {
      toast({ title: t('stay.checkOutOk', { room: line.room?.number ?? '' }), kind: 'ok' });
      refresh();
      onClose();
      void navigate({ to: '/h/$code/front-desk', params: { code: property.code } });
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={t('stay.checkOutTitle', { room: line.room?.number ?? '' })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" data-autofocus disabled={balance !== 0 || save.isPending} onClick={() => save.mutate()}>{t('stay.checkOut')}</Button>
        </>
      }
    >
      {balance !== 0 ? (
        <div className="rounded border border-warn-line bg-warn-bg px-3 py-2 text-warn-fg">{t('stay.checkOutBlocked', { balance: money(balance) })}</div>
      ) : (
        <p className="m-0 text-fg-2">{t('stay.checkOutReady')}</p>
      )}
      {bd && bd < line.departureDate && <p className="m-0 text-xs text-muted">{t('stay.checkOutEarly', { date: formatDate(line.departureDate, lang) })}</p>}
      <ErrorBox error={error} />
    </Dialog>
  );
}
