import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';

import { DATABASE_CONNECTION } from '@/database';
import { DatabaseExecutor } from '@/database/content-revision';
import { fileThumbnails, files, folders, users } from '@/database/schema';
import {
  FileStatus,
  FolderStatus,
  IndexEntriesResponse,
  IndexEntriesResponseSchema,
  IndexEntry,
} from '@agam-space/shared-types';

export const INDEX_MAX_PAGE_SIZE = 500;
export const INDEX_DEFAULT_PAGE_SIZE = 500;

@Injectable()
export class IndexService {
  constructor(@Inject(DATABASE_CONNECTION) private readonly db: ReturnType<typeof drizzle>) {}

  async getRevision(userId: string): Promise<number> {
    return this.readRevision(this.db, userId);
  }

  /**
   * Returns one page of active files and folders ordered by id, together with
   * the revision they were read at. Both are read in the same repeatable-read
   * transaction so a concurrent mutation cannot make the revision disagree
   * with the page contents.
   */
  async getEntries(
    userId: string,
    cursor?: string,
    limit: number = INDEX_DEFAULT_PAGE_SIZE
  ): Promise<IndexEntriesResponse> {
    const pageSize = clampIndexLimit(limit);
    const afterCursor = cursor || undefined;

    return this.db.transaction(
      async tx => {
        const revision = await this.readRevision(tx, userId);

        const fileRows = await tx
          .select({
            id: files.id,
            parentId: files.parentId,
            nameHint: files.nameHint,
            size: files.approxSize,
            createdAt: files.createdAt,
            updatedAt: files.updatedAt,
            thumbnailRevision: fileThumbnails.revision,
          })
          .from(files)
          .leftJoin(fileThumbnails, eq(fileThumbnails.fileId, files.id))
          .where(
            and(
              eq(files.userId, userId),
              eq(files.status, FileStatus.ACTIVE),
              afterCursor ? gt(files.id, afterCursor) : undefined
            )
          )
          .orderBy(asc(files.id))
          .limit(pageSize + 1);

        const folderRows = await tx
          .select({
            id: folders.id,
            parentId: folders.parentId,
            nameHint: folders.nameHint,
            createdAt: folders.createdAt,
            updatedAt: folders.updatedAt,
          })
          .from(folders)
          .where(
            and(
              eq(folders.userId, userId),
              eq(folders.status, FolderStatus.ACTIVE),
              afterCursor ? gt(folders.id, afterCursor) : undefined
            )
          )
          .orderBy(asc(folders.id))
          .limit(pageSize + 1);

        const merged: IndexEntry[] = [
          ...fileRows.map(row => ({
            id: row.id,
            parentId: row.parentId,
            kind: 'file' as const,
            nameHint: row.nameHint,
            size: Number(row.size),
            createdAt: row.createdAt.toISOString(),
            updatedAt: row.updatedAt.toISOString(),
            thumbnailRevision: row.thumbnailRevision,
          })),
          ...folderRows.map(row => ({
            id: row.id,
            parentId: row.parentId,
            kind: 'folder' as const,
            nameHint: row.nameHint,
            size: null,
            createdAt: row.createdAt.toISOString(),
            updatedAt: row.updatedAt.toISOString(),
            thumbnailRevision: null,
          })),
        ].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

        const hasMore = merged.length > pageSize;
        const items = hasMore ? merged.slice(0, pageSize) : merged;
        const nextCursor = hasMore ? items[items.length - 1].id : null;

        return IndexEntriesResponseSchema.parse({ revision, items, nextCursor });
      },
      { isolationLevel: 'repeatable read' }
    );
  }

  private async readRevision(db: DatabaseExecutor, userId: string): Promise<number> {
    const [row] = await db
      .select({ revision: users.contentRevision })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    return row ? Number(row.revision) : 0;
  }
}

export function clampIndexLimit(limit?: number | string): number {
  const parsed = typeof limit === 'string' ? Number(limit) : limit;
  if (parsed === undefined || !Number.isFinite(parsed)) {
    return INDEX_DEFAULT_PAGE_SIZE;
  }

  return Math.min(Math.max(Math.trunc(parsed), 1), INDEX_MAX_PAGE_SIZE);
}
