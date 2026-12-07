import { useEffect } from 'react';
import { toast } from 'sonner';
import { WebUploadService } from '@/services/web-upload-files.service';

const EXTENSION_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
};

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function formatTimestamp(date: Date): string {
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}.${pad(date.getMinutes())}.${pad(date.getSeconds())}`;
  return `${day} at ${time}`;
}

function extensionFor(mime: string): string {
  return EXTENSION_BY_MIME[mime] ?? 'bin';
}

/**
 * Clipboard blobs (and some OS-provided files) arrive without a usable name.
 * Give them a deterministic, human-readable one so the upload tray stays legible.
 */
function ensureNamedFile(file: File, fallbackType: string): File {
  if (file.name && file.name.trim().length > 0) return file;

  const type = file.type || fallbackType || 'application/octet-stream';
  const prefix = type.startsWith('image/') ? 'Pasted image' : 'Pasted file';
  const name = `${prefix} ${formatTimestamp(new Date())}.${extensionFor(type)}`;

  return new File([file], name, { type });
}

function collectFiles(event: ClipboardEvent): File[] {
  const clipboardData = event.clipboardData;
  if (!clipboardData) return [];

  const files: File[] = [];
  const items = Array.from(clipboardData.items ?? []);

  for (const item of items) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (file) files.push(ensureNamedFile(file, item.type));
  }

  if (files.length > 0) return files;

  return Array.from(clipboardData.files ?? []).map(file => ensureNamedFile(file, file.type));
}

/**
 * Uploads files pasted from the clipboard into the given folder.
 * Text paste inside inputs/textareas/contenteditable is left untouched.
 */
export function usePasteUpload(folderId: string) {
  useEffect(() => {
    function handlePaste(event: ClipboardEvent) {
      if (isEditableTarget(event.target)) return;

      const files = collectFiles(event);
      if (files.length === 0) return;

      WebUploadService.enqueueFilesForUpload(files, folderId);
      toast.success(`Uploading ${files.length} file(s)`);
    }

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [folderId]);
}
