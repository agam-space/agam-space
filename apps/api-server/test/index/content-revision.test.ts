import { FileStatus, FolderStatus } from '@agam-space/shared-types';

jest.mock('postgres', () => jest.fn());
jest.mock('drizzle-orm/postgres-js', () => ({ drizzle: jest.fn() }));

import { files, folders, users } from '../../src/database/schema';
import { FilesService } from '../../src/modules/files/files.service';
import { FoldersService } from '../../src/modules/folders/folders.service';

type LogEntry =
  | { kind: 'select'; table: unknown; limit?: number }
  | { kind: 'update'; table: unknown; set: Record<string, unknown> }
  | { kind: 'insert'; table: unknown; values: Record<string, unknown> }
  | { kind: 'transaction' };

class FakeSelectBuilder {
  private table: unknown;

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

  where() {
    return this;
  }

  orderBy() {
    return this;
  }

  limit(value: number) {
    this.db.log.push({ kind: 'select', table: this.table, limit: value });
    return Promise.resolve(this.db.selectRows(this.table));
  }

  then<TResult1 = unknown, TResult2 = never>(
    onFulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
    onRejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): PromiseLike<TResult1 | TResult2> {
    this.db.log.push({ kind: 'select', table: this.table });
    return Promise.resolve(this.db.selectRows(this.table)).then(onFulfilled, onRejected);
  }
}

class FakeUpdateBuilder {
  private setValues: Record<string, unknown> = {};

  constructor(
    private readonly db: FakeDb,
    private readonly table: unknown
  ) {}

  set(values: Record<string, unknown>) {
    this.setValues = values;
    return this;
  }

  where() {
    return this;
  }

  returning() {
    this.db.log.push({ kind: 'update', table: this.table, set: this.setValues });
    return Promise.resolve(this.db.updateRows(this.table, this.setValues));
  }
}

class FakeInsertBuilder {
  private insertValues: Record<string, unknown> = {};

  constructor(
    private readonly db: FakeDb,
    private readonly table: unknown
  ) {}

  values(values: Record<string, unknown>) {
    this.insertValues = values;
    return this;
  }

  returning() {
    this.db.log.push({ kind: 'insert', table: this.table, values: this.insertValues });
    return Promise.resolve(this.db.insertRows(this.table, this.insertValues));
  }
}

interface FakeDbConfig {
  selectRows?: (table: unknown, db: FakeDb) => unknown[];
  updateRows?: (table: unknown, set: Record<string, unknown>, db: FakeDb) => unknown[];
  insertRows?: (table: unknown, values: Record<string, unknown>, db: FakeDb) => unknown[];
}

class FakeDb {
  readonly log: LogEntry[] = [];
  fileSelects = 0;

  constructor(private readonly config: FakeDbConfig = {}) {}

  select() {
    return new FakeSelectBuilder(this);
  }

  update(table: unknown) {
    return new FakeUpdateBuilder(this, table);
  }

  insert(table: unknown) {
    return new FakeInsertBuilder(this, table);
  }

  transaction<T>(callback: (tx: FakeDb) => Promise<T>): Promise<T> {
    this.log.push({ kind: 'transaction' });
    return callback(this);
  }

  selectRows(table: unknown) {
    return this.config.selectRows?.(table, this) ?? [];
  }

  updateRows(table: unknown, set: Record<string, unknown>) {
    return this.config.updateRows?.(table, set, this) ?? [];
  }

  insertRows(table: unknown, values: Record<string, unknown>) {
    return this.config.insertRows?.(table, values, this) ?? [];
  }

  updatesFor(table: unknown) {
    return this.log.filter(
      (entry): entry is Extract<LogEntry, { kind: 'update' }> =>
        entry.kind === 'update' && entry.table === table
    );
  }
}

const fileEntity = () => ({
  id: '0'.repeat(24) + '01',
  userId: '0'.repeat(24) + '02',
  parentId: null,
  nameHash: 'hash',
  metadataEncrypted: 'bWV0YQ==',
  nameHint: null,
  fkWrapped: 'a'.repeat(64),
  chunkCount: 1,
  approxSize: 10,
  thumbnailRevision: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  status: FileStatus.ACTIVE,
});

function makeFilesService(db: FakeDb) {
  const publicShare = { deleteSharesForItems: jest.fn().mockResolvedValue(undefined) };
  const service = new FilesService(
    db as never,
    {} as never,
    {} as never,
    {} as never,
    publicShare as never,
    {} as never,
    {} as never
  );
  return { service, publicShare };
}

function makeFoldersService(db: FakeDb) {
  return new FoldersService(db as never, {} as never, {} as never);
}

describe('content revision bump on file mutations', () => {
  it('does not bump when a file starts uploading as pending', async () => {
    const created = {
      ...fileEntity(),
      status: FileStatus.PENDING,
      approxSize: 1024,
      chunkCount: 1,
    };
    const db = new FakeDb({
      selectRows: table => {
        if (table !== files) return [];
        db.fileSelects += 1;
        return db.fileSelects === 1 ? [] : [{ count: 0 }];
      },
      insertRows: table => (table === files ? [created] : []),
    });
    const service = new FilesService(
      db as never,
      {} as never,
      {} as never,
      {} as never,
      { deleteSharesForItems: jest.fn() } as never,
      { getConfig: () => ({ file: { chunkSize: 1024, maxFileSize: 1_000_000 } }) } as never,
      { incrementUsedStorage: jest.fn().mockResolvedValue(1) } as never
    );

    const file = await service.createFile('u1', {
      nameHash: 'hash',
      fkWrapped: 'a'.repeat(64),
      metadataEncrypted: 'bWV0YQ==',
      nameHint: null,
      chunkCount: 1,
    });

    expect(file.id).toBe(created.id);
    expect(db.log.some(entry => entry.kind === 'insert' && entry.table === files)).toBe(true);
    expect(db.updatesFor(users)).toHaveLength(0);
  });

  it('bumps once after a successful batch trash', async () => {
    const db = new FakeDb({
      updateRows: table => {
        if (table === files) return [{ id: 'f1' }];
        if (table === users) return [{ revision: 1 }];
        return [];
      },
    });
    const { service } = makeFilesService(db);

    await expect(service.trashFiles('u1', ['f1'])).resolves.toEqual([]);

    expect(db.updatesFor(files)).toHaveLength(1);
    expect(db.updatesFor(users)).toHaveLength(1);
  });

  it('does not bump when the batch is empty', async () => {
    const db = new FakeDb();
    const { service } = makeFilesService(db);

    await expect(service.trashFiles('u1', [])).resolves.toBeNull();

    expect(db.log).toHaveLength(0);
  });

  it('does not bump when nothing matched', async () => {
    const db = new FakeDb({
      updateRows: table => {
        if (table === files) return [];
        return [];
      },
    });
    const { service } = makeFilesService(db);

    await expect(service.trashFiles('u1', ['missing'])).resolves.toEqual(['missing']);

    expect(db.updatesFor(users)).toHaveLength(0);
  });

  it('does not bump when the mutation fails', async () => {
    const db = new FakeDb({
      updateRows: table => {
        if (table === files) throw new Error('database down');
        return [];
      },
    });
    const { service } = makeFilesService(db);

    await expect(service.trashFiles('u1', ['f1'])).rejects.toThrow('database down');

    expect(db.updatesFor(users)).toHaveLength(0);
  });

  it('writes nameHint and bumps on update', async () => {
    const entity = fileEntity();
    const db = new FakeDb({
      selectRows: table => {
        if (table !== files) return [];
        db.fileSelects += 1;
        return db.fileSelects === 1 ? [entity] : [];
      },
      updateRows: (table, set) => {
        if (table === files) return [{ ...entity, ...set }];
        if (table === users) return [{ revision: 1 }];
        return [];
      },
    });
    const { service } = makeFilesService(db);

    const updated = await service.updateFile('u1', entity.id, { nameHint: 'bmFtZQ==' });

    expect(updated.nameHint).toBe('bmFtZQ==');
    expect(db.updatesFor(files)[0].set).toEqual({ nameHint: 'bmFtZQ==' });
    expect(db.updatesFor(users)).toHaveLength(1);
  });
});

describe('content revision bump on folder mutations', () => {
  it('bumps once when the status actually changes', async () => {
    const db = new FakeDb({
      updateRows: table => {
        if (table === folders) return [{ userId: 'u1' }];
        if (table === users) return [{ revision: 1 }];
        return [];
      },
    });
    const service = makeFoldersService(db);

    await service.markFoldersAsStatus(['f1'], FolderStatus.ACTIVE, [FolderStatus.INACTIVE_PARENT]);

    expect(db.updatesFor(folders)[0].set).toEqual({ status: FolderStatus.ACTIVE });
    expect(db.updatesFor(users)).toHaveLength(1);
  });

  it('does not bump when the folder list is empty', async () => {
    const db = new FakeDb();
    const service = makeFoldersService(db);

    await service.markFoldersAsStatus([], FolderStatus.ACTIVE);

    expect(db.log).toHaveLength(0);
  });

  it('does not bump when the mutation fails', async () => {
    const db = new FakeDb({
      updateRows: table => {
        if (table === folders) throw new Error('database down');
        return [];
      },
    });
    const service = makeFoldersService(db);

    await expect(service.markFoldersAsStatus(['f1'], FolderStatus.ACTIVE)).rejects.toThrow(
      'database down'
    );

    expect(db.updatesFor(users)).toHaveLength(0);
  });
});
