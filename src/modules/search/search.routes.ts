import { Router } from 'express';
import { optionalAuthenticateToken } from '../../middleware/auth.js';
import type { TokenVerifier } from '../auth/auth.types.js';
import { createSearchController } from './search.controller.js';
import type { SearchService } from './search.service.js';

export interface ListingsSearchRouterDeps {
  readonly search: SearchService;
}

export interface AiSearchRouterDeps {
  readonly search: SearchService;
  readonly verifier: TokenVerifier;
}

/** Mounted at `/v1/listings` for `GET /v1/listings`. */
export function createListingsSearchRouter(deps: ListingsSearchRouterDeps): Router {
  const router = Router();
  const controller = createSearchController({ search: deps.search });

  router.get('/', controller.searchListings);

  return router;
}

/** Mounted at `/v1/search` for `POST /v1/search/ai`. */
export function createAiSearchRouter(deps: AiSearchRouterDeps): Router {
  const router = Router();
  const controller = createSearchController({ search: deps.search });

  router.post(
    '/ai',
    optionalAuthenticateToken({ verifier: deps.verifier }),
    controller.aiSearch,
  );

  return router;
}
