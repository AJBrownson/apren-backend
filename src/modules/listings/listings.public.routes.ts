import { Router } from 'express';
import { createPublicListingsController } from './listings.public.controller.js';
import type { ListingsService } from './listings.service.js';

export interface PublicListingsRouterDeps {
  readonly listings: ListingsService;
}

/** Mounted at `/v1/listings`. Search is Phase 5; detail is public here. */
export function createPublicListingsRouter(deps: PublicListingsRouterDeps): Router {
  const router = Router();
  const controller = createPublicListingsController({ listings: deps.listings });

  router.get('/:slug', controller.get);

  return router;
}
