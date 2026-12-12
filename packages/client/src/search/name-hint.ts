import { fromUtf8Bytes, toUtf8Bytes } from '@agam-space/core';
import { decryptEnvelope, encryptEnvelope } from '../crypto/encryption';

const HINT_VERSION = 1;
const PADDING_BUCKET = 16;
const PADDING_BYTE = 0x20; // space; JSON.parse tolerates trailing whitespace

interface NameHintPayload {
  v: 1;
  n: string;
}

/**
 * Builds the encrypted `nameHint` stored next to a file/folder. The JSON
 * plaintext is padded with spaces to the next 16-byte bucket before
 * encryption, so the ciphertext length only reveals a coarse name length.
 */
export async function buildNameHint(name: string, indexKey: Uint8Array): Promise<string> {
  const plaintext = toUtf8Bytes(JSON.stringify({ v: HINT_VERSION, n: name }));
  const paddedLength = Math.ceil(plaintext.length / PADDING_BUCKET) * PADDING_BUCKET;
  const padded = new Uint8Array(paddedLength).fill(PADDING_BYTE);
  padded.set(plaintext);

  return encryptEnvelope(padded, indexKey);
}

/**
 * Decrypts and validates a `nameHint`. Throws a descriptive error for
 * tampered, truncated or otherwise invalid hints.
 */
export async function readNameHint(hint: string, indexKey: Uint8Array): Promise<string> {
  let plaintext: Uint8Array;
  try {
    plaintext = await decryptEnvelope(hint, indexKey);
  } catch (e) {
    throw new Error(`Invalid search name hint: ${e instanceof Error ? e.message : String(e)}`);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(fromUtf8Bytes(plaintext));
  } catch {
    throw new Error('Invalid search name hint: payload is not valid JSON');
  }

  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid search name hint: payload is not an object');
  }

  const { v, n } = payload as Partial<NameHintPayload>;
  if (v !== HINT_VERSION || typeof n !== 'string') {
    throw new Error('Invalid search name hint: unsupported payload version or missing name');
  }

  return n;
}
