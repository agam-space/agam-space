import { index, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { InferSelectModel } from 'drizzle-orm';
import { ulidColumn } from '@/database/utils/ulid';
import { users } from '@/database/schema/users';

/**
 * Favorites table for per-user starred items
 * Stores only item references; names are decryptable by the client.
 */
export const favorites = pgTable(
  'favorites',
  {
    // Owner user ID
    userId: ulidColumn('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    // Item being favorited (folder or file)
    itemId: ulidColumn('item_id').notNull(),
    itemType: text('item_type').notNull(), // 'folder' or 'file'

    // Audit timestamps
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  table => ({
    pk: primaryKey({ columns: [table.userId, table.itemId, table.itemType] }),
    userIdx: index('favorites_user_idx').on(table.userId),
  })
);

export type FavoriteEntity = InferSelectModel<typeof favorites>;
