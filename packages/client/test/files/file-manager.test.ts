import { FileManager } from '../../src/files/file-manager';
import { decryptFileMetadata } from '../../src/files/file-decrypt';
import { blake3HashWithEncoding } from '@agam-space/core';
import { ICryptoKeyOperationsService } from '../../src/keys/crypto-key-operations-service';
import { KeyManager } from '../../src/keys/key-manager';
import { nameHashService } from '../../src/keys/name-hash.service';
import { ClientRegistry } from '../../src/registry/client.registry';
import { UserFileMetadata } from '@agam-space/shared-types';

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

const TOKEN_PATTERN = /^v2:[0-9a-f]{64}$/;

describe('FileManager.prepareNewFileUpload nameHash', () => {
  const cmk = new Uint8Array(32).fill(29);

  const metadata: UserFileMetadata = {
    name: 'report.pdf',
    mimeType: 'application/pdf',
    size: 1024,
  };

  beforeEach(() => {
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(cmk));
  });

  afterEach(() => {
    nameHashService.clear();
    ClientRegistry.clear();
    jest.clearAllMocks();
  });

  it('sends the keyed v2 token instead of the legacy hash', async () => {
    const request = await new FileManager().prepareNewFileUpload(metadata, null);

    expect(request.nameHash).toMatch(TOKEN_PATTERN);
    expect(request.nameHash).toBe(await nameHashService.hashName(metadata.name));
    const legacyHash = blake3HashWithEncoding(metadata.name.trim(), 'hex');
    expect(request.nameHash).not.toBe(legacyHash);
    expect(request.nameHash).not.toContain(legacyHash);
  });

  it('trims the name before hashing', async () => {
    const manager = new FileManager();

    const padded = await manager.prepareNewFileUpload(
      { ...metadata, name: '  report.pdf  ' },
      null
    );
    const exact = await manager.prepareNewFileUpload(metadata, null);

    expect(padded.nameHash).toBe(exact.nameHash);
  });

  it('encrypts metadata that the returned file key decrypts', async () => {
    const request = await new FileManager().prepareNewFileUpload(metadata, null);

    await expect(
      decryptFileMetadata(request.metadataEncrypted, request.fileKey)
    ).resolves.toMatchObject({ name: 'report.pdf' });
  });

  it('rejects instead of falling back to the unkeyed hash when the CMK is missing', async () => {
    ClientRegistry.setCryptoKeyOperationsService(makeCryptoService(null));

    // A cached parent folder key lets the upload reach hashing with no CMK.
    const keyManager = new KeyManager();
    keyManager.setFolderKey('parent-1', new Uint8Array(32).fill(3));
    ClientRegistry.setKeyManager(keyManager);

    await expect(new FileManager().prepareNewFileUpload(metadata, 'parent-1')).rejects.toThrow(
      /content master key is not available/
    );
  });
});
