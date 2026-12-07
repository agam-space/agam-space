import { getSodium, IdentityKeyManager } from '../src';
import { randomBytes } from 'crypto';

describe('post-quantum identity keys', () => {
  beforeAll(async () => {
    await getSodium();
  });

  it('should generate an ML-DSA-65 keypair from the identity seed', async () => {
    const seed = new Uint8Array(32).fill(7);
    const identityKeys = await IdentityKeyManager.generateIdentityKeys(seed);

    expect(identityKeys.pqSignKey.publicKey).toBeInstanceOf(Uint8Array);
    expect(identityKeys.pqSignKey.privateKey).toBeInstanceOf(Uint8Array);
    expect(identityKeys.pqSignKey.publicKey.length).toBe(1952);
    expect(identityKeys.pqSignKey.privateKey.length).toBe(4032);
  });

  it('should generate the same pq public key for the same seed', async () => {
    const seed = new Uint8Array(32).fill(9);
    const keys1 = await IdentityKeyManager.generateIdentityKeys(seed);
    const keys2 = await IdentityKeyManager.generateIdentityKeys(seed);

    expect(keys1.pqSignKey.publicKey).toEqual(keys2.pqSignKey.publicKey);
  });

  it('should generate a different pq public key for a different seed', async () => {
    const seed1 = new Uint8Array(32).fill(1);
    const seed2 = new Uint8Array(32).fill(2);
    const keys1 = await IdentityKeyManager.generateIdentityKeys(seed1);
    const keys2 = await IdentityKeyManager.generateIdentityKeys(seed2);

    expect(keys1.pqSignKey.publicKey).not.toEqual(keys2.pqSignKey.publicKey);
  });

  it('should sign and verify with the pq key', async () => {
    const seed = IdentityKeyManager.generateIdentitySeed();
    const identityKeys = await IdentityKeyManager.generateIdentityKeys(seed);
    const message = randomBytes(48);

    const signature = await IdentityKeyManager.signPq(message, identityKeys.pqSignKey.privateKey);

    await expect(
      IdentityKeyManager.verifyPq(message, signature, identityKeys.pqSignKey.publicKey)
    ).resolves.toBe(true);
  });

  it('should reject a tampered message', async () => {
    const seed = IdentityKeyManager.generateIdentitySeed();
    const identityKeys = await IdentityKeyManager.generateIdentityKeys(seed);
    const message = randomBytes(48);

    const signature = await IdentityKeyManager.signPq(message, identityKeys.pqSignKey.privateKey);
    const tampered = Uint8Array.from(message);
    tampered[0] ^= 0xff;

    await expect(
      IdentityKeyManager.verifyPq(tampered, signature, identityKeys.pqSignKey.publicKey)
    ).resolves.toBe(false);
  });

  it('should reject a tampered signature', async () => {
    const seed = IdentityKeyManager.generateIdentitySeed();
    const identityKeys = await IdentityKeyManager.generateIdentityKeys(seed);
    const message = randomBytes(48);

    const signature = await IdentityKeyManager.signPq(message, identityKeys.pqSignKey.privateKey);
    const tampered = Uint8Array.from(signature);
    tampered[0] ^= 0xff;

    await expect(
      IdentityKeyManager.verifyPq(message, tampered, identityKeys.pqSignKey.publicKey)
    ).resolves.toBe(false);
  });
});
