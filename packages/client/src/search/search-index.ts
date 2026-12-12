export type SearchEntryKind = 'file' | 'folder';

/**
 * Plaintext entry held by the local search index. `path` is the display
 * breadcrumb of the entry's ancestors (excluding the entry itself), e.g.
 * `Photos / 2025` for a file directly inside the `2025` folder.
 */
export interface SearchIndexEntry {
  id: string;
  parentId: string | null;
  kind: SearchEntryKind;
  name: string;
  path: string;
  size: number | null;
  createdAt: string;
  updatedAt: string;
  thumbnailRevision: number | null;
}

export type SearchIndexInput = Omit<SearchIndexEntry, 'path'> & { path?: string };

export interface SearchMatchRange {
  start: number;
  end: number;
}

export interface SearchResult {
  entry: SearchIndexEntry;
  rank: number;
  nameRanges: SearchMatchRange[];
  pathRanges: SearchMatchRange[];
}

export interface SearchOptions {
  kind?: SearchEntryKind;
  limit?: number;
}

export type SerializedSearchIndexEntry = [
  id: string,
  parentId: string | null,
  kind: SearchEntryKind,
  name: string,
  size: number | null,
  createdAt: string,
  updatedAt: string,
  thumbnailRevision: number | null,
];

export interface SerializedSearchIndex {
  version: 1;
  entries: SerializedSearchIndexEntry[];
}

const SERIALIZED_VERSION = 1;
const DEFAULT_LIMIT = 100;
const ROOT_KEY = '\u0000root';

type IndexedEntry = {
  parentId: string | null;
  kind: SearchEntryKind;
  name: string;
  path: string;
  size: number | null;
  createdAt: string;
  updatedAt: string;
  thumbnailRevision: number | null;
  nameLower: string;
  pathLower: string;
  updatedAtMs: number;
};

function parentKey(parentId: string | null): string {
  return parentId ?? ROOT_KEY;
}

function normalizeQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, ' ');
}

function timestamp(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Returns every non-overlapping occurrence of each term, sorted and merged so
 * the UI can render highlight spans without handling overlaps itself.
 */
function findRanges(haystack: string, terms: string[]): SearchMatchRange[] {
  const ranges: SearchMatchRange[] = [];

  for (const term of terms) {
    if (!term) continue;
    let index = haystack.indexOf(term);
    while (index !== -1) {
      ranges.push({ start: index, end: index + term.length });
      index = haystack.indexOf(term, index + term.length);
    }
  }

  ranges.sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: SearchMatchRange[] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }

  return merged;
}

function rankOf(record: IndexedEntry, normalizedQuery: string, terms: string[]): number {
  if (record.nameLower === normalizedQuery) return 0;
  if (record.nameLower.startsWith(normalizedQuery)) return 1;
  if (terms.every(term => record.nameLower.includes(term))) return 2;
  return 3;
}

/**
 * In-memory, framework-free search index over decrypted file/folder metadata.
 * Decoupled from storage and crypto; the manager seals `serialize()` output.
 */
export class SearchIndex {
  private readonly entries = new Map<string, IndexedEntry>();
  private readonly children = new Map<string, Set<string>>();

  /** Replaces or inserts an entry and recomputes the affected subtree paths. */
  upsert(source: SearchIndexInput): void {
    const existing = this.entries.get(source.id);
    const oldParentKey = existing ? parentKey(existing.parentId) : null;
    const newParentKey = parentKey(source.parentId);

    if (existing && oldParentKey !== newParentKey) {
      this.children.get(oldParentKey!)?.delete(source.id);
    }

    const record: IndexedEntry = {
      parentId: source.parentId,
      kind: source.kind,
      name: source.name,
      path: '',
      size: source.size,
      createdAt: source.createdAt,
      updatedAt: source.updatedAt,
      thumbnailRevision: source.thumbnailRevision,
      nameLower: source.name.toLowerCase(),
      pathLower: '',
      updatedAtMs: timestamp(source.updatedAt),
    };

    this.entries.set(source.id, record);

    let siblings = this.children.get(newParentKey);
    if (!siblings) {
      siblings = new Set();
      this.children.set(newParentKey, siblings);
    }
    siblings.add(source.id);

    this.recomputeSubtree(source.id);
  }

  /** Removes an entry and its whole subtree (e.g. a trashed folder). */
  remove(id: string): boolean {
    const root = this.entries.get(id);
    if (!root) return false;

    this.children.get(parentKey(root.parentId))?.delete(id);

    const stack = [id];
    while (stack.length > 0) {
      const current = stack.pop()!;
      this.entries.delete(current);

      const childIds = this.children.get(current);
      if (childIds) {
        for (const childId of childIds) {
          stack.push(childId);
        }
        this.children.delete(current);
      }
    }

    return true;
  }

  /**
   * Moves the subtree rooted at `rootId` under `newParentId` and recomputes
   * descendant paths. Throws when the move would create a cycle.
   */
  moveSubtree(rootId: string, newParentId: string | null): boolean {
    const root = this.entries.get(rootId);
    if (!root) return false;

    if (newParentId !== null) {
      const seen = new Set<string>();
      let cursor: string | null = newParentId;
      while (cursor) {
        if (cursor === rootId) {
          throw new Error('Cannot move a folder into its own subtree');
        }
        if (seen.has(cursor)) break;
        seen.add(cursor);
        cursor = this.entries.get(cursor)?.parentId ?? null;
      }
    }

    this.children.get(parentKey(root.parentId))?.delete(rootId);
    root.parentId = newParentId;

    let siblings = this.children.get(parentKey(newParentId));
    if (!siblings) {
      siblings = new Set();
      this.children.set(parentKey(newParentId), siblings);
    }
    siblings.add(rootId);

    this.recomputeSubtree(rootId);
    return true;
  }

  search(query: string, options: SearchOptions = {}): SearchResult[] {
    const normalizedQuery = normalizeQuery(query);
    if (!normalizedQuery) return [];

    const terms = normalizedQuery.split(' ');
    const limit = options.limit ?? DEFAULT_LIMIT;
    if (limit <= 0) return [];

    const results: SearchResult[] = [];

    for (const [id, record] of this.entries) {
      if (options.kind && record.kind !== options.kind) continue;
      if (
        !terms.every(term => record.nameLower.includes(term) || record.pathLower.includes(term))
      ) {
        continue;
      }

      results.push({
        entry: this.toEntry(id, record),
        rank: rankOf(record, normalizedQuery, terms),
        nameRanges: findRanges(record.nameLower, terms),
        pathRanges: findRanges(record.pathLower, terms),
      });
    }

    results.sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      const aRecord = this.entries.get(a.entry.id)!;
      const bRecord = this.entries.get(b.entry.id)!;
      if (aRecord.updatedAtMs !== bRecord.updatedAtMs) {
        return bRecord.updatedAtMs - aRecord.updatedAtMs;
      }
      return a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0;
    });

    return results.slice(0, limit);
  }

  get(id: string): SearchIndexEntry | undefined {
    const record = this.entries.get(id);
    return record ? this.toEntry(id, record) : undefined;
  }

  get size(): number {
    return this.entries.size;
  }

  serialize(): SerializedSearchIndex {
    const entries: SerializedSearchIndexEntry[] = [];

    for (const [id, record] of this.entries) {
      entries.push([
        id,
        record.parentId,
        record.kind,
        record.name,
        record.size,
        record.createdAt,
        record.updatedAt,
        record.thumbnailRevision,
      ]);
    }

    return { version: SERIALIZED_VERSION, entries };
  }

  private recomputeSubtree(rootId: string): void {
    const stack = [rootId];
    const visited = new Set<string>();

    while (stack.length > 0) {
      const id = stack.pop()!;
      if (visited.has(id)) continue;
      visited.add(id);

      const record = this.entries.get(id);
      if (!record) continue;

      record.path = this.computePath(id, record.parentId);
      record.pathLower = record.path.toLowerCase();

      const childIds = this.children.get(id);
      if (childIds) {
        for (const childId of childIds) {
          stack.push(childId);
        }
      }
    }
  }

  private computePath(id: string, parentId: string | null): string {
    const parts: string[] = [];
    const seen = new Set<string>([id]);
    let cursor = parentId;

    while (cursor) {
      if (seen.has(cursor)) break;
      seen.add(cursor);

      const ancestor = this.entries.get(cursor);
      if (!ancestor) break;

      parts.unshift(ancestor.name);
      cursor = ancestor.parentId;
    }

    return parts.join(' / ');
  }

  private toEntry(id: string, record: IndexedEntry): SearchIndexEntry {
    return {
      id,
      parentId: record.parentId,
      kind: record.kind,
      name: record.name,
      path: record.path,
      size: record.size,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      thumbnailRevision: record.thumbnailRevision,
    };
  }
}

export function buildSearchIndex(entries: SearchIndexInput[]): SearchIndex {
  const index = new SearchIndex();
  for (const entry of entries) {
    index.upsert(entry);
  }
  return index;
}

function isSerializedEntry(value: unknown): value is SerializedSearchIndexEntry {
  if (!Array.isArray(value) || value.length !== 8) return false;

  const [id, parentId, kind, name, size, createdAt, updatedAt, thumbnailRevision] = value;

  return (
    typeof id === 'string' &&
    (parentId === null || typeof parentId === 'string') &&
    (kind === 'file' || kind === 'folder') &&
    typeof name === 'string' &&
    (size === null || typeof size === 'number') &&
    typeof createdAt === 'string' &&
    typeof updatedAt === 'string' &&
    (thumbnailRevision === null || typeof thumbnailRevision === 'number')
  );
}

/** Restores an index from `serialize()` output, rejecting unknown versions. */
export function deserializeSearchIndex(data: unknown): SearchIndex {
  if (!data || typeof data !== 'object') {
    throw new Error('Invalid search index: expected an object');
  }

  const { version, entries } = data as Partial<SerializedSearchIndex>;

  if (version !== SERIALIZED_VERSION) {
    throw new Error(`Unsupported search index version: ${String(version)}`);
  }
  if (!Array.isArray(entries)) {
    throw new Error('Invalid search index: entries must be an array');
  }

  const index = new SearchIndex();

  for (const raw of entries) {
    if (!isSerializedEntry(raw)) {
      throw new Error('Invalid search index: malformed entry');
    }

    const [id, parentId, kind, name, size, createdAt, updatedAt, thumbnailRevision] = raw;
    index.upsert({
      id,
      parentId,
      kind,
      name,
      size,
      createdAt,
      updatedAt,
      thumbnailRevision,
    });
  }

  return index;
}
