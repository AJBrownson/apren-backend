import type { RequestHandler } from 'express';
import { requireClaims } from '../../middleware/auth.js';
import { bootstrapSchema } from '../guests/guest.schemas.js';
import { toGuestProfile, type GuestService } from '../guests/guest.service.js';

export interface AuthControllerDeps {
  readonly guests: GuestService;
}

export interface AuthController {
  readonly bootstrap: RequestHandler;
}

export function createAuthController(deps: AuthControllerDeps): AuthController {
  return {
    bootstrap: async (req, res) => {
      const input = bootstrapSchema.parse(req.body);
      const claims = requireClaims(req);
      const result = await deps.guests.bootstrap(claims, input);

      res.status(result.created ? 201 : 200).json({ data: toGuestProfile(result.guest) });
    },
  };
}
