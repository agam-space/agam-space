import { FavoriteItem, FavoriteItemSchema, FavoriteListSchema } from '@agam-space/shared-types';
import { ClientRegistry } from '../registry/client.registry';

export async function addFavoriteApi(
  itemType: 'file' | 'folder',
  itemId: string
): Promise<FavoriteItem> {
  return ClientRegistry.getApiClient().fetchAndParse(
    `/v1/favorites/${itemType}/${itemId}`,
    FavoriteItemSchema,
    {
      method: 'PUT',
    }
  );
}

export async function removeFavoriteApi(
  itemType: 'file' | 'folder',
  itemId: string
): Promise<void> {
  await ClientRegistry.getApiClient().fetchRaw(`/v1/favorites/${itemType}/${itemId}`, {
    method: 'DELETE',
  });
}

export async function fetchFavoritesApi() {
  return ClientRegistry.getApiClient().fetchAndParse('/v1/favorites', FavoriteListSchema);
}
