import {
  Injectable,
  UnauthorizedException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  generateRegistrationOptions,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { COSEALG } from '@simplewebauthn/server/helpers';

// Keep device credentials on the classic algorithms this app has always used.
// SimpleWebAuthn 14 starts preferring ML-DSA-44 when the runtime supports PQC,
// which would silently change the key type of every new trusted device.
const SUPPORTED_ALGORITHMS = [COSEALG.EdDSA, COSEALG.ES256, COSEALG.RS256];
import { TrustedDevicesService } from './trusted-devices.service';
import { ulid } from 'ulid';
import { AppConfigService } from '@/config/config.service';
import { UnlockChallengeResponseDto } from './dto/trusted-devices.dto';
import { fromBase64Url } from '@agam-space/core';
import { PqDeviceRewrapRequest, RegisterDeviceRequest } from '@agam-space/shared-types';
import { E2eeKeysService } from '@/modules/user-key/e2ee-keys.service';
import { ChallengeVerificationService } from '@/modules/user-key/challenge-verification.service';

interface ChallengeStore {
  [key: string]: {
    challenge: string;
    deviceId: string;
    userId: string;
    timestamp: number;
  };
}

interface RegistrationChallengeStore {
  [key: string]: {
    challenge: string;
    deviceId: string;
    userId: string;
    timestamp: number;
  };
}

@Injectable()
export class WebAuthnService {
  private challengeStore: ChallengeStore = {};
  private registrationChallengeStore: RegistrationChallengeStore = {};
  constructor(
    private readonly trustedDevicesService: TrustedDevicesService,
    private readonly appConfigService: AppConfigService,
    private readonly e2eeKeysService: E2eeKeysService,
    private readonly challengeVerification: ChallengeVerificationService
  ) {}

  async generateUnlockChallenge(
    userId: string,
    deviceId: string
  ): Promise<UnlockChallengeResponseDto> {
    const device = await this.trustedDevicesService.getDeviceByIdForUser(deviceId, userId);
    if (!device) {
      throw new NotFoundException('Trusted device not found');
    }
    const { rpId } = this.appConfigService.getWebauthnConfig();
    const options = await generateAuthenticationOptions({
      rpID: rpId,
      timeout: 60000,
      userVerification: 'preferred',
      allowCredentials: [
        {
          id: device.credentialId,
          transports: ['internal'],
        },
      ],
    });
    const challengeId = ulid();
    this.challengeStore[challengeId] = {
      challenge: options.challenge,
      deviceId,
      userId,
      timestamp: Date.now(),
    };
    return {
      options,
      challengeId,
      prfInput: device.prfInput || undefined, // Include prfInput for PRF-enabled devices
    };
  }

  async verifyUnlockAssertion({
    userId,
    deviceId,
    challengeId,
    authenticatorData,
    clientDataJSON,
    signature,
  }: {
    userId: string;
    deviceId: string;
    challengeId: string;
    authenticatorData: string;
    clientDataJSON: string;
    signature: string;
  }) {
    const device = await this.trustedDevicesService.getDeviceByIdForUser(deviceId, userId);
    if (!device) {
      throw new NotFoundException('Device not found');
    }
    const challengeRecord = this.challengeStore[challengeId];
    if (
      !challengeRecord ||
      challengeRecord.deviceId !== deviceId ||
      challengeRecord.userId !== userId
    ) {
      throw new BadRequestException('Invalid or expired challenge');
    }
    const { rpId, origin } = this.appConfigService.getWebauthnConfig();

    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: {
          id: device.credentialId,
          rawId: device.credentialId,
          response: {
            authenticatorData,
            clientDataJSON,
            signature,
          },
          type: 'public-key',
          clientExtensionResults: {},
        },
        expectedChallenge: challengeRecord.challenge,
        expectedOrigin: origin,
        expectedRPID: rpId,
        credential: {
          id: device.credentialId,
          publicKey: fromBase64Url(device.webauthnPublicKey),
          counter: typeof device.counter === 'number' ? device.counter : 0,
        },
      } as unknown as Parameters<typeof verifyAuthenticationResponse>[0]);
    } catch (error) {
      console.error(
        '[WebAuthn] Verification error:',
        error instanceof Error ? error.message : String(error)
      );
      throw new UnauthorizedException(
        'WebAuthn authentication failed. Please try again with the correct authenticator.'
      );
    }

    if (!verification.verified) {
      throw new BadRequestException('WebAuthn signature verification failed.');
    }

    this.removeChallenge(challengeId);
    await this.trustedDevicesService.updateLastUsedAndCounter(
      device.id,
      verification.authenticationInfo.newCounter
    );
    return {
      unlockKey: device.unlockKey,
      encryptedCmkPq: device.encryptedCmkPq ?? undefined,
      devicePqPublicKey: device.devicePqPublicKey ?? undefined,
    };
  }

  async generateRegistrationOptions(
    userId: string,
    userName: string,
    deviceId: string,
    deviceName: string
  ) {
    const { rpId } = this.appConfigService.getWebauthnConfig();
    const rpName = 'Agam Space';

    // Create unique userID per device to prevent authenticator confusion
    const userIdBytes = Buffer.from(`${userId}--device--${deviceId}`, 'utf-8');

    const displayUserName = `${userName} - ${deviceName}`;

    const options = await generateRegistrationOptions({
      rpName,
      rpID: rpId,
      userID: userIdBytes,
      userName: displayUserName,
      timeout: 60000,
      attestationType: 'none',
      authenticatorSelection: {
        userVerification: 'preferred',
        residentKey: 'preferred',
      },
      supportedAlgorithmIDs: SUPPORTED_ALGORITHMS,
    });

    this.registrationChallengeStore[deviceId] = {
      challenge: options.challenge,
      deviceId,
      userId,
      timestamp: Date.now(),
    };

    return options;
  }

  async registerDeviceWithWebAuthn(userId: string, registerDevice: RegisterDeviceRequest) {
    const { rpId, origin } = this.appConfigService.getWebauthnConfig();

    // Validate registration challenge using deviceId as the key
    const challengeRecord = this.registrationChallengeStore[registerDevice.deviceId];
    if (
      !challengeRecord ||
      challengeRecord.userId !== userId ||
      challengeRecord.deviceId !== registerDevice.deviceId
    ) {
      throw new BadRequestException(
        'Invalid or expired registration challenge. Please request a new challenge.'
      );
    }

    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: {
          id: registerDevice.credentialId,
          rawId: registerDevice.credentialId,
          response: {
            attestationObject: registerDevice.attestationObject,
            clientDataJSON: registerDevice.clientDataJSON,
          },
          type: 'public-key',
          clientExtensionResults: {},
        },
        expectedChallenge: challengeRecord.challenge,
        expectedOrigin: origin,
        expectedRPID: rpId,
        supportedAlgorithmIDs: SUPPORTED_ALGORITHMS,
      });
    } catch (error) {
      console.error(
        '[WebAuthn] Registration verification error:',
        error instanceof Error ? error.message : String(error)
      );
      throw new BadRequestException('WebAuthn registration failed. Please try again.');
    }

    if (!verification.verified) {
      throw new BadRequestException(
        'WebAuthn registration verification failed. The attestation could not be verified.'
      );
    }

    this.removeRegistrationChallenge(registerDevice.deviceId);

    const { id, publicKey, counter } = verification.registrationInfo.credential;
    return await this.trustedDevicesService.createDeviceFromWebAuthn(userId, {
      credentialId: id,
      webauthnPublicKey: Buffer.from(publicKey).toString('base64url'),
      devicePublicKey: registerDevice.devicePublicKey,
      prfInput: registerDevice.prfInput,
      unlockKey: registerDevice.unlockKey,
      encryptedCMK: registerDevice.encryptedCMK,
      deviceName: registerDevice.deviceName,
      counter,
      devicePqPublicKey: registerDevice.devicePqPublicKey,
      encryptedCmkPq: registerDevice.encryptedCmkPq,
    });
  }

  async rewrapDevicePq(
    userId: string,
    deviceId: string,
    request: PqDeviceRewrapRequest
  ): Promise<void> {
    const device = await this.trustedDevicesService.getDeviceByIdForUser(deviceId, userId);
    if (!device) {
      throw new NotFoundException('Trusted device not found');
    }

    const userKeys = await this.e2eeKeysService.findUserKeys(userId);
    if (!userKeys) {
      throw new BadRequestException('User keys not found');
    }

    await this.challengeVerification.verifyChallengeAndSignature({
      signature: request.challengeData.signature,
      timestamp: request.challengeData.timestamp,
      publicKey: userKeys.identityPublicKey,
      payload: {
        devicePqPublicKey: request.devicePqPublicKey,
        encryptedCmkPq: request.encryptedCmkPq,
      },
      pqPublicKey: userKeys.identityPqPublicKey,
      pqSignature: request.challengeData.pqSignature,
    });

    await this.trustedDevicesService.setDevicePqFields(deviceId, userId, {
      devicePqPublicKey: request.devicePqPublicKey,
      encryptedCmkPq: request.encryptedCmkPq,
    });
  }

  private removeChallenge(challengeId: string): void {
    delete this.challengeStore[challengeId];
  }

  private removeRegistrationChallenge(challengeId: string): void {
    delete this.registrationChallengeStore[challengeId];
  }
}
