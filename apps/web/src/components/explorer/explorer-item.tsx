'use client';

import { useRouter } from 'next/navigation';
import { useRef } from 'react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { cn } from '@/lib/utils';
import {
  Folder,
  MoreVertical,
  ExternalLink,
  Download,
  Pencil,
  FolderInput,
  RefreshCw,
  Trash2,
  RotateCcw,
  X,
  Share2,
  Star,
} from 'lucide-react';
import { ClientRegistry, ContentEntry, FileEntry, formatBytes } from '@agam-space/client';
import { FileThumb } from '@/components/file-thumb';
import { toast } from 'sonner';
import { useDownloadStore } from '@/store/download-store';
import { useState } from 'react';
import { RenameDialog } from '@/components/explorer/rename-dialog';
import { CreatePublicShareDialog } from '@/components/explorer/create-public-share-dialog';
import { useIsCoarsePointer } from '@/hooks/use-is-coarse-pointer';
import { findHighlightRange } from '@/utils/filter-entries';

type ExplorerItemProps = {
  entry: ContentEntry;
  view: 'grid' | 'list';
  href?: string;
  selected?: boolean;
  multiSelect?: boolean;
  isTrashView?: boolean;
  /** Active filter text; the matched part of the name is highlighted. */
  highlight?: string;
  /** True when at least one item in the list is currently selected. */
  hasSelection?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  /** Adds/removes this item from selection without affecting others - used for touch tap-to-toggle while `hasSelection` is true. */
  onToggleSelect?: () => void;
  onTrash?: (id: string, isFolder: boolean) => void;
  onRestore?: () => void;
  onDeletePermanent?: () => void;
  onDoubleClick?: () => void;
  checkIfNameExists?: (id: string, isFolder: boolean, newName: string) => boolean;
  onRename?: (id: string, isFolder: boolean, newName: string) => void;
  onMove?: (entry: ContentEntry) => void;
  onContextOpen?: () => void;
  onContextClose?: () => void;
  onRecomputeSize?: (entry: ContentEntry) => Promise<void> | void;
  /** True when this item is in the user's favorites. */
  isFavorite?: boolean;
  /** Called when the user toggles the favorite star on this item. */
  onToggleFavorite?: () => void;
};

export function ExplorerItem({
  entry,
  view,
  href,
  // setSelectedId,
  onTrash,
  multiSelect = false,
  selected = false,
  // onToggleSelect,
  isTrashView = false,
  onRestore,
  onDeletePermanent,
  hasSelection = false,
  onClick = () => {},
  onToggleSelect,
  onDoubleClick,
  checkIfNameExists,
  onRename = () => {},
  onMove = () => {},
  onContextOpen = () => {},
  onContextClose = () => {},
  onRecomputeSize = async () => {},
  highlight,
  isFavorite = false,
  onToggleFavorite = () => {},
}: ExplorerItemProps) {
  const router = useRouter();
  const contextMenuTriggerRef = useRef<HTMLDivElement>(null);
  const isCoarsePointer = useIsCoarsePointer();

  const [showRenameDialog, setShowRenameDialog] = useState(false);
  const [showShareDialog, setShowShareDialog] = useState(false);

  // Opens the folder/file - used by desktop double-click and, on touch
  // devices, by a plain tap (double-tap isn't a discoverable mobile gesture).
  const handleOpen = () => {
    if (entry.isFolder && href) router.push(href);
    else if (!entry.isFolder) onDoubleClick?.();
  };

  // On touch: no selection yet -> tap opens; already in selection mode
  // (from a long-press, via the context menu) -> tap toggles this item.
  // On mouse: unchanged, delegates to the caller's select/range-select logic.
  const handleTap = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isCoarsePointer) {
      if (hasSelection) onToggleSelect?.();
      else handleOpen();
    } else {
      onClick?.(e);
    }
  };

  const triggerContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    // Programmatically trigger the context menu
    const syntheticEvent = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: e.clientX,
      clientY: e.clientY,
    });

    contextMenuTriggerRef.current?.dispatchEvent(syntheticEvent);
  };

  const isPdfEntry =
    !entry.isFolder &&
    (entry.mime === 'application/pdf' || entry.name.toLowerCase().endsWith('.pdf'));

  const renderName = () => {
    const range = highlight ? findHighlightRange(entry.name, highlight) : null;
    if (!range) return entry.name;

    return (
      <>
        {entry.name.slice(0, range.start)}
        <span className='bg-gold/25 rounded-sm px-0.5'>
          {entry.name.slice(range.start, range.end)}
        </span>
        {entry.name.slice(range.end)}
      </>
    );
  };

  const handleDownload = async () => {
    try {
      const fileEntry = entry as FileEntry;
      const item = ClientRegistry.getDownloadManager().enqueue(fileEntry);

      useDownloadStore.getState().addDownload({
        id: item.id,
        fileName: fileEntry.name,
        totalBytes: fileEntry.size,
        downloadedBytes: 0,
        progress: 0,
        status: 'pending',
      });
    } catch (err) {
      console.error(err);
      toast.error('Download failed');
    }
  };

  const content =
    view === 'grid' ? (
      <div
        onClick={handleTap}
        className={cn(
          'select-none transition-all duration-150 cursor-pointer',
          'group relative flex flex-col overflow-hidden rounded-lg border hover:shadow-sm',
          selected ? 'border-brand ring-1 ring-brand bg-brand/10' : 'bg-muted/50 hover:bg-muted'
        )}
      >
        <div className='relative aspect-[4/3] w-full overflow-hidden bg-muted'>
          {entry.isFolder ? (
            <div className='flex h-full w-full items-center justify-center'>
              <Folder className='w-10 h-10 text-brand' />
            </div>
          ) : (
            <FileThumb
              fileEntry={entry}
              className='absolute inset-0'
              fit={isPdfEntry ? 'contain' : 'cover'}
            />
          )}
          <button
            className={cn(
              'absolute top-1 left-1 p-1 rounded-md bg-background/80 backdrop-blur-sm hover:bg-muted-foreground/20 transition-colors',
              isFavorite
                ? 'text-gold'
                : 'text-muted-foreground opacity-0 group-hover:opacity-100 focus:opacity-100'
            )}
            onClick={e => {
              e.preventDefault();
              e.stopPropagation();
              onToggleFavorite();
            }}
            aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
            title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
          >
            <Star className={cn('w-4 h-4', isFavorite && 'fill-current')} />
          </button>
          <button
            className='absolute top-1 right-1 p-1 rounded-md bg-background/80 backdrop-blur-sm hover:bg-muted-foreground/20 transition-colors'
            onClick={triggerContextMenu}
            aria-label='More actions'
          >
            <MoreVertical className='w-4 h-4 text-muted-foreground' />
          </button>
        </div>
        <div className='flex flex-col gap-0.5 p-2'>
          <div title={entry.name} className='truncate w-full text-sm font-medium text-foreground'>
            {renderName()}
          </div>
          {!entry.isFolder && entry.size ? (
            <span className='text-[10px] text-muted-foreground'>{formatBytes(entry.size)}</span>
          ) : null}
        </div>
      </div>
    ) : (
      <div
        className={cn(
          'group select-none transition-colors duration-100 cursor-pointer flex items-center h-12 px-4 pr-8 text-sm',
          selected ? 'bg-brand/20' : 'bg-muted/50 hover:bg-muted'
        )}
        onClick={handleTap}
      >
        {/* column 1: preview / folder icon */}
        <div className='w-6 flex-shrink-0 flex items-center justify-center'>
          {entry.isFolder ? (
            <Folder className='w-5 h-5 text-brand' />
          ) : (
            <FileThumb
              fileEntry={entry}
              className='h-6 w-6 rounded object-cover'
              fit={isPdfEntry ? 'contain' : 'cover'}
            />
          )}
        </div>

        {/* column 2: name */}
        <div title={entry.name} className='flex-1 min-w-0 pl-2 truncate'>
          {renderName()}
        </div>

        {/* column 3: size */}
        <div className='w-24 sm:w-32 md:w-40 lg:w-48 xl:w-56 text-right text-muted-foreground pr-6'>
          {!entry.isFolder && entry.size ? formatBytes(entry.size) : ''}
        </div>

        {/* column 4: modified */}
        <div className='hidden sm:block sm:w-40 md:w-52 lg:w-64 xl:w-72 text-right text-muted-foreground text-xs pr-6'>
          {entry.updatedAt ? formatDate(entry.updatedAt) : ''}
        </div>

        {/* column 5: actions */}
        <div className='w-12 sm:w-16 md:w-20 lg:w-24 flex justify-center items-center gap-0.5'>
          <button
            className={cn(
              'p-1 rounded hover:bg-muted-foreground/20 transition-colors',
              isFavorite
                ? 'text-gold'
                : 'text-muted-foreground opacity-0 group-hover:opacity-100 focus:opacity-100'
            )}
            onClick={e => {
              e.preventDefault();
              e.stopPropagation();
              onToggleFavorite();
            }}
            aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
            title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
          >
            <Star className={cn('w-4 h-4', isFavorite && 'fill-current')} />
          </button>
          <button
            className='p-1 rounded hover:bg-muted-foreground/20 transition-colors'
            onClick={triggerContextMenu}
          >
            <MoreVertical className='w-4 h-4 text-muted-foreground' />
          </button>
        </div>
      </div>
    );

  return (
    <>
      <ContextMenu
        onOpenChange={open => {
          if (open) {
            onContextOpen?.(); // Notify parent
          } else if (!isCoarsePointer) {
            // On touch, the long-press that opens this menu doubles as
            // "enter selection mode" - keep the item selected once the
            // menu closes. Desktop right-click keeps the existing
            // select-only-while-menu-is-open behavior.
            onContextClose?.();
          }
        }}
      >
        <ContextMenuTrigger asChild>
          <div ref={contextMenuTriggerRef} onDoubleClick={handleOpen} className='cursor-pointer'>
            {content}
          </div>
        </ContextMenuTrigger>

        <ContextMenuContent className='w-48'>
          {isTrashView ? (
            <>
              <ContextMenuItem onClick={onRestore}>
                <RotateCcw className='w-4 h-4 mr-2' />
                Restore
              </ContextMenuItem>
              <ContextMenuItem onClick={onDeletePermanent} className='text-destructive'>
                <X className='w-4 h-4 mr-2' />
                Delete permanently
              </ContextMenuItem>
            </>
          ) : (
            <>
              {entry.isFolder && (
                <ContextMenuItem onClick={() => href && window.open(href, '_blank')}>
                  <ExternalLink className='w-4 h-4 mr-2' />
                  Open in New Tab
                </ContextMenuItem>
              )}
              {!entry.isFolder && (
                <ContextMenuItem onClick={handleDownload}>
                  <Download className='w-4 h-4 mr-2' />
                  Download
                </ContextMenuItem>
              )}
              <ContextMenuSeparator />
              <ContextMenuItem onClick={() => setShowRenameDialog(true)}>
                <Pencil className='w-4 h-4 mr-2' />
                Rename
              </ContextMenuItem>
              <ContextMenuItem onClick={() => setShowShareDialog(true)}>
                <Share2 className='w-4 h-4 mr-2' />
                Public Share
              </ContextMenuItem>
              <ContextMenuItem onClick={() => onToggleFavorite()}>
                <Star className='w-4 h-4 mr-2' />
                {isFavorite ? 'Remove from favorites' : 'Add to favorites'}
              </ContextMenuItem>
              <ContextMenuItem onClick={() => onMove(entry)}>
                <FolderInput className='w-4 h-4 mr-2' />
                Move
              </ContextMenuItem>
              {entry.isFolder && (
                <ContextMenuItem onClick={() => onRecomputeSize(entry)}>
                  <RefreshCw className='w-4 h-4 mr-2' />
                  Refresh size
                </ContextMenuItem>
              )}
              <ContextMenuItem
                onClick={() => onTrash?.(entry.id, entry.isFolder)}
                className='text-destructive'
              >
                <Trash2 className='w-4 h-4 mr-2' />
                Trash
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>
      <RenameDialog
        open={showRenameDialog}
        entryId={entry.id}
        isFolder={entry.isFolder}
        currentName={entry.name}
        onClose={() => setShowRenameDialog(false)}
        onRename={onRename}
        checkNameExists={checkIfNameExists ?? (() => true)}
      />
      <CreatePublicShareDialog
        open={showShareDialog}
        onClose={() => setShowShareDialog(false)}
        itemId={entry.id}
        itemName={entry.name}
        itemType={entry.isFolder ? 'folder' : 'file'}
      />
    </>
  );
}

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date(date));
}
