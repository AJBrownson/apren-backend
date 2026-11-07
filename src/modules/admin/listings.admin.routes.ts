import { Router } from 'express';
import { authenticate, requireAdminRole, requireRole } from '../../middleware/auth.js';
import type { ActorService } from '../auth/actor.service.js';
import type { TokenVerifier } from '../auth/auth.types.js';
import { createAdminListingsController } from './listings.admin.controller.js';
import type { ListingsService } from '../listings/listings.service.js';

export interface AdminListingsRouterDeps {
  readonly listings: ListingsService;
  readonly actors: ActorService;
  readonly verifier: TokenVerifier;
}

/**
 * Mounted at `/v1/admin/listings`. Every admin may read the queue; review
 * decisions and text edits are reserved to SUPER and REVIEWER (API.md).
 */
export function createAdminListingsRouter(deps: AdminListingsRouterDeps): Router {
  const router = Router();
  const controller = createAdminListingsController({ listings: deps.listings });
  const auth = authenticate({ verifier: deps.verifier, actors: deps.actors });
  const canReview = [requireRole('admin'), requireAdminRole('SUPER', 'REVIEWER')] as const;

  router.get('/', auth, requireRole('admin'), controller.list);
  router.get('/:id', auth, requireRole('admin'), controller.get);
  router.put('/:id/translations/:locale', auth, ...canReview, controller.setTranslation);
  router.post('/:id/approve', auth, ...canReview, controller.approve);
  router.post('/:id/reject', auth, ...canReview, controller.reject);
  router.post('/:id/suspend', auth, ...canReview, controller.suspend);

  return router;
}
