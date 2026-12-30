import {
  MOODS,
  NOTEBOOKS,
  type AppSettings,
  type BackupFile,
  type BackupMedia,
  type Entry,
  type Goal,
  type Habit,
  type MediaAsset,
  type Mood,
  type Notebook,
  type RecoveryTracker,
} from '../types';
import { base64ToBytes, bytesToBase64, decryptBytes, encryptBytes } from './crypto';
import { fromDateKey, pad2, toDateKey } from './dates';
import { backupFileSchema, firstZodIssue } from './schemas';
import { migrateBackup } from './migrations';
import { parseTagInput } from './utils';
import { sealSnapshot } from './vault';

export const BACKUP_VERSION = 1;

export interface BackupSource {
  settings: AppSettings;
  entries: Entry[];
  trackers: RecoveryTracker[];
  goals: Goal[];
  habits: Habit[];
  media: MediaAsset[];
  vaultKey: CryptoKey | null;
}

function localStamp(iso: string): string {
  const d = new Date(iso);
  return `${toDateKey(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function fileDateStamp(date: Date = new Date()): string {
  return toDateKey(date);
}

export function exportFilename(extension: 'json' | 'md' | 'txt', date: Date = new Date()): string {
  return `tralo-journal-${fileDateStamp(date)}.${extension}`;
}

/** Builds a full backup. When the vault is enabled, text and media stay encrypted at rest. */
export async function buildBackupFile(source: BackupSource): Promise<BackupFile> {
  const encrypted = source.settings.vault.enabled;
  const key = source.vaultKey;

  let entries = source.entries;
  let trackers = source.trackers;
  let goals = source.goals;

  if (encrypted && key) {
    const sealed = await sealSnapshot(key, { entries, trackers, goals });
    entries = sealed.entries;
    trackers = sealed.trackers;
    goals = sealed.goals;
  }

  const media: BackupMedia[] = [];
  for (const asset of source.media) {
    const bytes = new Uint8Array(await asset.blob.arrayBuffer());
    let dataBase64: string;
    let iv: string | undefined;
    if (encrypted && key) {
      const sealedBytes = await encryptBytes(key, bytes);
      dataBase64 = sealedBytes.ct;
      iv = sealedBytes.iv;
    } else {
      dataBase64 = bytesToBase64(bytes);
    }
    media.push({
      id: asset.id,
      entryId: asset.entryId,
      kind: asset.kind,
      mime: asset.mime,
      width: asset.width,
      height: asset.height,
      durationSec: asset.durationSec,
      createdAt: asset.createdAt,
      dataBase64,
      encrypted,
      iv,
    });
  }

  return {
    app: 'Tralo',
    kind: 'tralo-backup',
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    settings: source.settings,
    data: {
      entries,
      trackers,
      goals,
      habits: source.habits,
      media,
    },
  };
}

export function backupHasEncryptedContent(backup: BackupFile): boolean {
  return (
    backup.settings.vault.enabled ||
    backup.data.entries.some((entry) => entry.encrypted) ||
    backup.data.trackers.some((tracker) => tracker.slips.some((slip) => Boolean(slip.triggerNoteEncrypted))) ||
    backup.data.goals.some((goal) => Boolean(goal.notesEncrypted)) ||
    backup.data.media.some((media) => media.encrypted)
  );
}

/** Decodes backup media into local blobs. Encrypted media requires the backup vault key. */
export async function decodeBackupMedia(backup: BackupFile, backupKey: CryptoKey | null): Promise<MediaAsset[]> {
  const out: MediaAsset[] = [];
  for (const item of backup.data.media) {
    let bytes: Uint8Array<ArrayBuffer>;
    if (item.encrypted) {
      if (!backupKey || !item.iv) throw new Error('Encrypted media needs the backup passphrase.');
      bytes = await decryptBytes(backupKey, { iv: item.iv, ct: item.dataBase64 });
    } else {
      bytes = base64ToBytes(item.dataBase64);
    }
    out.push({
      id: item.id,
      entryId: item.entryId,
      kind: item.kind,
      mime: item.mime,
      blob: new Blob([bytes], { type: item.mime }),
      width: item.width,
      height: item.height,
      durationSec: item.durationSec,
      createdAt: item.createdAt,
    });
  }
  return out;
}

export interface BackupSummary {
  exportedAt: string;
  profileName: string | null;
  entries: number;
  trackers: number;
  goals: number;
  habits: number;
  media: number;
  encrypted: boolean;
  vaultEnabled: boolean;
}

export function summarizeBackup(backup: BackupFile): BackupSummary {
  return {
    exportedAt: backup.exportedAt,
    profileName: backup.settings.profile?.name ?? null,
    entries: backup.data.entries.length,
    trackers: backup.data.trackers.length,
    goals: backup.data.goals.length,
    habits: backup.data.habits.length,
    media: backup.data.media.length,
    encrypted: backupHasEncryptedContent(backup),
    vaultEnabled: backup.settings.vault.enabled,
  };
}

export type ParsedBackup = { ok: true; backup: BackupFile } | { ok: false; error: string };

export function parseBackupJson(text: string): ParsedBackup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'That file is not valid JSON.' };
  }
  if (typeof raw !== 'object' || raw === null || (raw as { app?: unknown }).app !== 'Tralo') {
    return { ok: false, error: 'This JSON file is not a Tralo backup.' };
  }
  let migrated: unknown;
  try {
    migrated = migrateBackup(raw);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'The backup could not be migrated.' };
  }
  const result = backupFileSchema.safeParse(migrated);
  if (!result.success) {
    return { ok: false, error: `The backup did not pass validation — ${firstZodIssue(result.error)}` };
  }
  return { ok: true, backup: result.data };
}

/* ------------------------------------------------------------------ */
/* Plain-text exports (decrypted, user-initiated)                      */
/* ------------------------------------------------------------------ */

function sortedForExport(entries: Entry[]): Entry[] {
  return [...entries].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

function tagsForExport(tags: string[]): string {
  return tags.map((tag) => `#${tag}`).join(' ');
}

function transcriptForMarkdown(transcript: string): string {
  const trimmed = transcript.trim();
  if (!trimmed) return '';
  const quoted = trimmed
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n');
  return `> **Voice transcript**\n>\n${quoted}`;
}

/** Markdown export with YAML frontmatter at the top of the document. */
export function buildMarkdownExport(entries: Entry[], exportedAt: string = new Date().toISOString()): string {
  const sorted = sortedForExport(entries);
  const frontmatter = [
    '---',
    'app: Tralo',
    'kind: journal-export',
    `version: ${BACKUP_VERSION}`,
    `exported_at: "${exportedAt}"`,
    `entries: ${sorted.length}`,
    'encrypted: false',
    '---',
    '',
    '# Tralo Journal',
    '',
    `_Exported ${localStamp(exportedAt)} · ${sorted.length} ${sorted.length === 1 ? 'entry' : 'entries'} · plain text_`,
    '',
  ];

  const blocks = sorted.map((entry) => {
    const lines = [
      `## ${entry.title.trim() || 'Untitled entry'}`,
      '',
      `- **Date:** ${localStamp(entry.createdAt)}`,
      `- **Notebook:** ${entry.notebook}`,
      `- **Mood:** ${entry.mood ?? 'None'}`,
      `- **Tags:** ${tagsForExport(entry.tags) || 'None'}`,
      `- **Words:** ${entry.wordCount}`,
      '',
      entry.body.trim() || '_No body text._',
    ];
    const transcript = transcriptForMarkdown(entry.transcript);
    if (transcript) lines.push('', transcript);
    return lines.join('\n');
  });

  return `${frontmatter.join('\n')}${blocks.join('\n\n---\n\n')}\n`;
}

/** Plain-text export. The format stays readable and is understood by Tralo's own TXT importer. */
export function buildTextExport(entries: Entry[], exportedAt: string = new Date().toISOString()): string {
  const sorted = sortedForExport(entries);
  const header = [
    'TRALO JOURNAL ARCHIVE',
    `Exported: ${localStamp(exportedAt)}`,
    `Entries: ${sorted.length}`,
    '',
    '='.repeat(60),
    '',
  ];
  const blocks = sorted.map((entry) => {
    const lines = [
      entry.title.trim() || 'Untitled entry',
      `Date: ${localStamp(entry.createdAt)}`,
      `Notebook: ${entry.notebook} | Mood: ${entry.mood ?? 'None'} | Words: ${entry.wordCount}`,
      `Tags: ${tagsForExport(entry.tags) || 'None'}`,
      '',
      entry.body.trim() || '(No body text.)',
    ];
    if (entry.transcript.trim()) lines.push('', 'Voice transcript:', entry.transcript.trim());
    return lines.join('\n');
  });
  return `${header.join('\n')}${blocks.join(`\n\n${'-'.repeat(60)}\n\n`)}\n`;
}

/* ------------------------------------------------------------------ */
/* Text / Markdown imports                                             */
/* ------------------------------------------------------------------ */

export interface TextImportEntry {
  title: string;
  body: string;
  createdAt: string;
  notebook: Notebook;
  mood: Mood | null;
  tags: string[];
  transcript: string;
}

function isNotebook(value: string): value is Notebook {
  return (NOTEBOOKS as readonly string[]).includes(value);
}

function isMood(value: string): value is Mood {
  return (MOODS as readonly string[]).includes(value);
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseFlexibleDate(value: string, fallback: Date): Date {
  const trimmed = stripQuotes(value.trim());
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const d = fromDateKey(trimmed);
    d.setHours(12, 0, 0, 0);
    return d;
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

interface Frontmatter {
  data: Record<string, string>;
  body: string;
}

function extractFrontmatter(text: string): Frontmatter {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) return { data: {}, body: normalized };
  const end = normalized.indexOf('\n---', 4);
  if (end === -1) return { data: {}, body: normalized };
  const header = normalized.slice(4, end);
  const after = normalized.slice(end + 4).replace(/^\n/, '');
  const data: Record<string, string> = {};
  for (const line of header.split('\n')) {
    const match = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (match) data[match[1].toLowerCase()] = stripQuotes(match[2]);
  }
  return { data, body: after };
}

function parseTagList(value: string): string[] {
  const inner = value.trim().replace(/^\[/, '').replace(/\]$/, '');
  return parseTagInput(inner.replace(/["']/g, ''));
}

function localStampToDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(value.trim());
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), 0, 0);
}

function filenameTitle(filename: string): string {
  return filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Imported note';
}

function parseTraloMarkdown(body: string, fallbackDate: Date): TextImportEntry[] | null {
  const lines = body.split('\n');
  const sections: Array<{ title: string; lines: string[] }> = [];
  for (const line of lines) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      sections.push({ title: heading[1], lines: [] });
    } else if (sections.length > 0) {
      sections[sections.length - 1].lines.push(line);
    }
  }
  const entries: TextImportEntry[] = [];
  let foundMetadata = false;
  for (const section of sections) {
    const meta: Record<string, string> = {};
    let metadataEnd = -1;
    section.lines.forEach((line, index) => {
      const m = /^- \*\*(Date|Notebook|Mood|Tags|Words):\*\*\s*(.*)$/.exec(line);
      if (m) {
        meta[m[1].toLowerCase()] = m[2].trim();
        metadataEnd = Math.max(metadataEnd, index);
      }
    });
    if (metadataEnd === -1) continue;
    foundMetadata = true;
    const content = section.lines.slice(metadataEnd + 1);
    while (content.length && content[0].trim() === '') content.shift();
    while (content.length && (content[content.length - 1].trim() === '' || content[content.length - 1].trim() === '---')) content.pop();

    const transcriptStart = content.findIndex((line) => line.trim() === '> **Voice transcript**');
    let transcript = '';
    let bodyText = content.join('\n').trim();
    if (transcriptStart !== -1) {
      const transcriptLines = content
        .slice(transcriptStart + 1)
        .map((line) => line.replace(/^>\s?/, '').trim())
        .filter((line) => line.length > 0);
      transcript = transcriptLines.join('\n');
      bodyText = content.slice(0, transcriptStart).join('\n').trim();
    }
    if (bodyText === '_No body text._') bodyText = '';
    const created = meta.date ? localStampToDate(meta.date) : null;
    entries.push({
      title: section.title.trim() || 'Untitled entry',
      body: bodyText,
      createdAt: (created ?? fallbackDate).toISOString(),
      notebook: isNotebook(meta.notebook ?? '') ? (meta.notebook as Notebook) : 'Daily Log',
      mood: isMood(meta.mood ?? '') ? (meta.mood as Mood) : null,
      tags: meta.tags && meta.tags !== 'None' ? parseTagList(meta.tags) : [],
      transcript,
    });
  }
  return foundMetadata ? entries : null;
}

function parseTraloPlainText(body: string, fallbackDate: Date): TextImportEntry[] | null {
  if (!body.trimStart().startsWith('TRALO JOURNAL ARCHIVE')) return null;
  const parts = body.split(/\n-{10,}\n/);
  const entries: TextImportEntry[] = [];
  parts.forEach((part, index) => {
    let block = part.trim();
    if (index === 0) {
      // Drop the archive header up to the first separator line.
      const sep = block.search(/\n={10,}\n/);
      if (sep === -1) return;
      block = block.slice(sep).replace(/^\n={10,}\n/, '').trim();
    }
    if (!block) return;
    const lines = block.split('\n');
    const title = lines[0].trim();
    const dateLine = lines.find((line) => line.startsWith('Date: '));
    const metaLine = lines.find((line) => line.startsWith('Notebook: '));
    const tagsLine = lines.find((line) => line.startsWith('Tags: '));
    const dateIdx = lines.findIndex((line) => line.startsWith('Date: '));
    const metaIdx = lines.findIndex((line) => line.startsWith('Notebook: '));
    const tagsIdx = lines.findIndex((line) => line.startsWith('Tags: '));
    const headerEnd = Math.max(dateIdx, metaIdx, tagsIdx);
    if (headerEnd === -1) return;
    let bodyText = lines.slice(headerEnd + 1).join('\n').trim();
    let transcript = '';
    const transcriptMarker = '\nVoice transcript:\n';
    const transcriptIdx = bodyText.indexOf(transcriptMarker);
    if (transcriptIdx !== -1) {
      transcript = bodyText.slice(transcriptIdx + transcriptMarker.length).trim();
      bodyText = bodyText.slice(0, transcriptIdx).trim();
    }
    if (bodyText === '(No body text.)') bodyText = '';
    const parsedDate = dateLine ? localStampToDate(dateLine.slice(6)) : null;
    const metaParts = (metaLine ?? '').split('|').map((s) => s.trim());
    const notebookPart = metaParts.find((s) => s.startsWith('Notebook: '))?.slice(10) ?? '';
    const moodPart = metaParts.find((s) => s.startsWith('Mood: '))?.slice(6) ?? '';
    const tagsPart = tagsLine?.slice(6) ?? '';
    entries.push({
      title: title || 'Untitled entry',
      body: bodyText,
      createdAt: (parsedDate ?? fallbackDate).toISOString(),
      notebook: isNotebook(notebookPart) ? notebookPart : 'Daily Log',
      mood: isMood(moodPart) ? moodPart : null,
      tags: tagsPart && tagsPart !== 'None' ? parseTagList(tagsPart) : [],
      transcript,
    });
  });
  return entries.length ? entries : null;
}

/**
 * Imports .md or .txt files. Understands Tralo's own exports (multiple entries)
 * and generic Markdown/plain text (one entry, optional YAML frontmatter).
 */
export function parseTextImport(text: string, filename: string, now: Date = new Date()): TextImportEntry[] {
  const lower = filename.toLowerCase();
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

  if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
    const multi = parseTraloMarkdown(normalized, now);
    if (multi && multi.length) return multi;
    const { data, body } = extractFrontmatter(normalized);
    let content = body.trim();
    let title = data.title || '';
    const h1 = /^#\s+(.+?)\s*(?:\n|$)/.exec(content);
    if (h1) {
      if (!title) title = h1[1].trim();
      content = content.slice(h1[0].length).trim();
    }
    if (!content && !title) return [];
    const created = data.date ? parseFlexibleDate(data.date, now) : now;
    return [
      {
        title: title || filenameTitle(filename),
        body: content,
        createdAt: created.toISOString(),
        notebook: isNotebook(data.notebook ?? '') ? (data.notebook as Notebook) : 'Daily Log',
        mood: isMood(data.mood ?? '') ? (data.mood as Mood) : null,
        tags: data.tags ? parseTagList(data.tags) : ['imported'],
        transcript: data.transcript ?? '',
      },
    ];
  }

  const multiTxt = parseTraloPlainText(normalized, now);
  if (multiTxt && multiTxt.length) return multiTxt;
  const { data, body } = extractFrontmatter(normalized);
  const content = body.trim();
  if (!content) return [];
  const created = data.date ? parseFlexibleDate(data.date, now) : now;
  return [
    {
      title: data.title || filenameTitle(filename),
      body: content,
      createdAt: created.toISOString(),
      notebook: isNotebook(data.notebook ?? '') ? (data.notebook as Notebook) : 'Daily Log',
      mood: isMood(data.mood ?? '') ? (data.mood as Mood) : null,
      tags: data.tags ? parseTagList(data.tags) : ['imported'],
      transcript: data.transcript ?? '',
    },
  ];
}
