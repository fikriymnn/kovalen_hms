/**
 * Event bus internal untuk notifikasi realtime.
 *
 * Handler HTTP tidak mengirim event langsung, tapi mengantrekannya dengan queueEvent(res, ...).
 * Middleware eventFlusher mengirim antrean itu hanya bila respons sukses (2xx) sudah terkirim,
 * yaitu setelah transaksi database selesai. Data yang batal disimpan tidak pernah memicu event.
 *
 * Payload event sengaja minimal (id, version, key): klien mengambil data terbaru lewat REST,
 * sehingga izin tetap dicek di satu tempat.
 *
 * Bila Redis diberikan, event juga diteruskan ke proses API lain lewat Redis pub/sub.
 */
import { EventEmitter } from 'node:events';
import type { RequestHandler, Response } from 'express';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import type { Feature } from '../auth/permissions.js';
import { newId } from '../db/id.js';

export interface HmsEvent {
  id: string;
  /** misal "room.updated", "setting.updated", "license.updated" */
  type: string;
  /** null = berlaku untuk seluruh server (misal lisensi) */
  propertyId: string | null;
  /** Fitur yang izin read-nya dibutuhkan penerima; null = semua user */
  feature: Feature | null;
  payload: Record<string, unknown>;
  at: string;
}

export type EventInput = Omit<HmsEvent, 'id' | 'at'>;
type Handler = (event: HmsEvent) => void;

const CHANNEL = 'hms:events';

export class EventBus {
  private readonly emitter = new EventEmitter();
  private readonly origin = newId();
  private subscriber: Redis | null = null;

  constructor(
    private readonly redis?: Redis,
    private readonly logger?: Logger,
  ) {
    this.emitter.setMaxListeners(100);
  }

  /** Mulai menerima event dari proses lain (butuh koneksi Redis terpisah untuk subscribe). */
  async connectRedis(): Promise<void> {
    if (!this.redis || this.subscriber) return;
    this.subscriber = this.redis.duplicate();
    this.subscriber.on('message', (_channel, message) => {
      try {
        const { origin, event } = JSON.parse(message) as { origin: string; event: HmsEvent };
        if (origin !== this.origin) this.emitter.emit('event', event);
      } catch (err) {
        this.logger?.warn({ err }, 'Event Redis tidak bisa dibaca');
      }
    });
    this.subscriber.on('error', () => undefined); // log koneksi Redis sudah ditangani dependencies
    await this.subscriber.subscribe(CHANNEL);
  }

  publish(input: EventInput): HmsEvent {
    const event: HmsEvent = { id: newId(), at: new Date().toISOString(), ...input };
    this.emitter.emit('event', event);
    if (this.redis && this.redis.status === 'ready') {
      this.redis.publish(CHANNEL, JSON.stringify({ origin: this.origin, event })).catch((err: Error) => {
        this.logger?.warn({ err: err.message }, 'Gagal meneruskan event ke Redis');
      });
    }
    return event;
  }

  subscribe(handler: Handler): () => void {
    this.emitter.on('event', handler);
    return () => this.emitter.off('event', handler);
  }

  async close(): Promise<void> {
    this.emitter.removeAllListeners();
    await this.subscriber?.quit().catch(() => undefined);
  }
}

const QUEUE = 'hmsEvents';

/** Antrekan event; dikirim setelah respons sukses. Aman dipanggil walau bus tidak terpasang. */
export function queueEvent(res: Response, event: EventInput): void {
  const queue = (res.locals[QUEUE] ??= []) as EventInput[];
  queue.push(event);
}

/** Kirim event yang diantrekan handler setelah respons 2xx selesai terkirim. */
export function eventFlusher(bus: EventBus): RequestHandler {
  return (_req, res, next) => {
    res.on('finish', () => {
      const queue = res.locals[QUEUE] as EventInput[] | undefined;
      if (!queue?.length || res.statusCode >= 300) return;
      for (const event of queue) bus.publish(event);
    });
    next();
  };
}
