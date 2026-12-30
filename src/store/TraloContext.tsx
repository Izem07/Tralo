import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  type AppSettings,
  type BackupFile,
  type Entry,
  type EntryDraft,
  type Goal,
  type Habit,
  type MediaAsset,
  type Notebook,
  type Priority,
  type RecoveryTracker,
  type SecuritySettings,
  type Slip,
  type Tab,
  type ToastMessage,
  type TrackerCategory,
  type UserProfile,
} from '../types';
import {
  computePinHash,
  PIN_HASH_ITERATIONS,
  clearSessionVaultKey,
  createVaultCredentials,
  generateSalt,
  getSessionVaultKey,
  safeEqual,
  setSessionVaultKey,
  unlockVaultKey,
} from '../lib/crypto';
import { toDateKey } from '../lib/dates';
import {
  db,
  loadSnapshot,
  putEntry,
  putGoal,
  putHabit,
  putMediaAsset,
  putTracker,
  removeEntry,
  removeGoal,
  removeHabit,
  removeMediaAsset as removeMediaAssetRow,
  removeTracker,
  replaceAllState,
  requestPersistentStorage,
  saveSettings,
  wipeAllData,
  type DbSnapshot,
} from '../lib/db';
import {
  backupHasEncryptedContent,
  buildBackupFile,
  decodeBackupMedia,
  type TextImportEntry,
} from '../lib/export';
import {
  beginGoogleSignIn,
  clearSyncMeta,
  downloadCloudSnapshot,
  endSyncSession,
  hasSyncTokenHint,
  isSyncAuthError,
  loadSyncAccount,
  readSyncMeta,
  recordSyncAccount,
  removeStoredSyncTokens,
  resetSyncClient,
  syncErrorMessage,
  uploadCloudSnapshot,
  writeSyncMeta,
  type SyncAccount,
  type SyncMeta,
} from '../lib/sync';
import { CURRENT_SCHEMA_VERSION } from '../lib/migrations';
import { createPasskey, verifyPasskey } from '../lib/passkey';
import {
  clamp,
  countWords,
  uid,
} from '../lib/utils';
import {
  openSnapshot,
  sealEntry,
  sealGoal,
  sealSnapshot,
  sealTracker,
} from '../lib/vault';
import { useTodayKey } from '../lib/hooks';

const INITIAL_SETTINGS: AppSettings = {
  key: 'app',
  schemaVersion: CURRENT_SCHEMA_VERSION,
  vault: { enabled: false },
  security: { lockOnHide: true, autoLockMinutes: 5 },
  profile: null,
};

export interface EditorTarget {
  key: number;
  entryId?: string;
  notebook?: Notebook;
  startInZen?: boolean;
}

export interface TrackerInput {
  id?: string;
  name: string;
  category: TrackerCategory;
  startAt: string;
}

export interface GoalInput {
  id?: string;
  title: string;
  targetDate: string;
  priority: Priority;
  progress: number;
  notes: string;
}

export interface HabitInput {
  id?: string;
  title: string;
}

export interface UnlockResult {
  ok: boolean;
  needsPassphrase?: boolean;
  error?: string;
}

export interface ImportResult {
  ok: boolean;
  error?: string;
}

export type SyncBusy = 'signin' | 'signout' | 'backup' | 'restore' | null;

interface TraloContextValue {
  ready: boolean;
  initError: string | null;
  settings: AppSettings;
  profile: UserProfile | null;
  needsOnboarding: boolean;
  entries: Entry[];
  trackers: RecoveryTracker[];
  goals: Goal[];
  habits: Habit[];
  mediaAssets: MediaAsset[];
  mediaUrls: Record<string, string>;
  online: boolean;
  todayKey: string;
  locked: boolean;
  vaultUnlocked: boolean;
  activeTab: Tab;
  setActiveTab: (tab: Tab) => void;
  settingsOpen: boolean;
  settingsIntent: 'import' | null;
  openSettings: (intent?: 'import') => void;
  closeSettings: () => void;
  editorTarget: EditorTarget | null;
  openEditor: (entryId?: string, options?: { notebook?: Notebook; startInZen?: boolean }) => void;
  closeEditor: () => void;
  registerDraftFlush: (fn: (() => Promise<void>) | null) => void;
  saveEntryDraft: (draft: EntryDraft) => Promise<void>;
  deleteEntry: (id: string) => Promise<void>;
  addMediaAsset: (asset: MediaAsset) => Promise<void>;
  removeMediaAsset: (id: string) => Promise<void>;
  saveTracker: (input: TrackerInput) => Promise<void>;
  deleteTracker: (id: string) => Promise<void>;
  logSlip: (trackerId: string, triggerNote: string) => Promise<Slip | null>;
  saveGoal: (input: GoalInput) => Promise<void>;
  updateGoalProgress: (id: string, progress: number) => Promise<void>;
  deleteGoal: (id: string) => Promise<void>;
  saveHabit: (input: HabitInput) => Promise<void>;
  deleteHabit: (id: string) => Promise<void>;
  toggleHabit: (id: string) => Promise<void>;
  setPin: (pin: string) => Promise<void>;
  removePin: () => Promise<void>;
  enablePasskey: () => Promise<ImportResult>;
  disablePasskey: () => Promise<void>;
  updateSecurity: (patch: Partial<Pick<SecuritySettings, 'lockOnHide' | 'autoLockMinutes'>>) => Promise<void>;
  enableVault: (passphrase: string) => Promise<void>;
  disableVault: (passphrase: string) => Promise<void>;
  changeVaultPassphrase: (current: string, next: string) => Promise<ImportResult>;
  verifyPin: (pin: string) => Promise<boolean>;
  unlockWithPin: (pin: string) => Promise<UnlockResult>;
  unlockWithPasskey: () => Promise<UnlockResult>;
  unlockWithPassphrase: (passphrase: string) => Promise<UnlockResult>;
  lockApp: (silent?: boolean) => Promise<void>;
  ensureProfile: (name: string) => Promise<UserProfile>;
  updateProfile: (name: string) => Promise<void>;
  clearAllData: () => Promise<void>;
  importBackup: (backup: BackupFile, mode: 'merge' | 'replace', passphrase?: string) => Promise<ImportResult>;
  importTextEntries: (items: TextImportEntry[]) => Promise<number>;
  syncAccount: SyncAccount | null;
  syncMeta: SyncMeta;
  syncLoading: boolean;
  syncBusy: SyncBusy;
  syncError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOutSync: () => Promise<void>;
  uploadCloudBackup: () => Promise<ImportResult>;
  restoreCloudBackup: (passphrase: string, mode: 'merge' | 'replace') => Promise<ImportResult>;
  clearSyncError: () => void;
  showToast: (text: string, tone?: ToastMessage['tone']) => void;
  toast: ToastMessage | null;
  dismissToast: () => void;
}

const TraloContext = createContext<TraloContextValue | null>(null);

function sortEntries(list: Entry[]): Entry[] {
  return [...list].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

function sortTrackers(list: RecoveryTracker[]): RecoveryTracker[] {
  return [...list].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

function sortGoals(list: Goal[]): Goal[] {
  return [...list].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

function sortHabits(list: Habit[]): Habit[] {
  return [...list].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

function plainGoal(goal: Goal): Goal {
  const next: Goal = { ...goal };
  delete next.notesEncrypted;
  return next;
}

function plainTracker(tracker: RecoveryTracker): RecoveryTracker {
  return {
    ...tracker,
    slips: tracker.slips.map((slip) => {
      const next: Slip = { ...slip };
      delete next.triggerNoteEncrypted;
      return next;
    }),
  };
}

function cleanMemoryEntry(entry: Entry, vaultOn: boolean): Entry {
  const next: Entry = { ...entry, encrypted: vaultOn };
  delete next.ciphertext;
  return next;
}

function mergeById<T extends { id: string }>(base: T[], incoming: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of base) map.set(item.id, item);
  for (const item of incoming) map.set(item.id, item);
  return Array.from(map.values());
}

export function TraloProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [settings, setSettings] = useState<AppSettings>(INITIAL_SETTINGS);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [trackers, setTrackers] = useState<RecoveryTracker[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [mediaAssets, setMediaAssets] = useState<MediaAsset[]>([]);
  const [online, setOnline] = useState<boolean>(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [locked, setLocked] = useState(false);
  const [vaultUnlocked, setVaultUnlocked] = useState(true);
  const [activeTab, setActiveTabState] = useState<Tab>('journal');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsIntent, setSettingsIntent] = useState<'import' | null>(null);
  const [editorTarget, setEditorTarget] = useState<EditorTarget | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [syncAccount, setSyncAccount] = useState<SyncAccount | null>(null);
  const [syncMeta, setSyncMeta] = useState<SyncMeta>(() => readSyncMeta());
  const [syncLoading, setSyncLoading] = useState<boolean>(() => hasSyncTokenHint());
  const [syncBusy, setSyncBusy] = useState<SyncBusy>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const todayKey = useTodayKey();
  const needsOnboarding = ready && !initError && settings.profile === null;

  const settingsRef = useRef(settings);
  const entriesRef = useRef(entries);
  const trackersRef = useRef(trackers);
  const goalsRef = useRef(goals);
  const habitsRef = useRef(habits);
  const mediaRef = useRef(mediaAssets);
  const lockedRef = useRef(locked);
  const readyRef = useRef(ready);
  const draftFlushRef = useRef<(() => Promise<void>) | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastIdRef = useRef(0);
  const editorKeyRef = useRef(1);

  settingsRef.current = settings;
  entriesRef.current = entries;
  trackersRef.current = trackers;
  goalsRef.current = goals;
  habitsRef.current = habits;
  mediaRef.current = mediaAssets;
  lockedRef.current = locked;
  readyRef.current = ready;

  /* ----------------------------- toasts ----------------------------- */

  const showToast = useCallback((text: string, tone: ToastMessage['tone'] = 'default') => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, text, tone });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast(null);
  }, []);

  useEffect(
    () => () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    },
    [],
  );

  /* ------------------------- media object URLs ---------------------- */

  const mediaUrls = useMemo(() => {
    const map: Record<string, string> = {};
    for (const asset of mediaAssets) map[asset.id] = URL.createObjectURL(asset.blob);
    return map;
  }, [mediaAssets]);

  useEffect(
    () => () => {
      for (const url of Object.values(mediaUrls)) URL.revokeObjectURL(url);
    },
    [mediaUrls],
  );

  /* ----------------------------- online ----------------------------- */

  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  /* --------------------------- hydration ---------------------------- */

  const applyPlainState = useCallback((snapshot: DbSnapshot, vaultOn: boolean) => {
    setEntries(sortEntries(snapshot.entries.map((entry) => cleanMemoryEntry(entry, vaultOn))));
    setTrackers(sortTrackers(snapshot.trackers.map(plainTracker)));
    setGoals(sortGoals(snapshot.goals.map(plainGoal)));
    setHabits(sortHabits(snapshot.habits));
    setMediaAssets(snapshot.media);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const snapshot = await loadSnapshot();
        if (cancelled) return;
        const s = snapshot.settings;
        settingsRef.current = s;
        setSettings(s);
        if (s.vault.enabled) {
          setHabits(sortHabits(snapshot.habits));
          setVaultUnlocked(false);
          setLocked(true);
        } else {
          applyPlainState(snapshot, false);
          setVaultUnlocked(true);
          setLocked(Boolean(s.security.pinHash || s.security.passkeyCredentialId));
        }
        readyRef.current = true;
        setReady(true);
        void requestPersistentStorage();
      } catch (error) {
        if (cancelled) return;
        setInitError(error instanceof Error ? error.message : 'Tralo could not open local storage.');
        readyRef.current = true;
        setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyPlainState]);

  /* ------------------------ cloud session --------------------------- */

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const storedMeta = readSyncMeta();
    setSyncMeta(storedMeta);

    if (!hasSyncTokenHint()) {
      setSyncAccount(null);
      setSyncLoading(false);
      return;
    }

    if (!online) {
      setSyncAccount(
        (prev) =>
          prev ??
          (storedMeta.accountEmail
            ? { id: storedMeta.accountEmail, email: storedMeta.accountEmail, name: null }
            : null),
      );
      setSyncLoading(false);
      return;
    }

    let cameFromAuth = false;
    try {
      cameFromAuth = new URLSearchParams(window.location.search).has('access_token');
    } catch {
      // ignore malformed URLs
    }

    setSyncLoading(true);
    void (async () => {
      try {
        const account = await loadSyncAccount();
        if (cancelled) return;
        if (account) {
          setSyncAccount(account);
          setSyncMeta(recordSyncAccount(account.email));
          if (cameFromAuth) showToast(`Signed in as ${account.email}`, 'success');
        } else {
          setSyncAccount(null);
          if (!hasSyncTokenHint()) setSyncMeta(clearSyncMeta());
        }
      } catch {
        // Keep a cached email if possible; cloud actions remain disabled while offline.
        setSyncAccount(
          (prev) =>
            prev ??
            (storedMeta.accountEmail
              ? { id: storedMeta.accountEmail, email: storedMeta.accountEmail, name: null }
              : null),
        );
      } finally {
        if (!cancelled) setSyncLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [ready, online, showToast]);

  /* -------------------------- entry actions ------------------------- */

  const openEditor = useCallback(
    (entryId?: string, options?: { notebook?: Notebook; startInZen?: boolean }) => {
      if (entryId) {
        const exists = entriesRef.current.some((entry) => entry.id === entryId);
        if (!exists) {
          showToast('That entry is no longer available.', 'danger');
          return;
        }
      }
      editorKeyRef.current += 1;
      setEditorTarget({
        key: editorKeyRef.current,
        entryId,
        notebook: options?.notebook,
        startInZen: options?.startInZen,
      });
    },
    [showToast],
  );

  const closeEditor = useCallback(() => setEditorTarget(null), []);

  const registerDraftFlush = useCallback((fn: (() => Promise<void>) | null) => {
    draftFlushRef.current = fn;
  }, []);

  const persistSettings = useCallback(
    async (next: AppSettings, successToast?: string) => {
      settingsRef.current = next;
      setSettings(next);
      await saveSettings(next);
      if (successToast) showToast(successToast, 'success');
    },
    [showToast],
  );

  /* --------------------------- profile actions ---------------------- */

  const ensureProfile = useCallback(
    async (name: string): Promise<UserProfile> => {
      const existing = settingsRef.current.profile;
      if (existing) return existing;
      const clean = name.trim();
      if (!clean) throw new Error('Enter a display name.');
      if (clean.length > 60) throw new Error('Keep the name under 60 characters.');
      const profile: UserProfile = { name: clean, createdAt: new Date().toISOString() };
      await persistSettings({ ...settingsRef.current, profile });
      return profile;
    },
    [persistSettings],
  );

  const updateProfile = useCallback(
    async (name: string) => {
      const clean = name.trim();
      if (!clean) throw new Error('Enter a display name.');
      if (clean.length > 60) throw new Error('Keep the name under 60 characters.');
      const existing = settingsRef.current.profile;
      const profile: UserProfile = {
        name: clean,
        createdAt: existing?.createdAt ?? new Date().toISOString(),
      };
      await persistSettings({ ...settingsRef.current, profile }, 'Profile updated');
    },
    [persistSettings],
  );

  const clearAllData = useCallback(async () => {
    draftFlushRef.current = null;
    clearSessionVaultKey();
    try {
      await wipeAllData();
    } finally {
      try {
        window.localStorage.clear();
        window.sessionStorage.clear();
      } catch {
        // Session storage can be unavailable in hardened browsers; the reload still resets the app.
      }
    }
    window.location.reload();
  }, []);

  const saveEntryDraft = useCallback(async (draft: EntryDraft) => {
    const s = settingsRef.current;
    const vaultOn = s.vault.enabled;
    const key = getSessionVaultKey();
    if (vaultOn && !key) throw new Error('The vault is locked.');
    const nowIso = new Date().toISOString();
    const plain: Entry = {
      id: draft.id,
      createdAt: draft.createdAt,
      updatedAt: nowIso,
      notebook: draft.notebook,
      mood: draft.mood,
      title: draft.title,
      body: draft.body,
      tags: draft.tags,
      transcript: draft.transcript,
      wordCount: countWords(draft.body),
      imageIds: draft.imageIds,
      voiceId: draft.voiceId,
      ...(draft.linkedTrackerId ? { linkedTrackerId: draft.linkedTrackerId } : {}),
      ...(draft.linkedSlipId ? { linkedSlipId: draft.linkedSlipId } : {}),
      encrypted: vaultOn,
      schemaVersion: CURRENT_SCHEMA_VERSION,
    };
    const storage = vaultOn && key ? await sealEntry(key, plain) : plain;
    setEntries((prev) => sortEntries([...prev.filter((entry) => entry.id !== plain.id), plain]));
    await putEntry(storage);
  }, []);

  const deleteEntry = useCallback(
    async (id: string) => {
      await removeEntry(id);
      setEntries((prev) => prev.filter((entry) => entry.id !== id));
      setMediaAssets((prev) => prev.filter((asset) => asset.entryId !== id));
      showToast('Entry deleted');
    },
    [showToast],
  );

  const addMediaAsset = useCallback(async (asset: MediaAsset) => {
    await putMediaAsset(asset);
    setMediaAssets((prev) => [...prev.filter((item) => item.id !== asset.id), asset]);
  }, []);

  const removeMediaAsset = useCallback(async (id: string) => {
    await removeMediaAssetRow(id);
    setMediaAssets((prev) => prev.filter((item) => item.id !== id));
  }, []);

  /* ------------------------- recovery actions ----------------------- */

  const saveTracker = useCallback(
    async (input: TrackerInput) => {
      const s = settingsRef.current;
      const key = getSessionVaultKey();
      if (s.vault.enabled && !key) throw new Error('The vault is locked.');
      const nowIso = new Date().toISOString();
      const existing = input.id ? trackersRef.current.find((tracker) => tracker.id === input.id) : undefined;
      const tracker: RecoveryTracker = existing
        ? {
            ...existing,
            name: input.name.trim(),
            category: input.category,
            startAt: input.startAt,
            updatedAt: nowIso,
          }
        : {
            id: uid('trk'),
            name: input.name.trim(),
            category: input.category,
            startAt: input.startAt,
            slips: [],
            createdAt: nowIso,
            updatedAt: nowIso,
            schemaVersion: CURRENT_SCHEMA_VERSION,
          };
      const storage = s.vault.enabled && key ? await sealTracker(key, tracker) : plainTracker(tracker);
      setTrackers((prev) =>
        sortTrackers(existing ? prev.map((item) => (item.id === tracker.id ? tracker : item)) : [...prev, tracker]),
      );
      await putTracker(storage);
      showToast(existing ? 'Tracker updated' : 'Tracker added', 'success');
    },
    [showToast],
  );

  const deleteTracker = useCallback(
    async (id: string) => {
      await removeTracker(id);
      setTrackers((prev) => prev.filter((tracker) => tracker.id !== id));
      showToast('Tracker deleted');
    },
    [showToast],
  );

  const logSlip = useCallback(
    async (trackerId: string, triggerNote: string): Promise<Slip | null> => {
      const s = settingsRef.current;
      const key = getSessionVaultKey();
      if (s.vault.enabled && !key) throw new Error('The vault is locked.');
      const tracker = trackersRef.current.find((item) => item.id === trackerId);
      if (!tracker) return null;
      const now = new Date();
      const atIso = now.toISOString();
      const slipId = uid('slip');
      const entryId = uid('ent');
      const note = triggerNote.trim().slice(0, 1000);
      const slip: Slip = { id: slipId, at: atIso, triggerNote: note, entryId };
      const body = [
        note || 'No trigger note was added. A slip is information, not a verdict.',
        '',
        'What led up to it:',
        '',
        'What I will do differently next time:',
        '',
        'Counter reset. Starting again from this moment.',
      ].join('\n');
      const entryPlain: Entry = {
        id: entryId,
        createdAt: atIso,
        updatedAt: atIso,
        notebook: 'Recovery',
        mood: 'Restless',
        title: `Slip logged: ${tracker.name}`,
        body,
        tags: ['recovery', 'slip'],
        transcript: '',
        wordCount: countWords(body),
        imageIds: [],
        voiceId: null,
        linkedTrackerId: tracker.id,
        linkedSlipId: slipId,
        encrypted: s.vault.enabled,
        schemaVersion: CURRENT_SCHEMA_VERSION,
      };
      const trackerPlain: RecoveryTracker = {
        ...tracker,
        slips: [...tracker.slips, slip],
        updatedAt: atIso,
      };
      const [entryStorage, trackerStorage] =
        s.vault.enabled && key
          ? await Promise.all([sealEntry(key, entryPlain), sealTracker(key, trackerPlain)])
          : [entryPlain, plainTracker(trackerPlain)];
      setEntries((prev) => sortEntries([...prev, entryPlain]));
      setTrackers((prev) => sortTrackers(prev.map((item) => (item.id === trackerId ? trackerPlain : item))));
      await Promise.all([putEntry(entryStorage), putTracker(trackerStorage)]);
      showToast('Slip logged. Timer reset.', 'default');
      return slip;
    },
    [showToast],
  );

  /* --------------------------- goal actions ------------------------- */

  const saveGoal = useCallback(
    async (input: GoalInput) => {
      const s = settingsRef.current;
      const key = getSessionVaultKey();
      if (s.vault.enabled && !key) throw new Error('The vault is locked.');
      const nowIso = new Date().toISOString();
      const existing = input.id ? goalsRef.current.find((goal) => goal.id === input.id) : undefined;
      const goal: Goal = existing
        ? {
            ...existing,
            title: input.title.trim(),
            targetDate: input.targetDate,
            priority: input.priority,
            progress: clamp(Math.round(input.progress), 0, 100),
            notes: input.notes.trim(),
            updatedAt: nowIso,
          }
        : {
            id: uid('gol'),
            title: input.title.trim(),
            targetDate: input.targetDate,
            priority: input.priority,
            progress: clamp(Math.round(input.progress), 0, 100),
            notes: input.notes.trim(),
            createdAt: nowIso,
            updatedAt: nowIso,
            schemaVersion: CURRENT_SCHEMA_VERSION,
          };
      const storage = s.vault.enabled && key ? await sealGoal(key, goal) : plainGoal(goal);
      setGoals((prev) => sortGoals(existing ? prev.map((item) => (item.id === goal.id ? goal : item)) : [...prev, goal]));
      await putGoal(storage);
      showToast(existing ? 'Goal updated' : 'Goal added', 'success');
    },
    [showToast],
  );

  const updateGoalProgress = useCallback(async (id: string, progress: number) => {
    const goal = goalsRef.current.find((item) => item.id === id);
    if (!goal) return;
    const s = settingsRef.current;
    const key = getSessionVaultKey();
    if (s.vault.enabled && !key) return;
    const updated: Goal = {
      ...goal,
      progress: clamp(Math.round(progress), 0, 100),
      updatedAt: new Date().toISOString(),
    };
    setGoals((prev) => prev.map((item) => (item.id === id ? updated : item)));
    const storage = s.vault.enabled && key ? await sealGoal(key, updated) : plainGoal(updated);
    await putGoal(storage);
  }, []);

  const deleteGoal = useCallback(
    async (id: string) => {
      await removeGoal(id);
      setGoals((prev) => prev.filter((goal) => goal.id !== id));
      showToast('Goal deleted');
    },
    [showToast],
  );

  /* -------------------------- habit actions ------------------------- */

  const saveHabit = useCallback(
    async (input: HabitInput) => {
      const nowIso = new Date().toISOString();
      const existing = input.id ? habitsRef.current.find((habit) => habit.id === input.id) : undefined;
      const habit: Habit = existing
        ? { ...existing, title: input.title.trim(), updatedAt: nowIso }
        : {
            id: uid('hab'),
            title: input.title.trim(),
            completions: [],
            createdAt: nowIso,
            updatedAt: nowIso,
            schemaVersion: CURRENT_SCHEMA_VERSION,
          };
      setHabits((prev) => sortHabits(existing ? prev.map((item) => (item.id === habit.id ? habit : item)) : [...prev, habit]));
      await putHabit(habit);
      showToast(existing ? 'Habit updated' : 'Habit added', 'success');
    },
    [showToast],
  );

  const deleteHabit = useCallback(
    async (id: string) => {
      await removeHabit(id);
      setHabits((prev) => prev.filter((habit) => habit.id !== id));
      showToast('Habit deleted');
    },
    [showToast],
  );

  const toggleHabit = useCallback(
    async (id: string) => {
      const habit = habitsRef.current.find((item) => item.id === id);
      if (!habit) return;
      const today = toDateKey(new Date());
      const done = habit.completions.includes(today);
      const completions = done
        ? habit.completions.filter((key) => key !== today)
        : [...habit.completions, today].sort();
      const updated: Habit = { ...habit, completions, updatedAt: new Date().toISOString() };
      setHabits((prev) => prev.map((item) => (item.id === id ? updated : item)));
      try {
        await putHabit(updated);
      } catch {
        setHabits((prev) => prev.map((item) => (item.id === id ? habit : item)));
        showToast('Could not save that habit. Check device storage.', 'danger');
      }
    },
    [showToast],
  );

  /* ------------------------ security actions ------------------------ */

  const verifyPin = useCallback(async (pin: string): Promise<boolean> => {
    const sec = settingsRef.current.security;
    if (!sec.pinHash || !sec.pinSalt || !/^\d{4}$/.test(pin)) return false;
    const hash = await computePinHash(pin, sec.pinSalt, sec.pinIterations ?? PIN_HASH_ITERATIONS);
    return safeEqual(hash, sec.pinHash);
  }, []);

  const setPin = useCallback(
    async (pin: string) => {
      if (!/^\d{4}$/.test(pin)) throw new Error('PIN must be exactly four digits.');
      const salt = generateSalt();
      const hash = await computePinHash(pin, salt, PIN_HASH_ITERATIONS);
      const sec: SecuritySettings = {
        ...settingsRef.current.security,
        pinSalt: salt,
        pinHash: hash,
        pinIterations: PIN_HASH_ITERATIONS,
      };
      await persistSettings({ ...settingsRef.current, security: sec }, 'PIN saved');
    },
    [persistSettings],
  );

  const removePin = useCallback(async () => {
    const sec: SecuritySettings = { ...settingsRef.current.security };
    delete sec.pinSalt;
    delete sec.pinHash;
    delete sec.pinIterations;
    delete sec.passkeyCredentialId;
    await persistSettings({ ...settingsRef.current, security: sec }, 'PIN and passkey removed');
  }, [persistSettings]);

  const enablePasskey = useCallback(async (): Promise<ImportResult> => {
    if (!settingsRef.current.security.pinHash) {
      return { ok: false, error: 'Set a PIN first so you always have a way back into Tralo.' };
    }
    const result = await createPasskey();
    if (!result.ok) return { ok: false, error: result.error };
    const sec: SecuritySettings = { ...settingsRef.current.security, passkeyCredentialId: result.credentialId };
    try {
      await persistSettings({ ...settingsRef.current, security: sec }, 'Passkey unlock enabled');
      return { ok: true };
    } catch {
      return { ok: false, error: 'Passkey was created but could not be saved.' };
    }
  }, [persistSettings]);

  const disablePasskey = useCallback(async () => {
    const sec: SecuritySettings = { ...settingsRef.current.security };
    delete sec.passkeyCredentialId;
    await persistSettings({ ...settingsRef.current, security: sec }, 'Passkey unlock disabled');
  }, [persistSettings]);

  const updateSecurity = useCallback(
    async (patch: Partial<Pick<SecuritySettings, 'lockOnHide' | 'autoLockMinutes'>>) => {
      const sec: SecuritySettings = { ...settingsRef.current.security, ...patch };
      await persistSettings({ ...settingsRef.current, security: sec });
    },
    [persistSettings],
  );

  const unlockWithPassphrase = useCallback(async (passphrase: string): Promise<UnlockResult> => {
    const s = settingsRef.current;
    if (!s.vault.enabled) {
      setLocked(false);
      setVaultUnlocked(true);
      return { ok: true };
    }
    try {
      const key = await unlockVaultKey(passphrase, s.vault);
      if (!key) return { ok: false, error: 'Incorrect passphrase.' };
      const snapshot = await loadSnapshot();
      const opened = await openSnapshot(key, {
        entries: snapshot.entries,
        trackers: snapshot.trackers,
        goals: snapshot.goals,
      });
      setSessionVaultKey(key);
      settingsRef.current = snapshot.settings;
      setSettings(snapshot.settings);
      applyPlainState(
        {
          ...snapshot,
          entries: opened.entries,
          trackers: opened.trackers,
          goals: opened.goals,
        },
        true,
      );
      setVaultUnlocked(true);
      setLocked(false);
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'The vault could not be decrypted.',
      };
    }
  }, [applyPlainState]);

  const unlockWithPin = useCallback(
    async (pin: string): Promise<UnlockResult> => {
      const ok = await verifyPin(pin);
      if (!ok) return { ok: false, error: 'Incorrect PIN.' };
      if (settingsRef.current.vault.enabled) return { ok: true, needsPassphrase: true };
      setVaultUnlocked(true);
      setLocked(false);
      return { ok: true };
    },
    [verifyPin],
  );

  const unlockWithPasskey = useCallback(async (): Promise<UnlockResult> => {
    const credentialId = settingsRef.current.security.passkeyCredentialId;
    if (!credentialId) return { ok: false, error: 'No passkey is registered on this device.' };
    const result = await verifyPasskey(credentialId);
    if (!result.ok) return { ok: false, error: result.error ?? 'Biometric unlock was unavailable.' };
    if (settingsRef.current.vault.enabled) return { ok: true, needsPassphrase: true };
    setVaultUnlocked(true);
    setLocked(false);
    return { ok: true };
  }, []);

  const lockApp = useCallback(
    async (silent = false) => {
      const s = settingsRef.current;
      const canLock = Boolean(s.security.pinHash || s.security.passkeyCredentialId || s.vault.enabled);
      if (!canLock) {
        if (!silent) showToast('Set a PIN or enable encryption in Settings to lock Tralo.');
        return;
      }
      if (lockedRef.current || !readyRef.current) return;
      try {
        await draftFlushRef.current?.();
      } catch {
        // Even if a draft flush fails, privacy comes first: lock the app.
      }
      clearSessionVaultKey();
      if (s.vault.enabled) {
        setEntries([]);
        setTrackers([]);
        setGoals([]);
        setMediaAssets([]);
        setVaultUnlocked(false);
      }
      lockedRef.current = true;
      setEditorTarget(null);
      setSettingsOpen(false);
      setSettingsIntent(null);
      setLocked(true);
    },
    [showToast],
  );

  /* -------------------------- vault actions ------------------------- */

  const enableVault = useCallback(
    async (passphrase: string) => {
      if (passphrase.length < 8) throw new Error('Use at least 8 characters for the vault passphrase.');
      if (settingsRef.current.vault.enabled) throw new Error('Encryption is already enabled.');
      const { key, config } = await createVaultCredentials(passphrase);
      const snapshot = { entries: entriesRef.current, trackers: trackersRef.current, goals: goalsRef.current };
      const sealed = await sealSnapshot(key, snapshot);
      const nextSettings: AppSettings = { ...settingsRef.current, vault: config };
      await db.transaction('rw', [db.entries, db.trackers, db.goals, db.settings], async () => {
        await db.entries.clear();
        if (sealed.entries.length) await db.entries.bulkPut(sealed.entries);
        await db.trackers.clear();
        if (sealed.trackers.length) await db.trackers.bulkPut(sealed.trackers);
        await db.goals.clear();
        if (sealed.goals.length) await db.goals.bulkPut(sealed.goals);
        await db.settings.put(nextSettings);
      });
      setSessionVaultKey(key);
      settingsRef.current = nextSettings;
      setSettings(nextSettings);
      setEntries((prev) => prev.map((entry) => cleanMemoryEntry(entry, true)));
      setVaultUnlocked(true);
      showToast('Vault encryption enabled', 'success');
    },
    [showToast],
  );

  const disableVault = useCallback(
    async (passphrase: string) => {
      const s = settingsRef.current;
      if (!s.vault.enabled) throw new Error('Encryption is not enabled.');
      const key = await unlockVaultKey(passphrase, s.vault);
      if (!key) throw new Error('Incorrect passphrase.');
      const [rawEntries, rawTrackers, rawGoals] = await Promise.all([
        db.entries.toArray(),
        db.trackers.toArray(),
        db.goals.toArray(),
      ]);
      const opened = await openSnapshot(key, { entries: rawEntries, trackers: rawTrackers, goals: rawGoals });
      const plainEntries = opened.entries.map((entry) => cleanMemoryEntry(entry, false));
      const plainTrackers = opened.trackers.map(plainTracker);
      const plainGoals = opened.goals.map(plainGoal);
      const nextSettings: AppSettings = { ...s, vault: { enabled: false } };
      await db.transaction('rw', [db.entries, db.trackers, db.goals, db.settings], async () => {
        await db.entries.clear();
        if (plainEntries.length) await db.entries.bulkPut(plainEntries);
        await db.trackers.clear();
        if (plainTrackers.length) await db.trackers.bulkPut(plainTrackers);
        await db.goals.clear();
        if (plainGoals.length) await db.goals.bulkPut(plainGoals);
        await db.settings.put(nextSettings);
      });
      clearSessionVaultKey();
      settingsRef.current = nextSettings;
      setSettings(nextSettings);
      setEntries(sortEntries(plainEntries));
      setTrackers(sortTrackers(plainTrackers));
      setGoals(sortGoals(plainGoals));
      setVaultUnlocked(true);
      showToast('Encryption disabled', 'success');
    },
    [showToast],
  );

  const changeVaultPassphrase = useCallback(
    async (current: string, next: string): Promise<ImportResult> => {
      if (next.length < 8) return { ok: false, error: 'Use at least 8 characters for the new passphrase.' };
      const s = settingsRef.current;
      if (!s.vault.enabled) return { ok: false, error: 'Encryption is not enabled.' };
      const oldKey = await unlockVaultKey(current, s.vault);
      if (!oldKey) return { ok: false, error: 'Current passphrase is incorrect.' };
      try {
        const { key: newKey, config: newConfig } = await createVaultCredentials(next);
        const [rawEntries, rawTrackers, rawGoals] = await Promise.all([
          db.entries.toArray(),
          db.trackers.toArray(),
          db.goals.toArray(),
        ]);
        const opened = await openSnapshot(oldKey, { entries: rawEntries, trackers: rawTrackers, goals: rawGoals });
        const resealed = await sealSnapshot(newKey, opened);
        const nextSettings: AppSettings = { ...s, vault: newConfig };
        await db.transaction('rw', [db.entries, db.trackers, db.goals, db.settings], async () => {
          await db.entries.clear();
          if (resealed.entries.length) await db.entries.bulkPut(resealed.entries);
          await db.trackers.clear();
          if (resealed.trackers.length) await db.trackers.bulkPut(resealed.trackers);
          await db.goals.clear();
          if (resealed.goals.length) await db.goals.bulkPut(resealed.goals);
          await db.settings.put(nextSettings);
        });
        setSessionVaultKey(newKey);
        settingsRef.current = nextSettings;
        setSettings(nextSettings);
        showToast('Vault passphrase changed', 'success');
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : 'The passphrase could not be changed.' };
      }
    },
    [showToast],
  );

  /* ------------------------- import actions ------------------------- */

  const importBackup = useCallback(
    async (backup: BackupFile, mode: 'merge' | 'replace', passphrase?: string): Promise<ImportResult> => {
      try {
        const backupVaultOn = backup.settings.vault.enabled;
        const anyEncrypted = backupHasEncryptedContent(backup);
        let backupKey: CryptoKey | null = null;
        if (backupVaultOn) {
          if (!passphrase) return { ok: false, error: 'Enter the passphrase for this encrypted backup.' };
          backupKey = await unlockVaultKey(passphrase, backup.settings.vault);
          if (!backupKey) return { ok: false, error: 'Incorrect backup passphrase.' };
        } else if (anyEncrypted) {
          return { ok: false, error: 'This backup contains encrypted records without vault settings, so it cannot be opened.' };
        }

        const backupMedia = await decodeBackupMedia(backup, backupKey);
        const opened = await openSnapshot(backupKey, {
          entries: backup.data.entries,
          trackers: backup.data.trackers,
          goals: backup.data.goals,
        });
        const incomingEntries = opened.entries;
        const incomingTrackers = opened.trackers.map(plainTracker);
        const incomingGoals = opened.goals.map(plainGoal);
        const incomingHabits = backup.data.habits;

        const current = {
          settings: settingsRef.current,
          entries: entriesRef.current,
          trackers: trackersRef.current,
          goals: goalsRef.current,
          habits: habitsRef.current,
          media: mediaRef.current,
        };
        const currentKey = getSessionVaultKey();
        const currentVaultOn = current.settings.vault.enabled;
        if (currentVaultOn && !currentKey) return { ok: false, error: 'Unlock your vault before importing.' };

        let nextSettings: AppSettings;
        let targetKey: CryptoKey | null;
        let targetVaultOn: boolean;

        const incomingProfile = backup.settings.profile;

        if (mode === 'replace') {
          const restoredSecurity: SecuritySettings = { ...backup.settings.security };
          // Passkeys are device-bound and cannot travel in a backup.
          delete restoredSecurity.passkeyCredentialId;
          nextSettings = {
            ...backup.settings,
            key: 'app',
            schemaVersion: CURRENT_SCHEMA_VERSION,
            security: restoredSecurity,
            profile: incomingProfile ?? current.settings.profile,
          };
          targetVaultOn = backup.settings.vault.enabled;
          targetKey = targetVaultOn ? backupKey : null;
        } else if (currentVaultOn) {
          nextSettings = { ...current.settings, profile: incomingProfile ?? current.settings.profile };
          targetVaultOn = true;
          targetKey = currentKey;
        } else if (backupVaultOn) {
          nextSettings = {
            ...current.settings,
            vault: backup.settings.vault,
            profile: incomingProfile ?? current.settings.profile,
          };
          targetVaultOn = true;
          targetKey = backupKey;
        } else {
          nextSettings = { ...current.settings, profile: incomingProfile ?? current.settings.profile };
          targetVaultOn = false;
          targetKey = null;
        }

        let mergedEntries: Entry[];
        let mergedTrackers: RecoveryTracker[];
        let mergedGoals: Goal[];
        let mergedHabits: Habit[];
        let mergedMedia: MediaAsset[];

        if (mode === 'replace') {
          mergedEntries = incomingEntries;
          mergedTrackers = incomingTrackers;
          mergedGoals = incomingGoals;
          mergedHabits = incomingHabits;
          mergedMedia = backupMedia;
        } else {
          mergedEntries = mergeById(current.entries, incomingEntries);
          mergedTrackers = mergeById(current.trackers, incomingTrackers);
          mergedGoals = mergeById(current.goals, incomingGoals);
          const habitMap = new Map(current.habits.map((habit) => [habit.id, habit]));
          for (const habit of incomingHabits) {
            const existing = habitMap.get(habit.id);
            habitMap.set(
              habit.id,
              existing
                ? {
                    ...habit,
                    createdAt: existing.createdAt,
                    completions: Array.from(new Set([...existing.completions, ...habit.completions])).sort(),
                  }
                : habit,
            );
          }
          mergedHabits = Array.from(habitMap.values());
          mergedMedia = mergeById(current.media, backupMedia);
          const referenced = new Set<string>();
          for (const entry of mergedEntries) {
            for (const id of entry.imageIds) referenced.add(id);
            if (entry.voiceId) referenced.add(entry.voiceId);
          }
          mergedMedia = mergedMedia.filter((asset) => referenced.has(asset.id));
        }

        const memoryEntries = mergedEntries.map((entry) => cleanMemoryEntry(entry, targetVaultOn));
        const memoryTrackers = mergedTrackers.map(plainTracker);
        const memoryGoals = mergedGoals.map(plainGoal);

        let storage;
        if (targetVaultOn && targetKey) {
          storage = await sealSnapshot(targetKey, {
            entries: memoryEntries,
            trackers: memoryTrackers,
            goals: memoryGoals,
          });
        } else {
          storage = {
            entries: memoryEntries.map((entry) => cleanMemoryEntry(entry, false)),
            trackers: memoryTrackers,
            goals: memoryGoals,
          };
        }

        await replaceAllState({
          settings: nextSettings,
          entries: storage.entries,
          trackers: storage.trackers,
          goals: storage.goals,
          habits: mergedHabits,
          media: mergedMedia,
        });

        if (targetVaultOn && targetKey) setSessionVaultKey(targetKey);
        else clearSessionVaultKey();
        settingsRef.current = nextSettings;
        setSettings(nextSettings);
        setEntries(sortEntries(memoryEntries));
        setTrackers(sortTrackers(memoryTrackers));
        setGoals(sortGoals(memoryGoals));
        setHabits(sortHabits(mergedHabits));
        setMediaAssets(mergedMedia);
        setVaultUnlocked(true);
        showToast(mode === 'replace' ? 'Backup restored' : 'Backup merged', 'success');
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : 'The backup could not be imported.' };
      }
    },
    [showToast],
  );

  /* ------------------------- cloud actions -------------------------- */

  const clearSyncError = useCallback(() => setSyncError(null), []);

  const markSyncAuthExpired = useCallback(() => {
    setSyncAccount(null);
    removeStoredSyncTokens();
    resetSyncClient();
    setSyncMeta((prev) => {
      const next = { ...prev };
      delete next.accountEmail;
      return writeSyncMeta(next);
    });
  }, []);

  const signInWithGoogle = useCallback(async () => {
    if (!online) {
      setSyncError('Connect to the internet to sign in with Google.');
      return;
    }
    setSyncError(null);
    setSyncBusy('signin');
    try {
      await beginGoogleSignIn();
    } catch (error) {
      setSyncBusy(null);
      setSyncError(syncErrorMessage(error));
    }
  }, [online]);

  const signOutSync = useCallback(async () => {
    setSyncError(null);
    setSyncBusy('signout');
    try {
      await endSyncSession();
    } catch (error) {
      removeStoredSyncTokens();
      resetSyncClient();
      setSyncError(syncErrorMessage(error));
    } finally {
      setSyncAccount(null);
      setSyncMeta(clearSyncMeta());
      setSyncBusy(null);
      setSyncLoading(false);
    }
  }, []);

  const uploadCloudBackup = useCallback(async (): Promise<ImportResult> => {
    if (!syncAccount) {
      const message = 'Sign in with Google first.';
      setSyncError(message);
      return { ok: false, error: message };
    }
    if (!online) {
      const message = 'Connect to the internet to back up to the cloud.';
      setSyncError(message);
      return { ok: false, error: message };
    }
    const s = settingsRef.current;
    if (!s.vault.enabled) {
      const message = 'Turn on Vault encryption before uploading a cloud backup.';
      setSyncError(message);
      return { ok: false, error: message };
    }
    const key = getSessionVaultKey();
    if (!key) {
      const message = 'Unlock your vault before backing up.';
      setSyncError(message);
      return { ok: false, error: message };
    }

    setSyncBusy('backup');
    setSyncError(null);
    try {
      const backup = await buildBackupFile({
        settings: s,
        entries: entriesRef.current,
        trackers: trackersRef.current,
        goals: goalsRef.current,
        habits: habitsRef.current,
        media: mediaRef.current,
        vaultKey: key,
      });
      const manifest = await uploadCloudSnapshot(backup, key);
      setSyncMeta(
        writeSyncMeta({
          ...readSyncMeta(),
          accountEmail: syncAccount.email,
          lastBackupAt: new Date().toISOString(),
          lastBackupExportedAt: manifest.exportedAt,
          snapshotId: manifest.snapshotId,
          deviceName: manifest.deviceName,
        }),
      );
      showToast('Encrypted backup uploaded', 'success');
      return { ok: true };
    } catch (error) {
      if (isSyncAuthError(error)) markSyncAuthExpired();
      const message = syncErrorMessage(error);
      setSyncError(message);
      return { ok: false, error: message };
    } finally {
      setSyncBusy(null);
    }
  }, [markSyncAuthExpired, online, showToast, syncAccount]);

  const restoreCloudBackup = useCallback(
    async (passphrase: string, mode: 'merge' | 'replace'): Promise<ImportResult> => {
      if (!syncAccount) {
        const message = 'Sign in with Google first.';
        setSyncError(message);
        return { ok: false, error: message };
      }
      if (!online) {
        const message = 'Connect to the internet to restore from the cloud.';
        setSyncError(message);
        return { ok: false, error: message };
      }
      if (settingsRef.current.vault.enabled && !getSessionVaultKey()) {
        const message = 'Unlock your vault before restoring a cloud backup.';
        setSyncError(message);
        return { ok: false, error: message };
      }

      setSyncBusy('restore');
      setSyncError(null);
      try {
        const { backup, manifest } = await downloadCloudSnapshot(passphrase);
        const result = await importBackup(backup, mode, passphrase);
        if (!result.ok) {
          const message = result.error ?? 'The cloud backup could not be restored.';
          setSyncError(message);
          return { ok: false, error: message };
        }
        setSyncMeta(
          writeSyncMeta({
            ...readSyncMeta(),
            accountEmail: syncAccount.email,
            lastRestoreAt: new Date().toISOString(),
            lastBackupExportedAt: manifest.exportedAt,
            snapshotId: manifest.snapshotId,
            deviceName: manifest.deviceName,
          }),
        );
        showToast(mode === 'replace' ? 'Cloud backup restored' : 'Cloud backup merged', 'success');
        return { ok: true };
      } catch (error) {
        if (isSyncAuthError(error)) markSyncAuthExpired();
        const message = syncErrorMessage(error);
        setSyncError(message);
        return { ok: false, error: message };
      } finally {
        setSyncBusy(null);
      }
    },
    [importBackup, markSyncAuthExpired, online, showToast, syncAccount],
  );

  const importTextEntries = useCallback(async (items: TextImportEntry[]): Promise<number> => {
    if (!items.length) return 0;
    const s = settingsRef.current;
    const key = getSessionVaultKey();
    if (s.vault.enabled && !key) throw new Error('The vault is locked.');
    const nowIso = new Date().toISOString();
    const plainEntries: Entry[] = items.map((item) => ({
      id: uid('ent'),
      createdAt: item.createdAt,
      updatedAt: nowIso,
      notebook: item.notebook,
      mood: item.mood,
      title: item.title.trim() || 'Imported note',
      body: item.body,
      tags: item.tags,
      transcript: item.transcript,
      wordCount: countWords(item.body),
      imageIds: [],
      voiceId: null,
      encrypted: s.vault.enabled,
      schemaVersion: CURRENT_SCHEMA_VERSION,
    }));
    const storageEntries =
      s.vault.enabled && key ? await Promise.all(plainEntries.map((entry) => sealEntry(key, entry))) : plainEntries;
    await db.transaction('rw', db.entries, async () => {
      await db.entries.bulkPut(storageEntries);
    });
    setEntries((prev) => sortEntries([...prev, ...plainEntries]));
    return plainEntries.length;
  }, []);

  /* --------------------------- auto-lock ---------------------------- */

  const canLock = Boolean(settings.security.pinHash || settings.security.passkeyCredentialId || settings.vault.enabled);

  useEffect(() => {
    if (!ready || locked || !canLock || needsOnboarding) return;
    let timer: number | undefined;
    const arm = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      const minutes = settingsRef.current.security.autoLockMinutes;
      if (minutes > 0) {
        timer = window.setTimeout(() => {
          void lockApp(true);
        }, minutes * 60_000);
      }
    };
    const onActivity = () => arm();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden' && settingsRef.current.security.lockOnHide) {
        void lockApp(true);
      }
    };
    arm();
    window.addEventListener('pointerdown', onActivity, { passive: true });
    window.addEventListener('keydown', onActivity);
    window.addEventListener('touchstart', onActivity, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener('pointerdown', onActivity);
      window.removeEventListener('keydown', onActivity);
      window.removeEventListener('touchstart', onActivity);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [ready, locked, canLock, needsOnboarding, lockApp, settings.security.autoLockMinutes, settings.security.lockOnHide]);

  /* --------------------------- navigation --------------------------- */

  const setActiveTab = useCallback((tab: Tab) => {
    setActiveTabState(tab);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const openSettings = useCallback((intent?: 'import') => {
    setSettingsIntent(intent ?? null);
    setSettingsOpen(true);
  }, []);

  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    setSettingsIntent(null);
  }, []);

  const value = useMemo<TraloContextValue>(
    () => ({
      ready,
      initError,
      settings,
      profile: settings.profile,
      needsOnboarding,
      entries,
      trackers,
      goals,
      habits,
      mediaAssets,
      mediaUrls,
      online,
      todayKey,
      locked,
      vaultUnlocked,
      activeTab,
      setActiveTab,
      settingsOpen,
      settingsIntent,
      openSettings,
      closeSettings,
      editorTarget,
      openEditor,
      closeEditor,
      registerDraftFlush,
      saveEntryDraft,
      deleteEntry,
      addMediaAsset,
      removeMediaAsset,
      saveTracker,
      deleteTracker,
      logSlip,
      saveGoal,
      updateGoalProgress,
      deleteGoal,
      saveHabit,
      deleteHabit,
      toggleHabit,
      setPin,
      removePin,
      enablePasskey,
      disablePasskey,
      updateSecurity,
      enableVault,
      disableVault,
      changeVaultPassphrase,
      verifyPin,
      unlockWithPin,
      unlockWithPasskey,
      unlockWithPassphrase,
      lockApp,
      ensureProfile,
      updateProfile,
      clearAllData,
      importBackup,
      importTextEntries,
      syncAccount,
      syncMeta,
      syncLoading,
      syncBusy,
      syncError,
      signInWithGoogle,
      signOutSync,
      uploadCloudBackup,
      restoreCloudBackup,
      clearSyncError,
      showToast,
      toast,
      dismissToast,
    }),
    [
      ready,
      initError,
      settings,
      needsOnboarding,
      entries,
      trackers,
      goals,
      habits,
      mediaAssets,
      mediaUrls,
      online,
      todayKey,
      locked,
      vaultUnlocked,
      activeTab,
      setActiveTab,
      settingsOpen,
      settingsIntent,
      openSettings,
      closeSettings,
      editorTarget,
      openEditor,
      closeEditor,
      registerDraftFlush,
      saveEntryDraft,
      deleteEntry,
      addMediaAsset,
      removeMediaAsset,
      saveTracker,
      deleteTracker,
      logSlip,
      saveGoal,
      updateGoalProgress,
      deleteGoal,
      saveHabit,
      deleteHabit,
      toggleHabit,
      setPin,
      removePin,
      enablePasskey,
      disablePasskey,
      updateSecurity,
      enableVault,
      disableVault,
      changeVaultPassphrase,
      verifyPin,
      unlockWithPin,
      unlockWithPasskey,
      unlockWithPassphrase,
      lockApp,
      ensureProfile,
      updateProfile,
      clearAllData,
      importBackup,
      importTextEntries,
      syncAccount,
      syncMeta,
      syncLoading,
      syncBusy,
      syncError,
      signInWithGoogle,
      signOutSync,
      uploadCloudBackup,
      restoreCloudBackup,
      clearSyncError,
      showToast,
      toast,
      dismissToast,
    ],
  );

  return <TraloContext.Provider value={value}>{children}</TraloContext.Provider>;
}

export function useTralo(): TraloContextValue {
  const context = useContext(TraloContext);
  if (!context) throw new Error('useTralo must be used inside TraloProvider.');
  return context;
}
