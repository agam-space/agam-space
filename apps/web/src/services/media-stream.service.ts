import { decryptFileChunk, FileEntry } from '@agam-space/client';
import { ServerConfigService } from '@/services/server-config.service';

const SERVICE_WORKER_TIMEOUT_MS = 5_000;
const DEFAULT_CHUNK_SIZE = 8_000_000;

export type MediaStreamParams = {
  fileId: string;
  fileKey: Uint8Array;
  fetchChunk: (index: number) => Promise<Uint8Array>;
  blockSizes: number[];
  totalSize: number;
  mimeType: string;
};

export type MediaStreamHandle = {
  id: string;
  dispose: () => void;
};

type GetBlocksMessage = {
  type: 'media/getBlocks';
  requestId: string;
  indices: number[];
};

function timeout(ms: number, message: string): Promise<never> {
  return new Promise((_, reject) => {
    setTimeout(() => reject(new Error(message)), ms);
  });
}

async function waitForController(): Promise<ServiceWorker> {
  if (!('serviceWorker' in navigator)) {
    throw new Error('Service worker unavailable');
  }

  await Promise.race([
    navigator.serviceWorker.ready,
    timeout(SERVICE_WORKER_TIMEOUT_MS, 'Service worker not ready'),
  ]);

  if (navigator.serviceWorker.controller) {
    return navigator.serviceWorker.controller;
  }

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Service worker controller unavailable'));
    }, SERVICE_WORKER_TIMEOUT_MS);
    const onControllerChange = () => {
      const controller = navigator.serviceWorker.controller;
      if (!controller) return;
      cleanup();
      resolve(controller);
    };
    const cleanup = () => {
      clearTimeout(timer);
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
  });
}

async function respondWithBlocks(
  params: MediaStreamParams,
  port: MessagePort,
  requestId: string,
  indices: number[]
): Promise<void> {
  try {
    const buffers: ArrayBuffer[] = [];
    for (const index of indices) {
      const encrypted = await params.fetchChunk(index);
      const block = await decryptFileChunk(encrypted, params.fileKey);
      if (block.byteLength !== params.blockSizes[index]) {
        throw new Error(`Unexpected chunk size for ${params.fileId} at index ${index}`);
      }
      buffers.push(
        block.byteOffset === 0 && block.buffer.byteLength === block.byteLength
          ? (block.buffer as ArrayBuffer)
          : (block.slice().buffer as ArrayBuffer)
      );
    }
    port.postMessage({ type: 'media/blocks', requestId, blocks: buffers }, buffers);
  } catch (error) {
    port.postMessage({
      type: 'media/blocks/error',
      requestId,
      message: error instanceof Error ? error.message : 'Failed to load media chunk',
    });
  }
}

export const MediaStreamService = {
  async register(params: MediaStreamParams): Promise<MediaStreamHandle> {
    const controller = await waitForController();
    const id = crypto.randomUUID();
    const channel = new MessageChannel();

    const registered = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        channel.port1.onmessage = null;
        channel.port1.close();
        controller.postMessage({ type: 'media/unregister', id });
        reject(new Error('Media stream registration timed out'));
      }, SERVICE_WORKER_TIMEOUT_MS);
      channel.port1.onmessage = (event: MessageEvent) => {
        const data = event.data as { type?: string; id?: string };
        if (data?.type !== 'media/registered' || data.id !== id) return;
        clearTimeout(timer);
        resolve();
      };
    });

    controller.postMessage(
      {
        type: 'media/register',
        id,
        blockSizes: params.blockSizes,
        totalSize: params.totalSize,
        mimeType: params.mimeType,
      },
      [channel.port2]
    );

    await registered;

    let disposed = false;
    channel.port1.onmessage = (event: MessageEvent) => {
      const data = event.data as GetBlocksMessage | null;
      if (!data || data.type !== 'media/getBlocks' || typeof data.requestId !== 'string') return;
      void respondWithBlocks(params, channel.port1, data.requestId, data.indices);
    };

    return {
      id,
      dispose: () => {
        if (disposed) return;
        disposed = true;
        channel.port1.onmessage = null;
        channel.port1.close();
        controller.postMessage({ type: 'media/unregister', id });
      },
    };
  },
};

export function getBlockSizes(
  totalSize: number,
  chunkCount: number,
  chunkSize: number
): number[] | null {
  if (!Number.isInteger(totalSize) || totalSize <= 0) return null;
  if (!Number.isInteger(chunkCount) || chunkCount <= 0) return null;
  if (!Number.isInteger(chunkSize) || chunkSize <= 0) return null;

  const lastSize = totalSize - chunkSize * (chunkCount - 1);
  if (lastSize <= 0 || lastSize > chunkSize) return null;

  const sizes = new Array<number>(chunkCount).fill(chunkSize);
  sizes[chunkCount - 1] = lastSize;
  return sizes;
}

export async function resolveChunkSize(fileEntry: FileEntry): Promise<number> {
  const extraChunkSize: unknown = fileEntry.metadata?.extra?.chunkSize;
  if (
    typeof extraChunkSize === 'number' &&
    Number.isInteger(extraChunkSize) &&
    extraChunkSize > 0
  ) {
    return extraChunkSize;
  }
  try {
    const config = await ServerConfigService.getConfig();
    const configured = config.upload.chunkSize;
    if (Number.isInteger(configured) && configured > 0) {
      return configured;
    }
  } catch {
    // Fall through to the default when config is unavailable.
  }
  return DEFAULT_CHUNK_SIZE;
}
