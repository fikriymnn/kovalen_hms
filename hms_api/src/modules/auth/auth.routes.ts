import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { requireAuth } from '../../core/auth/middleware.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { AppError } from '../../core/errors/app-error.js';
import type { AuthController } from './auth.controller.js';

export function authRoutes(controller: AuthController, tokens: TokenService, loginRateLimitPerMinute: number): Router {
  const router = Router();

  const loginLimiter = rateLimit({
    windowMs: 60_000,
    limit: loginRateLimitPerMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new AppError(429, 'TOO_MANY_REQUESTS')),
  });

  // Boleh dipakai user yang masih wajib ganti password
  const authPending = requireAuth(tokens, { allowPasswordChangePending: true });

  router.post('/login', loginLimiter, controller.login);
  router.post('/refresh', loginLimiter, controller.refresh);
  router.post('/logout', authPending, controller.logout);
  router.post('/change-password', authPending, controller.changePassword);
  router.get('/me', authPending, controller.me);

  return router;
}
