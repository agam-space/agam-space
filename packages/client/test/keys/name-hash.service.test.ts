import { blake3HashWithEncoding, blake3KeyedHashWithEncoding, randomBytes } from '@agam-space/core';
import {
  folderNameHashInput,
  NameHashService,
  nameHashService,
} from '../../src/keys/name-hash.service';
import { ICryptoKeyOperationsService } from '../../src/keys/crypto-key-operations-service';
import { ClientRegistry } from '../../src/registry/client.registry';
import { deriveNameHashKey } from '../../src/search/index-key';

function makeCryptoService(
  cmk: Uint8Array | null,
  getCMK: jest.Mock = jest.fn(async () => cmk)
): ICryptoKeyOperationsService {
  return {
    initKeys: jest.fn(),
    signWithIdentity: jest.fn(),
    clearAll: jest.fn(),
    isInitialized: jest.fn(() => cmk !== null),
    getCMK,
    encryptAndEncodeWithCmk: jest.fn(),
    decodeAndDecryptWithCmk: jest.fn(),
    getIdentitySignPubKey: jest.fn(),
  };
}

const TOKEN_PATTERN = /^v2:[0-9a-f]{64}$/;

describe('NameHashService', () => {
  const cmk = new Uint8Array(32).fill(21);
  let service: NameHashService;
  let getCMK: jest.Mock;

  beforeEach(() => {
    service = new NameHashService();
    getCMK = jest.fn(async () => cmk);
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(cmk, getCMK));
  });

  afterEach(() => {
    service.clear();
    ClientRegistry.clear();
  });

  it('returns a versioned 64-hex token', async () => {
    const token = await service.hashName('report.pdf');

    expect(token).toMatch(TOKEN_PATTERN);
    expect(token.length).toBeLessThanOrEqual(100);
    expect(service.isCurrent(token)).toBe(true);
  });

  it('is deterministic across calls', async () => {
    await expect(service.hashName('photo.jpg')).resolves.toBe(await service.hashName('photo.jpg'));
  });

  it('uses the keyed derivation, not the unkeyed legacy hash', async () => {
    const name = 'secret-plan.docx';
    const token = await service.hashName(name);
    const key = deriveNameHashKey(cmk);

    expect(token).toBe(`v2:${blake3KeyedHashWithEncoding(key, name, 'hex')}`);
    const legacyHash = blake3HashWithEncoding(name.trim(), 'hex');
    expect(token).not.toBe(`v2:${legacyHash}`);
    expect(token.slice(3)).not.toBe(legacyHash);
    expect(token).not.toContain(legacyHash);
  });

  it('differs for different CMKs', async () => {
    const tokenA = await service.hashName('resume.docx');
    service.clear();

    const otherCMK = randomBytes(32);
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(otherCMK));
    const tokenB = await service.hashName('resume.docx');

    expect(tokenA).not.toBe(tokenB);
    expect(tokenA).toMatch(TOKEN_PATTERN);
    expect(tokenB).toMatch(TOKEN_PATTERN);
  });

  it('produces different tokens for different names', async () => {
    await expect(service.hashName('a.txt')).resolves.not.toBe(await service.hashName('b.txt'));
  });

  it('trims surrounding whitespace like the legacy hash', async () => {
    await expect(service.hashName('  report.pdf  ')).resolves.toBe(
      await service.hashName('report.pdf')
    );
  });

  it('does not fold case for file names', async () => {
    await expect(service.hashName('Report.pdf')).resolves.not.toBe(
      await service.hashName('report.pdf')
    );
  });

  it('folds case only through folderNameHashInput', async () => {
    await expect(service.hashName(folderNameHashInput(' Photos '))).resolves.toBe(
      await service.hashName('photos')
    );
    await expect(service.hashName(folderNameHashInput('Photos'))).resolves.toBe(
      await service.hashName(folderNameHashInput('PHOTOS'))
    );
  });

  it('matches the synchronous helper for the same key', async () => {
    const key = await service.ensureKey();

    expect(await service.hashName('shared.txt')).toBe(service.hashNameWithKey('shared.txt', key));
    expect(service.hashNameWithKey('  shared.txt  ', key)).toBe(
      service.hashNameWithKey('shared.txt', key)
    );
  });

  it('rejects a key that is not 32 bytes', () => {
    expect(() => service.hashNameWithKey('a.txt', new Uint8Array(16))).toThrow(
      'Name hash key must be 32 bytes'
    );
  });

  it('throws a clear error when the CMK is unavailable', async () => {
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(null));

    await expect(service.hashName('a.txt')).rejects.toThrow(/content master key is not available/);
    await expect(service.ensureKey()).rejects.toThrow(/Unlock before creating or renaming/);
  });

  it('throws when no crypto service is registered at all', async () => {
    ClientRegistry.clear();

    await expect(service.hashName('a.txt')).rejects.toThrow(/not initialized/);
  });

  it('derives the key once and reuses it across calls', async () => {
    const first = await service.ensureKey();
    const second = await service.ensureKey();

    expect(first).toBe(second);
    expect(getCMK).toHaveBeenCalledTimes(1);

    await service.hashName('a.txt');
    await service.hashName('b.txt');
    expect(getCMK).toHaveBeenCalledTimes(1);
  });

  it('zeroes the cached key and re-derives after clear', async () => {
    const key = await service.ensureKey();
    const token = await service.hashName('a.txt');

    service.clear();

    expect(Array.from(key)).toEqual(new Array(32).fill(0));

    await expect(service.hashName('a.txt')).resolves.toBe(token);
    expect(getCMK).toHaveBeenCalledTimes(2);
    expect(await service.ensureKey()).not.toBe(key);
  });

  it('does not let a derivation that raced a clear repopulate the cache', async () => {
    let releaseCMK: (cmk: Uint8Array) => void = () => {};
    const pendingCMK = new Promise<Uint8Array>(resolve => {
      releaseCMK = resolve;
    });
    const slowService = new NameHashService();
    ClientRegistry.setCryptoKeyOperationsService(
      makeCryptoService(
        cmk,
        jest.fn(() => pendingCMK)
      )
    );

    const hashing = slowService.hashName('a.txt');
    slowService.clear();
    releaseCMK(cmk);
    await hashing;

    // The key computed before the clear is returned to that caller but is not
    // cached, so the next call asks for the CMK again.
    const getCMKSpy = ClientRegistry.getCryptoKeyOperationsService().getCMK as jest.Mock;
    const callsBefore = getCMKSpy.mock.calls.length;
    await slowService.ensureKey();
    expect(getCMKSpy.mock.calls.length).toBe(callsBefore + 1);
  });
});

describe('nameHashService singleton', () => {
  afterEach(() => {
    nameHashService.clear();
    ClientRegistry.clear();
  });

  it('is exported for write paths and produces v2 tokens', async () => {
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(new Uint8Array(32).fill(7)));

    await expect(nameHashService.hashName('shared')).resolves.toMatch(TOKEN_PATTERN);
  });
});

describe('folder name input', () => {
  it('keeps folder uniqueness case-insensitive', () => {
    expect(folderNameHashInput('Photos')).toBe(folderNameHashInput('photos'));
    expect(folderNameHashInput(' Photos ')).toBe('photos');
  });
});
