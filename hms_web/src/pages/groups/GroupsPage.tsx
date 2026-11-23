/** Grup: daftar, form header (buat/ubah), detail dengan block kamar, rooming list, master folio, batal. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { clsx } from 'clsx';
import { ArrowLeft, FileUp, LogIn, Plus, Search, Wallet } from 'lucide-react';
import { useMemo, useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, unwrap } from '../../api/client';
import { can, type AccessibleProperty } from '../../auth/AuthProvider';
import { useToast } from '../../components/Toaster';
import { Button, Dialog, Field, Input, Select, Spinner, Textarea } from '../../components/ui';
import { useArAccounts, useCompanies } from '../../lib/ar';
import { GROUP_CHIP, GROUP_STATUSES, parseRoomingList, useGroup, useGroups, type Group, type GroupStatus } from '../../lib/groups';
import { usePropertyFromRoute } from '../../lib/property';
import { formatDate, ph, useBusinessDate, useRoomTypes } from '../../lib/queries';
import { addDays, dayLabel, money, nightsBetween, parseMoney, textOf, useRatePlans, useReservations } from '../../lib/reservations';
import { ErrorBox, errText } from '../frontdesk/StayPage';
import { StatusChip } from '../reservations/ReservationsPage';
import { GroupCheckInDialog } from './GroupCheckInDialog';

const th = 'border-b border-line px-3 py-2 font-medium';
const td = 'border-b border-line-soft px-3';
const useLang = () => (useTranslation().i18n.language === 'en' ? 'en' : 'id');

function useInvalidateGroups() {
  const queryClient = useQueryClient();
  return () => {
    for (const k of [['groups'], ['group'], ['availability'], ['reservations'], ['reservation'], ['folio'], ['folios']]) void queryClient.invalidateQueries({ queryKey: k });
  };
}

export function GroupChip({ status }: { status: GroupStatus }) {
  const { t } = useTranslation();
  return <span className={clsx('inline-block rounded-sm px-2 py-0.5 text-xs whitespace-nowrap', GROUP_CHIP[status])}>{t(`grp.status_.${status}`)}</span>;
}

// ---------- Daftar ----------
export function GroupsPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const property = usePropertyFromRoute();
  const navigate = useNavigate();
  const bd = useBusinessDate(property.id).data?.businessDate;
  const [status, setStatus] = useState<GroupStatus | ''>('');
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const list = useGroups(property.id, { ...(status ? { status } : {}), ...(q.trim() ? { q: q.trim() } : {}), ...(!q.trim() && !status && bd ? { from: bd } : {}) });
  const items = list.data?.items ?? [];

  return (
    <div className="flex flex-col gap-3.5 px-6 pt-5 pb-7">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="text-xs text-muted">{t('grp.breadcrumb')}</div>
          <h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">{t('grp.title')}</h1>
        </div>
        {can(property, 'group:create') && (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus size={14} /> {t('grp.new')}
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Select aria-label={t('grp.status')} value={status} onChange={(e) => setStatus(e.target.value as GroupStatus | '')}>
          <option value="">{t('grp.allStatuses')}</option>
          {GROUP_STATUSES.map((s) => <option key={s} value={s}>{t(`grp.status_.${s}`)}</option>)}
        </Select>
        <label className="flex h-8 max-w-[360px] min-w-[240px] flex-1 items-center gap-2 rounded border border-control bg-surface px-2.5 text-muted">
          <Search size={14} aria-hidden="true" />
          <input value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('grp.search')} placeholder={t('grp.search')} className="min-w-0 flex-1 border-0 bg-transparent text-fg outline-0" />
        </label>
        <span className="ml-auto text-muted">{list.data ? t('grp.count', { count: list.data.total }) : ''}</span>
      </div>
      <div className="overflow-x-auto rounded border border-line bg-surface">
        {list.isPending ? (
          <div className="p-4"><Spinner label={t('common.loading')} /></div>
        ) : items.length === 0 ? (
          <p className="m-0 p-6 text-center text-muted">{t('grp.empty')}</p>
        ) : (
          <table className="w-full min-w-[860px] border-collapse">
            <thead>
              <tr className="bg-raised text-left text-muted">
                <th className={th}>{t('grp.number')}</th>
                <th className={th}>{t('grp.name')}</th>
                <th className={th}>{t('grp.stay')}</th>
                <th className={th}>{t('grp.cutOff')}</th>
                <th className={clsx(th, 'text-right')}>{t('grp.blocked')}</th>
                <th className={clsx(th, 'text-right')}>{t('grp.pickup')}</th>
                <th className={th}>{t('grp.status')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((g) => (
                <tr key={g.id} onClick={() => void navigate({ to: '/h/$code/groups/$id', params: { code: property.code, id: g.id } })} className="cursor-pointer hover:bg-raised">
                  <td className={clsx(td, 'h-[38px] font-mono text-xs font-medium')}>{g.number}</td>
                  <td className={td}>
                    <span className="font-medium">{g.name}</span>
                    {g.company && <span className="ml-2 text-xs text-muted">{g.company.name}</span>}
                  </td>
                  <td className={clsx(td, 'num whitespace-nowrap')}>
                    {formatDate(g.arrivalDate, lang, false)} – {formatDate(g.departureDate, lang, false)}
                  </td>
                  <td className={clsx(td, 'num', bd && g.cutOffDate < bd && 'text-muted line-through')}>{formatDate(g.cutOffDate, lang, false)}</td>
                  <td className={clsx(td, 'num text-right')}>{t('grp.roomNights', { n: g.blockedRoomNights })}</td>
                  <td className={clsx(td, 'num text-right')}>
                    {t('grp.roomNights', { n: g.pickedUpRoomNights })}
                    {g.blockedRoomNights > 0 && <span className="ml-1 text-xs text-muted">{Math.round((g.pickedUpRoomNights / g.blockedRoomNights) * 100)}%</span>}
                  </td>
                  <td className={td}><GroupChip status={g.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {creating && <GroupFormDialog property={property} onClose={() => setCreating(false)} onSaved={(g) => void navigate({ to: '/h/$code/groups/$id', params: { code: property.code, id: g.id } })} />}
    </div>
  );
}

// ---------- Form header ----------
function GroupFormDialog({ property, group, onClose, onSaved }: { property: AccessibleProperty; group?: Group; onClose: () => void; onSaved: (g: Group) => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const toast = useToast();
  const invalidate = useInvalidateGroups();
  const bd = useBusinessDate(property.id).data?.businessDate ?? '';
  const companies = useCompanies(property.id, '', false, can(property, 'company:read')).data ?? [];
  const accounts = useArAccounts(property.id, {}, can(property, 'city_ledger:read')).data ?? [];
  const plans = (useRatePlans(property.id).data ?? []).filter((p) => p.isActive);
  const [f, setF] = useState({
    name: group?.name ?? '',
    status: (group?.status === 'DEFINITE' ? 'DEFINITE' : 'TENTATIVE') as 'TENTATIVE' | 'DEFINITE',
    billing: (group?.billing ?? 'GUEST_PAYS') as Group['billing'],
    companyId: group?.company?.id ?? '',
    arAccountId: group?.arAccount?.id ?? '',
    contactName: group?.contactName ?? '',
    contactPhone: group?.contactPhone ?? '',
    contactEmail: group?.contactEmail ?? '',
    arrivalDate: group?.arrivalDate ?? bd,
    departureDate: group?.departureDate ?? (bd ? addDays(bd, 1) : ''),
    cutOffDate: group?.cutOffDate ?? bd,
    ratePlanId: group?.ratePlan.id ?? '',
    notes: group?.notes ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const ratePlanId = f.ratePlanId || plans[0]?.id || '';
  const companyAccounts = accounts.filter((a) => a.company.id === f.companyId);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const datesOk = f.departureDate > f.arrivalDate && f.cutOffDate <= f.arrivalDate;
  const body = {
    name: f.name.trim(),
    companyId: f.companyId || null,
    arAccountId: f.arAccountId || null,
    contactName: f.contactName.trim() || null,
    contactPhone: f.contactPhone.trim() || null,
    contactEmail: f.contactEmail.trim() || null,
    arrivalDate: f.arrivalDate,
    departureDate: f.departureDate,
    cutOffDate: f.cutOffDate,
    ratePlanId,
    billing: f.billing,
    notes: f.notes.trim() || null,
  };
  const save = useMutation({
    mutationFn: async () =>
      group
        ? unwrap(await api.PATCH('/api/v1/groups/{id}', { params: { header: ph(property.id), path: { id: group.id } }, body: { version: group.version, ...body } }))
        : unwrap(await api.POST('/api/v1/groups', { params: { header: ph(property.id) }, body: { ...body, status: f.status, blocks: [] } })),
    onSuccess: (g) => {
      toast({ title: group ? t('grp.form.saved') : t('grp.form.created', { number: g.number }), kind: 'ok' });
      invalidate();
      onSaved(g);
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={group ? t('grp.form.editTitle', { number: group.number }) : t('grp.form.title')}
      width={640}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!body.name || !ratePlanId || !datesOk || save.isPending} onClick={() => save.mutate()}>{t('common.save')}</Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('grp.name')} htmlFor="g-name"><Input id="g-name" value={f.name} onChange={set('name')} maxLength={120} /></Field>
        {!group && (
          <Field label={t('grp.status')} htmlFor="g-status">
            <Select id="g-status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as 'TENTATIVE' | 'DEFINITE' })}>
              <option value="TENTATIVE">{t('grp.status_.TENTATIVE')}</option>
              <option value="DEFINITE">{t('grp.status_.DEFINITE')}</option>
            </Select>
          </Field>
        )}
        <Field label={t('grp.company')} htmlFor="g-company">
          <Select id="g-company" value={f.companyId} onChange={(e) => setF({ ...f, companyId: e.target.value, arAccountId: accounts.find((a) => a.company.id === e.target.value)?.id ?? '' })}>
            <option value="">{t('grp.form.noCompany')}</option>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
          </Select>
        </Field>
        <Field label={t('grp.form.arAccount')} htmlFor="g-ar">
          <Select id="g-ar" value={f.arAccountId} disabled={!companyAccounts.length} onChange={set('arAccountId')}>
            <option value="">{t('grp.form.noArAccount')}</option>
            {companyAccounts.map((a) => <option key={a.id} value={a.id}>{a.code}</option>)}
          </Select>
        </Field>
        <Field label={t('grp.form.arrival')} htmlFor="g-arr"><Input id="g-arr" type="date" min={group ? undefined : bd} value={f.arrivalDate} onChange={set('arrivalDate')} /></Field>
        <Field label={t('grp.form.departure')} htmlFor="g-dep" hint={f.departureDate > f.arrivalDate ? t('rsv.nights', { count: nightsBetween(f.arrivalDate, f.departureDate) }) : undefined}>
          <Input id="g-dep" type="date" min={f.arrivalDate ? addDays(f.arrivalDate, 1) : undefined} value={f.departureDate} invalid={!(f.departureDate > f.arrivalDate)} onChange={set('departureDate')} />
        </Field>
        <Field label={t('grp.cutOff')} htmlFor="g-cut" hint={t('grp.form.cutOffHint')}>
          <Input id="g-cut" type="date" max={f.arrivalDate} value={f.cutOffDate} invalid={f.cutOffDate > f.arrivalDate} onChange={set('cutOffDate')} />
        </Field>
        <Field label={t('grp.form.ratePlan')} htmlFor="g-plan">
          <Select id="g-plan" value={ratePlanId} onChange={set('ratePlanId')}>
            {plans.map((p) => <option key={p.id} value={p.id}>{p.code} · {textOf(p.name, lang)}</option>)}
          </Select>
        </Field>
        <Field label={t('grp.billing')} htmlFor="g-billing">
          <Select id="g-billing" value={f.billing} onChange={(e) => setF({ ...f, billing: e.target.value as Group['billing'] })}>
            {(['GUEST_PAYS', 'ROOM_TO_MASTER', 'ALL_TO_MASTER'] as const).map((b) => <option key={b} value={b}>{t(`grp.billing_.${b}`)}</option>)}
          </Select>
        </Field>
        <Field label={t('grp.form.contactName')} htmlFor="g-cn"><Input id="g-cn" value={f.contactName} onChange={set('contactName')} /></Field>
        <Field label={t('grp.form.contactPhone')} htmlFor="g-cp"><Input id="g-cp" className="num" value={f.contactPhone} onChange={set('contactPhone')} /></Field>
        <Field label={t('grp.form.contactEmail')} htmlFor="g-ce"><Input id="g-ce" type="email" value={f.contactEmail} onChange={set('contactEmail')} /></Field>
      </div>
      <Field label={t('grp.form.notes')} htmlFor="g-notes"><Textarea id="g-notes" rows={2} value={f.notes} onChange={set('notes')} /></Field>
      <ErrorBox error={error} />
    </Dialog>
  );
}

// ---------- Detail ----------
type DialogKind = 'edit' | 'import' | 'cancel' | 'checkin' | null;

export function GroupDetailPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const property = usePropertyFromRoute();
  const { id } = useParams({ strict: false }) as { id: string };
  const group = useGroup(property.id, id);
  const businessDate = useBusinessDate(property.id);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const toast = useToast();
  const invalidate = useInvalidateGroups();
  const navigate = useNavigate();
  const g = group.data;
  const definite = useMutation({
    mutationFn: async () => unwrap(await api.PATCH('/api/v1/groups/{id}', { params: { header: ph(property.id), path: { id } }, body: { version: g!.version, status: 'DEFINITE' } })),
    onSuccess: () => {
      toast({ title: t('grp.detail.definiteOk'), kind: 'ok' });
      invalidate();
    },
    onError: (e) => toast({ title: errText(e, t('errors.generic')), kind: 'error' }),
  });
  const master = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/groups/{id}/master-folio', { params: { header: ph(property.id), path: { id } } })),
    onSuccess: (f) => {
      toast({ title: t('grp.detail.masterCreated', { number: f.number }), kind: 'ok' });
      invalidate();
      void navigate({ to: '/h/$code/folios/$folioId', params: { code: property.code, folioId: f.id } });
    },
    onError: (e) => toast({ title: errText(e, t('errors.generic')), kind: 'error' }),
  });
  if (group.isError) return <p className="p-6 text-muted">{errText(group.error, t('errors.generic'))}</p>;
  if (!g) return <div className="p-6"><Spinner label={t('common.loading')} /></div>;
  const active = g.status !== 'CANCELLED';
  const canEdit = can(property, 'group:update') && active;
  const bd = businessDate.data?.businessDate;
  const canCheckIn = active && can(property, 'stay:create') && Boolean(bd) && bd! >= g.arrivalDate && bd! < g.departureDate && Boolean(g.reservations.CONFIRMED || g.reservations.GUARANTEED || g.reservations.TENTATIVE);

  return (
    <div className="flex flex-col gap-4 px-6 pt-5 pb-7">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Link to="/h/$code/groups" params={{ code: property.code }} className="flex items-center gap-1 text-xs text-muted no-underline hover:text-fg">
            <ArrowLeft size={12} /> {t('grp.detail.back')}
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">{g.name}</h1>
            <span className="font-mono text-xs text-muted">{g.number}</span>
            <GroupChip status={g.status} />
          </div>
          <span className="num text-xs text-muted">
            {formatDate(g.arrivalDate, lang)} – {formatDate(g.departureDate, lang)} · {t('grp.cutOff')} {formatDate(g.cutOffDate, lang, false)} · {g.ratePlan.code} · {t(`grp.billing_.${g.billing}`)}
            {g.company && <> · {g.company.name}</>}
          </span>
        </div>
        {(canEdit || canCheckIn) && (
          <div className="flex flex-wrap gap-2">
            {canCheckIn && <Button variant="primary" onClick={() => setDialog('checkin')}><LogIn size={14} /> {t('grp.checkIn.open')}</Button>}
            {canEdit && g.status === 'TENTATIVE' && <Button disabled={definite.isPending} onClick={() => definite.mutate()}>{t('grp.detail.definite')}</Button>}
            {canEdit && <Button onClick={() => setDialog('edit')}>{t('grp.detail.edit')}</Button>}
            {canEdit && <Button variant="danger" onClick={() => setDialog('cancel')}>{t('grp.detail.cancel')}</Button>}
          </div>
        )}
      </div>
      {g.released && active && <p className="m-0 rounded border border-warn-line bg-warn-bg px-3 py-2 text-warn-fg">{t('grp.detail.released')}</p>}
      {!active && <p className="m-0 rounded border border-line bg-raised px-3 py-2 text-fg-2">{t('grp.detail.cancelled', { reason: g.cancelReason ?? '' })}</p>}

      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-[999_1_640px] flex-col gap-4">
          <BlockGrid key={`${g.id}-${g.version}`} property={property} group={g} canEdit={canEdit} />
          <RoomingList property={property} group={g} canImport={canEdit && can(property, 'reservation:create')} onImport={() => setDialog('import')} />
        </div>
        <aside className="flex max-w-[340px] min-w-[260px] flex-[1_1_280px] flex-col gap-4">
          <section className="flex flex-col gap-2 rounded border border-line bg-surface p-4">
            <h2 className="m-0 text-sm font-semibold">{t('grp.detail.masterFolio')}</h2>
            {g.masterFolio ? (
              <Link to="/h/$code/folios/$folioId" params={{ code: property.code, folioId: g.masterFolio.id }} className="flex items-center justify-between rounded border border-line px-3 py-2 no-underline hover:bg-raised">
                <span className="flex flex-col">
                  <span className="font-mono text-xs text-muted">{g.masterFolio.number}</span>
                  <span className="text-fg">{t('grp.detail.viewFolio')}</span>
                </span>
                <span className="num font-semibold text-fg">Rp {money(g.masterFolio.balance)}</span>
              </Link>
            ) : (
              <>
                <p className="m-0 text-muted">{t('grp.detail.noMaster')}</p>
                {canEdit && can(property, 'folio:create') && (
                  <Button disabled={master.isPending} onClick={() => master.mutate()}><Wallet size={14} /> {t('grp.detail.openMaster')}</Button>
                )}
              </>
            )}
          </section>
          <section className="flex flex-col gap-1.5 rounded border border-line bg-surface p-4">
            <h2 className="m-0 text-sm font-semibold">{t('grp.detail.contact')}</h2>
            <span>{g.contactName ?? '—'}</span>
            {g.contactPhone && <span className="num text-fg-2">{g.contactPhone}</span>}
            {g.contactEmail && <span className="text-fg-2">{g.contactEmail}</span>}
            {g.arAccount && <span className="text-xs text-muted">{t('grp.form.arAccount')}: <span className="font-mono">{g.arAccount.code}</span></span>}
            {g.notes && <p className="m-0 mt-1 whitespace-pre-wrap text-fg-2">{g.notes}</p>}
          </section>
        </aside>
      </div>

      {dialog === 'edit' && <GroupFormDialog property={property} group={g} onClose={() => setDialog(null)} onSaved={() => undefined} />}
      {dialog === 'import' && <RoomingImportDialog property={property} group={g} onClose={() => setDialog(null)} />}
      {dialog === 'cancel' && <CancelGroupDialog property={property} group={g} onClose={() => setDialog(null)} />}
      {dialog === 'checkin' && <GroupCheckInDialog property={property} group={g} onClose={() => setDialog(null)} />}
    </div>
  );
}

function BlockGrid({ property, group, canEdit }: { property: AccessibleProperty; group: Group; canEdit: boolean }) {
  const { t } = useTranslation();
  const lang = useLang();
  const toast = useToast();
  const invalidate = useInvalidateGroups();
  const types = useRoomTypes(property.id).data ?? [];
  const dates = useMemo(() => Array.from({ length: nightsBetween(group.arrivalDate, group.departureDate) }, (_, i) => addDays(group.arrivalDate, i)), [group.arrivalDate, group.departureDate]);
  const byKey = useMemo(() => new Map(group.blocks.map((b) => [`${b.roomTypeId}|${b.date}`, b])), [group.blocks]);
  const [rooms, setRooms] = useState<Record<string, string>>(() => Object.fromEntries(group.blocks.map((b) => [`${b.roomTypeId}|${b.date}`, String(b.rooms)])));
  const [rates, setRates] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const b of group.blocks) if (b.rate !== null && !out[b.roomTypeId]) out[b.roomTypeId] = String(Number(b.rate));
    return out;
  });
  const [error, setError] = useState<string | null>(null);
  const shown = types.filter((rt) => rt.isActive || group.blocks.some((b) => b.roomTypeId === rt.id));
  const invalidCell = Object.values(rooms).some((v) => v.trim() !== '' && !/^\d{1,4}$/.test(v.trim()));
  const invalidRate = Object.values(rates).some((v) => v.trim() !== '' && !parseMoney(v));
  const save = useMutation({
    mutationFn: async () => {
      const blocks = Object.entries(rooms)
        .filter(([, v]) => Number(v) > 0)
        .map(([key, v]) => {
          const [roomTypeId, date] = key.split('|') as [string, string];
          const rate = rates[roomTypeId]?.trim() ? parseMoney(rates[roomTypeId]!) : null;
          return { roomTypeId, date, rooms: Number(v), rate };
        });
      return unwrap(await api.PUT('/api/v1/groups/{id}/blocks', { params: { header: ph(property.id), path: { id: group.id } }, body: { version: group.version, blocks } }));
    },
    onSuccess: () => {
      toast({ title: t('grp.detail.blocksSaved'), kind: 'ok' });
      invalidate();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  const total = (date: string) => shown.reduce((s, rt) => s + Number(rooms[`${rt.id}|${date}`] || 0), 0);
  const pickupTotal = (date: string) => shown.reduce((s, rt) => s + (byKey.get(`${rt.id}|${date}`)?.pickup ?? 0), 0);

  return (
    <section className="flex flex-col gap-3 rounded border border-line bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 text-sm font-semibold">{t('grp.detail.blocks')}</h2>
        <span className="text-xs text-muted">{t('grp.roomNights', { n: group.blockedRoomNights })} · {t('grp.pickup')} {t('grp.roomNights', { n: group.pickedUpRoomNights })}</span>
      </div>
      <p className="m-0 text-xs text-muted">{t('grp.detail.blocksHint')}</p>
      <div className="overflow-x-auto">
        <table className="border-collapse">
          <thead>
            <tr className="text-muted">
              <th className="sticky left-0 border-b border-line bg-surface px-2 py-1.5 text-left font-medium">{t('grp.detail.roomType')}</th>
              {dates.map((d) => {
                const l = dayLabel(d, lang);
                return (
                  <th key={d} className="border-b border-line px-1 py-1.5 text-center font-medium">
                    <span className="block text-[11px]">{l.weekday}</span>
                    <span className="num block text-fg">{l.day} {l.month}</span>
                  </th>
                );
              })}
              <th className="border-b border-line px-2 py-1.5 text-right font-medium">{t('grp.detail.rate')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((rt) => (
              <tr key={rt.id}>
                <td className="sticky left-0 border-b border-line-soft bg-surface px-2 font-mono text-xs font-semibold">{rt.code}</td>
                {dates.map((d) => {
                  const key = `${rt.id}|${d}`;
                  const pickup = byKey.get(key)?.pickup ?? 0;
                  return (
                    <td key={d} className="border-b border-line-soft px-1 py-1 text-center">
                      <Input
                        aria-label={`${rt.code} ${d}`}
                        inputMode="numeric"
                        disabled={!canEdit}
                        className="num h-7 w-[52px] px-1 text-center"
                        value={rooms[key] ?? ''}
                        invalid={Boolean(rooms[key]?.trim()) && !/^\d{1,4}$/.test(rooms[key]!.trim())}
                        onChange={(e) => setRooms({ ...rooms, [key]: e.target.value })}
                      />
                      {pickup > 0 && <span className={clsx('num block text-[10px]', pickup > Number(rooms[key] || 0) ? 'text-danger' : 'text-muted')}>{pickup}</span>}
                    </td>
                  );
                })}
                <td className="border-b border-line-soft px-2 py-1">
                  <Input
                    aria-label={`${t('grp.detail.rate')} ${rt.code}`}
                    inputMode="numeric"
                    disabled={!canEdit}
                    className="num h-7 w-[120px] text-right"
                    value={rates[rt.id] ?? ''}
                    invalid={Boolean(rates[rt.id]?.trim()) && !parseMoney(rates[rt.id]!)}
                    onChange={(e) => setRates({ ...rates, [rt.id]: e.target.value })}
                  />
                </td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td className="sticky left-0 bg-surface px-2 py-1.5">{t('grp.detail.total')}</td>
              {dates.map((d) => (
                <td key={d} className="num px-1 py-1.5 text-center">
                  {total(d)}
                  {pickupTotal(d) > 0 && <span className="block text-[10px] font-normal text-muted">{pickupTotal(d)}</span>}
                </td>
              ))}
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      <ErrorBox error={error} />
      {canEdit && (
        <div className="flex justify-end">
          <Button variant="primary" disabled={invalidCell || invalidRate || save.isPending} onClick={() => { setError(null); save.mutate(); }}>{t('grp.detail.saveBlocks')}</Button>
        </div>
      )}
    </section>
  );
}

function RoomingList({ property, group, canImport, onImport }: { property: AccessibleProperty; group: Group; canImport: boolean; onImport: () => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const list = useReservations(property.id, { groupId: group.id });
  const items = list.data?.items ?? [];
  return (
    <section className="flex flex-col rounded border border-line bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="m-0 text-sm font-semibold">
          {t('grp.detail.rooming')} <span className="ml-1 font-normal text-muted">{list.data ? t('rsv.count', { count: list.data.total }) : ''}</span>
        </h2>
        {canImport && (
          <span className="flex gap-2">
            <Link to="/h/$code/reservations/new" params={{ code: property.code }} search={{ groupId: group.id, arrival: group.arrivalDate }} className="no-underline">
              <Button tabIndex={-1}><Plus size={14} /> {t('grp.detail.addReservation')}</Button>
            </Link>
            <Button variant="primary" onClick={onImport}><FileUp size={14} /> {t('grp.detail.importRooming')}</Button>
          </span>
        )}
      </div>
      {list.isPending ? (
        <div className="p-4"><Spinner label={t('common.loading')} /></div>
      ) : items.length === 0 ? (
        <p className="m-0 p-6 text-center text-muted">{t('grp.detail.noReservations')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse">
            <thead>
              <tr className="text-left text-muted">
                <th className={th}>{t('rsv.number')}</th>
                <th className={th}>{t('rsv.guest')}</th>
                <th className={th}>{t('rsv.stay')}</th>
                <th className={th}>{t('rsv.rooms')}</th>
                <th className={th}>{t('rsv.status')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id} onClick={() => void navigate({ to: '/h/$code/reservations/$id', params: { code: property.code, id: r.id } })} className="cursor-pointer hover:bg-raised">
                  <td className={clsx(td, 'h-[36px] font-mono text-xs font-medium')}>{r.number}</td>
                  <td className={td}>{r.guest.fullName}</td>
                  <td className={clsx(td, 'num whitespace-nowrap')}>{formatDate(r.arrivalDate, lang, false)} – {formatDate(r.departureDate, lang, false)}</td>
                  <td className={td}>
                    {r.roomTypes.join(', ')} <span className="num text-xs text-muted">{r.roomNumbers.length ? r.roomNumbers.join(', ') : t('rsv.unassigned')}</span>
                  </td>
                  <td className={td}><StatusChip status={r.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.data && list.data.total > items.length && <p className="m-0 px-4 py-2 text-xs text-muted">{t('rsv.moreHint', { shown: items.length, total: list.data.total })}</p>}
    </section>
  );
}

function RoomingImportDialog({ property, group, onClose }: { property: AccessibleProperty; group: Group; onClose: () => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const toast = useToast();
  const invalidate = useInvalidateGroups();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const rows = useMemo(() => parseRoomingList(text), [text]);
  const bad = rows.filter((r) => r.errors.length);
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) setText(await file.text());
  };
  const save = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/api/v1/groups/{id}/rooming-list', {
          params: { header: ph(property.id), path: { id: group.id } },
          body: { rows: rows.map((r) => ({ adults: 1, children: 0, ...r.row }) as { guestName: string; roomTypeCode: string; adults: number; children: number }) },
        }),
      ),
    onSuccess: (r) => {
      toast({ title: t('grp.import.ok', { count: r.created }), kind: 'ok' });
      invalidate();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={t('grp.import.title')}
      width={760}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!rows.length || bad.length > 0 || rows.length > 200 || save.isPending} onClick={() => { setError(null); save.mutate(); }}>
            {t('grp.import.submit', { count: rows.length })}
          </Button>
        </>
      }
    >
      <p className="m-0 text-xs text-muted">{t('grp.import.hint')}</p>
      <div className="flex items-center gap-2">
        <label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded border border-control bg-surface px-3 hover:bg-raised">
          <FileUp size={14} /> {t('grp.import.file')}
          <input type="file" accept=".csv,.txt,text/csv,text/plain" className="sr-only" onChange={(e) => void onFile(e)} />
        </label>
      </div>
      <Textarea aria-label={t('grp.import.paste')} placeholder={'Nama\tTipe\tTelepon\nBudi Santoso\tSTD\t08123456789'} rows={6} className="font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} />
      {rows.length > 0 && (
        <>
          <span className="text-xs text-muted">{t('grp.import.rows', { count: rows.length })}</span>
          <div className="max-h-[240px] overflow-auto rounded border border-line-soft">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-raised text-left text-muted">
                  <th className="px-2 py-1 font-medium">#</th>
                  <th className="px-2 py-1 font-medium">{t('rsv.guest')}</th>
                  <th className="px-2 py-1 font-medium">{t('grp.detail.roomType')}</th>
                  <th className="px-2 py-1 font-medium">{t('rsv.stay')}</th>
                  <th className="px-2 py-1 font-medium">{t('rsv.pax')}</th>
                  <th className="px-2 py-1 font-medium">{t('rsv.form.phone')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.line} className={clsx(r.errors.length && 'bg-danger-bg')}>
                    <td className="num px-2 py-1 text-muted">{r.line}</td>
                    <td className="px-2 py-1">{r.row.guestName ?? '—'}</td>
                    <td className="px-2 py-1 font-mono">{r.row.roomTypeCode ?? '—'}</td>
                    <td className="num px-2 py-1 whitespace-nowrap">
                      {formatDate(r.row.arrivalDate ?? group.arrivalDate, lang, false)} – {formatDate(r.row.departureDate ?? group.departureDate, lang, false)}
                    </td>
                    <td className="num px-2 py-1">{t('rsv.paxValue', { adults: r.row.adults ?? 1, children: r.row.children ?? 0 })}</td>
                    <td className="num px-2 py-1">{r.row.phone ?? r.row.email ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {bad.slice(0, 5).map((r) => (
        <p key={r.line} className="m-0 text-xs text-danger">{t('grp.import.invalid', { line: r.line, fields: r.errors.map((e) => t(`grp.import.field.${e}`)).join(', ') })}</p>
      ))}
      <ErrorBox error={error} />
    </Dialog>
  );
}

function CancelGroupDialog({ property, group, onClose }: { property: AccessibleProperty; group: Group; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const invalidate = useInvalidateGroups();
  const [reason, setReason] = useState('');
  const [waive, setWaive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () =>
      unwrap(await api.POST('/api/v1/groups/{id}/cancel', { params: { header: ph(property.id), path: { id: group.id } }, body: { version: group.version, reason: reason.trim(), waivePenalty: waive } })),
    onSuccess: () => {
      toast({ title: t('grp.cancelDialog.ok'), kind: 'ok' });
      invalidate();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={t('grp.cancelDialog.title', { number: group.number })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('grp.cancelDialog.keep')}</Button>
          <Button variant="danger" disabled={reason.trim().length < 3 || save.isPending} onClick={() => save.mutate()}>{t('grp.cancelDialog.confirm')}</Button>
        </>
      }
    >
      <p className="m-0 text-fg-2">{t('grp.cancelDialog.hint')}</p>
      <Field label={t('grp.cancelDialog.reason')} htmlFor="gc-reason"><Input id="gc-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      {can(property, 'group:approve') && (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={waive} onChange={(e) => setWaive(e.target.checked)} /> {t('grp.cancelDialog.waive')}
        </label>
      )}
      <ErrorBox error={error} />
    </Dialog>
  );
}
