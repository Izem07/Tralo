export const NOTEBOOKS = ['Daily Log', 'Recovery', 'Gratitude', 'Ideas'] as const;
export type Notebook = (typeof NOTEBOOKS)[number];

export const MOODS = ['Calm', 'Focused', 'Grateful', 'Anxious', 'Tired', 'Restless'] as const;
export type Mood = (typeof MOODS)[number];

/** Tiny, low-saturation mood markers used only as 6px dots beside text. */
export const MOOD_COLORS: Record<Mood, string> = {
  Calm: '#8FB3D9',
  Focused: '#E5E7EB',
  Grateful: '#34D399',
  Anxious: '#F59E0B',
  Tired: '#6B7280',
  Restless: '#F87171',
};

export const PRIORITIES = ['Low', 'Medium', 'High'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const TRACKER_CATEGORIES = ['Digital', 'Substance', 'Health', 'Behaviour', 'Other'] as const;
export type TrackerCategory = (typeof TRACKER_CATEGORIES)[number];

export const MILESTONES = [
  { label: '24h', hours: 24 },
  { label: '3d', hours: 72 },
  { label: '7d', hours: 168 },
  { label: '14d', hours: 336 },
  { label: '30d', hours: 720 },
  { label: '90d', hours: 2160 },
  { label: '180d', hours: 4320 },
  { label: '365d', hours: 8760 },
] as const;

export interface EncryptedBlob {
  iv: string;
  ct: string;
}

export interface VaultConfig {
  enabled: boolean;
  /** PBKDF2 salt, base64. Present when enabled. */
  salt?: string;
  /** PBKDF2 iteration count. Present when enabled. */
  iterations?: number;
  /** AES-GCM encrypted known value used to verify a passphrase. */
  verifier?: EncryptedBlob;
  createdAt?: string;
}

export interface SecuritySettings {
  pinSalt?: string;
  pinHash?: string;
  pinIterations?: number;
  passkeyCredentialId?: string;
  lockOnHide: boolean;
  /** 0 disables the inactivity timer. */
  autoLockMinutes: number;
}

export interface UserProfile {
  /** Display name or handle chosen during onboarding. */
  name: string;
  createdAt: string;
}

export interface AppSettings {
  key: 'app';
  schemaVersion: number;
  vault: VaultConfig;
  security: SecuritySettings;
  /** Null until onboarding creates a profile. A backup with a profile restores it automatically. */
  profile: UserProfile | null;
}

export interface Entry {
  id: string;
  /** Local-time ISO instant used for display, grouping and "Look Back". */
  createdAt: string;
  updatedAt: string;
  notebook: Notebook;
  mood: Mood | null;
  title: string;
  body: string;
  tags: string[];
  transcript: string;
  wordCount: number;
  imageIds: string[];
  voiceId: string | null;
  linkedTrackerId?: string;
  linkedSlipId?: string;
  encrypted: boolean;
  /** AES-GCM payload of { title, body, tags, transcript, mood }, present when encrypted. */
  ciphertext?: string;
  schemaVersion: number;
}

export interface Slip {
  id: string;
  at: string;
  triggerNote: string;
  triggerNoteEncrypted?: string;
  entryId: string;
}

export interface RecoveryTracker {
  id: string;
  name: string;
  category: TrackerCategory;
  /** Start of the current clean streak. */
  startAt: string;
  slips: Slip[];
  createdAt: string;
  updatedAt: string;
  schemaVersion: number;
}

export interface Goal {
  id: string;
  title: string;
  /** Local date key, YYYY-MM-DD. */
  targetDate: string;
  priority: Priority;
  progress: number;
  notes: string;
  notesEncrypted?: string;
  createdAt: string;
  updatedAt: string;
  schemaVersion: number;
}

export interface Habit {
  id: string;
  title: string;
  /** Local date keys (YYYY-MM-DD) on which the habit was completed. */
  completions: string[];
  createdAt: string;
  updatedAt: string;
  schemaVersion: number;
}

export interface MediaAsset {
  id: string;
  entryId: string;
  kind: 'image' | 'audio';
  mime: string;
  blob: Blob;
  width?: number;
  height?: number;
  durationSec?: number;
  createdAt: string;
}

export interface BackupMedia {
  id: string;
  entryId: string;
  kind: 'image' | 'audio';
  mime: string;
  width?: number;
  height?: number;
  durationSec?: number;
  createdAt: string;
  /** Base64 payload. Ciphertext of the raw bytes when encrypted is true. */
  dataBase64: string;
  encrypted: boolean;
  iv?: string;
}

export interface BackupFile {
  app: 'Tralo';
  kind: 'tralo-backup';
  version: 1;
  exportedAt: string;
  settings: AppSettings;
  data: {
    entries: Entry[];
    trackers: RecoveryTracker[];
    goals: Goal[];
    habits: Habit[];
    media: BackupMedia[];
  };
}

export type Tab = 'journal' | 'recovery' | 'goals' | 'overview';

export type EntryDraft = Pick<
  Entry,
  | 'id'
  | 'createdAt'
  | 'notebook'
  | 'mood'
  | 'title'
  | 'body'
  | 'tags'
  | 'transcript'
  | 'imageIds'
  | 'voiceId'
  | 'linkedTrackerId'
  | 'linkedSlipId'
>;

export interface Template {
  id: string;
  name: string;
  description: string;
  title: string;
  notebook: Notebook;
  mood: Mood | null;
  body: string;
}

export interface ToastMessage {
  id: number;
  text: string;
  tone: 'default' | 'success' | 'danger';
}
