/** Query untuk front desk: in-house, folio, shift kasir. */
import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type Schemas } from '../api/client';
import { ph } from './queries';

export type Stay = Schemas['Stay'];
export type Folio = Schemas['Folio'];
export type FolioLine = Folio['lines'][number];
export type CashierShift = Schemas['CashierShift'];
export type StayView = 'in_house' | 'arrivals' | 'departures';

export const useStays = (propertyId: string, view: StayView, enabled = true) =>
  useQuery({
    queryKey: ['stays', propertyId, view],
    enabled,
    queryFn: async () => unwrap(await api.GET('/api/v1/stays', { params: { header: ph(propertyId), query: { view } } })),
  });

export const useFolios = (propertyId: string, reservationRoomId: string) =>
  useQuery({
    queryKey: ['folios', propertyId, reservationRoomId],
    queryFn: async () => unwrap(await api.GET('/api/v1/folios', { params: { header: ph(propertyId), query: { reservationRoomId } } })),
  });

export const useFolio = (propertyId: string, id: string | null) =>
  useQuery({
    queryKey: ['folio', id],
    enabled: Boolean(id),
    queryFn: async () => unwrap(await api.GET('/api/v1/folios/{id}', { params: { header: ph(propertyId), path: { id: id! } } })),
  });

export const useCurrentShift = (propertyId: string, enabled = true) =>
  useQuery({
    queryKey: ['cashier-shift', propertyId, 'current'],
    enabled,
    queryFn: async () => unwrap(await api.GET('/api/v1/cashier-shifts/current', { params: { header: ph(propertyId) } })).shift,
  });

export const useShifts = (propertyId: string, enabled: boolean) =>
  useQuery({
    queryKey: ['cashier-shift', propertyId, 'list'],
    enabled,
    queryFn: async () => unwrap(await api.GET('/api/v1/cashier-shifts', { params: { header: ph(propertyId), query: { mine: 'false' } } })),
  });

/** Semua transaction code aktif (difilter per grup di layar). */
export const useAllCodes = (propertyId: string) =>
  useQuery({
    queryKey: ['transaction-codes', propertyId, 'all'],
    queryFn: async () => unwrap(await api.GET('/api/v1/transaction-codes', { params: { header: ph(propertyId), query: { includeInactive: 'false' } } })),
    staleTime: 5 * 60_000,
  });
