import { useMutation } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { clsx } from 'clsx';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, unwrap } from '../../api/client';
import { can, type AccessibleProperty } from '../../auth/AuthProvider';
import { useToast } from '../../components/Toaster';
import { Button, Dialog, Field, Input, Spinner } from '../../components/ui';
import { useDiscrepancies, type Discrepancy } from '../../lib/housekeeping';
import { usePropertyFromRoute } from '../../lib/property';
import { formatDate, ph } from '../../lib/queries';
import { ErrorBox, errText } from '../frontdesk/StayPage';
import { useInvalidateHk } from './BoardPage';
import { HkHeader } from './HkTabs';

const useLang = () => (useTranslation().i18n.language === 'en' ? 'en' : 'id');

export function DiscrepanciesPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const property = usePropertyFromRoute();
  const [status, setStatus] = useState<Discrepancy['status'] | undefined>('OPEN');
  const list = useDiscrepancies(property.id, status);
  const [resolving, setResolving] = useState<Discrepancy | null>(null);

  return (
    <div className="flex flex-col gap-4 px-6 pt-5 pb-7">
      <HkHeader property={property} title={t('hkb.disc_.title')} />
      <div className="flex gap-1.5">
        {(['OPEN', 'RESOLVED', undefined] as const).map((s) => (
          <button key={s ?? 'all'} type="button" aria-pressed={status === s} onClick={() => setStatus(s)} className={clsx('rounded border px-2.5 py-1', status === s ? 'border-fg bg-fg text-white' : 'border-control bg-surface text-fg-2 hover:bg-raised')}>
            {s ? t(`hkb.disc_.status_.${s}`) : t('common.all')}
          </button>
        ))}
      </div>
      <section className="overflow-x-auto rounded border border-line bg-surface">
        {list.isPending ? (
          <div className="p-4"><Spinner label={t('common.loading')} /></div>
        ) : !list.data?.length ? (
          <p className="m-0 px-4 py-6 text-center text-muted">{t('hkb.disc_.empty')}</p>
        ) : (
          <table className="w-full min-w-[760px] border-collapse">
            <thead>
              <tr className="text-left text-muted">
                <th className="border-b border-line-soft px-4 py-2 font-medium">{t('hkb.col.room')}</th>
                <th className="border-b border-line-soft px-2 py-2 font-medium">{t('hkb.disc_.kind')}</th>
                <th className="border-b border-line-soft px-2 py-2 font-medium">{t('hkb.disc_.reported')}</th>
                <th className="border-b border-line-soft px-2 py-2 font-medium">{t('hkb.note')}</th>
                <th className="border-b border-line-soft px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {list.data.map((d) => (
                <tr key={d.id}>
                  <td className="num h-[38px] border-b border-line-soft px-4 font-semibold">
                    {d.reservationId ? (
                      <Link to="/h/$code/reservations/$id" params={{ code: property.code, id: d.reservationId }} className="text-accent no-underline hover:underline">{d.room.number}</Link>
                    ) : (
                      d.room.number
                    )}
                  </td>
                  <td className="border-b border-line-soft px-2">
                    <span className="font-medium">{t(`hkb.kind_.${d.kind}`)}</span>
                    <span className="block text-xs text-muted">{t(`hkb.fo_.${d.foOccupied ? 'OCCUPIED' : 'VACANT'}`)} · HK: {t(`hkb.observed_.${d.observed}`)}</span>
                  </td>
                  <td className="num border-b border-line-soft px-2 text-fg-2">{formatDate(d.businessDate, lang, false)} · {d.createdBy?.fullName ?? '—'}</td>
                  <td className="border-b border-line-soft px-2 text-fg-2">
                    {d.note ?? '—'}
                    {d.resolution && <span className="block text-xs text-ok">{d.resolution}</span>}
                  </td>
                  <td className="border-b border-line-soft px-4 text-right">
                    {d.status === 'OPEN' && can(property, 'housekeeping:create') ? <Button onClick={() => setResolving(d)}>{t('hkb.disc_.resolve')}</Button> : <span className="text-xs text-muted">{t(`hkb.disc_.status_.${d.status}`)}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <p className="m-0 text-xs text-muted">{t('hkb.disc_.hint')}</p>
      {resolving && <ResolveDialog property={property} item={resolving} onClose={() => setResolving(null)} />}
    </div>
  );
}

function ResolveDialog({ property, item, onClose }: { property: AccessibleProperty; item: Discrepancy; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const invalidate = useInvalidateHk();
  const [resolution, setResolution] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/housekeeping/discrepancies/{id}/resolve', { params: { header: ph(property.id), path: { id: item.id } }, body: { resolution: resolution.trim() } })),
    onSuccess: () => {
      toast({ title: t('hkb.disc_.resolved', { room: item.room.number }), kind: 'ok' });
      invalidate();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={t('hkb.disc_.resolveTitle', { room: item.room.number })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={resolution.trim().length < 3 || save.isPending} onClick={() => { setError(null); save.mutate(); }}>{t('hkb.disc_.resolve')}</Button>
        </>
      }
    >
      <p className="m-0 text-fg-2">{t(`hkb.kind_.${item.kind}`)}{item.note ? ` · ${item.note}` : ''}</p>
      <Field label={t('hkb.disc_.resolution')} htmlFor="ds-res">
        <Input id="ds-res" autoFocus value={resolution} onChange={(e) => setResolution(e.target.value)} placeholder={t('hkb.disc_.resolutionPlaceholder')} />
      </Field>
      <ErrorBox error={error} />
    </Dialog>
  );
}
