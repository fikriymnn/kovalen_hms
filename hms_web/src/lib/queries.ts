import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type Schemas } from '../api/client';

export type Room = Schemas['Room'];
export type RoomType = Schemas['RoomType'];
export type LicenseStatus = Schemas['LicenseStatus'];

/** Header hotel aktif (wajib di kontrak API) */
export const ph = (propertyId: string) => ({ 'X-Property-Id': propertyId });

export const useRooms = (propertyId: string, includeInactive = false, enabled = true) =>
  useQuery({
    queryKey: ['rooms', propertyId, { includeInactive }],
    enabled,
    queryFn: async () => unwrap(await api.GET('/api/v1/rooms', { params: { header: ph(propertyId), query: { includeInactive: String(includeInactive) } } })),
  });

export const useRoomTypes = (propertyId: string) =>
  useQuery({
    queryKey: ['room-types', propertyId],
    queryFn: async () => unwrap(await api.GET('/api/v1/room-types', { params: { header: ph(propertyId), query: { includeInactive: 'false' } } })),
  });

export const useFloors = (propertyId: string) =>
  useQuery({
    queryKey: ['floors', propertyId],
    queryFn: async () => unwrap(await api.GET('/api/v1/floors', { params: { header: ph(propertyId), query: { includeInactive: 'false' } } })),
  });

export const useBusinessDate = (propertyId: string) =>
  useQuery({
    queryKey: ['business-date', propertyId],
    queryFn: async () => unwrap(await api.GET('/api/v1/business-date', { params: { header: ph(propertyId) } })),
    refetchInterval: 5 * 60_000,
  });

export const useLicense = () =>
  useQuery({
    queryKey: ['license'],
    queryFn: async () => unwrap(await api.GET('/api/v1/license/status')),
    refetchInterval: 5 * 60_000,
  });

/** Tanggal YYYY-MM-DD → "Min, 22 Nov 2026" sesuai bahasa. */
export function formatDate(ymd: string | null | undefined, lang: string, weekday = true): string {
  if (!ymd) return '—';
  const d = new Date(`${ymd}T00:00:00`);
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'id-ID', { ...(weekday ? { weekday: 'short' } : {}), day: 'numeric', month: 'short', year: 'numeric' }).format(d);
}
