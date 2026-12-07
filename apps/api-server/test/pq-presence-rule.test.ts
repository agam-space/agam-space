import {
  IdentityKeyManager,
  fromBase64,
  generateCmkChallenge,
  getSodium,
  randomBytes,
  toBase64,
} from '@agam-space/core';

import { ChallengeVerificationService } from '../src/modules/user-key/challenge-verification.service';

describe('post-quantum challenge presence rule', () => {
  const service = new ChallengeVerificationService();

  let pqPublicKey: string;
  let classicPublicKey: string;
  let classicPrivateKey: Uint8Array;
  let pqPrivateKey: Uint8Array;

  beforeAll(async () => {
    await getSodium();
    const keys = await IdentityKeyManager.generateIdentityKeys(randomBytes(32));
    classicPublicKey = toBase64(keys.signKey.publicKey);
    classicPrivateKey = keys.signKey.privateKey;
    pqPublicKey = toBase64(keys.pqSignKey.publicKey);
    pqPrivateKey = keys.pqSignKey.privateKey;
  });

  async function makeChallenge(payload: object, withPq: boolean) {
    return generateCmkChallenge(
      payload,
      classicPrivateKey,
      undefined,
      withPq ? message => IdentityKeyManager.signPq(message, pqPrivateKey) : undefined
    );
  }

  it('accepts a classic signature accompanied by a valid post-quantum signature', async () => {
    const payload = { value: 'enrolled' };
    const challenge = await makeChallenge(payload, true);

    await expect(
      service.verifyChallengeAndSignature({
        ...challenge,
        payload,
        publicKey: classicPublicKey,
        pqPublicKey,
        pqSignature: challenge.pqSignature,
      })
    ).resolves.toBeUndefined();
  });

  it('rejects when a post-quantum key is present but its signature is missing', async () => {
    const payload = { value: 'missing-pq-signature' };
    const challenge = await makeChallenge(payload, false);

    await expect(
      service.verifyChallengeAndSignature({
        ...challenge,
        payload,
        publicKey: classicPublicKey,
        pqPublicKey,
        pqSignature: undefined,
      })
    ).rejects.toThrow(/post-quantum/i);
  });

  it('rejects when the post-quantum signature is tampered with', async () => {
    const payload = { value: 'tampered' };
    const challenge = await makeChallenge(payload, true);
    const pqSignatureBytes = fromBase64(challenge.pqSignature);
    pqSignatureBytes[pqSignatureBytes.length - 1] ^= 0xff;

    await expect(
      service.verifyChallengeAndSignature({
        ...challenge,
        payload,
        publicKey: classicPublicKey,
        pqPublicKey,
        pqSignature: toBase64(pqSignatureBytes),
      })
    ).rejects.toThrow(/post-quantum/i);
  });

  it('accepts a classic-only legacy account with no post-quantum key', async () => {
    const payload = { value: 'legacy' };
    const challenge = await makeChallenge(payload, false);

    await expect(
      service.verifyChallengeAndSignature({
        ...challenge,
        payload,
        publicKey: classicPublicKey,
        pqPublicKey: null,
        pqSignature: undefined,
      })
    ).resolves.toBeUndefined();
  });

  it('rejects a garbage post-quantum public key with a clean error, not a RangeError', async () => {
    const payload = { value: 'garbage-key' };
    const challenge = await makeChallenge(payload, true);

    const error = await service
      .verifyChallengeAndSignature({
        ...challenge,
        payload,
        publicKey: classicPublicKey,
        pqPublicKey: toBase64(randomBytes(10)),
        pqSignature: challenge.pqSignature,
      })
      .then(
        () => null,
        (err: unknown) => err
      );

    expect(error).not.toBeNull();
    expect(error).not.toBeInstanceOf(RangeError);
    expect((error as Error).message).toMatch(/post-quantum/i);
  });
});
