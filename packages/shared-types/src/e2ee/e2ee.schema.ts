import { z } from 'zod';
import { UserKeysSchema } from '../user-keys-setup.schema';

export const E2eeChallengeSchema = z.object({
  signature: z
    .string()
    .min(44)
    .max(100)
    .regex(/^[A-Za-z0-9+/]*={0,2}$/, 'Invalid base64 signature')
    .describe('Signature of the challenge, base64 encoded'),
  timestamp: z.number().int().min(1).describe('Timestamp of the challenge'),
  pqSignature: z
    .string()
    .min(4400)
    .max(4500)
    .regex(/^[A-Za-z0-9+/]*={0,2}$/, 'Invalid base64 post-quantum signature')
    .optional()
    .describe('ML-DSA-65 signature of the challenge, base64 encoded'),
});

export type E2eeChallenge = z.infer<typeof E2eeChallengeSchema>;

export const ResetCmkPasswordRequestSchema = z.object({
  challengeData: E2eeChallengeSchema,
  encCmkWithPassword: UserKeysSchema.shape.encCmkWithPassword,
});

export type ResetCmkPasswordRequest = z.infer<typeof ResetCmkPasswordRequestSchema>;

export const ResetRecoveryKeyRequestSchema = z.object({
  challengeData: E2eeChallengeSchema,
  encCmkWithRecovery: UserKeysSchema.shape.encCmkWithRecovery,
  encRecoveryWithCmk: UserKeysSchema.shape.encRecoveryWithCmk,
});

export type ResetRecoveryKeyRequest = z.infer<typeof ResetRecoveryKeyRequestSchema>;

export const MigrateIdentitySeedRequestSchema = z.object({
  challengeData: E2eeChallengeSchema,
  encIdentitySeed: UserKeysSchema.shape.encIdentitySeed,
  identityPublicKey: UserKeysSchema.shape.identityPublicKey,
  identityEncPubKey: UserKeysSchema.shape.identityEncPubKey,
});

export type MigrateIdentitySeedRequest = z.infer<typeof MigrateIdentitySeedRequestSchema>;

export const EnrollPqIdentityRequestSchema = z.object({
  challengeData: E2eeChallengeSchema,
  identityPqPublicKey: z
    .string()
    .min(2600)
    .max(2700)
    .regex(/^[A-Za-z0-9+/]*={0,2}$/, 'Invalid base64 post-quantum public key')
    .describe('ML-DSA-65 identity signing public key, base64 encoded'),
});

export type EnrollPqIdentityRequest = z.infer<typeof EnrollPqIdentityRequestSchema>;
