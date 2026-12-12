import { blake3 } from '@noble/hashes/blake3.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { toBase64 } from './encoding';

export function blake3Hash(input: string | Uint8Array, length = 32): Uint8Array {
  const inputBytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  return blake3(inputBytes, { dkLen: length });
}

export function blake3HashWithEncoding(
  input: string | Uint8Array,
  output: 'hex' | 'base64' = 'hex'
): string {
  const hash = blake3Hash(input);

  if (output === 'hex') {
    return bytesToHex(hash);
  } else if (output === 'base64') {
    return toBase64(hash);
  } else {
    throw new Error('Unsupported output format. Use "hex" or "base64".');
  }
}

/**
 * Keyed BLAKE3 hash (MAC). The key must be exactly 32 bytes, as required by
 * BLAKE3's keyed mode.
 */
export function blake3KeyedHash(
  key: Uint8Array,
  input: string | Uint8Array,
  length = 32
): Uint8Array {
  if (key.length !== 32) {
    throw new Error('BLAKE3 keyed mode requires a 32-byte key');
  }

  const inputBytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  return blake3(inputBytes, { key, dkLen: length });
}

export function blake3KeyedHashWithEncoding(
  key: Uint8Array,
  input: string | Uint8Array,
  output: 'hex' | 'base64' = 'hex'
): string {
  const hash = blake3KeyedHash(key, input);

  if (output === 'hex') {
    return bytesToHex(hash);
  } else if (output === 'base64') {
    return toBase64(hash);
  } else {
    throw new Error('Unsupported output format. Use "hex" or "base64".');
  }
}
