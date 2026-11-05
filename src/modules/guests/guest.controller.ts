import type { RequestHandler } from 'express';
import { requireActor, requireGuestActor } from '../../middleware/auth.js';
import { updateMeSchema } from './guest.schemas.js';
import type { GuestService } from './guest.service.js';

export interface MeControllerDeps {
  readonly guests: GuestService;
}

export interface MeController {
  readonly getMe: RequestHandler;
  readonly updateMe: RequestHandler;
}

export function createMeController(deps: MeControllerDeps): MeController {
  return {
    getMe: async (req, res) => {
      res.json({ data: await deps.guests.getMe(requireActor(req)) });
    },
    updateMe: async (req, res) => {
      const input = updateMeSchema.parse(req.body);
      const actor = requireGuestActor(req);
      res.json({ data: await deps.guests.updateMe(actor.guest.id, input) });
    },
  };
}
