import { generateCmkChallenge, IdentityKeyManager, verifyCmkChallenge } from '../src';
import { getSodium, toBase64 } from '../src';

describe('post-quantum cmk challenge', () => {
  beforeAll(async () => {
    await getSodium();
  });

  async function setup() {
    const seed = IdentityKeyManager.generateIdentitySeed();
    const identityKeys = await IdentityKeyManager.generateIdentityKeys(seed);
    const payload = { userId: 'test-user' };

    const challenge = await generateCmkChallenge(
      payload,
      identityKeys.signKey.privateKey,
      message => IdentityKeyManager.sign(message, identityKeys.signKey.privateKey),
      message => IdentityKeyManager.signPq(message, identityKeys.pqSignKey.privateKey)
    );

    return {
      payload,
      identityKeys,
      challenge,
      signPublicKey: toBase64(identityKeys.signKey.publicKey),
      pqPublicKey: toBase64(identityKeys.pqSignKey.publicKey),
    };
  }

  it('should include both signatures when a pq sign function is provided', async () => {
    const { challenge } = await setup();

    expect(challenge.signature).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    expect(challenge.pqSignature).toBeDefined();
    expect(challenge.pqSignature).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
  });

  it('should verify both signatures', async () => {
    const { payload, challenge, signPublicKey, pqPublicKey } = await setup();

    await expect(
      verifyCmkChallenge(
        payload,
        challenge.signature,
        signPublicKey,
        challenge.timestamp,
        30000,
        pqPublicKey,
        challenge.pqSignature
      )
    ).resolves.toBeUndefined();
  });

  it('should throw when the pq public key is given without a pq signature', async () => {
    const { payload, challenge, signPublicKey, pqPublicKey } = await setup();

    await expect(
      verifyCmkChallenge(
        payload,
        challenge.signature,
        signPublicKey,
        challenge.timestamp,
        30000,
        pqPublicKey
      )
    ).rejects.toThrow('Missing post-quantum signature');
  });

  it('should throw for a tampered pq signature', async () => {
    const { payload, challenge, signPublicKey, pqPublicKey } = await setup();

    const tampered = Uint8Array.from(Buffer.from(challenge.pqSignature!, 'base64'));
    tampered[0] ^= 0xff;

    await expect(
      verifyCmkChallenge(
        payload,
        challenge.signature,
        signPublicKey,
        challenge.timestamp,
        30000,
        pqPublicKey,
        toBase64(tampered)
      )
    ).rejects.toThrow();
  });

  it('should verify with the classic signature only when no pq key is provided', async () => {
    const { payload, challenge, signPublicKey } = await setup();

    await expect(
      verifyCmkChallenge(payload, challenge.signature, signPublicKey, challenge.timestamp, 30000)
    ).resolves.toBeUndefined();
  });

  it('should still generate a classic-only challenge without a pq sign function', async () => {
    const seed = IdentityKeyManager.generateIdentitySeed();
    const identityKeys = await IdentityKeyManager.generateIdentityKeys(seed);
    const payload = { userId: 'test-user' };
    const challenge = await generateCmkChallenge(payload, identityKeys.signKey.privateKey);

    expect(challenge.pqSignature).toBeUndefined();
  });
});
