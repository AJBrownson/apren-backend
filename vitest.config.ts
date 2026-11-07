import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['src/**/*.unit.test.ts', 'test/unit/**/*.test.ts'],
          environment: 'node',
          env: {
            NODE_ENV: 'test',
            LOG_LEVEL: 'silent',
            // Unit tests never connect to a database, but importing config must
            // still succeed in CI, where there is no .env file.
            DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/seven_unit',
            DIRECT_URL: 'postgresql://postgres:postgres@localhost:5432/seven_unit',
          },
          // Projects with different worker counts need distinct group orders.
          sequence: { groupOrder: 1 },
        },
      },
      {
        test: {
          name: 'integration',
          include: ['src/**/*.int.test.ts', 'test/**/*.int.test.ts'],
          environment: 'node',
          env: { NODE_ENV: 'test', LOG_LEVEL: 'silent' },
          globalSetup: ['./test/setup/global.ts'],
          setupFiles: ['./test/setup/each.ts'],
          pool: 'forks',
          // One worker keeps the single local test database from being truncated
          // by concurrent test files (TESTING.md 3).
          maxWorkers: 1,
          sequence: { groupOrder: 2 },
          testTimeout: 30_000,
          hookTimeout: 180_000,
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/__tests__/**',
        'src/generated/**',
        'src/providers/**/*.real.ts',
        'src/server.ts',
        'src/worker.ts',
      ],
      thresholds: {
        lines: 85,
        'src/modules/bookings/**': { lines: 95, branches: 90 },
        'src/modules/payments/**': { lines: 95, branches: 90 },
        'src/modules/points/**': { lines: 95, branches: 90 },
        'src/modules/inventory/**': { lines: 95, branches: 90 },
      },
    },
  },
});
