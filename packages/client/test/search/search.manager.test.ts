import { IndexEntriesResponse, IndexEntry } from '@agam-space/shared-types';
import { KeyManager } from '../../src/keys/key-manager';
import { ICryptoKeyOperationsService } from '../../src/keys/crypto-key-operations-service';
import { ClientRegistry } from '../../src/registry/client.registry';
import { deriveIndexKey } from '../../src/search/index-key';
import { buildNameHint } from '../../src/search/name-hint';
import {
  SearchIndexManager,
  SealedSearchSnapshot,
  SearchSnapshotStore,
} from '../../src/search/search.manager';

const CREATED_AT = '2025-01-01T00:00:00.000Z';

function makeCryptoService(cmk: Uint8Array | null): ICryptoKeyOperationsService {
  return {
    initKeys: jest.fn(),
    signWithIdentity: jest.fn(),
    clearAll: jest.fn(),
    isInitialized: jest.fn(() => cmk !== null),
    getCMK: jest.fn(async () => cmk),
    encryptAndEncodeWithCmk: jest.fn(),
    decodeAndDecryptWithCmk: jest.fn(),
    getIdentitySignPubKey: jest.fn(),
  };
}

function id(n: number): string {
  return String(n).padStart(26, '0');
}

class MemorySnapshotStore implements SearchSnapshotStore {
  snapshot: SealedSearchSnapshot | null = null;
  loads = 0;
  saves = 0;
  clears = 0;

  async load(): Promise<SealedSearchSnapshot | null> {
    this.loads++;
    return this.snapshot;
  }

  async save(snapshot: SealedSearchSnapshot): Promise<void> {
    this.saves++;
    this.snapshot = snapshot;
  }

  async clear(): Promise<void> {
    this.clears++;
    this.snapshot = null;
  }
}

interface EntrySpec {
  id: string;
  parentId?: string | null;
  kind: 'file' | 'folder';
  name: string;
  updatedAt?: string;
  withHint?: boolean;
}

async function remoteEntry(spec: EntrySpec, indexKey: Uint8Array): Promise<IndexEntry> {
  return {
    id: spec.id,
    parentId: spec.parentId ?? null,
    kind: spec.kind,
    nameHint: spec.withHint === false ? null : await buildNameHint(spec.name, indexKey),
    size: spec.kind === 'file' ? 123 : null,
    createdAt: CREATED_AT,
    updatedAt: spec.updatedAt ?? CREATED_AT,
    thumbnailRevision: null,
  };
}

function pagedEntries(
  items: IndexEntry[],
  revision = 1,
  pageSize = 2
): (cursor: string | null, limit: number) => Promise<IndexEntriesResponse> {
  return async (cursor, limit) => {
    const start = cursor ? Number(cursor) : 0;
    const size = Math.min(limit || pageSize, pageSize);
    const end = start + size;

    return {
      revision,
      items: items.slice(start, end),
      nextCursor: end < items.length ? String(end) : null,
    };
  };
}

describe('SearchIndexManager', () => {
  const cmk = new Uint8Array(32).fill(3);
  let indexKey: Uint8Array;

  beforeEach(() => {
    indexKey = deriveIndexKey(cmk);
    ClientRegistry.setKeyManager(new KeyManager());
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(cmk));
  });

  afterEach(() => {
    ClientRegistry.clear();
    jest.restoreAllMocks();
  });

  it('builds from paged hints, searches, and saves a sealed snapshot', async () => {
    const items = [
      await remoteEntry({ id: id(1), kind: 'folder', name: 'Trip' }, indexKey),
      await remoteEntry({ id: id(2), parentId: id(1), kind: 'file', name: 'beach.jpg' }, indexKey),
    ];

    const store = new MemorySnapshotStore();
    const manager = new SearchIndexManager({
      snapshotStore: store,
      getEntries: pagedEntries(items),
      getRevision: async () => 1,
      yieldToMain: async () => {},
    });

    await manager.ensureIndex();

    expect(manager.getStatus().state).toBe('ready');
    expect(manager.getIndexSize()).toBe(2);
    expect(manager.search('trip beach').map(r => r.entry.id)).toEqual([id(2)]);
    expect(store.saves).toBe(1);
    expect(store.snapshot?.revision).toBe(1);
    expect(store.snapshot?.algorithm).toBe('xchacha-v1');
  });

  it('takes the CMK from the crypto operations service when the key manager is empty', async () => {
    // Default web wiring keeps the CMK inside the crypto worker and never calls
    // KeyManager.setCMK; the index must still derive its keys.
    expect(ClientRegistry.getKeyManager().getCMK()).toBeNull();

    const items = [await remoteEntry({ id: id(1), kind: 'file', name: 'beach.jpg' }, indexKey)];

    const manager = new SearchIndexManager({
      snapshotStore: new MemorySnapshotStore(),
      getEntries: pagedEntries(items),
      getRevision: async () => 1,
      yieldToMain: async () => {},
    });

    await manager.ensureIndex();

    expect(manager.getStatus().state).toBe('ready');
    expect(manager.search('beach').map(r => r.entry.id)).toEqual([id(1)]);
  });

  it('reports an error status when the crypto service has no CMK', async () => {
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(null));

    const manager = new SearchIndexManager({
      snapshotStore: new MemorySnapshotStore(),
      getEntries: pagedEntries([]),
      getRevision: async () => 1,
      yieldToMain: async () => {},
    });

    await manager.ensureIndex();

    expect(manager.getStatus()).toMatchObject({ state: 'error', error: 'CMK not loaded' });
  });

  it('warm-starts from a matching sealed snapshot without fetching entries', async () => {
    const items = [await remoteEntry({ id: id(1), kind: 'file', name: 'beach.jpg' }, indexKey)];

    const store = new MemorySnapshotStore();
    const builder = new SearchIndexManager({
      snapshotStore: store,
      getEntries: pagedEntries(items, 7),
      getRevision: async () => 7,
      yieldToMain: async () => {},
    });
    await builder.ensureIndex();

    const getEntries = jest.fn(async () => {
      throw new Error('should not fetch entries');
    });

    const warm = new SearchIndexManager({
      snapshotStore: store,
      getEntries,
      getRevision: async () => 7,
      yieldToMain: async () => {},
    });

    await warm.ensureIndex();

    expect(getEntries).not.toHaveBeenCalled();
    expect(warm.search('beach').map(r => r.entry.id)).toEqual([id(1)]);
    expect(warm.getStatus().state).toBe('ready');
  });

  it('rebuilds when the server revision differs', async () => {
    const oldItems = [await remoteEntry({ id: id(1), kind: 'file', name: 'old.txt' }, indexKey)];
    const newItems = [await remoteEntry({ id: id(1), kind: 'file', name: 'new.txt' }, indexKey)];

    const store = new MemorySnapshotStore();
    const first = new SearchIndexManager({
      snapshotStore: store,
      getEntries: pagedEntries(oldItems, 1),
      getRevision: async () => 1,
      yieldToMain: async () => {},
    });
    await first.ensureIndex();

    const second = new SearchIndexManager({
      snapshotStore: store,
      getEntries: pagedEntries(newItems, 2),
      getRevision: async () => 2,
      yieldToMain: async () => {},
    });
    await second.ensureIndex();

    expect(second.search('new')).toHaveLength(1);
    expect(second.search('old')).toHaveLength(0);
    expect(store.snapshot?.revision).toBe(2);
  });

  it('falls back to legacy decryption when a hint is missing', async () => {
    const items = [
      await remoteEntry({ id: id(1), kind: 'file', name: 'ignored', withHint: false }, indexKey),
    ];

    const manager = new SearchIndexManager({
      snapshotStore: new MemorySnapshotStore(),
      getEntries: pagedEntries(items),
      getRevision: async () => 1,
      yieldToMain: async () => {},
      resolveLegacyName: async entry => `Legacy ${entry.id}`,
    });

    await manager.ensureIndex();

    expect(manager.search('legacy')).toHaveLength(1);
  });

  it('cancels a build without writing a snapshot', async () => {
    const items = [await remoteEntry({ id: id(1), kind: 'file', name: 'beach.jpg' }, indexKey)];
    const store = new MemorySnapshotStore();

    let resolvePage: (page: IndexEntriesResponse) => void = () => {};
    const getEntries = () =>
      new Promise<IndexEntriesResponse>(resolve => {
        resolvePage = resolve;
      });

    const manager = new SearchIndexManager({
      snapshotStore: store,
      getEntries,
      getRevision: async () => 1,
      yieldToMain: async () => {},
    });

    const run = manager.ensureIndex();
    await new Promise(resolve => setTimeout(resolve, 0));

    manager.cancel();
    resolvePage({ revision: 1, items, nextCursor: null });
    await run;

    expect(manager.getStatus().state).toBe('idle');
    expect(store.saves).toBe(0);
    expect(store.snapshot).toBeNull();
  });

  it('leaves a previously sealed snapshot untouched when cancelled', async () => {
    const store = new MemorySnapshotStore();
    store.snapshot = {
      version: 1,
      revision: 1,
      builtAt: 1,
      algorithm: 'xchacha-v1',
      seal: 'old-seal',
    };

    let resolvePage: (page: IndexEntriesResponse) => void = () => {};
    const getEntries = () =>
      new Promise<IndexEntriesResponse>(resolve => {
        resolvePage = resolve;
      });

    const manager = new SearchIndexManager({
      snapshotStore: store,
      getEntries,
      getRevision: async () => 2,
      yieldToMain: async () => {},
    });

    const run = manager.ensureIndex();
    await new Promise(resolve => setTimeout(resolve, 0));

    manager.cancel();
    resolvePage({ revision: 2, items: [], nextCursor: null });
    await run;

    expect(store.saves).toBe(0);
    expect(store.snapshot.seal).toBe('old-seal');
  });

  it('reports progress through the status subscription', async () => {
    const items = [
      await remoteEntry({ id: id(1), kind: 'file', name: 'a.txt' }, indexKey),
      await remoteEntry({ id: id(2), kind: 'file', name: 'b.txt' }, indexKey),
    ];

    const manager = new SearchIndexManager({
      snapshotStore: new MemorySnapshotStore(),
      getEntries: pagedEntries(items),
      getRevision: async () => 1,
      yieldToMain: async () => {},
    });

    const states: string[] = [];
    const unsubscribe = manager.onStatus(status => states.push(status.state));

    await manager.ensureIndex();
    unsubscribe();
    states.push('unsubscribed');

    expect(states).toContain('building');
    expect(states[states.length - 2]).toBe('ready');
    expect(states[states.length - 1]).toBe('unsubscribed');
  });

  it('sets an error status instead of throwing when the revision fails', async () => {
    const manager = new SearchIndexManager({
      snapshotStore: new MemorySnapshotStore(),
      getEntries: pagedEntries([]),
      getRevision: async () => {
        throw new Error('revision unavailable');
      },
      yieldToMain: async () => {},
    });

    await manager.ensureIndex();

    expect(manager.getStatus()).toMatchObject({
      state: 'error',
      error: 'revision unavailable',
    });
  });

  it('applies and removes incremental mutations', async () => {
    const items = [
      await remoteEntry({ id: id(1), kind: 'folder', name: 'Trip' }, indexKey),
      await remoteEntry({ id: id(2), parentId: id(1), kind: 'file', name: 'beach.jpg' }, indexKey),
    ];

    const manager = new SearchIndexManager({
      snapshotStore: new MemorySnapshotStore(),
      getEntries: pagedEntries(items),
      getRevision: async () => 1,
      yieldToMain: async () => {},
    });
    await manager.ensureIndex();

    manager.applyMutation({
      id: id(2),
      parentId: id(1),
      kind: 'file',
      name: 'sunset.jpg',
      size: 1,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
      thumbnailRevision: null,
    });

    expect(manager.search('sunset').map(r => r.entry.id)).toEqual([id(2)]);
    expect(manager.search('beach')).toHaveLength(0);

    manager.removeMutation(id(1));

    expect(manager.search('sunset')).toHaveLength(0);
    expect(manager.getIndexSize()).toBe(0);
  });

  it('wipes in-memory state on dispose', async () => {
    const items = [await remoteEntry({ id: id(1), kind: 'file', name: 'beach.jpg' }, indexKey)];

    const manager = new SearchIndexManager({
      snapshotStore: new MemorySnapshotStore(),
      getEntries: pagedEntries(items),
      getRevision: async () => 1,
      yieldToMain: async () => {},
    });
    await manager.ensureIndex();

    manager.dispose();

    expect(manager.getIndexSize()).toBe(0);
    expect(manager.search('beach')).toHaveLength(0);
    expect(manager.getStatus().state).toBe('idle');
  });
});
