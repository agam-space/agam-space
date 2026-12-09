export function isImage(mime: string) {
  return mime.startsWith('image/');
}

export function isText(mime: string, filename?: string): boolean {
  const knownTextMimes = [
    'application/json',
    'application/javascript',
    'application/xml',
    'application/yaml',
    'application/x-yaml',
    'application/x-env',
  ];

  if (mime.startsWith('text/')) return true;
  if (knownTextMimes.includes(mime)) return true;

  // Check by extension if provided
  if (filename) {
    const ext = filename.toLowerCase();
    return (
      ext.endsWith('.md') ||
      ext.endsWith('.json') ||
      ext.endsWith('.js') ||
      ext.endsWith('.ts') ||
      ext.endsWith('.html') ||
      ext.endsWith('.css') ||
      ext.endsWith('.env') ||
      ext.endsWith('.yml') ||
      ext.endsWith('.yaml')
    );
  }

  return false;
}

export function isPdf(mime: string) {
  return mime === 'application/pdf';
}

// Some browsers/upload paths leave File.type empty, and containers like .mov
// are frequently unlabelled. Fall back to the extension so playback is offered.
const VIDEO_EXTENSIONS = ['mp4', 'm4v', 'mov', 'webm', 'ogv', 'mkv', 'avi', 'mpg', 'mpeg', '3gp'];
const AUDIO_EXTENSIONS = ['mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'oga', 'opus', 'weba'];

function hasExtension(filename: string | undefined, extensions: string[]): boolean {
  if (!filename) return false;
  const dot = filename.lastIndexOf('.');
  if (dot < 0) return false;
  return extensions.includes(filename.slice(dot + 1).toLowerCase());
}

export function isVideo(mime: string, filename?: string) {
  return mime.startsWith('video/') || hasExtension(filename, VIDEO_EXTENSIONS);
}

export function isAudio(mime: string, filename?: string) {
  if (isVideo(mime, filename)) return false;
  return mime.startsWith('audio/') || hasExtension(filename, AUDIO_EXTENSIONS);
}

/**
 * MIME type used to label the decrypted stream. Browsers decode from the bytes
 * but Safari relies on `Content-Type` for `<video>`/`<audio>`.
 */
export function resolveMediaMime(mime: string, filename: string): string {
  if (mime.startsWith('video/') || mime.startsWith('audio/')) return mime;
  const dot = filename.lastIndexOf('.');
  const ext = dot < 0 ? '' : filename.slice(dot + 1).toLowerCase();
  switch (ext) {
    case 'mp4':
    case 'm4v':
      return 'video/mp4';
    case 'mov':
      return 'video/quicktime';
    case 'webm':
      return 'video/webm';
    case 'ogv':
      return 'video/ogg';
    case 'mkv':
      return 'video/x-matroska';
    case 'avi':
      return 'video/x-msvideo';
    case 'mpg':
    case 'mpeg':
      return 'video/mpeg';
    case '3gp':
      return 'video/3gpp';
    case 'mp3':
      return 'audio/mpeg';
    case 'm4a':
      return 'audio/mp4';
    case 'aac':
      return 'audio/aac';
    case 'flac':
      return 'audio/flac';
    case 'wav':
      return 'audio/wav';
    case 'ogg':
    case 'oga':
      return 'audio/ogg';
    case 'opus':
      return 'audio/opus';
    default:
      return 'application/octet-stream';
  }
}

export function detectLanguage(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.md')) return 'markdown';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.ts')) return 'typescript';
  if (lower.endsWith('.js')) return 'javascript';
  if (lower.endsWith('.html')) return 'html';
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.env')) return 'ini';
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return 'yaml';
  return 'plaintext';
}
