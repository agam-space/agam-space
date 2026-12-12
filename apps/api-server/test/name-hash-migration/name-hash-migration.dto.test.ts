import { NameHashMigrationUpdateSchema } from '@agam-space/shared-types';

import { NameHashMigrationUpdateDto } from '../../src/modules/name-hash-migration/dto/name-hash-migration.dto';

const ulid = (value: number) => String(value).padStart(26, '0');
const token = (version = 'v2') => `${version}:${'a'.repeat(64)}`;

function batch(nameHash: string, size = 1) {
  return {
    items: Array.from({ length: size }, (_, index) => ({
      id: ulid(index + 1),
      kind: 'file' as const,
      nameHash,
    })),
  };
}

describe('name hash migration update schema', () => {
  it.each(['v2', 'v3', 'v10'])('accepts a keyed %s token', version => {
    expect(NameHashMigrationUpdateSchema.safeParse(batch(token(version))).success).toBe(true);
  });

  it('exposes the same schema through the Nest DTO', () => {
    expect(NameHashMigrationUpdateDto.schema.safeParse(batch(token())).success).toBe(true);
  });

  it.each([
    ['a bare legacy hash', 'a'.repeat(64)],
    ['an uppercase digest', `v2:${'A'.repeat(64)}`],
    ['a short digest', `v2:${'a'.repeat(63)}`],
    ['a long digest', `v2:${'a'.repeat(65)}`],
    ['a non-hex digest', `v2:${'a'.repeat(63)}g`],
    ['a missing version prefix', `:${'a'.repeat(64)}`],
    ['a non-numeric version', `vx:${'a'.repeat(64)}`],
    ['an empty token', ''],
  ])('rejects %s', (_label, nameHash) => {
    expect(NameHashMigrationUpdateSchema.safeParse(batch(nameHash)).success).toBe(false);
    expect(NameHashMigrationUpdateDto.schema.safeParse(batch(nameHash)).success).toBe(false);
  });

  it('rejects an empty item list', () => {
    expect(NameHashMigrationUpdateSchema.safeParse({ items: [] }).success).toBe(false);
  });

  it('rejects more than 500 items', () => {
    expect(NameHashMigrationUpdateSchema.safeParse(batch(token(), 501)).success).toBe(false);
  });

  it('accepts exactly 500 items', () => {
    expect(NameHashMigrationUpdateSchema.safeParse(batch(token(), 500)).success).toBe(true);
  });

  it('rejects an unknown item kind', () => {
    const payload = {
      items: [{ id: ulid(1), kind: 'directory', nameHash: token() }],
    };

    expect(NameHashMigrationUpdateSchema.safeParse(payload).success).toBe(false);
  });
});
