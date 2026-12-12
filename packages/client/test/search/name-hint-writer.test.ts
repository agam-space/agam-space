import { ICryptoKeyOperationsService } from '../../src/keys/crypto-key-operations-service';
import { ClientRegistry } from '../../src/registry/client.registry';
import { deriveIndexKey } from '../../src/search/index-key';
import { readNameHint } from '../../src/search/name-hint';
import { buildNameHintForName } from '../../src/search/name-hint-writer';

function makeCryptoService(getCMK: () => Promise<Uint8Array | null>): ICryptoKeyOperationsService {
  return {
    initKeys: jest.fn(),
    signWithIdentity: jest.fn(),
    clearAll: jest.fn(),
    isInitialized: jest.fn(),
    getCMK: jest.fn(getCMK),
    encryptAndEncodeWithCmk: jest.fn(),
    decodeAndDecryptWithCmk: jest.fn(),
    getIdentitySignPubKey: jest.fn(),
  };
}

describe('buildNameHintForName', () => {
  const cmk = new Uint8Array(32).fill(5);

  afterEach(() => {
    ClientRegistry.clear();
  });

  it('builds a hint that decrypts back to the name with the derived index key', async () => {
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(async () => cmk));

    const hint = await buildNameHintForName('quarterly report.pdf');

    expect(hint).toBeDefined();
    await expect(readNameHint(hint!, deriveIndexKey(cmk))).resolves.toBe('quarterly report.pdf');
  });

  it('returns undefined when the crypto service has no CMK', async () => {
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(async () => null));

    await expect(buildNameHintForName('report.pdf')).resolves.toBeUndefined();
  });

  it('returns undefined when the crypto service throws', async () => {
    ClientRegistry.setCryptoKeyOperationsService(
      makeCryptoService(async () => {
        throw new Error('worker unavailable');
      })
    );

    await expect(buildNameHintForName('report.pdf')).resolves.toBeUndefined();
  });

  it('returns undefined when no crypto service is registered', async () => {
    ClientRegistry.clear();

    await expect(buildNameHintForName('report.pdf')).resolves.toBeUndefined();
  });

  it('returns undefined for a missing name', async () => {
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(async () => cmk));

    await expect(buildNameHintForName(undefined)).resolves.toBeUndefined();
    await expect(buildNameHintForName('')).resolves.toBeUndefined();
  });
});
