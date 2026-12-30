import type { EncryptedBlob, VaultConfig } from '../types';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const PBKDF2_ITERATIONS = 310_000;
export const PIN_HASH_ITERATIONS = 4096;
const VERIFIER_PLAINTEXT = 'tralo-vault-verifier-v1';

/** In-memory only. Cleared whenever the app locks; never written to storage. */
let sessionVaultKey: CryptoKey | null = null;

export function setSessionVaultKey(key: CryptoKey | null): void {
  sessionVaultKey = key;
}

export function getSessionVaultKey(): CryptoKey | null {
  return sessionVaultKey;
}

export function clearSessionVaultKey(): void {
  sessionVaultKey = null;
}

function subtle(): SubtleCrypto {
  const api = globalThis.crypto?.subtle;
  if (!api) {
    throw new Error('Web Crypto is unavailable in this browser context.');
  }
  return api;
}

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(length));
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

/** Copies any byte view into a plain ArrayBuffer-backed view accepted by Web Crypto. */
function asBufferSource(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy;
}

function utf8(text: string): Uint8Array<ArrayBuffer> {
  return asBufferSource(encoder.encode(text));
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, Array.from(chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
  return base64ToBytes(padded);
}

export function generateSalt(): string {
  return bytesToBase64(randomBytes(16));
}

/** Salted SHA-256 with repeated hashing to slow down offline PIN guessing. */
export async function computePinHash(pin: string, saltB64: string, iterations = PIN_HASH_ITERATIONS): Promise<string> {
  const saltBytes = base64ToBytes(saltB64);
  let current = new Uint8Array(await subtle().digest('SHA-256', utf8(`${saltB64}:${pin}`)));
  const rounds = Math.max(1, iterations);
  for (let round = 1; round < rounds; round++) {
    const input = new Uint8Array(new ArrayBuffer(current.length + saltBytes.length + 1));
    input.set(current, 0);
    input.set(saltBytes, current.length);
    input[current.length + saltBytes.length] = round & 0xff;
    current = new Uint8Array(await subtle().digest('SHA-256', input));
  }
  return bytesToBase64(current);
}

/** Constant-time-ish comparison for equal-length base64 strings. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function deriveVaultKey(
  passphrase: string,
  saltB64: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<CryptoKey> {
  const baseKey = await subtle().importKey('raw', utf8(passphrase), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', salt: base64ToBytes(saltB64), iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptBytes(key: CryptoKey, bytes: Uint8Array): Promise<EncryptedBlob> {
  const iv = randomBytes(12);
  const ciphertext = await subtle().encrypt({ name: 'AES-GCM', iv }, key, asBufferSource(bytes));
  return { iv: bytesToBase64(iv), ct: bytesToBase64(new Uint8Array(ciphertext)) };
}

export async function decryptBytes(key: CryptoKey, blob: EncryptedBlob): Promise<Uint8Array<ArrayBuffer>> {
  const plain = await subtle().decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(blob.iv) },
    key,
    base64ToBytes(blob.ct),
  );
  return new Uint8Array(plain);
}

export async function encryptJson(key: CryptoKey, value: unknown): Promise<EncryptedBlob> {
  return encryptBytes(key, encoder.encode(JSON.stringify(value)));
}

export async function decryptJson<T>(key: CryptoKey, blob: EncryptedBlob): Promise<T> {
  const bytes = await decryptBytes(key, blob);
  return JSON.parse(decoder.decode(bytes)) as T;
}

/** Encrypts a single string as "v1.<ivB64>.<ctB64>". Empty strings stay empty. */
export async function encryptText(key: CryptoKey, plaintext: string): Promise<string> {
  if (!plaintext) return '';
  const blob = await encryptBytes(key, encoder.encode(plaintext));
  return `v1.${blob.iv}.${blob.ct}`;
}

export async function decryptText(key: CryptoKey, token: string): Promise<string> {
  if (!token) return '';
  const [version, iv, ct] = token.split('.');
  if (version !== 'v1' || !iv || !ct) throw new Error('Unrecognized encrypted text format.');
  const bytes = await decryptBytes(key, { iv, ct });
  return decoder.decode(bytes);
}

export interface VaultCredentials {
  key: CryptoKey;
  config: VaultConfig;
}

/** Creates a fresh vault key + verifier for a passphrase. The passphrase is never stored. */
export async function createVaultCredentials(passphrase: string): Promise<VaultCredentials> {
  const salt = generateSalt();
  const key = await deriveVaultKey(passphrase, salt, PBKDF2_ITERATIONS);
  const verifier = await encryptBytes(key, encoder.encode(VERIFIER_PLAINTEXT));
  return {
    key,
    config: {
      enabled: true,
      salt,
      iterations: PBKDF2_ITERATIONS,
      verifier,
      createdAt: new Date().toISOString(),
    },
  };
}

/** Returns the derived key when the passphrase matches the vault verifier, otherwise null. */
export async function unlockVaultKey(passphrase: string, config: VaultConfig): Promise<CryptoKey | null> {
  if (!config.enabled || !config.salt || !config.verifier) return null;
  try {
    const key = await deriveVaultKey(passphrase, config.salt, config.iterations ?? PBKDF2_ITERATIONS);
    const bytes = await decryptBytes(key, config.verifier);
    return decoder.decode(bytes) === VERIFIER_PLAINTEXT ? key : null;
  } catch {
    return null;
  }
}
