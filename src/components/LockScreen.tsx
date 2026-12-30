import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Delete, Eye, EyeOff, Fingerprint, KeyRound, Loader2, Lock, ShieldCheck } from 'lucide-react';
import { useTralo } from '../store/TraloContext';
import { cn } from '../lib/utils';
import { TraloWordmark } from './Header';
import { Button, inputClass } from './ui/Button';

type Step = 'pin' | 'passphrase' | 'passkey';
type Busy = 'pin' | 'passkey' | 'passphrase' | null;

const KEYPAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export function LockScreen() {
  const { settings, unlockWithPin, unlockWithPasskey, unlockWithPassphrase } = useTralo();
  const pinSet = Boolean(settings.security.pinHash);
  const passkeySet = Boolean(settings.security.passkeyCredentialId);
  const vaultOn = settings.vault.enabled;

  const [step, setStep] = useState<Step>(() => (pinSet ? 'pin' : vaultOn ? 'passphrase' : 'passkey'));
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [passError, setPassError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState<Busy>(null);
  const passInputRef = useRef<HTMLInputElement>(null);

  const goToPassphrase = (message: string) => {
    setInfo(message);
    setPassError('');
    setStep('passphrase');
    window.setTimeout(() => passInputRef.current?.focus(), 30);
  };

  const submitPin = async (value: string) => {
    if (busy) return;
    setBusy('pin');
    setPinError('');
    try {
      const result = await unlockWithPin(value);
      setPin('');
      if (!result.ok) {
        setPinError(result.error ?? 'Incorrect PIN.');
        return;
      }
      if (result.needsPassphrase) {
        goToPassphrase('PIN accepted. Enter your vault passphrase to decrypt your journal for this session.');
      }
    } catch {
      setPin('');
      setPinError('Could not verify that PIN. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const pressDigit = (digit: string) => {
    if (busy || pin.length >= 4) return;
    setPinError('');
    const next = pin + digit;
    setPin(next);
    if (next.length === 4) void submitPin(next);
  };

  const submitPasskey = async () => {
    if (busy) return;
    setBusy('passkey');
    setPinError('');
    try {
      const result = await unlockWithPasskey();
      if (!result.ok) {
        setPinError(result.error ?? 'Biometric unlock was unavailable. Use your PIN instead.');
        return;
      }
      if (result.needsPassphrase) {
        goToPassphrase('Identity verified. Enter your vault passphrase to decrypt your journal for this session.');
      }
    } catch {
      setPinError('Biometric unlock was unavailable. Use your PIN instead.');
    } finally {
      setBusy(null);
    }
  };

  const submitPassphrase = async (event: FormEvent) => {
    event.preventDefault();
    if (!passphrase || busy) return;
    setBusy('passphrase');
    setPassError('');
    try {
      const result = await unlockWithPassphrase(passphrase);
      if (!result.ok) {
        setPassError(result.error ?? 'Incorrect passphrase.');
        setBusy(null);
        passInputRef.current?.focus();
        passInputRef.current?.select();
        return;
      }
      setPassphrase('');
    } catch {
      setPassError('The vault could not be decrypted. Try again.');
      setBusy(null);
    }
  };

  useEffect(() => {
    if (step !== 'pin') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (busy) return;
      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault();
        pressDigit(event.key);
      } else if (event.key === 'Backspace') {
        event.preventDefault();
        setPin((current) => current.slice(0, -1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const keypadButtonClass =
    'tap flex h-14 select-none items-center justify-center rounded-xl border border-line bg-surface font-mono text-lg font-medium text-ink transition-colors hover:border-white/15 hover:bg-elevated focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98] active:bg-elevated disabled:pointer-events-none disabled:opacity-40';

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <div className="safe-top">
        <div className="mx-auto flex h-14 w-full max-w-3xl items-center justify-between px-4">
          <TraloWordmark className="text-ink" />
          <span className="eyebrow flex items-center gap-1.5">
            <Lock size={12} strokeWidth={1.5} aria-hidden="true" />
            Locked
          </span>
        </div>
      </div>

      <main className="flex flex-1 items-center justify-center px-4 pb-16 pt-4">
        <div className="w-full max-w-[360px]">
          {step === 'pin' ? (
            <section aria-labelledby="lock-title">
              <p className="eyebrow">App lock</p>
              <h1 id="lock-title" className="mt-2 text-[26px] font-bold leading-8 tracking-[-0.02em] text-ink">
                Enter your PIN
              </h1>
              <p className="mt-2 text-sm leading-6 text-muted">
                Tralo is locked. Your journal stays on this device.
              </p>

              <div
                className="mt-8 flex items-center gap-3"
                role="status"
                aria-label={`${pin.length} of 4 digits entered`}
              >
                {[0, 1, 2, 3].map((index) => (
                  <span
                    key={index}
                    aria-hidden="true"
                    className={cn(
                      'h-3 w-3 rounded-full border transition-colors duration-150',
                      index < pin.length ? 'border-accent bg-accent' : 'border-white/25 bg-transparent',
                    )}
                  />
                ))}
              </div>
              <p
                role="alert"
                aria-live="assertive"
                className="mt-3 min-h-5 text-xs font-medium leading-5 text-danger"
              >
                {pinError}
              </p>

              <div className="mt-3 grid grid-cols-3 gap-3">
                {KEYPAD_KEYS.map((digit) => (
                  <button
                    key={digit}
                    type="button"
                    onClick={() => pressDigit(digit)}
                    disabled={busy !== null}
                    aria-label={`Digit ${digit}`}
                    className={keypadButtonClass}
                  >
                    {digit}
                  </button>
                ))}

                {passkeySet ? (
                  <button
                    type="button"
                    onClick={() => void submitPasskey()}
                    disabled={busy !== null}
                    aria-label="Unlock with passkey"
                    title="Unlock with Face ID / Touch ID"
                    className="tap flex h-14 items-center justify-center rounded-xl border border-accent/40 bg-accent/5 text-accent hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40"
                  >
                    {busy === 'passkey' ? (
                      <Loader2 size={20} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Fingerprint size={21} strokeWidth={1.5} aria-hidden="true" />
                    )}
                  </button>
                ) : (
                  <span aria-hidden="true" />
                )}

                <button
                  type="button"
                  onClick={() => pressDigit('0')}
                  disabled={busy !== null}
                  aria-label="Digit 0"
                  className={keypadButtonClass}
                >
                  0
                </button>

                <button
                  type="button"
                  onClick={() => setPin((current) => current.slice(0, -1))}
                  disabled={busy !== null || pin.length === 0}
                  aria-label="Delete last digit"
                  className={keypadButtonClass}
                >
                  <Delete size={19} strokeWidth={1.5} aria-hidden="true" />
                </button>
              </div>

              <div className="mt-5 flex flex-col items-start gap-2">
                {passkeySet ? (
                  <button
                    type="button"
                    onClick={() => void submitPasskey()}
                    disabled={busy !== null}
                    className="tap rounded-lg text-sm font-medium text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:opacity-50"
                  >
                    {busy === 'passkey' ? 'Waiting for your device…' : 'Use Face ID / Touch ID instead'}
                  </button>
                ) : null}
                {vaultOn ? (
                  <button
                    type="button"
                    onClick={() => goToPassphrase('Enter your vault passphrase to unlock Tralo and decrypt your journal for this session.')}
                    disabled={busy !== null}
                    className="tap inline-flex items-center gap-1.5 rounded-lg text-sm font-medium text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:opacity-50"
                  >
                    <KeyRound size={14} strokeWidth={1.5} aria-hidden="true" />
                    Use vault passphrase instead
                  </button>
                ) : null}
              </div>
            </section>
          ) : null}

          {step === 'passphrase' ? (
            <section aria-labelledby="lock-title">
              <p className="eyebrow">Encrypted vault</p>
              <h1 id="lock-title" className="mt-2 text-[26px] font-bold leading-8 tracking-[-0.02em] text-ink">
                {pinSet ? 'Enter your vault passphrase' : 'Unlock your vault'}
              </h1>
              <p className="mt-2 text-sm leading-6 text-muted">
                {info ||
                  'Your journal is encrypted on this device with AES-GCM 256. Enter your passphrase to decrypt it for this session.'}
              </p>

              <form onSubmit={(event) => void submitPassphrase(event)} className="mt-6 space-y-4" noValidate>
                <div>
                  <label htmlFor="vault-passphrase" className="mb-1.5 block text-xs font-medium text-muted">
                    Vault passphrase
                  </label>
                  <div className="relative">
                    <input
                      ref={passInputRef}
                      id="vault-passphrase"
                      name="vault-passphrase"
                      type={showPassphrase ? 'text' : 'password'}
                      value={passphrase}
                      onChange={(event) => {
                        setPassphrase(event.target.value);
                        if (passError) setPassError('');
                      }}
                      autoFocus
                      autoComplete="current-password"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      placeholder="Enter your passphrase"
                      aria-invalid={Boolean(passError)}
                      aria-describedby={passError ? 'vault-pass-error' : undefined}
                      className={cn(inputClass, 'h-11 pr-11')}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassphrase((value) => !value)}
                      aria-label={showPassphrase ? 'Hide passphrase' : 'Show passphrase'}
                      className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
                    >
                      {showPassphrase ? (
                        <EyeOff size={17} strokeWidth={1.5} aria-hidden="true" />
                      ) : (
                        <Eye size={17} strokeWidth={1.5} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  {passError ? (
                    <p id="vault-pass-error" role="alert" className="mt-2 text-xs leading-5 text-danger">
                      {passError}
                    </p>
                  ) : null}
                </div>

                <Button type="submit" variant="primary" size="lg" fullWidth disabled={!passphrase || busy !== null}>
                  {busy === 'passphrase' ? (
                    <>
                      <Loader2 size={16} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                      Decrypting…
                    </>
                  ) : (
                    <>
                      <KeyRound size={16} strokeWidth={1.5} aria-hidden="true" />
                      Unlock vault
                    </>
                  )}
                </Button>
              </form>

              {pinSet ? (
                <button
                  type="button"
                  onClick={() => {
                    setStep('pin');
                    setPin('');
                    setPinError('');
                    setPassphrase('');
                    setPassError('');
                    setInfo('');
                  }}
                  disabled={busy !== null}
                  className="tap mt-5 inline-flex items-center gap-1.5 rounded-lg text-sm font-medium text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:opacity-50"
                >
                  <ArrowLeft size={14} strokeWidth={1.5} aria-hidden="true" />
                  Back to PIN
                </button>
              ) : null}
            </section>
          ) : null}

          {step === 'passkey' ? (
            <section aria-labelledby="lock-title">
              <p className="eyebrow">App lock</p>
              <h1 id="lock-title" className="mt-2 text-[26px] font-bold leading-8 tracking-[-0.02em] text-ink">
                Unlock with your passkey
              </h1>
              <p className="mt-2 text-sm leading-6 text-muted">
                Use Face ID, Touch ID or your device screen lock to open Tralo.
              </p>
              <p role="alert" className="mt-3 min-h-5 text-xs leading-5 text-danger">
                {pinError}
              </p>
              <Button variant="primary" size="lg" fullWidth onClick={() => void submitPasskey()} disabled={busy !== null}>
                {busy === 'passkey' ? (
                  <>
                    <Loader2 size={16} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                    Waiting for your device…
                  </>
                ) : (
                  <>
                    <Fingerprint size={17} strokeWidth={1.5} aria-hidden="true" />
                    Use passkey
                  </>
                )}
              </Button>
            </section>
          ) : null}

          <p className="mt-10 flex items-start gap-2 text-xs leading-5 text-subtle">
            <ShieldCheck size={15} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>Local-first and private. Nothing is sent to a server.</span>
          </p>
        </div>
      </main>
    </div>
  );
}
