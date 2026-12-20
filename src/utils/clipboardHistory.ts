import type { ClipboardEntry } from '../smart/types';

/** Larger copies (e.g. a whole log file) are not worth keeping and would bloat the extension storage. */
export const MAX_CLIPBOARD_ENTRY_CHARS = 100_000;

const LABEL_MAX_CHARS = 80;

/** Adds `text` as the newest entry; an identical earlier entry is replaced. Returns `list` itself when the text is not kept. */
export function addClipboardEntry(
  list: readonly ClipboardEntry[],
  text: string,
  max: number,
  now: number,
  newId: () => string,
  source?: string,
): ClipboardEntry[] {
  if (!text.trim() || text.length > MAX_CLIPBOARD_ENTRY_CHARS) return list as ClipboardEntry[];
  const rest = list.filter((entry) => entry.text !== text);
  return [{ id: newId(), text, copiedAt: now, ...(source ? { source } : {}) }, ...rest].slice(0, Math.max(1, max));
}

export function removeClipboardEntry(list: readonly ClipboardEntry[], id: string): ClipboardEntry[] {
  return list.filter((entry) => entry.id !== id);
}

/** First non-blank line, trimmed and shortened, for a one-line row label. */
export function clipboardLabel(text: string): string {
  const line = text.split(/\r?\n/).find((l) => l.trim()) ?? '';
  const trimmed = line.trim().replace(/\s+/g, ' ');
  return trimmed.length > LABEL_MAX_CHARS ? `${trimmed.slice(0, LABEL_MAX_CHARS - 1)}\u2026` : trimmed;
}

export function countLines(text: string): number {
  return text.trimEnd().split(/\r?\n/).length;
}

export function formatCopiedAge(copiedAt: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - copiedAt) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}
