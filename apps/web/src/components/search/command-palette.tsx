'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { useRouter } from 'next/router';
import Link from 'next/link';
import { Folder, Lock, Search, ShieldCheck, X } from 'lucide-react';
import {
  decryptFile,
  fetchRecentFilesApi,
  formatBytes,
  type FileEntry,
  type SearchIndexEntry,
  type SearchMatchRange,
} from '@agam-space/client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { getFileIconV2 } from '@/lib/file-mime-icon';
import { cn } from '@/lib/utils';
import { SearchService } from '@/services/search.service';
import { useSearchStore } from '@/store/search.store';
import { formatLastSeen } from '@/utils/date-formatter';

const ROW_ID_PREFIX = 'search-palette-option';
const RESULTS_ID = 'search-palette-results';
const RECENT_LIMIT = 8;

type PaletteEntry = SearchIndexEntry & {
  nameRanges: SearchMatchRange[];
  pathRanges: SearchMatchRange[];
};

type PaletteGroup = 'files' | 'folders' | 'recent';

interface PaletteRow {
  key: string;
  group: PaletteGroup;
  entry: PaletteEntry;
}

interface PaletteSection {
  key: PaletteGroup;
  label: string;
  rows: PaletteRow[];
}

function renderHighlight(text: string, ranges: SearchMatchRange[]) {
  if (ranges.length === 0) return text;

  const parts: ReactNode[] = [];
  let cursor = 0;

  ranges.forEach((range, index) => {
    const start = Math.max(0, Math.min(text.length, range.start));
    const end = Math.max(start, Math.min(text.length, range.end));

    if (start > cursor) parts.push(text.slice(cursor, start));
    if (end > start) {
      parts.push(
        <mark key={`${index}-${start}`} className='rounded-sm bg-brand/20 px-0.5 text-inherit'>
          {text.slice(start, end)}
        </mark>
      );
    }
    cursor = Math.max(cursor, end);
  });

  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

function recentEntry(file: FileEntry): PaletteEntry {
  return {
    id: file.id,
    parentId: file.parentId || null,
    kind: 'file',
    name: file.name,
    path: '',
    size: file.size ?? null,
    createdAt: file.createdAt?.toISOString() ?? '',
    updatedAt: file.updatedAt?.toISOString() ?? '',
    thumbnailRevision: file.thumbnailRevision ?? null,
    nameRanges: [],
    pathRanges: [],
  };
}

export function CommandPalette() {
  const router = useRouter();

  const open = useSearchStore(s => s.open);
  const query = useSearchStore(s => s.query);
  const results = useSearchStore(s => s.results);
  const status = useSearchStore(s => s.status);
  const progress = useSearchStore(s => s.progress);
  const error = useSearchStore(s => s.error);
  const setOpen = useSearchStore(s => s.setOpen);
  const setQuery = useSearchStore(s => s.setQuery);
  const setResults = useSearchStore(s => s.setResults);

  const [input, setInput] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [recent, setRecent] = useState<FileEntry[] | null>(null);
  const [recentLoading, setRecentLoading] = useState(false);

  const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const closePalette = useCallback(() => {
    setOpen(false);
    setInput('');
    setQuery('');
    setResults([]);
    setSelectedIndex(0);
  }, [setOpen, setQuery, setResults]);

  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (next) {
        setOpen(true);
        return;
      }
      closePalette();
    },
    [closePalette, setOpen]
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (event.key.toLowerCase() !== 'k') return;

      event.preventDefault();
      if (useSearchStore.getState().open) {
        closePalette();
      } else {
        setOpen(true);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [closePalette, setOpen]);

  useEffect(() => {
    if (!open) return;
    SearchService.start();
  }, [open]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(input.trim());
      setSelectedIndex(0);
    }, 40);

    return () => clearTimeout(timer);
  }, [input, setQuery]);

  const indexedProgress = Math.floor(progress.done / 500);

  useEffect(() => {
    if (!open) return;
    if (!query) {
      setResults([]);
      return;
    }

    setResults(SearchService.search(query));
  }, [open, query, status, indexedProgress, setResults]);

  useEffect(() => {
    if (!open || query || status === 'locked' || status === 'error') return;
    if (recent !== null || recentLoading) return;

    let cancelled = false;
    setRecentLoading(true);

    void (async () => {
      try {
        const items = await fetchRecentFilesApi(RECENT_LIMIT);
        const decrypted = await Promise.all(
          items.map(async item => {
            try {
              return await decryptFile(item);
            } catch {
              return null;
            }
          })
        );
        if (!cancelled) {
          setRecent(decrypted.filter((item): item is FileEntry => item !== null));
        }
      } catch {
        if (!cancelled) setRecent([]);
      } finally {
        if (!cancelled) setRecentLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, query, status, recent]);

  const sections = useMemo<PaletteSection[]>(() => {
    if (!query) {
      const rows = (recent ?? []).map((file): PaletteRow => ({
        key: `recent:${file.id}`,
        group: 'recent',
        entry: recentEntry(file),
      }));
      return rows.length > 0 ? [{ key: 'recent', label: 'Recent files', rows }] : [];
    }

    const toRow = (
      entry: SearchIndexEntry,
      nameRanges: SearchMatchRange[],
      pathRanges: SearchMatchRange[]
    ): PaletteRow => ({
      key: `${entry.kind}:${entry.id}`,
      group: entry.kind === 'folder' ? 'folders' : 'files',
      entry: { ...entry, nameRanges, pathRanges },
    });

    return [
      {
        key: 'files' as const,
        label: 'Files',
        rows: results
          .filter(result => result.entry.kind === 'file')
          .map(result => toRow(result.entry, result.nameRanges, result.pathRanges)),
      },
      {
        key: 'folders' as const,
        label: 'Folders',
        rows: results
          .filter(result => result.entry.kind === 'folder')
          .map(result => toRow(result.entry, result.nameRanges, result.pathRanges)),
      },
    ].filter(section => section.rows.length > 0);
  }, [query, results, recent]);

  const rows = useMemo(() => sections.flatMap(section => section.rows), [sections]);

  useEffect(() => {
    setSelectedIndex(current => (current >= rows.length ? 0 : current));
  }, [rows.length]);

  useEffect(() => {
    rowRefs.current[selectedIndex]?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  const openEntry = useCallback(
    (entry: PaletteEntry) => {
      closePalette();

      if (entry.kind === 'folder') {
        void router.push(`/explorer/${entry.id}`);
        return;
      }

      void router.push(`/explorer/${entry.parentId ?? ''}?preview=${entry.id}`);
    },
    [closePalette, router]
  );

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (rows.length > 0) {
        setSelectedIndex(current => (current + 1) % rows.length);
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (rows.length > 0) {
        setSelectedIndex(current => (current - 1 + rows.length) % rows.length);
      }
      return;
    }

    if (event.key === 'Enter') {
      const row = rows[selectedIndex];
      if (!row) return;
      event.preventDefault();
      openEntry(row.entry);
    }
  };

  const isLocked = status === 'locked';
  const isBuilding = status === 'building';
  const isError = status === 'error';
  const percent =
    progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : null;

  const activeOptionId =
    rows.length > 0 ? `${ROW_ID_PREFIX}-${Math.min(selectedIndex, rows.length - 1)}` : undefined;

  let rowIndex = 0;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        hideClose
        className='grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-0 overflow-hidden bg-background p-0 sm:top-[16%] sm:max-w-[640px] sm:translate-y-0 sm:rounded-xl max-sm:inset-0 max-sm:left-0 max-sm:top-0 max-sm:h-[100dvh] max-sm:max-h-none max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:border-0'
      >
        <div className='row-start-1 flex h-14 items-center gap-2 border-b px-3'>
          <DialogTitle className='sr-only'>Search files and folders</DialogTitle>
          <DialogDescription className='sr-only'>
            Search file and folder names. Search stays on your device.
          </DialogDescription>
          <Search className='h-4 w-4 shrink-0 text-muted-foreground' aria-hidden='true' />
          <Input
            autoFocus
            value={input}
            onChange={event => setInput(event.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder='Search files and folders'
            aria-label='Search files and folders'
            role='combobox'
            aria-expanded={open}
            aria-controls={RESULTS_ID}
            aria-autocomplete='list'
            aria-activedescendant={activeOptionId}
            className='h-10 border-0 bg-transparent px-0 text-base shadow-none focus-visible:border-0 focus-visible:ring-0'
          />
          {input && (
            <button
              type='button'
              onClick={() => {
                setInput('');
                setQuery('');
                setResults([]);
                setSelectedIndex(0);
              }}
              className='rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground'
              aria-label='Clear search'
            >
              <X className='h-4 w-4' />
            </button>
          )}
        </div>

        <div
          className={cn(
            'row-start-2 flex items-center justify-between gap-3 border-b bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground',
            !isBuilding && 'hidden'
          )}
        >
          <span>{percent === null ? 'Indexing…' : `Indexing… ${percent}%`}</span>
          <span className='truncate'>Results may be incomplete while indexing</span>
        </div>

        <div
          id={RESULTS_ID}
          role='listbox'
          aria-label='Search results'
          className='row-start-3 min-h-0 overflow-y-auto p-2 sm:max-h-[26rem]'
        >
          {isLocked ? (
            <div className='flex flex-col items-center gap-2 px-6 py-10 text-center'>
              <Lock className='h-6 w-6 text-muted-foreground' aria-hidden='true' />
              <p className='text-sm font-medium'>Unlock to search</p>
              <p className='text-xs text-muted-foreground'>
                Your index is encrypted with your key and loads after unlock.
              </p>
              <Button asChild size='sm' variant='outline' className='mt-1'>
                <Link href='/e2ee/unlock'>Unlock</Link>
              </Button>
            </div>
          ) : isError ? (
            <div className='flex flex-col items-center gap-2 px-6 py-10 text-center'>
              <p className='text-sm font-medium'>Search unavailable</p>
              <p className='text-xs text-muted-foreground'>
                {error ?? 'The index could not be built.'}
              </p>
              <Button
                size='sm'
                variant='outline'
                className='mt-1'
                onClick={() => SearchService.retry()}
              >
                Retry
              </Button>
            </div>
          ) : !query ? (
            recentLoading ? (
              <div className='px-3 py-8 text-center text-sm text-muted-foreground'>Loading…</div>
            ) : rows.length === 0 ? (
              <div className='px-6 py-10 text-center text-sm text-muted-foreground'>
                No recent files yet.
              </div>
            ) : (
              sections.map(section => (
                <div key={section.key}>
                  <div
                    role='presentation'
                    className='px-2 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground'
                  >
                    {section.label}
                  </div>
                  {section.rows.map(row => {
                    const index = rowIndex++;
                    return renderRow(row, index);
                  })}
                </div>
              ))
            )
          ) : rows.length === 0 ? (
            <div className='px-6 py-10 text-center text-sm text-muted-foreground'>
              No matches — search covers names and folders, not file contents.
            </div>
          ) : (
            sections.map(section => (
              <div key={section.key}>
                <div
                  role='presentation'
                  className='px-2 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground'
                >
                  {section.label}
                </div>
                {section.rows.map(row => {
                  const index = rowIndex++;
                  return renderRow(row, index);
                })}
              </div>
            ))
          )}
        </div>

        <div className='row-start-4 flex items-center justify-between gap-3 border-t px-3 py-2 text-xs text-muted-foreground'>
          <span className='flex items-center gap-1.5'>
            <ShieldCheck className='h-3.5 w-3.5' aria-hidden='true' />
            Search stays on your device
          </span>
          <span className='hidden items-center gap-3 sm:flex'>
            <span>↑↓ Navigate</span>
            <span>↵ Open</span>
            <span>Esc Close</span>
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );

  function renderRow(row: PaletteRow, index: number) {
    const selected = index === selectedIndex;
    const { entry } = row;

    return (
      <button
        key={row.key}
        type='button'
        role='option'
        id={`${ROW_ID_PREFIX}-${index}`}
        aria-selected={selected}
        ref={node => {
          rowRefs.current[index] = node;
        }}
        onMouseMove={() => setSelectedIndex(index)}
        onClick={() => openEntry(entry)}
        className={cn(
          'flex w-full items-center gap-3 rounded-md px-2 py-2 text-left text-sm transition-colors',
          selected ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/70'
        )}
      >
        <span className='flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted/50'>
          {entry.kind === 'folder' ? (
            <Folder className='h-4 w-4 text-brand' aria-hidden='true' />
          ) : (
            <span className='scale-90' aria-hidden='true'>
              {getFileIconV2(undefined, entry.name)}
            </span>
          )}
        </span>

        <span className='min-w-0 flex-1'>
          <span className='block truncate font-medium'>
            {renderHighlight(entry.name, entry.nameRanges)}
          </span>
          <span className='block truncate text-xs text-muted-foreground'>
            {entry.path
              ? renderHighlight(entry.path, entry.pathRanges)
              : row.group === 'recent'
                ? 'Recent file'
                : 'Root'}
          </span>
        </span>

        <span className='shrink-0 text-right text-xs text-muted-foreground'>
          <span className='block'>
            {entry.kind === 'file' && entry.size != null ? formatBytes(entry.size) : ''}
          </span>
          <span className='block'>
            {entry.updatedAt ? formatLastSeen(entry.updatedAt).relative : ''}
          </span>
        </span>
      </button>
    );
  }
}
