import { EncryptedEnvelopeCodec } from '@agam-space/core';
import { EncryptionRegistry } from '../crypto/encryption-strategy';

/**
 * Encrypt raw thumbnail bytes and serialize the envelope to the TLV format
 * transmitted to the API.
 */
export async function encryptThumbnail(data: Uint8Array, fileKey: Uint8Array): Promise<Uint8Array> {
  const envelope = await EncryptionRegistry.get().encrypt(data, fileKey);
  return EncryptedEnvelopeCodec.serializeToTLV(envelope);
}

/**
 * Deserialize a TLV-encoded thumbnail envelope and decrypt it back to raw bytes.
 */
export async function decryptThumbnail(data: Uint8Array, fileKey: Uint8Array): Promise<Uint8Array> {
  const envelope = EncryptedEnvelopeCodec.deserializeFromTLV(data);
  return EncryptionRegistry.get().decrypt(envelope, fileKey);
}
