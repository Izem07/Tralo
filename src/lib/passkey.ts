import { base64UrlToBytes, bytesToBase64Url, randomBytes } from './crypto';

export type PasskeyResult = { ok: true; credentialId: string } | { ok: false; error: string };

export function passkeySupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    typeof PublicKeyCredential !== 'undefined' &&
    typeof navigator.credentials !== 'undefined'
  );
}

export async function platformPasskeyAvailable(): Promise<boolean> {
  if (!passkeySupported()) return false;
  try {
    if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function') return false;
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

function describeError(error: unknown, fallback: string): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') return 'The biometric prompt was cancelled or timed out.';
    if (error.name === 'SecurityError') return 'Passkeys are not available on this address.';
    if (error.name === 'InvalidStateError') return 'A passkey is already registered for this device.';
    if (error.name === 'NotSupportedError') return 'This browser does not support passkeys on this device.';
  }
  return fallback;
}

/** Registers a platform passkey (Face ID / Touch ID / Windows Hello) and returns its credential id. */
export async function createPasskey(): Promise<PasskeyResult> {
  if (!passkeySupported()) {
    return { ok: false, error: 'Passkey unlock requires a secure context (HTTPS or localhost).' };
  }
  try {
    const publicKey: PublicKeyCredentialCreationOptions = {
      challenge: randomBytes(32),
      rp: { id: window.location.hostname, name: 'Tralo' },
      user: {
        id: randomBytes(16),
        name: 'tralo-local-vault',
        displayName: 'Tralo Vault',
      },
      pubKeyCredParams: [
        { alg: -7, type: 'public-key' },
        { alg: -257, type: 'public-key' },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        residentKey: 'preferred',
        userVerification: 'preferred',
      },
      timeout: 60_000,
      attestation: 'none',
    };
    const credential = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null;
    if (!credential) return { ok: false, error: 'No passkey was created on this device.' };
    return { ok: true, credentialId: bytesToBase64Url(new Uint8Array(credential.rawId)) };
  } catch (error) {
    return { ok: false, error: describeError(error, 'Could not set up passkey unlock on this device.') };
  }
}

/** Prompts for the registered platform passkey. */
export async function verifyPasskey(credentialId: string): Promise<{ ok: boolean; error?: string }> {
  if (!passkeySupported()) {
    return { ok: false, error: 'Passkeys are not supported on this device. Use your PIN instead.' };
  }
  try {
    const publicKey: PublicKeyCredentialRequestOptions = {
      challenge: randomBytes(32),
      rpId: window.location.hostname,
      allowCredentials: [{ id: base64UrlToBytes(credentialId), type: 'public-key' }],
      userVerification: 'preferred',
      timeout: 60_000,
    };
    const assertion = await navigator.credentials.get({ publicKey });
    return assertion ? { ok: true } : { ok: false, error: 'Biometric verification did not complete.' };
  } catch (error) {
    return { ok: false, error: describeError(error, 'Biometric unlock was unavailable. Use your PIN instead.') };
  }
}
