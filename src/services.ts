import type { PrismaClient } from './lib/prisma.js';
import type { Providers } from './providers/index.js';
import { AdminService } from './modules/admin/admin.service.js';
import { AuditService } from './modules/admin/audit.service.js';
import { ActorService } from './modules/auth/actor.service.js';
import { GuestService } from './modules/guests/guest.service.js';
import { LocationsService } from './modules/locations/locations.service.js';
import { PartnersService } from './modules/partners/partners.service.js';
import { PointsService } from './modules/points/points.service.js';
import { SettingsService } from './modules/settings/settings.service.js';

/**
 * Module services wired once per process (and once per test app). Modules call each
 * other through these instances, never by reaching into another module's tables
 * (ARCHITECTURE.md 4, AGENTS.md rule 3).
 */
export interface Services {
  readonly audit: AuditService;
  readonly settings: SettingsService;
  readonly points: PointsService;
  readonly guests: GuestService;
  readonly actors: ActorService;
  readonly admins: AdminService;
  readonly partners: PartnersService;
  readonly locations: LocationsService;
}

export interface CreateServicesDeps {
  readonly prisma: PrismaClient;
  readonly providers: Providers;
}

export function createServices(deps: CreateServicesDeps): Services {
  const audit = new AuditService(deps.prisma);
  const settings = new SettingsService(deps.prisma, audit);
  const points = new PointsService(deps.prisma, settings);
  const guests = new GuestService(deps.prisma, deps.providers, points);
  const actors = new ActorService(deps.prisma);
  const admins = new AdminService(deps.prisma, deps.providers, audit);
  const partners = new PartnersService(deps.prisma, deps.providers, audit);
  const locations = new LocationsService(deps.prisma, audit);

  return { audit, settings, points, guests, actors, admins, partners, locations };
}
