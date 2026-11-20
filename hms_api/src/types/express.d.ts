import type { PropertyContext } from '../core/auth/access.js';
import type { AccessClaims } from '../core/auth/tokens.js';

declare global {
  namespace Express {
    interface Request {
      /** Diisi middleware requireAuth */
      auth?: AccessClaims;
      /** Diisi middleware requireProperty (header X-Property-Id) */
      property?: PropertyContext;
    }
  }
}

export {};
