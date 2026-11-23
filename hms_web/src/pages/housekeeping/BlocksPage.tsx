import { useMutation } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, unwrap } from '../../api/client';
import { can, type AccessibleProperty } from '../../auth/AuthProvider';
import { useToast } from '../../components/Toaster';
import { Button, Dialog, Field, Input, Select, Spinner } from '../../components/ui';
import { useRoomBlocks, type RoomBlock } from '../../lib/housekeeping';
import { usePropertyFromRoute } from '../../lib/property';
import { formatDate, ph, useBusinessDate, useRooms } from '../../lib/queries';
import { addDays } from '../../lib/reservations';
import { ErrorBox, errText } from '../frontdesk/StayPage';
import { useInvalidateHk } from './BoardPage';
import { HkHeader } from './HkTabs';

const useLang = () => (useTranslation().i18n.language === 'en' ? 'en' : 'id');

export function BlocksPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const property = usePropertyFromRoute();
  const [status, setStatus] = useState<RoomBlock['status'] | undefined>('ACTIVE');
  const blocks = useRoomBlocks(property.id, status);
  const [creating, setCreating] = useState(false);
  const [releasing, setReleasing] = useState<RoomBlock | null>(null);
  const canCreate = can(property, 'housekeeping:create');

  return (
    <div className="flex flex-col gap-4 px-6 pt-5 pb-7">
      <HkHeader
        property={property}
        title={t('hkb.blocks.title')}
        actions={canCreate && <Button variant="primary" onClick={() => setCreating(true)}><Plus size={14} /> {t('hkb.blocks.new')}</Button>}
      />
      <div className="flex gap-1.5">
        {(['ACTIVE', 'RELEASED', undefined] as const).map((s) => (
          <button key={s ?? 'all'} type="button" aria-pressed={status === s} onClick={() => setStatus(s)} className={clsx('rounded border px-2.5 py-1', status === s ? 'border-fg bg-fg text-white' : 'border-control bg-surface text-fg-2 hover:bg-raised')}>
            {s ? t(`hkb.blocks.status_.${s}`) : t('common.all')}
          </button>
        ))}
      </div>
      <section className="overflow-x-auto rounded border border-line bg-surface">
        {blocks.isPending ? (
          <div className="p-4"><Spinner label={t('common.loading')} /></div>
        ) : !blocks.data?.length ? (
          <p className="m-0 px-4 py-6 text-center text-muted">{t('hkb.blocks.empty')}</p>
        ) : (
          <table className="w-full min-w-[760px] border-collapse">
            <thead>
              <tr className="text-left text-muted">
                <th className="border-b border-line-soft px-4 py-2 font-medium">{t('hkb.col.room')}</th>
                <th className="border-b border-line-soft px-2 py-2 font-medium">{t('hkb.blocks.kind')}</th>
                <th className="border-b border-line-soft px-2 py-2 font-medium">{t('hkb.blocks.period')}</th>
                <th className="border-b border-line-soft px-2 py-2 font-medium">{t('hkb.blocks.reason')}</th>
                <th className="border-b border-line-soft px-2 py-2 font-medium">{t('hkb.blocks.by')}</th>
                <th className="border-b border-line-soft px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {blocks.data.map((b) => (
                <tr key={b.id} className={clsx(b.status === 'RELEASED' && 'text-muted')}>
                  <td className="num h-[36px] border-b border-line-soft px-4 font-medium">{b.room.number} <span className="font-mono text-xs text-muted">{b.room.roomTypeCode}</span></td>
                  <td className="border-b border-line-soft px-2">
                    <span className="rounded-sm border border-hk-ooo-line bg-hk-ooo px-1.5 py-0.5 font-mono text-xs text-hk-ooo-fg" title={t(`hkb.blocks.kind_.${b.kind}`)}>{b.kind}</span>
                  </td>
                  <td className="num border-b border-line-soft px-2">{formatDate(b.fromDate, lang, false)} – {formatDate(b.toDate, lang, false)}</td>
                  <td className="border-b border-line-soft px-2">{b.reason}</td>
                  <td className="border-b border-line-soft px-2 text-xs text-fg-2">{b.createdBy?.fullName ?? '—'}</td>
                  <td className="border-b border-line-soft px-4 text-right">
                    {b.status === 'ACTIVE' && canCreate ? (
                      <Button onClick={() => setReleasing(b)}>{t('hkb.blocks.release')}</Button>
                    ) : (
                      <span className="text-xs">{t(`hkb.blocks.status_.${b.status}`)}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <p className="m-0 text-xs text-muted">{t('hkb.blocks.hint')}</p>
      {creating && <BlockDialog property={property} onClose={() => setCreating(false)} />}
      {releasing && <ReleaseDialog property={property} block={releasing} onClose={() => setReleasing(null)} />}
    </div>
  );
}

export function BlockDialog({ property, roomId, onClose }: { property: AccessibleProperty; roomId?: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const invalidate = useInvalidateHk();
  const rooms = useRooms(property.id);
  const bd = useBusinessDate(property.id).data?.businessDate ?? '';
  const [v, setV] = useState({ roomId: roomId ?? '', kind: 'OOO' as RoomBlock['kind'], fromDate: '', toDate: '', reason: '' });
  const [error, setError] = useState<string | null>(null);
  const from = v.fromDate || bd;
  const to = v.toDate || (bd ? addDays(bd, 1) : '');
  const save = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/room-blocks', { params: { header: ph(property.id) }, body: { roomId: v.roomId, kind: v.kind, fromDate: from, toDate: to, reason: v.reason.trim() } })),
    onSuccess: (b) => {
      toast({ title: t('hkb.blocks.created', { room: b.room.number, kind: b.kind }), kind: 'ok' });
      invalidate();
      onClose();
    },
    // pesan ROOM_BLOCK_ASSIGNED dari server sudah memuat nomor reservasi yang harus dipindah
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  const valid = v.roomId && from && to > from && v.reason.trim().length >= 3;
  return (
    <Dialog
      title={t('hkb.blocks.new')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!valid || save.isPending} onClick={() => { setError(null); save.mutate(); }}>{t('common.save')}</Button>
        </>
      }
    >
      <Field label={t('hkb.col.room')} htmlFor="blk-room">
        <Select id="blk-room" value={v.roomId} disabled={Boolean(roomId)} onChange={(e) => setV({ ...v, roomId: e.target.value })}>
          <option value="">—</option>
          {(rooms.data ?? []).filter((r) => r.isActive).map((r) => (
            <option key={r.id} value={r.id}>{r.number} · {r.roomType.code}</option>
          ))}
        </Select>
      </Field>
      <Field label={t('hkb.blocks.kind')} htmlFor="blk-kind" hint={t(`hkb.blocks.kindHint_.${v.kind}`)}>
        <Select id="blk-kind" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as RoomBlock['kind'] })}>
          <option value="OOO">OOO · {t('hkb.blocks.kind_.OOO')}</option>
          <option value="OOS">OOS · {t('hkb.blocks.kind_.OOS')}</option>
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('hkb.blocks.from')} htmlFor="blk-from">
          <Input id="blk-from" type="date" min={bd} value={from} onChange={(e) => setV({ ...v, fromDate: e.target.value })} />
        </Field>
        <Field label={t('hkb.blocks.to')} htmlFor="blk-to" hint={t('hkb.blocks.toHint')}>
          <Input id="blk-to" type="date" min={from ? addDays(from, 1) : bd} value={to} onChange={(e) => setV({ ...v, toDate: e.target.value })} />
        </Field>
      </div>
      <Field label={t('hkb.blocks.reason')} htmlFor="blk-reason">
        <Input id="blk-reason" value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} placeholder={t('hkb.blocks.reasonPlaceholder')} />
      </Field>
      <ErrorBox error={error} />
    </Dialog>
  );
}

function ReleaseDialog({ property, block, onClose }: { property: AccessibleProperty; block: RoomBlock; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const invalidate = useInvalidateHk();
  const [error, setError] = useState<string | null>(null);
  const release = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/room-blocks/{id}/release', { params: { header: ph(property.id), path: { id: block.id } } })),
    onSuccess: () => {
      toast({ title: t('hkb.blocks.released', { room: block.room.number }), kind: 'ok' });
      invalidate();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={t('hkb.blocks.releaseTitle', { room: block.room.number, kind: block.kind })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="dark" data-autofocus disabled={release.isPending} onClick={() => release.mutate()}>{t('hkb.blocks.release')}</Button>
        </>
      }
    >
      <p className="m-0 text-fg-2">{t('hkb.blocks.releaseHint')}</p>
      <ErrorBox error={error} />
    </Dialog>
  );
}
