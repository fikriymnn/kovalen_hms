/**
 * Dialog check-in: pilih/ubah kamar tiap baris (kamar siap ditandai), lengkapi identitas tamu bila kosong,
 * lalu check-in. Assign kamar dikirim dulu (berurutan), baru check-in dengan version terakhir.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { clsx } from 'clsx';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, isApiError, unwrap } from '../../api/client';
import type { AccessibleProperty } from '../../auth/AuthProvider';
import { useToast } from '../../components/Toaster';
import { Button, Dialog, Field, Input, Select, Spinner } from '../../components/ui';
import { formatDate, ph, useBusinessDate, useRooms } from '../../lib/queries';
import { HK_CODE } from '../../lib/rack';
import { OPEN_STATUSES, useReservation, type Reservation } from '../../lib/reservations';

const READY = new Set(['VACANT_CLEAN', 'INSPECTED']);
type IdType = 'KTP' | 'PASSPORT' | 'SIM' | 'KITAS' | 'OTHER';

export function CheckInDialog({ property, reservationId, onClose }: { property: AccessibleProperty; reservationId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const rsv = useReservation(property.id, reservationId);
  if (!rsv.data) {
    return (
      <Dialog title={t('fd.checkIn')} onClose={onClose}>
        <Spinner label={t('common.loading')} />
      </Dialog>
    );
  }
  return <CheckInForm property={property} r={rsv.data} onClose={onClose} />;
}

function CheckInForm({ property, r, onClose }: { property: AccessibleProperty; r: Reservation; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const bd = useBusinessDate(property.id).data?.businessDate ?? '';
  const rooms = useRooms(property.id);
  const guest = useQuery({
    queryKey: ['guest', r.guest.id],
    queryFn: async () => unwrap(await api.GET('/api/v1/guests/{id}', { params: { header: ph(property.id), path: { id: r.guest.id } } })),
  });
  const due = r.rooms.filter((l) => OPEN_STATUSES.includes(l.status) && l.arrivalDate <= bd && l.departureDate > bd);
  const [picked, setPicked] = useState<Record<string, string>>(() => Object.fromEntries(due.map((l) => [l.id, l.room?.id ?? ''])));
  const [include, setInclude] = useState<Record<string, boolean>>(() => Object.fromEntries(due.map((l) => [l.id, true])));
  const [idType, setIdType] = useState<IdType>('KTP');
  const [idNumber, setIdNumber] = useState('');
  const [error, setError] = useState<string | null>(null);
  const needsId = guest.data ? !guest.data.idNumber : false;
  const roomById = new Map((rooms.data ?? []).map((x) => [x.id, x]));
  const chosen = due.filter((l) => include[l.id]);
  const ready = chosen.length > 0 && chosen.every((l) => picked[l.id] && READY.has(roomById.get(picked[l.id]!)?.hkStatus ?? ''));

  const run = useMutation({
    mutationFn: async () => {
      let version = r.version;
      for (const l of chosen) {
        if (picked[l.id] !== (l.room?.id ?? '')) {
          const next = unwrap(
            await api.PUT('/api/v1/reservations/{id}/rooms/{lineId}/room', {
              params: { header: ph(property.id), path: { id: r.id, lineId: l.id } },
              body: { version, roomId: picked[l.id]! },
            }),
          );
          version = next.version;
        }
      }
      return unwrap(
        await api.POST('/api/v1/reservations/{id}/check-in', {
          params: { header: ph(property.id), path: { id: r.id } },
          body: { version, lineIds: chosen.map((l) => l.id), ...(needsId && idNumber.trim().length >= 3 ? { guestId: { idType, idNumber: idNumber.trim() } } : {}) },
        }),
      );
    },
    onSuccess: (next) => {
      queryClient.setQueryData(['reservation', r.id], next);
      for (const k of ['reservations', 'stays', 'rooms', 'availability', 'folios']) void queryClient.invalidateQueries({ queryKey: [k] });
      const numbers = chosen.map((l) => roomById.get(picked[l.id]!)?.number).join(', ');
      toast({ title: t('fd.checkInOk', { rooms: numbers }), kind: 'ok' });
      onClose();
      const first = next.rooms.find((l) => l.id === chosen[0]?.id);
      if (first) void navigate({ to: '/h/$code/reservations/$id/rooms/$lineId', params: { code: property.code, id: r.id, lineId: first.id } });
    },
    onError: (e) => {
      setError(isApiError(e) ? e.message : t('errors.generic'));
      void queryClient.invalidateQueries({ queryKey: ['reservation', r.id] });
    },
  });

  return (
    <Dialog
      title={t('fd.checkInTitle', { number: r.number })}
      onClose={onClose}
      width={520}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!ready || run.isPending} onClick={() => { setError(null); run.mutate(); }} data-autofocus>
            {t('fd.checkIn')}
          </Button>
        </>
      }
    >
      <div className="flex items-baseline justify-between">
        <span className="font-semibold">{r.guest.fullName}</span>
        <span className="num text-xs text-muted">{formatDate(r.arrivalDate, lang, false)} – {formatDate(r.departureDate, lang, false)}</span>
      </div>
      {due.length === 0 ? (
        <p className="m-0 text-muted">{t('fd.nothingToCheckIn')}</p>
      ) : (
        <div className="flex flex-col gap-2">
          <span className="font-medium">{t('fd.selectRooms')}</span>
          {due.map((l) => {
            const candidates = (rooms.data ?? [])
              .filter((x) => x.roomTypeId === l.roomType.id && x.hkStatus !== 'OUT_OF_ORDER' && x.hkStatus !== 'OUT_OF_SERVICE')
              .sort((a, b) => Number(READY.has(b.hkStatus)) - Number(READY.has(a.hkStatus)) || a.number.localeCompare(b.number, 'en', { numeric: true }));
            const sel = roomById.get(picked[l.id] ?? '');
            return (
              <div key={l.id} className="flex items-center gap-2.5 rounded border border-line-soft bg-raised px-3 py-2">
                <input type="checkbox" aria-label={`${l.lineNo}`} checked={include[l.id] ?? false} onChange={(e) => setInclude((s) => ({ ...s, [l.id]: e.target.checked }))} />
                <span className="w-14 font-medium">{l.roomType.code}</span>
                <Select aria-label={t('rsv.detail.room')} value={picked[l.id] ?? ''} onChange={(e) => setPicked((s) => ({ ...s, [l.id]: e.target.value }))} className="num w-[150px]">
                  <option value="">{t('rsv.detail.noRoom')}</option>
                  {candidates.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.number} · {HK_CODE[c.hkStatus]}
                    </option>
                  ))}
                </Select>
                {sel && (
                  <span className={clsx('text-xs', READY.has(sel.hkStatus) ? 'text-ok' : 'text-danger')}>
                    {READY.has(sel.hkStatus) ? t('fd.ready') : `${t('fd.notReady')} (${HK_CODE[sel.hkStatus]})`}
                  </span>
                )}
                <span className="num ml-auto text-xs text-muted">{t('rsv.paxValue', { adults: l.adults, children: l.children })}</span>
              </div>
            );
          })}
        </div>
      )}
      {needsId && (
        <div className="flex flex-col gap-2 rounded border border-warn-line bg-warn-bg p-3">
          <span className="font-medium text-warn-fg">{t('fd.idTitle')} · <span className="font-normal">{t('fd.idHint')}</span></span>
          <div className="grid grid-cols-[140px_1fr] gap-2">
            <Field label={t('rsv.form.idType')} htmlFor="ci-idtype">
              <Select id="ci-idtype" value={idType} onChange={(e) => setIdType(e.target.value as IdType)}>
                {(['KTP', 'PASSPORT', 'SIM', 'KITAS', 'OTHER'] as const).map((v) => <option key={v} value={v}>{v}</option>)}
              </Select>
            </Field>
            <Field label={t('rsv.form.idNumber')} htmlFor="ci-idno">
              <Input id="ci-idno" className="num" value={idNumber} onChange={(e) => setIdNumber(e.target.value)} />
            </Field>
          </div>
        </div>
      )}
      {error && <div role="alert" className="rounded border border-danger-line bg-danger-bg px-3 py-2 text-[#5C1520]">{error}</div>}
    </Dialog>
  );
}
