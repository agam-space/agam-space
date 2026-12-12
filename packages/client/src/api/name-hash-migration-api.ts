import {
  NameHashMigrationItemsResponse,
  NameHashMigrationItemsResponseSchema,
  NameHashMigrationUpdate,
  NameHashMigrationUpdateResponse,
  NameHashMigrationUpdateResponseSchema,
  NameHashMigrationUpdateSchema,
} from '@agam-space/shared-types';
import { ClientRegistry } from '../registry/client.registry';

/**
 * Fetches the next page of files and folders whose `nameHash` still predates
 * the current token version. `pending=1` is what the server filters on.
 */
export async function fetchNameHashMigrationItemsApi(
  cursor?: string | null,
  limit = 500
): Promise<NameHashMigrationItemsResponse> {
  const params = new URLSearchParams({ pending: '1', limit: String(limit) });
  if (cursor) {
    params.set('cursor', cursor);
  }

  return ClientRegistry.getApiClient().fetchAndParse(
    `/v1/migrations/name-hash/items?${params.toString()}`,
    NameHashMigrationItemsResponseSchema
  );
}

/** Writes rehashed tokens for owned rows. Idempotent; never bumps revisions. */
export async function updateNameHashesApi(
  items: NameHashMigrationUpdate['items']
): Promise<NameHashMigrationUpdateResponse> {
  const body = NameHashMigrationUpdateSchema.parse({ items });

  return ClientRegistry.getApiClient().fetchAndParse(
    `/v1/migrations/name-hash`,
    NameHashMigrationUpdateResponseSchema,
    {
      method: 'POST',
      body: JSON.stringify(body),
      headers: {
        'Content-Type': 'application/json',
      },
    }
  );
}
