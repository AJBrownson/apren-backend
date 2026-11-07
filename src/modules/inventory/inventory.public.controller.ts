import type { RequestHandler } from 'express';
import { resolveLocale } from '../../lib/i18n.js';
import { listingIdSchema } from '../listings/listings.schemas.js';
import { publicAvailabilityQuerySchema } from './inventory.schemas.js';
import type { InventoryService } from './inventory.service.js';

export interface PublicInventoryControllerDeps {
  readonly inventory: InventoryService;
}

export interface PublicInventoryController {
  readonly getAvailability: RequestHandler;
}

export function createPublicInventoryController(
  deps: PublicInventoryControllerDeps,
): PublicInventoryController {
  return {
    getAvailability: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const query = publicAvailabilityQuerySchema.parse(req.query);
      const locale = resolveLocale({
        lang: query.lang,
        acceptLanguage: req.headers['accept-language'],
      });
      res.json({
        data: await deps.inventory.getPublicAvailability(listingId, query, locale),
      });
    },
  };
}
