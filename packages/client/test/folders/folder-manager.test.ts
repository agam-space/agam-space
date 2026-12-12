import { randomBytes } from '@agam-space/core';
import { FolderManager } from '../../src/folders/folder-manager';
import { ICryptoKeyOperationsService } from '../../src/keys/crypto-key-operations-service';
import { nameHashService } from '../../src/keys/name-hash.service';
import { ClientRegistry } from '../../src/registry/client.registry';
import { deriveIndexKey } from '../../src/search/index-key';
import { readNameHint } from '../../src/search/name-hint';

jest.mock('../../src/search/name-hint', () => {
  const actual = jest.requireActual('../../src/search/name-hint');
  return { ...actual, buildNameHint: jest.fn(actual.buildNameHint) };
});

import { buildNameHint } from '../../src/search/name-hint';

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
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(cmk));
  });

  afterEach(() => {
    nameHashService.clear();
    ClientRegistry.clear();
    jest.clearAllMocks();
  });

  it('sends a hint that decrypts to the folder name', async () => {
    const folder = await new FolderManager().createFolder('Documents', parentKey);

    expect(folder.nameHint).toBeDefined();
    await expect(readNameHint(folder.nameHint!, deriveIndexKey(cmk))).resolves.toBe('Documents');
  });

  it('sends the keyed v2 token, folded to lower case like the legacy folder hash', async () => {
    const folder = await new FolderManager().createFolder(' Documents ', parentKey);

    expect(folder.nameHash).toMatch(/^v2:[0-9a-f]{64}$/);
    expect(folder.nameHash).toBe(await nameHashService.hashName('documents'));
    expect((await new FolderManager().createFolder('DOCUMENTS', parentKey)).nameHash).toBe(
      folder.nameHash
    );
  });

  it('rejects instead of falling back to the unkeyed hash when the CMK is missing', async () => {
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(null));

    await expect(new FolderManager().createFolder('Documents', parentKey)).rejects.toThrow(
      /content master key is not available/
    );
  });

  it('still creates the folder when hint building fails', async () => {
    (buildNameHint as jest.Mock).mockRejectedValueOnce(new Error('crypto worker crashed'));

    const folder = await new FolderManager().createFolder('Documents', parentKey);

    expect(folder.nameHash).toMatch(/^v2:[0-9a-f]{64}$/);
    expect(folder).not.toHaveProperty('nameHint');
  });
});
