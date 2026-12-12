import { PgDialect } from 'drizzle-orm/pg-core';

jest.mock('postgres', () => jest.fn());
jest.mock('drizzle-orm/postgres-js', () => ({ drizzle: jest.fn() }));

import { files, folders } from '../../src/database/schema';
import {
  clampNameHashMigrationLimit,
  NameHashMigrationService,
} from '../../src/modules/name-hash-migration/name-hash-migration.service';

type SelectLog = {
  kind: 'select';
  table: unknown;
  limit?: number;
  where?: unknown;
};

type ExecuteLog = {
  kind: 'execute';
  sql: string;
  params: unknown[];
};

type LogEntry = SelectLog | ExecuteLog | { kind: 'transaction'; isolationLevel?: string };

class FakeSelectBuilder {
  private table: unknown;
  private whereCondition: unknown;

  constructor(private readonly db: FakeDb) {}

  select() {
    return this;
  }

  from(table: unknown) {
    this.table = table;
    return this;
  }

  where(condition: unknown) {
    this.whereCondition = condition;
    return this;
  }

  orderBy() {
    return this;
  }

  limit(value: number) {
    this.db.log.push({
      kind: 'select',
      table: this.table,
      limit: value,
      where: this.whereCondition,
    });
    return Promise.resolve(this.db.rowsFor(this.table));
  }
}

class FakeDb {
  readonly log: LogEntry[] = [];

  constructor(
    private readonly data: { files: unknown[]; folders: unknown[] },
    private readonly owned: { files: string[]; folders: string[] } = { files: [], folders: [] }
  ) {}

  select() {
    return new FakeSelectBuilder(this);
  }

  transaction<T>(
    callback: (tx: FakeDb) => Promise<T>,
    config?: { isolationLevel?: string }
  ): Promise<T> {
    this.log.push({ kind: 'transaction', isolationLevel: config?.isolationLevel });
    return callback(this);
  }

  execute<T>(query: unknown): Promise<T[]> {
    const { sql, params } = new PgDialect().sqlToQuery(query as never);
    this.log.push({ kind: 'execute', sql, params });

    const table = sql.includes('"files"') ? 'files' : sql.includes('"folders"') ? 'folders' : null;
    const ids = params.find(param => Array.isArray(param)) as string[] | undefined;
    if (!table || !ids) {
      return Promise.resolve([]);
    }

    const owned = this.owned[table];
    return Promise.resolve(owned.filter(id => ids.includes(id)).map(id => ({ id })) as T[]);
  }

  rowsFor(table: unknown) {
    if (table === files) return this.data.files;
    if (table === folders) return this.data.folders;
    return [];
  }
}

const ulid = (value: number) => String(value).padStart(26, '0');
const LEGACY_TOKEN = 'a'.repeat(64);
const V2_TOKEN = `v2:${'b'.repeat(64)}`;

function fileRow(id: number, hint: string | null = null) {
  return { id: ulid(id), parentId: null, nameHint: hint };
}

function folderRow(id: number, hint: string | null = null) {
  return { id: ulid(id), parentId: null, nameHint: hint };
}

function selectsOf(db: FakeDb): (SelectLog & { where: never })[] {
  return db.log.filter((entry): entry is SelectLog => entry.kind === 'select') as never;
}

describe('NameHashMigrationService.getItems', () => {
  it('merges files and folders ordered by id and paginates by cursor', async () => {
    const db = new FakeDb({
      files: [fileRow(1, 'ZmlsZQ=='), fileRow(3)],
      folders: [folderRow(2, 'Zm9sZGVy')],
    });
    const service = new NameHashMigrationService(db as never);

    const page = await service.getItems('user-1', undefined, 2);

    expect(page.items).toEqual([
      { id: ulid(1), kind: 'file', parentId: null, nameHint: 'ZmlsZQ==' },
      { id: ulid(2), kind: 'folder', parentId: null, nameHint: 'Zm9sZGVy' },
    ]);
    expect(page.nextCursor).toBe(ulid(2));
  });

  it('returns a null cursor when the page is complete', async () => {
    const db = new FakeDb({ files: [fileRow(1)], folders: [] });
    const service = new NameHashMigrationService(db as never);

    const page = await service.getItems('user-1');

    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBeNull();
  });

  it('asks each table for one extra row and applies the cursor', async () => {
    const cursor = ulid(5);
    const db = new FakeDb({ files: [], folders: [] });
    const service = new NameHashMigrationService(db as never);

    await service.getItems('user-1', cursor, 9999);

    const selects = selectsOf(db);
    expect(selects).toHaveLength(2);
    expect(selects[0].limit).toBe(501);
    expect(selects[1].limit).toBe(501);

    const dialect = new PgDialect();
    const fileQuery = dialect.sqlToQuery(selects[0].where);
    const folderQuery = dialect.sqlToQuery(selects[1].where);

    expect(fileQuery.sql).toContain('"files"."id" >');
    expect(fileQuery.params).toContain(cursor);
    expect(folderQuery.sql).toContain('"folders"."id" >');
    expect(folderQuery.params).toContain(cursor);
  });

  it('excludes only deleted rows, so trashed and inactive-parent rows stay visible', async () => {
    const db = new FakeDb({ files: [], folders: [] });
    const service = new NameHashMigrationService(db as never);

    await service.getItems('user-1');

    const dialect = new PgDialect();
    const [fileSelect, folderSelect] = selectsOf(db);
    const fileQuery = dialect.sqlToQuery(fileSelect.where);
    const folderQuery = dialect.sqlToQuery(folderSelect.where);

    for (const query of [fileQuery, folderQuery]) {
      expect(query.sql).toContain('"status"');
      expect(query.params).toContain('deleted');
      expect(query.params).not.toContain('active');
      expect(query.params).not.toContain('trashed');
      expect(query.params).not.toContain('inactive_parent');
    }
  });

  it('filters to unversioned hashes with pending=1, accepting any future prefix', async () => {
    const db = new FakeDb({ files: [], folders: [] });
    const service = new NameHashMigrationService(db as never);

    await service.getItems('user-1', undefined, 500, true);

    const dialect = new PgDialect();
    const [fileSelect, folderSelect] = selectsOf(db);
    const fileQuery = dialect.sqlToQuery(fileSelect.where);
    const folderQuery = dialect.sqlToQuery(folderSelect.where);

    for (const query of [fileQuery, folderQuery]) {
      expect(query.sql.toLowerCase()).toContain('not like');
      expect(query.params).toContain('%:%');
      expect(query.params).not.toContain('v2:%');
    }
  });

  it('returns all non-deleted rows when pending is off', async () => {
    const db = new FakeDb({ files: [], folders: [] });
    const service = new NameHashMigrationService(db as never);

    await service.getItems('user-1', undefined, 500, false);

    const dialect = new PgDialect();
    for (const select of selectsOf(db)) {
      const query = dialect.sqlToQuery(select.where);
      expect(query.sql.toLowerCase()).not.toContain('not like');
      expect(query.params).not.toContain('%:%');
    }
  });

  it('is scoped to the requesting user in both queries', async () => {
    const db = new FakeDb({ files: [], folders: [] });
    const service = new NameHashMigrationService(db as never);

    await service.getItems('user-1');

    const dialect = new PgDialect();
    for (const select of selectsOf(db)) {
      const query = dialect.sqlToQuery(select.where);
      expect(query.sql).toContain('"user_id"');
      expect(query.params).toContain('user-1');
    }
  });
});

describe('NameHashMigrationService.updateNameHashes', () => {
  it('updates owned files and folders and never touches other users rows', async () => {
    const db = new FakeDb({ files: [], folders: [] }, { files: [ulid(1)], folders: [ulid(2)] });
    const service = new NameHashMigrationService(db as never);

    const result = await service.updateNameHashes('user-1', [
      { id: ulid(1), kind: 'file', nameHash: V2_TOKEN },
      { id: ulid(2), kind: 'folder', nameHash: V2_TOKEN },
      { id: ulid(9), kind: 'file', nameHash: V2_TOKEN },
    ]);

    expect(result).toEqual({ updated: 2 });

    const executes = db.log.filter((entry): entry is ExecuteLog => entry.kind === 'execute');
    expect(executes).toHaveLength(2);
    for (const execute of executes) {
      expect(execute.sql).toContain('unnest(');
      expect(execute.sql).toContain('"user_id" =');
      expect(execute.sql).toContain('RETURNING');
      expect(execute.params).toContain('user-1');
    }
    expect(executes[0].sql).toContain('"files"');
    expect(executes[1].sql).toContain('"folders"');
  });

  it('counts a repeated identical token as updated again (idempotent write)', async () => {
    const db = new FakeDb({ files: [], folders: [] }, { files: [ulid(1)], folders: [] });
    const service = new NameHashMigrationService(db as never);
    const items = [{ id: ulid(1), kind: 'file' as const, nameHash: V2_TOKEN }];

    await expect(service.updateNameHashes('user-1', items)).resolves.toEqual({ updated: 1 });
    await expect(service.updateNameHashes('user-1', items)).resolves.toEqual({ updated: 1 });

    const executes = db.log.filter((entry): entry is ExecuteLog => entry.kind === 'execute');
    expect(executes).toHaveLength(2);
    expect(db.log.filter(entry => entry.kind === 'transaction')).toHaveLength(2);
  });

  it('deduplicates repeated ids inside a batch, keeping the last token', async () => {
    const db = new FakeDb({ files: [], folders: [] }, { files: [ulid(1)], folders: [] });
    const service = new NameHashMigrationService(db as never);

    const result = await service.updateNameHashes('user-1', [
      { id: ulid(1), kind: 'file', nameHash: `v2:${'c'.repeat(64)}` },
      { id: ulid(1), kind: 'file', nameHash: V2_TOKEN },
    ]);

    expect(result).toEqual({ updated: 1 });

    const [execute] = db.log.filter((entry): entry is ExecuteLog => entry.kind === 'execute');
    expect(execute.params[0]).toEqual([ulid(1)]);
    expect(execute.params[1]).toEqual([V2_TOKEN]);
    expect(execute.params).toHaveLength(3);
  });

  it('does not bump content_revision', async () => {
    const db = new FakeDb({ files: [], folders: [] }, { files: [ulid(1)], folders: [] });
    const service = new NameHashMigrationService(db as never);

    await service.updateNameHashes('user-1', [{ id: ulid(1), kind: 'file', nameHash: V2_TOKEN }]);

    const executes = db.log.filter((entry): entry is ExecuteLog => entry.kind === 'execute');
    expect(executes).toHaveLength(1);
    expect(executes[0].sql).not.toMatch(/content_revision|"users"/);
  });

  it('does not write anything for a batch of rows owned by nobody', async () => {
    const db = new FakeDb({ files: [], folders: [] }, { files: [], folders: [] });
    const service = new NameHashMigrationService(db as never);

    const result = await service.updateNameHashes('user-1', [
      { id: ulid(9), kind: 'file', nameHash: V2_TOKEN },
    ]);

    expect(result).toEqual({ updated: 0 });
  });
});

describe('clampNameHashMigrationLimit', () => {
  it.each([
    [undefined, 500],
    [0, 1],
    [-10, 1],
    [10, 10],
    [500, 500],
    [501, 500],
    [100.9, 100],
    [Number.NaN, 500],
    ['250', 250],
    ['not-a-number', 500],
  ])('clamps %p to %p', (input, expected) => {
    expect(clampNameHashMigrationLimit(input as never)).toBe(expected);
  });
});

describe('legacy token fixtures', () => {
  it('matches the shape used by the pending filter', () => {
    expect(LEGACY_TOKEN).toMatch(/^[0-9a-f]{64}$/);
    expect(V2_TOKEN).toMatch(/^v[0-9]+:[0-9a-f]{64}$/);
  });
});
