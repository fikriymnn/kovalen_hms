/** Query night audit: checklist, riwayat, detail, snapshot laporan. */
import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type Schemas } from '../api/client';
import { ph } from './queries';

export type NightAuditPreview = Schemas['NightAuditPreview'];
export type NightAuditCheck = Schemas['NightAuditCheck'];
export type NightAuditSummary = Schemas['NightAuditSummary'];
export type NightAudit = Schemas['NightAudit'];
export type ReportKind = NightAudit['reports'][number];
export type ManagerFlash = Schemas['ManagerFlashReport'];
export type FlashFigures = Schemas['FlashFigures'];
export type OccupancyReport = Schemas['OccupancyReport'];
export type RevenueReport = Schemas['RevenueReport'];
export type HighBalanceReport = Schemas['HighBalanceReport'];
export type RateVarianceReport = Schemas['RateVarianceReport'];
export type NoShowCancelReport = Schemas['NoShowCancelReport'];
export type TrialBalance = Schemas['TrialBalance'];

export const REPORT_KINDS: ReportKind[] = ['MANAGER_FLASH', 'OCCUPANCY', 'REVENUE', 'TRIAL_BALANCE', 'HIGH_BALANCE', 'RATE_VARIANCE', 'NO_SHOW_CANCEL'];

export const useNightAuditPreview = (propertyId: string, enabled = true) =>
  useQuery({
    queryKey: ['night-audit', propertyId, 'preview'],
    enabled,
    queryFn: async () => unwrap(await api.GET('/api/v1/night-audit/preview', { params: { header: ph(propertyId) } })),
  });

export const useNightAudits = (propertyId: string) =>
  useQuery({
    queryKey: ['night-audit', propertyId, 'list'],
    queryFn: async () => unwrap(await api.GET('/api/v1/night-audit', { params: { header: ph(propertyId), query: { limit: 31 } } })),
  });

export const useNightAudit = (propertyId: string, date: string) =>
  useQuery({
    queryKey: ['night-audit', propertyId, 'detail', date],
    queryFn: async () => unwrap(await api.GET('/api/v1/night-audit/{date}', { params: { header: ph(propertyId), path: { date } } })),
  });

export const useNightAuditReport = (propertyId: string, date: string, kind: ReportKind, enabled = true) =>
  useQuery({
    queryKey: ['night-audit', propertyId, 'report', date, kind],
    enabled,
    // snapshot tidak berubah setelah audit selesai
    staleTime: Infinity,
    queryFn: async () => unwrap(await api.GET('/api/v1/night-audit/{date}/reports/{kind}', { params: { header: ph(propertyId), path: { date, kind } } })),
  });

/** "72.50" → "72,5%" */
export const percent = (v: string | null | undefined, lang: string) =>
  v === null || v === undefined ? '—' : `${new Intl.NumberFormat(lang === 'en' ? 'en-GB' : 'id-ID', { maximumFractionDigits: 2 }).format(Number(v))}%`;
