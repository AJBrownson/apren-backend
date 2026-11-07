import type { RequestHandler } from 'express';
import { requireAdminActor } from '../../middleware/auth.js';
import { auditContextFrom } from '../admin/audit.service.js';
import {
  listAdminListingsQuerySchema,
  listingIdSchema,
  listingLocale,
  listingReasonSchema,
  listingTranslationSchema,
} from '../listings/listings.schemas.js';
import type { ListingsService } from '../listings/listings.service.js';

export interface AdminListingsControllerDeps {
  readonly listings: ListingsService;
}

export interface AdminListingsController {
  readonly list: RequestHandler;
  readonly get: RequestHandler;
  readonly setTranslation: RequestHandler;
  readonly approve: RequestHandler;
  readonly reject: RequestHandler;
  readonly suspend: RequestHandler;
}

export function createAdminListingsController(
  deps: AdminListingsControllerDeps,
): AdminListingsController {
  return {
    list: async (req, res) => {
      const query = listAdminListingsQuerySchema.parse(req.query);
      res.json(await deps.listings.listAdminListings(query));
    },

    get: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      res.json({ data: await deps.listings.getAdminListing(listingId) });
    },

    setTranslation: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const locale = listingLocale.parse(req.params.locale);
      const body = listingTranslationSchema.parse(req.body);
      const actor = requireAdminActor(req);
      res.json({
        data: await deps.listings.setAdminTranslation(
          actor,
          listingId,
          locale,
          body,
          auditContextFrom(req),
        ),
      });
    },

    approve: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const actor = requireAdminActor(req);
      res.json({
        data: await deps.listings.approveListing(actor, listingId, auditContextFrom(req)),
      });
    },

    reject: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const body = listingReasonSchema.parse(req.body);
      const actor = requireAdminActor(req);
      res.json({
        data: await deps.listings.rejectListing(
          actor,
          listingId,
          body.reason,
          auditContextFrom(req),
        ),
      });
    },

    suspend: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const body = listingReasonSchema.parse(req.body);
      const actor = requireAdminActor(req);
      res.json({
        data: await deps.listings.suspendListing(
          actor,
          listingId,
          body.reason,
          auditContextFrom(req),
        ),
      });
    },
  };
}
