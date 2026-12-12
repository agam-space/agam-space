import { randomBytes } from '@agam-space/core';
import { FolderManager } from '../../src/folders/folder-manager';
import { ICryptoKeyOperationsService } from '../../src/keys/crypto-key-operations-service';
import { ClientRegistry } from '../../src/registry/client.registry';
import { deriveIndexKey } from '../../src/search/index-key';
import { readNameHint } from '../../src/search/name-hint';

function makeCryptoService(cmk: Uint8Array | null): ICryptoKeyOperationsService {
  return {
    initKeys: jest.fn(),
    signWithIdentity: jest.fn(),
    clearAll: jest.fn(),
    isInitialized: jest.fn(() => cmk !== null),
    getCMK: jest.fn(async () => cmk),
    encryptAndEncodeWithCmk: jest.fn(),
    decodeAndDecryptWithCmk: jest.fn(),
    getIdentitySignPubKey: jest.fn(),
  };
}

describe('FolderManager.createFolder name hints', () => {
  const cmk = new Uint8Array(32).fill(13);
  let parentKey: Uint8Array;

  beforeEach(() => {
    parentKey = randomBytes(32);
  });

  afterEach(() => {
    ClientRegistry.clear();
  });

  it('sends a hint that decrypts to the folder name', async () => {
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(cmk));

    const folder = await new FolderManager().createFolder('Documents', parentKey);

    expect(folder.nameHint).toBeDefined();
    await expect(readNameHint(folder.nameHint!, deriveIndexKey(cmk))).resolves.toBe('Documents');
  });

  it('omits the hint when the crypto service has no CMK', async () => {
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(null));

    const folder = await new FolderManager().createFolder('Documents', parentKey);

    expect(folder).not.toHaveProperty('nameHint');
  });

  it('still creates the folder when hint building fails', async () => {
    ClientRegistry.setCryptoKeyOperationsService({
      ...makeCryptoService(cmk),
      getCMK: jest.fn(async () => {
        throw new Error('crypto worker crashed');
      }),
    });

    const folder = await new FolderManager().createFolder('Documents', parentKey);

    expect(folder.nameHash).toBeDefined();
    expect(folder).not.toHaveProperty('nameHint');
  });
});
