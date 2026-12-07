import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { EncryptedEnvelope } from './crypto/types';
import { randomBytes } from './crypto/random';
import { getSodium } from './utils/sodium-loader';
import { blake3Hash } from './utils/hasher';
import { toUtf8Bytes } from './utils/encoding';

const AEAD_INFO = 'agam-space-hybrid-seal-v1';
const ENVELOPE_VERSION = 2;
const X25519_PUBLIC_KEY_LENGTH = 32;
const MLKEM_CIPHERTEXT_LENGTH = 1088;
const NONCE_LENGTH = 24;

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const totalLength = arrays.reduce((sum, arr) => sum + arr.length, 0);
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const arr of arrays) {
    result.set(arr, offset);
    offset += arr.length;
  }
  return result;
}

function wipe(...arrays: Uint8Array[]): void {
  for (const arr of arrays) {
    arr.fill(0);
  }
}

function deriveSealKey(ssX: Uint8Array, sharedSecret: Uint8Array): Uint8Array {
  return blake3Hash(concatBytes(ssX, sharedSecret, toUtf8Bytes(AEAD_INFO)), 32);
}

export const HybridSeal = {
  /**
   * Seal data for a recipient holding both an X25519 and an ML-KEM-768 key.
   * The AEAD key is derived from both shared secrets, so opening requires both private keys.
   */
  async hybridSeal(
    data: Uint8Array,
    x25519PublicKey: Uint8Array,
    mlkemPublicKey: Uint8Array
  ): Promise<EncryptedEnvelope> {
    const sodium = await getSodium();

    const ephKeyPair = sodium.crypto_box_keypair();
    const ssX = sodium.crypto_scalarmult(ephKeyPair.privateKey, x25519PublicKey);

    const { cipherText: mlkemCipherText, sharedSecret } = ml_kem768.encapsulate(mlkemPublicKey);

    const key = deriveSealKey(ssX, sharedSecret);
    const nonce = randomBytes(NONCE_LENGTH);

    const aeadCiphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
      data,
      null,
      null,
      nonce,
      key
    );

    const envelope: EncryptedEnvelope = {
      v: ENVELOPE_VERSION,
      n: nonce,
      c: concatBytes(ephKeyPair.publicKey, mlkemCipherText, aeadCiphertext),
    };

    wipe(ephKeyPair.privateKey, ssX, key, sharedSecret);

    return envelope;
  },

  /**
   * Open a hybrid-sealed envelope using both the X25519 and the ML-KEM-768 private keys.
   */
  async hybridOpen(
    envelope: EncryptedEnvelope,
    x25519PrivateKey: Uint8Array,
    mlkemSecretKey: Uint8Array
  ): Promise<Uint8Array> {
    if (envelope.v !== ENVELOPE_VERSION) {
      throw new Error(`Unsupported hybrid seal envelope version: ${envelope.v}`);
    }

    const headerLength = X25519_PUBLIC_KEY_LENGTH + MLKEM_CIPHERTEXT_LENGTH;
    if (envelope.c.length < headerLength) {
      throw new Error('Invalid hybrid seal envelope: ciphertext too short');
    }

    const ephPublicKey = envelope.c.slice(0, X25519_PUBLIC_KEY_LENGTH);
    const mlkemCipherText = envelope.c.slice(
      X25519_PUBLIC_KEY_LENGTH,
      X25519_PUBLIC_KEY_LENGTH + MLKEM_CIPHERTEXT_LENGTH
    );
    const aeadCiphertext = envelope.c.slice(headerLength);

    const sodium = await getSodium();

    const ssX = sodium.crypto_scalarmult(x25519PrivateKey, ephPublicKey);
    const sharedSecret = ml_kem768.decapsulate(mlkemCipherText, mlkemSecretKey);

    const key = deriveSealKey(ssX, sharedSecret);

    const plaintext = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      aeadCiphertext,
      null,
      envelope.n,
      key
    );

    wipe(ssX, key, sharedSecret);

    return plaintext;
  },
};
