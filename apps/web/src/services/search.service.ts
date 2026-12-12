import {
  ClientRegistry,
  SearchIndexManager,
  type SearchIndexInput,
  type SearchIndexStatus,
  type SearchResult,
  type SearchSnapshotStore,
} from '@agam-space/client';
import { AppEvent, eventBus } from '@/lib/event-bus';
import type { SearchMetadataChangedPayload } from '@/lib/event-bus';
import { logger } from '@/lib/logger';
import { useSearchStore } from '@/store/search.store';
import { useAuth } from '@/store/auth';
import { createSearchIndexStorage } from '@/storage/indexdb/search-index-storage';

const BUILD_LOCK_NAME = 'agam-search-build';
const BROADCAST_CHANNEL_NAME = 'agam-search';
const SEARCH_RESULT_LIMIT = 50;
const FOLLOW_RETRY_LIMIT = 5;
const FOLLOW_RETRY_DELAY_MS = 1500;

type SearchBroadcastMessage =
  { type: 'status'; status: SearchIndexStatus } | { type: 'invalidate' };

let manager: SearchIndexManager | null = null;
let snapshotStore: SearchSnapshotStore | null = null;
let channel: BroadcastChannel | null = null;
let unsubscribeStatus: (() => void) | null = null;
let unsubscribeMetadata: (() => void) | null = null;
let started = false;
let buildScheduled = false;
let syncScheduled = false;
let followingBuild = false;
let followRetries = 0;
let persistenceRequested = false;

function isUnlocked(): boolean {
  // The CMK may live inside the crypto worker, so the key manager is not the
  // source of truth here; the crypto service is initialized exactly when the
  // session is unlocked.
  return (
    ClientRegistry.hasCryptoKeyOperationsService() &&
    ClientRegistry.getCryptoKeyOperationsService().isInitialized()
  );
}

async function yieldToMain(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (scheduler?.yield) {
    await scheduler.yield();
    return;
  }
  await new Promise<void>(resolve => setTimeout(resolve, 0));
}

function scheduleIdle(callback: () => void): void {
  if (typeof window === 'undefined') return;
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => callback(), { timeout: 2000 });
    return;
  }
  setTimeout(callback, 0);
}

function sendMessage(message: SearchBroadcastMessage): void {
  try {
    channel?.postMessage(message);
  } catch (error) {
    logger.debug('SearchService', 'Failed to broadcast search message', error);
  }
}

function applyStatus(status: SearchIndexStatus): void {
  const store = useSearchStore.getState();
  store.setProgress({ done: status.done, total: status.total });

  if (status.state === 'building') {
    store.setStatus('building');
    store.setError(null);
    return;
  }
  if (status.state === 'ready') {
    store.setStatus('ready');
    store.setError(null);
    return;
  }
  if (status.state === 'error') {
    store.setStatus('error');
    store.setError(status.error ?? 'Search index unavailable');
    return;
  }

  store.setStatus(isUnlocked() ? 'idle' : 'locked');
}

async function requestPersistence(): Promise<void> {
  if (persistenceRequested) return;
  persistenceRequested = true;

  try {
    await navigator.storage?.persist?.();
  } catch (error) {
    logger.debug('SearchService', 'Persistent storage request failed', error);
  }
}

function scheduleBuild(): void {
  if (buildScheduled) return;
  buildScheduled = true;
  scheduleIdle(() => {
    buildScheduled = false;
    void runBuild();
  });
}

async function runBuild(): Promise<void> {
  const active = manager;
  if (!active) return;

  if (!isUnlocked()) {
    useSearchStore.getState().setStatus('locked');
    return;
  }

  await requestPersistence();

  try {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
    if (!locks?.request) {
      await active.ensureIndex();
      return;
    }

    let acquired = false;
    await locks.request(BUILD_LOCK_NAME, { ifAvailable: true }, async lock => {
      if (!lock) return;
      acquired = true;
      await active.ensureIndex();
    });

    if (acquired) {
      followRetries = 0;
      followingBuild = false;
      return;
    }

    // Another tab owns the build; follow its progress and load the sealed
    // snapshot once it reports ready. Retry the lock in case that tab closes
    // or its ready broadcast was missed.
    followingBuild = true;
    if (followRetries < FOLLOW_RETRY_LIMIT) {
      followRetries++;
      setTimeout(() => {
        if (followingBuild) void runBuild();
      }, FOLLOW_RETRY_DELAY_MS);
    }
  } catch (error) {
    logger.warn('SearchService', 'Search index build failed', error);
    const store = useSearchStore.getState();
    store.setStatus('error');
    store.setError(error instanceof Error ? error.message : 'Search index unavailable');
  }
}

function scheduleSync(): void {
  if (syncScheduled) return;
  syncScheduled = true;
  scheduleIdle(() => {
    syncScheduled = false;
    const active = manager;
    if (!active || !isUnlocked()) return;
    void active.ensureIndex().catch(error => {
      logger.warn('SearchService', 'Failed to sync search index', error);
    });
  });
}

function handleMetadataChanged(payload: SearchMetadataChangedPayload): void {
  const active = manager;
  if (!active || !isUnlocked()) return;

  if (payload.kind === 'upsert' && payload.entry) {
    active.applyMutation(payload.entry);
  } else if (payload.kind === 'remove' && payload.ids) {
    for (const id of payload.ids) {
      active.removeMutation(id);
    }
  }

  // Other tabs need to reconcile against the new server revision.
  sendMessage({ type: 'invalidate' });
}

function handleMessage(event: MessageEvent<SearchBroadcastMessage>): void {
  const message = event.data;
  if (!message) return;

  if (message.type === 'status') {
    applyStatus(message.status);
    if (message.status.state === 'ready' && followingBuild) {
      followingBuild = false;
      scheduleSync();
    }
    return;
  }

  if (message.type === 'invalidate' && isUnlocked()) {
    scheduleBuild();
  }
}

function initialize(): boolean {
  const userId = useAuth.getState().user?.id;
  if (!userId) return false;

  snapshotStore = createSearchIndexStorage(userId);
  manager = new SearchIndexManager({ snapshotStore, yieldToMain });

  const store = useSearchStore.getState();
  store.reset();
  store.setStatus(isUnlocked() ? 'idle' : 'locked');

  const active = manager;
  unsubscribeStatus = active.onStatus(status => {
    applyStatus(status);
    sendMessage({ type: 'status', status });
  });
  unsubscribeMetadata = eventBus.on(AppEvent.METADATA_CHANGED, handleMetadataChanged);

  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    channel.onmessage = handleMessage;
  }

  started = true;
  return true;
}

export const SearchService = {
  /**
   * Idempotent entry point. Deferred off the critical path; only the tab that
   * wins the build lock talks to the server.
   */
  start(): void {
    if (typeof window === 'undefined') return;

    if (!started) {
      if (!initialize()) return;
      scheduleBuild();
      return;
    }

    if (!isUnlocked()) return;

    const status = useSearchStore.getState().status;
    if (status === 'locked') {
      useSearchStore.getState().setStatus('idle');
      scheduleBuild();
    } else if (status === 'idle') {
      scheduleBuild();
    }
  },

  search(query: string): SearchResult[] {
    if (!manager || !isUnlocked() || !query.trim()) return [];

    try {
      return manager.search(query, { limit: SEARCH_RESULT_LIMIT });
    } catch (error) {
      logger.warn('SearchService', 'Search query failed', error);
      return [];
    }
  },

  upsertEntry(entry: SearchIndexInput): void {
    try {
      manager?.applyMutation(entry);
      sendMessage({ type: 'invalidate' });
    } catch (error) {
      logger.warn('SearchService', 'Failed to apply search index update', error);
    }
  },

  removeEntry(id: string): void {
    try {
      manager?.removeMutation(id);
      sendMessage({ type: 'invalidate' });
    } catch (error) {
      logger.warn('SearchService', 'Failed to remove search index entry', error);
    }
  },

  retry(): void {
    useSearchStore.getState().setError(null);

    const active = manager;
    if (!active) {
      started = false;
      SearchService.start();
      return;
    }

    active.invalidate();
    useSearchStore.getState().setStatus(isUnlocked() ? 'idle' : 'locked');
    scheduleBuild();
  },

  /** Wipes the sealed snapshot and any in-memory index on logout. */
  async reset(): Promise<void> {
    unsubscribeStatus?.();
    unsubscribeStatus = null;
    unsubscribeMetadata?.();
    unsubscribeMetadata = null;

    channel?.close();
    channel = null;

    manager?.dispose();
    manager = null;

    const store = snapshotStore;
    snapshotStore = null;

    started = false;
    buildScheduled = false;
    syncScheduled = false;
    followingBuild = false;
    followRetries = 0;
    persistenceRequested = false;

    useSearchStore.getState().reset();

    try {
      await store?.clear();
    } catch (error) {
      logger.warn('SearchService', 'Failed to clear search index snapshot', error);
    }
  },
};
