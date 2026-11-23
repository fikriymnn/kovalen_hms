import { useMutation } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { Star, Wand2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, unwrap } from '../../api/client';
import { can, useAuth, type AccessibleProperty } from '../../auth/AuthProvider';
import { useToast } from '../../components/Toaster';
import { Button, Dialog, Field, Input, Select, Spinner } from '../../components/ui';
import { TASK_CHIP, useAssignments, useAttendants, useChecklists, type Assignment } from '../../lib/housekeeping';
import { usePropertyFromRoute } from '../../lib/property';
import { formatDate, ph } from '../../lib/queries';
import { HK_CODE } from '../../lib/rack';
import { textOf } from '../../lib/reservations';
import { ErrorBox, errText } from '../frontdesk/StayPage';
import { useInvalidateHk } from './BoardPage';
import { HkHeader } from './HkTabs';

const useLang = () => (useTranslation().i18n.language === 'en' ? 'en' : 'id');

export function AssignmentsPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const property = usePropertyFromRoute();
  const { user } = useAuth();
  const supervisor = can(property, 'housekeeping:create');
  // petugas biasa hanya melihat tugasnya sendiri
  const [who, setWho] = useState<string>(supervisor ? '' : (user?.id ?? ''));
  const list = useAssignments(property.id, who || undefined);
  const attendants = useAttendants(property.id);
  const [generate, setGenerate] = useState(false);
  const [finishing, setFinishing] = useState<Assignment | null>(null);
  const [inspecting, setInspecting] = useState<Assignment | null>(null);
  const [moving, setMoving] = useState<Assignment | null>(null);
  const toast = useToast();
  const invalidate = useInvalidateHk();
  const start = useMutation({
    mutationFn: async (a: Assignment) => unwrap(await api.POST('/api/v1/housekeeping/assignments/{id}/start', { params: { header: ph(property.id), path: { id: a.id } }, body: { version: a.version } })),
    onSuccess: invalidate,
    onError: (e) => toast({ title: errText(e, t('errors.generic')), kind: 'error' }),
  });
  const data = list.data;
  const mine = (a: Assignment) => a.attendant.id === user?.id || supervisor;

  return (
    <div className="flex flex-col gap-4 px-6 pt-5 pb-7">
      <HkHeader
        property={property}
        title={t('hkb.assign.title')}
        actions={supervisor && <Button variant="primary" onClick={() => setGenerate(true)}><Wand2 size={14} /> {t('hkb.assign.generate')}</Button>}
      />
      {data && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="num text-fg-2">{formatDate(data.businessDate, lang)}</span>
          {supervisor && (
            <Select aria-label={t('hkb.assign.attendant')} value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">{t('hkb.assign.allAttendants')}</option>
              {(attendants.data ?? []).map((a) => (
                <option key={a.id} value={a.id}>{a.fullName}</option>
              ))}
            </Select>
          )}
          <div className="flex flex-wrap gap-2">
            {data.attendants.map((a) => (
              <span key={a.id} className="num rounded border border-line bg-surface px-2 py-1 text-xs text-fg-2">
                <span className="font-medium text-fg">{a.fullName}</span> · {t('hkb.assign.summary', { done: a.done, rooms: a.rooms, credits: a.credits })}
              </span>
            ))}
          </div>
        </div>
      )}
      <section className="overflow-x-auto rounded border border-line bg-surface">
        {list.isPending ? (
          <div className="p-4"><Spinner label={t('common.loading')} /></div>
        ) : !data?.items.length ? (
          <p className="m-0 px-4 py-6 text-center text-muted">{t('hkb.assign.empty')}</p>
        ) : (
          <table className="w-full min-w-[860px] border-collapse">
            <thead>
              <tr className="text-left text-muted">
                <th className="border-b border-line-soft px-4 py-2 font-medium">{t('hkb.col.room')}</th>
                <th className="border-b border-line-soft px-2 py-2 font-medium">{t('hkb.assign.task')}</th>
                <th className="border-b border-line-soft px-2 py-2 font-medium">{t('hkb.assign.guest')}</th>
                <th className="border-b border-line-soft px-2 py-2 font-medium">{t('hkb.assign.attendant')}</th>
                <th className="border-b border-line-soft px-2 py-2 text-right font-medium">{t('hkb.assign.credits')}</th>
                <th className="border-b border-line-soft px-2 py-2 font-medium">{t('hkb.assign.status')}</th>
                <th className="border-b border-line-soft px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {data.items.map((a) => (
                <tr key={a.id}>
                  <td className="num h-[38px] border-b border-line-soft px-4">
                    <span className="font-semibold">{a.room.number}</span> <span className="font-mono text-xs text-muted">{a.room.roomTypeCode} · {HK_CODE[a.room.hkStatus]}</span>
                    {a.room.dnd && <span className="ml-1.5 rounded-sm bg-fg px-1 text-[10px] text-white">DND</span>}
                  </td>
                  <td className="border-b border-line-soft px-2">
                    {t(`hkb.taskType_.${a.task}`)}
                    {a.priority <= 1 && <span className="ml-1.5 text-xs text-warn-fg">{t('hkb.assign.priority')}</span>}
                  </td>
                  <td className="border-b border-line-soft px-2 text-fg-2">
                    {a.isVip && <Star size={12} className="mr-1 inline align-[-1px]" aria-label="VIP" />}
                    {a.guestName ?? '—'}
                  </td>
                  <td className="border-b border-line-soft px-2">{a.attendant.fullName}</td>
                  <td className="num border-b border-line-soft px-2 text-right">{a.credits}</td>
                  <td className="border-b border-line-soft px-2">
                    <span className={clsx('rounded-sm px-1.5 py-0.5 text-xs', TASK_CHIP[a.status])}>{t(`hkb.task_.${a.status}`)}</span>
                    {a.rejectNote && a.status === 'REJECTED' && <span className="block text-xs text-danger">{a.rejectNote}</span>}
                  </td>
                  <td className="border-b border-line-soft px-4 text-right whitespace-nowrap">
                    <span className="inline-flex gap-1.5">
                      {mine(a) && (a.status === 'PENDING' || a.status === 'REJECTED') && (
                        <Button disabled={start.isPending} onClick={() => start.mutate(a)}>{t('hkb.assign.start')}</Button>
                      )}
                      {mine(a) && ['PENDING', 'IN_PROGRESS', 'REJECTED'].includes(a.status) && <Button variant="primary" onClick={() => setFinishing(a)}>{t('hkb.assign.finish')}</Button>}
                      {a.status === 'DONE' && can(property, 'housekeeping:approve') && <Button variant="dark" onClick={() => setInspecting(a)}>{t('hkb.assign.inspect')}</Button>}
                      {supervisor && (a.status === 'PENDING' || a.status === 'REJECTED') && <Button variant="ghost" onClick={() => setMoving(a)}>{t('hkb.assign.move')}</Button>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {generate && <GenerateDialog property={property} onClose={() => setGenerate(false)} />}
      {finishing && <FinishDialog property={property} task={finishing} onClose={() => setFinishing(null)} />}
      {inspecting && <InspectDialog property={property} task={inspecting} onClose={() => setInspecting(null)} />}
      {moving && <MoveDialog property={property} task={moving} onClose={() => setMoving(null)} />}
    </div>
  );
}

function GenerateDialog({ property, onClose }: { property: AccessibleProperty; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const invalidate = useInvalidateHk();
  const attendants = useAttendants(property.id);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/housekeeping/assignments/generate', { params: { header: ph(property.id) }, body: { attendantIds: [...picked] } })),
    onSuccess: (r) => {
      toast({ title: t('hkb.assign.generated', { n: r.items.length }), kind: 'ok' });
      invalidate();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  const toggle = (id: string) => setPicked((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  return (
    <Dialog
      title={t('hkb.assign.generate')}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!picked.size || run.isPending} onClick={() => { setError(null); run.mutate(); }}>{t('hkb.assign.generateSubmit', { n: picked.size })}</Button>
        </>
      }
    >
      <p className="m-0 text-fg-2">{t('hkb.assign.generateHint')}</p>
      {attendants.isPending ? (
        <Spinner label={t('common.loading')} />
      ) : (
        <ul className="m-0 flex max-h-[300px] list-none flex-col gap-1 overflow-y-auto p-0">
          {(attendants.data ?? []).map((a) => (
            <li key={a.id}>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={picked.has(a.id)} onChange={() => toggle(a.id)} /> {a.fullName}
              </label>
            </li>
          ))}
        </ul>
      )}
      <ErrorBox error={error} />
    </Dialog>
  );
}

function FinishDialog({ property, task, onClose }: { property: AccessibleProperty; task: Assignment; onClose: () => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const toast = useToast();
  const invalidate = useInvalidateHk();
  const checklists = useChecklists(property.id);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [note, setNote] = useState(task.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const items = (() => {
    const c = checklists.data;
    if (!c) return [];
    const own = c.roomTypes.find((r) => r.roomType.code === task.room.roomTypeCode)?.items ?? [];
    return own.length ? own : c.general;
  })();
  const finish = useMutation({
    mutationFn: async () =>
      unwrap(await api.POST('/api/v1/housekeeping/assignments/{id}/finish', { params: { header: ph(property.id), path: { id: task.id } }, body: { version: task.version, done: [...done], note: note.trim() || null } })),
    onSuccess: (a) => {
      toast({ title: t('hkb.assign.finished', { room: a.room.number }), kind: 'ok' });
      invalidate();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={t('hkb.assign.finishTitle', { room: task.room.number })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={finish.isPending} onClick={() => { setError(null); finish.mutate(); }}>{t('hkb.assign.finish')}</Button>
        </>
      }
    >
      {checklists.isPending ? (
        <Spinner label={t('common.loading')} />
      ) : items.length === 0 ? (
        <p className="m-0 text-muted">{t('hkb.assign.noChecklist')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {items.map((i) => (
            <li key={i.id}>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={done.has(i.id)} onChange={(e) => setDone((s) => { const n = new Set(s); if (e.target.checked) n.add(i.id); else n.delete(i.id); return n; })} />
                {textOf(i.label, lang)}
              </label>
            </li>
          ))}
        </ul>
      )}
      <Field label={t('hkb.note')} htmlFor="fin-note">
        <Input id="fin-note" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <ErrorBox error={error} />
    </Dialog>
  );
}

function InspectDialog({ property, task, onClose }: { property: AccessibleProperty; task: Assignment; onClose: () => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const toast = useToast();
  const invalidate = useInvalidateHk();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inspect = useMutation({
    mutationFn: async (pass: boolean) =>
      unwrap(await api.POST('/api/v1/housekeeping/assignments/{id}/inspect', { params: { header: ph(property.id), path: { id: task.id } }, body: { version: task.version, pass, note: note.trim() || null } })),
    onSuccess: (a) => {
      toast({ title: t(a.status === 'INSPECTED' ? 'hkb.assign.passed' : 'hkb.assign.rejected', { room: a.room.number }), kind: a.status === 'INSPECTED' ? 'ok' : 'warn' });
      invalidate();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={t('hkb.assign.inspectTitle', { room: task.room.number })}
      onClose={onClose}
      footer={
        <>
          <Button variant="danger" disabled={!note.trim() || inspect.isPending} onClick={() => { setError(null); inspect.mutate(false); }}>{t('hkb.assign.reject')}</Button>
          <Button variant="primary" data-autofocus disabled={inspect.isPending} onClick={() => { setError(null); inspect.mutate(true); }}>{t('hkb.assign.pass')}</Button>
        </>
      }
    >
      <p className="m-0 text-fg-2">{t('hkb.assign.doneBy', { name: task.attendant.fullName })}</p>
      {task.checklist?.length ? (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          {task.checklist.map((c) => (
            <li key={c.id} className={clsx(c.done ? 'text-fg-2' : 'text-danger')}>{c.done ? '✓' : '✗'} {textOf(c.label, lang)}</li>
          ))}
        </ul>
      ) : null}
      {task.note && <p className="m-0 text-xs text-muted">{task.note}</p>}
      <Field label={t('hkb.assign.rejectNote')} htmlFor="ins-note" hint={t('hkb.assign.rejectNoteHint')}>
        <Input id="ins-note" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <ErrorBox error={error} />
    </Dialog>
  );
}

function MoveDialog({ property, task, onClose }: { property: AccessibleProperty; task: Assignment; onClose: () => void }) {
  const { t } = useTranslation();
  const invalidate = useInvalidateHk();
  const attendants = useAttendants(property.id);
  const [attendantId, setAttendantId] = useState(task.attendant.id);
  const [priority, setPriority] = useState(task.priority);
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () =>
      unwrap(await api.PUT('/api/v1/housekeeping/assignments/{id}', { params: { header: ph(property.id), path: { id: task.id } }, body: { version: task.version, attendantId, priority } })),
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={t('hkb.assign.moveTitle', { room: task.room.number })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={save.isPending} onClick={() => save.mutate()}>{t('common.save')}</Button>
        </>
      }
    >
      <Field label={t('hkb.assign.attendant')} htmlFor="mv-att">
        <Select id="mv-att" value={attendantId} onChange={(e) => setAttendantId(e.target.value)}>
          {(attendants.data ?? []).map((a) => (
            <option key={a.id} value={a.id}>{a.fullName}</option>
          ))}
        </Select>
      </Field>
      <Field label={t('hkb.assign.priorityLabel')} htmlFor="mv-pri" hint={t('hkb.assign.priorityHint')}>
        <Input id="mv-pri" type="number" min={0} max={9} className="num" value={priority} onChange={(e) => setPriority(Math.max(0, Math.min(9, Number(e.target.value) || 0)))} />
      </Field>
      <ErrorBox error={error} />
    </Dialog>
  );
}
