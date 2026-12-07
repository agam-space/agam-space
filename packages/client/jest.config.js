const base = require('../../jest.preset.js');

/** @type {import('jest').Config} */
const config = {
  ...base,
  displayName: 'client',
  rootDir: '../..',
  setupFilesAfterEnv: ['<rootDir>/packages/client/test/setup.ts'],
  transform: {
    '^.+\\.(ts|tsx|js|mjs)$': [
      'ts-jest',
      {
        tsconfig: '<rootDir>/packages/client/tsconfig.test.json',
      },
    ],
  },
  // @noble/post-quantum is ESM-only and resolves through .pnpm in the workspace,
  // so it must be transpiled rather than ignored like other node_modules.
  transformIgnorePatterns: ['/node_modules/(?!(\\.pnpm/(@noble\\+|@noble/)|@noble))'],
  moduleNameMapper: {
    '^@agam-space/(.*)$': '<rootDir>/packages/$1/src',
  },
  testMatch: ['<rootDir>/packages/client/test/**/*.test.ts'],
  coverageDirectory: '<rootDir>/packages/client/coverage',
  collectCoverageFrom: [
    'packages/client/src/**/*.{ts,tsx}',
    '!packages/client/src/**/*.d.ts',
    '!packages/client/src/**/*.test.ts',
    '!packages/client/src/**/*.spec.ts',
  ],
};

module.exports = config;
