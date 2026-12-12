export { AppEvent } from './app-events.enum';
export type { EventMap } from './event-bus';
export { eventBus } from './event-bus';
export { emitSearchEntryRemoval, emitSearchEntryUpsert } from './search-metadata';

export type {
  ContentRestoredPayload,
  FilesTrashedPayload,
  FolderDeletedPayload,
  QuotaChangedPayload,
  SearchMetadataChangedPayload,
} from './event-types';
