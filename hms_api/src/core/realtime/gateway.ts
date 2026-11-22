/**
 * Gateway realtime (Socket.IO) di LAN hotel. Path: /api/realtime
 *
 * Alur klien:
 *   1. connect dengan auth: { token: <access token> }
 *   2. emit "property:join" (propertyId, ack) untuk hotel yang sedang dibuka
 *   3. terima "hms:event" { id, type, propertyId, payload, at } lalu ambil data terbaru via REST
 *   4. sebelum access token habis, emit "auth:refresh" (token baru, ack); kalau tidak,
 *      server memutus koneksi saat token kedaluwarsa dan klien tersambung ulang dengan token baru
 *   5. setelah tersambung ulang, ambil ulang data yang sedang ditampilkan (event selama putus tidak diulang)
 *
 * Event hanya dikirim ke socket yang bergabung ke hotel terkait dan punya izin
 * <feature>:read di hotel itu. Event tanpa properti (misal lisensi) dikirim ke semua socket.
 */
import type { Server as HttpServer } from 'node:http';
import { decodeJwt } from 'jose';
import type { Logger } from 'pino';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import type { AccessService } from '../auth/access.js';
import { permissionKey } from '../auth/permissions.js';
import type { AccessClaims, TokenService } from '../auth/tokens.js';
import type { EventBus, HmsEvent } from '../events/event-bus.js';

export const REALTIME_PATH = '/api/realtime';

interface SocketData {
  claims: AccessClaims;
  /** propertyId → set izin "feature:action" */
  properties: Map<string, Set<string>>;
  expiryTimer?: NodeJS.Timeout;
}

type HmsSocket = Socket & { data: SocketData };
type Ack = (response: { ok: boolean; code?: string }) => void;

const uuid = z.uuid();
const room = (propertyId: string) => `property:${propertyId}`;

export interface RealtimeOptions {
  tokens: TokenService;
  access: AccessService;
  bus: EventBus;
  logger: Logger;
  corsOrigins: string[];
}

export function createRealtime(httpServer: HttpServer, options: RealtimeOptions): Server {
  const { tokens, access, bus, logger } = options;
  const io = new Server(httpServer, {
    path: REALTIME_PATH,
    serveClient: false,
    cors: { origin: options.corsOrigins.length ? options.corsOrigins : false },
  });

  const scheduleExpiry = (socket: HmsSocket, token: string) => {
    clearTimeout(socket.data.expiryTimer);
    const exp = decodeJwt(token).exp;
    if (!exp) return;
    const ms = Math.max(0, exp * 1000 - Date.now());
    socket.data.expiryTimer = setTimeout(() => {
      socket.emit('auth:expired');
      socket.disconnect(true);
    }, ms);
    socket.data.expiryTimer.unref();
  };

  const resolveProperty = async (socket: HmsSocket, propertyId: string): Promise<boolean> => {
    const ctx = await access.resolve(socket.data.claims.userId, socket.data.claims.organizationId, propertyId);
    if (!ctx) {
      socket.data.properties.delete(propertyId);
      await socket.leave(room(propertyId));
      return false;
    }
    socket.data.properties.set(propertyId, ctx.permissions);
    await socket.join(room(propertyId));
    return true;
  };

  io.use(async (socket: HmsSocket, next) => {
    try {
      const token = (socket.handshake.auth as { token?: unknown }).token;
      if (typeof token !== 'string') return next(new Error('UNAUTHENTICATED'));
      const claims = await tokens.verifyAccessToken(token);
      if (claims.mustChangePassword) return next(new Error('PASSWORD_CHANGE_REQUIRED'));
      socket.data.claims = claims;
      socket.data.properties = new Map();
      scheduleExpiry(socket, token);
      next();
    } catch {
      next(new Error('TOKEN_INVALID'));
    }
  });

  io.on('connection', (socket: HmsSocket) => {
    socket.on('property:join', async (propertyId: unknown, ack?: Ack) => {
      try {
        if (typeof propertyId !== 'string' || !uuid.safeParse(propertyId).success) return ack?.({ ok: false, code: 'VALIDATION_FAILED' });
        const ok = await resolveProperty(socket, propertyId);
        ack?.(ok ? { ok: true } : { ok: false, code: 'PROPERTY_ACCESS_DENIED' });
      } catch (err) {
        logger.warn({ err }, 'property:join gagal');
        ack?.({ ok: false, code: 'INTERNAL_ERROR' });
      }
    });

    socket.on('property:leave', async (propertyId: unknown, ack?: Ack) => {
      if (typeof propertyId === 'string') {
        socket.data.properties.delete(propertyId);
        await socket.leave(room(propertyId));
      }
      ack?.({ ok: true });
    });

    // Perpanjang sesi dengan access token baru; izin dibaca ulang (role mungkin berubah)
    socket.on('auth:refresh', async (token: unknown, ack?: Ack) => {
      try {
        if (typeof token !== 'string') return ack?.({ ok: false, code: 'UNAUTHENTICATED' });
        const claims = await tokens.verifyAccessToken(token);
        if (claims.userId !== socket.data.claims.userId) return ack?.({ ok: false, code: 'TOKEN_INVALID' });
        socket.data.claims = claims;
        scheduleExpiry(socket, token);
        for (const propertyId of [...socket.data.properties.keys()]) await resolveProperty(socket, propertyId);
        ack?.({ ok: true });
      } catch {
        ack?.({ ok: false, code: 'TOKEN_INVALID' });
      }
    });

    socket.on('disconnect', () => clearTimeout(socket.data.expiryTimer));
  });

  const deliver = async (event: HmsEvent) => {
    const wire = { id: event.id, type: event.type, propertyId: event.propertyId, payload: event.payload, at: event.at };
    if (!event.propertyId) {
      io.emit('hms:event', wire);
      return;
    }
    const required = event.feature ? permissionKey(event.feature, 'read') : null;
    const sockets = await io.in(room(event.propertyId)).fetchSockets();
    for (const s of sockets) {
      const perms = (s.data as SocketData).properties.get(event.propertyId);
      if (perms && (!required || perms.has(required))) s.emit('hms:event', wire);
    }
  };

  const unsubscribe = bus.subscribe((event) => {
    deliver(event).catch((err: unknown) => logger.warn({ err, type: event.type }, 'Gagal mengirim event realtime'));
  });
  io.engine.on('close', unsubscribe);

  return io;
}
