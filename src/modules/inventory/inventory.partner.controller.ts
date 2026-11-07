import type { RequestHandler } from 'express';
import { requirePartnerActor } from '../../middleware/auth.js';
import { auditContextFrom } from '../admin/audit.service.js';
import { listingIdSchema } from '../listings/listings.schemas.js';
import {
  bulkRoomInventorySchema,
  createDiningSlotSchema,
  createExperienceSessionSchema,
  createRoomTypeSchema,
  diningSlotIdSchema,
  experienceSessionIdSchema,
  listPartnerWindowQuerySchema,
  listRoomTypesQuerySchema,
  partnerCalendarQuerySchema,
  roomTypeIdSchema,
  updateDiningSlotSchema,
  updateExperienceSessionSchema,
  updateRoomTypeSchema,
} from './inventory.schemas.js';
import type { InventoryService } from './inventory.service.js';

export interface PartnerInventoryControllerDeps {
  readonly inventory: InventoryService;
}

export interface PartnerInventoryController {
  readonly listRoomTypes: RequestHandler;
  readonly createRoomType: RequestHandler;
  readonly updateRoomType: RequestHandler;
  readonly deleteRoomType: RequestHandler;
  readonly bulkUpdateRoomInventory: RequestHandler;
  readonly getCalendar: RequestHandler;
  readonly listDiningSlots: RequestHandler;
  readonly createDiningSlot: RequestHandler;
  readonly updateDiningSlot: RequestHandler;
  readonly deleteDiningSlot: RequestHandler;
  readonly listExperienceSessions: RequestHandler;
  readonly createExperienceSession: RequestHandler;
  readonly updateExperienceSession: RequestHandler;
  readonly deleteExperienceSession: RequestHandler;
}

export function createPartnerInventoryController(
  deps: PartnerInventoryControllerDeps,
): PartnerInventoryController {
  return {
    listRoomTypes: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const query = listRoomTypesQuerySchema.parse(req.query);
      const actor = requirePartnerActor(req);
      res.json({ data: await deps.inventory.listRoomTypes(actor, listingId, query) });
    },

    createRoomType: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const body = createRoomTypeSchema.parse(req.body);
      const actor = requirePartnerActor(req);
      res.status(201).json({
        data: await deps.inventory.createRoomType(
          actor,
          listingId,
          body,
          auditContextFrom(req),
        ),
      });
    },

    updateRoomType: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const roomTypeId = roomTypeIdSchema.parse(req.params.rtId);
      const body = updateRoomTypeSchema.parse(req.body);
      const actor = requirePartnerActor(req);
      res.json({
        data: await deps.inventory.updateRoomType(
          actor,
          listingId,
          roomTypeId,
          body,
          auditContextFrom(req),
        ),
      });
    },

    deleteRoomType: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const roomTypeId = roomTypeIdSchema.parse(req.params.rtId);
      const actor = requirePartnerActor(req);
      await deps.inventory.deleteRoomType(
        actor,
        listingId,
        roomTypeId,
        auditContextFrom(req),
      );
      res.status(204).end();
    },

    bulkUpdateRoomInventory: async (req, res) => {
      const roomTypeId = roomTypeIdSchema.parse(req.params.rtId);
      const body = bulkRoomInventorySchema.parse(req.body);
      const actor = requirePartnerActor(req);
      res.json({
        data: await deps.inventory.bulkUpdateRoomInventory(
          actor,
          roomTypeId,
          body,
          auditContextFrom(req),
        ),
      });
    },

    getCalendar: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const query = partnerCalendarQuerySchema.parse(req.query);
      const actor = requirePartnerActor(req);
      res.json({
        data: await deps.inventory.getPartnerCalendar(actor, listingId, query),
      });
    },

    listDiningSlots: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const query = listPartnerWindowQuerySchema.parse(req.query);
      const actor = requirePartnerActor(req);
      res.json({ data: await deps.inventory.listDiningSlots(actor, listingId, query) });
    },

    createDiningSlot: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const body = createDiningSlotSchema.parse(req.body);
      const actor = requirePartnerActor(req);
      res.status(201).json({
        data: await deps.inventory.createDiningSlot(
          actor,
          listingId,
          body,
          auditContextFrom(req),
        ),
      });
    },

    updateDiningSlot: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const slotId = diningSlotIdSchema.parse(req.params.slotId);
      const body = updateDiningSlotSchema.parse(req.body);
      const actor = requirePartnerActor(req);
      res.json({
        data: await deps.inventory.updateDiningSlot(
          actor,
          listingId,
          slotId,
          body,
          auditContextFrom(req),
        ),
      });
    },

    deleteDiningSlot: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const slotId = diningSlotIdSchema.parse(req.params.slotId);
      const actor = requirePartnerActor(req);
      await deps.inventory.deleteDiningSlot(actor, listingId, slotId, auditContextFrom(req));
      res.status(204).end();
    },

    listExperienceSessions: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const query = listPartnerWindowQuerySchema.parse(req.query);
      const actor = requirePartnerActor(req);
      res.json({
        data: await deps.inventory.listExperienceSessions(actor, listingId, query),
      });
    },

    createExperienceSession: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const body = createExperienceSessionSchema.parse(req.body);
      const actor = requirePartnerActor(req);
      res.status(201).json({
        data: await deps.inventory.createExperienceSession(
          actor,
          listingId,
          body,
          auditContextFrom(req),
        ),
      });
    },

    updateExperienceSession: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const sessionId = experienceSessionIdSchema.parse(req.params.sessionId);
      const body = updateExperienceSessionSchema.parse(req.body);
      const actor = requirePartnerActor(req);
      res.json({
        data: await deps.inventory.updateExperienceSession(
          actor,
          listingId,
          sessionId,
          body,
          auditContextFrom(req),
        ),
      });
    },

    deleteExperienceSession: async (req, res) => {
      const listingId = listingIdSchema.parse(req.params.id);
      const sessionId = experienceSessionIdSchema.parse(req.params.sessionId);
      const actor = requirePartnerActor(req);
      await deps.inventory.deleteExperienceSession(
        actor,
        listingId,
        sessionId,
        auditContextFrom(req),
      );
      res.status(204).end();
    },
  };
}
