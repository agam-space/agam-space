import { IndexEntriesResponse, IndexEntry as RemoteIndexEntry } from '@agam-space/shared-types';
import { decryptJsonEnvelope, encryptJsonEnvelope } from '../crypto/encryption';
import { ClientRegistry } from '../registry/client.registry';
import { fetchIndexEntriesApi, fetchIndexRevisionApi } from '../api';
import { getFileDecrypted } from '../files/file-decrypt';
import { getFolderInfo } from '../folders/folder-contents';
import { clearKeys, deriveIndexKey, deriveNameHashKey } from './index-key';
import { readNameHint } from './name-hint';
import {
  deserializeSearchIndex,
  SearchIndex,
  SearchIndexInput,
  SearchOptions,
  SearchResult,
} from './search-index';

export type SearchIndexState = 'idle' | 'building' | 'ready' | 'error';

export interface SearchIndexStatus {
  state: SearchIndexState;
  done: number;
  total: number;
  error?: string;
}

export interface SealedSearchSnapshot {
  version: 1;
  revision: number;
  builtAt: number;
  algorithm: 'xchacha-v1';
  seal: string;
}

export interface SearchSnapshotStore {
  load(): Promise<SealedSearchSnapshot | null>;
  save(snapshot: SealedSearchSnapshot): Promise<void>;
  clear(): Promise<void>;
}

export interface SearchIndexManagerOptions {
  snapshotStore: SearchSnapshotStore;
  getEntries?: (cursor: string | null, limit: number) => Promise<IndexEntriesResponse>;
  getRevision?: () => Promise<number>;
  resolveLegacyName?: (entry: RemoteIndexEntry) => Promise<string>;
  yieldToMain?: () => Promise<void>;
  now?: () => number;
  pageSize?: number;
  concurrency?: number;
  sliceSize?: number;
}

const SNAPSHOT_VERSION = 1;
const SNAPSHOT_ALGORITHM = 'xchacha-v1';
const DEFAULT_PAGE_SIZE = 500;
const DEFAULT_CONCURRENCY = 8;
const DEFAULT_SLICE_SIZE = 50;

class BuildCancelledError extends Error {
  constructor() {
    super('Search index build cancelled');
    this.name = 'BuildCancelledError';
  }
}

const defaultYieldToMain = async (): Promise<void> => {
  await Promise.resolve();
};

async function defaultResolveLegacyName(entry: RemoteIndexEntry): Promise<string> {
  if (entry.kind === 'folder') {
    const folder = await getFolderInfo(entry.id);
    return folder.name;
  }

  const file = await getFileDecrypted(entry.id);
  return file.name;
}

function toInput(entry: RemoteIndexEntry, name: string): SearchIndexInput {
  return {
    id: entry.id,
    parentId: entry.parentId ?? null,
    kind: entry.kind,
    name,
    size: entry.size ?? null,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    thumbnailRevision: entry.thumbnailRevision ?? null,
  };
}

/**
 * Owns the local, encrypted search index lifecycle: warm start from a sealed
 * snapshot, background rebuild from the bulk metadata export, and incremental
 * updates. Framework-free; storage and scheduling are injected.
 */
export class SearchIndexManager {
  private readonly snapshotStore: SearchSnapshotStore;
  private readonly getEntries: NonNullable<SearchIndexManagerOptions['getEntries']>;
  private readonly getRevision: NonNullable<SearchIndexManagerOptions['getRevision']>;
  private readonly resolveLegacyName: NonNullable<SearchIndexManagerOptions['resolveLegacyName']>;
  private readonly yieldToMain: NonNullable<SearchIndexManagerOptions['yieldToMain']>;
  private readonly now: () => number;
  private readonly pageSize: number;
  private readonly concurrency: number;
  private readonly sliceSize: number;

  private index: SearchIndex | null = null;
  private indexKey: Uint8Array | null = null;
  private nameHashKey: Uint8Array | null = null;
  private revision: number | null = null;

  private status: SearchIndexStatus = { state: 'idle', done: 0, total: 0 };
  private readonly listeners = new Set<(status: SearchIndexStatus) => void>();

  private currentRun: Promise<void> | null = null;
  private generation = 0;
  private cancelled = false;
  private invalidatedAtGeneration = 0;

  constructor(options: SearchIndexManagerOptions) {
    this.snapshotStore = options.snapshotStore;
    this.getEntries =
      options.getEntries ?? ((cursor, limit) => fetchIndexEntriesApi(cursor, limit));
    this.getRevision =
      options.getRevision ?? (async () => (await fetchIndexRevisionApi()).revision);
    this.resolveLegacyName = options.resolveLegacyName ?? defaultResolveLegacyName;
    this.yieldToMain = options.yieldToMain ?? defaultYieldToMain;
    this.now = options.now ?? (() => Date.now());
    this.pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
    this.concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
    this.sliceSize = options.sliceSize ?? DEFAULT_SLICE_SIZE;
  }

  /**
   * Loads the sealed snapshot when it matches the server revision, otherwise
   * rebuilds it. Concurrent calls share one run.
   */
  ensureIndex(): Promise<void> {
    if (this.currentRun) {
      return this.currentRun;
    }

    const run = this.runEnsure();
    let tracked: Promise<void>;
    tracked = run.finally(() => {
      if (this.currentRun === tracked) {
        this.currentRun = null;
      }
    });
    this.currentRun = tracked;
    return tracked;
  }

  search(query: string, options?: SearchOptions): SearchResult[] {
    return this.index?.search(query, options) ?? [];
  }

  applyMutation(entry: SearchIndexInput): void {
    this.getOrCreateIndex().upsert(entry);
    this.publishReadyIfIdle();
  }

  removeMutation(id: string): void {
    this.index?.remove(id);
    this.publishReadyIfIdle();
  }

  /** Drops the in-memory index so the next `ensureIndex()` rebuilds it. */
  invalidate(): void {
    this.cancel();
    this.invalidatedAtGeneration = this.generation;
    this.index = null;
    this.revision = null;
    this.setStatus({ state: 'idle', done: 0, total: 0 });
  }

  cancel(): void {
    this.cancelled = true;
    this.generation++;
  }

  onStatus(listener: (status: SearchIndexStatus) => void): () => void {
    this.listeners.add(listener);
    listener(this.status);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getStatus(): SearchIndexStatus {
    return this.status;
  }

  getIndexSize(): number {
    return this.index?.size ?? 0;
  }

  /** Wipes key material and in-memory data. The sealed snapshot is untouched. */
  dispose(): void {
    this.cancel();
    this.invalidatedAtGeneration = this.generation;
    clearKeys(this.indexKey, this.nameHashKey);
    this.indexKey = null;
    this.nameHashKey = null;
    this.index = null;
    this.revision = null;
    this.listeners.clear();
    this.status = { state: 'idle', done: 0, total: 0 };
  }

  private async runEnsure(): Promise<void> {
    const previousIndex = this.index;
    const previousRevision = this.revision;

    this.cancelled = false;
    const generation = ++this.generation;

    try {
      const indexKey = await this.ensureKeys();
      const revision = await this.getRevision();
      this.throwIfCancelled(generation);

      if (this.index && this.revision === revision) {
        this.setStatus({ state: 'ready', done: this.index.size, total: this.index.size });
        return;
      }

      if (await this.loadSnapshot(indexKey, revision, generation)) {
        return;
      }

      await this.build(indexKey, generation);
    } catch (error) {
      if (error instanceof BuildCancelledError) {
        if (generation <= this.invalidatedAtGeneration) {
          this.index = null;
          this.revision = null;
        } else {
          this.index = previousIndex;
          this.revision = previousRevision;
        }
        const size = this.index?.size ?? 0;
        this.setStatus({ state: this.index ? 'ready' : 'idle', done: size, total: size });
        return;
      }

      this.index = previousIndex;
      this.revision = previousRevision;
      const status = this.status;
      this.setStatus({
        state: 'error',
        done: status.done,
        total: status.total,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async ensureKeys(): Promise<Uint8Array> {
    const cmk = await ClientRegistry.getCryptoKeyOperationsService().getCMK();
    if (!cmk) {
      throw new Error('CMK not loaded');
    }

    if (!this.indexKey) {
      this.indexKey = deriveIndexKey(cmk);
    }
    if (!this.nameHashKey) {
      this.nameHashKey = deriveNameHashKey(cmk);
    }

    return this.indexKey;
  }

  private async loadSnapshot(
    indexKey: Uint8Array,
    revision: number,
    generation: number
  ): Promise<boolean> {
    const snapshot = await this.snapshotStore.load();
    this.throwIfCancelled(generation);

    if (
      !snapshot ||
      snapshot.version !== SNAPSHOT_VERSION ||
      snapshot.algorithm !== SNAPSHOT_ALGORITHM ||
      snapshot.revision !== revision
    ) {
      return false;
    }

    this.setStatus({ state: 'building', done: 0, total: 0 });

    try {
      const plaintext = await decryptJsonEnvelope<unknown>(snapshot.seal, indexKey);
      this.throwIfCancelled(generation);

      const index = deserializeSearchIndex(plaintext);
      this.index = index;
      this.revision = revision;
      this.setStatus({ state: 'ready', done: index.size, total: index.size });
      return true;
    } catch (error) {
      if (error instanceof BuildCancelledError) {
        throw error;
      }
      // The cache is derived data: a corrupt or stale snapshot is a rebuild.
      return false;
    }
  }

  private async build(indexKey: Uint8Array, generation: number): Promise<void> {
    this.setStatus({ state: 'building', done: 0, total: 0 });

    const { revision, items, stable } = await this.fetchAllEntries(generation);
    this.throwIfCancelled(generation);

    const index = new SearchIndex();
    this.index = index;
    this.revision = revision;

    const total = items.length;
    this.setStatus({ state: 'building', done: 0, total });

    let done = 0;

    for (let start = 0; start < total; start += this.sliceSize) {
      const slice = items.slice(start, start + this.sliceSize);
      const names = await this.resolveNames(slice, indexKey, generation);
      this.throwIfCancelled(generation);

      for (let i = 0; i < slice.length; i++) {
        index.upsert(toInput(slice[i], names[i]));
      }

      done += slice.length;
      this.setStatus({ state: 'building', done, total });
      await this.yieldToMain();
      this.throwIfCancelled(generation);
    }

    if (stable) {
      const seal = await encryptJsonEnvelope(index.serialize(), indexKey);
      this.throwIfCancelled(generation);

      await this.snapshotStore.save({
        version: SNAPSHOT_VERSION,
        revision,
        builtAt: this.now(),
        algorithm: SNAPSHOT_ALGORITHM,
        seal,
      });
    }

    this.setStatus({ state: 'ready', done, total });
  }

  private async fetchAllEntries(generation: number): Promise<{
    revision: number;
    items: RemoteIndexEntry[];
    stable: boolean;
  }> {
    let last: { revision: number; items: RemoteIndexEntry[]; stable: boolean } | null = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      const collected = await this.collectEntries(generation);
      last = collected;

      if (collected.stable) {
        return collected;
      }
    }

    return last!;
  }

  private async collectEntries(generation: number): Promise<{
    revision: number;
    items: RemoteIndexEntry[];
    stable: boolean;
  }> {
    const items: RemoteIndexEntry[] = [];
    let cursor: string | null = null;
    let revision: number | null = null;

    while (true) {
      const page = await this.getEntries(cursor, this.pageSize);
      this.throwIfCancelled(generation);

      if (revision === null) {
        revision = page.revision;
      } else if (page.revision !== revision) {
        return { revision: page.revision, items, stable: false };
      }

      items.push(...page.items);
      cursor = page.nextCursor ?? null;

      if (!cursor) {
        break;
      }
    }

    return { revision: revision ?? 0, items, stable: true };
  }

  private async resolveNames(
    entries: RemoteIndexEntry[],
    indexKey: Uint8Array,
    generation: number
  ): Promise<string[]> {
    const names: string[] = new Array(entries.length);

    for (let start = 0; start < entries.length; start += this.concurrency) {
      const chunk = entries.slice(start, start + this.concurrency);

      const chunkNames = await Promise.all(
        chunk.map(entry =>
          entry.nameHint ? readNameHint(entry.nameHint, indexKey) : this.resolveLegacyName(entry)
        )
      );

      this.throwIfCancelled(generation);

      for (let i = 0; i < chunkNames.length; i++) {
        names[start + i] = chunkNames[i];
      }
    }

    return names;
  }

  private getOrCreateIndex(): SearchIndex {
    if (!this.index) {
      this.index = new SearchIndex();
    }
    return this.index;
  }

  private publishReadyIfIdle(): void {
    if (this.status.state === 'ready' || this.status.state === 'idle') {
      const size = this.getIndexSize();
      this.setStatus({ state: 'ready', done: size, total: size });
    }
  }

  private throwIfCancelled(generation: number): void {
    if (this.cancelled || generation !== this.generation) {
      throw new BuildCancelledError();
    }
  }

  private setStatus(status: SearchIndexStatus): void {
    this.status = status;
    for (const listener of this.listeners) {
      listener(status);
    }
  }
}
