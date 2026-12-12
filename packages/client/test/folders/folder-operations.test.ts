import { randomBytes } from '@agam-space/core';
import {
  encryptFolderMetadata,
  hashFolderName,
  renameFolder,
} from '../../src/folders/folder-operations';
import { decryptFolderMetadata } from '../../src/folders/folder-contents';
import { FolderEntry } from '../../src/content-tree/entities';
import { ICryptoKeyOperationsService } from '../../src/keys/crypto-key-operations-service';
import { KeyManager } from '../../src/keys/key-manager';
import { ClientRegistry } from '../../src/registry/client.registry';
import { deriveIndexKey } from '../../src/search/index-key';
import { readNameHint } from '../../src/search/name-hint';
import { FolderMetadata } from '@agam-space/shared-types';

jest.mock('../../src/api', () => ({
  ...jest.requireActual('../../src/api'),
  patchFolderApi: jest.fn(),
}));

import { patchFolderApi } from '../../src/api';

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

describe('hashFolderName', () => {
  it('should return a hex string', () => {
    const hash = hashFolderName('Documents');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('should be deterministic', () => {
    expect(hashFolderName('Photos')).toBe(hashFolderName('Photos'));
  });

  it('should produce different hashes for different names', () => {
    expect(hashFolderName('Photos')).not.toBe(hashFolderName('Videos'));
  });

  it('should trim whitespace before hashing', () => {
    expect(hashFolderName('  Photos  ')).toBe(hashFolderName('Photos'));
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
  });

  afterEach(() => {
    ClientRegistry.clear();
    jest.clearAllMocks();
  });

  it('sends a hint that decrypts to the new name', async () => {
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(cmk));

    await renameFolder(folder, 'Renamed');

    const [, updates] = (patchFolderApi as jest.Mock).mock.calls[0];
    expect(updates.nameHash).toBe(hashFolderName('Renamed'));
    await expect(readNameHint(updates.nameHint, deriveIndexKey(cmk))).resolves.toBe('Renamed');
  });

  it('omits the hint when the crypto service has no CMK', async () => {
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(null));

    await renameFolder(folder, 'Renamed');

    const [, updates] = (patchFolderApi as jest.Mock).mock.calls[0];
    expect(updates).not.toHaveProperty('nameHint');
  });

  it('still renames when hint building fails', async () => {
    ClientRegistry.setCryptoKeyOperationsService({
      ...makeCryptoService(cmk),
      getCMK: jest.fn(async () => {
        throw new Error('crypto worker crashed');
      }),
    });

    await expect(renameFolder(folder, 'Renamed')).resolves.toMatchObject({ name: 'Renamed' });

    const [, updates] = (patchFolderApi as jest.Mock).mock.calls[0];
    expect(updates).not.toHaveProperty('nameHint');
  });
});
