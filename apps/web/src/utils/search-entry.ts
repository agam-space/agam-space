import type { ContentEntry, SearchIndexInput } from '@agam-space/client';

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Maps a decrypted client entry to the serializable shape the search index
 * accepts. Returns null when the entry lacks usable timestamps.
 */
export function toSearchIndexInput(entry: ContentEntry): SearchIndexInput | null {
  const createdAt = toIso(entry.createdAt);
  const updatedAt = toIso(entry.updatedAt) ?? createdAt;
  if (!createdAt || !updatedAt) return null;

  const parentId = entry.parentId && entry.parentId !== 'root' ? entry.parentId : null;

  return {
    id: entry.id,
    parentId,
    kind: entry.isFolder ? 'folder' : 'file',
    name: entry.name,
    size: entry.isFolder ? null : (entry.size ?? null),
    createdAt,
    updatedAt,
    thumbnailRevision: entry.isFolder ? null : (entry.thumbnailRevision ?? null),
  };
}
