import { create } from 'zustand';
import { addFavoriteApi, fetchFavoritesApi, removeFavoriteApi } from '@agam-space/client';

type ItemType = 'file' | 'folder';

export function favoriteKey(itemType: ItemType, itemId: string): string {
  return `${itemType}:${itemId}`;
}

interface FavoritesState {
  keys: Record<string, true>;
  loaded: boolean;
  load: () => Promise<void>;
  isFavorite: (itemType: ItemType, itemId: string) => boolean;
  toggle: (itemType: ItemType, itemId: string) => Promise<void>;
  remove: (itemType: ItemType, itemId: string) => Promise<void>;
}

export const useFavoritesStore = create<FavoritesState>((set, get) => ({
  keys: {},
  loaded: false,

  load: async () => {
    try {
      const items = await fetchFavoritesApi();
      const keys: Record<string, true> = {};
      for (const item of items) {
        keys[favoriteKey(item.itemType, item.itemId)] = true;
      }
      set({ keys, loaded: true });
    } catch {
      // Favorites are non-critical; never fail the explorer over them.
      set({ loaded: true });
    }
  },

  isFavorite: (itemType, itemId) => !!get().keys[favoriteKey(itemType, itemId)],

  toggle: async (itemType, itemId) => {
    const key = favoriteKey(itemType, itemId);
    const isFav = !!get().keys[key];

    if (isFav) {
      await removeFavoriteApi(itemType, itemId);
      set(state => {
        const next = { ...state.keys };
        delete next[key];
        return { keys: next };
      });
    } else {
      await addFavoriteApi(itemType, itemId);
      set(state => ({ keys: { ...state.keys, [key]: true } }));
    }
  },

  remove: async (itemType, itemId) => {
    const key = favoriteKey(itemType, itemId);
    await removeFavoriteApi(itemType, itemId);
    set(state => {
      const next = { ...state.keys };
      delete next[key];
      return { keys: next };
    });
  },
}));
