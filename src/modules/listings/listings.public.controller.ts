import type { RequestHandler } from 'express';
import { resolveLocale } from '../../lib/i18n.js';
import { listingSlugSchema } from './listings.schemas.js';
import type { ListingsService } from './listings.service.js';

export interface PublicListingsControllerDeps {
  readonly listings: ListingsService;
}

export interface PublicListingsController {
  readonly get: RequestHandler;
}

export function createPublicListingsController(
  deps: PublicListingsControllerDeps,
): PublicListingsController {
  return {
    get: async (req, res) => {
      const slug = listingSlugSchema.parse(req.params.slug);
      const locale = resolveLocale({
        lang: req.query.lang,
        acceptLanguage: req.headers['accept-language'],
      });
      res.json({ data: await deps.listings.getPublicListing(slug, locale) });
    },
  };
}
