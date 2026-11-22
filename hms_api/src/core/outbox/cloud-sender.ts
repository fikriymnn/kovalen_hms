import type { OutboxItem, OutboxSender } from './outbox.js';

/**
 * Kirim batch outbox ke Kovalen Cloud Hub lewat HTTPS.
 * Kontrak endpoint Cloud Hub difinalkan di Fase 3; untuk sekarang: POST <url>/v1/sync/batch
 * dengan body { items } dan header X-License-Id. Respons non-2xx dianggap gagal.
 */
export class HttpCloudSender implements OutboxSender {
  constructor(
    private readonly baseUrl: string,
    private readonly licenseId: () => Promise<string | null>,
    private readonly timeoutMs = 15_000,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(items: OutboxItem[]): Promise<void> {
    const licenseId = await this.licenseId();
    if (!licenseId) throw new Error('Lisensi belum terpasang; sinkronisasi ditunda');
    const res = await this.fetchImpl(`${this.baseUrl.replace(/\/$/, '')}/v1/sync/batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-license-id': licenseId },
      body: JSON.stringify({ items }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`Cloud Hub membalas HTTP ${res.status}`);
  }
}
