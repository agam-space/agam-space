import {
  buildSearchIndex,
  deserializeSearchIndex,
  SearchIndexInput,
} from '../../src/search/search-index';

function entry(
  id: string,
  parentId: string | null,
  kind: 'file' | 'folder',
  name: string,
  updatedAt = '2025-01-01T00:00:00.000Z'
): SearchIndexInput {
  return {
    id,
    parentId,
    kind,
    name,
    size: kind === 'file' ? 1024 : null,
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt,
    thumbnailRevision: null,
  };
}

describe('SearchIndex', () => {
  describe('path building', () => {
    it('resolves deep ancestor paths from parent links', () => {
      const index = buildSearchIndex([
        entry('photos', null, 'folder', 'Photos'),
        entry('year', 'photos', 'folder', '2025'),
        entry('trip', 'year', 'folder', 'Trip'),
        entry('img', 'trip', 'file', 'beach.jpg'),
      ]);

      expect(index.get('photos')?.path).toBe('');
      expect(index.get('year')?.path).toBe('Photos');
      expect(index.get('trip')?.path).toBe('Photos / 2025');
      expect(index.get('img')?.path).toBe('Photos / 2025 / Trip');
    });

    it('tolerates orphaned entries', () => {
      const index = buildSearchIndex([entry('orphan', 'missing-parent', 'file', 'orphan.txt')]);

      expect(index.get('orphan')?.path).toBe('');
      expect(index.search('orphan')).toHaveLength(1);
    });

    it('tolerates parent cycles without hanging', () => {
      const index = buildSearchIndex([
        entry('a', 'b', 'folder', 'A'),
        entry('b', 'a', 'folder', 'B'),
      ]);

      expect(index.get('a')?.path).toBe('B');
      expect(index.get('b')?.path).toBe('A');
    });

    it('tolerates a self-referencing parent', () => {
      const index = buildSearchIndex([entry('self', 'self', 'folder', 'Self')]);

      expect(index.get('self')?.path).toBe('');
    });
  });

  describe('query semantics', () => {
    it('requires every whitespace-separated term (AND)', () => {
      const index = buildSearchIndex([
        entry('trip', null, 'folder', 'Trip'),
        entry('one', 'trip', 'file', 'beach.jpg'),
        entry('two', 'trip', 'file', 'mountain.jpg'),
      ]);

      expect(index.search('trip beach').map(r => r.entry.id)).toEqual(['one']);
      expect(index.search('trip mountain').map(r => r.entry.id)).toEqual(['two']);
      expect(index.search('trip city')).toHaveLength(0);
    });

    it('matches terms across name and path', () => {
      const index = buildSearchIndex([
        entry('trip', null, 'folder', 'Trip'),
        entry('beach', 'trip', 'file', 'beach.jpg'),
      ]);

      expect(index.search('trip beach').map(r => r.entry.id)).toEqual(['beach']);
    });

    it('is case-insensitive including unicode', () => {
      const index = buildSearchIndex([
        entry('cafe', null, 'file', 'CAFÉ-Menu.txt'),
        entry('uber', null, 'file', 'Über.txt'),
      ]);

      expect(index.search('café').map(r => r.entry.id)).toEqual(['cafe']);
      expect(index.search('über').map(r => r.entry.id)).toEqual(['uber']);
      expect(index.search('MENU').map(r => r.entry.id)).toEqual(['cafe']);
    });

    it('returns nothing for an empty or whitespace-only query', () => {
      const index = buildSearchIndex([entry('a', null, 'file', 'a.txt')]);

      expect(index.search('')).toEqual([]);
      expect(index.search('   ')).toEqual([]);
    });

    it('computes match ranges for highlighting', () => {
      const index = buildSearchIndex([entry('a', null, 'file', 'Report.pdf')]);
      const [result] = index.search('repo pdf');

      expect(result.nameRanges).toEqual([
        { start: 0, end: 4 },
        { start: 7, end: 10 },
      ]);
      expect(result.pathRanges).toEqual([]);
    });
  });

  describe('ranking', () => {
    it('orders exact > prefix > substring > path, then by updatedAt desc', () => {
      const index = buildSearchIndex([
        entry('exact', null, 'file', 'report', '2025-01-01T00:00:00.000Z'),
        entry('prefix', null, 'file', 'report-2025.pdf', '2025-01-02T00:00:00.000Z'),
        entry('substring', null, 'file', 'my report', '2025-01-03T00:00:00.000Z'),
        entry('reports', null, 'folder', 'Quarterly Reports'),
        entry('path', 'reports', 'file', 'notes.txt', '2025-01-04T00:00:00.000Z'),
      ]);

      expect(index.search('report').map(r => r.entry.id)).toEqual([
        'exact',
        'prefix',
        'substring',
        'reports',
        'path',
      ]);
    });

    it('breaks ties by updatedAt descending', () => {
      const index = buildSearchIndex([
        entry('older', null, 'file', 'report-old', '2025-01-01T00:00:00.000Z'),
        entry('newer', null, 'file', 'report-new', '2025-02-01T00:00:00.000Z'),
      ]);

      expect(index.search('report').map(r => r.entry.id)).toEqual(['newer', 'older']);
    });

    it('applies the kind filter and result limit', () => {
      const entries: SearchIndexInput[] = [];
      for (let i = 0; i < 5; i++) {
        entries.push(entry(`file-${i}`, null, 'file', `report ${i}`));
      }
      entries.push(entry('folder-0', null, 'folder', 'report folder'));

      const index = buildSearchIndex(entries);

      expect(index.search('report', { kind: 'folder' }).map(r => r.entry.id)).toEqual(['folder-0']);
      expect(index.search('report', { limit: 3 })).toHaveLength(3);
    });
  });

  describe('incremental updates', () => {
    it('renames an entry through upsert', () => {
      const index = buildSearchIndex([
        entry('a', null, 'file', 'old-name.txt'),
        entry('b', null, 'file', 'other.txt'),
      ]);

      index.upsert(entry('a', null, 'file', 'new-name.txt'));

      expect(index.search('old-name')).toHaveLength(0);
      expect(index.search('new-name').map(r => r.entry.id)).toEqual(['a']);
    });

    it('recomputes descendant paths when a folder is renamed', () => {
      const index = buildSearchIndex([
        entry('trip', null, 'folder', 'Trip'),
        entry('photo', 'trip', 'file', 'beach.jpg'),
        entry('deep', 'photo', 'file', 'x.jpg'),
      ]);

      index.upsert(entry('trip', null, 'folder', 'Holiday'));

      expect(index.get('photo')?.path).toBe('Holiday');
      expect(index.get('deep')?.path).toBe('Holiday / beach.jpg');
      expect(
        index
          .search('holiday')
          .map(r => r.entry.id)
          .sort()
      ).toEqual(['deep', 'photo', 'trip']);
    });

    it('moves a subtree and recomputes its paths', () => {
      const index = buildSearchIndex([
        entry('vault', null, 'folder', 'Vault'),
        entry('trip', null, 'folder', 'Trip'),
        entry('photo', 'trip', 'file', 'beach.jpg'),
      ]);

      expect(index.moveSubtree('trip', 'vault')).toBe(true);

      expect(index.get('trip')?.path).toBe('Vault');
      expect(index.get('photo')?.path).toBe('Vault / Trip');
    });

    it('rejects moving a subtree into itself', () => {
      const index = buildSearchIndex([
        entry('trip', null, 'folder', 'Trip'),
        entry('day', 'trip', 'folder', 'Day'),
      ]);

      expect(() => index.moveSubtree('trip', 'day')).toThrow(
        'Cannot move a folder into its own subtree'
      );
    });

    it('removes an entry and its whole subtree', () => {
      const index = buildSearchIndex([
        entry('trip', null, 'folder', 'Trip'),
        entry('photo', 'trip', 'file', 'beach.jpg'),
      ]);

      expect(index.remove('trip')).toBe(true);
      expect(index.size).toBe(0);
      expect(index.search('beach')).toHaveLength(0);
      expect(index.remove('missing')).toBe(false);
    });

    it('restores entries by upserting them again', () => {
      const index = buildSearchIndex([entry('photo', null, 'file', 'beach.jpg')]);

      index.remove('photo');
      index.upsert(entry('photo', null, 'file', 'beach.jpg'));

      expect(index.search('beach').map(r => r.entry.id)).toEqual(['photo']);
    });

    it('resolves paths when a parent is added after its child', () => {
      const index = buildSearchIndex([entry('photo', 'trip', 'file', 'beach.jpg')]);
      expect(index.get('photo')?.path).toBe('');

      index.upsert(entry('trip', null, 'folder', 'Trip'));

      expect(index.get('photo')?.path).toBe('Trip');
    });
  });

  describe('serialization', () => {
    it('round-trips entries, paths and search behaviour', () => {
      const index = buildSearchIndex([
        entry('trip', null, 'folder', 'Trip'),
        entry('photo', 'trip', 'file', 'beach.jpg'),
      ]);

      const restored = deserializeSearchIndex(JSON.parse(JSON.stringify(index.serialize())));

      expect(restored.size).toBe(2);
      expect(restored.get('photo')?.path).toBe('Trip');
      expect(restored.search('trip beach').map(r => r.entry.id)).toEqual(['photo']);
    });

    it('rejects an unsupported version', () => {
      expect(() => deserializeSearchIndex({ version: 99, entries: [] })).toThrow(
        'Unsupported search index version: 99'
      );
    });

    it('rejects malformed entries', () => {
      expect(() => deserializeSearchIndex({ version: 1, entries: [['only-id']] })).toThrow(
        'Invalid search index: malformed entry'
      );
    });
  });
});
