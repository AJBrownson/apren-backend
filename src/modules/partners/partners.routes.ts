import { Router } from 'express';
import {
  authenticateToken,
  authenticate,
  requireRole,
  requireStaffRole,
} from '../../middleware/auth.js';
import type { ActorService } from '../auth/actor.service.js';
import type { TokenVerifier } from '../auth/auth.types.js';
import { createPartnersController, type PartnersController } from './partners.controller.js';
import type { PartnersService } from './partners.service.js';

export interface PartnerRouterDeps {
  readonly partners: PartnersService;
  readonly actors: ActorService;
  readonly verifier: TokenVerifier;
}

function buildController(deps: PartnerRouterDeps): PartnersController {
  return createPartnersController({ partners: deps.partners });
}

/** Mounted at `/v1/partners`. Registration only needs a verified token. */
export function createPartnerRegistrationRouter(deps: PartnerRouterDeps): Router {
  const router = Router();
  const controller = buildController(deps);
  const token = authenticateToken({ verifier: deps.verifier });

  router.post('/register', token, controller.register);

  return router;
}

/**
 * Mounted at `/v1/partner`. Any active partner-side login may read its own
 * profile; the owner and managers may change the business and bank details;
 * staff management is owner-only (API.md).
 */
export function createPartnerRouter(deps: PartnerRouterDeps): Router {
  const router = Router();
  const controller = buildController(deps);
  const auth = authenticate({ verifier: deps.verifier, actors: deps.actors });
  const canManage = [requireRole('partner'), requireStaffRole('OWNER', 'MANAGER')] as const;
  const ownerOnly = [requireRole('partner'), requireStaffRole('OWNER')] as const;

  router.get('/profile', auth, requireRole('partner'), controller.getProfile);
  router.patch('/profile', auth, ...canManage, controller.updateProfile);
  router.post('/bank-details', auth, ...canManage, controller.saveBankDetails);
  router.get('/banks', auth, requireRole('partner'), controller.listBanks);

  router.get('/staff', auth, ...ownerOnly, controller.listStaff);
  router.post('/staff', auth, ...ownerOnly, controller.createStaff);
  router.patch('/staff/:id', auth, ...ownerOnly, controller.updateStaff);
  router.delete('/staff/:id', auth, ...ownerOnly, controller.deleteStaff);

  return router;
}
