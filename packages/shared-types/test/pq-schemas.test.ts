import { randomBytes } from 'crypto';

import {
  E2eeChallengeSchema,
  EnrollPqIdentityRequestSchema,
  PqDeviceRewrapRequestSchema,
  TrustedDeviceSchema,
  UserKeysSchema,
  UserKeysSetupSchema,
} from '../src';

const toBase64 = (bytes: number) => randomBytes(bytes).toString('base64');

const ML_DSA_65_PUBLIC_KEY = toBase64(1952);
const ML_DSA_65_SIGNATURE = toBase64(3309);
const ML_KEM_768_PUBLIC_KEY = toBase64(1184);
const HYBRID_SEALED_CMK = toBase64(1168);

const kdfMetadata = {
  version: '1',
  type: 'argon2id',
  salt: toBase64(16),
  params: { iterations: 3, memory: 65536, hashLength: 32 },
};

const userKeysBase = {
  userId: '01J9Z8XK2M4N6P8R0T2V4W6Y8A',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  kdfMetadata,
  encryptionVersion: '1',
  encCmkWithPassword: toBase64(60),
  encCmkWithRecovery: toBase64(60),
  encRecoveryWithCmk: toBase64(60),
  identityPublicKey: toBase64(32),
  encIdentitySeed: toBase64(80),
  identityEncPubKey: toBase64(32),
  identityFingerprint: 'able-baker-charlie-dog',
};

const userKeysSetupBase = {
  kdfMetadata,
  encryptionVersion: '1',
  encCmkWithPassword: toBase64(60),
  encCmkWithRecovery: toBase64(60),
  encRecoveryWithCmk: toBase64(60),
  identityPublicKey: toBase64(32),
  encIdentitySeed: toBase64(80),
  identityEncPubKey: toBase64(32),
};

const trustedDeviceBase = {
  id: '01J9Z8XK2M4N6P8R0T2V4W6Y8A',
  userId: '01J9Z8XK2M4N6P8R0T2V4W6Y8B',
  credentialId: toBase64(64),
  webauthnPublicKey: toBase64(128),
  devicePublicKey: toBase64(32),
  unlockKey: toBase64(32),
  encryptedCMK: toBase64(80),
  deviceName: 'Laptop',
  createdAt: '2026-01-01T00:00:00.000Z',
  lastUsedAt: null,
  counter: 0,
};

describe('UserKeysSchema.identityPqPublicKey', () => {
  it('accepts a realistic ML-DSA-65 public key', () => {
    expect(ML_DSA_65_PUBLIC_KEY).toHaveLength(2604);

    const result = UserKeysSchema.parse({
      ...userKeysBase,
      identityPqPublicKey: ML_DSA_65_PUBLIC_KEY,
    });

    expect(result.identityPqPublicKey).toBe(ML_DSA_65_PUBLIC_KEY);
  });

  it('accepts a null (unenrolled) post-quantum key', () => {
    const result = UserKeysSchema.parse({ ...userKeysBase, identityPqPublicKey: null });
    expect(result.identityPqPublicKey).toBeNull();
  });

  it('rejects the row when the post-quantum key column is missing', () => {
    expect(() => UserKeysSchema.parse({ ...userKeysBase })).toThrow();
  });

  it('rejects a 2604-char non-base64 string', () => {
    const garbage = '!'.repeat(2604);
    expect(garbage).toHaveLength(2604);
    expect(() => UserKeysSchema.parse({ ...userKeysBase, identityPqPublicKey: garbage })).toThrow();
  });

  it('rejects a short token', () => {
    expect(() =>
      UserKeysSchema.parse({ ...userKeysBase, identityPqPublicKey: 'abc1234567' })
    ).toThrow();
  });
});

describe('UserKeysSetupSchema.identityPqPublicKey', () => {
  it('accepts a payload without the field (old client)', () => {
    const result = UserKeysSetupSchema.parse({ ...userKeysSetupBase });
    expect(result.identityPqPublicKey).toBeUndefined();
  });

  it('accepts a payload with the field set', () => {
    const result = UserKeysSetupSchema.parse({
      ...userKeysSetupBase,
      identityPqPublicKey: ML_DSA_65_PUBLIC_KEY,
    });
    expect(result.identityPqPublicKey).toBe(ML_DSA_65_PUBLIC_KEY);
  });

  it('accepts a payload with the field null', () => {
    const result = UserKeysSetupSchema.parse({ ...userKeysSetupBase, identityPqPublicKey: null });
    expect(result.identityPqPublicKey).toBeNull();
  });

  it('rejects a short token', () => {
    expect(() =>
      UserKeysSetupSchema.parse({ ...userKeysSetupBase, identityPqPublicKey: 'abc1234567' })
    ).toThrow();
  });
});

describe('E2eeChallengeSchema', () => {
  it('accepts a classic-only challenge without pqSignature', () => {
    const challenge = { signature: toBase64(64), timestamp: 1767225600 };

    const result = E2eeChallengeSchema.parse(challenge);

    expect(result.signature).toBe(challenge.signature);
    expect(result).toEqual(challenge);
    expect(result.pqSignature).toBeUndefined();
  });

  it('accepts a challenge with a post-quantum signature', () => {
    expect(ML_DSA_65_SIGNATURE).toHaveLength(4412);

    const result = E2eeChallengeSchema.parse({
      signature: toBase64(64),
      timestamp: 1767225600,
      pqSignature: ML_DSA_65_SIGNATURE,
    });

    expect(result.pqSignature).toBe(ML_DSA_65_SIGNATURE);
  });

  it('rejects a post-quantum signature that is too short', () => {
    expect(() =>
      E2eeChallengeSchema.parse({
        signature: toBase64(64),
        timestamp: 1767225600,
        pqSignature: 'abc1234567',
      })
    ).toThrow();
  });
});

describe('EnrollPqIdentityRequestSchema', () => {
  it('accepts a real post-quantum public key', () => {
    const result = EnrollPqIdentityRequestSchema.parse({
      challengeData: {
        signature: toBase64(64),
        timestamp: 1767225600,
        pqSignature: ML_DSA_65_SIGNATURE,
      },
      identityPqPublicKey: ML_DSA_65_PUBLIC_KEY,
    });

    expect(result.identityPqPublicKey).toBe(ML_DSA_65_PUBLIC_KEY);
  });

  it('rejects a 2604-char non-base64 string', () => {
    expect(() =>
      EnrollPqIdentityRequestSchema.parse({
        challengeData: { signature: toBase64(64), timestamp: 1767225600 },
        identityPqPublicKey: '!'.repeat(2604),
      })
    ).toThrow();
  });

  it('rejects a token', () => {
    expect(() =>
      EnrollPqIdentityRequestSchema.parse({
        challengeData: { signature: toBase64(64), timestamp: 1767225600 },
        identityPqPublicKey: 'abc1234567',
      })
    ).toThrow();
  });
});

describe('TrustedDeviceSchema post-quantum fields', () => {
  it('accepts a row with both post-quantum fields null', () => {
    const result = TrustedDeviceSchema.parse({
      ...trustedDeviceBase,
      devicePqPublicKey: null,
      encryptedCmkPq: null,
    });

    expect(result.devicePqPublicKey).toBeNull();
    expect(result.encryptedCmkPq).toBeNull();
  });

  it('accepts a row with both post-quantum fields populated', () => {
    const result = TrustedDeviceSchema.parse({
      ...trustedDeviceBase,
      devicePqPublicKey: ML_KEM_768_PUBLIC_KEY,
      encryptedCmkPq: HYBRID_SEALED_CMK,
    });

    expect(result.devicePqPublicKey).toBe(ML_KEM_768_PUBLIC_KEY);
    expect(result.encryptedCmkPq).toBe(HYBRID_SEALED_CMK);
  });
});

describe('PqDeviceRewrapRequestSchema', () => {
  const challengeData = { signature: toBase64(64), timestamp: 1767225600 };

  it('accepts a complete rewrap request', () => {
    const result = PqDeviceRewrapRequestSchema.parse({
      challengeData,
      devicePqPublicKey: ML_KEM_768_PUBLIC_KEY,
      encryptedCmkPq: HYBRID_SEALED_CMK,
    });

    expect(result.encryptedCmkPq).toBe(HYBRID_SEALED_CMK);
  });

  it('rejects a payload missing encryptedCmkPq', () => {
    expect(() =>
      PqDeviceRewrapRequestSchema.parse({
        challengeData,
        devicePqPublicKey: ML_KEM_768_PUBLIC_KEY,
      })
    ).toThrow();
  });
});
