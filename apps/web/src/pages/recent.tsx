'use client';

import { useCallback, useEffect, useState } from 'react';
import { History } from 'lucide-react';
import { toast } from 'sonner';
import { decryptFile, FileEntry, fetchRecentFilesApi, formatBytes } from '@agam-space/client';
import { FilePreviewModal } from '@/components/file-preview/file-preview-modal';
import { FileThumb } from '@/components/file-thumb';
import { PageLoader } from '@/components/page-loader';
import { useAccessBootstrap } from '@/hooks/useAccessBootstrap';
import { formatLastSeen } from '@/utils/date-formatter';

export default function RecentRoute() {
  const status = useAccessBootstrap('unlocked');

  if (status === 'loading') return <PageLoader />;
  if (status === 'redirecting') return null;

  return <RecentPage />;
}

function RecentPage() {
  const [loading, setLoading] = useState(true);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [previewingFile, setPreviewingFile] = useState<FileEntry | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const items = await fetchRecentFilesApi();

      const resolved = await Promise.all(
        items.map(async item => {
          try {
            return await decryptFile(item);
          } catch (err) {
            console.error(`Failed to load recent file ${item.id}`, err);
            return null;
          }
        })
      );

      setFiles(resolved.filter((item): item is FileEntry => item !== null));
    } catch (err) {
      console.error('Failed to load recent files', err);
      toast.error('Failed to load Recent files.');
      setFiles([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return (
    <div className='flex flex-col h-full'>
      <div className='flex justify-between items-center px-4 py-2 border-b bg-background'>
        <div className='text-sm text-muted-foreground'>{files.length} file(s)</div>
      </div>

      <main className='flex-1 overflow-y-auto bg-background'>
        {loading ? (
          <div className='p-4 text-muted-foreground'>Loading...</div>
        ) : files.length === 0 ? (
          <div className='flex flex-col items-center justify-center h-full text-center text-muted-foreground'>
            <History className='w-12 h-12 mb-4' />
            <h2 className='text-lg font-semibold'>No recent files</h2>
            <p className='text-sm max-w-sm mt-2'>Files you upload or modify will show up here.</p>
          </div>
        ) : (
          <div className='divide-y'>
            {files.map(entry => (
              <RecentRow
                key={`file-${entry.id}`}
                entry={entry}
                onOpenFile={file => setPreviewingFile(file)}
              />
            ))}
          </div>
        )}
      </main>

      <FilePreviewModal file={previewingFile} onClose={() => setPreviewingFile(null)} />
    </div>
  );
}

function RecentRow({
  entry,
  onOpenFile,
}: {
  entry: FileEntry;
  onOpenFile: (file: FileEntry) => void;
}) {
  const content = (
    <>
      <div className='w-6 flex-shrink-0 flex items-center justify-center'>
        <FileThumb fileEntry={entry} className='h-6 w-6 rounded object-cover' />
      </div>
      <div title={entry.name} className='flex-1 min-w-0 pl-2 truncate'>
        {entry.name}
      </div>
      <div className='w-24 sm:w-32 md:w-40 lg:w-48 xl:w-56 text-right text-muted-foreground pr-6'>
        {entry.size ? formatBytes(entry.size) : ''}
      </div>
      <div className='hidden sm:block sm:w-40 md:w-52 lg:w-64 xl:w-72 text-right text-muted-foreground text-xs pr-6'>
        {entry.updatedAt ? formatLastSeen(entry.updatedAt.toISOString()).relative : ''}
      </div>
    </>
  );

  return (
    <div
      className='select-none transition-colors duration-100 cursor-pointer flex items-center h-12 px-4 text-sm bg-muted/50 hover:bg-muted'
      onClick={() => onOpenFile(entry)}
    >
      {content}
    </div>
  );
}
