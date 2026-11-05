import { Router } from 'express';
import { authenticate, requireAdminRole, requireRole } from '../../middleware/auth.js';
import type { ActorService } from '../auth/actor.service.js';
import type { TokenVerifier } from '../auth/auth.types.js';
import type { PartnersService } from '../partners/partners.service.js';
import { createAdminPartnersController } from './partners.admin.controller.js';

export interface AdminPartnersRouterDeps {
  readonly partners: PartnersService;
  readonly actors: ActorService;
  readonly verifier: TokenVerifier;
}

/**
 * Mounted at `/v1/admin/partners`. Every admin may read the review queue;
 * approving, rejecting and suspending is reserved to SUPER and REVIEWER
 * (PHASES.md Phase 2).
 */
export function createAdminPartnersRouter(deps: AdminPartnersRouterDeps): Router {
  const router = Router();
  const controller = createAdminPartnersController({ partners: deps.partners });
  const auth = authenticate({ verifier: deps.verifier, actors: deps.actors });
  const canReview = [requireRole('admin'), requireAdminRole('SUPER', 'REVIEWER')] as const;

  router.get('/', auth, requireRole('admin'), controller.list);
  router.get('/:id', auth, requireRole('admin'), controller.get);
  router.post('/:id/approve', auth, ...canReview, controller.approve);
  router.post('/:id/reject', auth, ...canReview, controller.reject);
  router.post('/:id/suspend', auth, ...canReview, controller.suspend);

  return router;
}
