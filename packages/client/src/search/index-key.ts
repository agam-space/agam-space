import { blake3Hash, toUtf8Bytes } from '@agam-space/core';

const INDEX_KEY_CONTEXT = 'agam-space-search-index-v1';
const NAME_HASH_KEY_CONTEXT = 'agam-space-name-hash-v1';

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const totalLength = arrays.reduce((sum, arr) => sum + arr.length, 0);
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const arr of arrays) {
    result.set(arr, offset);
    offset += arr.length;
  }
  return result;
}

/**
 * Derives the in-memory key used to seal the local search index and its
 * name hints. Never persisted; wiping the CMK makes existing snapshots
 * unreadable.
 */
export function deriveIndexKey(cmk: Uint8Array): Uint8Array {
  return blake3Hash(concatBytes(cmk, toUtf8Bytes(INDEX_KEY_CONTEXT)), 32);
}

/**
 * Derives the key used for the keyed `nameHash` (duplicate checks). Kept
 * separate from the index key so the two contexts cannot be confused.
 */
export function deriveNameHashKey(cmk: Uint8Array): Uint8Array {
  return blake3Hash(concatBytes(cmk, toUtf8Bytes(NAME_HASH_KEY_CONTEXT)), 32);
}

/**
 * Zeroes key material in place. Accepts null/undefined so callers can pass
 * optional fields without branching.
 */
export function clearKeys(...keys: Array<Uint8Array | null | undefined>): void {
  for (const key of keys) {
    key?.fill(0);
  }
}
