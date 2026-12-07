import { ClientRegistry, ICryptoKeyOperationsService } from '@agam-space/client';
import { generateCmkChallenge } from '@agam-space/core';
import type { E2eeChallenge } from '@agam-space/shared-types';

/**
 * Post-quantum helpers exposed by both the in-thread service and the worker client.
 * They are deliberately not part of ICryptoKeyOperationsService.
 */
export type CryptoKeyOperationsWithPq = ICryptoKeyOperationsService & {
  signWithIdentityPq(message: Uint8Array): Promise<Uint8Array>;
  getIdentityPqSignPubKey(): Promise<Uint8Array | null>;
};

export function getCryptoKeyOperationsWithPq(): CryptoKeyOperationsWithPq {
  return ClientRegistry.getCryptoKeyOperationsService() as CryptoKeyOperationsWithPq;
}

/**
 * Signs an identity challenge, attaching a post-quantum signature whenever the
 * identity post-quantum key exists. Accounts that have not been migrated yet have
 * no such key, so a signing failure is treated as "post-quantum signature absent".
 */
export async function signIdentityChallenge(payload: object): Promise<E2eeChallenge> {
  const cryptoService = getCryptoKeyOperationsWithPq();

  const signPqIfAvailable = async (message: Uint8Array): Promise<Uint8Array | undefined> => {
    try {
      return await cryptoService.signWithIdentityPq(message);
    } catch {
      // Pre-migration identities have no post-quantum key: omit the signature.
      return undefined;
    }
  };

  return await generateCmkChallenge(
    payload,
    new Uint8Array(), // Not used when signFunction is provided
    message => cryptoService.signWithIdentity(message),
    // generateCmkChallenge omits `pqSignature` when the returned value is undefined.
    signPqIfAvailable as (message: Uint8Array) => Promise<Uint8Array>
  );
}
