import {
  decryptAndMergeFileChunks,
  encryptThumbnail,
  fetchFileChunkApi,
  FileEntry,
  getDecryptedFileKeyById,
  putFileThumbnailApi,
} from '@agam-space/client';
import {
  getBlockSizes,
  MediaStreamService,
  resolveChunkSize,
} from '@/services/media-stream.service';
import { useThumbnailStore } from '@/store/thumbnail.store';
import { resolveMediaMime } from '@/utils/mime-helper';

const MAX_EDGE = 480;
const MAX_EDGE_RETRY = 320;
const WEBP_QUALITY = 0.72;
const WEBP_QUALITY_RETRY = 0.6;
const JPEG_QUALITY = 0.8;
const JPEG_QUALITY_RETRY = 0.6;
const MAX_THUMBNAIL_BYTES = 180 * 1024; // server hard limit is 200KB ciphertext
const MAX_SOURCE_BYTES = 50 * 1024 * 1024;
const GENERATION_TIMEOUT_MS = 10_000;
const CONCURRENCY = 2;
const PDF_WORKER_SRC = '/pdf.worker.mjs';

export type GeneratedThumbnail = {
  data: Uint8Array;
  mime: 'image/webp' | 'image/jpeg';
  width: number;
  height: number;
};

type ThumbnailKind = 'image' | 'video' | 'pdf';

type EncodedBlob = {
  blob: Blob;
  mime: 'image/webp' | 'image/jpeg';
};

const SKIPPED_EXTENSIONS = new Set(['svg', 'heic', 'heif']);
const SKIPPED_MIMES = new Set(['image/svg+xml', 'image/heic', 'image/heif']);
const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'bmp',
  'webp',
  'avif',
  'tif',
  'tiff',
  'ico',
]);
const VIDEO_EXTENSIONS = new Set([
  'mp4',
  'm4v',
  'mov',
  'webm',
  'ogv',
  'mkv',
  'avi',
  'mpg',
  'mpeg',
  '3gp',
]);

function extensionOf(name?: string): string {
  if (!name) return '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function resolveKind(mime: string | undefined, name: string | undefined): ThumbnailKind | null {
  const ext = extensionOf(name);
  const normalizedMime = mime?.toLowerCase() ?? '';
  if (SKIPPED_EXTENSIONS.has(ext) || SKIPPED_MIMES.has(normalizedMime)) return null;
  if (normalizedMime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (normalizedMime.startsWith('video/') || VIDEO_EXTENSIONS.has(ext)) return 'video';
  if (normalizedMime.startsWith('image/') || IMAGE_EXTENSIONS.has(ext)) return 'image';
  return null;
}

export function isEligible(fileEntry: FileEntry): boolean {
  return resolveKind(fileEntry.mime, fileEntry.name) !== null;
}

export function isEligibleFile(file: File): boolean {
  return resolveKind(file.type, file.name) !== null;
}

type Task = () => Promise<void>;

const queue: Task[] = [];
let active = 0;

function drain(): void {
  while (active < CONCURRENCY && queue.length > 0) {
    const task = queue.shift();
    if (!task) return;
    active += 1;
    void task()
      .catch(() => undefined)
      .finally(() => {
        active -= 1;
        drain();
      });
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Thumbnail generation timed out')), ms);
    promise.then(
      value => {
        clearTimeout(timer);
        resolve(value);
      },
      error => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function schedule(
  work: () => Promise<GeneratedThumbnail | null>
): Promise<GeneratedThumbnail | null> {
  return new Promise(resolve => {
    queue.push(async () => {
      try {
        resolve(await withTimeout(work(), GENERATION_TIMEOUT_MS));
      } catch (error) {
        console.warn('Thumbnail generation failed', error);
        resolve(null);
      }
    });
    drain();
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mime: string,
  quality: number
): Promise<Blob | null> {
  return new Promise(resolve => canvas.toBlob(resolve, mime, quality));
}

function drawToCanvas(
  source: CanvasImageSource,
  width: number,
  height: number,
  maxEdge: number
): HTMLCanvasElement | null {
  if (width <= 0 || height <= 0) return null;
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function encodeCanvas(
  canvas: HTMLCanvasElement,
  webpQuality: number,
  jpegQuality: number
): Promise<EncodedBlob | null> {
  const webp = await canvasToBlob(canvas, 'image/webp', webpQuality);
  if (webp?.type === 'image/webp') return { blob: webp, mime: 'image/webp' };
  const jpeg = await canvasToBlob(canvas, 'image/jpeg', jpegQuality);
  return jpeg ? { blob: jpeg, mime: 'image/jpeg' } : null;
}

async function toGenerated(
  canvas: HTMLCanvasElement,
  encoded: EncodedBlob
): Promise<GeneratedThumbnail> {
  return {
    data: new Uint8Array(await encoded.blob.arrayBuffer()),
    mime: encoded.mime,
    width: canvas.width,
    height: canvas.height,
  };
}

async function encodeCanvasWithRetry(
  canvas: HTMLCanvasElement
): Promise<GeneratedThumbnail | null> {
  const first = await encodeCanvas(canvas, WEBP_QUALITY, JPEG_QUALITY);
  if (!first) return null;
  if (first.blob.size <= MAX_THUMBNAIL_BYTES) return toGenerated(canvas, first);

  const retry = drawToCanvas(canvas, canvas.width, canvas.height, MAX_EDGE_RETRY);
  if (!retry) return null;
  const second = await encodeCanvas(retry, WEBP_QUALITY_RETRY, JPEG_QUALITY_RETRY);
  if (!second || second.blob.size > MAX_THUMBNAIL_BYTES) return null;
  return toGenerated(retry, second);
}

async function encodeSource(
  source: CanvasImageSource,
  width: number,
  height: number
): Promise<GeneratedThumbnail | null> {
  const canvas = drawToCanvas(source, width, height, MAX_EDGE);
  if (!canvas) return null;
  return encodeCanvasWithRetry(canvas);
}

async function generateImage(blob: Blob): Promise<GeneratedThumbnail | null> {
  if (blob.size > MAX_SOURCE_BYTES) return null;
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  try {
    return await encodeSource(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

function waitForMediaEvent(
  video: HTMLVideoElement,
  event: 'loadedmetadata' | 'loadeddata' | 'seeked'
): Promise<void> {
  return new Promise((resolve, reject) => {
    const onEvent = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('Video playback failed'));
    };
    const cleanup = () => {
      video.removeEventListener(event, onEvent);
      video.removeEventListener('error', onError);
    };
    video.addEventListener(event, onEvent, { once: true });
    video.addEventListener('error', onError, { once: true });
  });
}

async function captureVideoFrame(src: string): Promise<GeneratedThumbnail | null> {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = src;
  video.load();

  try {
    await withTimeout(waitForMediaEvent(video, 'loadedmetadata'), GENERATION_TIMEOUT_MS);
    if (!video.videoWidth || !video.videoHeight) return null;

    const duration = video.duration;
    const target = Number.isFinite(duration) ? Math.min(1, duration * 0.1) : 0.5;
    if (target > 0 && Math.abs(video.currentTime - target) > 0.01) {
      video.currentTime = target;
      await withTimeout(waitForMediaEvent(video, 'seeked'), GENERATION_TIMEOUT_MS);
    } else if (video.readyState < 2) {
      await withTimeout(waitForMediaEvent(video, 'loadeddata'), GENERATION_TIMEOUT_MS);
    }

    return await encodeSource(video, video.videoWidth, video.videoHeight);
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
}

async function generateVideo(fileEntry: FileEntry): Promise<GeneratedThumbnail | null> {
  const totalSize = fileEntry.metadata?.size ?? fileEntry.size;
  const chunkSize = await resolveChunkSize(fileEntry);
  const blockSizes = getBlockSizes(totalSize, fileEntry.chunkCount, chunkSize);
  if (!blockSizes) return null;

  const fileKey = await getDecryptedFileKeyById(fileEntry.id);
  const handle = await MediaStreamService.register({
    fileId: fileEntry.id,
    fileKey,
    fetchChunk: index => fetchFileChunkApi(fileEntry.id, index),
    blockSizes,
    totalSize,
    mimeType: resolveMediaMime(fileEntry.mime || 'application/octet-stream', fileEntry.name),
  });

  try {
    return await captureVideoFrame(`/media/${handle.id}`);
  } finally {
    handle.dispose();
  }
}

async function generatePdf(data: Uint8Array): Promise<GeneratedThumbnail | null> {
  if (data.byteLength > MAX_SOURCE_BYTES) return null;

  const { pdfjs } = await import('react-pdf');
  pdfjs.GlobalWorkerOptions.workerSrc = PDF_WORKER_SRC;

  const loading = pdfjs.getDocument({ data: data.slice() });
  try {
    const pdf = await loading.promise;
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = MAX_EDGE / Math.max(base.width, base.height);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    await page.render({ canvas, viewport }).promise;

    return await encodeCanvasWithRetry(canvas);
  } finally {
    await loading.destroy();
  }
}

async function generateLocal(kind: ThumbnailKind, file: File): Promise<GeneratedThumbnail | null> {
  if (kind === 'image') return generateImage(file);
  if (kind === 'pdf') {
    if (file.size > MAX_SOURCE_BYTES) return null;
    return generatePdf(new Uint8Array(await file.arrayBuffer()));
  }

  const url = URL.createObjectURL(file);
  try {
    return await captureVideoFrame(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function generateRemote(fileEntry: FileEntry): Promise<GeneratedThumbnail | null> {
  const kind = resolveKind(fileEntry.mime, fileEntry.name);
  if (!kind) return null;
  if (kind === 'video') return generateVideo(fileEntry);

  const size = fileEntry.metadata?.size ?? fileEntry.size;
  if (size > MAX_SOURCE_BYTES) return null;

  const bytes = await decryptAndMergeFileChunks({
    fileId: fileEntry.id,
    totalChunks: fileEntry.chunkCount,
  });
  if (bytes.byteLength > MAX_SOURCE_BYTES) return null;

  if (kind === 'pdf') return generatePdf(bytes);
  return generateImage(
    new Blob([bytes as BlobPart], { type: fileEntry.mime || 'application/octet-stream' })
  );
}

const prepared = new Map<string, Promise<GeneratedThumbnail | null>>();
const inFlight = new Set<string>();
const attempted = new Set<string>();

async function uploadThumbnail(fileId: string, generated: GeneratedThumbnail): Promise<number> {
  const fileKey = await getDecryptedFileKeyById(fileId);
  const data = await encryptThumbnail(generated.data, fileKey);
  const { revision } = await putFileThumbnailApi(fileId, {
    data,
    mime: generated.mime,
    width: generated.width,
    height: generated.height,
    version: 1,
  });
  return revision;
}

export const ThumbnailService = {
  isEligible,
  isEligibleFile,

  prepare(uploadId: string, file: File): void {
    const kind = resolveKind(file.type, file.name);
    if (!kind) return;
    prepared.set(
      uploadId,
      schedule(() => generateLocal(kind, file))
    );
  },

  async flush(uploadId: string, fileEntry: FileEntry): Promise<void> {
    const pending = prepared.get(uploadId);
    if (!pending) return;
    prepared.delete(uploadId);

    try {
      const generated = await pending;
      if (!generated) return;
      const revision = await uploadThumbnail(fileEntry.id, generated);
      useThumbnailStore.getState().setRevision(fileEntry.id, revision);
    } catch (error) {
      console.warn('Thumbnail upload failed', error);
    }
  },

  discard(uploadId: string): void {
    prepared.delete(uploadId);
  },

  ensure(fileEntry: FileEntry): void {
    const { id } = fileEntry;
    if (fileEntry.thumbnailRevision != null) return;
    if (useThumbnailStore.getState().revisions[id] != null) return;
    if (!isEligible(fileEntry)) return;
    if (inFlight.has(id) || attempted.has(id)) return;

    inFlight.add(id);
    attempted.add(id);
    useThumbnailStore.getState().setStatus(id, 'queued');

    void (async () => {
      try {
        const generated = await schedule(() => generateRemote(fileEntry));
        if (!generated) {
          useThumbnailStore.getState().setStatus(id, 'failed');
          return;
        }
        const revision = await uploadThumbnail(id, generated);
        useThumbnailStore.getState().setRevision(id, revision);
      } catch (error) {
        console.warn('Thumbnail generation failed', error);
        useThumbnailStore.getState().setStatus(id, 'failed');
      } finally {
        inFlight.delete(id);
      }
    })();
  },
};
