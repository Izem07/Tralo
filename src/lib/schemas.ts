import { z } from 'zod';
import {
  MOODS,
  NOTEBOOKS,
  PRIORITIES,
  TRACKER_CATEGORIES,
  type AppSettings,
  type BackupFile,
  type BackupMedia,
  type EncryptedBlob,
  type Entry,
  type Goal,
  type Habit,
  type RecoveryTracker,
  type SecuritySettings,
  type Slip,
  type UserProfile,
  type VaultConfig,
} from '../types';
import { isValidDateKey } from './dates';

const isoInstant = z
  .string()
  .min(1)
  .refine((value) => !Number.isNaN(Date.parse(value)), { message: 'Expected an ISO-8601 timestamp.' });

const dateKey = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected a YYYY-MM-DD date.')
  .refine(isValidDateKey, { message: 'Expected a real calendar date.' });

const schemaVersion = z.number().int().min(1).max(1);

export const encryptedBlobSchema: z.ZodType<EncryptedBlob> = z.object({
  iv: z.string().min(1),
  ct: z.string().min(1),
});

export const vaultConfigSchema: z.ZodType<VaultConfig> = z.object({
  enabled: z.boolean(),
  salt: z.string().min(1).optional(),
  iterations: z.number().int().min(1000).optional(),
  verifier: encryptedBlobSchema.optional(),
  createdAt: isoInstant.optional(),
});

export const securitySettingsSchema: z.ZodType<SecuritySettings> = z.object({
  pinSalt: z.string().min(1).optional(),
  pinHash: z.string().min(1).optional(),
  pinIterations: z.number().int().min(1).optional(),
  passkeyCredentialId: z.string().min(1).optional(),
  lockOnHide: z.boolean(),
  autoLockMinutes: z.number().int().min(0).max(1440),
});

export const profileSchema: z.ZodType<UserProfile> = z.object({
  name: z.string().trim().min(1, 'Enter a display name.').max(60, 'Keep the name under 60 characters.'),
  createdAt: isoInstant,
});

export const appSettingsSchema: z.ZodType<AppSettings> = z.object({
  key: z.literal('app'),
  schemaVersion,
  vault: vaultConfigSchema,
  security: securitySettingsSchema,
  profile: profileSchema.nullable().default(null),
});

export const entrySchema: z.ZodType<Entry> = z
  .object({
    id: z.string().min(1),
    createdAt: isoInstant,
    updatedAt: isoInstant,
    notebook: z.enum(NOTEBOOKS),
    mood: z.enum(MOODS).nullable(),
    title: z.string(),
    body: z.string(),
    tags: z.array(z.string()),
    transcript: z.string(),
    wordCount: z.number().int().min(0),
    imageIds: z.array(z.string()),
    voiceId: z.string().nullable(),
    linkedTrackerId: z.string().optional(),
    linkedSlipId: z.string().optional(),
    encrypted: z.boolean(),
    ciphertext: z.string().min(1).optional(),
    schemaVersion,
  })
  .superRefine((entry, ctx) => {
    if (entry.encrypted && !entry.ciphertext) {
      ctx.addIssue({ code: 'custom', message: 'Encrypted entries must include ciphertext.', path: ['ciphertext'] });
    }
  });

export const slipSchema: z.ZodType<Slip> = z.object({
  id: z.string().min(1),
  at: isoInstant,
  triggerNote: z.string(),
  triggerNoteEncrypted: z.string().optional(),
  entryId: z.string().min(1),
});

export const trackerSchema: z.ZodType<RecoveryTracker> = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.enum(TRACKER_CATEGORIES),
  startAt: isoInstant,
  slips: z.array(slipSchema),
  createdAt: isoInstant,
  updatedAt: isoInstant,
  schemaVersion,
});

export const goalSchema: z.ZodType<Goal> = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  targetDate: dateKey,
  priority: z.enum(PRIORITIES),
  progress: z.number().min(0).max(100),
  notes: z.string(),
  notesEncrypted: z.string().optional(),
  createdAt: isoInstant,
  updatedAt: isoInstant,
  schemaVersion,
});

export const habitSchema: z.ZodType<Habit> = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  completions: z.array(dateKey),
  createdAt: isoInstant,
  updatedAt: isoInstant,
  schemaVersion,
});

export const backupMediaSchema: z.ZodType<BackupMedia> = z
  .object({
    id: z.string().min(1),
    entryId: z.string().min(1),
    kind: z.enum(['image', 'audio']),
    mime: z.string().min(1),
    width: z.number().int().min(1).optional(),
    height: z.number().int().min(1).optional(),
    durationSec: z.number().min(0).optional(),
    createdAt: isoInstant,
    dataBase64: z.string(),
    encrypted: z.boolean(),
    iv: z.string().min(1).optional(),
  })
  .superRefine((media, ctx) => {
    if (media.encrypted && !media.iv) {
      ctx.addIssue({ code: 'custom', message: 'Encrypted media must include an IV.', path: ['iv'] });
    }
  });

export const backupFileSchema: z.ZodType<BackupFile> = z.object({
  app: z.literal('Tralo'),
  kind: z.literal('tralo-backup'),
  version: z.literal(1),
  exportedAt: isoInstant,
  settings: appSettingsSchema,
  data: z.object({
    entries: z.array(entrySchema),
    trackers: z.array(trackerSchema),
    goals: z.array(goalSchema),
    habits: z.array(habitSchema),
    media: z.array(backupMediaSchema),
  }),
});

export function firstZodIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'The file did not match the expected format.';
  const path = issue.path.length ? `${issue.path.join('.')}: ` : '';
  return `${path}${issue.message}`;
}
