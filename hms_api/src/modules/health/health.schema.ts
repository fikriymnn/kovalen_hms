import { z } from 'zod';

export const componentStatusSchema = z
  .object({
    status: z.enum(['up', 'down']),
    latencyMs: z.number().int().meta({ example: 3 }),
    error: z.string().optional().meta({ description: 'Pesan error jika status down' }),
  })
  .meta({ id: 'HealthComponent' });

export const healthReportSchema = z
  .object({
    status: z.enum(['ok', 'degraded']).meta({ description: '`ok` jika semua komponen up' }),
    version: z.string().meta({ example: '0.1.0' }),
    uptimeSeconds: z.number().int().meta({ example: 120 }),
    timestamp: z.iso.datetime(),
    components: z.record(z.string(), componentStatusSchema).meta({
      example: { database: { status: 'up', latencyMs: 3 }, redis: { status: 'up', latencyMs: 1 } },
    }),
  })
  .meta({ id: 'HealthReport' });

export const livenessSchema = z.object({ status: z.literal('ok') }).meta({ id: 'Liveness' });

export type HealthReport = z.infer<typeof healthReportSchema>;
export type ComponentStatus = z.infer<typeof componentStatusSchema>['status'];
