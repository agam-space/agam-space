import type { SearchIndexInput } from '@agam-space/client';

export interface ContentRestoredPayload {
  parentId: string | null;
  itemId: string;
  itemType: 'file' | 'folder';
}

export interface FilesTrashedPayload {
  parentId: string | null;
  itemIds: string[];
}

export interface FolderDeletedPayload {
  folderId: string;
}

export interface QuotaChangedPayload {
  used: number;
  limit: number;
}

/**
 * Decrypted metadata change used to patch the local search index. Removals
 * carry the ids only; the index drops each id and its subtree.
 */
export interface SearchMetadataChangedPayload {
  kind: 'upsert' | 'remove';
  entry?: SearchIndexInput;
  ids?: string[];
}
