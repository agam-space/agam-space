import { ClientRegistry } from '../registry/client.registry';

export type ThumbnailUpload = {
  data: Uint8Array;
  mime: string;
  width: number;
  height: number;
  version: number;
};

export type ThumbnailData = {
  data: Uint8Array;
  mime: string;
  width: number;
  height: number;
};

function assertRevision(revision: number): number {
  if (!Number.isInteger(revision) || revision < 0) {
    throw new Error(`Invalid thumbnail revision: ${revision}`);
  }
  return revision;
}

function readThumbnailHeaders(response: Response): Omit<ThumbnailData, 'data'> {
  const mime = response.headers.get('x-thumbnail-mime');
  const width = Number(response.headers.get('x-thumbnail-width'));
  const height = Number(response.headers.get('x-thumbnail-height'));

  if (!mime) {
    throw new Error('Missing x-thumbnail-mime header');
  }
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    throw new Error('Invalid thumbnail dimensions in response headers');
  }

  return { mime, width, height };
}

export async function putFileThumbnailApi(
  fileId: string,
  thumbnail: ThumbnailUpload
): Promise<{ revision: number }> {
  const response = await ClientRegistry.getApiClient().fetchRaw(`/v1/files/${fileId}/thumbnail`, {
    method: 'PUT',
    body: thumbnail.data as BodyInit,
    headers: {
      'Content-Type': 'application/octet-stream',
      'x-thumbnail-mime': thumbnail.mime,
      'x-thumbnail-width': String(thumbnail.width),
      'x-thumbnail-height': String(thumbnail.height),
      'x-thumbnail-version': String(thumbnail.version),
    },
  });

  const body = (await response.json()) as { revision?: unknown };
  if (typeof body?.revision !== 'number') {
    throw new Error('Invalid thumbnail upload response');
  }

  return { revision: assertRevision(body.revision) };
}

export async function fetchFileThumbnailApi(
  fileId: string,
  revision: number
): Promise<ThumbnailData> {
  const response = await ClientRegistry.getApiClient().fetchRaw(
    `/v1/files/${fileId}/thumbnail?v=${assertRevision(revision)}`
  );

  return {
    data: new Uint8Array(await response.arrayBuffer()),
    ...readThumbnailHeaders(response),
  };
}

export async function fetchPublicFileThumbnailApi(
  shareId: string,
  accessToken: string,
  fileId: string,
  revision: number
): Promise<ThumbnailData> {
  const response = await ClientRegistry.getApiClient().fetchRaw(
    `/v1/public/share/${shareId}/files/${fileId}/thumbnail?v=${assertRevision(revision)}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  return {
    data: new Uint8Array(await response.arrayBuffer()),
    ...readThumbnailHeaders(response),
  };
}
