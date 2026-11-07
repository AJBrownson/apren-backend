import { Router } from 'express';
import { createPublicInventoryController } from './inventory.public.controller.js';
import type { InventoryService } from './inventory.service.js';

export interface PublicInventoryRouterDeps {
  readonly inventory: InventoryService;
}

/** Mounted at `/v1/listings` alongside the public listing detail router. */
export function createPublicInventoryRouter(deps: PublicInventoryRouterDeps): Router {
  const router = Router();
  const controller = createPublicInventoryController({ inventory: deps.inventory });

  router.get('/:id/availability', controller.getAvailability);

  return router;
}
