import { IdentityKeyManager } from './identity-key';
import { fromBase64, toBase64, toUtf8Bytes } from './utils/encoding';
import { blake3HashWithEncoding } from './utils/hasher';

function generateChallengeString(data: string, timestamp: number): string {
  return `${data}:${timestamp}`;
}

export async function generateCmkChallenge(
  payload: object,
  key: Uint8Array,
  signFunction?: (message: Uint8Array) => Promise<Uint8Array>,
  signPqFunction?: (message: Uint8Array) => Promise<Uint8Array>
): Promise<{
  timestamp: number;
  signature: string;
  pqSignature?: string;
}> {
  const timestamp = Date.now();

  const payloadHash = blake3HashWithEncoding(JSON.stringify(payload), 'base64');

  const challenge = toUtf8Bytes(generateChallengeString(payloadHash, timestamp));

  const signature = signFunction
    ? await signFunction(challenge)
    : await IdentityKeyManager.sign(challenge, key);

  const pqSignature = signPqFunction ? await signPqFunction(challenge) : undefined;

  return {
    timestamp,
    signature: toBase64(signature),
    ...(pqSignature ? { pqSignature: toBase64(pqSignature) } : {}),
  };
}

export async function verifyCmkChallenge(
  payload: object,
  signature: string,
  publicKey: string,
  timestamp: number,
  maxAgeMs: number,
  pqPublicKey?: string,
  pqSignature?: string
): Promise<void> {
  if (timestamp <= 0) {
    throw new Error('Invalid timestamp. Must be a positive integer.');
  }

  const age = Date.now() - timestamp;
  if (age > maxAgeMs) {
    throw new Error('Challenge timestamp too old. Please retry with current timestamp.');
  }

  if (age < -maxAgeMs) {
    throw new Error('Challenge timestamp too far in the future.');
  }

  let challenge: Uint8Array;

  try {
    challenge = toUtf8Bytes(
      generateChallengeString(blake3HashWithEncoding(JSON.stringify(payload), 'base64'), timestamp)
    );

    const isValid = await IdentityKeyManager.verify(
      challenge,
      fromBase64(signature),
      fromBase64(publicKey)
    );

    if (!isValid) {
      throw new Error('Validation failed');
    }
  } catch (err) {
    throw new Error(`Invalid signature. Cannot verify key possession`, { cause: err });
  }

  if (pqPublicKey) {
    if (!pqSignature) {
      throw new Error('Missing post-quantum signature. Required when a post-quantum key is used.');
    }

    const isPqValid = await IdentityKeyManager.verifyPq(
      challenge,
      fromBase64(pqSignature),
      fromBase64(pqPublicKey)
    );

    if (!isPqValid) {
      throw new Error('Invalid post-quantum signature. Cannot verify key possession');
    }
  }
}
