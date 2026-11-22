import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { clsx } from 'clsx';
import { ArrowLeft, Ban, Check, LogIn, Pencil, Receipt, Wallet } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, isApiError, unwrap } from '../../api/client';
import { can, type AccessibleProperty } from '../../auth/AuthProvider';
import { useToast } from '../../components/Toaster';
import { Button, Dialog, Field, Input, Select, Spinner, Textarea } from '../../components/ui';
import { usePropertyFromRoute } from '../../lib/property';
import { formatDate, ph, useBusinessDate, useRooms } from '../../lib/queries';
import { CheckInDialog } from '../frontdesk/CheckInDialog';
import { money, OPEN_STATUSES, parseMoney, textOf, useReservation, useReservationHistory, useTransactionCodes, type Reservation } from '../../lib/reservations';
import { StatusChip } from './ReservationsPage';

export function ReservationDetailPage() {
  const { t } = useTranslation();
  const property = usePropertyFromRoute();
  const { id } = useParams({ strict: false }) as { id: string };
  const rsv = useReservation(property.id, id);
  if (rsv.isError) return <p className="p-6 text-muted">{isApiError(rsv.error) ? rsv.error.message : t('errors.generic')}</p>;
  if (!rsv.data) return <div className="p-6"><Spinner label={t('common.loading')} /></div>;
  return <Detail property={property} r={rsv.data} />;
}

function useApply(r: Reservation) {
  const queryClient = useQueryClient();
  return (next: Reservation) => {
    queryClient.setQueryData(['reservation', r.id], next);
    void queryClient.invalidateQueries({ queryKey: ['reservations'] });
    void queryClient.invalidateQueries({ queryKey: ['availability'] });
    void queryClient.invalidateQueries({ queryKey: ['reservation', r.id, 'history'] });
  };
}

function useErrorToast() {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  return (err: unknown, id: string) => {
    toast({ title: isApiError(err) ? err.message : t('errors.generic'), kind: 'error' });
    if (isApiError(err, 'VERSION_CONFLICT')) void queryClient.invalidateQueries({ queryKey: ['reservation', id] });
  };
}

function Detail({ property, r }: { property: AccessibleProperty; r: Reservation }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const toast = useToast();
  const apply = useApply(r);
  const onError = useErrorToast();
  const [dialog, setDialog] = useState<'deposit' | 'cancel' | 'checkin' | null>(null);
  const bd = useBusinessDate(property.id).data?.businessDate ?? '';
  const canCheckIn =
    can(property, 'stay:create') && r.rooms.some((l) => OPEN_STATUSES.includes(l.status) && l.arrivalDate <= bd && l.departureDate > bd);
  const [showHistory, setShowHistory] = useState(false);
  const open = OPEN_STATUSES.includes(r.status);
  const canUpdate = can(property, 'reservation:update') && open;

  const confirm = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/reservations/{id}/confirm', { params: { header: ph(property.id), path: { id: r.id } }, body: { version: r.version } })),
    onSuccess: (next) => {
      apply(next);
      toast({ title: t('rsv.detail.confirmedOk'), kind: 'ok' });
    },
    onError: (e) => onError(e, r.id),
  });

  const navigate = useNavigate();
  const penalty = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/reservations/{id}/penalty-folio', { params: { header: ph(property.id), path: { id: r.id } } })),
    onSuccess: (f) => {
      toast({ title: t('rsv.detail.penaltyOk', { number: f.number }), kind: 'ok' });
      void navigate({ to: '/h/$code/folios/$folioId', params: { code: property.code, folioId: f.id } });
    },
    onError: (e) => onError(e, r.id),
  });
  const hasPenalty = (r.status === 'CANCELLED' || r.status === 'NO_SHOW') && Number(r.cancelPenalty ?? 0) > 0;

  const due = Number(r.totals.depositDue);

  return (
    <div className="flex flex-col gap-4 px-6 pt-5 pb-7">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Link to="/h/$code/reservations" params={{ code: property.code }} className="flex items-center gap-1 text-xs text-muted no-underline hover:text-fg">
            <ArrowLeft size={12} /> {t('rsv.detail.back')}
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="num m-0 font-mono text-lg font-semibold">{r.number}</h1>
            <StatusChip status={r.status} />
            <span className="text-xs text-muted">
              {t(`rsv.source_.${r.source}`)}
              {r.channelRef && <span className="ml-1 font-mono">{r.channelRef}</span>}
            </span>
          </div>
        </div>
        {(canUpdate || canCheckIn) && (
          <div className="flex flex-wrap gap-2">
            {canCheckIn && (
              <Button variant="primary" onClick={() => setDialog('checkin')}>
                <LogIn size={14} /> {t('fd.checkIn')}
              </Button>
            )}
            {canUpdate && r.status === 'TENTATIVE' && (
              <Button onClick={() => confirm.mutate()} disabled={confirm.isPending}>
                <Check size={14} /> {t('rsv.detail.confirm')}
              </Button>
            )}
            {canUpdate && (
              <>
                <Button onClick={() => setDialog('deposit')}>
                  <Wallet size={14} /> {t('rsv.detail.deposit')}
                </Button>
                <Link to="/h/$code/reservations/$id/edit" params={{ code: property.code, id: r.id }} className="no-underline">
                  <Button tabIndex={-1}>
                    <Pencil size={14} /> {t('rsv.detail.edit')}
                  </Button>
                </Link>
                <Button variant="danger" onClick={() => setDialog('cancel')}>
                  <Ban size={14} /> {t('rsv.detail.cancel')}
                </Button>
              </>
            )}
          </div>
        )}
      </div>

      {r.status === 'CANCELLED' && r.cancelledAt && (
        <div role="status" className="rounded border border-line bg-raised px-3 py-2 text-fg-2">
          {t('rsv.detail.cancelled', { date: formatDate(r.cancelledAt.slice(0, 10), lang), penalty: `Rp ${money(r.cancelPenalty ?? '0')}` })}
          {r.cancelReason && <span className="ml-2 text-muted">· {r.cancelReason}</span>}
          {hasPenalty && r.penaltyFolio && (
            <Link to="/h/$code/folios/$folioId" params={{ code: property.code, folioId: r.penaltyFolio.id }} className="ml-3 font-medium text-accent">
              {t('rsv.detail.penaltyFolio')} {r.penaltyFolio.number} · Rp {money(r.penaltyFolio.balance)}
            </Link>
          )}
          {hasPenalty && !r.penaltyFolio && can(property, 'folio:create') && (
            <Button className="ml-3" disabled={penalty.isPending} onClick={() => penalty.mutate()}>
              <Receipt size={14} /> {t('rsv.detail.billPenalty')}
            </Button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-4">
          {/* Tamu + tanggal */}
          <section className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4 rounded border border-line bg-surface p-4">
            <div className="flex flex-col gap-0.5">
              <span className="text-xs text-muted">{t('rsv.guest')}</span>
              <span className="text-base font-semibold">
                {r.guest.fullName}
                {r.guest.isVip && <span className="ml-1.5 rounded-sm bg-accent px-1 align-middle text-[10px] font-semibold text-white">{t('rsv.vip')}</span>}
              </span>
              <span className="num text-xs text-muted">{[r.guest.phone, r.guest.email].filter(Boolean).join(' · ') || '—'}</span>
            </div>
            {(r.company || r.group) && (
              <div className="flex flex-col gap-0.5">
                {r.company && (
                  <>
                    <span className="text-xs text-muted">{t('rsv.detail.company')}</span>
                    <span className="font-medium">{r.company.name}</span>
                  </>
                )}
                {r.group && (
                  <Link to="/h/$code/groups/$id" params={{ code: property.code, id: r.group.id }} className="text-xs text-accent">
                    {t('rsv.detail.group')} {r.group.number} · {r.group.name}
                  </Link>
                )}
              </div>
            )}
            <div className="flex flex-col gap-0.5">
              <span className="text-xs text-muted">{t('rsv.form.arrival')}</span>
              <span className="num font-semibold">{formatDate(r.arrivalDate, lang)}</span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-xs text-muted">{t('rsv.form.departure')}</span>
              <span className="num font-semibold">{formatDate(r.departureDate, lang)}</span>
              <span className="text-xs text-muted">{t('rsv.nights', { count: r.nights })}</span>
            </div>
          </section>

          {/* Kamar */}
          <section className="overflow-x-auto rounded border border-line bg-surface">
            <table className="w-full min-w-[640px] border-collapse">
              <thead>
                <tr className="bg-raised text-left text-muted">
                  <th className="w-8 border-b border-line px-3 py-2 font-medium">#</th>
                  <th className="border-b border-line px-3 py-2 font-medium">{t('rsv.form.roomType')}</th>
                  <th className="border-b border-line px-3 py-2 font-medium">{t('rsv.form.ratePlan')}</th>
                  <th className="border-b border-line px-3 py-2 font-medium">{t('rsv.pax')}</th>
                  <th className="border-b border-line px-3 py-2 font-medium">{t('rsv.detail.room')}</th>
                  <th className="border-b border-line px-3 py-2 text-right font-medium">{t('rsv.form.total')}</th>
                </tr>
              </thead>
              <tbody>
                {r.rooms.map((l) => (
                  <tr key={l.id} className="align-top">
                    <td className="num border-b border-line-soft px-3 py-2.5 text-muted">{l.lineNo}</td>
                    <td className="border-b border-line-soft px-3 py-2.5">
                      <span className="font-medium">{l.roomType.code}</span> <span className="text-fg-2">{textOf(l.roomType.name, lang)}</span>
                      {l.guestName && <div className="text-xs text-muted">{l.guestName}</div>}
                    </td>
                    <td className="border-b border-line-soft px-3 py-2.5">
                      {l.ratePlan.code}
                      {l.rateOverride && <span className="ml-1.5 rounded-sm border border-warn-line bg-warn-bg px-1 text-[10px] text-warn-fg">{t('rsv.detail.manual')}</span>}
                      <div className="num mt-1 flex flex-wrap gap-x-2.5 text-xs text-muted">
                        {l.nights.map((n) => (
                          <span key={n.date}>
                            {formatDate(n.date, lang, false).replace(/\s\d{4}$/, '')} {money(n.amount)}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="num border-b border-line-soft px-3 py-2.5 text-fg-2">{t('rsv.paxValue', { adults: l.adults, children: l.children })}</td>
                    <td className="border-b border-line-soft px-3 py-2.5">
                      {l.status === 'CHECKED_IN' || l.status === 'CHECKED_OUT' ? (
                        <Link to="/h/$code/reservations/$id/rooms/$lineId" params={{ code: property.code, id: r.id, lineId: l.id }} className="inline-flex items-center gap-1.5 no-underline">
                          <span className="num font-semibold text-fg">{l.room?.number ?? '—'}</span>
                          <span className="inline-flex items-center gap-1 text-xs text-accent"><Receipt size={12} /> {t('fd.openFolio')}</span>
                        </Link>
                      ) : can(property, 'reservation:update') && OPEN_STATUSES.includes(l.status) ? (
                        <AssignRoom property={property} r={r} lineId={l.id} roomTypeId={l.roomType.id} current={l.room} />
                      ) : (
                        <span className="num">{l.room?.number ?? '—'}</span>
                      )}
                    </td>
                    <td className="num border-b border-line-soft px-3 py-2.5 text-right font-medium">{money(l.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {(r.specialRequests || r.notes) && (
            <section className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4 rounded border border-line bg-surface p-4">
              {r.specialRequests && (
                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted">{t('rsv.form.specialRequests')}</span>
                  <span className="whitespace-pre-wrap">{r.specialRequests}</span>
                </div>
              )}
              {r.notes && (
                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted">{t('rsv.form.notes')}</span>
                  <span className="whitespace-pre-wrap">{r.notes}</span>
                </div>
              )}
            </section>
          )}

          <section className="rounded border border-line bg-surface">
            <button type="button" onClick={() => setShowHistory((s) => !s)} className="flex w-full cursor-pointer items-center justify-between px-4 py-3 text-left font-semibold">
              {t('rsv.detail.history')}
              <span className="text-xs font-normal text-accent">{showHistory ? t('common.close') : t('rsv.detail.showHistory')}</span>
            </button>
            {showHistory && <History property={property} id={r.id} />}
          </section>
        </div>

        {/* Tagihan & deposit */}
        <aside className="flex max-w-[380px] min-w-[280px] flex-[1_1_300px] flex-col gap-4">
          <section className="flex flex-col gap-2 rounded border border-line bg-surface p-4">
            <h2 className="m-0 text-sm font-semibold">{t('rsv.detail.totals')}</h2>
            <dl className="num m-0 grid grid-cols-[1fr_auto] gap-y-1.5">
              <dt className="text-muted">{t('rsv.form.roomCharge')}</dt>
              <dd className="m-0 text-right">{money(r.totals.roomCharge)}</dd>
              {r.totals.taxes.map((tx) => (
                <div key={tx.code} className="contents">
                  <dt className="text-muted">{tx.code}</dt>
                  <dd className="m-0 text-right">{money(tx.amount)}</dd>
                </div>
              ))}
              <dt className="border-t border-line pt-2 font-semibold">{t('rsv.form.total')}</dt>
              <dd className="m-0 border-t border-line pt-2 text-right text-lg font-semibold">Rp {money(r.totals.total)}</dd>
              <dt className="text-muted">{t('rsv.detail.depositPaid')}</dt>
              <dd className="m-0 text-right">{money(r.totals.deposit)}</dd>
              {due > 0 && open && (
                <>
                  <dt className="font-medium text-warn-fg">{t('rsv.detail.depositDue')}</dt>
                  <dd className="m-0 text-right font-medium text-warn-fg">{money(r.totals.depositDue)}</dd>
                </>
              )}
            </dl>
          </section>
          <section className="flex flex-col gap-2 rounded border border-line bg-surface p-4">
            <h2 className="m-0 text-sm font-semibold">{t('rsv.detail.deposits')}</h2>
            {r.deposits.length === 0 ? (
              <p className="m-0 text-muted">{t('rsv.detail.noDeposits')}</p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {r.deposits.map((d) => (
                  <li key={d.id} className="flex flex-col gap-0.5 border-b border-line-soft pb-2 last:border-0 last:pb-0">
                    <span className="flex justify-between">
                      <span className="font-mono text-xs">{d.number}</span>
                      <span className="num font-medium">{money(d.amount)}</span>
                    </span>
                    <span className="text-xs text-muted">
                      {d.transactionCode} · {formatDate(d.createdAt.slice(0, 10), lang, false)}
                      {d.note && ` · ${d.note}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>

      {dialog === 'deposit' && <DepositDialog property={property} r={r} onClose={() => setDialog(null)} />}
      {dialog === 'cancel' && <CancelDialog property={property} r={r} onClose={() => setDialog(null)} />}
      {dialog === 'checkin' && <CheckInDialog property={property} reservationId={r.id} onClose={() => setDialog(null)} />}
    </div>
  );
}

function AssignRoom({ property, r, lineId, roomTypeId, current }: { property: AccessibleProperty; r: Reservation; lineId: string; roomTypeId: string; current: { id: string; number: string } | null }) {
  const { t } = useTranslation();
  const toast = useToast();
  const apply = useApply(r);
  const onError = useErrorToast();
  const rooms = useRooms(property.id);
  const candidates = (rooms.data ?? [])
    .filter((x) => x.roomTypeId === roomTypeId && x.hkStatus !== 'OUT_OF_ORDER')
    .sort((a, b) => a.number.localeCompare(b.number, 'en', { numeric: true }));
  const assign = useMutation({
    mutationFn: async (roomId: string | null) =>
      unwrap(await api.PUT('/api/v1/reservations/{id}/rooms/{lineId}/room', { params: { header: ph(property.id), path: { id: r.id, lineId } }, body: { version: r.version, roomId } })),
    onSuccess: (next, roomId) => {
      apply(next);
      const room = candidates.find((c) => c.id === roomId);
      toast({ title: room ? t('rsv.detail.assigned', { room: room.number }) : t('rsv.detail.released'), kind: 'ok' });
    },
    onError: (e) => onError(e, r.id),
  });
  return (
    <Select aria-label={t('rsv.detail.assign')} value={current?.id ?? ''} disabled={assign.isPending} onChange={(e) => assign.mutate(e.target.value || null)} className={clsx('num w-[120px]', !current && 'text-muted')}>
      <option value="">{t('rsv.detail.noRoom')}</option>
      {candidates.map((c) => (
        <option key={c.id} value={c.id}>{c.number}</option>
      ))}
    </Select>
  );
}

function DepositDialog({ property, r, onClose }: { property: AccessibleProperty; r: Reservation; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const apply = useApply(r);
  const codes = useTransactionCodes(property.id, 'DEPOSIT');
  const [codeId, setCodeId] = useState('');
  const [amount, setAmount] = useState(Number(r.totals.depositDue) > 0 ? String(Number(r.totals.depositDue)) : '');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const selected = codeId || codes.data?.[0]?.id || '';
  const parsed = parseMoney(amount);
  const save = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/api/v1/reservations/{id}/deposits', {
          params: { header: ph(property.id), path: { id: r.id } },
          body: { version: r.version, transactionCodeId: selected, amount: parsed!, note: note.trim() || null },
        }),
      ),
    onSuccess: (next) => {
      apply(next);
      toast({ title: t('rsv.detail.depositOk', { amount: `Rp ${money(parsed)}` }), kind: 'ok' });
      onClose();
    },
    onError: (e) => setError(isApiError(e) ? e.message : t('errors.generic')),
  });
  return (
    <Dialog
      title={t('rsv.detail.depositTitle')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!parsed || Number(parsed) <= 0 || !selected || save.isPending} onClick={() => save.mutate()}>
            {t('rsv.detail.deposit')}
          </Button>
        </>
      }
    >
      <Field label={t('rsv.detail.method')} htmlFor="d-code">
        <Select id="d-code" value={selected} onChange={(e) => setCodeId(e.target.value)}>
          {(codes.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>{c.code} · {(c.name as { id: string }).id}</option>
          ))}
        </Select>
      </Field>
      <Field label={t('rsv.detail.amount')} htmlFor="d-amount" hint={Number(r.totals.depositDue) > 0 ? `${t('rsv.detail.depositDue')}: ${money(r.totals.depositDue)}` : undefined}>
        <Input id="d-amount" inputMode="numeric" className="num text-base" value={amount} onChange={(e) => setAmount(e.target.value)} invalid={Boolean(amount) && !parsed} />
      </Field>
      <Field label={t('rsv.detail.note')} htmlFor="d-note">
        <Input id="d-note" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <p className="m-0 text-xs text-muted">{t('rsv.detail.depositHint')}</p>
      {error && <div role="alert" className="rounded border border-danger-line bg-danger-bg px-3 py-2 text-[#5C1520]">{error}</div>}
    </Dialog>
  );
}

function CancelDialog({ property, r, onClose }: { property: AccessibleProperty; r: Reservation; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const apply = useApply(r);
  const [reason, setReason] = useState('');
  const [waive, setWaive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canWaive = can(property, 'reservation:approve');
  const preview = useQuery({
    queryKey: ['reservation', r.id, 'cancel-preview', r.version],
    queryFn: async () => unwrap(await api.GET('/api/v1/reservations/{id}/cancel-preview', { params: { header: ph(property.id), path: { id: r.id } } })),
  });
  const penalty = Number(preview.data?.penalty ?? 0);
  const save = useMutation({
    mutationFn: async () =>
      unwrap(await api.POST('/api/v1/reservations/{id}/cancel', { params: { header: ph(property.id), path: { id: r.id } }, body: { version: r.version, reason: reason.trim(), waivePenalty: waive } })),
    onSuccess: (next) => {
      apply(next);
      toast({ title: t('rsv.detail.cancelOk'), kind: 'ok' });
      onClose();
    },
    onError: (e) => setError(isApiError(e) ? e.message : t('errors.generic')),
  });
  return (
    <Dialog
      title={t('rsv.detail.cancelTitle', { number: r.number })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('rsv.detail.keep')}</Button>
          <Button variant="danger" disabled={reason.trim().length < 3 || save.isPending || preview.isPending} onClick={() => save.mutate()}>
            {t('rsv.detail.cancelConfirm')}
          </Button>
        </>
      }
    >
      <div className="flex items-baseline justify-between rounded border border-line bg-raised px-3 py-2.5">
        <span className="text-muted">{t('rsv.detail.penalty')}</span>
        {preview.isPending ? <Spinner label="" /> : <span className={clsx('num text-base font-semibold', penalty > 0 && !waive ? 'text-danger' : 'text-fg', waive && 'line-through')}>Rp {money(preview.data?.penalty)}</span>}
      </div>
      {preview.data && penalty === 0 && <p className="m-0 text-xs text-muted">{t('rsv.detail.penaltyFree')}</p>}
      {canWaive && penalty > 0 && (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={waive} onChange={(e) => setWaive(e.target.checked)} /> {t('rsv.detail.waive')}
        </label>
      )}
      <Field label={t('rsv.detail.cancelReason')} htmlFor="c-reason">
        <Textarea id="c-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {error && <div role="alert" className="rounded border border-danger-line bg-danger-bg px-3 py-2 text-[#5C1520]">{error}</div>}
    </Dialog>
  );
}

function History({ property, id }: { property: AccessibleProperty; id: string }) {
  const { t, i18n } = useTranslation();
  const h = useReservationHistory(property.id, id, true);
  if (!h.data) return <div className="px-4 pb-4"><Spinner label={t('common.loading')} /></div>;
  const fmt = new Intl.DateTimeFormat(i18n.language === 'en' ? 'en-GB' : 'id-ID', { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <ol className="m-0 flex list-none flex-col gap-0 border-t border-line-soft px-4 py-3">
      {h.data.map((e) => (
        <li key={e.id} className="relative flex flex-col gap-0.5 border-l border-line py-2 pl-4">
          <span className="absolute top-3 -left-[4.5px] size-2 rounded-full bg-accent" />
          <span>
            <span className="font-medium">{t(`rsv.detail.action.${e.action.split(".")[1] ?? ""}`, { defaultValue: e.action })}</span>
            {e.userName && <span className="text-muted"> · {e.userName}</span>}
          </span>
          <span className="num text-xs text-muted">{fmt.format(new Date(e.createdAt))}</span>
          {e.reason && <span className="text-xs text-fg-2">{e.reason}</span>}
        </li>
      ))}
    </ol>
  );
}
