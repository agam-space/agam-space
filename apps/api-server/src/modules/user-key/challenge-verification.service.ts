import { verifyCmkChallenge } from '@agam-space/core';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';

export interface ChallengeVerificationData {
  timestamp: number;
  signature: string;
  payload: object;
  publicKey: string;
  pqPublicKey?: string | null;
  pqSignature?: string;
}

@Injectable()
export class ChallengeVerificationService {
  private readonly logger = new Logger(ChallengeVerificationService.name);

  private readonly MAX_TIMESTAMP_AGE_MS = 30_000;

  async verifyChallengeAndSignature(data: ChallengeVerificationData): Promise<void> {
    const { timestamp, signature, payload, publicKey, pqPublicKey, pqSignature } = data;

    this.logger.debug(`Verifying challenge and signature for identifier: ${payload}`);

    try {
      await verifyCmkChallenge(
        payload,
        signature,
        publicKey,
        timestamp,
        this.MAX_TIMESTAMP_AGE_MS,
        pqPublicKey ?? undefined,
        pqSignature
      );
    } catch (error) {
      if (this.isPqVerificationError(error)) {
        throw new BadRequestException('Invalid post-quantum signature');
      }

      throw error;
    }
  }

  /**
   * ML-DSA verification throws a raw RangeError for malformed key/signature lengths,
   * so length errors and any post-quantum message are treated as post-quantum failures.
   */
  private isPqVerificationError(error: unknown): boolean {
    if (error instanceof RangeError) {
      return true;
    }
    return error instanceof Error && error.message.includes('post-quantum');
  }
}
