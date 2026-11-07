import { Router } from 'express';
import { authenticate, requireRole, requireStaffRole } from '../../middleware/auth.js';
import type { ActorService } from '../auth/actor.service.js';
import type { TokenVerifier } from '../auth/auth.types.js';
import { createPartnerListingsController } from './listings.partner.controller.js';
import type { ListingsService } from './listings.service.js';

export interface PartnerListingsRouterDeps {
  readonly listings: ListingsService;
  readonly actors: ActorService;
  readonly verifier: TokenVerifier;
}

/**
 * Mounted at `/v1/partner/listings`. Owners and managers run content; front-desk
 * staff see bookings and the calendar only (API.md).
 */
export function createPartnerListingsRouter(deps: PartnerListingsRouterDeps): Router {
  const router = Router();
  const controller = createPartnerListingsController({ listings: deps.listings });
  const auth = authenticate({ verifier: deps.verifier, actors: deps.actors });
  const canManage = [requireRole('partner'), requireStaffRole('OWNER', 'MANAGER')] as const;

  router.get('/', auth, ...canManage, controller.list);
  router.post('/', auth, ...canManage, controller.create);
  router.get('/:id', auth, ...canManage, controller.get);
  router.patch('/:id', auth, ...canManage, controller.update);
  router.delete('/:id', auth, ...canManage, controller.remove);

  router.put('/:id/translations/:locale', auth, ...canManage, controller.setTranslation);
  router.post('/:id/submit', auth, ...canManage, controller.submit);
  router.patch('/:id/points-settings', auth, ...canManage, controller.updatePoints);

  router.post('/:id/images/upload-url', auth, ...canManage, controller.createUploadUrl);
  router.post('/:id/images', auth, ...canManage, controller.addImage);
  router.patch('/:id/images/:imageId', auth, ...canManage, controller.updateImage);
  router.delete('/:id/images/:imageId', auth, ...canManage, controller.deleteImage);

  return router;
}
