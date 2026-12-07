import { Migration } from './migration.interface';
import { IdentitySeedMigration } from './migrate-identity-seed';
import { PqIdentityEnrollmentMigration } from './migrate-pq-identity';

export const ALL_MIGRATIONS: Migration[] = [
  new IdentitySeedMigration(),
  new PqIdentityEnrollmentMigration(),
  // Device post-quantum re-wrapping is not a UI migration: the ML-KEM private key
  // must be sealed with the ceremony-derived unlock key, which only exists during a
  // trusted-device unlock. It runs there instead (TrustedDevicesService.upgradeDeviceToPq).
];

export { MigrationRunner } from './migration-runner';
export type { Migration, ShouldRunResult } from './migration.interface';
