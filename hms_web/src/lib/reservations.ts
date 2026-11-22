/** Query, tipe dan format untuk modul reservasi. */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, unwrap, type Schemas } from '../api/client';
import { ph } from './queries';

export type Reservation = Schemas['Reservation'];
export type ReservationSummary = Schemas['ReservationSummary'];
export type ReservationStatus = Reservation['status'];
export type ReservationSource = Reservation['source'];
export type Availability = Schemas['Availability'];
export type RatePlan = Schemas['RatePlan'];
export type Guest = Schemas['Guest'];
export type Quote = Schemas['ReservationQuote'];
export type LineInput = Schemas['ReservationLineInput'];
export type I18nText = { id: string; en?: string };

export const STATUSES: ReservationStatus[] = ['TENTATIVE', 'CONFIRMED', 'GUARANTEED', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED', 'NO_SHOW'];
export const SOURCES: ReservationSource[] = ['PHONE', 'WALK_IN', 'EMAIL', 'WEBSITE', 'OTA', 'CORPORATE', 'TRAVEL_AGENT', 'OTHER'];
export const OPEN_STATUSES: ReservationStatus[] = ['TENTATIVE', 'CONFIRMED', 'GUARANTEED'];

/** Warna status reservasi: tetap, tidak ikut tema hotel. */
export const STATUS_CHIP: Record<ReservationStatus, string> = {
  TENTATIVE: 'border border-dashed border-hk-vd-line bg-hk-vd text-hk-vd-fg',
  CONFIRMED: 'border border-hk-occ-line bg-hk-occ text-hk-occ-fg',
  GUARANTEED: 'border border-hk-vc-line bg-hk-vc text-hk-vc-fg',
  CHECKED_IN: 'border border-fg bg-fg text-white',
  CHECKED_OUT: 'border border-hk-ooo-line bg-hk-ooo text-hk-ooo-fg',
  CANCELLED: 'border border-line bg-surface text-muted line-through',
  NO_SHOW: 'border border-danger-line bg-danger-bg text-danger',
};

export const textOf = (t: I18nText | null | undefined, lang: string) => (t ? ((lang === 'en' ? t.en : undefined) ?? t.id) : '');

// ---------- Tanggal ----------
export function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export const nightsBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
export const weekdayOf = (ymd: string) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
export const isYmd = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

export function dayLabel(ymd: string, lang: string) {
  const d = new Date(`${ymd}T00:00:00Z`);
  const locale = lang === 'en' ? 'en-GB' : 'id-ID';
  return {
    weekday: new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(d),
    day: d.getUTCDate(),
    month: new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }).format(d),
  };
}

// ---------- Uang ----------
const rupiah = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2, minimumFractionDigits: 0 });
/** "1250000.00" → "1.250.000" */
export const money = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? '—' : rupiah.format(Number(v)));
/** Input uang dari user: "1.250.000" / "1250000" → "1250000"; tidak valid → null */
export function parseMoney(input: string): string | null {
  const clean = input.replace(/[.\s]/g, '').replace(',', '.');
  return /^\d{1,16}(\.\d{1,2})?$/.test(clean) ? clean : null;
}

// ---------- Query ----------
export interface ReservationFilter {
  status?: string;
  arrivalFrom?: string;
  arrivalTo?: string;
  stayDate?: string;
  q?: string;
  groupId?: string;
  offset?: number;
}

export const useReservations = (propertyId: string, f: ReservationFilter) =>
  useQuery({
    queryKey: ['reservations', propertyId, f],
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/reservations', {
          params: {
            header: ph(propertyId),
            query: { ...Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== '')), limit: 50 },
          },
        }),
      ),
    placeholderData: keepPreviousData,
  });

export const useReservation = (propertyId: string, id: string) =>
  useQuery({
    queryKey: ['reservation', id],
    queryFn: async () => unwrap(await api.GET('/api/v1/reservations/{id}', { params: { header: ph(propertyId), path: { id } } })),
  });

export const useReservationHistory = (propertyId: string, id: string, enabled: boolean) =>
  useQuery({
    queryKey: ['reservation', id, 'history'],
    enabled,
    queryFn: async () => unwrap(await api.GET('/api/v1/reservations/{id}/history', { params: { header: ph(propertyId), path: { id } } })),
  });

export const useAvailability = (propertyId: string, from: string, to: string, enabled = true) =>
  useQuery({
    queryKey: ['availability', propertyId, from, to],
    enabled: enabled && isYmd(from) && isYmd(to) && to > from && nightsBetween(from, to) <= 62,
    queryFn: async () => unwrap(await api.GET('/api/v1/availability', { params: { header: ph(propertyId), query: { from, to } } })),
    placeholderData: keepPreviousData,
  });

export const useRatePlans = (propertyId: string, includeInactive = false) =>
  useQuery({
    queryKey: ['rate-plans', propertyId, { includeInactive }],
    queryFn: async () => unwrap(await api.GET('/api/v1/rate-plans', { params: { header: ph(propertyId), query: { includeInactive: String(includeInactive) } } })),
  });

export const useTransactionCodes = (propertyId: string, group: 'ROOM' | 'DEPOSIT', enabled = true) =>
  useQuery({
    queryKey: ['transaction-codes', propertyId, group],
    enabled,
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/transaction-codes', { params: { header: ph(propertyId), query: { includeInactive: 'false', group } } })),
  });

export const useGuestSearch = (propertyId: string, q: string) =>
  useQuery({
    queryKey: ['guests', propertyId, q],
    enabled: q.trim().length >= 2,
    queryFn: async () => unwrap(await api.GET('/api/v1/guests', { params: { header: ph(propertyId), query: { q: q.trim(), limit: 8 } } })),
    placeholderData: keepPreviousData,
  });

/** Malam akhir pekan dari setting hotel; tanpa izin baca setting dipakai default Jumat & Sabtu. */
export const useWeekendNights = (propertyId: string) =>
  useQuery({
    queryKey: ['settings', propertyId, 'reservation'],
    queryFn: async () => {
      const r = await api.GET('/api/v1/settings', { params: { header: ph(propertyId), query: { group: 'reservation' } } });
      if (!r.response.ok) return [5, 6];
      const s = (r.data ?? []).find((x) => x.key === 'reservation.weekendNights');
      return Array.isArray(s?.value) ? (s.value as number[]) : [5, 6];
    },
    staleTime: 10 * 60_000,
  });
