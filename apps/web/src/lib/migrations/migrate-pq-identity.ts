import { enrollPqIdentityApi } from '@agam-space/client';
import { toBase64 } from '@agam-space/core';
import { useE2eeKeys } from '@/store/e2ee-keys.store';
import { getCryptoKeyOperationsWithPq, signIdentityChallenge } from '@/lib/e2ee-challenge';
import { logger } from '@/lib/logger';
import { Migration, ShouldRunResult } from './migration.interface';

export class PqIdentityEnrollmentMigration implements Migration {
  getName(): string {
    return 'pq-identity-enrollment';
  }

  getDescription(): string {
    return 'Enrolling post-quantum identity keys.';
  }

  async shouldRun(): Promise<ShouldRunResult> {
    const e2eeKeys = useE2eeKeys.getState().e2eeKeys;

    if (!e2eeKeys) {
      // Keys not loaded yet; check again on the next run.
      return { shouldRun: false, permanent: false };
    }

    if (e2eeKeys.identityPqPublicKey) {
      return { shouldRun: false, permanent: true };
    }

    // Without an identity seed the post-quantum key cannot be derived. Such an
    // account stays on classic signing (IdentitySeedMigration upgrades it first);
    // marking it permanent avoids a retry loop that would block the app.
    if (!e2eeKeys.encIdentitySeed) {
      logger.warn(
        '[PqIdentityMigration]',
        'Identity seed missing; skipping post-quantum enrollment'
      );
      return { shouldRun: false, permanent: true };
    }

    return { shouldRun: true, permanent: false };
  }

  async run(): Promise<void> {
    const cryptoService = getCryptoKeyOperationsWithPq();

    const pqPublicKey = await cryptoService.getIdentityPqSignPubKey();
    if (!pqPublicKey) {
      throw new Error('Post-quantum identity key not available');
    }

    const identityPqPublicKey = toBase64(pqPublicKey);
    const challengeData = await signIdentityChallenge({ identityPqPublicKey });

    const updated = await enrollPqIdentityApi({ identityPqPublicKey, challengeData });

    useE2eeKeys.getState().setE2eeKeys(updated);

    logger.debug('[PqIdentityMigration]', 'Post-quantum identity key enrolled');
  }
}
