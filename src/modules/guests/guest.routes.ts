import { Router } from 'express';
import { authenticate, requireRole } from '../../middleware/auth.js';
import type { ActorService } from '../auth/actor.service.js';
import type { TokenVerifier } from '../auth/auth.types.js';
import { createMeController } from './guest.controller.js';
import type { GuestService } from './guest.service.js';

export interface MeRouterDeps {
  readonly guests: GuestService;
  readonly actors: ActorService;
  readonly verifier: TokenVerifier;
}

/** Mounted at `/v1/me`. */
export function createMeRouter(deps: MeRouterDeps): Router {
  const router = Router();
  const controller = createMeController({ guests: deps.guests });
  const auth = authenticate({ verifier: deps.verifier, actors: deps.actors });

  router.get('/', auth, controller.getMe);
  router.patch('/', auth, requireRole('guest'), controller.updateMe);

  return router;
}
