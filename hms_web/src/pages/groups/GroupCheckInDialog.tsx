import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { Check } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, unwrap, type Schemas } from '../../api/client';
import { type AccessibleProperty } from '../../auth/AuthProvider';
import { useToast } from '../../components/Toaster';
import { Button, Dialog, Spinner } from '../../components/ui';
import { type Group } from '../../lib/groups';
import { HK_CODE } from '../../lib/rack';
import { ph } from '../../lib/queries';
import { ErrorBox, errText } from '../frontdesk/StayPage';

type Arrivals = Schemas['GroupArrivals'];
type Result = Schemas['GroupCheckInResult'];

/** Check-in banyak reservasi grup sekaligus; tiap reservasi diproses terpisah oleh server. */
export function GroupCheckInDialog({ property, group, onClose }: { property: AccessibleProperty; group: Group; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const arrivals = useQuery({
    queryKey: ['group', group.id, 'arrivals'],
    queryFn: async () => unwrap(await api.GET('/api/v1/groups/{id}/arrivals', { params: { header: ph(property.id), path: { id: group.id } } })),
  });
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [autoAssign, setAutoAssign] = useState(true);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = useMemo(() => arrivals.data?.reservations ?? [], [arrivals.data]);
  // default: semua yang tidak punya kendala identitas
  const selected = picked ?? new Set(list.filter((r) => !r.issue).map((r) => r.id));
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };
  const run = useMutation({
    mutationFn: async () =>
      unwrap(await api.POST('/api/v1/groups/{id}/check-in', { params: { header: ph(property.id), path: { id: group.id } }, body: { reservationIds: [...selected], autoAssign } })),
    onSuccess: (r) => {
      setResult(r);
      setPicked(null);
      toast({ title: t('grp.checkIn.ok', { n: r.checkedIn, rooms: r.rooms }), kind: r.skipped ? 'warn' : 'ok' });
      for (const k of [['group'], ['groups'], ['reservations'], ['reservation'], ['stays'], ['rooms']]) void queryClient.invalidateQueries({ queryKey: k });
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  const byId = new Map(result?.results.map((r) => [r.reservationId, r]));

  return (
    <Dialog
      title={t('grp.checkIn.title', { number: group.number })}
      onClose={onClose}
      width={720}
      footer={
        <>
          <Button onClick={onClose}>{t('common.close')}</Button>
          <Button variant="primary" disabled={!selected.size || run.isPending} onClick={() => { setError(null); run.mutate(); }}>
            {t('grp.checkIn.submit', { n: selected.size })}
          </Button>
        </>
      }
    >
      {arrivals.isPending ? (
        <Spinner label={t('common.loading')} />
      ) : list.length === 0 ? (
        <p className="m-0 text-muted">{t('grp.checkIn.none')}</p>
      ) : (
        <>
          <FreeRooms data={arrivals.data!} />
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={autoAssign} onChange={(e) => setAutoAssign(e.target.checked)} /> {t('grp.checkIn.autoAssign')}
          </label>
          <div className="overflow-x-auto rounded border border-line-soft">
            <table className="w-full min-w-[560px] border-collapse">
              <thead>
                <tr className="text-left text-muted">
                  <th className="w-8 border-b border-line-soft px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label={t('grp.checkIn.all')}
                      checked={selected.size === list.length}
                      onChange={(e) => setPicked(new Set(e.target.checked ? list.map((r) => r.id) : []))}
                    />
                  </th>
                  <th className="border-b border-line-soft px-2 py-2 font-medium">{t('rsv.number')}</th>
                  <th className="border-b border-line-soft px-2 py-2 font-medium">{t('rsv.guest')}</th>
                  <th className="border-b border-line-soft px-2 py-2 font-medium">{t('rsv.rooms')}</th>
                  <th className="border-b border-line-soft px-3 py-2 font-medium">{t('grp.checkIn.state')}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => {
                  const res = byId.get(r.id);
                  return (
                    <tr key={r.id} className={clsx(res?.ok && 'bg-hk-vc/40')}>
                      <td className="border-b border-line-soft px-3 align-top">
                        <input type="checkbox" className="mt-2.5" aria-label={r.number} checked={selected.has(r.id)} onChange={() => toggle(r.id)} />
                      </td>
                      <td className="border-b border-line-soft px-2 py-2 align-top font-mono text-xs">{r.number}</td>
                      <td className="border-b border-line-soft px-2 py-2 align-top">
                        {r.rooms.map((l) => l.guestName).filter(Boolean)[0] ?? r.guest}
                        {r.issue && <span className="block text-xs text-danger">{t(`grp.checkIn.issue_.${r.issue}`)}</span>}
                      </td>
                      <td className="border-b border-line-soft px-2 py-2 align-top">
                        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                          {r.rooms.map((l) => (
                            <li key={l.id} className="num flex items-center gap-1.5">
                              <span className="font-mono text-xs text-muted">{l.roomType.code}</span>
                              {l.room ? <span>{l.room.number} <span className="text-xs text-muted">{HK_CODE[l.room.hkStatus]}</span></span> : <span className="text-muted">—</span>}
                              {l.issue && <span className={clsx('text-xs', l.issue === 'ROOM_NOT_READY' ? 'text-danger' : 'text-warn-fg')}>{t(`grp.checkIn.issue_.${l.issue}`)}</span>}
                            </li>
                          ))}
                        </ul>
                      </td>
                      <td className="border-b border-line-soft px-3 py-2 align-top text-xs">
                        {res ? (
                          res.ok ? (
                            <span className="flex items-center gap-1 text-ok"><Check size={13} aria-hidden="true" /> {res.rooms.join(', ')}</span>
                          ) : (
                            <span className="text-danger">{res.message}</span>
                          )
                        ) : (
                          <span className="text-muted">{t(`rsv.status_.${r.status}`)}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {result && result.skipped > 0 && <p className="m-0 text-xs text-muted">{t('grp.checkIn.skipped', { n: result.skipped })}</p>}
        </>
      )}
      <ErrorBox error={error} />
    </Dialog>
  );
}

function FreeRooms({ data }: { data: Arrivals }) {
  const { t } = useTranslation();
  const types = new Map(data.reservations.flatMap((r) => r.rooms.map((l) => [l.roomType.id, l.roomType.code] as const)));
  const entries = Object.entries(data.freeRooms);
  if (!entries.length) return null;
  return (
    <p className="num m-0 text-xs text-muted">
      {t('grp.checkIn.free')}: {entries.map(([id, n]) => `${types.get(id) ?? '?'} ${n}`).join(' · ')}
    </p>
  );
}
