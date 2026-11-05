import { Router } from 'express';
import { authenticate, requireAdminRole, requireRole } from '../../middleware/auth.js';
import type { ActorService } from '../auth/actor.service.js';
import type { TokenVerifier } from '../auth/auth.types.js';
import { createLocationsController } from './locations.controller.js';
import type { LocationsService } from './locations.service.js';

export interface LocationsRouterDeps {
  readonly locations: LocationsService;
  readonly actors: ActorService;
  readonly verifier: TokenVerifier;
}

/** Mounted at `/v1/locations`. Public: no authentication. */
export function createLocationsRouter(deps: LocationsRouterDeps): Router {
  const router = Router();
  const controller = createLocationsController({ locations: deps.locations });

  router.get('/', controller.listPublic);

  return router;
}

/**
 * Mounted at `/v1/admin/locations`. Every admin may read; SUPER and REVIEWER may
 * add, edit and delete (PHASES.md Phase 2).
 */
export function createAdminLocationsRouter(deps: LocationsRouterDeps): Router {
  const router = Router();
  const controller = createLocationsController({ locations: deps.locations });
  const auth = authenticate({ verifier: deps.verifier, actors: deps.actors });
  const canManage = [requireRole('admin'), requireAdminRole('SUPER', 'REVIEWER')] as const;

  router.get('/', auth, requireRole('admin'), controller.listAdmin);
  router.post('/', auth, ...canManage, controller.create);
  router.patch('/:id', auth, ...canManage, controller.update);
  router.delete('/:id', auth, ...canManage, controller.remove);

  return router;
}
