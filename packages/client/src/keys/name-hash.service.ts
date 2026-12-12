import { blake3KeyedHashWithEncoding } from '@agam-space/core';
import { ClientRegistry } from '../registry/client.registry';
import { clearKeys, deriveNameHashKey } from '../search/index-key';

/**
 * Version carried inside every `nameHash` token. Legacy rows hold a bare
 * 64-character hex digest and are rewritten by the client migration, which
 * finds them by the missing `v2:` prefix.
 */
export const NAME_HASH_TOKEN_VERSION = 2;

const NAME_HASH_TOKEN_PREFIX = `v${NAME_HASH_TOKEN_VERSION}:`;
const NAME_HASH_TOKEN_PATTERN = /^v(\d+):[0-9a-f]{64}$/;
const NAME_HASH_KEY_LENGTH = 32;

/**
 * Folder names are unique case-insensitively, so folder write paths fold case
 * before hashing (the legacy `hashFolderName` did the same). File names keep
 * their case; only surrounding whitespace is dropped for both.
 */
export function folderNameHashInput(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * Produces the keyed, self-describing `nameHash` stored on files and folders.
 *
 * The key is derived from the session CMK, so a server that only sees the
 * token cannot test candidate names against it, and two accounts never share
 * a token for the same name. Key material lives in memory only and is dropped
 * by {@link clear} on logout.
 */
export class NameHashService {
  private key: Uint8Array | null = null;
  private generation = 0;

  /**
   * Returns the cached name-hash key, deriving it from the CMK on first use.
   * Throws when the vault is locked; there is deliberately no fallback to the
   * unkeyed legacy hash.
   */
  async ensureKey(): Promise<Uint8Array> {
    if (this.key) {
      return this.key;
    }

    const generation = this.generation;
    const cmk = await ClientRegistry.getCryptoKeyOperationsService().getCMK();
    if (!cmk) {
      throw new Error(
        'Cannot hash names: the content master key is not available. Unlock before creating or renaming items.'
      );
    }

    const key = deriveNameHashKey(cmk);

    // A concurrent `clear()` (logout) must win over this derivation.
    if (this.generation === generation) {
      this.key = key;
    }

    return key;
  }

  /** Hashes `name` with the session key and returns a `v2:<64 hex>` token. */
  async hashName(name: string): Promise<string> {
    return this.hashNameWithKey(name, await this.ensureKey());
  }

  /**
   * Synchronous variant for loops that already hold a key from
   * {@link ensureKey}. Applies the same trim and returns the same token shape.
   */
  hashNameWithKey(name: string, key: Uint8Array): string {
    if (key.length !== NAME_HASH_KEY_LENGTH) {
      throw new Error(`Name hash key must be ${NAME_HASH_KEY_LENGTH} bytes`);
    }

    return NAME_HASH_TOKEN_PREFIX + blake3KeyedHashWithEncoding(key, name.trim(), 'hex');
  }

  /** True when `token` is a hash produced by the current token version. */
  isCurrent(token: string | null | undefined): boolean {
    const match = token ? NAME_HASH_TOKEN_PATTERN.exec(token) : null;
    return match !== null && Number(match[1]) === NAME_HASH_TOKEN_VERSION;
  }

  /** Zeroes the cached key. Must run on logout and whenever the CMK changes. */
  clear(): void {
    clearKeys(this.key);
    this.key = null;
    this.generation++;
  }
}

export const nameHashService = new NameHashService();
