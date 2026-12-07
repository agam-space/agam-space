import type { ContentEntry } from '@agam-space/client';

/**
 * Case- and accent-insensitive form of a string, so "resume" matches "Résumé".
 */
export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Keeps entries whose name contains the query, ignoring case and accents.
 * An empty query returns the input untouched.
 */
export function filterEntries(entries: ContentEntry[], text: string): ContentEntry[] {
  const query = normalizeText(text.trim());
  if (!query) return entries;

  return entries.filter(entry => normalizeText(entry.name).includes(query));
}

/**
 * Locates the matched substring in the original (un-normalized) name so callers
 * can highlight it. Normalization can change character offsets, so build the
 * normalized string together with a map back to the source indices.
 */
export function findHighlightRange(
  name: string,
  text: string
): { start: number; end: number } | null {
  const query = normalizeText(text.trim());
  if (!query) return null;

  let normalized = '';
  const offsets: number[] = [];

  for (let i = 0; i < name.length; i++) {
    const folded = normalizeText(name[i]);
    for (let j = 0; j < folded.length; j++) {
      offsets.push(i);
    }
    normalized += folded;
  }

  const matchIndex = normalized.indexOf(query);
  if (matchIndex === -1) return null;

  const start = offsets[matchIndex];
  const end = offsets[matchIndex + query.length - 1] + 1;

  return { start, end };
}
