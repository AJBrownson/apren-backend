import { Router } from 'express';
import type { Services } from '../services.js';
import { createAdminListingsRouter } from '../modules/admin/listings.admin.routes.js';
import { createAdminPartnersRouter } from '../modules/admin/partners.admin.routes.js';
import { createAuthRouter } from '../modules/auth/auth.routes.js';
import type { TokenVerifier } from '../modules/auth/auth.types.js';
import { createMeRouter } from '../modules/guests/guest.routes.js';
import { createPartnerInventoryRouter } from '../modules/inventory/inventory.partner.routes.js';
import { createPublicInventoryRouter } from '../modules/inventory/inventory.public.routes.js';
import type { InventoryService } from '../modules/inventory/inventory.service.js';
import { createPartnerListingsRouter } from '../modules/listings/listings.partner.routes.js';
import { createPublicListingsRouter } from '../modules/listings/listings.public.routes.js';
import {
  createAdminLocationsRouter,
  createLocationsRouter,
} from '../modules/locations/locations.routes.js';
import {
  createPartnerRegistrationRouter,
  createPartnerRouter,
} from '../modules/partners/partners.routes.js';
import {
  createAdminPointsRouter,
  createGuestPointsRouter,
} from '../modules/points/points.routes.js';
import {
  createAiSearchRouter,
  createListingsSearchRouter,
} from '../modules/search/search.routes.js';
import { createSettingsRouter } from '../modules/settings/settings.routes.js';
import type { ActorService } from '../modules/auth/actor.service.js';
import type { PartnersService } from '../modules/partners/partners.service.js';
import type { LocationsService } from '../modules/locations/locations.service.js';
import type { ListingsService } from '../modules/listings/listings.service.js';

export interface ApiRouterDeps {
  readonly verifier: TokenVerifier;
  readonly services: Services;
}

interface PhaseTwoDeps {
  readonly actors: ActorService;
  readonly partners: PartnersService;
  readonly locations: LocationsService;
  readonly listings: ListingsService;
  readonly inventory: InventoryService;
  readonly verifier: TokenVerifier;
}

function phaseTwoDeps(deps: ApiRouterDeps): PhaseTwoDeps {
  return {
    actors: deps.services.actors,
    partners: deps.services.partners,
    locations: deps.services.locations,
    listings: deps.services.listings,
    inventory: deps.services.inventory,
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
  router.use('/partner/listings', createPartnerListingsRouter(phaseTwo));
  router.use('/partner', createPartnerInventoryRouter(phaseTwo));
  router.use('/partner', createPartnerRouter(phaseTwo));
  router.use('/listings', createListingsSearchRouter({ search: services.search }));
  router.use('/listings', createPublicInventoryRouter({ inventory: services.inventory }));
  router.use('/listings', createPublicListingsRouter({ listings: services.listings }));
  router.use('/search', createAiSearchRouter({ search: services.search, verifier }));
  router.use('/locations', createLocationsRouter(phaseTwo));
  router.use('/admin/partners', createAdminPartnersRouter(phaseTwo));
  router.use('/admin/listings', createAdminListingsRouter(phaseTwo));
  router.use('/admin/locations', createAdminLocationsRouter(phaseTwo));
  router.use(
    '/points',
    createGuestPointsRouter({
      points: services.points,
      actors: services.actors,
      verifier,
    }),
  );
  router.use(
    '/admin/guests',
    createAdminPointsRouter({
      points: services.points,
      actors: services.actors,
      verifier,
    }),
  );

  return router;
}
