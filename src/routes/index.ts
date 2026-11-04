import { Router } from 'express';

/**
 * `/v1` router. Modules are mounted here as their phases land, so every versioned
 * route shares one place to read the surface area.
 */
export function createApiRouter(): Router {
  return Router();
}
