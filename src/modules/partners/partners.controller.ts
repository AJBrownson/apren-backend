import type { RequestHandler } from 'express';
import { z } from 'zod';
import { requireClaims, requirePartnerActor } from '../../middleware/auth.js';
import { auditContextFrom } from '../admin/audit.service.js';
import {
  bankDetailsSchema,
  createStaffSchema,
  registerPartnerSchema,
  updatePartnerProfileSchema,
  updateStaffSchema,
} from './partners.schemas.js';
import type { PartnersService } from './partners.service.js';

export interface PartnersControllerDeps {
  readonly partners: PartnersService;
}

export interface PartnersController {
  readonly register: RequestHandler;
  readonly getProfile: RequestHandler;
  readonly updateProfile: RequestHandler;
  readonly saveBankDetails: RequestHandler;
  readonly listBanks: RequestHandler;
  readonly listStaff: RequestHandler;
  readonly createStaff: RequestHandler;
  readonly updateStaff: RequestHandler;
  readonly deleteStaff: RequestHandler;
}

const staffIdSchema = z.uuid();

export function createPartnersController(deps: PartnersControllerDeps): PartnersController {
  return {
    register: async (req, res) => {
      const body = registerPartnerSchema.parse(req.body);
      const result = await deps.partners.register(requireClaims(req), body);
      res.status(result.created ? 201 : 200).json({ data: result.profile });
    },

    getProfile: async (req, res) => {
      res.json({ data: deps.partners.getProfile(requirePartnerActor(req)) });
    },

    updateProfile: async (req, res) => {
      const body = updatePartnerProfileSchema.parse(req.body);
      const actor = requirePartnerActor(req);
      res.json({
        data: await deps.partners.updateProfile(actor, body, auditContextFrom(req)),
      });
    },

    saveBankDetails: async (req, res) => {
      const body = bankDetailsSchema.parse(req.body);
      const actor = requirePartnerActor(req);
      res.json({
        data: await deps.partners.saveBankDetails(actor, body, auditContextFrom(req)),
      });
    },

    listBanks: async (_req, res) => {
      res.json({ data: await deps.partners.listBanks() });
    },

    listStaff: async (req, res) => {
      res.json({ data: await deps.partners.listStaff(requirePartnerActor(req)) });
    },

    createStaff: async (req, res) => {
      const body = createStaffSchema.parse(req.body);
      const actor = requirePartnerActor(req);
      res.status(201).json({
        data: await deps.partners.inviteStaff(actor, body, auditContextFrom(req)),
      });
    },

    updateStaff: async (req, res) => {
      const staffId = staffIdSchema.parse(req.params.id);
      const body = updateStaffSchema.parse(req.body);
      const actor = requirePartnerActor(req);
      res.json({
        data: await deps.partners.updateStaff(actor, staffId, body, auditContextFrom(req)),
      });
    },

    deleteStaff: async (req, res) => {
      const staffId = staffIdSchema.parse(req.params.id);
      const actor = requirePartnerActor(req);
      res.json({
        data: await deps.partners.deactivateStaff(actor, staffId, auditContextFrom(req)),
      });
    },
  };
}
