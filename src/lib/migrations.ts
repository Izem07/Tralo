export const CURRENT_SCHEMA_VERSION = 1;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Upgrades older backup envelopes before Zod validation.
 * Version 0 is any backup without a schema version: we add missing
 * `schemaVersion` fields and the media array, then hand off to v1 validation.
 */
export function migrateBackup(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  const version = typeof raw.version === 'number' ? raw.version : 0;
  if (version > CURRENT_SCHEMA_VERSION) {
    throw new Error('This backup was created by a newer version of Tralo. Update the app before importing it.');
  }
  if (version < 1) return migrateV0ToV1(raw);
  return raw;
}

function migrateV0ToV1(raw: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...raw, version: 1 };
  if (!next.app) next.app = 'Tralo';
  if (!next.kind) next.kind = 'tralo-backup';
  if (!next.exportedAt) next.exportedAt = new Date().toISOString();
  if (isRecord(next.data)) {
    const data = { ...next.data };
    const addVersion = (records: unknown): unknown[] => {
      if (!Array.isArray(records)) return [];
      return records.map((record) =>
        isRecord(record) && record.schemaVersion === undefined
          ? { ...record, schemaVersion: CURRENT_SCHEMA_VERSION }
          : record,
      );
    };
    data.entries = addVersion(data.entries);
    data.trackers = addVersion(data.trackers);
    data.goals = addVersion(data.goals);
    data.habits = addVersion(data.habits);
    if (!Array.isArray(data.media)) data.media = [];
    next.data = data;
  }
  return next;
}

/** Normalizes rows read from IndexedDB before they pass through the Zod schemas. */
export function migrateStoredRecord(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  if (raw.schemaVersion === CURRENT_SCHEMA_VERSION) return raw;
  if (typeof raw.schemaVersion === 'number' && raw.schemaVersion > CURRENT_SCHEMA_VERSION) {
    throw new Error('Local data was written by a newer version of Tralo.');
  }
  return { ...raw, schemaVersion: CURRENT_SCHEMA_VERSION };
}

/** Normalizes stored settings from an earlier schema before validation. */
export function migrateStoredSettings(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  const next: Record<string, unknown> = { ...raw };
  const security = isRecord(next.security) ? { ...next.security } : {};
  if (typeof security.lockOnHide !== 'boolean') security.lockOnHide = true;
  if (typeof security.autoLockMinutes !== 'number') security.autoLockMinutes = 5;
  next.security = security;
  if (!isRecord(next.vault)) next.vault = { enabled: false };
  if (!next.key) next.key = 'app';
  // Settings written before onboarding existed have no profile yet.
  if (!isRecord(next.profile) || typeof next.profile.name !== 'string' || !next.profile.name.trim()) {
    next.profile = null;
  }
  delete next.seededAt;
  next.schemaVersion = CURRENT_SCHEMA_VERSION;
  return next;
}
