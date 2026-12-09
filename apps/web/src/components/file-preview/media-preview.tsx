'use client';

import { useEffect, useState } from 'react';
import {
  decryptFileChunks,
  fetchFileChunkApi,
  FileEntry,
  getDecryptedFileKeyById,
  MAX_PREVIEW_SIZE_BYTES,
} from '@agam-space/client';
import { FileX } from 'lucide-react';
import { AudioPreview } from '@/components/file-preview/audio-preview';
import { Button } from '@/components/ui/button';
import { PreviewLoading } from '@/components/file-preview/preview-loading';
import {
  getBlockSizes,
  MediaStreamService,
  resolveChunkSize,
} from '@/services/media-stream.service';
import type { MediaStreamHandle } from '@/services/media-stream.service';
import { isAudio, resolveMediaMime } from '@/utils/mime-helper';

type Props = {
  fileEntry: FileEntry;
  fetchChunk?: (index: number) => Promise<Uint8Array>;
  fileKey?: Uint8Array;
  onDownload?: () => void;
};

function mediaFormat(fileEntry: FileEntry): string {
  const dot = fileEntry.name.lastIndexOf('.');
  return dot > 0 ? fileEntry.name.slice(dot + 1).toUpperCase() : 'Media';
}

async function buildMediaBlob(
  fileEntry: FileEntry,
  fileKey: Uint8Array,
  fetchChunk: (index: number) => Promise<Uint8Array>
): Promise<Blob> {
  const chunks: BlobPart[] = [];
  for await (const chunk of decryptFileChunks({
    fileId: fileEntry.id,
    fileKey,
    totalChunks: fileEntry.chunkCount,
    fetchChunk: (_fileId, index) => fetchChunk(index),
  })) {
    chunks.push(chunk as BlobPart);
  }
  return new Blob(chunks, { type: resolveMediaMime(fileEntry.mime, fileEntry.name) });
}

export function MediaPreview({ fileEntry, fetchChunk, fileKey, onDownload }: Props) {
  const [url, setUrl] = useState<string | null>(null);
  const [failure, setFailure] = useState<'stream' | 'decode' | null>(null);

  useEffect(() => {
    let cancelled = false;
    let handle: MediaStreamHandle | null = null;
    let objectUrl: string | null = null;

    setUrl(null);
    setFailure(null);

    void (async () => {
      try {
        const resolvedKey = fileKey ?? (await getDecryptedFileKeyById(fileEntry.id));
        const resolvedFetch =
          fetchChunk ?? ((index: number) => fetchFileChunkApi(fileEntry.id, index));
        const plaintextSize = fileEntry.metadata?.size ?? fileEntry.size;
        const chunkSize = await resolveChunkSize(fileEntry);
        const blockSizes = getBlockSizes(plaintextSize, fileEntry.chunkCount, chunkSize);

        try {
          if (!blockSizes) throw new Error('Unsupported chunk layout');
          handle = await MediaStreamService.register({
            fileId: fileEntry.id,
            fileKey: resolvedKey,
            fetchChunk: resolvedFetch,
            blockSizes,
            totalSize: plaintextSize,
            mimeType: resolveMediaMime(fileEntry.mime, fileEntry.name),
          });
        } catch {
          if (plaintextSize > MAX_PREVIEW_SIZE_BYTES) throw new Error('Streaming unavailable');
          objectUrl = URL.createObjectURL(
            await buildMediaBlob(fileEntry, resolvedKey, resolvedFetch)
          );
        }

        if (cancelled) {
          handle?.dispose();
          if (objectUrl) URL.revokeObjectURL(objectUrl);
          return;
        }
        setUrl(handle ? `/media/${handle.id}` : objectUrl);
      } catch {
        if (!cancelled) setFailure('stream');
      }
    })();

    return () => {
      cancelled = true;
      handle?.dispose();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [fileEntry, fetchChunk, fileKey]);

  if (failure) {
    return (
      <div className='w-full max-w-md px-4 text-center space-y-3'>
        <div className='flex justify-center'>
          <div className='rounded-full bg-muted/50 p-5 border border-border'>
            <FileX className='w-10 h-10 text-muted-foreground' strokeWidth={1.5} />
          </div>
        </div>
        <h2 className='text-lg font-semibold tracking-tight'>
          {failure === 'stream' ? 'Cannot Stream This File' : 'Cannot Play This File'}
        </h2>
        <p className='text-sm text-muted-foreground'>
          {failure === 'stream'
            ? 'Media streaming is unavailable in this browser or context.'
            : `This ${isAudio(fileEntry.mime, fileEntry.name) ? 'audio' : 'video'} format cannot be decoded by your browser.`}
        </p>
        {onDownload && (
          <Button type='button' variant='secondary' onClick={onDownload}>
            Download file
          </Button>
        )}
      </div>
    );
  }

  if (!url) return <PreviewLoading />;

  if (isAudio(fileEntry.mime, fileEntry.name)) {
    return (
      <AudioPreview
        src={url}
        name={fileEntry.name}
        size={fileEntry.metadata?.size ?? fileEntry.size}
        format={mediaFormat(fileEntry)}
        onError={() => setFailure('decode')}
      />
    );
  }

  return (
    <div className='flex h-full w-full items-center justify-center bg-black'>
      <video
        src={url}
        controls
        playsInline
        preload='metadata'
        className='max-h-full max-w-full'
        onError={() => setFailure('decode')}
      />
    </div>
  );
}
