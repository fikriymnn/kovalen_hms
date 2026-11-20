import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import { resolveLanguage, translate } from '../i18n/messages.js';
import { AppError } from './app-error.js';

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new AppError(404, 'ROUTE_NOT_FOUND', `Endpoint ${req.method} ${req.path} tidak ditemukan`, { method: req.method, path: req.path }));
};

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err, req, res, _next) => {
    const language = resolveLanguage(req.headers['accept-language']);

    if (err instanceof AppError) {
      res.status(err.status).json({
        error: {
          code: err.code,
          message: translate(err.code, language, err.params) ?? err.message,
          ...(err.details ? { details: err.details } : {}),
        },
      });
      return;
    }

    if (err instanceof ZodError) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_FAILED',
          message: translate('VALIDATION_FAILED', language),
          details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      });
      return;
    }

    // pelanggaran unique constraint dari Prisma (P2002)
    if (isUniqueViolation(err)) {
      res.status(409).json({ error: { code: 'DUPLICATE_VALUE', message: translate('DUPLICATE_VALUE', language) } });
      return;
    }

    // body JSON rusak dari express.json()
    if (typeof err === 'object' && err !== null && (err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({ error: { code: 'VALIDATION_FAILED', message: translate('VALIDATION_FAILED', language) } });
      return;
    }

    logger.error({ err }, 'Unhandled error');
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: translate('INTERNAL_ERROR', language) } });
  };
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'P2002' && 'clientVersion' in err;
}
