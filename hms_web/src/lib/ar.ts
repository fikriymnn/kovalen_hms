/** Query untuk perusahaan dan city ledger (AR). Semua kunci AR diawali 'ar' agar event `ar.updated` menyegarkan semuanya. */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, unwrap, type Schemas } from '../api/client';
import { ph } from './queries';

export type Company = Schemas['Company'];
export type CompanyType = Company['type'];
export type ArAccount = Schemas['ArAccount'];
export type ArInvoice = Schemas['ArInvoice'];
export type ArInvoiceSummary = Schemas['ArInvoiceSummary'];
export type ArPayment = Schemas['ArPayment'];
export type ArStatement = Schemas['ArStatement'];
export type ArAging = Schemas['ArAging'];

export const COMPANY_TYPES: CompanyType[] = ['CORPORATE', 'TRAVEL_AGENT', 'GOVERNMENT', 'OTHER'];

export const useCompanies = (propertyId: string, q = '', includeInactive = false, enabled = true) =>
  useQuery({
    queryKey: ['companies', propertyId, { q, includeInactive }],
    enabled,
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/companies', { params: { header: ph(propertyId), query: { includeInactive: String(includeInactive), limit: 200, ...(q.trim() ? { q: q.trim() } : {}) } } })),
    placeholderData: keepPreviousData,
  });

export const useArAccounts = (propertyId: string, opts: { q?: string; withBalance?: boolean; includeInactive?: boolean } = {}, enabled = true) =>
  useQuery({
    queryKey: ['ar', 'accounts', propertyId, opts],
    enabled,
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/ar/accounts', {
          params: {
            header: ph(propertyId),
            query: { includeInactive: String(Boolean(opts.includeInactive)), withBalance: String(Boolean(opts.withBalance)), ...(opts.q?.trim() ? { q: opts.q.trim() } : {}) },
          },
        }),
      ),
    placeholderData: keepPreviousData,
  });

export const useArAccount = (propertyId: string, id: string) =>
  useQuery({
    queryKey: ['ar', 'account', id],
    queryFn: async () => unwrap(await api.GET('/api/v1/ar/accounts/{id}', { params: { header: ph(propertyId), path: { id } } })),
  });

export const useArInvoices = (propertyId: string, arAccountId: string, status?: 'OPEN' | 'PAID' | 'VOID') =>
  useQuery({
    queryKey: ['ar', 'invoices', arAccountId, status ?? 'all'],
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/ar/invoices', { params: { header: ph(propertyId), query: { arAccountId, limit: 500, offset: 0, ...(status ? { status } : {}) } } })),
  });

export const useArInvoice = (propertyId: string, id: string | null) =>
  useQuery({
    queryKey: ['ar', 'invoice', id],
    enabled: Boolean(id),
    queryFn: async () => unwrap(await api.GET('/api/v1/ar/invoices/{id}', { params: { header: ph(propertyId), path: { id: id! } } })),
  });

export const useArPayments = (propertyId: string, arAccountId: string) =>
  useQuery({
    queryKey: ['ar', 'payments', arAccountId],
    queryFn: async () => unwrap(await api.GET('/api/v1/ar/payments', { params: { header: ph(propertyId), query: { arAccountId, limit: 500, offset: 0 } } })),
  });

export const useArStatement = (propertyId: string, id: string, from: string, to: string, enabled: boolean) =>
  useQuery({
    queryKey: ['ar', 'statement', id, from, to],
    enabled,
    queryFn: async () => unwrap(await api.GET('/api/v1/ar/accounts/{id}/statement', { params: { header: ph(propertyId), path: { id }, query: { from, to } } })),
    placeholderData: keepPreviousData,
  });

export const useArAging = (propertyId: string) =>
  useQuery({
    queryKey: ['ar', 'aging', propertyId],
    queryFn: async () => unwrap(await api.GET('/api/v1/ar/aging', { params: { header: ph(propertyId) } })),
  });

/**
 * Alokasi otomatis: invoice tertua (jatuh tempo paling awal) dilunasi lebih dulu.
 * Mengembalikan nilai per invoice (string desimal) yang totalnya tidak melebihi `amount`.
 */
export function autoAllocate(invoices: { id: string; dueDate: string; openAmount: string }[], amount: number): Record<string, string> {
  let rest = Math.round(amount * 100);
  const out: Record<string, string> = {};
  for (const inv of [...invoices].sort((a, b) => a.dueDate.localeCompare(b.dueDate))) {
    if (rest <= 0) break;
    const open = Math.round(Number(inv.openAmount) * 100);
    const take = Math.min(open, rest);
    if (take > 0) {
      out[inv.id] = (take / 100).toFixed(2);
      rest -= take;
    }
  }
  return out;
}

export type CompanyRatePlan = Schemas['CompanyRatePlan'];

/** Rate kontrak perusahaan di hotel aktif */
export const useCompanyContracts = (propertyId: string, companyId: string, enabled = true) =>
  useQuery({
    queryKey: ['companies', 'contracts', companyId],
    enabled: enabled && Boolean(companyId),
    queryFn: async () => unwrap(await api.GET('/api/v1/companies/{id}/rate-plans', { params: { header: ph(propertyId), path: { id: companyId } } })),
  });
