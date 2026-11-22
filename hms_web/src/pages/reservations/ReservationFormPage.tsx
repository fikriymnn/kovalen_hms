/**
 * Form reservasi (baru dan ubah). Dirancang untuk keyboard:
 * Tab berurutan dari tanggal → tamu → kamar → detail, Ctrl+Enter menyimpan.
 * Harga dihitung server (quote) setiap isian berubah; ketersediaan per tipe tampil di pilihan tipe kamar.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { clsx } from 'clsx';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, isApiError, unwrap } from '../../api/client';
import { can, type AccessibleProperty } from '../../auth/AuthProvider';
import { useToast } from '../../components/Toaster';
import { Button, Field, Input, Kbd, Select, Spinner, Textarea } from '../../components/ui';
import { useCompanies, useCompanyContracts } from '../../lib/ar';
import { useGroups } from '../../lib/groups';
import { usePropertyFromRoute } from '../../lib/property';
import { formatDate, ph, useBusinessDate, useRooms, useRoomTypes } from '../../lib/queries';
import { HK_CODE } from '../../lib/rack';
import {
  addDays,
  isYmd,
  money,
  nightsBetween,
  parseMoney,
  SOURCES,
  textOf,
  useAvailability,
  useRatePlans,
  useReservation,
  type LineInput,
  type Reservation,
  type ReservationSource,
} from '../../lib/reservations';
import { GuestPicker, type GuestChoice } from './GuestPicker';

interface Line {
  key: string;
  roomTypeId: string;
  ratePlanId: string;
  adults: number;
  children: number;
  guestName: string;
  roomId: string | null;
  manual: string;
}

interface FormState {
  arrival: string;
  nights: number;
  guest: GuestChoice;
  status: 'CONFIRMED' | 'TENTATIVE';
  source: ReservationSource;
  channelRef: string;
  companyId: string;
  groupId: string;
  billing: Reservation['billing'];
  notes: string;
  specialRequests: string;
  lines: Line[];
}

let seq = 0;
const newKey = () => `l${++seq}`;

function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

export function NewReservationPage() {
  const property = usePropertyFromRoute();
  const bd = useBusinessDate(property.id).data?.businessDate;
  const search = useSearch({ strict: false }) as { arrival?: string; roomTypeId?: string; groupId?: string };
  if (!bd) return <PageLoading />;
  const arrival = search.arrival && isYmd(search.arrival) && search.arrival >= bd ? search.arrival : bd;
  const initial: FormState = {
    arrival,
    nights: 1,
    guest: null,
    status: 'CONFIRMED',
    source: 'PHONE',
    channelRef: '',
    companyId: '',
    groupId: search.groupId ?? '',
    billing: 'GUEST_PAYS',
    notes: '',
    specialRequests: '',
    lines: [{ key: newKey(), roomTypeId: search.roomTypeId ?? '', ratePlanId: '', adults: 2, children: 0, guestName: '', roomId: null, manual: '' }],
  };
  return <ReservationForm property={property} businessDate={bd} initial={initial} />;
}

/** Walk-in: tiba hari ini, kamar dipilih langsung, simpan = check-in. */
export function WalkInPage() {
  const property = usePropertyFromRoute();
  const bd = useBusinessDate(property.id).data?.businessDate;
  if (!bd) return <PageLoading />;
  const initial: FormState = {
    arrival: bd,
    nights: 1,
    guest: null,
    status: 'CONFIRMED',
    source: 'WALK_IN',
    channelRef: '',
    companyId: '',
    groupId: '',
    billing: 'GUEST_PAYS',
    notes: '',
    specialRequests: '',
    lines: [{ key: newKey(), roomTypeId: '', ratePlanId: '', adults: 2, children: 0, guestName: '', roomId: null, manual: '' }],
  };
  return <ReservationForm property={property} businessDate={bd} initial={initial} walkIn />;
}

export function EditReservationPage() {
  const property = usePropertyFromRoute();
  const { id } = useParams({ strict: false }) as { id: string };
  const bd = useBusinessDate(property.id).data?.businessDate;
  const rsv = useReservation(property.id, id);
  if (!bd || !rsv.data) return <PageLoading />;
  const r = rsv.data;
  const initial: FormState = {
    arrival: r.arrivalDate,
    nights: r.nights,
    guest: { mode: 'existing', guest: r.guest },
    status: r.status === 'TENTATIVE' ? 'TENTATIVE' : 'CONFIRMED',
    source: r.source,
    channelRef: r.channelRef ?? '',
    companyId: r.company?.id ?? '',
    groupId: r.group?.id ?? '',
    billing: r.billing,
    notes: r.notes ?? '',
    specialRequests: r.specialRequests ?? '',
    lines: r.rooms.map((l) => ({
      key: newKey(),
      roomTypeId: l.roomType.id,
      ratePlanId: l.ratePlan.id,
      adults: l.adults,
      children: l.children,
      guestName: l.guestName ?? '',
      roomId: l.room?.id ?? null,
      manual: l.rateOverride && l.nights.every((n) => n.amount === l.nights[0]?.amount) ? String(Number(l.nights[0]?.amount ?? 0)) : '',
    })),
  };
  return <ReservationForm property={property} businessDate={bd} initial={initial} existing={r} />;
}

function PageLoading() {
  const { t } = useTranslation();
  return (
    <div className="p-6">
      <Spinner label={t('common.loading')} />
    </div>
  );
}

function ReservationForm({ property, businessDate, initial, existing, walkIn = false }: { property: AccessibleProperty; businessDate: string; initial: FormState; existing?: Reservation; walkIn?: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [f, setF] = useState<FormState>(initial);
  const [serverError, setServerError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const canOverride = can(property, 'reservation:approve');

  const types = useRoomTypes(property.id);
  const companies = useCompanies(property.id, '', false, !walkIn && can(property, 'company:read')).data ?? [];
  const canPickGroup = !walkIn && !existing && can(property, 'group:read');
  const groups = (useGroups(property.id, { from: businessDate }, canPickGroup).data?.items ?? []).filter((g) => g.status !== 'CANCELLED');
  const allRooms = useRooms(property.id, false, walkIn);
  const plans = useRatePlans(property.id);
  const departure = f.nights >= 1 && isYmd(f.arrival) ? addDays(f.arrival, f.nights) : '';
  const avail = useAvailability(property.id, f.arrival, departure);

  // nilai awal: rate plan & tipe kamar pertama
  const contracts = useCompanyContracts(property.id, f.companyId, can(property, 'company:read'));
  const contractIds = new Set((contracts.data ?? []).map((c) => c.ratePlanId));
  /** rate kontrak (restricted) hanya untuk perusahaan yang punya kontrak; plan yang sudah terpilih tetap tampil */
  const plansFor = (current: string) => (plans.data ?? []).filter((p) => !p.restricted || contractIds.has(p.id) || p.id === current);
  const firstPlan = (plans.data ?? []).find((p) => !p.restricted)?.id ?? '';
  const firstType = types.data?.[0]?.id ?? '';
  if ((firstPlan && f.lines.some((l) => !l.ratePlanId)) || (firstType && f.lines.some((l) => !l.roomTypeId))) {
    setF((s) => ({ ...s, lines: s.lines.map((l) => ({ ...l, ratePlanId: l.ratePlanId || firstPlan, roomTypeId: l.roomTypeId || firstType })) }));
  }

  const availableByType = useMemo(() => {
    const m = new Map<string, number>();
    for (const rt of avail.data?.roomTypes ?? []) m.set(rt.roomTypeId, rt.nights.length ? Math.min(...rt.nights.map((n) => n.available)) : rt.capacity);
    return m;
  }, [avail.data]);

  const setLine = (key: string, patch: Partial<Line>) =>
    setF((s) => ({
      ...s,
      lines: s.lines.map((l) => (l.key === key ? { ...l, ...patch, ...(patch.roomTypeId && patch.roomTypeId !== l.roomTypeId ? { roomId: null } : {}) } : l)),
    }));

  const addLine = () =>
    setF((s) => {
      const last = s.lines[s.lines.length - 1];
      return { ...s, lines: [...s.lines, { key: newKey(), roomTypeId: last?.roomTypeId ?? firstType, ratePlanId: last?.ratePlanId ?? firstPlan, adults: 2, children: 0, guestName: '', roomId: null, manual: '' }] };
    });

  // ---------- payload ----------
  const lineInputs = useMemo((): LineInput[] | null => {
    if (!departure || f.arrival < businessDate) return null;
    const nights = Array.from({ length: f.nights }, (_, i) => addDays(f.arrival, i));
    const out: LineInput[] = [];
    for (const l of f.lines) {
      if (!l.roomTypeId || !l.ratePlanId) return null;
      const manual = canOverride && l.manual.trim() ? parseMoney(l.manual) : null;
      if (canOverride && l.manual.trim() && !manual) return null;
      out.push({
        roomTypeId: l.roomTypeId,
        ratePlanId: l.ratePlanId,
        arrivalDate: f.arrival,
        departureDate: departure,
        adults: l.adults,
        children: l.children,
        roomId: l.roomId,
        guestName: l.guestName.trim() || null,
        ...(manual ? { nights: nights.map((date) => ({ date, amount: manual })) } : {}),
      });
    }
    return out;
  }, [f.arrival, f.nights, f.lines, departure, businessDate, canOverride]);

  const quoteKey = useDebounced(lineInputs, 250);
  const quote = useQuery({
    queryKey: ['quote', property.id, quoteKey, f.groupId, f.companyId],
    enabled: Boolean(quoteKey?.length),
    retry: false,
    queryFn: async () =>
      unwrap(await api.POST('/api/v1/reservations/quote', { params: { header: ph(property.id) }, body: { rooms: quoteKey!, ...(f.groupId ? { groupId: f.groupId } : {}), ...(f.companyId ? { companyId: f.companyId } : {}) } })),
  });

  const guestBody = () => {
    const g = f.guest;
    if (!g) return null;
    if (g.mode === 'existing') return { guestId: g.guest.id };
    const n = g.guest;
    return {
      guest: {
        fullName: n.fullName.trim(),
        phone: n.phone.trim() || null,
        email: n.email.trim() || null,
        idType: n.idType || null,
        idNumber: n.idNumber.trim() || null,
        nationality: n.nationality.trim() || null,
      },
    };
  };

  const save = useMutation({
    mutationFn: async () => {
      const guest = guestBody();
      if (!guest || !lineInputs) throw new Error('invalid');
      const header = {
        source: f.source,
        channelRef: f.channelRef.trim() || null,
        companyId: f.companyId || null,
        billing: f.companyId ? f.billing : ('GUEST_PAYS' as const),
        notes: f.notes.trim() || null,
        specialRequests: f.specialRequests.trim() || null,
      };
      if (walkIn) {
        return unwrap(
          await api.POST('/api/v1/stays/walk-in', {
            params: { header: ph(property.id) },
            body: { ...guest, notes: header.notes, specialRequests: header.specialRequests, rooms: lineInputs },
          }),
        );
      }
      if (existing) {
        return unwrap(
          await api.PATCH('/api/v1/reservations/{id}', {
            params: { header: ph(property.id), path: { id: existing.id } },
            body: { version: existing.version, ...('guestId' in guest ? { guestId: guest.guestId } : {}), ...header, rooms: lineInputs },
          }),
        );
      }
      return unwrap(
        await api.POST('/api/v1/reservations', { params: { header: ph(property.id) }, body: { ...guest, status: f.status, ...header, groupId: f.groupId || null, rooms: lineInputs } }),
      );
    },
    onSuccess: (r) => {
      toast({ title: t('rsv.form.saved', { number: r.number }), kind: 'ok' });
      queryClient.setQueryData(['reservation', r.id], r);
      void queryClient.invalidateQueries({ queryKey: ['reservations'] });
      void queryClient.invalidateQueries({ queryKey: ['availability'] });
      void queryClient.invalidateQueries({ queryKey: ['stays'] });
      void queryClient.invalidateQueries({ queryKey: ['rooms'] });
      if (walkIn && r.rooms[0]) void navigate({ to: '/h/$code/reservations/$id/rooms/$lineId', params: { code: property.code, id: r.id, lineId: r.rooms[0].id } });
      else void navigate({ to: '/h/$code/reservations/$id', params: { code: property.code, id: r.id } });
    },
    onError: (err) => setServerError(isApiError(err) ? err.message : t('errors.generic')),
  });

  const guestReady = f.guest?.mode === 'existing' || (f.guest?.mode === 'new' && f.guest.guest.fullName.trim().length > 0);
  const ready = guestReady && Boolean(lineInputs) && (!walkIn || f.lines.every((l) => l.roomId)) && !save.isPending;

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    setServerError(null);
    if (ready) save.mutate();
  };

  // Ctrl+Enter = simpan
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        formRef.current?.requestSubmit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const q = quote.data;
  const quoteError = quote.error && isApiError(quote.error) ? quote.error.message : null;
  const typeById = new Map((types.data ?? []).map((rt) => [rt.id, rt]));
  const planById = new Map((plans.data ?? []).map((p) => [p.id, p]));

  return (
    <form ref={formRef} onSubmit={submit} className="flex flex-col gap-4 px-6 pt-5 pb-7">
      <div className="flex flex-col gap-1">
        <Link
          to={existing ? '/h/$code/reservations/$id' : walkIn ? '/h/$code/front-desk' : '/h/$code/reservations'}
          params={{ code: property.code, id: existing?.id ?? '' }}
          className="flex items-center gap-1 text-xs text-muted no-underline hover:text-fg"
        >
          <ArrowLeft size={12} /> {existing ? existing.number : walkIn ? t('fd.title') : t('rsv.detail.back')}
        </Link>
        <h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">{walkIn ? t('rsv.form.walkInTitle') : existing ? t('rsv.edit') : t('rsv.new')}</h1>
      </div>

      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-4">
          {/* Tanggal */}
          <section className="flex flex-col gap-3 rounded border border-line bg-surface p-4">
            <h2 className="m-0 text-sm font-semibold">{t('rsv.form.stay')}</h2>
            <div className="flex flex-wrap items-end gap-3">
              <Field label={t('rsv.form.arrival')} htmlFor="f-arrival">
                <Input id="f-arrival" type="date" min={businessDate} disabled={walkIn} value={f.arrival} onChange={(e) => setF({ ...f, arrival: e.target.value })} className="num w-[150px] disabled:bg-raised" autoFocus={!existing && !walkIn} />
              </Field>
              <Field label={t('rsv.form.nights')} htmlFor="f-nights">
                <Input
                  id="f-nights"
                  type="number"
                  min={1}
                  max={90}
                  value={f.nights}
                  onChange={(e) => setF({ ...f, nights: Math.max(1, Math.min(90, Number(e.target.value) || 1)) })}
                  className="num w-[76px]"
                />
              </Field>
              <Field label={t('rsv.form.departure')} htmlFor="f-departure">
                <Input
                  id="f-departure"
                  type="date"
                  min={isYmd(f.arrival) ? addDays(f.arrival, 1) : undefined}
                  value={departure}
                  onChange={(e) => isYmd(e.target.value) && e.target.value > f.arrival && setF({ ...f, nights: Math.min(90, nightsBetween(f.arrival, e.target.value)) })}
                  className="num w-[150px]"
                />
              </Field>
              <span className="pb-2 text-muted">
                {isYmd(f.arrival) && departure ? `${formatDate(f.arrival, lang)} → ${formatDate(departure, lang)}` : ''}
              </span>
            </div>
          </section>

          {/* Tamu */}
          <section className="flex flex-col gap-3 rounded border border-line bg-surface p-4">
            <h2 className="m-0 text-sm font-semibold">{t('rsv.form.guest')}</h2>
            <GuestPicker propertyId={property.id} value={f.guest} onChange={(guest) => setF((s) => ({ ...s, guest }))} />
          </section>

          {/* Kamar */}
          <section className="flex flex-col gap-3 rounded border border-line bg-surface p-4">
            <div className="flex items-center justify-between">
              <h2 className="m-0 text-sm font-semibold">{t('rsv.form.rooms')}</h2>
              <Button type="button" variant="ghost" onClick={addLine}>
                <Plus size={14} /> {t('rsv.form.addRoom')}
              </Button>
            </div>
            {f.lines.map((l, i) => {
              const qLine = q?.lines[i];
              const plan = planById.get(l.ratePlanId);
              return (
                <div key={l.key} className="anim-tile flex flex-col gap-2.5 rounded border border-line-soft bg-raised p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-muted uppercase">{t('rsv.form.lineTitle', { n: i + 1 })}</span>
                    <span className="flex items-center gap-3">
                      {qLine && <span className="num font-semibold">Rp {money(qLine.total)}</span>}
                      {f.lines.length > 1 && (
                        <button type="button" aria-label={t('rsv.form.remove')} onClick={() => setF((s) => ({ ...s, lines: s.lines.filter((x) => x.key !== l.key) }))} className="cursor-pointer text-muted hover:text-danger">
                          <Trash2 size={14} />
                        </button>
                      )}
                    </span>
                  </div>
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-2.5">
                    <Field label={t('rsv.form.roomType')} htmlFor={`t-${l.key}`}>
                      <Select id={`t-${l.key}`} value={l.roomTypeId} onChange={(e) => setLine(l.key, { roomTypeId: e.target.value })}>
                        {(types.data ?? []).map((rt) => {
                          const n = availableByType.get(rt.id);
                          return (
                            <option key={rt.id} value={rt.id}>
                              {rt.code} · {textOf(rt.name, lang)}
                              {n === undefined ? '' : n > 0 ? ` (${t('rsv.form.available', { n })})` : ` (${t('rsv.form.soldOut')})`}
                            </option>
                          );
                        })}
                      </Select>
                    </Field>
                    <Field label={t('rsv.form.ratePlan')} htmlFor={`p-${l.key}`} hint={plan?.includesBreakfast ? t('rsv.form.breakfast') : undefined}>
                      <Select id={`p-${l.key}`} value={l.ratePlanId} onChange={(e) => setLine(l.key, { ratePlanId: e.target.value })}>
                        {plansFor(l.ratePlanId).map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.code} · {textOf(p.name, lang)}{p.restricted ? ` · ${t('rates.contractTag')}` : ''}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <div className="flex gap-2.5">
                      <Field label={t('rsv.form.adults')} htmlFor={`a-${l.key}`}>
                        <Input id={`a-${l.key}`} type="number" min={1} max={typeById.get(l.roomTypeId)?.maxAdults ?? 9} value={l.adults} onChange={(e) => setLine(l.key, { adults: Math.max(1, Number(e.target.value) || 1) })} className="num w-[64px]" />
                      </Field>
                      <Field label={t('rsv.form.children')} htmlFor={`c-${l.key}`}>
                        <Input id={`c-${l.key}`} type="number" min={0} max={typeById.get(l.roomTypeId)?.maxChildren ?? 9} value={l.children} onChange={(e) => setLine(l.key, { children: Math.max(0, Number(e.target.value) || 0) })} className="num w-[64px]" />
                      </Field>
                    </div>
                    {walkIn && (
                      <Field label={t('rsv.form.room')} htmlFor={`r-${l.key}`}>
                        <Select id={`r-${l.key}`} value={l.roomId ?? ''} onChange={(e) => setLine(l.key, { roomId: e.target.value || null })} className="num">
                          <option value="">{t('rsv.form.pickRoom')}</option>
                          {(allRooms.data ?? [])
                            .filter((x) => x.roomTypeId === l.roomTypeId && (x.hkStatus === 'VACANT_CLEAN' || x.hkStatus === 'INSPECTED') && !f.lines.some((o) => o.key !== l.key && o.roomId === x.id))
                            .sort((a, b) => a.number.localeCompare(b.number, 'en', { numeric: true }))
                            .map((x) => (
                              <option key={x.id} value={x.id}>{x.number} · {HK_CODE[x.hkStatus]}</option>
                            ))}
                        </Select>
                      </Field>
                    )}
                    <Field label={t('rsv.form.guestName')} htmlFor={`n-${l.key}`}>
                      <Input id={`n-${l.key}`} value={l.guestName} onChange={(e) => setLine(l.key, { guestName: e.target.value })} />
                    </Field>
                    {canOverride && (
                      <Field label={t('rsv.form.manualRate')} htmlFor={`m-${l.key}`} error={l.manual.trim() && !parseMoney(l.manual) ? t('errors.generic') : undefined}>
                        <Input id={`m-${l.key}`} inputMode="numeric" className="num" placeholder={t('rsv.form.manualHint')} value={l.manual} onChange={(e) => setLine(l.key, { manual: e.target.value })} />
                      </Field>
                    )}
                  </div>
                  {qLine && (
                    <div className="num flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
                      {qLine.nights.map((n) => (
                        <span key={n.date}>
                          {formatDate(n.date, lang, false).replace(/\s\d{4}$/, '')} <span className="text-fg-2">{money(n.amount)}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </section>

          {/* Detail */}
          <section className="flex flex-col gap-3 rounded border border-line bg-surface p-4">
            <h2 className="m-0 text-sm font-semibold">{t('rsv.form.details')}</h2>
            <div className={clsx('grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3', walkIn && 'hidden')}>
              {!existing && !walkIn && (
                <Field label={t('rsv.form.statusLabel')} htmlFor="f-status">
                  <Select id="f-status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as FormState['status'] })}>
                    <option value="CONFIRMED">{t('rsv.form.confirmed')}</option>
                    <option value="TENTATIVE">{t('rsv.form.tentative')}</option>
                  </Select>
                </Field>
              )}
              {!walkIn && (
              <Field label={t('rsv.source')} htmlFor="f-source">
                <Select id="f-source" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value as ReservationSource })}>
                  {SOURCES.map((s) => (
                    <option key={s} value={s}>{t(`rsv.source_.${s}`)}</option>
                  ))}
                </Select>
              </Field>
              )}
              {canPickGroup && (
                <Field label={t('rsv.form.group')} htmlFor="f-group" hint={f.groupId ? t('rsv.form.groupHint') : undefined}>
                  <Select
                    id="f-group"
                    value={f.groupId}
                    onChange={(e) => {
                      const g = groups.find((x) => x.id === e.target.value);
                      setF({ ...f, groupId: e.target.value, companyId: f.companyId || g?.company?.id || '' });
                    }}
                  >
                    <option value="">{t('rsv.form.noGroup')}</option>
                    {groups.map((g) => <option key={g.id} value={g.id}>{g.number} · {g.name}</option>)}
                  </Select>
                </Field>
              )}
              {existing?.group && (
                <Field label={t('rsv.form.group')} htmlFor="f-group-ro">
                  <Input id="f-group-ro" disabled value={`${existing.group.number} · ${existing.group.name}`} />
                </Field>
              )}
              {!walkIn && can(property, 'company:read') && (
                <Field label={t('rsv.form.company')} htmlFor="f-company">
                  <Select id="f-company" value={f.companyId} onChange={(e) => setF({ ...f, companyId: e.target.value })}>
                    <option value="">{t('rsv.form.noCompany')}</option>
                    {companies.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
                    {f.companyId && !companies.some((c) => c.id === f.companyId) && existing?.company && <option value={existing.company.id}>{existing.company.code} · {existing.company.name}</option>}
                  </Select>
                </Field>
              )}
              {!walkIn && can(property, 'company:read') && f.companyId && (
                <Field label={t('rsv.form.billing')} htmlFor="f-billing" hint={f.billing !== 'GUEST_PAYS' ? t('rsv.form.billingHint') : undefined}>
                  <Select id="f-billing" value={f.billing} onChange={(e) => setF({ ...f, billing: e.target.value as FormState['billing'] })}>
                    {(['GUEST_PAYS', 'ROOM_TO_COMPANY', 'ALL_TO_COMPANY'] as const).map((b) => <option key={b} value={b}>{t(`rsv.form.billing_.${b}`)}</option>)}
                  </Select>
                </Field>
              )}
              {!walkIn && (
              <Field label={t('rsv.form.channelRef')} htmlFor="f-ref">
                <Input id="f-ref" className="font-mono" value={f.channelRef} onChange={(e) => setF({ ...f, channelRef: e.target.value })} />
              </Field>
              )}
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-3">
              <Field label={t('rsv.form.specialRequests')} htmlFor="f-req">
                <Textarea id="f-req" rows={2} value={f.specialRequests} onChange={(e) => setF({ ...f, specialRequests: e.target.value })} />
              </Field>
              <Field label={t('rsv.form.notes')} htmlFor="f-notes">
                <Textarea id="f-notes" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
              </Field>
            </div>
          </section>
        </div>

        {/* Ringkasan */}
        <aside className="sticky top-4 flex max-w-[380px] min-w-[280px] flex-[1_1_300px] flex-col gap-3 rounded border border-line bg-surface p-4">
          <h2 className="m-0 text-sm font-semibold">{t('rsv.form.summary')}</h2>
          {!lineInputs ? (
            <p className="m-0 text-muted">{t('rsv.form.quoteEmpty')}</p>
          ) : quoteError ? (
            <div role="alert" className="rounded border border-danger-line bg-danger-bg px-3 py-2 text-[#5C1520]">{quoteError}</div>
          ) : !q ? (
            <Spinner label={t('rsv.form.calculating')} />
          ) : (
            <dl className={clsx('num m-0 grid grid-cols-[1fr_auto] gap-y-1.5 transition-opacity', quote.isFetching && 'opacity-60')}>
              <dt className="text-muted">{t('rsv.form.roomCharge')}</dt>
              <dd className="m-0 text-right">{money(q.roomCharge)}</dd>
              {q.taxes.map((tx) => (
                <FragmentRow key={tx.code} label={tx.code} value={money(tx.amount)} />
              ))}
              <dt className="border-t border-line pt-2 font-semibold">{t('rsv.form.total')}</dt>
              <dd className="m-0 border-t border-line pt-2 text-right text-lg font-semibold">Rp {money(q.total)}</dd>
              <dt className="text-xs text-muted">{t('rsv.form.perNight')}</dt>
              <dd className="m-0 text-right text-xs text-muted">{money((Number(q.total) / f.nights / f.lines.length).toFixed(0))}</dd>
              {Number(q.depositRequired) > 0 && (
                <>
                  <dt className="pt-1.5 text-warn-fg">{t('rsv.form.deposit')}</dt>
                  <dd className="m-0 pt-1.5 text-right font-medium text-warn-fg">{money(q.depositRequired)}</dd>
                </>
              )}
            </dl>
          )}
          {q?.priceIncludesTax && <p className="m-0 text-xs text-muted">{t('rsv.form.taxIncluded')}</p>}
          {walkIn && <p className="m-0 text-xs text-muted">{t('rsv.form.walkInHint')}</p>}
          {serverError && <div role="alert" className="rounded border border-danger-line bg-danger-bg px-3 py-2 text-[#5C1520]">{serverError}</div>}
          <Button type="submit" variant="primary" size="lg" disabled={!ready || Boolean(quoteError)}>
            {walkIn ? t('rsv.form.walkInSave') : existing ? t('rsv.form.saveChanges') : t('rsv.form.save')}
            <Kbd dark>Ctrl ↵</Kbd>
          </Button>
        </aside>
      </div>
    </form>
  );
}

function FragmentRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="m-0 text-right">{value}</dd>
    </>
  );
}
