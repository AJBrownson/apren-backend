import type { RequestHandler } from 'express';
import { requirePartnerActor } from '../../middleware/auth.js';
import { auditContextFrom } from '../admin/audit.service.js';
import {
  createListingImageSchema,
  createListingSchema,
  imageIdSchema,
  imageUploadUrlSchema,
  listPartnerListingsQuerySchema,
  listingIdSchema,
  listingLocale,
  listingPointsSettingsSchema,
  listingTranslationSchema,
  updateListingImageSchema,
  updateListingSchema,
} from './listings.schemas.js';
import type { ListingsService } from './listings.service.js';

export interface PartnerListingsControllerDeps {
  readonly listings: ListingsService;
}

export interface PartnerListingsController {
  readonly list: RequestHandler;
  readonly create: RequestHandler;
  readonly get: RequestHandler;
  readonly update: RequestHandler;
  readonly remove: RequestHandler;
  readonly setTranslation: RequestHandler;
  readonly submit: RequestHandler;
  readonly updatePoints: RequestHandler;
  readonly createUploadUrl: RequestHandler;
  readonly addImage: RequestHandler;
  readonly updateImage: RequestHandler;
  readonly deleteImage: RequestHandler;
}

export function createPartnerListingsController(
  deps: PartnerListingsControllerDeps,
): PartnerListingsController {
  return {
    list: async (req, res) => {
      const query = listPartnerListingsQuerySchema.parse(req.query);
      const actor = requirePartnerActor(req);
      res.json(await deps.listings.listPartnerListings(actor, query));
    },

    create: async (req, res) => {
      const body = createListingSchema.parse(req.body);
      const actor = requirePartnerActor(req);
      res.status(201).json({
        data: await deps.listings.createListing(actor, body, auditContextFrom(req)),
      });
    },

    get: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const actor = requirePartnerActor(req);
      res.json({ data: await deps.listings.getPartnerListing(actor, listingId) });
    },

    update: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const body = updateListingSchema.parse(req.body);
      const actor = requirePartnerActor(req);
      res.json({
        data: await deps.listings.updateListing(
          actor,
          listingId,
          body,
          auditContextFrom(req),
        ),
      });
    },

    remove: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const actor = requirePartnerActor(req);
      await deps.listings.deleteListing(actor, listingId, auditContextFrom(req));
      res.status(204).end();
    },

    setTranslation: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const locale = listingLocale.parse(req.params.locale);
      const body = listingTranslationSchema.parse(req.body);
      const actor = requirePartnerActor(req);
      res.json({
        data: await deps.listings.setPartnerTranslation(
          actor,
          listingId,
          locale,
          body,
          auditContextFrom(req),
        ),
      });
    },

    submit: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const actor = requirePartnerActor(req);
      res.json({
        data: await deps.listings.submitListing(actor, listingId, auditContextFrom(req)),
      });
    },

    updatePoints: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const body = listingPointsSettingsSchema.parse(req.body);
      const actor = requirePartnerActor(req);
      res.json({
        data: await deps.listings.updatePointsSettings(
          actor,
          listingId,
          body,
          auditContextFrom(req),
        ),
      });
    },

    createUploadUrl: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const body = imageUploadUrlSchema.parse(req.body);
      const actor = requirePartnerActor(req);
      res.json({
        data: await deps.listings.createImageUploadUrl(actor, listingId, body),
      });
    },

    addImage: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const body = createListingImageSchema.parse(req.body);
      const actor = requirePartnerActor(req);
      res.status(201).json({
        data: await deps.listings.addImage(actor, listingId, body, auditContextFrom(req)),
      });
    },

    updateImage: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const imageId = imageIdSchema.parse(req.params.imageId);
      const body = updateListingImageSchema.parse(req.body);
      const actor = requirePartnerActor(req);
      res.json({
        data: await deps.listings.updateImage(
          actor,
          listingId,
          imageId,
          body,
          auditContextFrom(req),
        ),
      });
    },

    deleteImage: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const imageId = imageIdSchema.parse(req.params.imageId);
      const actor = requirePartnerActor(req);
      await deps.listings.deleteImage(actor, listingId, imageId, auditContextFrom(req));
      res.status(204).end();
    },
  };
}
