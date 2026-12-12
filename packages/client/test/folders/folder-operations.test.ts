import { randomBytes } from '@agam-space/core';
import { encryptFolderMetadata, renameFolder } from '../../src/folders/folder-operations';
import { decryptFolderMetadata } from '../../src/folders/folder-contents';
import { FolderEntry } from '../../src/content-tree/entities';
import { ICryptoKeyOperationsService } from '../../src/keys/crypto-key-operations-service';
import { KeyManager } from '../../src/keys/key-manager';
import { folderNameHashInput, nameHashService } from '../../src/keys/name-hash.service';
import { ClientRegistry } from '../../src/registry/client.registry';
import { deriveIndexKey } from '../../src/search/index-key';
import { readNameHint } from '../../src/search/name-hint';
import { FolderMetadata } from '@agam-space/shared-types';

jest.mock('../../src/api', () => ({
  ...jest.requireActual('../../src/api'),
  patchFolderApi: jest.fn(),
}));

jest.mock('../../src/search/name-hint', () => {
  const actual = jest.requireActual('../../src/search/name-hint');
  return { ...actual, buildNameHint: jest.fn(actual.buildNameHint) };
});

import { patchFolderApi } from '../../src/api';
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

describe('folder name hashing', () => {
  const cmk = new Uint8Array(32).fill(23);

  beforeEach(() => {
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(cmk));
  });

  afterEach(() => {
    nameHashService.clear();
    ClientRegistry.clear();
    jest.clearAllMocks();
  });

  it('returns a keyed v2 token', async () => {
    const token = await nameHashService.hashName(folderNameHashInput('Documents'));

    expect(token).toMatch(/^v2:[0-9a-f]{64}$/);
  });

  it('should be deterministic', async () => {
    await expect(nameHashService.hashName(folderNameHashInput('Photos'))).resolves.toBe(
      await nameHashService.hashName(folderNameHashInput('Photos'))
    );
  });

  it('should produce different hashes for different names', async () => {
    await expect(nameHashService.hashName(folderNameHashInput('Photos'))).resolves.not.toBe(
      await nameHashService.hashName(folderNameHashInput('Videos'))
    );
  });

  it('should trim whitespace and fold case like the legacy folder hash', async () => {
    await expect(nameHashService.hashName(folderNameHashInput('  Photos  '))).resolves.toBe(
      await nameHashService.hashName(folderNameHashInput('photos'))
    );
  });
});

describe('encryptFolderMetadata / decryptFolderMetadata round-trip', () => {
  const metadata: FolderMetadata = {
    name: 'My Secure Folder',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };

  it('should encrypt and decrypt metadata back to original', async () => {
    const key = randomBytes(32);

    const encrypted = await encryptFolderMetadata(metadata, key);
    const decrypted = await decryptFolderMetadata(encrypted, key);

    expect(decrypted.name).toBe(metadata.name);
    expect(decrypted.createdAt).toBe(metadata.createdAt);
  });

  it('should produce different ciphertext each time (random nonce)', async () => {
    const key = randomBytes(32);

    const enc1 = await encryptFolderMetadata(metadata, key);
    const enc2 = await encryptFolderMetadata(metadata, key);

    expect(enc1).not.toBe(enc2);
  });

  it('should fail to decrypt with wrong key', async () => {
    const key = randomBytes(32);
    const wrongKey = randomBytes(32);

    const encrypted = await encryptFolderMetadata(metadata, key);

    await expect(decryptFolderMetadata(encrypted, wrongKey)).rejects.toThrow();
  });

  it('should fail to decrypt tampered ciphertext', async () => {
    const key = randomBytes(32);
    const encrypted = await encryptFolderMetadata(metadata, key);

    // Corrupt the end of the base64 string
    const tampered = encrypted.slice(0, -8) + 'AAAAAAAA';

    await expect(decryptFolderMetadata(tampered, key)).rejects.toThrow();
  });
});

describe('renameFolder name hints', () => {
  const cmk = new Uint8Array(32).fill(11);
  let folderKey: Uint8Array;

  const folder: FolderEntry = {
    id: 'folder-1',
    name: 'Old',
    nameHash: 'old-hash',
    parentId: 'root',
    isFolder: true,
    metadata: {
      name: 'Old',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  };

  beforeEach(() => {
    folderKey = randomBytes(32);
    (patchFolderApi as jest.Mock).mockResolvedValue({ updatedAt: '2026-01-02T00:00:00.000Z' });

    const keyManager = new KeyManager();
    keyManager.setFolderKey(folder.id, folderKey);
    ClientRegistry.setKeyManager(keyManager);
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(cmk));
  });

  afterEach(() => {
    nameHashService.clear();
    ClientRegistry.clear();
    jest.clearAllMocks();
  });

  it('sends a hint that decrypts to the new name', async () => {
    await renameFolder(folder, 'Renamed');

    const [, updates] = (patchFolderApi as jest.Mock).mock.calls[0];
    expect(updates.nameHash).toMatch(/^v2:[0-9a-f]{64}$/);
    expect(updates.nameHash).toBe(await nameHashService.hashName(folderNameHashInput('Renamed')));
    await expect(readNameHint(updates.nameHint, deriveIndexKey(cmk))).resolves.toBe('Renamed');
  });

  it('rejects instead of falling back to the unkeyed hash when the CMK is missing', async () => {
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(null));

    await expect(renameFolder(folder, 'Renamed')).rejects.toThrow(
      /content master key is not available/
    );
    expect(patchFolderApi).not.toHaveBeenCalled();
  });

  it('still renames when hint building fails', async () => {
    (buildNameHint as jest.Mock).mockRejectedValueOnce(new Error('crypto worker crashed'));

    await expect(renameFolder(folder, 'Renamed')).resolves.toMatchObject({ name: 'Renamed' });

    const [, updates] = (patchFolderApi as jest.Mock).mock.calls[0];
    expect(updates.nameHash).toMatch(/^v2:[0-9a-f]{64}$/);
    expect(updates).not.toHaveProperty('nameHint');
  });
});
