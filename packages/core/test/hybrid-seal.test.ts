import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { DeviceKeyManager, getSodium, HybridSeal } from '../src';
import { randomBytes } from 'crypto';

describe('HybridSeal', () => {
  beforeAll(async () => {
    await getSodium();
  });

  it('should seal and open a payload with both key types', async () => {
    const x25519Keys = await DeviceKeyManager.generateDeviceKeyPair();
    const mlkemKeys = ml_kem768.keygen();
    const payload = randomBytes(32);

    const envelope = await HybridSeal.hybridSeal(
      payload,
      x25519Keys.publicKey,
      mlkemKeys.publicKey
    );

    expect(envelope.v).toBe(2);
    expect(envelope.n.length).toBe(24);
    expect(envelope.c.length).toBe(32 + 1088 + payload.length + 16);

    const opened = await HybridSeal.hybridOpen(
      envelope,
      x25519Keys.privateKey,
      mlkemKeys.secretKey
    );

    expect(opened).toEqual(payload);
  });

  it('should fail to open with a different ml-kem secret key', async () => {
    const x25519Keys = await DeviceKeyManager.generateDeviceKeyPair();
    const mlkemKeys = ml_kem768.keygen();
    const otherMlkemKeys = ml_kem768.keygen();
    const payload = randomBytes(32);

    const envelope = await HybridSeal.hybridSeal(
      payload,
      x25519Keys.publicKey,
      mlkemKeys.publicKey
    );

    await expect(
      HybridSeal.hybridOpen(envelope, x25519Keys.privateKey, otherMlkemKeys.secretKey)
    ).rejects.toThrow();
  });

  it('should fail to open with a different x25519 private key', async () => {
    const x25519Keys = await DeviceKeyManager.generateDeviceKeyPair();
    const otherX25519Keys = await DeviceKeyManager.generateDeviceKeyPair();
    const mlkemKeys = ml_kem768.keygen();
    const payload = randomBytes(32);

    const envelope = await HybridSeal.hybridSeal(
      payload,
      x25519Keys.publicKey,
      mlkemKeys.publicKey
    );

    await expect(
      HybridSeal.hybridOpen(envelope, otherX25519Keys.privateKey, mlkemKeys.secretKey)
    ).rejects.toThrow();
  });

  it('should reject an envelope with an unsupported version', async () => {
    const x25519Keys = await DeviceKeyManager.generateDeviceKeyPair();
    const mlkemKeys = ml_kem768.keygen();
    const payload = randomBytes(32);

    const envelope = await HybridSeal.hybridSeal(
      payload,
      x25519Keys.publicKey,
      mlkemKeys.publicKey
    );

    await expect(
      HybridSeal.hybridOpen({ ...envelope, v: 1 }, x25519Keys.privateKey, mlkemKeys.secretKey)
    ).rejects.toThrow('Unsupported hybrid seal envelope version: 1');
  });
});
