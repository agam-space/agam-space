const base = require('../../jest.preset.js');

/** @type {import('jest').Config} */
const config = {
  ...base,
  displayName: 'api-server',
  rootDir: '.',
  testMatch: ['<rootDir>/test/**/*.test.ts'],
  coverageDirectory: '<rootDir>/coverage',
  transform: {
    '^.+\\.(ts|tsx|js|mjs)$': [
      'ts-jest',
      {
        tsconfig: '<rootDir>/tsconfig.test.json',
      },
    ],
  },
  moduleNameMapper: {
    ...base.moduleNameMapper,
    '^@agam-space/(.*)$': '<rootDir>/../../packages/$1/src',
    '^src/(.*)$': '<rootDir>/src/$1',
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  // @noble/post-quantum is ESM-only and resolves through .pnpm in the workspace,
  // so it must be transpiled rather than ignored like other node_modules.
  transformIgnorePatterns: ['/node_modules/(?!(\\.pnpm/(@noble\\+|@noble/)|@noble))'],
};

module.exports = config;
