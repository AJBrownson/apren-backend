import { Router } from 'express';
import type { Services } from '../services.js';
import { createAdminPartnersRouter } from '../modules/admin/partners.admin.routes.js';
import { createAuthRouter } from '../modules/auth/auth.routes.js';
import type { TokenVerifier } from '../modules/auth/auth.types.js';
import { createMeRouter } from '../modules/guests/guest.routes.js';
import {
  createAdminLocationsRouter,
  createLocationsRouter,
} from '../modules/locations/locations.routes.js';
import {
  createPartnerRegistrationRouter,
  createPartnerRouter,
} from '../modules/partners/partners.routes.js';
import { createSettingsRouter } from '../modules/settings/settings.routes.js';
import type { ActorService } from '../modules/auth/actor.service.js';
import type { PartnersService } from '../modules/partners/partners.service.js';
import type { LocationsService } from '../modules/locations/locations.service.js';

export interface ApiRouterDeps {
  readonly verifier: TokenVerifier;
  readonly services: Services;
}

interface PhaseTwoDeps {
  readonly actors: ActorService;
  readonly partners: PartnersService;
  readonly locations: LocationsService;
  readonly verifier: TokenVerifier;
}

function phaseTwoDeps(deps: ApiRouterDeps): PhaseTwoDeps {
  return {
    actors: deps.services.actors,
    partners: deps.services.partners,
    locations: deps.services.locations,
    verifier: deps.verifier,
  };
}

/**
 * `/v1` router. Modules are mounted here as their phases land, so every versioned
 * route shares one place to read the surface area.
 */
export function createApiRouter(deps: ApiRouterDeps): Router {
  const router = Router();
  const { services, verifier } = deps;
  const phaseTwo = phaseTwoDeps(deps);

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
  router.use('/partners', createPartnerRegistrationRouter(phaseTwo));
  router.use('/partner', createPartnerRouter(phaseTwo));
  router.use('/locations', createLocationsRouter(phaseTwo));
  router.use('/admin/partners', createAdminPartnersRouter(phaseTwo));
  router.use('/admin/locations', createAdminLocationsRouter(phaseTwo));

  return router;
}
