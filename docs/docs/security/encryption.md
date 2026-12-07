---
sidebar_position: 4
---

# Encryption

How Agam Space encrypts your data using zero-knowledge, end-to-end encryption.

## Zero-Knowledge Encryption

**Zero-knowledge** means the server cannot decrypt your data under any
circumstances.

**Why it matters:**

- Server compromise → Your data stays encrypted
- Database leak → Only encrypted blobs exposed
- Malicious admin → Cannot read your files
- Stolen backups → Still encrypted

**The trade-off:**

Lose your master password AND recovery key → Data is permanently unrecoverable.
No password reset, no admin recovery. This is by design.

## Cryptographic Primitives

All cryptography uses industry-standard, battle-tested algorithms. No custom
crypto.

### Key Derivation

**Algorithm:** Argon2id (via libsodium)

- **opslimit:** 3 (number of passes over memory)
- **memlimit:** 65536 KB (64 MB of memory)
- **Output:** 32 bytes (256 bits)

### Device Keys

**Algorithm:** X25519 (Curve25519 ECDH) + ML-KEM-768 (FIPS 203)

- **Classic key size:** 256 bits (32 bytes)
- **ML-KEM-768 ciphertext:** 1088 bytes
- **Purpose:** Device unlock key agreement (hybrid seal)

### Identity Signing

**Algorithm:** Ed25519 + ML-DSA-65 (FIPS 204)

- **Ed25519 signature:** 64 bytes (classic)
- **ML-DSA-65 public key:** 1952 bytes
- **ML-DSA-65 secret key:** 4032 bytes
- **ML-DSA-65 signature:** 3309 bytes
- **Purpose:** Signing critical operations (password change, identity
  enrollment)

### File Encryption

**Algorithm:** XChaCha20-Poly1305 (AEAD cipher)

- **Cipher:** XChaCha20 (stream cipher)
- **Authentication:** Poly1305 (MAC)
- **Nonce:** 192 bits (24 bytes)
- **Key size:** 256 bits (32 bytes)

### Hashing

**BLAKE3:**

- **Output:** Variable (default 256 bits)
- **Purpose:** File chunk checksums, identity key derivation, hybrid seal key
  derivation

**SHA-256:**

- **Output:** 256 bits
- **Purpose:** Legacy compatibility

## Post-Quantum Cryptography

The symmetric layer (XChaCha20-Poly1305, Argon2id, BLAKE3, SHA-256) was already
quantum-resistant. Asymmetric operations are now hybrid, combining a classic
algorithm with a NIST post-quantum standard: **Ed25519 + ML-DSA-65** (FIPS 204)
for identity signatures and **X25519 + ML-KEM-768** (FIPS 203) for device key
wrapping. Both PQC algorithms come from `@noble/post-quantum` (ESM-only).

### Hybrid Identity Signatures

The identity seed is unchanged. A second derivation context,
`agam-space-identity-sign-key-v2`, derives a 32-byte ML-DSA-65 seed from the
same identity seed using libsodium `crypto_generichash`, and
`ml_dsa65.keygen(seed)` produces the keypair. Derivation is deterministic: the
same identity seed yields the same ML-DSA-65 keypair in every browser, with no
user interaction.

Both signatures cover the same challenge string as before:
`<blake3(payload) base64>:<timestamp>`.

**Verification rule:** if the account has no ML-DSA-65 public key stored, only
the Ed25519 signature is verified (unchanged legacy behaviour). Once an account
has an ML-DSA-65 public key, a valid ML-DSA-65 signature is **required** in
addition to the Ed25519 signature. Classic keys are never retired, so rolling
back to an older release still works.

### Hybrid Device Key Wrapping

Classic device unlock wraps the CMK with `crypto_box_seal` (anonymous X25519
sealed box). The hybrid path uses envelope version 2:

```
c = ephemeralX25519PublicKey (32)
  || mlkem768CipherText (1088)
  || XChaCha20Poly1305Ciphertext
n = 24-byte nonce
v = 2
```

The wrapping key is derived from **both** shared secrets:

```
key = BLAKE3(ephemeralX25519SharedSecret || mlkem768SharedSecret
             || "agam-space-hybrid-seal-v1", 32 bytes)
```

Recovering the CMK therefore requires **both** the X25519 and the ML-KEM-768
private key. Breaking only one algorithm is insufficient.

### Migration and Compatibility

- The database change is additive and nullable:
  `user_keys.identity_pq_public_key`, `trusted_devices.device_pq_public_key`,
  `trusted_devices.encrypted_cmk_pq`. There is no backfill; `NULL` means "not
  migrated yet".
- On the next unlock, the existing client-side migration runner enrolls the
  ML-DSA-65 identity key. It derives the key from the existing seed and signs
  the enrollment with the **old Ed25519 key**, so the server trusts the upgrade
  without any prior PQ key. The operation is idempotent and safe to re-run on
  other browsers because the keys are deterministic.
- New accounts are enrolled at setup time (the setup payload carries
  `identityPqPublicKey`).
- Trusted devices registered after the upgrade get a hybrid seal immediately.
  Devices registered earlier are re-wrapped during their next trusted-device
  unlock, because the ML-KEM secret key must be sealed with the key derived from
  the WebAuthn ceremony (PRF output or stored device seed plus the server nonce,
  which is released only after a successful assertion). That key does not exist
  outside an unlock, so this is deliberately not a UI migration.
- No opt-in, no setting, no `PQ_REQUIRED` flag, and no user choice.
- **No user content is re-encrypted.** File data, folder keys, FEKs, the
  recovery key and the password-wrapped CMK are symmetric and were already
  quantum-safe.

## Key Hierarchy

Your master password is the root of trust. All encryption keys derive from it.

```mermaid
flowchart TD
   subgraph Derivation["Derivation"]
    MP["Master Password<br/>(user-chosen, never stored)"]
    KDF["Argon2id KDF<br/>(CPU & GPU resistant)"]
    KEK["KEK<br/>(derived, ephemeral)"]

    MP --> KDF --> KEK
  end

  subgraph Recovery["Recovery"]
    RK["Recovery Key<br/>(high-entropy, user-stored)"]
  end

  subgraph Master_Key["Master Key"]
    CMK["Cryptographic Master Key (CMK)<br/>32 bytes random<br/>(encrypted at rest)"]
  end

  subgraph Identity["Identity & Authentication"]
    IS["Identity Seed<br/>(random 32 bytes)<br/>encrypted with CMK"]
    IDK_ED["Ed25519 Keypair<br/>(derived from seed)<br/>for signing operations"]
    IDK_PQ["ML-DSA-65 Keypair<br/>(derived from seed)<br/>hybrid post-quantum signing"]
    IDK_X["X25519 Keypair<br/>(derived from seed)<br/>for encryption/sharing"]

    IS --> IDK_ED
    IS --> IDK_PQ
    IS --> IDK_X
  end

  subgraph Hierarchy["Key Hierarchy"]
    FK["Folder Keys<br/>(one per folder)<br/>random 32 bytes"]
    FEK["File Encryption Keys (FEK)<br/>one per file<br/>random 32 bytes"]
    FC["File Chunks<br/>(XChaCha20-Poly1305<br/> 5MB chunks)"]

    FK -->|wraps| FEK -->|encrypts| FC
  end

  KEK -->|wraps / unwraps| CMK
  RK -->|wraps / unwraps| CMK

  CMK -->|wraps| IS
  CMK -->|wraps| FK
```

### Master Password

- **Input:** User-chosen passphrase
- **Storage:** Never stored anywhere (client or server)
- **Usage:** Derives CMK via Argon2id when needed

### Cryptographic Master Key (CMK)

**Generation:** Random 32 bytes (256 bits)

**Storage:**

- **Client-side:** In browser memory during session (cleared on logout)
- **Client-side (Optional):** Encrypted in IndexedDB for auto-unlock (if enabled
  in settings)
- **Server-side:** Encrypted with password-derived key (server cannot decrypt)

**Encrypted storage format:**

```
Password → Argon2id → Derived Key (256 bits)
Derived Key → XChaCha20-Poly1305 → Encrypted CMK
```

**Auto-unlock storage (optional):**

```
Server Nonce + Client Seed → Argon2id → Derived Key (256 bits)
Derived Key → XChaCha20-Poly1305 → Encrypted CMK (stored in IndexedDB)
```

See [Auto-unlock](./cmk-unlock#3-auto-unlock-on-page-reload-optional) for
details.

Server stores only encrypted CMK. Without master password, cannot derive key to
decrypt CMK.

### Recovery Key

High-entropy backup key to restore CMK access if master password is forgotten.

**Generation:** Random 32 bytes (256 bits), Base58 encoded

**Storage:**

- **Client-side:** Displayed once during setup (user must save offline). Can be
  retrieved later from settings by unlocking with master password.
- **Server-side:** Two encrypted copies:
  - CMK encrypted with Recovery Key (enables recovery)
  - Recovery Key encrypted with CMK (enables retrieval from settings)

**Encryption format:**

```
Recovery Key → XChaCha20-Poly1305 → Encrypted CMK
CMK → XChaCha20-Poly1305 → Encrypted Recovery Key
```

**Usage:** Alternative CMK unlock without Argon2id derivation. Store securely
offline (password manager or printed). Losing both master password and recovery
key means permanent data loss.

### Identity Keys

User identity is represented by three derived keypairs for different purposes:

**Identity Seed:**

- Random 32 bytes (256 bits) generated during setup
- Encrypted with CMK for storage
- Never sent to server

**Derivation:**

From the identity seed, three independent keypairs are derived using libsodium
`crypto_generichash` with distinct context strings:

1. **Ed25519 Keypair (signKey)** - for signing critical operations
   - `crypto_generichash(32, seed, "agam-space-identity-sign-key-v1")` → Ed25519
     seed
   - Private key: 64 bytes
   - Public key: 32 bytes

2. **ML-DSA-65 Keypair (pqSignKey)** - hybrid post-quantum signing
   - `crypto_generichash(32, seed, "agam-space-identity-sign-key-v2")` →
     ML-DSA-65 seed
   - `ml_dsa65.keygen(seed)` → keypair
   - Secret key: 4032 bytes
   - Public key: 1952 bytes
   - Signature: 3309 bytes

3. **X25519 Keypair (encKey)** - for encryption and future sharing features
   - `crypto_generichash(32, seed, "agam-space-identity-enc-key-v1")` → X25519
     seed
   - Private key: 32 bytes
   - Public key: 32 bytes

**Usage:**

- Sign challenge during password reset to prove ownership (Ed25519 + ML-DSA-65)
- Sign critical operations (Ed25519 + ML-DSA-65)
- X25519 key for encrypting shared data (future)

**Benefits:**

- Random seed independent from CMK
- All keys derived deterministically from the same seed
- CMK rotation doesn't affect identity
- Can safely rotate CMK without changing identity

**Storage:**

- **Ed25519 public key:** 32 bytes, stored on server (base64)
- **ML-DSA-65 public key:** 1952 bytes, stored on server in
  `user_keys.identity_pq_public_key` (nullable until enrolled)
- **Private keys:** derived on-demand from the identity seed (never stored)

**Verification:** the Ed25519 signature is always verified. If the account has
an ML-DSA-65 public key, a valid ML-DSA-65 signature is required as well.
Accounts without one keep the legacy Ed25519-only behaviour.

**Usage:** Proves identity for critical operations (changing master password,
etc). Client signs payload + timestamp with the private keys. Server verifies
using the public keys. Time-bound challenges prevent replay attacks.

**Legacy accounts:** identities created before the seed-based scheme derive a
single Ed25519 keypair directly from the CMK:
`CMK → BLAKE3 ("agam-space-identity-key-v1") → Ed25519 seed → Keypair`. The
migration runner converts these to the seed-based identity (and enrolls the
ML-DSA-65 key) on the next unlock.

### Folder Keys

Each folder gets a random 32-byte encryption key.

**Root folder:** Folder key encrypted with CMK

**Nested folders:** Folder key encrypted with parent folder key

**Benefits:**

- Each folder independent
- Folder sharing (future): Share folder key without exposing CMK or parent keys
- Key isolation: Compromising one folder key doesn't expose others

### File Encryption Keys (FEK)

Each file gets a random 256-bit key, encrypted with its folder key.

**Why random keys:**

- Each file independent
- No key reuse across files
- Each chunk gets a fresh random nonce (XChaCha20 uses 192-bit).

### Public Share Encryption

When you create a public share, the system generates split keys to encrypt the
file or folder key for external recipients.

**Key generation:**

1. Client generates `clientKey` (32 bytes random)
2. Client generates `serverShareKey` (32 bytes random)
3. Client generates `salt` (16 bytes random)

**Key derivation:**

```
wrapKey = Argon2id(clientKey + serverShareKey + password?, salt)
```

**Password is optional.** If provided, it adds an extra encryption layer.

**Key wrapping:**

```
wrappedItemKey = XChaCha20-Poly1305.encrypt(fileKey_or_folderKey, wrapKey)
```

**Distribution:**

- **Server stores:** `serverShareKey`, `wrappedItemKey`, `salt`, `passwordHash?`
- **URL contains:** `clientKey` (in #fragment, never sent to server)
- **User stores:** Nothing (one-time display)

**Decryption (by recipient):**

1. Recipient opens URL with `clientKey` in fragment
2. If password-protected, enters password
3. Server returns `serverShareKey`, `wrappedItemKey`, `salt`
4. Browser derives:
   `wrapKey = Argon2id(clientKey + serverShareKey + password?, salt)`
5. Browser unwraps:
   `itemKey = XChaCha20-Poly1305.decrypt(wrappedItemKey, wrapKey)`
6. Browser uses `itemKey` to decrypt file/folder content

**Security properties:**

- Server alone cannot decrypt (missing `clientKey`)
- URL alone cannot decrypt (missing `serverShareKey`)
- Both required to derive `wrapKey`
- Password adds additional layer (must know password to derive correct
  `wrapKey`)

See [Public Sharing Security](./public-sharing.md) for full details.

## Encryption Process

### File Upload

```mermaid
sequenceDiagram
    participant User
    participant Browser
    participant Server

    User->>Browser: Select file
    Browser->>Browser: Generate random FEK (32 bytes)
    Browser->>Browser: Encrypt FEK with folder key
    Browser->>Browser: Encrypt metadata (filename, MIME type)
    Browser->>Server: Create file entry (encrypted FEK + metadata)
    Server->>Browser: File ID

    Browser->>Browser: Split file into 5MB chunks

    loop For each chunk
        Browser->>Browser: Generate random nonce (24 bytes)
        Browser->>Browser: Encrypt chunk (XChaCha20-Poly1305)
        Browser->>Browser: Serialize to TLV binary
        Browser->>Browser: Compute BLAKE3 checksum
        Browser->>Server: Upload encrypted chunk + checksum
    end

    Browser->>Server: Mark upload complete

    Note over Server: Server never sees:<br/>File content, filename,<br/>MIME type, or FEK
```

**Step-by-step:**

1. **Generate file encryption key (FEK):**
   - Random 32-byte key

2. **Split file into 5MB chunks**

3. **Encrypt each chunk:**
   - Generate random 24-byte nonce
   - Encrypt chunk with XChaCha20-Poly1305 (using FEK + nonce)
   - Serialize encrypted envelope to TLV binary format
   - Compute BLAKE3 checksum of TLV-encoded chunk
   - Upload TLV-encoded chunk and checksum

   **Note:** File chunks use raw TLV (Type-Length-Value) binary encoding for
   efficiency. Metadata uses base64-encoded TLV for JSON transport. Each chunk
   is checksummed (BLAKE3) and verified on upload for integrity.

4. **Compute file-level checksum:**
   - BLAKE3 hash of concatenated chunk checksums
   - Provides integrity verification for the entire file

5. **Encrypt FEK with folder key:**
   - Encrypt FEK using folder key

6. **Encrypt metadata:**
   - Encrypt filename with folder key
   - Encrypt MIME type with folder key

7. **Upload to server:**
   - Encrypted chunks (TLV binary)
   - Checksums (BLAKE3, one per chunk)
   - File checksum (BLAKE3, derived from chunk checksums)
   - Encrypted FEK (base64-encoded TLV)
   - Encrypted metadata (base64-encoded TLV)
   - File size (plaintext)
   - Chunk count (plaintext)

**Server never sees:** File content, filename, MIME type, or FEK in plaintext.

### File Download

```mermaid
sequenceDiagram
    participant User
    participant Browser
    participant Server

    User->>Browser: Request file
    Browser->>Server: Fetch file metadata
    Server->>Browser: Encrypted FEK + metadata + chunk count

    Browser->>Browser: Decrypt folder key (using parent/CMK)
    Browser->>Browser: Decrypt FEK (using folder key)
    Browser->>Browser: Decrypt metadata (filename, MIME)

    loop For each chunk
        Browser->>Server: Fetch encrypted chunk
        Server->>Browser: Encrypted chunk
        Browser->>Browser: Deserialize TLV to envelope
        Browser->>Browser: Decrypt chunk (using FEK)
    end

    Browser->>Browser: Reassemble chunks into file
    Browser->>User: Download decrypted file
    Browser->>Browser: Clear decrypted data from memory

    Note over Browser: All decryption happens<br/>in browser memory
```

**Step-by-step:**

1. **Fetch encrypted data from server:**
   - Encrypted chunks
   - Encrypted FEK
   - Encrypted metadata

2. **Decrypt folder key:**
   - Decrypt encrypted folder key using parent folder key (or CMK for root)

3. **Decrypt FEK:**
   - Decrypt FEK using folder key

4. **Decrypt each chunk:**
   - Deserialize TLV binary format to encrypted envelope
   - Decrypt envelope using FEK

5. **Reassemble file:**
   - Concatenate all decrypted chunks

6. **Cleanup:**
   - Decrypted data in memory only
   - Cleared after use

**All decryption happens in browser.** Server never sees plaintext.

## What Gets Encrypted

### Encrypted Data

**File contents:**

- Every byte of file data
- Split into 5MB chunks
- Each chunk individually encrypted

**File metadata:**

- File names
- Folder names
- MIME types
- Created/modified timestamps (client-side)
- Custom tags (future feature)

**Encryption keys:**

- File encryption keys (FEK)
- Folder keys (when stored)
- Recovery key (when stored server-side)

### Plaintext Data (Server-Visible)

**Required for functionality:**

- **File sizes** - Quota enforcement
- **Chunk counts** - Download coordination
- **Upload timestamps** - Server-side tracking
- **File IDs** - Random ULID
- **Folder IDs** - Random ULID

**User data:**

- Email addresses (authentication)
- Login password hash (Argon2id)
- User ID (ULID)

## Encrypted Envelope Format

All encrypted data uses a consistent envelope format with TLV
(Type-Length-Value) encoding:

```typescript
{
  v: number,           // Version (1 byte)
  n: Uint8Array,       // Nonce (24 bytes for XChaCha20)
  c: Uint8Array        // Ciphertext (variable length, includes Poly1305 tag)
}
```

**Versions:**

- **`v = 1`** - classic envelope. For device key wrapping this means an X25519
  `crypto_box_seal` sealed box (see [CMK unlock](./cmk-unlock.md)).
- **`v = 2`** - hybrid post-quantum envelope, used for device CMK wrapping. The
  ciphertext field is prefixed with the hybrid seal header:
  `ephemeralX25519PublicKey (32) || mlkem768CipherText (1088) || XChaCha20Poly1305Ciphertext`.

### TLV Structure

Each field is encoded as Type-Length-Value:

```
┌──────────┬──────────────────┬────────────────┐
│   Type   │     Length       │     Value      │
│  1 byte  │  4 bytes (BE)    │   N bytes      │
└──────────┴──────────────────┴────────────────┘
```

**Type codes:**

- `0x01` = version
- `0x02` = nonce
- `0x03` = ciphertext

**Length:** 4 bytes, indicates size of value field

**Value:** Variable-length data

**Why TLV:**

- Self-describing format (no fixed positions)
- Forward compatible (can skip unknown types)
- Efficient binary encoding
- No delimiters or escaping needed

**Base64 encoding for storage/transmission** (for metadata/keys only, not file
chunks).

**Note:** XChaCha20-Poly1305 includes the 16-byte Poly1305 authentication tag at
the end of the ciphertext automatically. The envelope does not store it
separately.

## Limitations

**Be aware:**

- CMK compromise → All data decryptable
- Master password brute-force → Possible if weak password
- Client-side malware → Can steal keys from memory
- No plausible deniability (encrypted data obviously encrypted)
- No protection after decryption (screencast, screenshots)

### Post-Quantum Limitations

- **WebAuthn device unlock still uses ES256 (ECDSA P-256)** inside the
  authenticator. That is hardware/authenticator-bound and cannot be changed by
  this project; it is tracked only.
- **A stale browser tab** running pre-upgrade JavaScript signs classically only.
  Once the account is enrolled, the server requires the ML-DSA-65 signature, so
  the operation is rejected. The remedy is a page reload.
- **Accounts and devices that never return** stay on classic crypto — identical
  to the security before the post-quantum change.
- **Identity encryption key (`identityEncPubKey`, X25519)** is not yet
  ML-KEM-protected; it is unused until file sharing ships. Public shares have no
  post-quantum support yet.
- **TLS transport** post-quantum hybrid key exchange depends on the reverse
  proxy's OpenSSL version; it is not controlled by this codebase.

## Further Reading

- [Authentication](./authentication.md) - Login and session security
- [Unlocking Master Key](./cmk-unlock.md) - How to unlock encryption keys
- [Recovery](./recovery.md) - Recovery key usage
