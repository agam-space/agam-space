const base = require('../../jest.preset.js');

/** @type {import('jest').Config} */
const config = {
  ...base,
  displayName: 'core',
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
  // pnpm resolves ESM deps to their real path under node_modules/.pnpm, so the
  // shared preset's pattern has to be widened here for @noble to be transpiled.
  transformIgnorePatterns: ['/node_modules/(?!(\\.pnpm/(@noble\\+|@noble/)|@noble))'],
};

module.exports = config;
