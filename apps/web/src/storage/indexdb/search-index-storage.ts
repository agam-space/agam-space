import type { SearchSnapshotStore, SealedSearchSnapshot } from '@agam-space/client';
import { STORE_NAMES } from './constants';
import { getDB } from './db';

function indexKey(userId: string): string {
  return `index:${userId}`;
}

/**
 * Per-user store for the sealed search snapshot. Only the encrypted envelope is
 * persisted; plaintext entries never leave memory.
 */
export function createSearchIndexStorage(userId: string): SearchSnapshotStore {
  return {
    async load(): Promise<SealedSearchSnapshot | null> {
      const db = await getDB();
      const snapshot = await db.get(STORE_NAMES.SEARCH_INDEX, indexKey(userId));
      return snapshot ?? null;
    },

    async save(snapshot: SealedSearchSnapshot): Promise<void> {
      const db = await getDB();
      await db.put(STORE_NAMES.SEARCH_INDEX, snapshot, indexKey(userId));
    },

    async clear(): Promise<void> {
      const db = await getDB();
      await db.delete(STORE_NAMES.SEARCH_INDEX, indexKey(userId));
    },
  };
}
