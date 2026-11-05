import type { RequestHandler } from 'express';
import { AppError } from '../../lib/errors.js';
import { auditContextFrom } from '../admin/audit.service.js';
import { requireAdminActor } from '../../middleware/auth.js';
import { isSettingKey, type SettingKey } from './settings.registry.js';
import { putSettingSchema } from './settings.schemas.js';
import type { SettingsService } from './settings.service.js';

export interface SettingsControllerDeps {
  readonly settings: SettingsService;
}

export interface SettingsController {
  readonly get: RequestHandler;
  readonly put: RequestHandler;
}

function settingKeyFrom(value: string | string[] | undefined): SettingKey {
  if (typeof value !== 'string' || !isSettingKey(value)) {
    throw new AppError('NOT_FOUND', 404, { key: typeof value === 'string' ? value : null });
  }
  return value;
}

export function createSettingsController(deps: SettingsControllerDeps): SettingsController {
  return {
    get: async (req, res) => {
      const key = settingKeyFrom(req.params.key);
      res.json({ data: { key, value: await deps.settings.get(key) } });
    },
    put: async (req, res) => {
      const key = settingKeyFrom(req.params.key);
      const body = putSettingSchema.parse(req.body);
      const actor = requireAdminActor(req);
      const value = await deps.settings.update(key, body.value, actor, auditContextFrom(req));
      res.json({ data: { key, value } });
    },
  };
}
