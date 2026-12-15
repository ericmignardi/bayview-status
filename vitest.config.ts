import { defineConfig } from 'vitest/config';

// Integration tests use their own database in the same Docker Postgres, so `npm test`
// never touches dev data. CI sets TEST_DATABASE_URL to its service container.
// Set on process.env (not just test.env) so the global setup, which runs in this
// process rather than in a test worker, sees it too.
const TEST_DATABASE_URL = (process.env.TEST_DATABASE_URL ??=
  'postgresql://bayview:bayview@localhost:5433/bayview_status_test');

export default defineConfig({
  test: {
    environment: 'node',
    passWithNoTests: true,
    // `npm run test:coverage`: PRD §9 asks for 80%+ on packages/core (CI enforces it).
    coverage: {
      provider: 'v8',
      include: ['packages/core/src/**/*.ts'],
      reporter: ['text', 'text-summary'],
      thresholds: { statements: 80, branches: 80, functions: 80, lines: 80 },
    },
    env: { TEST_DATABASE_URL },
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['{apps,packages}/*/test/**/*.test.ts'],
          exclude: ['**/*.db.test.ts'],
        },
      },
      {
        // Files named *.db.test.ts need Postgres (`npm run db:up`). They share one
        // database and wipe it between tests, so they run one file at a time.
        extends: true,
        test: {
          name: 'db',
          include: ['{apps,packages}/*/test/**/*.db.test.ts'],
          globalSetup: ['./vitest.global-setup.ts'],
          fileParallelism: false,
        },
      },
    ],
  },
});
