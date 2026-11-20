import type { HealthProbe } from '../../core/infra/dependencies.js';
import type { HealthReport } from './health.schema.js';

const PROBE_TIMEOUT_MS = 2000;

function withTimeout(probe: HealthProbe): Promise<void> {
  return Promise.race([
    probe(),
    new Promise<void>((_, reject) =>
      setTimeout(() => reject(new Error(`timeout ${PROBE_TIMEOUT_MS} ms`)), PROBE_TIMEOUT_MS),
    ),
  ]);
}

export class HealthService {
  constructor(
    private readonly probes: Record<string, HealthProbe>,
    private readonly version: string,
  ) {}

  async check(): Promise<HealthReport> {
    const entries = await Promise.all(
      Object.entries(this.probes).map(async ([name, probe]) => {
        const started = performance.now();
        try {
          await withTimeout(probe);
          return [name, { status: 'up' as const, latencyMs: Math.round(performance.now() - started) }] as const;
        } catch (error) {
          return [
            name,
            {
              status: 'down' as const,
              latencyMs: Math.round(performance.now() - started),
              error: error instanceof Error ? error.message : String(error),
            },
          ] as const;
        }
      }),
    );

    const components = Object.fromEntries(entries);
    const allUp = entries.every(([, c]) => c.status === 'up');

    return {
      status: allUp ? 'ok' : 'degraded',
      version: this.version,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      components,
    };
  }
}
