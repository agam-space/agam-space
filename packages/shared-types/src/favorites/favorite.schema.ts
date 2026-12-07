import { z } from 'zod';

import { datetimeSchema, UlidSchema } from '../common.schema';

export const FavoriteItemSchema = z.object({
  itemId: UlidSchema,
  itemType: z.enum(['file', 'folder']),
  favoritedAt: datetimeSchema,
});

export const FavoriteListSchema = z.array(FavoriteItemSchema);

export type FavoriteItem = z.infer<typeof FavoriteItemSchema>;
export type FavoriteList = z.infer<typeof FavoriteListSchema>;
