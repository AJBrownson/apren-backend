import { Router } from 'express';
import { authenticate, requireAdminRole, requireRole } from '../../middleware/auth.js';
import type { ActorService } from '../auth/actor.service.js';
import type { TokenVerifier } from '../auth/auth.types.js';
import { createPointsController } from './points.controller.js';
import type { PointsService } from './points.service.js';

export interface PointsRouterDeps {
  readonly points: PointsService;
  readonly actors: ActorService;
  readonly verifier: TokenVerifier;
}

/** Mounted at `/v1/points` for guest points overview and ledger history. */
export function createGuestPointsRouter(deps: PointsRouterDeps): Router {
  const router = Router();
  const controller = createPointsController({ points: deps.points });
  const auth = authenticate({ verifier: deps.verifier, actors: deps.actors });

  router.get('/', auth, requireRole('guest'), controller.getPoints);
  router.get('/ledger', auth, requireRole('guest'), controller.listLedger);

  return router;
}

/** Mounted at `/v1/admin/guests` for audited admin points adjustments. */
export function createAdminPointsRouter(deps: PointsRouterDeps): Router {
  const router = Router();
  const controller = createPointsController({ points: deps.points });
  const auth = authenticate({ verifier: deps.verifier, actors: deps.actors });
  const canAdjust = [
    requireRole('admin'),
    requireAdminRole('SUPER', 'FINANCE', 'SUPPORT'),
  ] as const;

  router.post('/:id/points-adjustment', auth, ...canAdjust, controller.adjustPoints);

  return router;
}
