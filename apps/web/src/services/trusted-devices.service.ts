import {
  ApiClientError,
  decryptCmkWithPassword,
  EncryptionRegistry,
  getRegisterChallenge,
  listTrustedDevices,
  registerTrustedDevice,
  removeTrustedDevice,
  requestUnlockChallenge,
  verifyUnlockAssertion,
  deriveKeyFromSecret,
  Argon2idVersion,
  CmkManager,
  rewrapDevicePq,
} from '@agam-space/client';
import {
  PublicKeyCredentialDescriptorJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser';
import {
  DeviceKeyManager,
  EncryptedEnvelopeCodec,
  fromBase64,
  generateCmkChallenge,
  IdentityKeyManager,
  toBase64,
  HybridSeal,
} from '@agam-space/core';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { toast } from 'sonner';
import { idbDeviceStore, type DeviceData } from '@/storage/indexdb';
import { randomBytes } from '@agam-space/core';
import { useE2eeKeys } from '@/store/e2ee-keys.store';
import { logger } from '@/lib/logger';

export const TrustedDevicesService = {
  async fetchDevices() {
    return await listTrustedDevices();
  },

  async deriveDeviceUnlockKey(
    serverNonce: Uint8Array,
    deviceSeed: Uint8Array,
    salt: Uint8Array
  ): Promise<Uint8Array> {
    const combined = new Uint8Array(serverNonce.length + deviceSeed.length);
    combined.set(serverNonce, 0);
    combined.set(deviceSeed, serverNonce.length);

    const { key } = await deriveKeyFromSecret(combined, salt, Argon2idVersion.light);
    return key;
  },

  async registerDevice({
    userId,
    deviceName,
    getCmk,
  }: {
    userId: string;
    deviceName: string;
    // Lazily provides the CMK. Invoked only after the WebAuthn ceremony so the
    // heavy Argon2id decryption doesn't consume iOS/Safari's transient user
    // activation before navigator.credentials.create() runs.
    getCmk: () => Promise<Uint8Array>;
  }) {
    const { publicKey: devicePublicKey, privateKey: devicePrivateKey } =
      await DeviceKeyManager.generateDeviceKeyPair();

    const mlkem = ml_kem768.keygen();
    const devicePqPublicKey = toBase64(mlkem.publicKey);

    const serverNonce = randomBytes(32);
    const salt = randomBytes(16);
    const prfInputBytes = randomBytes(32);

    const challengeResp = await getRegisterChallenge(deviceName);

    // Add PRF extension to options
    const options = { ...challengeResp.options } as PublicKeyCredentialCreationOptionsJSON & {
      extensions?: { prf?: any };
    };
    if (!options.extensions) {
      options.extensions = {};
    }
    options.extensions.prf = {
      eval: {
        first: prfInputBytes,
      },
    };

    const regResp = await startRegistration({
      optionsJSON: options as PublicKeyCredentialCreationOptionsJSON,
    });

    const prfResult = (regResp.clientExtensionResults as any)?.prf;
    const prfEnabled = prfResult?.enabled ?? false;
    let derivedSeed: Uint8Array;

    if (prfEnabled && prfResult?.results?.first) {
      derivedSeed = new Uint8Array(prfResult.results.first);
    } else {
      derivedSeed = randomBytes(32);
    }

    const unlockKey = await this.deriveDeviceUnlockKey(serverNonce, derivedSeed, salt);

    const envelopePriv = await EncryptionRegistry.get().encrypt(devicePrivateKey, unlockKey);
    const encryptedDevicePrivateKey = EncryptedEnvelopeCodec.serializeToTLV(envelopePriv);

    const envelopePqPriv = await EncryptionRegistry.get().encrypt(mlkem.secretKey, unlockKey);
    const encryptedDevicePqPrivateKey = EncryptedEnvelopeCodec.serializeToTLV(envelopePqPriv);

    const cmk = await getCmk();

    const encryptedCMKBytes = await DeviceKeyManager.encryptWithDevicePublicKey(
      cmk,
      devicePublicKey
    );
    const encryptedCMK = toBase64(encryptedCMKBytes);

    const encryptedCmkPq = EncryptedEnvelopeCodec.serialize(
      await HybridSeal.hybridSeal(cmk, devicePublicKey, mlkem.publicKey)
    );

    const payload = {
      credentialId: regResp.id,
      attestationObject: regResp.response.attestationObject,
      clientDataJSON: regResp.response.clientDataJSON,
      devicePublicKey: toBase64(devicePublicKey),
      prfInput: prfEnabled ? toBase64(prfInputBytes) : undefined,
      unlockKey: toBase64(serverNonce),
      encryptedCMK,
      devicePqPublicKey,
      encryptedCmkPq,
      deviceName,
      challenge: challengeResp.options.challenge,
      deviceId: challengeResp.deviceId,
    };

    const result = await registerTrustedDevice(payload);

    await idbDeviceStore.storeDeviceData(userId, {
      deviceId: result.deviceId,
      credentialId: regResp.id,
      encryptedDevicePrivateKey: toBase64(encryptedDevicePrivateKey),
      deviceSeed: prfEnabled ? '' : toBase64(derivedSeed),
      devicePublicKey: toBase64(devicePublicKey),
      salt: toBase64(salt),
      prfEnabled,
      devicePqPublicKey,
      encryptedDevicePqPrivateKey: toBase64(encryptedDevicePqPrivateKey),
    });

    return {
      userId,
      deviceId: result.deviceId,
      credentialId: regResp.id,
    };
  },
  async removeDevice(deviceId: string, userId: string) {
    await removeTrustedDevice(deviceId);
    await idbDeviceStore.clearDeviceData(userId);
  },

  async checkAndClearDeviceDataOnLogout(userId: string, clearPreference: boolean) {
    if (!clearPreference || !userId) {
      return;
    }

    try {
      const deviceData = await idbDeviceStore.getDeviceData(userId);
      if (deviceData?.deviceId) {
        await removeTrustedDevice(deviceData.deviceId);
      }
      await idbDeviceStore.clearDeviceData(userId);
    } catch {
      // Ignore errors during logout cleanup
    }
  },

  async getDeviceData(userId: string) {
    return await idbDeviceStore.getDeviceData(userId);
  },

  async unlockWithDevice({
    userId,
    deviceId,
    encryptedCMK,
    devicePublicKey,
    encryptedCmkPq,
    devicePqPublicKey,
  }: {
    userId: string;
    deviceId: string;
    encryptedCMK: string;
    devicePublicKey: string;
    encryptedCmkPq?: string | null;
    devicePqPublicKey?: string | null;
  }) {
    const deviceData = await idbDeviceStore.getDeviceData(userId);
    if (!deviceData) {
      throw new Error('Device data not found');
    }

    const challengeResp = await requestUnlockChallenge(deviceId);
    const opts = challengeResp.options;
    if (!opts.challenge || !opts.rpId) {
      throw new Error('Invalid WebAuthn options from backend');
    }

    // Get prfInput from challenge if available (only for PRF-enabled devices)
    const prfInputB64 = (challengeResp as any).prfInput;
    let prfInputBytes: Uint8Array | undefined;

    if (deviceData.prfEnabled) {
      if (!prfInputB64) {
        throw new Error(
          'Device registered with PRF but server did not provide prfInput. ' +
            'This may indicate a database migration issue. Please re-register this device.'
        );
      }
      prfInputBytes = fromBase64(prfInputB64);
    }

    const options: PublicKeyCredentialRequestOptionsJSON = {
      challenge: opts.challenge,
      rpId: opts.rpId,
      userVerification: opts.userVerification,
      timeout: opts.timeout,
      allowCredentials: (opts.allowCredentials ?? []).map(
        (cred: PublicKeyCredentialDescriptorJSON) => ({
          ...cred,
          type: 'public-key' as const,
        })
      ),
    };

    // Add PRF extension if device uses it
    if (deviceData.prfEnabled && prfInputBytes) {
      (options as any).extensions = {
        prf: {
          eval: {
            first: prfInputBytes,
          },
        },
      };
    }

    const assertion = await startAuthentication({ optionsJSON: options });

    const unlockResp = await verifyUnlockAssertion({
      deviceId,
      challengeId: challengeResp.challengeId,
      authenticatorData: assertion.response.authenticatorData,
      clientDataJSON: assertion.response.clientDataJSON,
      signature: assertion.response.signature,
    });

    const { unlockKey: serverNonceB64 } = unlockResp;
    if (!serverNonceB64) {
      throw new Error('Server nonce not returned after authentication');
    }

    const serverNonce = fromBase64(serverNonceB64);

    let derivedSeed: Uint8Array;
    if (deviceData.prfEnabled) {
      const prfResult = (assertion.clientExtensionResults as any)?.prf;

      if (prfResult?.results?.first) {
        derivedSeed = new Uint8Array(prfResult.results.first);
        console.log('[TrustedDevices] Using PRF-derived seed for unlock');
      } else {
        throw new Error(
          'PRF evaluation failed - device was registered with PRF but authenticator did not return PRF output. ' +
            'This may indicate the authenticator lost PRF support. Please re-register this device.'
        );
      }
    } else {
      // Use stored client seed (backwards compatibility or non-PRF devices)
      derivedSeed = fromBase64(deviceData.deviceSeed);
      console.log('[TrustedDevices] Using stored client seed for unlock');
    }

    const fullUnlockKey = await this.deriveDeviceUnlockKey(
      serverNonce,
      derivedSeed,
      fromBase64(deviceData.salt)
    );

    const devicePrivateKey = await EncryptionRegistry.get().decrypt(
      EncryptedEnvelopeCodec.deserializeFromTLV(fromBase64(deviceData.encryptedDevicePrivateKey)),
      fullUnlockKey
    );

    // Try the post-quantum path first when this device has PQ material. Any failure
    // (missing material, corrupted data, version mismatch) falls through to classic.
    if (
      encryptedCmkPq &&
      deviceData.encryptedDevicePqPrivateKey &&
      deviceData.devicePqPublicKey &&
      (!devicePqPublicKey || devicePqPublicKey === deviceData.devicePqPublicKey)
    ) {
      try {
        const mlkemSecretKey = await EncryptionRegistry.get().decrypt(
          EncryptedEnvelopeCodec.deserializeFromTLV(
            fromBase64(deviceData.encryptedDevicePqPrivateKey)
          ),
          fullUnlockKey
        );

        const cmk = await HybridSeal.hybridOpen(
          EncryptedEnvelopeCodec.deserialize(encryptedCmkPq),
          devicePrivateKey,
          mlkemSecretKey
        );

        logger.debug('[TrustedDevices]', 'Unlocked CMK via hybrid post-quantum seal');
        return cmk;
      } catch (err) {
        logger.warn(
          '[TrustedDevices]',
          'Hybrid post-quantum unlock failed, falling back to classic',
          err
        );
      }
    }

    const cmk = await DeviceKeyManager.decryptWithDevicePrivateKey(
      fromBase64(encryptedCMK),
      fromBase64(devicePublicKey),
      devicePrivateKey
    );

    // Best-effort and deliberately not awaited: unlock must not wait on the extra
    // key generation and network round-trip.
    void this.upgradeDeviceToPq({
      userId,
      deviceId,
      deviceData,
      devicePublicKey,
      devicePrivateKey,
      fullUnlockKey,
      cmk,
      serverDevicePqPublicKey: devicePqPublicKey,
    });

    return cmk;
  },

  /**
   * Best-effort upgrade of this device to post-quantum key wrapping.
   *
   * The ML-KEM secret key has to be sealed with the ceremony-derived unlock key,
   * which only exists during an unlock, so the upgrade runs here rather than in a
   * UI migration. Any failure is swallowed: unlock has already succeeded and must
   * never be blocked by the upgrade.
   */
  async upgradeDeviceToPq({
    userId,
    deviceId,
    deviceData,
    devicePublicKey,
    devicePrivateKey,
    fullUnlockKey,
    cmk,
    serverDevicePqPublicKey,
  }: {
    userId: string;
    deviceId: string;
    deviceData: DeviceData;
    devicePublicKey: string;
    devicePrivateKey: Uint8Array;
    fullUnlockKey: Uint8Array;
    cmk: Uint8Array;
    serverDevicePqPublicKey?: string | null;
  }): Promise<void> {
    // Skip only when the server and this browser hold the SAME PQ material. A
    // partial or mismatched state (failed local write, raced re-wraps) re-runs
    // instead of sticking with an unusable key.
    const hasLocalPqKey = Boolean(
      deviceData.encryptedDevicePqPrivateKey && deviceData.devicePqPublicKey
    );
    if (
      serverDevicePqPublicKey &&
      hasLocalPqKey &&
      serverDevicePqPublicKey === deviceData.devicePqPublicKey
    ) {
      return;
    }

    try {
      const e2eeKeys = useE2eeKeys.getState().e2eeKeys;
      if (!e2eeKeys?.encIdentitySeed) {
        return;
      }

      const identitySeed = await new CmkManager().decryptIdentitySeedWithCmk(
        e2eeKeys.encIdentitySeed,
        cmk
      );
      const identityKeys = await IdentityKeyManager.generateIdentityKeys(identitySeed);

      const mlkem = ml_kem768.keygen();
      const devicePqPublicKey = toBase64(mlkem.publicKey);
      const encryptedCmkPq = EncryptedEnvelopeCodec.serialize(
        await HybridSeal.hybridSeal(cmk, fromBase64(devicePublicKey), mlkem.publicKey)
      );

      const challengeData = await generateCmkChallenge(
        { devicePqPublicKey, encryptedCmkPq },
        identityKeys.signKey.privateKey,
        undefined,
        message => IdentityKeyManager.signPq(message, identityKeys.pqSignKey.privateKey)
      );

      await rewrapDevicePq(deviceId, { challengeData, devicePqPublicKey, encryptedCmkPq });

      const envelopePqPriv = await EncryptionRegistry.get().encrypt(mlkem.secretKey, fullUnlockKey);
      await idbDeviceStore.storeDeviceData(userId, {
        ...deviceData,
        devicePqPublicKey,
        encryptedDevicePqPrivateKey: toBase64(
          EncryptedEnvelopeCodec.serializeToTLV(envelopePqPriv)
        ),
      });

      logger.debug('[TrustedDevices]', 'Device upgraded to post-quantum key wrapping');
    } catch (err) {
      logger.warn('[TrustedDevices]', 'Post-quantum device upgrade skipped', err);
    }
  },

  async registerDeviceWithPassword({
    userId,
    deviceName,
    password,
    e2eeKeys,
    fetchDevices,
    setModalOpen,
    setPassword,
    setDeviceName,
  }: {
    userId: string;
    deviceName: string;
    password: string;
    e2eeKeys: { encCmkWithPassword: string; kdfMetadata: { salt: string } };
    fetchDevices: () => void;
    setModalOpen: (open: boolean) => void;
    setPassword: (val: string) => void;
    setDeviceName: (val: string) => void;
  }) {
    try {
      if (!e2eeKeys) throw new Error('E2EE keys not found');
      const { encCmkWithPassword } = e2eeKeys;
      const salt = e2eeKeys.kdfMetadata?.salt;
      if (!encCmkWithPassword || !salt) throw new Error('Missing encrypted CMK or salt');
      // Defer the Argon2id decryption until after the WebAuthn ceremony so iOS
      // keeps the user activation needed for navigator.credentials.create().
      const getCmk = async (): Promise<Uint8Array> => {
        try {
          const cmk = await decryptCmkWithPassword(encCmkWithPassword, password, salt);
          if (!cmk) throw new Error('CMK decryption returned empty result');
          return cmk;
        } catch (err) {
          throw new Error(
            'Failed to unlock your master key. Please check your password and try again.',
            { cause: err }
          );
        }
      };
      await TrustedDevicesService.registerDevice({ userId, deviceName, getCmk });
      fetchDevices();
      setModalOpen(false);
      setPassword('');
      setDeviceName('');
      toast.success('Device registered successfully!');
    } catch (err: unknown) {
      let message = 'Failed to register device';
      if (err instanceof Error) {
        if (err.name === 'NotAllowedError') {
          message =
            'WebAuthn registration was cancelled. Please try again and complete the biometric prompt.';
        } else if (err.name === 'NotSupportedError') {
          message =
            'WebAuthn is not supported on this device or browser. Please use a compatible device.';
        } else if (err.name === 'SecurityError') {
          message =
            'WebAuthn registration failed due to security restrictions. Ensure you are on a secure (HTTPS) connection.';
        } else if (err.name === 'AbortError') {
          message = 'WebAuthn registration was aborted. Please try again.';
        } else if (err.message.includes('WebAuthn')) {
          message =
            'WebAuthn registration failed. Please check your biometric settings and try again.';
        } else if (err.message.includes('E2EE keys not found')) {
          message = 'Your encryption keys are not set up. Please log out and log back in.';
        } else {
          message = err.message;
        }
      }
      if (ApiClientError.isApiClientError(err)) {
        const apiErr = err as ApiClientError;
        if (apiErr.isConflict()) {
          message =
            'This device is already registered. If you believe this is an error, try removing the existing device first.';
        } else if (apiErr.isUnauthorized()) {
          message = 'Authentication failed. Please log out and log back in.';
        } else if (apiErr.isServerError()) {
          message = 'Server error occurred. Please try again later.';
        } else {
          message = apiErr.message;
        }
      }
      toast.error(message);
      throw new Error(message, { cause: err });
    }
  },
};
