import type { RequestHandler } from 'express';
import type { HealthService } from './health.service.js';

export class HealthController {
  constructor(private readonly service: HealthService) {}

  /** Liveness: proses hidup, tanpa cek dependency. */
  live: RequestHandler = (_req, res) => {
    res.json({ status: 'ok' });
  };

  /** Readiness: database dan Redis siap. 503 jika ada yang mati. */
  ready: RequestHandler = async (_req, res) => {
    const report = await this.service.check();
    res.status(report.status === 'ok' ? 200 : 503).json(report);
  };
}
