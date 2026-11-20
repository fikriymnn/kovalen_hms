import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { jsonContent } from '../../core/openapi/schemas.js';
import { healthReportSchema, livenessSchema } from './health.schema.js';

export const healthPaths: ZodOpenApiPathsObject = {
  '/api/v1/health': {
    get: {
      tags: ['Health'],
      summary: 'Readiness: cek database dan Redis',
      security: [],
      responses: {
        '200': { description: 'Semua komponen up', content: jsonContent(healthReportSchema) },
        '503': { description: 'Ada komponen yang down', content: jsonContent(healthReportSchema) },
      },
    },
  },
  '/api/v1/health/live': {
    get: {
      tags: ['Health'],
      summary: 'Liveness: proses server hidup',
      security: [],
      responses: {
        '200': { description: 'Server hidup', content: jsonContent(livenessSchema) },
      },
    },
  },
};
