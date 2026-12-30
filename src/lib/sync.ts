import { z } from 'zod';
import type { createClient } from '@base44/sdk';
import type { BackupFile } from '../types';
import { decryptJson, deriveVaultKey, encryptJson, PBKDF2_ITERATIONS } from './crypto';
import { parseBackupJson } from './export';
import { uid } from './utils';

type SyncClient = ReturnType<typeof createClient>;

const DEFAULT_BASE44_APP_ID = '6b3491144fe56bf9b36bee23';
const DEFAULT_AUTH_BRIDGE_URL = 'https://tralo-travel-track.base44.app/';
const BASE44_SERVER_URL = 'https://base44.app';
const SYNC_META_KEY = 'tralo_sync_meta_v1';
const TOKEN_STORAGE_KEY = 'base44_access_token';
const LEGACY_TOKEN_STORAGE_KEY = 'token';
const SNAPSHOT_VERSION = 1;

export const BASE44_APP_ID =
  (import.meta.env.VITE_BASE44_APP_ID as string | undefined)?.trim() || DEFAULT_BASE44_APP_ID;

/**
 * Base44's OAuth callback only accepts redirect URLs on the app's own Base44 domain, so the
 * Google flow lands on this tiny static bridge (deployed from base44/bridge) and it forwards the
 * token to the Tralo origin that started sign-in.
 */
export const BASE44_AUTH_BRIDGE_URL =
  (import.meta.env.VITE_BASE44_AUTH_BRIDGE_URL as string | undefined)?.trim() ||
  DEFAULT_AUTH_BRIDGE_URL;

export interface SyncAccount {
  id: string;
  email: string;
  name: string | null;
}

export interface SyncMeta {
  accountEmail?: string;
  lastBackupAt?: string;
  lastBackupExportedAt?: string;
  lastRestoreAt?: string;
  snapshotId?: string;
  deviceName?: string;
}

export interface CloudSnapshotManifest {
  snapshotId: string;
  version: number;
  exportedAt: string;
  deviceName: string;
  vaultSalt: string;
  vaultIterations: number;
  fileUri: string;
  sizeBytes: number;
  sha256: string;
}

export interface CloudRestorePayload {
  backup: BackupFile;
  manifest: CloudSnapshotManifest;
}

/** Errors whose message is safe and clear to show directly in the UI. */
export class SyncUserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SyncUserError';
  }
}

/* ------------------------------------------------------------------ */
/* Local metadata + tokens                                             */
/* ------------------------------------------------------------------ */

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function hasSyncTokenHint(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const urlToken = new URLSearchParams(window.location.search).get('access_token');
    if (urlToken) return true;
  } catch {
    // ignore malformed URLs
  }
  const store = storage();
  if (!store) return false;
  try {
    return Boolean(store.getItem(TOKEN_STORAGE_KEY) || store.getItem(LEGACY_TOKEN_STORAGE_KEY));
  } catch {
    return false;
  }
}

export function removeStoredSyncTokens(): void {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(TOKEN_STORAGE_KEY);
    store.removeItem(LEGACY_TOKEN_STORAGE_KEY);
  } catch {
    // ignore restricted storage
  }
}

function cleanMeta(meta: SyncMeta): SyncMeta {
  const out: SyncMeta = {};
  for (const [key, value] of Object.entries(meta) as [keyof SyncMeta, string | undefined][]) {
    if (typeof value === 'string' && value.trim()) out[key] = value;
  }
  return out;
}

export function readSyncMeta(): SyncMeta {
  const store = storage();
  if (!store) return {};
  try {
    const raw = store.getItem(SYNC_META_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const allowed: (keyof SyncMeta)[] = [
      'accountEmail',
      'lastBackupAt',
      'lastBackupExportedAt',
      'lastRestoreAt',
      'snapshotId',
      'deviceName',
    ];
    const out: SyncMeta = {};
    for (const key of allowed) {
      const value = (parsed as Record<string, unknown>)[key];
      if (typeof value === 'string' && value.trim()) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

export function writeSyncMeta(meta: SyncMeta): SyncMeta {
  const next = cleanMeta(meta);
  const store = storage();
  if (store) {
    try {
      if (Object.keys(next).length) store.setItem(SYNC_META_KEY, JSON.stringify(next));
      else store.removeItem(SYNC_META_KEY);
    } catch {
      // ignore restricted storage
    }
  }
  return next;
}

export function clearSyncMeta(): SyncMeta {
  const store = storage();
  if (store) {
    try {
      store.removeItem(SYNC_META_KEY);
    } catch {
      // ignore
    }
  }
  return {};
}

/** Stores the signed-in email, resetting stale backup metadata if the account changed. */
export function recordSyncAccount(email: string): SyncMeta {
  const meta = readSyncMeta();
  if (meta.accountEmail && meta.accountEmail !== email) {
    return writeSyncMeta({ accountEmail: email });
  }
  return writeSyncMeta({ ...meta, accountEmail: email });
}

/* ------------------------------------------------------------------ */
/* Base44 client (loaded on demand)                                    */
/* ------------------------------------------------------------------ */

let clientPromise: Promise<SyncClient> | null = null;

export function resetSyncClient(): void {
  clientPromise = null;
}

async function getSyncClient(): Promise<SyncClient> {
  if (!clientPromise) {
    clientPromise = import('@base44/sdk')
      .then(({ createClient: create }) =>
        create({
          appId: BASE44_APP_ID,
          serverUrl: BASE44_SERVER_URL,
          appBaseUrl: BASE44_SERVER_URL,
          analytics: { enabled: false },
        }),
      )
      .catch((error) => {
        clientPromise = null;
        throw error;
      });
  }
  return clientPromise;
}

function returnUrl(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

/** The Base44-hosted bridge URL carrying the Tralo origin to return to after OAuth. */
export function authBridgeUrl(): string {
  const bridge = new URL(BASE44_AUTH_BRIDGE_URL, window.location.origin);
  bridge.searchParams.set('return_to', returnUrl());
  return bridge.toString();
}

export function getSyncErrorStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null;
  const candidate = error as { status?: unknown; response?: { status?: unknown } };
  const status = typeof candidate.status === 'number' ? candidate.status : candidate.response?.status;
  return typeof status === 'number' ? status : null;
}

export function isSyncAuthError(error: unknown): boolean {
  return getSyncErrorStatus(error) === 401;
}

export function syncErrorMessage(error: unknown): string {
  if (error instanceof SyncUserError) return error.message;
  const status = getSyncErrorStatus(error);
  if (status === 401) return 'Your cloud session expired. Sign in with Google again.';
  if (status === 403) return 'This Google account cannot use cloud sync for Tralo.';
  if (status === 404) return 'Cloud backup storage is not available for this app yet.';
  if (status === 413) return 'This backup is too large to upload to cloud storage.';
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'You are offline. Connect to the internet and try again.';
  }
  const message = error instanceof Error ? error.message : '';
  if (/network|failed to fetch|load failed|networkerror|timeout/i.test(message)) {
    return 'Could not reach the cloud service. Check your connection and try again.';
  }
  return 'Cloud sync could not be completed. Please try again.';
}

/** Validates the saved session (or consumes a fresh ?access_token redirect) and returns the account. */
export async function loadSyncAccount(): Promise<SyncAccount | null> {
  if (!hasSyncTokenHint()) return null;
  const client = await getSyncClient();
  try {
    const me = (await client.auth.me()) as {
      id?: unknown;
      email?: unknown;
      full_name?: unknown;
      name?: unknown;
    } | null;
    const email = typeof me?.email === 'string' ? me.email.trim() : '';
    if (!email) {
      removeStoredSyncTokens();
      resetSyncClient();
      return null;
    }
    const name =
      typeof me?.full_name === 'string' && me.full_name.trim()
        ? me.full_name.trim()
        : typeof me?.name === 'string' && me.name.trim()
          ? me.name.trim()
          : null;
    return { id: typeof me?.id === 'string' && me.id ? me.id : email, email, name };
  } catch (error) {
    const status = getSyncErrorStatus(error);
    if (status === 401 || status === 403) {
      removeStoredSyncTokens();
      resetSyncClient();
      return null;
    }
    throw error;
  }
}

/** Starts the Base44 Google OAuth redirect. The browser leaves the page. */
export async function beginGoogleSignIn(): Promise<void> {
  const client = await getSyncClient();
  client.auth.loginWithProvider('google', authBridgeUrl());
}

/**
 * Ends the Tralo cloud session on this device. Base44 access tokens are bearer tokens kept in
 * localStorage, so clearing them and dropping the cached client signs this browser out immediately.
 * We deliberately avoid the SDK's full-page logout redirect: Base44's hosted logout lands on its
 * own home page rather than returning to the deployed app.
 */
export async function endSyncSession(): Promise<void> {
  removeStoredSyncTokens();
  resetSyncClient();
}

/* ------------------------------------------------------------------ */
/* Snapshot payload helpers                                            */
/* ------------------------------------------------------------------ */

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function detectDeviceName(): string {
  if (typeof navigator === 'undefined') return 'Web browser';
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iPhone / iPad';
  if (/Android/i.test(ua)) return 'Android';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Web browser';
}

const manifestSchema = z.object({
  snapshotId: z.string().min(8).max(80),
  version: z.number().int().min(1),
  exportedAt: z
    .string()
    .min(1)
    .refine((value) => !Number.isNaN(Date.parse(value)), 'Invalid export timestamp'),
  deviceName: z.string().min(1).max(80),
  vaultSalt: z.string().min(8).max(128),
  vaultIterations: z.number().int().min(1000).max(5_000_000),
  fileUri: z.string().min(8),
  sizeBytes: z.number().int().min(1).max(60 * 1024 * 1024),
  sha256: z.string().regex(/^[a-fA-F0-9]{64}$/),
});

const envelopeSchema = z.object({
  iv: z.string().min(1),
  ct: z.string().min(1),
});

interface RemoteManifestRow extends Record<string, unknown> {
  id?: unknown;
}

function parseRemoteManifest(row: RemoteManifestRow): CloudSnapshotManifest | null {
  const parsed = manifestSchema.safeParse(row);
  if (!parsed.success) return null;
  if (parsed.data.version !== SNAPSHOT_VERSION) return null;
  return { ...parsed.data, sha256: parsed.data.sha256.toLowerCase() };
}

async function listManifestRows(client: SyncClient): Promise<RemoteManifestRow[]> {
  const rows = (await client.entities.TraloSnapshot.list('-created_date', 20)) as unknown;
  return Array.isArray(rows) ? (rows as RemoteManifestRow[]) : [];
}

async function findLatestManifest(
  client: SyncClient,
): Promise<{ manifest: CloudSnapshotManifest; entityId: string | null } | null> {
  const rows = await listManifestRows(client);
  if (!rows.length) return null;
  const parsedRows: { manifest: CloudSnapshotManifest; entityId: string | null }[] = [];
  for (const row of rows) {
    const manifest = parseRemoteManifest(row);
    if (!manifest) continue;
    parsedRows.push({
      manifest,
      entityId: typeof row.id === 'string' && row.id ? row.id : null,
    });
  }
  if (!parsedRows.length) {
    throw new SyncUserError('The cloud backup metadata could not be read.');
  }
  parsedRows.sort(
    (a, b) => new Date(b.manifest.exportedAt).getTime() - new Date(a.manifest.exportedAt).getTime(),
  );
  return parsedRows[0];
}

/* ------------------------------------------------------------------ */
/* Upload / download                                                   */
/* ------------------------------------------------------------------ */

/** Seals a backup JSON inside an AES-GCM envelope and uploads it to Base44 private storage. */
export async function uploadCloudSnapshot(
  backup: BackupFile,
  vaultKey: CryptoKey,
): Promise<CloudSnapshotManifest> {
  const vault = backup.settings.vault;
  if (!vault.enabled || !vault.salt) {
    throw new SyncUserError('Turn on Vault encryption before uploading a cloud backup.');
  }

  const client = await getSyncClient();
  const envelope = await encryptJson(vaultKey, backup);
  const payload = JSON.stringify({ iv: envelope.iv, ct: envelope.ct });
  const bytes = new TextEncoder().encode(payload);
  const sha256 = await sha256Hex(bytes);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = new File([bytes], `tralo-backup-${stamp}.json`, { type: 'application/json' });

  let fileUri: string;
  try {
    const uploaded = (await client.integrations.Core.UploadPrivateFile({ file })) as { file_uri?: unknown };
    if (typeof uploaded?.file_uri !== 'string' || !uploaded.file_uri) {
      throw new SyncUserError('Cloud storage did not return a file reference.');
    }
    fileUri = uploaded.file_uri;
  } catch (error) {
    if (error instanceof SyncUserError) throw error;
    throw error;
  }

  const manifest: CloudSnapshotManifest = {
    snapshotId: uid('snp'),
    version: SNAPSHOT_VERSION,
    exportedAt: backup.exportedAt,
    deviceName: detectDeviceName().slice(0, 80),
    vaultSalt: vault.salt,
    vaultIterations: vault.iterations ?? PBKDF2_ITERATIONS,
    fileUri,
    sizeBytes: bytes.length,
    sha256,
  };

  const rows = await listManifestRows(client);
  const primary = rows[0];
  const primaryId = primary && typeof primary.id === 'string' && primary.id ? primary.id : null;
  if (primaryId) {
    await client.entities.TraloSnapshot.update(primaryId, manifest);
    // Clean up any duplicate manifests left over from older versions or interrupted uploads.
    for (const row of rows.slice(1)) {
      if (typeof row.id === 'string' && row.id) {
        try {
          await client.entities.TraloSnapshot.delete(row.id);
        } catch {
          // Leaving a duplicate manifest is harmless; restore picks the newest valid one.
        }
      }
    }
  } else {
    await client.entities.TraloSnapshot.create(manifest);
  }

  return manifest;
}

/** Downloads and opens the newest cloud snapshot using the Vault passphrase. */
export async function downloadCloudSnapshot(passphrase: string): Promise<CloudRestorePayload> {
  if (!passphrase) throw new SyncUserError('Enter the Vault passphrase for this cloud backup.');
  const client = await getSyncClient();
  const latest = await findLatestManifest(client);
  if (!latest) throw new SyncUserError('No cloud backup was found for this Google account yet.');

  const { manifest } = latest;
  const key = await deriveVaultKey(passphrase, manifest.vaultSalt, manifest.vaultIterations);

  const signed = (await client.integrations.Core.CreateFileSignedUrl({
    file_uri: manifest.fileUri,
    expires_in: 120,
  })) as { signed_url?: unknown };
  if (typeof signed?.signed_url !== 'string' || !signed.signed_url) {
    throw new SyncUserError('Cloud storage did not return a download link.');
  }

  let response: Response;
  try {
    response = await fetch(signed.signed_url);
  } catch {
    throw new SyncUserError('The cloud backup file could not be downloaded. Check your connection.');
  }
  if (!response.ok) {
    throw new SyncUserError('The cloud backup file could not be downloaded.');
  }

  const rawBytes = new Uint8Array(await response.arrayBuffer());
  if (rawBytes.byteLength !== manifest.sizeBytes) {
    throw new SyncUserError('The cloud backup failed its integrity check.');
  }
  const digest = await sha256Hex(rawBytes);
  if (digest !== manifest.sha256) {
    throw new SyncUserError('The cloud backup failed its integrity check.');
  }

  let envelopeRaw: unknown;
  try {
    envelopeRaw = JSON.parse(new TextDecoder().decode(rawBytes));
  } catch {
    throw new SyncUserError('The cloud backup file is damaged.');
  }
  const envelopeResult = envelopeSchema.safeParse(envelopeRaw);
  if (!envelopeResult.success) throw new SyncUserError('The cloud backup file is damaged.');

  let decrypted: unknown;
  try {
    decrypted = await decryptJson<unknown>(key, envelopeResult.data);
  } catch {
    throw new SyncUserError('Incorrect passphrase or damaged cloud backup.');
  }

  let decryptedJson: string;
  try {
    decryptedJson = JSON.stringify(decrypted);
  } catch {
    throw new SyncUserError('The cloud backup file is damaged.');
  }
  const parsed = parseBackupJson(decryptedJson);
  if (!parsed.ok) throw new SyncUserError(parsed.error);
  const backup = parsed.backup;

  // The outer envelope and the inner backup must agree on the vault configuration.
  const backupVault = backup.settings.vault;
  if (
    !backupVault.enabled ||
    backupVault.salt !== manifest.vaultSalt ||
    (backupVault.iterations ?? PBKDF2_ITERATIONS) !== manifest.vaultIterations
  ) {
    throw new SyncUserError('The cloud backup does not match its encryption metadata.');
  }

  return { backup, manifest };
}
