import { InferSelectModel } from 'drizzle-orm';
import { integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

import { ulidColumn } from '../utils/ulid';

import { files } from './files';
import { users } from './users';

/**
 * Encrypted thumbnails, one per file.
 * Ciphertext only; the server never sees the plaintext image.
 */
export const fileThumbnails = pgTable('file_thumbnails', {
  fileId: ulidColumn('file_id')
    .primaryKey()
    .references(() => files.id, { onDelete: 'cascade' }),

  ownerId: ulidColumn('owner_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),

  mime: text('mime').notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  byteSize: integer('byte_size').notNull(),
  checksum: text('checksum').notNull(),
  generatorVersion: integer('generator_version').notNull(),
  revision: integer('revision').notNull().default(1),
  storagePath: text('storage_path').notNull(),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export type FileThumbnailEntity = InferSelectModel<typeof fileThumbnails>;
export type NewFileThumbnailEntity = typeof fileThumbnails.$inferInsert;
