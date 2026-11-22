/** Perusahaan & travel agent (berlaku untuk organisasi) + akun city ledger di hotel aktif. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { clsx } from 'clsx';
import { Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, unwrap } from '../../api/client';
import { can, type AccessibleProperty } from '../../auth/AuthProvider';
import { useToast } from '../../components/Toaster';
import { Button, Field, Input, Select, Spinner, Textarea } from '../../components/ui';
import { COMPANY_TYPES, useCompanies, useCompanyContracts, type Company, type CompanyType } from '../../lib/ar';
import { usePropertyFromRoute } from '../../lib/property';
import { ph } from '../../lib/queries';
import { money, parseMoney, textOf, useRatePlans } from '../../lib/reservations';
import { ErrorBox, errText } from '../frontdesk/StayPage';

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['companies'] });
    void queryClient.invalidateQueries({ queryKey: ['ar'] });
  };
}

export function CompaniesPage() {
  const { t } = useTranslation();
  const property = usePropertyFromRoute();
  const [q, setQ] = useState('');
  const list = useCompanies(property.id, q, true);
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const current = selected ?? list.data?.[0]?.id ?? null;
  const shown = current && current !== 'new' ? list.data?.find((c) => c.id === current) : undefined;
  const canCreate = can(property, 'company:create');

  return (
    <div className="flex flex-col gap-3.5 px-6 pt-5 pb-7">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="text-xs text-muted">{t('co.breadcrumb')}</div>
          <h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">{t('co.title')}</h1>
        </div>
        {canCreate && (
          <Button variant="primary" onClick={() => setSelected('new')}>
            <Plus size={14} /> {t('co.new')}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-start gap-4">
        <div className="flex max-w-[320px] min-w-[240px] flex-[1_1_260px] flex-col overflow-hidden rounded border border-line bg-surface">
          <label className="flex h-9 items-center gap-2 border-b border-line px-3 text-muted">
            <Search size={14} aria-hidden="true" />
            <input value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('co.search')} placeholder={t('co.search')} className="min-w-0 flex-1 border-0 bg-transparent text-fg outline-0" />
          </label>
          <ul className="m-0 max-h-[70vh] list-none overflow-y-auto p-0">
            {list.isPending && <li className="p-4"><Spinner label={t('common.loading')} /></li>}
            {list.data?.length === 0 && <li className="p-4 text-muted">{t('co.none')}</li>}
            {(list.data ?? []).map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setSelected(c.id)}
                  className={clsx(
                    'flex w-full cursor-pointer flex-col gap-0.5 border-b border-line-soft px-3.5 py-2.5 text-left hover:bg-raised',
                    current === c.id && 'bg-[color-mix(in_srgb,var(--accent)_6%,white)] shadow-[inset_3px_0_0_var(--accent)]',
                    !c.isActive && 'text-muted',
                  )}
                >
                  <span className="flex items-center gap-1.5">
                    <span className="font-mono text-xs font-semibold">{c.code}</span>
                    <span className="text-[11px] text-muted">{t(`co.type_.${c.type}`)}</span>
                    {!c.isActive && <span className="text-[11px]">({t('co.inactiveTag')})</span>}
                  </span>
                  <span className="font-medium">{c.name}</span>
                  {c.arAccount && (
                    <span className="num text-xs text-muted">
                      CL · {c.arAccount.creditLimit === null ? t('ar.noLimit') : money(c.arAccount.creditLimit)} · {t('ar.terms', { n: c.arAccount.termDays })}
                      {c.arAccount.creditHold && <span className="ml-1 text-danger">{t('ar.hold')}</span>}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-4">
          {current === 'new' ? (
            <CompanyForm key="new" property={property} onSaved={setSelected} />
          ) : !shown ? (
            <p className="m-0 rounded border border-line bg-surface p-6 text-muted">{list.isPending ? '' : t('co.empty')}</p>
          ) : (
            <>
              <CompanyForm key={`${shown.id}-${shown.version}`} property={property} company={shown} onSaved={() => undefined} />
              <ArAccountCard key={`ar-${shown.id}-${shown.arAccount?.id ?? 'none'}`} property={property} company={shown} />
              <ContractsCard key={`ct-${shown.id}`} property={property} company={shown} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const text = (v: string) => v.trim() || null;

function CompanyForm({ property, company, onSaved }: { property: AccessibleProperty; company?: Company; onSaved: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const invalidate = useInvalidate();
  const canEdit = company ? can(property, 'company:update') : can(property, 'company:create');
  const [f, setF] = useState({
    code: company?.code ?? '',
    name: company?.name ?? '',
    type: (company?.type ?? 'CORPORATE') as CompanyType,
    legalName: company?.legalName ?? '',
    npwp: company?.npwp ?? '',
    address: company?.address ?? '',
    city: company?.city ?? '',
    email: company?.email ?? '',
    phone: company?.phone ?? '',
    contactName: company?.contactName ?? '',
    notes: company?.notes ?? '',
    isActive: company?.isActive ?? true,
  });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const body = {
    code: f.code.trim(),
    name: f.name.trim(),
    type: f.type,
    legalName: text(f.legalName),
    npwp: text(f.npwp),
    address: text(f.address),
    city: text(f.city),
    email: text(f.email),
    phone: text(f.phone),
    contactName: text(f.contactName),
    notes: text(f.notes),
  };
  const save = useMutation({
    mutationFn: async () =>
      company
        ? unwrap(await api.PATCH('/api/v1/companies/{id}', { params: { header: ph(property.id), path: { id: company.id } }, body: { version: company.version, ...body, isActive: f.isActive } }))
        : unwrap(await api.POST('/api/v1/companies', { params: { header: ph(property.id) }, body })),
    onSuccess: (c) => {
      toast({ title: t(company ? 'co.saved' : 'co.created', { code: c.code }), kind: 'ok' });
      invalidate();
      onSaved(c.id);
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <form
      className="flex flex-col gap-3 rounded border border-line bg-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        save.mutate();
      }}
    >
      <div className="flex items-center justify-between">
        <h2 className="m-0 text-sm font-semibold">{t('co.profile')}</h2>
        {company && <span className="font-mono text-xs text-muted">v{company.version}</span>}
      </div>
      {!canEdit && <p className="m-0 text-xs text-muted">{t('co.readOnly')}</p>}
      <fieldset disabled={!canEdit} className="m-0 grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3 border-0 p-0">
        <Field label={t('co.code')} htmlFor="co-code">
          <Input id="co-code" className="font-mono uppercase" value={f.code} onChange={set('code')} required maxLength={20} />
        </Field>
        <Field label={t('co.name')} htmlFor="co-name">
          <Input id="co-name" value={f.name} onChange={set('name')} required maxLength={150} />
        </Field>
        <Field label={t('co.type')} htmlFor="co-type">
          <Select id="co-type" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as CompanyType })}>
            {COMPANY_TYPES.map((x) => <option key={x} value={x}>{t(`co.type_.${x}`)}</option>)}
          </Select>
        </Field>
        <Field label={t('co.legalName')} htmlFor="co-legal"><Input id="co-legal" value={f.legalName} onChange={set('legalName')} /></Field>
        <Field label={t('co.npwp')} htmlFor="co-npwp"><Input id="co-npwp" className="num" value={f.npwp} onChange={set('npwp')} /></Field>
        <Field label={t('co.city')} htmlFor="co-city"><Input id="co-city" value={f.city} onChange={set('city')} /></Field>
        <Field label={t('co.contactName')} htmlFor="co-contact"><Input id="co-contact" value={f.contactName} onChange={set('contactName')} /></Field>
        <Field label={t('co.phone')} htmlFor="co-phone"><Input id="co-phone" className="num" value={f.phone} onChange={set('phone')} /></Field>
        <Field label={t('co.email')} htmlFor="co-email"><Input id="co-email" type="email" value={f.email} onChange={set('email')} /></Field>
      </fieldset>
      <fieldset disabled={!canEdit} className="m-0 grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-3 border-0 p-0">
        <Field label={t('co.address')} htmlFor="co-address"><Textarea id="co-address" rows={2} value={f.address} onChange={set('address')} /></Field>
        <Field label={t('co.notes')} htmlFor="co-notes"><Textarea id="co-notes" rows={2} value={f.notes} onChange={set('notes')} /></Field>
      </fieldset>
      {company && (
        <label className="flex items-center gap-2">
          <input type="checkbox" disabled={!canEdit} checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> {t('co.active')}
        </label>
      )}
      <ErrorBox error={error} />
      {canEdit && (
        <div className="flex justify-end">
          <Button type="submit" variant="primary" disabled={!f.code.trim() || !f.name.trim() || save.isPending}>{t('common.save')}</Button>
        </div>
      )}
    </form>
  );
}

function ArAccountCard({ property, company }: { property: AccessibleProperty; company: Company }) {
  const { t } = useTranslation();
  const toast = useToast();
  const invalidate = useInvalidate();
  const a = company.arAccount;
  const canRead = can(property, 'city_ledger:read');
  const canEdit = a ? can(property, 'city_ledger:update') : can(property, 'city_ledger:create');
  const [limit, setLimit] = useState(a?.creditLimit === null || a?.creditLimit === undefined ? '' : String(Number(a.creditLimit)));
  const [term, setTerm] = useState(String(a?.termDays ?? 30));
  const [hold, setHold] = useState(a?.creditHold ?? false);
  const [error, setError] = useState<string | null>(null);
  const parsedLimit = limit.trim() ? parseMoney(limit) : null;
  const limitInvalid = Boolean(limit.trim()) && !parsedLimit;
  const termDays = Number(term);
  const termInvalid = !Number.isInteger(termDays) || termDays < 0 || termDays > 365;
  const save = useMutation({
    mutationFn: async () => {
      if (!a) {
        return unwrap(await api.POST('/api/v1/ar/accounts', { params: { header: ph(property.id) }, body: { companyId: company.id, creditLimit: parsedLimit, termDays, creditHold: hold } }));
      }
      const current = unwrap(await api.GET('/api/v1/ar/accounts/{id}', { params: { header: ph(property.id), path: { id: a.id } } }));
      return unwrap(
        await api.PATCH('/api/v1/ar/accounts/{id}', { params: { header: ph(property.id), path: { id: a.id } }, body: { version: current.version, creditLimit: parsedLimit, termDays, creditHold: hold } }),
      );
    },
    onSuccess: (r) => {
      toast({ title: a ? t('co.arSaved') : t('co.arOpened', { code: r.code }), kind: 'ok' });
      invalidate();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  if (!canRead && !canEdit) return null;
  return (
    <section className="flex flex-col gap-3 rounded border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-sm font-semibold">{t('co.arTitle')}</h2>
        {a && canRead && (
          <Link to="/h/$code/city-ledger/$id" params={{ code: property.code, id: a.id }} className="text-accent">
            {t('co.viewLedger')} · <span className="font-mono">{a.code}</span>
          </Link>
        )}
      </div>
      {!a && <p className="m-0 text-muted">{t('co.arNone')}</p>}
      {(a || canEdit) && (
        <fieldset disabled={!canEdit} className="m-0 grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] items-end gap-3 border-0 p-0">
          <Field label={t('co.creditLimit')} htmlFor="ar-limit" hint={t('co.creditLimitHint')}>
            <Input id="ar-limit" inputMode="numeric" className="num" value={limit} invalid={limitInvalid} onChange={(e) => setLimit(e.target.value)} />
          </Field>
          <Field label={t('co.termDays')} htmlFor="ar-term">
            <Input id="ar-term" inputMode="numeric" className="num" value={term} invalid={termInvalid} onChange={(e) => setTerm(e.target.value)} />
          </Field>
          <label className="flex h-8 items-center gap-2">
            <input type="checkbox" checked={hold} onChange={(e) => setHold(e.target.checked)} /> {t('co.creditHold')}
          </label>
        </fieldset>
      )}
      <ErrorBox error={error} />
      {canEdit && (
        <div className="flex justify-end">
          <Button variant={a ? 'secondary' : 'primary'} disabled={limitInvalid || termInvalid || save.isPending || !company.isActive} onClick={() => save.mutate()}>
            {a ? t('common.save') : t('co.arOpen')}
          </Button>
        </div>
      )}
    </section>
  );
}

type ContractDraft = Record<string, { on: boolean; from: string; to: string }>;

function ContractsCard({ property, company }: { property: AccessibleProperty; company: Company }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const toast = useToast();
  const invalidate = useInvalidate();
  const plans = (useRatePlans(property.id).data ?? []).filter((p) => p.restricted);
  const contracts = useCompanyContracts(property.id, company.id);
  const canEdit = can(property, 'company:update');
  const [draft, setDraft] = useState<ContractDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const base: ContractDraft = Object.fromEntries(
    plans.map((p) => {
      const c = contracts.data?.find((x) => x.ratePlanId === p.id);
      return [p.id, { on: Boolean(c), from: c?.validFrom ?? '', to: c?.validTo ?? '' }];
    }),
  );
  const v = draft ?? base;
  const set = (id: string, patch: Partial<ContractDraft[string]>) => setDraft({ ...v, [id]: { ...v[id]!, ...patch } });
  const invalid = Object.values(v).some((x) => x.on && x.from && x.to && x.to < x.from);
  const save = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.PUT('/api/v1/companies/{id}/rate-plans', {
          params: { header: ph(property.id), path: { id: company.id } },
          body: {
            version: company.version,
            ratePlans: Object.entries(v)
              .filter(([, x]) => x.on)
              .map(([ratePlanId, x]) => ({ ratePlanId, validFrom: x.from || null, validTo: x.to || null })),
          },
        }),
      ),
    onSuccess: () => {
      toast({ title: t('co.contractsSaved'), kind: 'ok' });
      setDraft(null);
      invalidate();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  if (!can(property, 'rate_plan:read')) return null;
  return (
    <section className="flex flex-col gap-3 rounded border border-line bg-surface p-4">
      <h2 className="m-0 text-sm font-semibold">{t('co.contracts')}</h2>
      <p className="m-0 text-xs text-muted">{t('co.contractsHint')}</p>
      {plans.length === 0 && <p className="m-0 text-muted">{t('co.noRestricted')}</p>}
      {plans.map((p) => (
        <div key={p.id} className="grid grid-cols-[minmax(180px,1fr)_150px_150px] items-end gap-3">
          <label className="flex h-8 items-center gap-2">
            <input type="checkbox" disabled={!canEdit} checked={v[p.id]?.on ?? false} onChange={(e) => set(p.id, { on: e.target.checked })} />
            <span className="font-mono text-xs font-semibold">{p.code}</span> {textOf(p.name, lang)}
          </label>
          <Field label={t('co.contractFrom')} htmlFor={`ct-from-${p.id}`}>
            <Input id={`ct-from-${p.id}`} type="date" disabled={!canEdit || !v[p.id]?.on} value={v[p.id]?.from ?? ''} onChange={(e) => set(p.id, { from: e.target.value })} />
          </Field>
          <Field label={t('co.contractTo')} htmlFor={`ct-to-${p.id}`}>
            <Input
              id={`ct-to-${p.id}`}
              type="date"
              disabled={!canEdit || !v[p.id]?.on}
              value={v[p.id]?.to ?? ''}
              invalid={Boolean(v[p.id]?.from && v[p.id]?.to && v[p.id]!.to < v[p.id]!.from)}
              onChange={(e) => set(p.id, { to: e.target.value })}
            />
          </Field>
        </div>
      ))}
      <ErrorBox error={error} />
      {canEdit && plans.length > 0 && (
        <div className="flex justify-end">
          <Button disabled={!draft || invalid || save.isPending} onClick={() => { setError(null); save.mutate(); }}>{t('common.save')}</Button>
        </div>
      )}
    </section>
  );
}
