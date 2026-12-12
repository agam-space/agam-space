import { PgDialect } from 'drizzle-orm/pg-core';

jest.mock('postgres', () => jest.fn());
jest.mock('drizzle-orm/postgres-js', () => ({ drizzle: jest.fn() }));

import { files, folders, users } from '../../src/database/schema';
import { clampIndexLimit, IndexService } from '../../src/modules/index/index.service';

type SelectLog = {
  kind: 'select';
  table: unknown;
  limit?: number;
  where?: unknown;
};

type LogEntry = SelectLog | { kind: 'transaction'; isolationLevel?: string };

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

  leftJoin() {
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

  constructor(private readonly data: { revision: number; files: unknown[]; folders: unknown[] }) {}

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

  rowsFor(table: unknown) {
    if (table === users) return [{ revision: this.data.revision }];
    if (table === files) return this.data.files;
    if (table === folders) return this.data.folders;
    return [];
  }
}

const ulid = (value: number) => String(value).padStart(26, '0');
const date = (day: number) => new Date(`2026-01-${String(day).padStart(2, '0')}T00:00:00.000Z`);

function fileRow(id: number, hint: string | null = null) {
  return {
    id: ulid(id),
    parentId: null,
    nameHint: hint,
    size: 1024,
    createdAt: date(1),
    updatedAt: date(2),
    thumbnailRevision: 3,
  };
}

function folderRow(id: number, hint: string | null = null) {
  return {
    id: ulid(id),
    parentId: null,
    nameHint: hint,
    createdAt: date(1),
    updatedAt: date(2),
  };
}

describe('IndexService', () => {
  it('merges files and folders ordered by id and paginates by cursor', async () => {
    const db = new FakeDb({
      revision: 7,
      files: [fileRow(1, 'ZmlsZQ=='), fileRow(3)],
      folders: [folderRow(2, 'Zm9sZGVy')],
    });
    const service = new IndexService(db as never);

    const page = await service.getEntries('user-1', undefined, 2);

    expect(page.revision).toBe(7);
    expect(page.items.map(item => item.id)).toEqual([ulid(1), ulid(2)]);
    expect(page.items[0]).toEqual({
      id: ulid(1),
      parentId: null,
      kind: 'file',
      nameHint: 'ZmlsZQ==',
      size: 1024,
      createdAt: date(1).toISOString(),
      updatedAt: date(2).toISOString(),
      thumbnailRevision: 3,
    });
    expect(page.items[1]).toMatchObject({
      id: ulid(2),
      kind: 'folder',
      size: null,
      thumbnailRevision: null,
    });
    expect(page.nextCursor).toBe(ulid(2));
  });

  it('returns a null cursor when the page is complete', async () => {
    const db = new FakeDb({
      revision: 1,
      files: [fileRow(1)],
      folders: [],
    });
    const service = new IndexService(db as never);

    const page = await service.getEntries('user-1');

    expect(page.nextCursor).toBeNull();
    expect(page.items).toHaveLength(1);
  });

  it('clamps the requested limit and asks each table for one extra row', async () => {
    const db = new FakeDb({ revision: 1, files: [], folders: [] });
    const service = new IndexService(db as never);

    await service.getEntries('user-1', undefined, 9999);

    const selects = db.log.filter((entry): entry is SelectLog => entry.kind === 'select');
    expect(selects).toHaveLength(3);
    expect(selects[1].limit).toBe(501);
    expect(selects[2].limit).toBe(501);
  });

  it('filters by active status, user and cursor in both queries', async () => {
    const cursor = ulid(5);
    const db = new FakeDb({ revision: 1, files: [], folders: [] });
    const service = new IndexService(db as never);

    await service.getEntries('user-1', cursor, 10);

    const dialect = new PgDialect();
    const selects = db.log.filter((entry): entry is SelectLog => entry.kind === 'select');
    const fileQuery = dialect.sqlToQuery(selects[1].where as never);
    const folderQuery = dialect.sqlToQuery(selects[2].where as never);

    expect(fileQuery.sql).toContain('"files"."status"');
    expect(fileQuery.sql).toContain('"files"."user_id"');
    expect(fileQuery.sql).toContain('"files"."id" >');
    expect(fileQuery.params).toContain('active');
    expect(fileQuery.params).toContain('user-1');
    expect(fileQuery.params).toContain(cursor);

    expect(folderQuery.sql).toContain('"folders"."status"');
    expect(folderQuery.sql).toContain('"folders"."user_id"');
    expect(folderQuery.sql).toContain('"folders"."id" >');
    expect(folderQuery.params).toContain('active');
    expect(folderQuery.params).toContain('user-1');
    expect(folderQuery.params).toContain(cursor);
  });

  it('reads the revision and the page inside one repeatable-read transaction', async () => {
    const db = new FakeDb({ revision: 4, files: [fileRow(1)], folders: [] });
    const service = new IndexService(db as never);

    const page = await service.getEntries('user-1');

    expect(page.revision).toBe(4);
    expect(db.log[0]).toEqual({ kind: 'transaction', isolationLevel: 'repeatable read' });
    expect(db.log.slice(1).every(entry => entry.kind === 'select')).toBe(true);
    expect(db.log.filter(entry => entry.kind === 'transaction')).toHaveLength(1);
  });

  it('returns the current revision', async () => {
    const db = new FakeDb({ revision: 12, files: [], folders: [] });
    const service = new IndexService(db as never);

    await expect(service.getRevision('user-1')).resolves.toBe(12);
  });

  it('defaults the revision to zero when the user row is missing', async () => {
    const db = new FakeDb({ revision: 0, files: [], folders: [] });
    db.rowsFor = () => [];
    const service = new IndexService(db as never);

    await expect(service.getRevision('missing')).resolves.toBe(0);
  });
});

describe('clampIndexLimit', () => {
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
    expect(clampIndexLimit(input as never)).toBe(expected);
  });
});
