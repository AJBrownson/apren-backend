import { Router } from 'express';
import { authenticate, requireRole, requireStaffRole } from '../../middleware/auth.js';
import type { ActorService } from '../auth/actor.service.js';
import type { TokenVerifier } from '../auth/auth.types.js';
import { createPartnerInventoryController } from './inventory.partner.controller.js';
import type { InventoryService } from './inventory.service.js';

export interface PartnerInventoryRouterDeps {
  readonly inventory: InventoryService;
  readonly actors: ActorService;
  readonly verifier: TokenVerifier;
}

/**
 * Mounted at `/v1/partner`. Owners and managers manage room types, inventory,
 * dining slots, and experience sessions; front-desk staff can read the calendar
 * view (API.md).
 */
export function createPartnerInventoryRouter(deps: PartnerInventoryRouterDeps): Router {
  const router = Router();
  const controller = createPartnerInventoryController({ inventory: deps.inventory });
  const auth = authenticate({ verifier: deps.verifier, actors: deps.actors });
  const canManage = [requireRole('partner'), requireStaffRole('OWNER', 'MANAGER')] as const;

  router.get('/listings/:id/room-types', auth, ...canManage, controller.listRoomTypes);
  router.post('/listings/:id/room-types', auth, ...canManage, controller.createRoomType);
  router.patch('/listings/:id/room-types/:rtId', auth, ...canManage, controller.updateRoomType);
  router.delete(
    '/listings/:id/room-types/:rtId',
    auth,
    ...canManage,
    controller.deleteRoomType,
  );

  router.put(
    '/room-types/:rtId/inventory',
    auth,
    ...canManage,
    controller.bulkUpdateRoomInventory,
  );

  router.get(
    '/listings/:id/calendar',
    auth,
    requireRole('partner'),
    controller.getCalendar,
  );

  router.get('/listings/:id/dining-slots', auth, ...canManage, controller.listDiningSlots);
  router.post('/listings/:id/dining-slots', auth, ...canManage, controller.createDiningSlot);
  router.patch(
    '/listings/:id/dining-slots/:slotId',
    auth,
    ...canManage,
    controller.updateDiningSlot,
  );
  router.delete(
    '/listings/:id/dining-slots/:slotId',
    auth,
    ...canManage,
    controller.deleteDiningSlot,
  );

  router.get(
    '/listings/:id/sessions',
    auth,
    ...canManage,
    controller.listExperienceSessions,
  );
  router.post(
    '/listings/:id/sessions',
    auth,
    ...canManage,
    controller.createExperienceSession,
  );
  router.patch(
    '/listings/:id/sessions/:sessionId',
    auth,
    ...canManage,
    controller.updateExperienceSession,
  );
  router.delete(
    '/listings/:id/sessions/:sessionId',
    auth,
    ...canManage,
    controller.deleteExperienceSession,
  );

  return router;
}
