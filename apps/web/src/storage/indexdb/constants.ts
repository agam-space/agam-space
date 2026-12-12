export const STORE_NAMES = {
  SESSION_DATA: 'session-data',
  DEVICE_DATA: 'device-data',
  MIGRATIONS: 'migrations',
  SEARCH_INDEX: 'search-index',
} as const;

export type StoreName = (typeof STORE_NAMES)[keyof typeof STORE_NAMES];
