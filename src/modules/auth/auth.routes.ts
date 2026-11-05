import { Router } from 'express';
import { authenticateToken } from '../../middleware/auth.js';
import type { GuestService } from '../guests/guest.service.js';
import { createAuthController } from './auth.controller.js';
import type { TokenVerifier } from './auth.types.js';

export interface AuthRouterDeps {
  readonly guests: GuestService;
  readonly verifier: TokenVerifier;
}

export function createAuthRouter(deps: AuthRouterDeps): Router {
  const router = Router();
  const controller = createAuthController({ guests: deps.guests });

  // The actor row does not exist yet, so this route verifies the token only.
  router.post('/bootstrap', authenticateToken({ verifier: deps.verifier }), controller.bootstrap);

  return router;
}
