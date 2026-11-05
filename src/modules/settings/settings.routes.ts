import { Router } from 'express';
import { authenticate, requireAdminRole, requireRole } from '../../middleware/auth.js';
import type { ActorService } from '../auth/actor.service.js';
import type { TokenVerifier } from '../auth/auth.types.js';
import { createSettingsController } from './settings.controller.js';
import type { SettingsService } from './settings.service.js';

export interface SettingsRouterDeps {
  readonly settings: SettingsService;
  readonly actors: ActorService;
  readonly verifier: TokenVerifier;
}

/** Mounted at `/v1/admin/settings`. Reads are open to every admin; writes are SUPER. */
export function createSettingsRouter(deps: SettingsRouterDeps): Router {
  const router = Router();
  const controller = createSettingsController({ settings: deps.settings });
  const auth = authenticate({ verifier: deps.verifier, actors: deps.actors });

  router.get('/:key', auth, requireRole('admin'), controller.get);
  router.put('/:key', auth, requireRole('admin'), requireAdminRole('SUPER'), controller.put);

  return router;
}
