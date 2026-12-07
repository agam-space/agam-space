import { IdentityKeyManager, randomBytes } from '@agam-space/core';
import { CmkManager } from '../../src/keys/cmk-manager';
import { CryptoKeyOperationsService } from '../../src/keys/crypto-key-operations-service';

describe('CryptoKeyOperationsService post-quantum identity signing', () => {
  let service: CryptoKeyOperationsService;
  let cmk: Uint8Array;

  beforeEach(() => {
    service = new CryptoKeyOperationsService();
    cmk = randomBytes(32);
  });

  describe('initKeys with an identity seed', () => {
    let identitySeed: Uint8Array;
    let encIdentitySeed: string;

    beforeEach(async () => {
      const cmkManager = new CmkManager();
      identitySeed = IdentityKeyManager.generateIdentitySeed();
      encIdentitySeed = await cmkManager.encryptIdentitySeedWithCmk(identitySeed, cmk);

      await service.initKeys({ cmk, encIdentitySeed });
    });

    it('derives the post-quantum identity keypair deterministically from the seed', async () => {
      const expected = await IdentityKeyManager.generateIdentityKeys(identitySeed);

      expect(await service.getIdentityPqSignPubKey()).toEqual(expected.pqSignKey.publicKey);
    });

    it('produces a verifiable ML-DSA-65 signature', async () => {
      const message = new TextEncoder().encode('hello post-quantum world');

      const signature = await service.signWithIdentityPq(message);
      const pubKey = await service.getIdentityPqSignPubKey();

      expect(signature).toBeInstanceOf(Uint8Array);
      expect(signature.length).toBe(3309);
      expect(pubKey).not.toBeNull();
      expect(await IdentityKeyManager.verifyPq(message, signature, pubKey as Uint8Array)).toBe(
        true
      );
    });

    it('keeps the classic Ed25519 identity signing unchanged', async () => {
      const message = new TextEncoder().encode('hello classic world');

      const signature = await service.signWithIdentity(message);
      const pubKey = await service.getIdentitySignPubKey();

      expect(signature.length).toBe(64);
      expect(pubKey).not.toBeNull();
      expect(await IdentityKeyManager.verify(message, signature, pubKey as Uint8Array)).toBe(true);
    });
  });

  describe('initKeys without an identity seed (legacy path)', () => {
    beforeEach(async () => {
      await service.initKeys({ cmk });
    });

    it('has no post-quantum sign key', async () => {
      expect(await service.getIdentityPqSignPubKey()).toBeNull();
    });

    it('rejects post-quantum signing', async () => {
      await expect(service.signWithIdentityPq(new Uint8Array([1, 2, 3]))).rejects.toThrow(
        'Identity post-quantum sign key not available'
      );
    });
  });
});
