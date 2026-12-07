import {
  createPublicShareApi,
  listPublicSharesApi,
  revokePublicShareApi,
  setPublicShareActiveApi,
} from '../api';
import { PublicShareCrypto } from './public-share-crypto';
import { CreatePublicShare } from '@agam-space/shared-types';

export interface CreatePublicShareOptions {
  itemId: string;
  itemType: 'folder' | 'file';
  password?: string;
  expiresAt?: Date;
  maxAccess?: number | null;
}

export interface PublicShareResult {
  shareId: string;
  shareUrl: string;
  clientKey: string;
}

export class PublicShareService {
  static async createShare(
    options: CreatePublicShareOptions,
    itemKey: Uint8Array
  ): Promise<PublicShareResult> {
    const { itemId, itemType, password, expiresAt, maxAccess } = options;
    if (!itemKey) {
      throw new Error('Item key is required to create a public share');
    }

    const clientKey = PublicShareCrypto.generateClientKey();
    const serverShareKey = PublicShareCrypto.generateServerShareKey();
    const salt = PublicShareCrypto.generateSalt();

    const wrapKey = await PublicShareCrypto.deriveWrapKey(
      clientKey,
      serverShareKey,
      salt,
      password
    );
    const wrappedItemKey = await PublicShareCrypto.wrapKey(itemKey, wrapKey);

    const payload: CreatePublicShare = {
      itemId,
      itemType,
      serverShareKey,
      wrappedItemKey,
      salt,
      password,
      expiresAt: expiresAt?.toISOString(),
      maxAccess: maxAccess ?? null,
    };

    const response = await createPublicShareApi(payload);

    const shareUrl = PublicShareCrypto.buildShareUrl(response.id, clientKey);

    return {
      shareId: response.id,
      shareUrl,
      clientKey,
    };
  }

  static async revokeShare(shareId: string): Promise<void> {
    await revokePublicShareApi(shareId);
  }

  static async setActive(shareId: string, isActive: boolean): Promise<void> {
    await setPublicShareActiveApi(shareId, isActive);
  }

  static async listShares() {
    return await listPublicSharesApi();
  }
}
