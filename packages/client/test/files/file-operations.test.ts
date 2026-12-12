import { randomBytes } from '@agam-space/core';
import { encryptFileMetadata, hashFileName, renameFile } from '../../src/files/file-operations';
import { decryptFileMetadata } from '../../src/files/file-decrypt';
import { FileEntry } from '../../src/content-tree/entities';
import { ICryptoKeyOperationsService } from '../../src/keys/crypto-key-operations-service';
import { KeyManager } from '../../src/keys/key-manager';
import { ClientRegistry } from '../../src/registry/client.registry';
import { deriveIndexKey } from '../../src/search/index-key';
import { readNameHint } from '../../src/search/name-hint';
import { UserFileMetadata } from '@agam-space/shared-types';

jest.mock('../../src/api', () => ({
  ...jest.requireActual('../../src/api'),
  updateFileApi: jest.fn(),
}));

import { updateFileApi } from '../../src/api';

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

describe('hashFileName', () => {
  it('should return a hex string', () => {
    const hash = hashFileName('report.pdf');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('should be deterministic', () => {
    expect(hashFileName('photo.jpg')).toBe(hashFileName('photo.jpg'));
  });

  it('should produce different hashes for different names', () => {
    expect(hashFileName('a.txt')).not.toBe(hashFileName('b.txt'));
  });

  it('should trim whitespace before hashing', () => {
    expect(hashFileName('  report.pdf  ')).toBe(hashFileName('report.pdf'));
  });
});

describe('encryptFileMetadata / decryptFileMetadata round-trip', () => {
  const metadata: UserFileMetadata = {
    name: 'confidential.pdf',
    mimeType: 'application/pdf',
    size: 204800,
  };

  it('should encrypt and decrypt metadata back to original', async () => {
    const key = randomBytes(32);

    const encrypted = await encryptFileMetadata(metadata, key);
    const decrypted = await decryptFileMetadata(encrypted, key);

    expect(decrypted.name).toBe(metadata.name);
    expect(decrypted.mimeType).toBe(metadata.mimeType);
  });

  it('should produce different ciphertext on each call (random nonce)', async () => {
    const key = randomBytes(32);

    const enc1 = await encryptFileMetadata(metadata, key);
    const enc2 = await encryptFileMetadata(metadata, key);

    expect(enc1).not.toBe(enc2);
  });

  it('should fail to decrypt with wrong key', async () => {
    const key = randomBytes(32);
    const wrongKey = randomBytes(32);

    const encrypted = await encryptFileMetadata(metadata, key);

    await expect(decryptFileMetadata(encrypted, wrongKey)).rejects.toThrow();
  });

  it('should fail to decrypt tampered ciphertext', async () => {
    const key = randomBytes(32);
    const encrypted = await encryptFileMetadata(metadata, key);

    const tampered = encrypted.slice(0, -8) + 'AAAAAAAA';

    await expect(decryptFileMetadata(tampered, key)).rejects.toThrow();
  });
});

describe('renameFile name hints', () => {
  const cmk = new Uint8Array(32).fill(9);
  let fileKey: Uint8Array;

  const file: FileEntry = {
    id: 'file-1',
    name: 'old.pdf',
    nameHash: 'old-hash',
    size: 3,
    mime: 'application/pdf',
    parentId: 'root',
    isFolder: false,
    chunkCount: 1,
    metadata: {
      name: 'old.pdf',
      size: 3,
      mimeType: 'application/pdf',
    },
  };

  beforeEach(() => {
    fileKey = randomBytes(32);
    (updateFileApi as jest.Mock).mockResolvedValue({ updatedAt: '2026-01-02T00:00:00.000Z' });

    const keyManager = new KeyManager();
    keyManager.setFileKey(file.id, fileKey);
    ClientRegistry.setKeyManager(keyManager);
  });

  afterEach(() => {
    ClientRegistry.clear();
    jest.clearAllMocks();
  });

  it('sends a hint that decrypts to the new name', async () => {
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(cmk));

    await renameFile(file, 'renamed.pdf');

    const [, updates] = (updateFileApi as jest.Mock).mock.calls[0];
    expect(updates.nameHash).toBe(hashFileName('renamed.pdf'));
    await expect(readNameHint(updates.nameHint, deriveIndexKey(cmk))).resolves.toBe('renamed.pdf');
  });

  it('omits the hint when the crypto service has no CMK', async () => {
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(null));

    await renameFile(file, 'renamed.pdf');

    const [, updates] = (updateFileApi as jest.Mock).mock.calls[0];
    expect(updates).not.toHaveProperty('nameHint');
  });

  it('still renames when hint building fails', async () => {
    ClientRegistry.setCryptoKeyOperationsService({
      ...makeCryptoService(cmk),
      getCMK: jest.fn(async () => {
        throw new Error('crypto worker crashed');
      }),
    });

    await expect(renameFile(file, 'renamed.pdf')).resolves.toMatchObject({
      name: 'renamed.pdf',
    });

    const [, updates] = (updateFileApi as jest.Mock).mock.calls[0];
    expect(updates).not.toHaveProperty('nameHint');
  });
});
