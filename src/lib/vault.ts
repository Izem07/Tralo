import { z } from 'zod';
import { MOODS, type Entry, type Goal, type RecoveryTracker, type Slip } from '../types';
import { decryptJson, decryptText, encryptJson, encryptText } from './crypto';
import { countWords } from './utils';

const entrySecretSchema = z.object({
  title: z.string(),
  body: z.string(),
  tags: z.array(z.string()),
  transcript: z.string(),
  mood: z.enum(MOODS).nullable(),
});

export type EntrySecret = z.infer<typeof entrySecretSchema>;

interface EncryptedEnvelope {
  iv: string;
  ct: string;
}

function parseEnvelope(ciphertext: string): EncryptedEnvelope {
  const parsed: unknown = JSON.parse(ciphertext);
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    typeof (parsed as EncryptedEnvelope).iv !== 'string' ||
    typeof (parsed as EncryptedEnvelope).ct !== 'string'
  ) {
    throw new Error('Encrypted entry payload is malformed.');
  }
  return { iv: (parsed as EncryptedEnvelope).iv, ct: (parsed as EncryptedEnvelope).ct };
}

function requireKey(key: CryptoKey | null): CryptoKey {
  if (!key) throw new Error('The vault is locked. Unlock it with your passphrase first.');
  return key;
}

/**
 * Encrypts title, body, tags, transcript and mood into ciphertext and clears
 * the plaintext fields before the entry is written to IndexedDB.
 */
export async function sealEntry(key: CryptoKey, entry: Entry): Promise<Entry> {
  const secret = entrySecretSchema.parse({
    title: entry.title,
    body: entry.body,
    tags: entry.tags,
    transcript: entry.transcript,
    mood: entry.mood,
  });
  const ciphertext = JSON.stringify(await encryptJson(key, secret));
  return {
    ...entry,
    title: '',
    body: '',
    tags: [],
    transcript: '',
    mood: null,
    wordCount: countWords(entry.body),
    encrypted: true,
    ciphertext,
  };
}

/** Decrypts an encrypted entry into its in-memory plaintext form. Plain rows pass through. */
export async function openEntry(key: CryptoKey | null, entry: Entry): Promise<Entry> {
  if (!entry.encrypted) return entry;
  if (!entry.ciphertext) throw new Error('Encrypted entry is missing its ciphertext.');
  const raw = await decryptJson<unknown>(requireKey(key), parseEnvelope(entry.ciphertext));
  const secret = entrySecretSchema.parse(raw);
  const opened: Entry = {
    ...entry,
    title: secret.title,
    body: secret.body,
    tags: secret.tags,
    transcript: secret.transcript,
    mood: secret.mood,
    wordCount: countWords(secret.body),
    encrypted: true,
  };
  delete opened.ciphertext;
  return opened;
}

export async function sealSlip(key: CryptoKey, slip: Slip): Promise<Slip> {
  const encryptedNote = await encryptText(key, slip.triggerNote);
  const sealed: Slip = { ...slip, triggerNote: '', triggerNoteEncrypted: encryptedNote || undefined };
  return sealed;
}

export async function openSlip(key: CryptoKey | null, slip: Slip): Promise<Slip> {
  if (!slip.triggerNoteEncrypted) return slip;
  const note = await decryptText(requireKey(key), slip.triggerNoteEncrypted);
  const opened: Slip = { ...slip, triggerNote: note };
  delete opened.triggerNoteEncrypted;
  return opened;
}

export async function sealTracker(key: CryptoKey, tracker: RecoveryTracker): Promise<RecoveryTracker> {
  const slips = await Promise.all(tracker.slips.map((slip) => sealSlip(key, slip)));
  return { ...tracker, slips };
}

export async function openTracker(key: CryptoKey | null, tracker: RecoveryTracker): Promise<RecoveryTracker> {
  const slips = await Promise.all(tracker.slips.map((slip) => openSlip(key, slip)));
  return { ...tracker, slips };
}

export async function sealGoal(key: CryptoKey, goal: Goal): Promise<Goal> {
  const encryptedNotes = await encryptText(key, goal.notes);
  const sealed: Goal = { ...goal, notes: '', notesEncrypted: encryptedNotes || undefined };
  return sealed;
}

export async function openGoal(key: CryptoKey | null, goal: Goal): Promise<Goal> {
  if (!goal.notesEncrypted) return goal;
  const notes = await decryptText(requireKey(key), goal.notesEncrypted);
  const opened: Goal = { ...goal, notes };
  delete opened.notesEncrypted;
  return opened;
}

export interface VaultSnapshot {
  entries: Entry[];
  trackers: RecoveryTracker[];
  goals: Goal[];
}

export async function sealSnapshot(key: CryptoKey, snapshot: VaultSnapshot): Promise<VaultSnapshot> {
  const [entries, trackers, goals] = await Promise.all([
    Promise.all(snapshot.entries.map((entry) => sealEntry(key, entry))),
    Promise.all(snapshot.trackers.map((tracker) => sealTracker(key, tracker))),
    Promise.all(snapshot.goals.map((goal) => sealGoal(key, goal))),
  ]);
  return { entries, trackers, goals };
}

export async function openSnapshot(key: CryptoKey | null, snapshot: VaultSnapshot): Promise<VaultSnapshot> {
  const [entries, trackers, goals] = await Promise.all([
    Promise.all(snapshot.entries.map((entry) => openEntry(key, entry))),
    Promise.all(snapshot.trackers.map((tracker) => openTracker(key, tracker))),
    Promise.all(snapshot.goals.map((goal) => openGoal(key, goal))),
  ]);
  return { entries, trackers, goals };
}
