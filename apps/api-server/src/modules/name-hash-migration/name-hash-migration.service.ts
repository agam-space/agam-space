import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, ne, notLike, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';

import { DATABASE_CONNECTION } from '@/database';
import type { DrizzleTransaction } from '@/database/database.providers';
import { files, folders } from '@/database/schema';
import {
  FileStatus,
  FolderStatus,
  NameHashMigrationItem,
  NameHashMigrationItemsResponse,
  NameHashMigrationItemsResponseSchema,
  NameHashMigrationUpdate,
  NameHashMigrationUpdateResponse,
  NameHashMigrationUpdateResponseSchema,
} from '@agam-space/shared-types';

export const NAME_HASH_MIGRATION_MAX_PAGE_SIZE = 500;
export const NAME_HASH_MIGRATION_DEFAULT_PAGE_SIZE = 500;

/**
 * Matches tokens that have no version prefix at all.
 *
 * Legacy rows store a bare 64-character hex digest, while every versioned
 * token is `v<number>:<hex>`. Filtering on the absence of `:` therefore finds
 * rows that still need any keyed migration, and deliberately includes unknown
 * future versions: a `v3:` token is not `v2:` but must not be handed back to
 * the v2 migration as if it were legacy.
 */
const UNVERSIONED_NAME_HASH_PATTERN = '%:%';

type NameHashUpdateItem = NameHashMigrationUpdate['items'][number];

@Injectable()
export class NameHashMigrationService {
  constructor(@Inject(DATABASE_CONNECTION) private readonly db: ReturnType<typeof drizzle>) {}

  /**
   * Returns one page of non-deleted files and folders ordered by id. Trashed
   * and inactive-parent rows are included on purpose so that restoring a row
   * can never reintroduce a legacy name hash.
   */
  async getItems(
    userId: string,
    cursor?: string,
    limit: number = NAME_HASH_MIGRATION_DEFAULT_PAGE_SIZE,
    pendingOnly = false
  ): Promise<NameHashMigrationItemsResponse> {
    const pageSize = clampNameHashMigrationLimit(limit);
    const afterCursor = cursor || undefined;

    const fileRows = await this.db
      .select({
        id: files.id,
        parentId: files.parentId,
        nameHint: files.nameHint,
      })
      .from(files)
      .where(
        and(
          eq(files.userId, userId),
          ne(files.status, FileStatus.DELETED),
          afterCursor ? gt(files.id, afterCursor) : undefined,
          pendingOnly ? notLike(files.nameHash, UNVERSIONED_NAME_HASH_PATTERN) : undefined
        )
      )
      .orderBy(asc(files.id))
      .limit(pageSize + 1);

    const folderRows = await this.db
      .select({
        id: folders.id,
        parentId: folders.parentId,
        nameHint: folders.nameHint,
      })
      .from(folders)
      .where(
        and(
          eq(folders.userId, userId),
          ne(folders.status, FolderStatus.DELETED),
          afterCursor ? gt(folders.id, afterCursor) : undefined,
          pendingOnly ? notLike(folders.nameHash, UNVERSIONED_NAME_HASH_PATTERN) : undefined
        )
      )
      .orderBy(asc(folders.id))
      .limit(pageSize + 1);

    const merged: NameHashMigrationItem[] = [
      ...fileRows.map(row => ({
        id: row.id,
        kind: 'file' as const,
        parentId: row.parentId,
        nameHint: row.nameHint,
      })),
      ...folderRows.map(row => ({
        id: row.id,
        kind: 'folder' as const,
        parentId: row.parentId,
        nameHint: row.nameHint,
      })),
    ].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    const hasMore = merged.length > pageSize;
    const items = hasMore ? merged.slice(0, pageSize) : merged;
    const nextCursor = hasMore ? items[items.length - 1].id : null;

    return NameHashMigrationItemsResponseSchema.parse({ items, nextCursor });
  }

  /**
   * Writes keyed name hash tokens for rows owned by the caller.
   *
   * `updated` counts rows matched and written, including rows whose token is
   * already identical: the migration is idempotent, so replaying a batch is
   * safe and reports the same result instead of silently skipping no-ops.
   * Rows owned by another user never match and are never counted.
   */
  async updateNameHashes(
    userId: string,
    items: NameHashUpdateItem[]
  ): Promise<NameHashMigrationUpdateResponse> {
    const fileUpdates = dedupeUpdates(items.filter(item => item.kind === 'file'));
    const folderUpdates = dedupeUpdates(items.filter(item => item.kind === 'folder'));

    return this.db.transaction(async tx => {
      const updatedFiles =
        fileUpdates.length > 0 ? await applyNameHashUpdates(tx, files, fileUpdates, userId) : 0;
      const updatedFolders =
        folderUpdates.length > 0
          ? await applyNameHashUpdates(tx, folders, folderUpdates, userId)
          : 0;

      return NameHashMigrationUpdateResponseSchema.parse({
        updated: updatedFiles + updatedFolders,
      });
    });
  }
}

export function clampNameHashMigrationLimit(limit?: number | string): number {
  const parsed = typeof limit === 'string' ? Number(limit) : limit;
  if (parsed === undefined || !Number.isFinite(parsed)) {
    return NAME_HASH_MIGRATION_DEFAULT_PAGE_SIZE;
  }

  return Math.min(Math.max(Math.trunc(parsed), 1), NAME_HASH_MIGRATION_MAX_PAGE_SIZE);
}

/**
 * Last occurrence wins for a repeated id so one batch has a deterministic
 * result. PostgreSQL reports the matched row once, so duplicates never inflate
 * the returned count either.
 */
function dedupeUpdates(items: NameHashUpdateItem[]): { id: string; nameHash: string }[] {
  const byId = new Map<string, string>();
  for (const item of items) {
    byId.set(item.id, item.nameHash);
  }

  return Array.from(byId, ([id, nameHash]) => ({ id, nameHash }));
}

/**
 * One set-based statement per table: the id/hash pairs travel as parallel
 * arrays and are joined to the target table on id and user id. Ownership is
 * enforced inside the statement, so rows belonging to other users are not
 * visible to the update.
 */
async function applyNameHashUpdates(
  tx: DrizzleTransaction,
  table: typeof files | typeof folders,
  items: { id: string; nameHash: string }[],
  userId: string
): Promise<number> {
  const ids = items.map(item => item.id);
  const nameHashes = items.map(item => item.nameHash);

  const rows = await tx.execute<{ id: string }>(sql`
    UPDATE ${table}
    SET "name_hash" = updates."name_hash"
    FROM unnest(${sql.param(ids)}::text[], ${sql.param(nameHashes)}::text[]) AS updates("id", "name_hash")
    WHERE ${table.id} = updates."id"
      AND ${table.userId} = ${userId}
    RETURNING ${table.id}
  `);

  return rows.length;
}
