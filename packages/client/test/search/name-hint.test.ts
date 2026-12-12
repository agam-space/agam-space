import { buildNameHint, readNameHint } from '../../src/search/name-hint';

function ciphertextLength(hint: string): number {
  return Buffer.from(hint, 'base64').length;
}

describe('name-hint', () => {
  const indexKey = new Uint8Array(32).fill(1);
  const otherKey = new Uint8Array(32).fill(2);

  it.each([
    'report.pdf',
    'Café — Über.txt',
    '  ',
    '',
    'фото 2025',
    'a'.repeat(255),
    'emoji 🗂️ folder',
  ])('round-trips %p', async name => {
    const hint = await buildNameHint(name, indexKey);

    await expect(readNameHint(hint, indexKey)).resolves.toBe(name);
  });

  it('keeps ciphertext length within the same 16-byte bucket', async () => {
    const first = await buildNameHint('a', indexKey);
    const second = await buildNameHint('ab', indexKey);
    const third = await buildNameHint('a'.repeat(40), indexKey);

    expect(ciphertextLength(first)).toBe(ciphertextLength(second));
    expect(ciphertextLength(third)).toBeGreaterThan(ciphertextLength(second));
  });

  it('rejects a hint encrypted with a different key', async () => {
    const hint = await buildNameHint('report.pdf', indexKey);

    await expect(readNameHint(hint, otherKey)).rejects.toThrow('Invalid search name hint');
  });

  it('rejects tampered ciphertext', async () => {
    const hint = await buildNameHint('report.pdf', indexKey);
    const raw = Buffer.from(hint, 'base64');
    raw[raw.length - 1] ^= 0xff;

    await expect(readNameHint(raw.toString('base64'), indexKey)).rejects.toThrow(
      'Invalid search name hint'
    );
  });

  it('rejects malformed envelope strings', async () => {
    await expect(readNameHint('not-a-valid-envelope', indexKey)).rejects.toThrow(
      'Invalid search name hint'
    );
  });
});
