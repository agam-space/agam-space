import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import { Clock, Folder, Share2, Star, Trash2 } from 'lucide-react';
import { StorageQuotaCard } from '@/components/explorer/storage-quota';
import { ServerInfo } from '@/components/explorer/server-info';

interface ExplorerSidebarBaseProps {
  onNavigate?: () => void;
}

export function ExplorerSidebarBase({ onNavigate }: ExplorerSidebarBaseProps) {
  const pathname = usePathname();

  return (
    <div className='flex flex-col h-full'>
      <nav className='space-y-1 text-sm'>
        <Link
          href='/explorer'
          onClick={onNavigate}
          className={cn(
            'flex items-center gap-2 px-3 py-2 rounded-md transition-colors',
            pathname.startsWith('/explorer')
              ? 'bg-muted font-medium'
              : 'hover:bg-muted text-muted-foreground'
          )}
        >
          <Folder className='w-4 h-4' />
          <span>My Files</span>
        </Link>

        <Link
          href='/recent'
          onClick={onNavigate}
          className={cn(
            'flex items-center gap-2 px-3 py-2 rounded-md transition-colors',
            pathname.startsWith('/recent')
              ? 'bg-muted font-medium'
              : 'hover:bg-muted text-muted-foreground'
          )}
        >
          <Clock className='w-4 h-4' />
          <span>Recent</span>
        </Link>

        <Link
          href='/favorites'
          onClick={onNavigate}
          className={cn(
            'flex items-center gap-2 px-3 py-2 rounded-md transition-colors',
            pathname.startsWith('/favorites')
              ? 'bg-muted font-medium'
              : 'hover:bg-muted text-muted-foreground'
          )}
        >
          <Star className='w-4 h-4' />
          <span>Favorites</span>
        </Link>

        <Link
          href='/trash'
          onClick={onNavigate}
          className={cn(
            'flex items-center gap-2 px-3 py-2 rounded-md transition-colors',
            pathname.startsWith('/trash')
              ? 'bg-muted font-medium'
              : 'hover:bg-muted text-muted-foreground'
          )}
        >
          <Trash2 className='w-4 h-4' />
          <span>Trash</span>
        </Link>

        <Link
          href='/public-shares'
          onClick={onNavigate}
          className={cn(
            'flex items-center gap-2 px-3 py-2 rounded-md transition-colors',
            pathname.startsWith('/public-shares')
              ? 'bg-muted font-medium'
              : 'hover:bg-muted text-muted-foreground'
          )}
        >
          <Share2 className='w-4 h-4' />
          <span>Public Shares</span>
        </Link>
      </nav>
      <div className='mt-auto space-y-3'>
        <StorageQuotaCard />
        <ServerInfo />
      </div>
    </div>
  );
}
