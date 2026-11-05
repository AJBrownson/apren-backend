import type { RequestHandler } from 'express';
import { z } from 'zod';
import { requireAdminActor } from '../../middleware/auth.js';
import { auditContextFrom } from '../admin/audit.service.js';
import {
  createLocationSchema,
  listLocationsQuerySchema,
  updateLocationSchema,
} from './locations.schemas.js';
import type { LocationsService } from './locations.service.js';

export interface LocationsControllerDeps {
  readonly locations: LocationsService;
}

export interface LocationsController {
  readonly listPublic: RequestHandler;
  readonly listAdmin: RequestHandler;
  readonly create: RequestHandler;
  readonly update: RequestHandler;
  readonly remove: RequestHandler;
}

const locationIdSchema = z.uuid();

export function createLocationsController(
  deps: LocationsControllerDeps,
): LocationsController {
  return {
    listPublic: async (_req, res) => {
      res.json({ data: await deps.locations.listPublic() });
    },

    listAdmin: async (req, res) => {
      const query = listLocationsQuerySchema.parse(req.query);
      res.json({ data: await deps.locations.listAdmin(query) });
    },

    create: async (req, res) => {
      const body = createLocationSchema.parse(req.body);
      const actor = requireAdminActor(req);
      res
        .status(201)
        .json({ data: await deps.locations.create(actor, body, auditContextFrom(req)) });
    },

    update: async (req, res) => {
      const locationId = locationIdSchema.parse(req.params.id);
      const body = updateLocationSchema.parse(req.body);
      const actor = requireAdminActor(req);
      res.json({
        data: await deps.locations.update(actor, locationId, body, auditContextFrom(req)),
      });
    },

    remove: async (req, res) => {
      const locationId = locationIdSchema.parse(req.params.id);
      const actor = requireAdminActor(req);
      await deps.locations.remove(actor, locationId, auditContextFrom(req));
      res.status(204).end();
    },
  };
}
