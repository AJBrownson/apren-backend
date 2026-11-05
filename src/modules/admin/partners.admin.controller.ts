import type { RequestHandler } from 'express';
import { z } from 'zod';
import { requireAdminActor } from '../../middleware/auth.js';
import { auditContextFrom } from '../admin/audit.service.js';
import { listPartnersQuerySchema, partnerReasonSchema } from '../partners/partners.schemas.js';
import type { PartnersService } from '../partners/partners.service.js';

export interface AdminPartnersControllerDeps {
  readonly partners: PartnersService;
}

export interface AdminPartnersController {
  readonly list: RequestHandler;
  readonly get: RequestHandler;
  readonly approve: RequestHandler;
  readonly reject: RequestHandler;
  readonly suspend: RequestHandler;
}

const partnerIdSchema = z.uuid();

/**
 * Mounted at `/v1/admin/partners`. The admin module owns Admin, AuditLog and
 * Location (ARCHITECTURE.md 4); Partner rows belong to the partners module, so
 * these handlers only translate HTTP into `PartnersService` calls.
 */
export function createAdminPartnersController(
  deps: AdminPartnersControllerDeps,
): AdminPartnersController {
  return {
    list: async (req, res) => {
      const query = listPartnersQuerySchema.parse(req.query);
      res.json(await deps.partners.listPartners(query));
    },

    get: async (req, res) => {
      const partnerId = partnerIdSchema.parse(req.params.id);
      res.json({ data: await deps.partners.getPartner(partnerId) });
    },

    approve: async (req, res) => {
      const partnerId = partnerIdSchema.parse(req.params.id);
      const actor = requireAdminActor(req);
      res.json({
        data: await deps.partners.approvePartner(actor, partnerId, auditContextFrom(req)),
      });
    },

    reject: async (req, res) => {
      const partnerId = partnerIdSchema.parse(req.params.id);
      const body = partnerReasonSchema.parse(req.body);
      const actor = requireAdminActor(req);
      res.json({
        data: await deps.partners.rejectPartner(
          actor,
          partnerId,
          body.reason,
          auditContextFrom(req),
        ),
      });
    },

    suspend: async (req, res) => {
      const partnerId = partnerIdSchema.parse(req.params.id);
      const body = partnerReasonSchema.parse(req.body);
      const actor = requireAdminActor(req);
      res.json({
        data: await deps.partners.suspendPartner(
          actor,
          partnerId,
          body.reason,
          auditContextFrom(req),
        ),
      });
    },
  };
}
