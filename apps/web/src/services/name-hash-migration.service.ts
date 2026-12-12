import {
  ClientRegistry,
  deriveIndexKey,
  fetchNameHashMigrationItemsApi,
  folderNameHashInput,
  getFileDecrypted,
  getFolderInfo,
  nameHashService,
  readNameHint,
  updateNameHashesApi,
} from '@agam-space/client';
import type { NameHashMigrationItem, NameHashMigrationUpdate } from '@agam-space/shared-types';
import { toast } from 'sonner';
import { logger } from '@/lib/logger';

const LOCK_NAME = 'agam-name-hash-migration';
const PAGE_SIZE = 500;
const UPDATE_BATCH_SIZE = 200;
const PROGRESS_TOAST_THRESHOLD = 200;
const TOAST_ID = 'name-hash-migration';
const MAX_PAGES = 500;
const RETRY_COOLDOWN_MS = 60_000;
const FAILURE_COOLDOWN_MS = 5 * 60_000;

let running = false;
let nextAttemptAt = 0;
let generation = 0;
let toastVisible = false;

function isUnlocked(): boolean {
  // The CMK may live inside the crypto worker, so the key manager is not the
  // source of truth here; the crypto service is initialized exactly when the
  // session is unlocked.
  return (
    ClientRegistry.hasCryptoKeyOperationsService() &&
    ClientRegistry.getCryptoKeyOperationsService().isInitialized()
  );
}

function showProgress(done: number, total: number): void {
  if (!toastVisible) return;
  toast.loading(`Securing file names… ${done} of ${total}`, { id: TOAST_ID });
}

function settleToast(succeeded: boolean): void {
  if (!toastVisible) return;
  toastVisible = false;
  if (succeeded) {
    toast.success('File names secured', { id: TOAST_ID });
    return;
  }
  toast.error('Could not secure file names', {
    id: TOAST_ID,
    description: 'It will be retried automatically later.',
  });
}

async function resolveKeys(): Promise<{ indexKey: Uint8Array; nameHashKey: Uint8Array } | null> {
  const cmk = await ClientRegistry.getCryptoKeyOperationsService().getCMK();
  if (!cmk) return null;
  return { indexKey: deriveIndexKey(cmk), nameHashKey: await nameHashService.ensureKey() };
}

/**
 * Reads the plaintext name from the encrypted hint, falling back to decrypting
 * the object metadata for rows written before hints existed (or when the hint
 * cannot be read).
 */
async function resolveName(item: NameHashMigrationItem, indexKey: Uint8Array): Promise<string> {
  if (item.nameHint) {
    try {
      return await readNameHint(item.nameHint, indexKey);
    } catch (error) {
      logger.debug('NameHashMigration', `Unreadable name hint for ${item.id}`, error);
    }
  }

  if (item.kind === 'folder') {
    return (await getFolderInfo(item.id)).name;
  }
  return (await getFileDecrypted(item.id)).name;
}

async function migrate(
  indexKey: Uint8Array,
  nameHashKey: Uint8Array,
  runGeneration: number
): Promise<void> {
  let cursor: string | null = null;
  let processed = 0;
  let firstPage = true;

  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex++) {
    const page = await fetchNameHashMigrationItemsApi(cursor, PAGE_SIZE);
    if (runGeneration !== generation) return;
    if (page.items.length === 0) return;

    const pageTotal = processed + page.items.length;

    if (firstPage) {
      firstPage = false;
      if (page.items.length >= PROGRESS_TOAST_THRESHOLD) {
        toastVisible = true;
        showProgress(0, pageTotal);
      }
    }

    let batch: NameHashMigrationUpdate['items'] = [];
    let completedInPage = 0;
    let updated = 0;

    const flush = async (): Promise<void> => {
      if (batch.length === 0) return;
      const response = await updateNameHashesApi(batch);
      updated += response.updated;
      batch = [];
      showProgress(processed + completedInPage, pageTotal);
    };

    for (const item of page.items) {
      if (runGeneration !== generation) return;

      try {
        const name = await resolveName(item, indexKey);
        const input = item.kind === 'folder' ? folderNameHashInput(name) : name;
        batch.push({
          id: item.id,
          kind: item.kind,
          nameHash: nameHashService.hashNameWithKey(input, nameHashKey),
        });
      } catch (error) {
        // Leave the row pending; the next run retries it.
        logger.debug('NameHashMigration', `Skipping ${item.kind} ${item.id}`, error);
      }

      completedInPage++;
      if (batch.length >= UPDATE_BATCH_SIZE) {
        await flush();
        if (runGeneration !== generation) return;
      }
    }

    await flush();
    if (runGeneration !== generation) return;

    processed += page.items.length;
    showProgress(processed, pageTotal);

    // Nothing was persisted, so re-querying would return the same page forever.
    if (updated === 0) return;

    cursor = page.nextCursor ?? null;
    // With no cursor the pending set has already shrunk under the query; the
    // loop asks once more from the start and ends on the empty page.
  }
}

async function run(): Promise<void> {
  running = true;
  const runGeneration = generation;
  let attempted = false;
  let failed = false;

  try {
    const keys = await resolveKeys();
    if (!keys || runGeneration !== generation) return;

    const migration = async (): Promise<void> => {
      attempted = true;
      await migrate(keys.indexKey, keys.nameHashKey, runGeneration);
    };

    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
    if (locks?.request) {
      await locks.request(LOCK_NAME, { ifAvailable: true }, async lock => {
        if (!lock) return;
        await migration();
      });
    } else {
      await migration();
    }

    if (attempted && runGeneration === generation) {
      settleToast(true);
    }
  } catch (error) {
    failed = true;
    logger.warn('NameHashMigration', 'Name hash migration failed', error);
    settleToast(false);
    if (runGeneration === generation) {
      nextAttemptAt = Date.now() + FAILURE_COOLDOWN_MS;
    }
  } finally {
    running = false;
    if (attempted && !failed && runGeneration === generation) {
      nextAttemptAt = Date.now() + RETRY_COOLDOWN_MS;
    }
  }
}

export const NameHashMigrationService = {
  /**
   * Idempotent entry point, called on unlock and on navigation. Does nothing
   * while locked and never blocks the UI: only the first tab wins the lock and
   * the server's pending page decides whether there is any work.
   */
  start(): void {
    if (typeof window === 'undefined' || running) return;
    if (Date.now() < nextAttemptAt) return;

    try {
      if (!isUnlocked()) return;
    } catch (error) {
      logger.debug('NameHashMigration', 'Skipping migration while locked', error);
      return;
    }

    void run();
  },

  /** Drops in-memory state and the cached name-hash key on logout. */
  reset(): void {
    running = false;
    generation++;
    nextAttemptAt = 0;
    if (toastVisible) {
      toastVisible = false;
      toast.dismiss(TOAST_ID);
    }
    nameHashService.clear();
  },
};
