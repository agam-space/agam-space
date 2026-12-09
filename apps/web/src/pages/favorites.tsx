'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Folder, Star } from 'lucide-react';
import { toast } from 'sonner';
import {
  fetchFavoritesApi,
  FileEntry,
  FolderEntry,
  formatBytes,
  getFileDecrypted,
  getFolderInfo,
} from '@agam-space/client';
import { FilePreviewModal } from '@/components/file-preview/file-preview-modal';
import { FileThumb } from '@/components/file-thumb';
import { PageLoader } from '@/components/page-loader';
import { useAccessBootstrap } from '@/hooks/useAccessBootstrap';
import { useFavoritesStore } from '@/store/favorites.store';

type FavoriteEntry = {
  entry: FileEntry | FolderEntry;
  favoritedAt: Date;
};

export default function FavoritesRoute() {
  const status = useAccessBootstrap('unlocked');

  if (status === 'loading') return <PageLoader />;
  if (status === 'redirecting') return null;

  return <FavoritesPage />;
}

function FavoritesPage() {
  const [loading, setLoading] = useState(true);
  const [favorites, setFavorites] = useState<FavoriteEntry[]>([]);
  const [previewingFile, setPreviewingFile] = useState<FileEntry | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const items = await fetchFavoritesApi();

      const resolved = await Promise.all(
        items.map(async item => {
          try {
            const entry =
              item.itemType === 'folder'
                ? await getFolderInfo(item.itemId)
                : await getFileDecrypted(item.itemId);

            return { entry, favoritedAt: new Date(item.favoritedAt) };
          } catch (err) {
            console.error(`Failed to load favorite ${item.itemId}`, err);
            return null;
          }
        })
      );

      setFavorites(resolved.filter((item): item is FavoriteEntry => item !== null));
    } catch (err) {
      console.error('Failed to load favorites', err);
      toast.error('Failed to load Favorites.');
      setFavorites([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handleUnfavorite = async (entry: FileEntry | FolderEntry) => {
    const itemType: 'file' | 'folder' = entry.isFolder ? 'folder' : 'file';
    try {
      await useFavoritesStore.getState().remove(itemType, entry.id);
      setFavorites(prev => prev.filter(f => f.entry.id !== entry.id));
      toast.success('Removed from favorites');
    } catch {
      toast.error('Failed to remove favorite');
    }
  };

  return (
    <div className='flex flex-col h-full'>
      <div className='flex justify-between items-center px-4 py-2 border-b bg-background'>
        <div className='text-sm text-muted-foreground'>{favorites.length} favorite(s)</div>
      </div>

      <main className='flex-1 overflow-y-auto bg-background'>
        {loading ? (
          <div className='p-4 text-muted-foreground'>Loading...</div>
        ) : favorites.length === 0 ? (
          <div className='flex flex-col items-center justify-center h-full text-center text-muted-foreground'>
            <Star className='w-12 h-12 mb-4' />
            <h2 className='text-lg font-semibold'>No favorites yet</h2>
            <p className='text-sm max-w-sm mt-2'>
              Star files and folders to find them quickly here.
            </p>
          </div>
        ) : (
          <div className='divide-y'>
            {favorites.map(({ entry }) => (
              <FavoriteRow
                key={`${entry.isFolder ? 'folder' : 'file'}-${entry.id}`}
                entry={entry}
                onOpenFile={file => setPreviewingFile(file)}
                onUnfavorite={() => handleUnfavorite(entry)}
              />
            ))}
          </div>
        )}
      </main>

      <FilePreviewModal file={previewingFile} onClose={() => setPreviewingFile(null)} />
    </div>
  );
}

function FavoriteRow({
  entry,
  onOpenFile,
  onUnfavorite,
}: {
  entry: FileEntry | FolderEntry;
  onOpenFile: (file: FileEntry) => void;
  onUnfavorite: () => void;
}) {
  const icon = entry.isFolder ? (
    <Folder className='w-5 h-5 text-brand' />
  ) : (
    <FileThumb fileEntry={entry} className='h-6 w-6 rounded object-cover' />
  );

  const content = (
    <>
      <div className='w-6 flex-shrink-0 flex items-center justify-center'>{icon}</div>
      <div title={entry.name} className='flex-1 min-w-0 pl-2 truncate'>
        {entry.name}
      </div>
      <div className='w-24 sm:w-32 md:w-40 lg:w-48 xl:w-56 text-right text-muted-foreground pr-6'>
        {!entry.isFolder && entry.size ? formatBytes(entry.size) : ''}
      </div>
      <div className='hidden sm:block sm:w-40 md:w-52 lg:w-64 xl:w-72 text-right text-muted-foreground text-xs pr-6'>
        {entry.updatedAt ? formatDate(entry.updatedAt) : ''}
      </div>
      <div className='w-10 flex justify-center'>
        <button
          className='p-1 rounded hover:bg-muted-foreground/20 transition-colors text-gold'
          onClick={e => {
            e.preventDefault();
            e.stopPropagation();
            onUnfavorite();
          }}
          aria-label='Remove from favorites'
          title='Remove from favorites'
        >
          <Star className='w-4 h-4 fill-current' />
        </button>
      </div>
    </>
  );

  const className =
    'select-none transition-colors duration-100 cursor-pointer flex items-center h-12 px-4 text-sm bg-muted/50 hover:bg-muted';

  if (entry.isFolder) {
    return (
      <Link href={`/explorer/${entry.id}`} className={className}>
        {content}
      </Link>
    );
  }

  return (
    <div className={className} onClick={() => onOpenFile(entry)}>
      {content}
    </div>
  );
}

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date(date));
}
