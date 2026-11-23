import { useMutation } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, unwrap } from '../../api/client';
import { type AccessibleProperty } from '../../auth/AuthProvider';
import { useToast } from '../../components/Toaster';
import { Button, Input, Select, Spinner } from '../../components/ui';
import { useChecklists, type Checklists } from '../../lib/housekeeping';
import { usePropertyFromRoute } from '../../lib/property';
import { ph } from '../../lib/queries';
import { textOf } from '../../lib/reservations';
import { ErrorBox, errText } from '../frontdesk/StayPage';
import { useInvalidateHk } from './BoardPage';
import { HkHeader } from './HkTabs';

const useLang = () => (useTranslation().i18n.language === 'en' ? 'en' : 'id');

/** Kredit bersih per tipe kamar + template checklist (umum dan per tipe). */
export function HkSettingsPage() {
  const { t } = useTranslation();
  const property = usePropertyFromRoute();
  const data = useChecklists(property.id);
  return (
    <div className="flex flex-col gap-4 px-6 pt-5 pb-7">
      <HkHeader property={property} title={t('hkb.settings.title')} />
      {data.isPending ? (
        <Spinner label={t('common.loading')} />
      ) : data.isError ? (
        <p className="m-0 text-danger">{errText(data.error, t('errors.generic'))}</p>
      ) : (
        <div className="flex flex-wrap items-start gap-4">
          <Credits key={JSON.stringify(data.data.roomTypes.map((r) => r.roomType.cleaningCredits))} property={property} data={data.data} />
          <ChecklistEditor property={property} data={data.data} />
        </div>
      )}
    </div>
  );
}

function Credits({ property, data }: { property: AccessibleProperty; data: Checklists }) {
  const { t } = useTranslation();
  const lang = useLang();
  const toast = useToast();
  const invalidate = useInvalidateHk();
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(data.roomTypes.map((r) => [r.roomType.id, String(r.roomType.cleaningCredits)])));
  const [error, setError] = useState<string | null>(null);
  const invalid = Object.values(v).some((x) => !/^\d{1,2}$/.test(x) || Number(x) > 20);
  const save = useMutation({
    mutationFn: async () =>
      unwrap(await api.PUT('/api/v1/housekeeping/credits', { params: { header: ph(property.id) }, body: { items: Object.entries(v).map(([roomTypeId, x]) => ({ roomTypeId, cleaningCredits: Number(x) })) } })),
    onSuccess: () => {
      toast({ title: t('hkb.settings.creditsSaved'), kind: 'ok' });
      invalidate();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <section className="flex max-w-[380px] min-w-[280px] flex-[1_1_300px] flex-col gap-3 rounded border border-line bg-surface p-4">
      <h2 className="m-0 text-sm font-semibold">{t('hkb.settings.credits')}</h2>
      <p className="m-0 text-xs text-muted">{t('hkb.settings.creditsHint')}</p>
      <table className="w-full border-collapse">
        <tbody>
          {data.roomTypes.map((r) => (
            <tr key={r.roomType.id}>
              <td className="h-[38px] border-b border-line-soft pr-2">
                <span className="font-mono text-xs font-medium">{r.roomType.code}</span> <span className="text-fg-2">{textOf(r.roomType.name, lang)}</span>
              </td>
              <td className="w-20 border-b border-line-soft">
                <Input aria-label={r.roomType.code} inputMode="numeric" className="num w-full text-right" value={v[r.roomType.id] ?? ''} onChange={(e) => setV({ ...v, [r.roomType.id]: e.target.value })} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ErrorBox error={error} />
      <Button variant="dark" disabled={invalid || save.isPending} onClick={() => { setError(null); save.mutate(); }}>{t('common.save')}</Button>
    </section>
  );
}

function ChecklistEditor({ property, data }: { property: AccessibleProperty; data: Checklists }) {
  const { t } = useTranslation();
  const lang = useLang();
  const [scope, setScope] = useState<string>('');
  const items = scope ? (data.roomTypes.find((r) => r.roomType.id === scope)?.items ?? []) : data.general;
  return (
    <section className="flex min-w-[320px] flex-[999_1_520px] flex-col gap-3 rounded border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-sm font-semibold">{t('hkb.settings.checklist')}</h2>
        <Select aria-label={t('hkb.settings.scope')} value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="">{t('hkb.settings.general')}</option>
          {data.roomTypes.map((r) => (
            <option key={r.roomType.id} value={r.roomType.id}>{r.roomType.code} · {textOf(r.roomType.name, lang)}{r.items.length ? '' : ` (${t('hkb.settings.usesGeneral')})`}</option>
          ))}
        </Select>
      </div>
      <Editor key={`${scope}-${items.map((i) => i.id).join(',')}`} property={property} roomTypeId={scope || null} initial={items.map((i) => ({ id: i.label.id, en: i.label.en ?? '' }))} />
    </section>
  );
}

function Editor({ property, roomTypeId, initial }: { property: AccessibleProperty; roomTypeId: string | null; initial: { id: string; en: string }[] }) {
  const { t } = useTranslation();
  const toast = useToast();
  const invalidate = useInvalidateHk();
  const [rows, setRows] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const set = (i: number, patch: Partial<{ id: string; en: string }>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const move = (i: number, d: -1 | 1) =>
    setRows((r) => {
      const n = [...r];
      const [x] = n.splice(i, 1);
      n.splice(i + d, 0, x!);
      return n;
    });
  const clean = rows.filter((r) => r.id.trim());
  const save = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.PUT('/api/v1/housekeeping/checklists', {
          params: { header: ph(property.id) },
          body: { roomTypeId, items: clean.map((r) => ({ label: { id: r.id.trim(), ...(r.en.trim() ? { en: r.en.trim() } : {}) } })) },
        }),
      ),
    onSuccess: () => {
      toast({ title: t('hkb.settings.checklistSaved'), kind: 'ok' });
      invalidate();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <>
      {roomTypeId && rows.length === 0 && <p className="m-0 text-xs text-muted">{t('hkb.settings.emptyType')}</p>}
      <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
        {rows.map((r, i) => (
          <li key={i} className="flex items-center gap-1.5">
            <span className="num w-5 text-right text-xs text-muted">{i + 1}</span>
            <Input aria-label={`${t('hkb.settings.itemId')} ${i + 1}`} className="min-w-0 flex-1" value={r.id} onChange={(e) => set(i, { id: e.target.value })} placeholder={t('hkb.settings.itemId')} />
            <Input aria-label={`${t('hkb.settings.itemEn')} ${i + 1}`} className="min-w-0 flex-1" value={r.en} onChange={(e) => set(i, { en: e.target.value })} placeholder={t('hkb.settings.itemEn')} />
            <Button variant="ghost" aria-label={t('hkb.settings.up')} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={13} /></Button>
            <Button variant="ghost" aria-label={t('hkb.settings.down')} disabled={i === rows.length - 1} onClick={() => move(i, 1)}><ArrowDown size={13} /></Button>
            <Button variant="ghost" aria-label={t('hkb.settings.remove')} onClick={() => setRows((x) => x.filter((_, j) => j !== i))}><X size={13} /></Button>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap justify-between gap-2">
        <Button onClick={() => setRows((r) => [...r, { id: '', en: '' }])} disabled={rows.length >= 40}><Plus size={14} /> {t('hkb.settings.add')}</Button>
        <Button variant="dark" disabled={save.isPending} onClick={() => { setError(null); save.mutate(); }}>{t('common.save')}</Button>
      </div>
      <ErrorBox error={error} />
    </>
  );
}
