/** Pilih profil tamu (cari) atau buat profil baru; peringatan bila data sama sudah ada. */
import { useQuery } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { UserPlus, X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, unwrap } from '../../api/client';
import { Field, Input, Select } from '../../components/ui';
import { ph } from '../../lib/queries';
import { useGuestSearch } from '../../lib/reservations';

export interface ExistingGuest {
  id: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  isVip?: boolean;
}
export interface NewGuest {
  fullName: string;
  phone: string;
  email: string;
  idType: '' | 'KTP' | 'PASSPORT' | 'SIM' | 'KITAS' | 'OTHER';
  idNumber: string;
  nationality: string;
}
export type GuestChoice = { mode: 'existing'; guest: ExistingGuest } | { mode: 'new'; guest: NewGuest } | null;

function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

export function GuestPicker({ propertyId, value, onChange, autoFocus }: { propertyId: string; value: GuestChoice; onChange: (v: GuestChoice) => void; autoFocus?: boolean }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const q = useDebounced(text, 200);
  const results = useGuestSearch(propertyId, q);
  const options = results.data ?? [];
  const total = options.length + (text.trim() ? 1 : 0);

  if (value?.mode === 'existing') {
    const g = value.guest;
    return (
      <div className="flex items-center gap-3 rounded border border-line bg-raised px-3 py-2">
        <span className="flex size-8 flex-none items-center justify-center rounded-full bg-accent text-xs font-semibold text-white">{initials(g.fullName)}</span>
        <span className="flex min-w-0 flex-col">
          <span className="font-medium">
            {g.fullName}
            {g.isVip && <span className="ml-1.5 rounded-sm bg-accent px-1 text-[10px] font-semibold text-white">VIP</span>}
          </span>
          <span className="num truncate text-xs text-muted">{[g.phone, g.email].filter(Boolean).join(' · ') || '—'}</span>
        </span>
        <button type="button" onClick={() => onChange(null)} className="ml-auto cursor-pointer text-xs text-accent hover:underline">
          {t('rsv.form.change')}
        </button>
      </div>
    );
  }

  if (value?.mode === 'new') return <NewGuestFields propertyId={propertyId} value={value.guest} onChange={onChange} />;

  const choose = (i: number) => {
    const g = options[i];
    if (g) onChange({ mode: 'existing', guest: g });
    else if (text.trim()) onChange({ mode: 'new', guest: { fullName: text.trim(), phone: '', email: '', idType: '', idNumber: '', nationality: 'ID' } });
    setOpen(false);
    setText('');
  };

  return (
    <div className="relative">
      <Input
        autoFocus={autoFocus}
        role="combobox"
        aria-expanded={open && total > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label={t('rsv.form.guest')}
        placeholder={t('rsv.form.guestSearch')}
        value={text}
        className="w-full"
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, total - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter' && total > 0) {
            e.preventDefault();
            choose(active);
          }
        }}
      />
      {open && total > 0 && (
        <ul id={listId} role="listbox" className="absolute top-[calc(100%+4px)] right-0 left-0 z-20 m-0 list-none overflow-hidden rounded border border-line bg-surface p-0 shadow-[0_8px_24px_rgb(28_27_26/0.14)]">
          {options.map((g, i) => (
            <li
              key={g.id}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(i);
              }}
              onMouseEnter={() => setActive(i)}
              className={clsx('flex cursor-pointer items-baseline gap-2 px-3 py-2', i === active && 'bg-raised shadow-[inset_3px_0_0_var(--accent)]')}
            >
              <span className="font-medium">{g.fullName}</span>
              <span className="num truncate text-xs text-muted">{[g.phone, g.email, g.idNumber].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
          {text.trim() && (
            <li
              role="option"
              aria-selected={active === options.length}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(options.length);
              }}
              onMouseEnter={() => setActive(options.length)}
              className={clsx('flex cursor-pointer items-center gap-2 border-t border-line-soft px-3 py-2 text-accent', active === options.length && 'bg-raised')}
            >
              <UserPlus size={14} /> {t('rsv.form.newGuestFor', { name: text.trim() })}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

function NewGuestFields({ propertyId, value, onChange }: { propertyId: string; value: NewGuest; onChange: (v: GuestChoice) => void }) {
  const { t } = useTranslation();
  const set = (patch: Partial<NewGuest>) => onChange({ mode: 'new', guest: { ...value, ...patch } });
  const phone = useDebounced(value.phone.replace(/[\s()-]/g, ''), 400);
  const email = useDebounced(value.email.trim().toLowerCase(), 400);
  const idNumber = useDebounced(value.idNumber.trim(), 400);
  const query = {
    ...(/^\+?\d{6,20}$/.test(phone) ? { phone } : {}),
    ...(/^\S+@\S+\.\S+$/.test(email) ? { email } : {}),
    ...(idNumber.length >= 3 ? { idNumber } : {}),
  };
  const dups = useQuery({
    queryKey: ['guests', propertyId, 'duplicates', query],
    enabled: Object.keys(query).length > 0,
    queryFn: async () => unwrap(await api.GET('/api/v1/guests/duplicates', { params: { header: ph(propertyId), query } })),
  });

  return (
    <div className="flex flex-col gap-3 rounded border border-line bg-raised p-3">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 font-medium">
          <UserPlus size={14} className="text-accent" /> {t('rsv.form.newGuest')}
        </span>
        <button type="button" aria-label={t('common.close')} onClick={() => onChange(null)} className="cursor-pointer text-muted hover:text-fg">
          <X size={15} />
        </button>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3">
        <Field label={t('rsv.form.fullName')} htmlFor="g-name">
          <Input id="g-name" autoFocus value={value.fullName} onChange={(e) => set({ fullName: e.target.value })} />
        </Field>
        <Field label={t('rsv.form.phone')} htmlFor="g-phone">
          <Input id="g-phone" inputMode="tel" className="num" value={value.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="0812…" />
        </Field>
        <Field label={t('rsv.form.email')} htmlFor="g-email">
          <Input id="g-email" type="email" value={value.email} onChange={(e) => set({ email: e.target.value })} />
        </Field>
        <Field label={t('rsv.form.idType')} htmlFor="g-idtype">
          <Select id="g-idtype" value={value.idType} onChange={(e) => set({ idType: e.target.value as NewGuest['idType'] })}>
            <option value="">—</option>
            {(['KTP', 'PASSPORT', 'SIM', 'KITAS', 'OTHER'] as const).map((v) => (
              <option key={v} value={v}>{v}</option>
            ))}
          </Select>
        </Field>
        <Field label={t('rsv.form.idNumber')} htmlFor="g-idno">
          <Input id="g-idno" className="num" value={value.idNumber} onChange={(e) => set({ idNumber: e.target.value })} />
        </Field>
        <Field label={t('rsv.form.nationality')} htmlFor="g-nat">
          <Input id="g-nat" maxLength={2} className="uppercase" value={value.nationality} onChange={(e) => set({ nationality: e.target.value.toUpperCase() })} />
        </Field>
      </div>
      {dups.data && dups.data.length > 0 && (
        <div role="alert" className="flex flex-col gap-1.5 rounded border border-warn-line bg-warn-bg px-3 py-2 text-warn-fg">
          <span>{t('rsv.form.duplicate')}</span>
          {dups.data.map((d) => (
            <span key={d.id} className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{d.fullName}</span>
              <span className="num text-xs">{[d.phone, d.email, d.idNumber].filter(Boolean).join(' · ')}</span>
              <button
                type="button"
                onClick={() => onChange({ mode: 'existing', guest: { id: d.id, fullName: d.fullName, phone: d.phone, email: d.email } })}
                className="ml-auto cursor-pointer font-medium underline"
              >
                {t('rsv.form.useThis')}
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
