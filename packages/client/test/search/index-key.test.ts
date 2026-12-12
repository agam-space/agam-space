import { randomBytes } from '@agam-space/core';
import { clearKeys, deriveIndexKey, deriveNameHashKey } from '../../src/search/index-key';

describe('index-key', () => {
  const cmk = new Uint8Array(32).fill(11);

  it('derives a deterministic 32-byte index key', () => {
    const first = deriveIndexKey(cmk);
    const second = deriveIndexKey(cmk);

    expect(first).toBeInstanceOf(Uint8Array);
    expect(first.length).toBe(32);
    expect(first).toEqual(second);
  });

  it('derives a deterministic 32-byte name-hash key', () => {
    const first = deriveNameHashKey(cmk);
    const second = deriveNameHashKey(cmk);

    expect(first.length).toBe(32);
    expect(first).toEqual(second);
  });

  it('separates the index and name-hash contexts', () => {
    expect(deriveIndexKey(cmk)).not.toEqual(deriveNameHashKey(cmk));
  });

  it('depends on the CMK and is not the CMK itself', () => {
    const otherCmk = randomBytes(32);

    expect(deriveIndexKey(cmk)).not.toEqual(deriveIndexKey(otherCmk));
    expect(deriveIndexKey(cmk)).not.toEqual(cmk);
  });

  it('zeroes key material in place and tolerates nullish values', () => {
    const key = new Uint8Array([1, 2, 3, 4]);
    const otherKey = new Uint8Array([5, 6]);

    clearKeys(key, null, undefined, otherKey);

    expect(Array.from(key)).toEqual([0, 0, 0, 0]);
    expect(Array.from(otherKey)).toEqual([0, 0]);
  });
});
