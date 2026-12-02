import type { RequestHandler } from 'express';
import { requireAdminActor, requireGuestActor } from '../../middleware/auth.js';
import { auditContextFrom } from '../admin/audit.service.js';
import {
  adminPointsAdjustmentSchema,
  guestIdParamSchema,
  pointsLedgerQuerySchema,
} from './points.schemas.js';
import type { PointsService } from './points.service.js';

export interface PointsControllerDeps {
  readonly points: PointsService;
}

export interface PointsController {
  readonly getPoints: RequestHandler;
  readonly listLedger: RequestHandler;
  readonly adjustPoints: RequestHandler;
}

export function createPointsController(deps: PointsControllerDeps): PointsController {
  return {
    getPoints: async (req, res) => {
      const actor = requireGuestActor(req);
      res.json({
        data: await deps.points.getGuestPointsOverview(actor.guest.id),
      });
    },

    listLedger: async (req, res) => {
      const actor = requireGuestActor(req);
      const query = pointsLedgerQuerySchema.parse(req.query);
      res.json(await deps.points.listGuestPointsLedger(actor.guest.id, query));
    },

    adjustPoints: async (req, res) => {
      const actor = requireAdminActor(req);
      const guestId = guestIdParamSchema.parse(req.params.id);
      const body = adminPointsAdjustmentSchema.parse(req.body);
      const headerIdempotencyKey = req.header('idempotency-key')?.trim();

      const result = await deps.points.adjustPoints(
        actor,
        guestId,
        {
          ...body,
          ...(body.idempotencyKey === undefined &&
          headerIdempotencyKey !== undefined &&
          headerIdempotencyKey !== ''
            ? { idempotencyKey: headerIdempotencyKey }
            : {}),
        },
        auditContextFrom(req),
      );

      res.json({ data: result });
    },
  };
}
