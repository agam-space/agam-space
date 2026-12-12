import { eq, sql } from 'drizzle-orm';

import type { DrizzleClient, DrizzleTransaction } from './database.providers';
import { users } from './schema/users';

export type DatabaseExecutor = DrizzleClient | DrizzleTransaction;

/**
 * Bumps the user's content revision counter.
 *
 * Must be called in the same transaction as the file/folder mutation it
 * describes so a rolled-back mutation never changes the revision. Clients use
 * the counter to decide whether their local search index is still valid.
 */
export async function bumpContentRevision(db: DatabaseExecutor, userId: string): Promise<number> {
  const [row] = await db
    .update(users)
    .set({ contentRevision: sql`${users.contentRevision} + 1` })
    .where(eq(users.id, userId))
    .returning({ revision: users.contentRevision });

  return row ? Number(row.revision) : 0;
}
