import type { AccessClaims } from '../core/auth/tokens.js';

declare global {
  namespace Express {
    interface Request {
      /** Diisi middleware requireAuth */
      auth?: AccessClaims;
    }
  }
}

export {};
