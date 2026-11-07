import type { RequestHandler } from 'express';
import { resolveLocale } from '../../lib/i18n.js';
import { aiSearchBodySchema, searchListingsQuerySchema } from './search.schemas.js';
import type { SearchService } from './search.service.js';

export interface SearchControllerDeps {
  readonly search: SearchService;
}

export interface SearchController {
  readonly searchListings: RequestHandler;
  readonly aiSearch: RequestHandler;
}

export function createSearchController(deps: SearchControllerDeps): SearchController {
  return {
    searchListings: async (req, res) => {
      const query = searchListingsQuerySchema.parse(req.query);
      const locale = resolveLocale({
        lang: query.lang,
        acceptLanguage: req.headers['accept-language'],
      });
      res.json(await deps.search.search(query, locale));
    },

    aiSearch: async (req, res) => {
      const body = aiSearchBodySchema.parse(req.body);
      const locale = resolveLocale({
        lang: body.lang ?? req.query.lang,
        acceptLanguage: req.headers['accept-language'],
      });
      const result = await deps.search.aiSearch(body, locale, {
        userId: req.auth?.subject,
        ip: req.ip,
      });
      res.json({ data: result });
    },
  };
}
