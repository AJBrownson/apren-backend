import type { AccessTokenClaims, Actor } from '../modules/auth/auth.types.js';

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      /** Verified token claims; set by `authenticateToken` or `authenticate`. */
      auth?: AccessTokenClaims;
      /** Database actor; set by `authenticate` (not by `authenticateToken`). */
      actor?: Actor;
    }
  }
}

export {};
