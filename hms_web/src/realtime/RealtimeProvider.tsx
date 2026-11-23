/**
 * Koneksi Socket.IO ke server hotel (path /api/realtime).
 *  - Memakai access token yang sama dengan REST; saat token diperbarui dikirim "auth:refresh".
 *  - Bergabung ke hotel yang sedang dibuka; event hotel itu menyegarkan data (TanStack Query).
 *  - Setelah tersambung ulang, semua data yang sedang tampil diambil ulang (event selama putus tidak diulang).
 */
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { io, type Socket } from 'socket.io-client';
import { session } from '../api/client';

export interface HmsEvent {
  id: string;
  type: string;
  propertyId: string | null;
  payload: Record<string, unknown>;
  at: string;
}

type ConnState = 'connecting' | 'connected' | 'reconnecting' | 'offline';
type Listener = (e: HmsEvent) => void;

interface RealtimeValue {
  state: ConnState;
  subscribe: (fn: Listener) => () => void;
}

const RealtimeContext = createContext<RealtimeValue>({ state: 'offline', subscribe: () => () => undefined });

/** Kunci query yang harus disegarkan untuk tiap jenis event. */
export function queryKeysFor(e: HmsEvent): unknown[][] {
  const [entity] = e.type.split('.');
  switch (entity) {
    case 'room':
      return [['rooms'], ['stays'], ['housekeeping']];
    case 'housekeeping':
    case 'room_block':
      return [['housekeeping'], ['rooms'], ['availability'], ['night-audit']];
    case 'room_type':
      return [['rooms'], ['room-types']];
    case 'floor':
    case 'building':
      return [['rooms'], ['floors']];
    case 'setting':
    case 'numbering':
      return [['settings']];
    case 'reservation':
      return [['reservations'], ['reservation'], ['availability'], ['stays'], ['groups'], ['group'], ['night-audit']];
    case 'stay':
      return [['stays'], ['rooms'], ['routes'], ['night-audit']];
    case 'folio':
      return [['folio'], ['folios'], ['stays'], ['group'], ['night-audit']];
    case 'group':
      return [['groups'], ['group'], ['availability']];
    case 'company':
      return [['companies'], ['ar']];
    case 'ar':
      return [['ar'], ['companies'], ['folio'], ['cashier-shift']];
    case 'cashier_shift':
      return [['cashier-shift'], ['night-audit']];
    case 'rate_plan':
      return [['rate-plans'], ['rate-days']];
    case 'guest':
      return [['guests']];
    case 'license':
      return [['license']];
    case 'business_date':
      return [['business-date'], ['night-audit'], ['stays'], ['reservations']];
    case 'night_audit':
      return [['night-audit']];
    case 'property':
      return [['property']];
    default:
      return [[entity ?? e.type]];
  }
}

export function RealtimeProvider({ propertyId, children }: { propertyId: string; children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<ConnState>('connecting');
  const listeners = useRef(new Set<Listener>());

  useEffect(() => {
    const socket: Socket = io({
      path: '/api/realtime',
      transports: ['websocket'],
      auth: (cb) => cb({ token: session.token() }),
    });
    let everConnected = false;

    socket.on('connect', () => {
      setState('connected');
      socket.emit('property:join', propertyId);
      if (everConnected) void queryClient.invalidateQueries();
      everConnected = true;
    });
    socket.on('disconnect', () => setState('reconnecting'));
    socket.on('connect_error', () => setState(everConnected ? 'reconnecting' : 'offline'));
    socket.io.on('reconnect_attempt', () => setState('reconnecting'));
    socket.on('hms:event', (e: HmsEvent) => {
      for (const key of queryKeysFor(e)) void queryClient.invalidateQueries({ queryKey: key });
      for (const fn of listeners.current) fn(e);
    });

    // Access token baru → perpanjang sesi socket tanpa memutus koneksi
    const off = session.onToken((token) => {
      if (token && socket.connected) socket.emit('auth:refresh', token);
    });
    return () => {
      off();
      socket.close();
    };
  }, [propertyId, queryClient]);

  const subscribe = useCallback((fn: Listener) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);
  const value = useMemo(() => ({ state, subscribe }), [state, subscribe]);
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export const useRealtime = () => useContext(RealtimeContext);

/** Jalankan handler untuk setiap event realtime. */
export function useRealtimeEvent(handler: Listener): void {
  const { subscribe } = useRealtime();
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => subscribe((e) => ref.current(e)), [subscribe]);
}
