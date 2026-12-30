import { useState, type FormEvent } from 'react';
import { ArrowRight, Loader2, Lock, ShieldCheck, Upload } from 'lucide-react';
import { useTralo } from '../store/TraloContext';
import { cn } from '../lib/utils';
import { Button, Field, Switch, inputClass } from './ui/Button';
import { TraloWordmark } from './Header';
import { ImportDialog } from './ImportDialog';
import { useImportFlow } from './useImportFlow';

type OnboardingStep = 1 | 2 | 3;

const digitsOnly = (value: string) => value.replace(/\D/g, '').slice(0, 4);

/**
 * First-run setup shown whenever IndexedDB has no profile:
 * 1) required display name, 2) optional PIN / vault encryption, 3) start fresh or import a backup.
 */
export function Onboarding() {
  const { settings, setPin: savePin, enableVault, ensureProfile } = useTralo();

  const [step, setStep] = useState<OnboardingStep>(1);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);

  const [pinOn, setPinOn] = useState(false);
  const [pin, setPin] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [vaultOn, setVaultOn] = useState(false);
  const [vaultPass, setVaultPass] = useState('');
  const [vaultConfirm, setVaultConfirm] = useState('');
  const [securityError, setSecurityError] = useState<string | null>(null);

  const [stepError, setStepError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function applyChosenSecurity() {
    if (pinOn && !settings.security.pinHash) await savePin(pin);
    if (vaultOn && !settings.vault.enabled) await enableVault(vaultPass);
    await ensureProfile(name);
  }

  const importFlow = useImportFlow({
    // A .md / .txt import finishes onboarding with the chosen name and security.
    onTextImported: async () => {
      await applyChosenSecurity();
    },
    // A JSON backup may carry its own profile (applied by importBackup); legacy backups fall back to the typed name.
    onBackupImported: async () => {
      await ensureProfile(name);
    },
  });

  const submitStep1 = (event: FormEvent) => {
    event.preventDefault();
    const clean = name.trim();
    if (!clean) {
      setNameError('Enter a display name to continue.');
      return;
    }
    if (clean.length > 60) {
      setNameError('Keep the name under 60 characters.');
      return;
    }
    setName(clean);
    setNameError(null);
    setStep(2);
  };

  const submitStep2 = (event: FormEvent) => {
    event.preventDefault();
    setSecurityError(null);
    if (pinOn) {
      if (!/^\d{4}$/.test(pin)) {
        setSecurityError('Enter a 4-digit PIN, or switch PIN off.');
        return;
      }
      if (pin !== pinConfirm) {
        setSecurityError('The PINs do not match.');
        return;
      }
    }
    if (vaultOn) {
      if (vaultPass.length < 8) {
        setSecurityError('Use at least 8 characters for the vault passphrase, or switch encryption off.');
        return;
      }
      if (vaultPass !== vaultConfirm) {
        setSecurityError('The passphrases do not match.');
        return;
      }
    }
    setStepError(null);
    setStep(3);
  };

  const skipSecurity = () => {
    setPinOn(false);
    setPin('');
    setPinConfirm('');
    setVaultOn(false);
    setVaultPass('');
    setVaultConfirm('');
    setSecurityError(null);
    setStepError(null);
    setStep(3);
  };

  const startFresh = async () => {
    if (busy || importFlow.importingText) return;
    setStepError(null);
    setBusy(true);
    try {
      const clean = name.trim();
      if (!clean) throw new Error('Enter a display name to continue.');
      // Persist security first, then the profile: saving the profile is what closes onboarding.
      if (pinOn && !settings.security.pinHash) await savePin(pin);
      if (vaultOn && !settings.vault.enabled) await enableVault(vaultPass);
      await ensureProfile(clean);
    } catch (err) {
      setStepError(err instanceof Error ? err.message : 'Tralo could not finish setup. Try again.');
      setBusy(false);
    }
  };

  const openImportPicker = () => {
    if (busy || importFlow.importingText) return;
    setStepError(null);
    importFlow.openFilePicker();
  };

  const working = busy || importFlow.importingText;
  const stepThreeError = stepError ?? (importFlow.dataMessage?.tone === 'error' ? importFlow.dataMessage.text : null);
  const securitySummary = [
    pinOn ? '4-digit PIN on' : null,
    vaultOn ? 'Vault encryption on' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="flex min-h-dvh items-end justify-center bg-canvas sm:items-center sm:p-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-title"
        className="animate-sheet-up relative max-h-[94dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-2xl border border-line bg-surface outline-none sm:max-h-[90dvh] sm:rounded-2xl"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        <div className="mx-auto mt-2.5 h-1 w-9 shrink-0 rounded-full bg-white/15 sm:hidden" aria-hidden="true" />

        <div className="px-4 pb-6 pt-4 sm:px-6 sm:pb-7 sm:pt-5">
          <div className="flex items-center justify-between gap-3">
            <TraloWordmark />
            <p className="font-mono text-[10px] uppercase tracking-[0.08em] text-subtle">
              Step {step} of 3
            </p>
          </div>

          {step === 1 ? (
            <div className="mt-6">
              <p className="eyebrow">Private journal</p>
              <h1
                id="onboarding-title"
                className="mt-1 text-xl font-bold leading-7 tracking-[-0.02em] text-ink"
              >
                Set up your journal
              </h1>
              <p className="mt-2 text-sm leading-6 text-muted">
                No account, no cloud. Tell Tralo what to call you — everything stays on this device.
              </p>

              <form onSubmit={submitStep1} className="mt-5" noValidate>
                <Field
                  label="Display name"
                  htmlFor="onboarding-name"
                  error={nameError}
                  hint="Stored locally. You can change it later in Settings."
                >
                  <input
                    id="onboarding-name"
                    type="text"
                    value={name}
                    onChange={(event) => {
                      setName(event.target.value);
                      if (nameError) setNameError(null);
                    }}
                    placeholder="Name or handle"
                    maxLength={40}
                    autoComplete="nickname"
                    autoFocus
                    spellCheck={false}
                    aria-invalid={nameError ? true : undefined}
                    className={inputClass}
                  />
                </Field>
                <Button type="submit" variant="primary" size="md" fullWidth className="mt-5">
                  Continue
                  <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" />
                </Button>
              </form>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="mt-6">
              <p className="eyebrow">Optional · Security</p>
              <h1
                id="onboarding-title"
                className="mt-1 text-xl font-bold leading-7 tracking-[-0.02em] text-ink"
              >
                Lock this device
              </h1>
              <p className="mt-2 text-sm leading-6 text-muted">
                Set a 4-digit PIN, turn on Vault encryption, or both. Not sure yet? Skip this and add it
                later in Settings.
              </p>

              <form onSubmit={submitStep2} className="mt-5" noValidate>
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-sm font-medium leading-5 text-ink">
                      <Lock size={15} strokeWidth={1.5} className="text-muted" aria-hidden="true" />
                      4-digit PIN
                    </p>
                    <p className="mt-0.5 text-xs leading-5 text-muted">
                      Fast app lock. Stored only as a salted hash on this device.
                    </p>
                  </div>
                  <Switch
                    checked={pinOn}
                    onChange={(next) => {
                      setPinOn(next);
                      if (!next) {
                        setPin('');
                        setPinConfirm('');
                      }
                      if (securityError) setSecurityError(null);
                    }}
                    label="Set a 4-digit PIN"
                  />
                </div>

                {pinOn ? (
                  <div className="animate-fade-in mt-3 grid gap-3 sm:grid-cols-2">
                    <Field label="Choose a 4-digit PIN" htmlFor="onboarding-pin">
                      <input
                        id="onboarding-pin"
                        type="password"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={4}
                        autoComplete="off"
                        value={pin}
                        onChange={(event) => {
                          setPin(digitsOnly(event.target.value));
                          if (securityError) setSecurityError(null);
                        }}
                        placeholder="4 digits"
                        className={cn(
                          inputClass,
                          'font-mono tracking-[0.3em] placeholder:font-sans placeholder:tracking-normal',
                        )}
                      />
                    </Field>
                    <Field label="Confirm PIN" htmlFor="onboarding-pin-confirm">
                      <input
                        id="onboarding-pin-confirm"
                        type="password"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        maxLength={4}
                        autoComplete="off"
                        value={pinConfirm}
                        onChange={(event) => {
                          setPinConfirm(digitsOnly(event.target.value));
                          if (securityError) setSecurityError(null);
                        }}
                        placeholder="4 digits"
                        className={cn(
                          inputClass,
                          'font-mono tracking-[0.3em] placeholder:font-sans placeholder:tracking-normal',
                        )}
                      />
                    </Field>
                  </div>
                ) : null}

                <div className="mt-4 flex items-start justify-between gap-4 border-t border-line pt-4">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-sm font-medium leading-5 text-ink">
                      <ShieldCheck size={15} strokeWidth={1.5} className="text-muted" aria-hidden="true" />
                      Vault encryption
                    </p>
                    <p className="mt-0.5 text-xs leading-5 text-muted">
                      Encrypt entries, slip notes and goal notes with AES-GCM 256 before they are saved.
                    </p>
                  </div>
                  <Switch
                    checked={vaultOn}
                    onChange={(next) => {
                      setVaultOn(next);
                      if (!next) {
                        setVaultPass('');
                        setVaultConfirm('');
                      }
                      if (securityError) setSecurityError(null);
                    }}
                    label="Enable vault encryption"
                  />
                </div>

                {vaultOn ? (
                  <div className="animate-fade-in mt-3 space-y-3">
                    <Field
                      label="Create a vault passphrase"
                      htmlFor="onboarding-vault"
                      hint="At least 8 characters. There is no recovery if you forget it."
                    >
                      <input
                        id="onboarding-vault"
                        type="password"
                        value={vaultPass}
                        onChange={(event) => {
                          setVaultPass(event.target.value);
                          if (securityError) setSecurityError(null);
                        }}
                        autoComplete="new-password"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        className={inputClass}
                      />
                    </Field>
                    <Field label="Confirm passphrase" htmlFor="onboarding-vault-confirm">
                      <input
                        id="onboarding-vault-confirm"
                        type="password"
                        value={vaultConfirm}
                        onChange={(event) => {
                          setVaultConfirm(event.target.value);
                          if (securityError) setSecurityError(null);
                        }}
                        autoComplete="new-password"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        className={inputClass}
                      />
                    </Field>
                  </div>
                ) : null}

                {securityError ? (
                  <p role="alert" className="mt-3 text-xs leading-5 text-danger">
                    {securityError}
                  </p>
                ) : null}

                <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <Button variant="ghost" size="md" onClick={skipSecurity}>
                    Skip for now
                  </Button>
                  <Button type="submit" variant="primary" size="md" className="sm:min-w-[128px]">
                    Continue
                  </Button>
                </div>
              </form>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="mt-6">
              <p className="eyebrow">Get started</p>
              <h1
                id="onboarding-title"
                className="mt-1 text-xl font-bold leading-7 tracking-[-0.02em] text-ink"
              >
                Start fresh or restore
              </h1>
              <p className="mt-2 text-sm leading-6 text-muted">
                Begin with an empty journal, or bring back a previous Tralo backup or readable journal
                file.
              </p>
              {securitySummary ? (
                <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.08em] text-subtle">
                  {securitySummary}
                </p>
              ) : null}

              <div className="mt-5 space-y-2">
                <Button
                  variant="primary"
                  size="lg"
                  fullWidth
                  onClick={() => void startFresh()}
                  disabled={working}
                >
                  {busy ? (
                    <>
                      <Loader2 size={16} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                      Setting up…
                    </>
                  ) : (
                    <>
                      Start Fresh
                      <ArrowRight size={16} strokeWidth={1.5} aria-hidden="true" />
                    </>
                  )}
                </Button>
                <Button
                  variant="secondary"
                  size="lg"
                  fullWidth
                  onClick={openImportPicker}
                  disabled={working}
                >
                  {importFlow.importingText ? (
                    <>
                      <Loader2 size={16} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                      Reading…
                    </>
                  ) : (
                    <>
                      <Upload size={16} strokeWidth={1.5} aria-hidden="true" />
                      Import Backup
                    </>
                  )}
                </Button>
                <input
                  ref={importFlow.fileInputRef}
                  type="file"
                  accept=".json,.md,.markdown,.txt,application/json,text/plain,text/markdown"
                  className="hidden"
                  onChange={(event) => void importFlow.handleImportFile(event)}
                />
              </div>

              {stepThreeError ? (
                <p
                  role="alert"
                  className="mt-3 rounded-lg border border-danger/25 bg-danger/10 px-3 py-2 text-xs leading-5 text-danger"
                >
                  {stepThreeError}
                </p>
              ) : null}

              <p className="mt-4 text-[11px] leading-5 text-subtle">
                Import accepts a Tralo <span className="font-mono">.json</span> backup or a{' '}
                <span className="font-mono">.md</span> / <span className="font-mono">.txt</span> file. JSON
                backups restore their own profile, lock and encryption settings.
              </p>
            </div>
          ) : null}
        </div>
      </div>

      <ImportDialog
        pending={importFlow.pendingImport}
        onClose={importFlow.closeImport}
        onImported={() => void importFlow.handleImported()}
      />
    </div>
  );
}
