'use client';

import { useEffect, useRef, useState } from 'react';
import {
  decryptThumbnail,
  fetchFileThumbnailApi,
  FileEntry,
  getDecryptedFileKeyById,
} from '@agam-space/client';
import { getFileIconV2 } from '@/lib/file-mime-icon';
import { cn } from '@/lib/utils';
import { ThumbnailService } from '@/services/thumbnail.service';
import { useThumbnailStore } from '@/store/thumbnail.store';

type ThumbnailData = {
  data: Uint8Array;
  mime: string;
  width: number;
  height: number;
};

type Props = {
  fileEntry: FileEntry;
  className?: string;
  fetchThumbnail?: (fileId: string, revision: number) => Promise<ThumbnailData>;
  fileKey?: Uint8Array;
  enableEnsure?: boolean;
  fit?: 'cover' | 'contain';
};

export function FileThumb({
  fileEntry,
  className,
  fetchThumbnail,
  fileKey,
  enableEnsure = true,
  fit = 'cover',
}: Props) {
  const overrideRevision = useThumbnailStore(state => state.revisions[fileEntry.id]);
  const revision = overrideRevision ?? fileEntry.thumbnailRevision ?? null;
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [visible, setVisible] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '200px' }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || revision == null) {
      setUrl(null);
      setFailed(false);
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;
    setUrl(null);
    setFailed(false);

    void (async () => {
      try {
        const load = fetchThumbnail ?? fetchFileThumbnailApi;
        const key = fileKey ?? (await getDecryptedFileKeyById(fileEntry.id));
        const thumbnail = await load(fileEntry.id, revision);
        const data = await decryptThumbnail(thumbnail.data, key);
        if (cancelled) return;

        objectUrl = URL.createObjectURL(new Blob([data as BlobPart], { type: thumbnail.mime }));
        setUrl(objectUrl);
      } catch (error) {
        console.warn('Failed to load thumbnail', error);
        if (!cancelled) setFailed(true);
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [fileEntry.id, revision, fileKey, fetchThumbnail, visible]);

  useEffect(() => {
    if (!visible || revision != null || failed || !enableEnsure) return;
    ThumbnailService.ensure(fileEntry);
  }, [fileEntry, revision, failed, enableEnsure, visible]);

  return (
    <div
      ref={containerRef}
      className={cn('flex items-center justify-center overflow-hidden', className)}
    >
      {url && !failed ? (
        <img
          src={url}
          alt=''
          className={`h-full w-full ${fit === 'contain' ? 'object-contain' : 'object-cover'}`}
          loading='lazy'
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        <div className='flex items-center justify-center'>
          {getFileIconV2(fileEntry.mime, fileEntry.name)}
        </div>
      )}
    </div>
  );
}
