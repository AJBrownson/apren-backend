import request from 'supertest';
import { expect } from 'vitest';
import type { Express } from 'express';
import type { ErrorCode } from '../../src/lib/errors.js';
import type { TestActor } from './auth.js';

export type HttpMethod = 'get' | 'post' | 'patch' | 'put' | 'delete';

export type RoleName = 'none' | 'guest' | 'partner' | 'admin';

export interface RoleMatrixCase {
  readonly name: string;
  readonly method: HttpMethod;
  readonly path: string;
  readonly body?: unknown;
  /** Expected status per caller. `none` means no Authorization header. */
  readonly expected: Readonly<Record<RoleName, number>>;
}

export interface RoleMatrixActors {
  readonly guest: TestActor;
  readonly partner: TestActor;
  readonly admin: TestActor;
}

const ROLES: readonly RoleName[] = ['none', 'guest', 'partner', 'admin'];

function send(
  app: Express,
  testCase: RoleMatrixCase,
  actor: TestActor | null,
): request.Test {
  const agent = request(app);
  const pending =
    testCase.method === 'get'
      ? agent.get(testCase.path)
      : testCase.method === 'post'
        ? agent.post(testCase.path)
        : testCase.method === 'patch'
          ? agent.patch(testCase.path)
          : testCase.method === 'put'
            ? agent.put(testCase.path)
            : agent.delete(testCase.path);

  if (testCase.body !== undefined) {
    pending.send(testCase.body as object);
  }
  if (actor !== null) {
    pending.set(actor.header);
  }
  return pending;
}

/**
 * The reusable role matrix (TESTING.md 6): every route must prove 401 without a
 * token, 403 for a role it does not accept, and 2xx for a role it does. Phases 2+
 * add their routes to the same table.
 */
export async function expectRoleMatrix(
  app: Express,
  cases: readonly RoleMatrixCase[],
  actors: RoleMatrixActors,
): Promise<void> {
  for (const testCase of cases) {
    for (const role of ROLES) {
      const actor = role === 'none' ? null : actors[role];
      const response = await send(app, testCase, actor);
      const expected = testCase.expected[role];

      expect(
        response.status,
        `${testCase.name} as ${role}: ${JSON.stringify(response.body)}`,
      ).toBe(expected);

      if (response.status === 401) {
        const code = (response.body as { error?: { code?: ErrorCode } }).error?.code;
        expect(code).toBe('UNAUTHENTICATED');
        expect(response.body).not.toHaveProperty('data');
      }
      if (response.status === 403) {
        const code = (response.body as { error?: { code?: ErrorCode } }).error?.code;
        expect(code).toBe('FORBIDDEN');
        expect(response.body).not.toHaveProperty('data');
      }
    }
  }
}
