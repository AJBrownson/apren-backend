import { Router } from 'express';
import type { Services } from '../services.js';
import { createAuthRouter } from '../modules/auth/auth.routes.js';
import type { TokenVerifier } from '../modules/auth/auth.types.js';
import { createMeRouter } from '../modules/guests/guest.routes.js';
import { createSettingsRouter } from '../modules/settings/settings.routes.js';

export interface ApiRouterDeps {
  readonly verifier: TokenVerifier;
  readonly services: Services;
}

/**
 * `/v1` router. Modules are mounted here as their phases land, so every versioned
 * route shares one place to read the surface area.
 */
export function createApiRouter(deps: ApiRouterDeps): Router {
  const router = Router();
  const { services, verifier } = deps;

  router.use('/auth', createAuthRouter({ guests: services.guests, verifier }));
  router.use(
    '/me',
    createMeRouter({ guests: services.guests, actors: services.actors, verifier }),
  );
  router.use(
    '/admin/settings',
    createSettingsRouter({
      settings: services.settings,
      actors: services.actors,
      verifier,
    }),
  );

  return router;
}
