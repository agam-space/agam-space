import {
  IndexEntriesResponse,
  IndexEntriesResponseSchema,
  IndexRevisionResponse,
  IndexRevisionResponseSchema,
} from '@agam-space/shared-types';
import { ClientRegistry } from '../registry/client.registry';

export async function fetchIndexEntriesApi(
  cursor?: string | null,
  limit = 500
): Promise<IndexEntriesResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) {
    params.set('cursor', cursor);
  }

  return ClientRegistry.getApiClient().fetchAndParse(
    `/v1/index/entries?${params.toString()}`,
    IndexEntriesResponseSchema
  );
}

export async function fetchIndexRevisionApi(): Promise<IndexRevisionResponse> {
  return ClientRegistry.getApiClient().fetchAndParse(
    `/v1/index/revision`,
    IndexRevisionResponseSchema
  );
}
