import type { ContentEntry } from '@agam-space/client';
import { toSearchIndexInput } from '@/utils/search-entry';
import { AppEvent } from './app-events.enum';
import { eventBus } from './event-bus';

/**
 * Publishes decrypted metadata so the local search index can be patched without
 * refetching. Call only after the server mutation succeeded.
 */
export function emitSearchEntryUpsert(entry: ContentEntry): void {
  try {
    const searchEntry = toSearchIndexInput(entry);
    if (!searchEntry) return;
    eventBus.emit(AppEvent.METADATA_CHANGED, { kind: 'upsert', entry: searchEntry });
  } catch {
    // Index maintenance is best-effort; it must never fail the mutation that
    // triggered it.
  }
}

export function emitSearchEntryRemoval(ids: string[]): void {
  if (ids.length === 0) return;
  try {
    eventBus.emit(AppEvent.METADATA_CHANGED, { kind: 'remove', ids });
  } catch {
    // Best-effort, see above.
  }
}
