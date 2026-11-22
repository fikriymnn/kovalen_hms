import { useMutation, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { X } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, isApiError, unwrap } from '../api/client';
import { can } from '../auth/AuthProvider';
import { useToast } from '../components/Toaster';
import { Button, Field, Input, Spinner } from '../components/ui';
import { usePropertyFromRoute } from '../lib/property';
import { ph, useRooms, useRoomTypes, type Room } from '../lib/queries';
import { GROUP_TILE, HK_GROUP } from '../lib/rack';

export function RoomsPage() {
  const { t, i18n } = useTranslation();
  const property = usePropertyFromRoute();
  const [showInactive, setShowInactive] = useState(false);
  const [q, setQ] = useState('');
  const [typeId, setTypeId] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const rooms = useRooms(property.id, showInactive);
  const types = useRoomTypes(property.id);
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const canEdit = can(property, 'room:update');

  const rows = useMemo(() => {
    const collator = new Intl.Collator('en', { numeric: true });
    return (rooms.data ?? [])
      .filter((r) => (!q || r.number.toLowerCase().includes(q.toLowerCase())) && (!typeId || r.roomTypeId === typeId))
      .sort((a, b) => collator.compare(a.number, b.number));
  }, [rooms.data, q, typeId]);
  const selected = rows.find((r) => r.id === selectedId) ?? (rooms.data ?? []).find((r) => r.id === selectedId) ?? null;

  return (
    <div className="flex flex-col gap-3.5 px-6 pt-5 pb-7">
      <div className="flex flex-col gap-1">
        <div className="text-xs text-muted">{t('rooms.breadcrumb')}</div>
        <h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">{t('rooms.title')}</h1>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label={t('rooms.searchNumber')} placeholder={t('rooms.searchNumber')} value={q} onChange={(e) => setQ(e.target.value)} className="w-40" />
        <select aria-label={t('rooms.type')} value={typeId} onChange={(e) => setTypeId(e.target.value)} className="h-8 rounded border border-control bg-surface px-2 text-fg">
          <option value="">{t('rooms.allTypes')}</option>
          {(types.data ?? []).map((rt) => (
            <option key={rt.id} value={rt.id}>
              {rt.code} · {(rt.name as Record<string, string>)[lang] ?? rt.name.id}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-fg-2">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> {t('rooms.showInactive')}
        </label>
        <span className="ml-auto text-muted">{t('rooms.count', { count: rows.length })}</span>
      </div>

      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-[999_1_520px] overflow-x-auto rounded border border-line bg-surface">
          {rooms.isPending ? (
            <div className="p-4"><Spinner label={t('common.loading')} /></div>
          ) : (
            <table className="w-full min-w-[640px] border-collapse">
              <thead>
                <tr className="bg-raised text-left text-muted">
                  <th className="w-[72px] border-b border-line px-3 py-2 font-medium">{t('rooms.number')}</th>
                  <th className="border-b border-line px-3 py-2 font-medium">{t('rooms.type')}</th>
                  <th className="border-b border-line px-3 py-2 font-medium">{t('rooms.floor')}</th>
                  <th className="border-b border-line px-3 py-2 font-medium">{t('rooms.hk')}</th>
                  <th className="border-b border-line px-3 py-2 font-medium">{t('rooms.notes')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => setSelectedId(r.id)}
                    className={clsx('cursor-pointer hover:bg-raised', r.id === selectedId && 'bg-[color-mix(in_srgb,var(--accent)_6%,white)] shadow-[inset_3px_0_0_var(--accent)]', !r.isActive && 'text-muted')}
                  >
                    <td className="h-[34px] border-b border-line-soft px-3">
                      <button type="button" className="num cursor-pointer font-semibold" onClick={() => setSelectedId(r.id)}>
                        {r.number}
                      </button>
                      {!r.isActive && <span className="ml-1.5 text-[11px]">({t('rooms.inactiveTag')})</span>}
                    </td>
                    <td className="border-b border-line-soft px-3">{r.roomType.code}</td>
                    <td className="border-b border-line-soft px-3">{r.floor?.code ?? '—'}</td>
                    <td className="border-b border-line-soft px-3">
                      <span className={clsx('inline-block rounded-sm px-2 py-0.5 text-xs', GROUP_TILE[HK_GROUP[r.hkStatus]])}>{t(`hk.${r.hkStatus}`)}</span>
                    </td>
                    <td className="border-b border-line-soft px-3 text-fg-2">{r.notes || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {selected && <RoomPanel key={selected.id} room={selected} canEdit={canEdit} propertyId={property.id} onClose={() => setSelectedId(null)} />}
      </div>
    </div>
  );
}

function RoomPanel({ room, canEdit, propertyId, onClose }: { room: Room; canEdit: boolean; propertyId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [notes, setNotes] = useState(room.notes ?? '');
  const [isActive, setIsActive] = useState(room.isActive);
  const [conflict, setConflict] = useState(false);

  // Versi kamar berubah (data dimuat ulang) → peringatan konflik tidak relevan lagi
  const [seenVersion, setSeenVersion] = useState(room.version);
  if (seenVersion !== room.version) {
    setSeenVersion(room.version);
    setConflict(false);
  }

  const save = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.PATCH('/api/v1/rooms/{id}', {
          params: { header: ph(propertyId), path: { id: room.id } },
          body: { version: room.version, notes: notes.trim() || null, isActive },
        }),
      ),
    onSuccess: () => {
      toast({ title: t('rooms.saved', { number: room.number }), kind: 'ok' });
      void queryClient.invalidateQueries({ queryKey: ['rooms'] });
    },
    onError: (err) => {
      if (isApiError(err, 'VERSION_CONFLICT')) setConflict(true);
      else toast({ title: isApiError(err) ? err.message : t('errors.generic'), kind: 'error' });
    },
  });

  const reload = () => {
    setNotes(room.notes ?? '');
    setIsActive(room.isActive);
    setConflict(false);
    void queryClient.invalidateQueries({ queryKey: ['rooms'] });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <aside aria-label={t('rooms.edit', { number: room.number })} className="anim-rise flex max-w-[360px] min-w-[280px] flex-[1_1_300px] flex-col rounded border border-line bg-surface" style={{ animationDuration: '.3s' }}>
      <div className="flex items-center justify-between border-b border-line-soft px-4 py-3">
        <span className="text-sm font-semibold">{t('rooms.edit', { number: room.number })}</span>
        <button type="button" aria-label={t('common.close')} onClick={onClose} className="cursor-pointer text-muted hover:text-fg">
          <X size={16} />
        </button>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-3.5 p-4">
        <dl className="m-0 grid grid-cols-[96px_1fr] gap-y-2">
          <dt className="text-muted">{t('rooms.type')}</dt>
          <dd className="m-0">{room.roomType.code}</dd>
          <dt className="text-muted">{t('rooms.floor')}</dt>
          <dd className="m-0">{room.floor?.code ?? '—'}</dd>
          <dt className="text-muted">{t('rooms.hk')}</dt>
          <dd className="m-0">{t(`hk.${room.hkStatus}`)}</dd>
        </dl>
        <Field label={t('rooms.notes')} htmlFor="notes">
          <textarea id="notes" rows={3} disabled={!canEdit} value={notes} onChange={(e) => setNotes(e.target.value)} className="resize-y rounded border border-control px-2.5 py-2 disabled:bg-raised" />
        </Field>
        <label className="flex items-center gap-2">
          <input type="checkbox" disabled={!canEdit} checked={isActive} onChange={(e) => setIsActive(e.target.checked)} /> {t('rooms.activeLabel')}
        </label>
        {conflict && (
          <div role="alert" className="rounded border border-danger-line bg-danger-bg px-3 py-2.5 leading-snug text-[#5C1520]">
            {t('rooms.conflict')}
          </div>
        )}
        {!canEdit && <p className="m-0 text-xs text-muted">{t('rooms.readOnly')}</p>}
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted">{t('rooms.version', { v: room.version })}</span>
          {canEdit && (
            <span className="flex gap-2">
              {conflict && (
                <Button type="button" onClick={reload}>
                  {t('common.reload')}
                </Button>
              )}
              <Button type="submit" variant="primary" disabled={save.isPending || conflict}>
                {t('common.save')}
              </Button>
            </span>
          )}
        </div>
      </form>
    </aside>
  );
}
