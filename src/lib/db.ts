import Dexie, { type Table } from 'dexie';
import type { AppSettings, Entry, Goal, Habit, MediaAsset, RecoveryTracker } from '../types';
import { migrateStoredRecord, migrateStoredSettings } from './migrations';
import { entrySchema, goalSchema, habitSchema, appSettingsSchema, trackerSchema } from './schemas';

class TraloDatabase extends Dexie {
  entries!: Table<Entry, string>;
  media!: Table<MediaAsset, string>;
  trackers!: Table<RecoveryTracker, string>;
  goals!: Table<Goal, string>;
  habits!: Table<Habit, string>;
  settings!: Table<AppSettings, string>;

  constructor() {
    super('tralo-vault');
    this.version(1).stores({
      entries: 'id, createdAt, updatedAt, notebook',
      media: 'id, entryId, kind',
      trackers: 'id',
      goals: 'id',
      habits: 'id',
      settings: 'key',
    });
  }
}

export const db = new TraloDatabase();

export interface DbSnapshot {
  settings: AppSettings;
  entries: Entry[];
  trackers: RecoveryTracker[];
  goals: Goal[];
  habits: Habit[];
  media: MediaAsset[];
}

function fallbackSettings(): AppSettings {
  return {
    key: 'app',
    schemaVersion: 1,
    vault: { enabled: false },
    security: { lockOnHide: true, autoLockMinutes: 5 },
    profile: null,
  };
}

function validateRows<T>(rows: unknown[], migrate: (raw: unknown) => unknown, schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false } }): T[] {
  const out: T[] = [];
  for (const row of rows) {
    try {
      const parsed = schema.safeParse(migrate(row));
      if (parsed.success) out.push(parsed.data);
    } catch {
      // A single corrupt row should not take the whole vault down.
    }
  }
  return out;
}

/**
 * Opens IndexedDB and validates every stored row through its Zod schema.
 * A brand-new origin starts completely empty: default settings with no profile,
 * and zero entries, trackers, goals, habits or media.
 */
export async function loadSnapshot(): Promise<DbSnapshot> {
  await db.open();
  return db.transaction('rw', [db.settings, db.entries, db.trackers, db.goals, db.habits, db.media], async () => {
    const rawSettings = await db.settings.get('app');
    let settings = fallbackSettings();
    if (rawSettings) {
      try {
        const parsed = appSettingsSchema.safeParse(migrateStoredSettings(rawSettings));
        if (parsed.success) settings = parsed.data;
      } catch {
        // Fall through to safe defaults when settings cannot be migrated.
      }
    } else {
      await db.settings.put(settings);
    }

    return {
      settings,
      entries: validateRows<Entry>(await db.entries.toArray(), migrateStoredRecord, entrySchema),
      trackers: validateRows<RecoveryTracker>(await db.trackers.toArray(), migrateStoredRecord, trackerSchema),
      goals: validateRows<Goal>(await db.goals.toArray(), migrateStoredRecord, goalSchema),
      habits: validateRows<Habit>(await db.habits.toArray(), migrateStoredRecord, habitSchema),
      media: await db.media.toArray(),
    };
  });
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await db.settings.put(settings);
}

export async function putEntry(entry: Entry): Promise<void> {
  await db.entries.put(entry);
}

export async function removeEntry(id: string): Promise<void> {
  await db.transaction('rw', [db.entries, db.media], async () => {
    await db.entries.delete(id);
    await db.media.where('entryId').equals(id).delete();
  });
}

export async function putTracker(tracker: RecoveryTracker): Promise<void> {
  await db.trackers.put(tracker);
}

export async function removeTracker(id: string): Promise<void> {
  await db.trackers.delete(id);
}

export async function putGoal(goal: Goal): Promise<void> {
  await db.goals.put(goal);
}

export async function removeGoal(id: string): Promise<void> {
  await db.goals.delete(id);
}

export async function putHabit(habit: Habit): Promise<void> {
  await db.habits.put(habit);
}

export async function removeHabit(id: string): Promise<void> {
  await db.habits.delete(id);
}

export async function putMediaAsset(asset: MediaAsset): Promise<void> {
  await db.media.put(asset);
}

export async function removeMediaAsset(id: string): Promise<void> {
  await db.media.delete(id);
}

export async function getMediaAsset(id: string): Promise<MediaAsset | undefined> {
  return db.media.get(id);
}

export interface FullStateWrite {
  settings: AppSettings;
  entries: Entry[];
  trackers: RecoveryTracker[];
  goals: Goal[];
  habits: Habit[];
  media: MediaAsset[];
}

/** Atomically replaces every table with the supplied state. */
export async function replaceAllState(state: FullStateWrite): Promise<void> {
  await db.transaction('rw', [db.settings, db.entries, db.trackers, db.goals, db.habits, db.media], async () => {
    await Promise.all([
      db.entries.clear(),
      db.trackers.clear(),
      db.goals.clear(),
      db.habits.clear(),
      db.media.clear(),
    ]);
    await db.settings.put(state.settings);
    if (state.entries.length) await db.entries.bulkPut(state.entries);
    if (state.trackers.length) await db.trackers.bulkPut(state.trackers);
    if (state.goals.length) await db.goals.bulkPut(state.goals);
    if (state.habits.length) await db.habits.bulkPut(state.habits);
    if (state.media.length) await db.media.bulkPut(state.media);
  });
}

/** Clears every store and removes the database entirely. Used by "Clear all data". */
export async function wipeAllData(): Promise<void> {
  if (db.isOpen()) {
    try {
      await db.transaction('rw', [db.settings, db.entries, db.trackers, db.goals, db.habits, db.media], async () => {
        await Promise.all([
          db.settings.clear(),
          db.entries.clear(),
          db.trackers.clear(),
          db.goals.clear(),
          db.habits.clear(),
          db.media.clear(),
        ]);
      });
    } catch {
      // Deleting the database below still removes everything even if a table clear failed.
    }
    db.close();
  }
  await Dexie.delete('tralo-vault');
}

/** Request persistent storage so the browser is less likely to evict the vault. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch {
    // Not supported or denied — local data still works, it is just best-effort.
  }
  return false;
}
