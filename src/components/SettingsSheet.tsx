import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ChevronDown,
  Cloud,
  Download,
  FileJson,
  FileText,
  Fingerprint,
  KeyRound,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Printer,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  UserRound,
  WifiOff,
} from 'lucide-react';
import { useTralo } from '../store/TraloContext';
import { getSessionVaultKey } from '../lib/crypto';
import { formatDateMedium, formatTime } from '../lib/dates';
import {
  buildBackupFile,
  buildMarkdownExport,
  buildTextExport,
  exportFilename,
} from '../lib/export';
import { platformPasskeyAvailable } from '../lib/passkey';
import { cn, downloadBlob } from '../lib/utils';
import { CloudRestoreDialog } from './CloudRestoreDialog';
import { ImportDialog } from './ImportDialog';
import { useImportFlow } from './useImportFlow';
import { Button, Field, Switch, inputClass } from './ui/Button';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { Sheet } from './ui/Sheet';

type VaultForm = null | 'enable' | 'change' | 'disable';
type PinForm = null | 'set' | 'change' | 'remove';
type ExportKind = 'json' | 'md' | 'txt' | null;

interface SettingsSheetProps {
  open: boolean;
  onClose: () => void;
}

function PinField({
  id,
  label,
  value,
  onChange,
  autoFocus = false,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  autoFocus?: boolean;
}) {
  return (
    <Field label={label} htmlFor={id}>
      <input
        id={id}
        type="password"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={4}
        autoComplete="off"
        value={value}
        autoFocus={autoFocus}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, 4))}
        placeholder="4 digits"
        className={cn(inputClass, 'font-mono tracking-[0.3em] placeholder:tracking-normal placeholder:font-sans')}
      />
    </Field>
  );
}

function SecretField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  autoFocus = false,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  autoComplete: string;
  autoFocus?: boolean;
  hint?: string;
}) {
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <input
        id={id}
        type="password"
        value={value}
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        autoFocus={autoFocus}
        onChange={(event) => onChange(event.target.value)}
        className={inputClass}
      />
    </Field>
  );
}

export function SettingsSheet({ open, onClose }: SettingsSheetProps) {
  const {
    settings,
    profile,
    entries,
    trackers,
    goals,
    habits,
    mediaAssets,
    setPin,
    removePin,
    enablePasskey,
    disablePasskey,
    updateSecurity,
    enableVault,
    disableVault,
    changeVaultPassphrase,
    verifyPin,
    updateProfile,
    clearAllData,
    settingsIntent,
    online,
    syncAccount,
    syncMeta,
    syncLoading,
    syncBusy,
    syncError,
    signInWithGoogle,
    signOutSync,
    uploadCloudBackup,
    clearSyncError,
    showToast,
  } = useTralo();

  const pinSet = Boolean(settings.security.pinHash);
  const passkeySet = Boolean(settings.security.passkeyCredentialId);
  const vaultOn = settings.vault.enabled;
  const canLock = pinSet || passkeySet || vaultOn;

  /* ----------------------------- profile ---------------------------- */

  const [nameDraft, setNameDraft] = useState(profile?.name ?? '');
  const [nameError, setNameError] = useState<string | null>(null);
  const [nameBusy, setNameBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setNameDraft(profile?.name ?? '');
    setNameError(null);
    setNameBusy(false);
  }, [open, profile?.name]);

  const submitProfile = async (event: FormEvent) => {
    event.preventDefault();
    if (nameBusy) return;
    const clean = nameDraft.trim();
    if (!clean) {
      setNameError('Enter a display name.');
      return;
    }
    if (clean.length > 60) {
      setNameError('Keep the name under 60 characters.');
      return;
    }
    setNameBusy(true);
    setNameError(null);
    try {
      await updateProfile(clean);
      setNameDraft(clean);
    } catch (err) {
      setNameError(err instanceof Error ? err.message : 'Could not save your name.');
    } finally {
      setNameBusy(false);
    }
  };

  /* ------------------------------ vault ----------------------------- */

  const [vaultForm, setVaultForm] = useState<VaultForm>(null);
  const [currentPass, setCurrentPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [vaultBusy, setVaultBusy] = useState(false);

  const clearVaultFields = () => {
    setCurrentPass('');
    setNewPass('');
    setConfirmPass('');
    setVaultError(null);
  };

  const openVaultForm = (form: Exclude<VaultForm, null>) => {
    if (vaultBusy) return;
    clearVaultFields();
    setVaultForm((previous) => (previous === form ? null : form));
  };

  const submitVaultForm = async (event: FormEvent) => {
    event.preventDefault();
    if (!vaultForm || vaultBusy) return;
    setVaultError(null);

    if (vaultForm === 'enable') {
      if (newPass.length < 8) {
        setVaultError('Use at least 8 characters for the vault passphrase.');
        return;
      }
      if (newPass !== confirmPass) {
        setVaultError('The passphrases do not match.');
        return;
      }
      setVaultBusy(true);
      try {
        await enableVault(newPass);
        clearVaultFields();
        setVaultForm(null);
      } catch (err) {
        setVaultError(err instanceof Error ? err.message : 'Encryption could not be enabled.');
      } finally {
        setVaultBusy(false);
      }
      return;
    }

    if (vaultForm === 'change') {
      if (!currentPass) {
        setVaultError('Enter your current passphrase.');
        return;
      }
      if (newPass.length < 8) {
        setVaultError('Use at least 8 characters for the new passphrase.');
        return;
      }
      if (newPass !== confirmPass) {
        setVaultError('The new passphrases do not match.');
        return;
      }
      setVaultBusy(true);
      const result = await changeVaultPassphrase(currentPass, newPass);
      setVaultBusy(false);
      if (!result.ok) {
        setVaultError(result.error ?? 'The passphrase could not be changed.');
        return;
      }
      clearVaultFields();
      setVaultForm(null);
      return;
    }

    // Turn encryption off
    if (!currentPass) {
      setVaultError('Enter your current passphrase to turn off encryption.');
      return;
    }
    setVaultBusy(true);
    try {
      await disableVault(currentPass);
      clearVaultFields();
      setVaultForm(null);
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Encryption could not be turned off.');
    } finally {
      setVaultBusy(false);
    }
  };

  /* ------------------------------- PIN ------------------------------ */

  const [pinForm, setPinForm] = useState<PinForm>(null);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinBusy, setPinBusy] = useState(false);

  const clearPinFields = () => {
    setCurrentPin('');
    setNewPin('');
    setConfirmPin('');
    setPinError(null);
  };

  const openPinForm = (form: Exclude<PinForm, null>) => {
    if (pinBusy) return;
    clearPinFields();
    setPinForm((previous) => (previous === form ? null : form));
  };

  const submitPinForm = async (event: FormEvent) => {
    event.preventDefault();
    if (!pinForm || pinBusy) return;
    setPinError(null);

    if (pinForm === 'set') {
      if (!/^\d{4}$/.test(newPin)) {
        setPinError('Enter a 4-digit PIN.');
        return;
      }
      if (newPin !== confirmPin) {
        setPinError('The PINs do not match.');
        return;
      }
      setPinBusy(true);
      try {
        await setPin(newPin);
        clearPinFields();
        setPinForm(null);
      } catch (err) {
        setPinError(err instanceof Error ? err.message : 'The PIN could not be saved.');
      } finally {
        setPinBusy(false);
      }
      return;
    }

    if (!/^\d{4}$/.test(currentPin)) {
      setPinError('Enter your current 4-digit PIN.');
      return;
    }
    if (pinForm === 'change') {
      if (!/^\d{4}$/.test(newPin)) {
        setPinError('Enter a new 4-digit PIN.');
        return;
      }
      if (newPin !== confirmPin) {
        setPinError('The new PINs do not match.');
        return;
      }
    }

    setPinBusy(true);
    try {
      const valid = await verifyPin(currentPin);
      if (!valid) {
        setPinError('Current PIN is incorrect.');
        return;
      }
      if (pinForm === 'remove') {
        await removePin();
      } else {
        await setPin(newPin);
      }
      clearPinFields();
      setPinForm(null);
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'The PIN could not be updated.');
    } finally {
      setPinBusy(false);
    }
  };

  /* ----------------------------- passkey ---------------------------- */

  const [passkeyAvailable, setPasskeyAvailable] = useState<boolean | null>(null);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setPasskeyError(null);
    setPasskeyAvailable(null);
    platformPasskeyAvailable()
      .then((available) => {
        if (!cancelled) setPasskeyAvailable(available);
      })
      .catch(() => {
        if (!cancelled) setPasskeyAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const handleEnablePasskey = async () => {
    if (passkeyBusy) return;
    setPasskeyError(null);
    if (!pinSet) {
      setPasskeyError('Set a PIN first so you always have a way back into Tralo.');
      return;
    }
    setPasskeyBusy(true);
    const result = await enablePasskey();
    setPasskeyBusy(false);
    if (!result.ok) setPasskeyError(result.error ?? 'Passkey unlock could not be enabled.');
  };

  const handleDisablePasskey = async () => {
    if (passkeyBusy) return;
    setPasskeyBusy(true);
    setPasskeyError(null);
    try {
      await disablePasskey();
    } catch {
      setPasskeyError('Passkey unlock could not be disabled.');
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleSecurityChange = (patch: Parameters<typeof updateSecurity>[0]) => {
    void updateSecurity(patch).catch(() => showToast('Could not save that setting.', 'danger'));
  };

  /* --------------------------- export/import ------------------------ */

  const importFlow = useImportFlow({
    onBackupImported: () => {
      setVaultForm(null);
      clearVaultFields();
      setPinForm(null);
      clearPinFields();
      setPasskeyError(null);
      setDataMessage({ tone: 'success', text: 'Backup imported. You are looking at the updated journal.' });
    },
  });
  const {
    importingText,
    dataMessage,
    setDataMessage,
    pendingImport,
    fileInputRef,
    openFilePicker,
    handleImportFile,
    closeImport,
    handleImported,
    reset: resetImportFlow,
  } = importFlow;

  const [exportBusy, setExportBusy] = useState<ExportKind>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const importBoxRef = useRef<HTMLDivElement>(null);
  const vaultSectionRef = useRef<HTMLElement | null>(null);

  const handleClearAll = async () => {
    try {
      await clearAllData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not clear local data.', 'danger');
      setClearOpen(false);
    }
  };

  useEffect(() => {
    if (!open || settingsIntent !== 'import') return;
    const timer = window.setTimeout(() => {
      importBoxRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [open, settingsIntent]);

  const handleExportJson = async () => {
    if (exportBusy) return;
    setExportBusy('json');
    setDataMessage(null);
    try {
      const backup = await buildBackupFile({
        settings,
        entries,
        trackers,
        goals,
        habits,
        media: mediaAssets,
        vaultKey: getSessionVaultKey(),
      });
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      downloadBlob(blob, exportFilename('json'));
      showToast(vaultOn ? 'Encrypted JSON backup exported' : 'JSON backup exported', 'success');
    } catch (err) {
      setDataMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'The backup could not be exported.',
      });
    } finally {
      setExportBusy(null);
    }
  };

  const handleExportMarkdown = () => {
    if (exportBusy) return;
    try {
      setDataMessage(null);
      const markdown = buildMarkdownExport(entries);
      downloadBlob(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }), exportFilename('md'));
      showToast('Markdown exported', 'success');
    } catch {
      setDataMessage({ tone: 'error', text: 'The Markdown export could not be created.' });
    }
  };

  const handleExportText = () => {
    if (exportBusy) return;
    try {
      setDataMessage(null);
      const text = buildTextExport(entries);
      downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), exportFilename('txt'));
      showToast('Plain text exported', 'success');
    } catch {
      setDataMessage({ tone: 'error', text: 'The text export could not be created.' });
    }
  };

  const handlePrint = () => {
    if (exportBusy) return;
    setDataMessage(null);
    window.print();
  };

  // Reset transient forms whenever the sheet closes.
  useEffect(() => {
    if (open) return;
    setVaultForm(null);
    setCurrentPass('');
    setNewPass('');
    setConfirmPass('');
    setVaultError(null);
    setVaultBusy(false);
    setPinForm(null);
    setCurrentPin('');
    setNewPin('');
    setConfirmPin('');
    setPinError(null);
    setPinBusy(false);
    setPasskeyError(null);
    setClearOpen(false);
    setRestoreOpen(false);
    clearSyncError();
    setNameError(null);
    resetImportFlow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const standalone =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true);

  const inlineFormClass = 'animate-fade-in mt-3 space-y-3 rounded-xl border border-line bg-canvas p-3';
  const vaultBusyLabel =
    vaultForm === 'enable' ? 'Encrypting…' : vaultForm === 'change' ? 'Re-encrypting…' : 'Decrypting…';

  const openVaultSetup = () => {
    if (vaultBusy || vaultOn) return;
    clearVaultFields();
    setVaultForm('enable');
    window.setTimeout(() => {
      vaultSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  };

  const syncStatusLabel = (() => {
    const backupAt = syncMeta.lastBackupAt ? new Date(syncMeta.lastBackupAt) : null;
    const restoreAt = syncMeta.lastRestoreAt ? new Date(syncMeta.lastRestoreAt) : null;
    const backupTime = backupAt && !Number.isNaN(backupAt.getTime()) ? backupAt.getTime() : -1;
    const restoreTime = restoreAt && !Number.isNaN(restoreAt.getTime()) ? restoreAt.getTime() : -1;
    if (backupTime >= 0 || restoreTime >= 0) {
      const latest = backupTime >= restoreTime ? backupAt! : restoreAt!;
      const label = backupTime >= restoreTime ? 'Last backup' : 'Last restored';
      return `${label} · ${formatDateMedium(latest)} · ${formatTime(latest)}`;
    }
    const exportedAt = syncMeta.lastBackupExportedAt ? new Date(syncMeta.lastBackupExportedAt) : null;
    if (exportedAt && !Number.isNaN(exportedAt.getTime())) {
      return `Cloud backup · ${formatDateMedium(exportedAt)} · ${formatTime(exportedAt)}`;
    }
    return 'No cloud backup yet';
  })();

  return (
    <>
      <Sheet open={open} onClose={onClose} title="Settings & backup" eyebrow="Tralo v1" size="lg">
        <div>
          {/* ------------------------- Profile ------------------------ */}
          <section aria-labelledby="settings-profile" className="pb-6">
            <div className="flex items-center gap-2">
              <UserRound size={16} strokeWidth={1.5} className="text-muted" aria-hidden="true" />
              <h3 id="settings-profile" className="text-sm font-semibold tracking-[-0.01em] text-ink">
                Profile
              </h3>
            </div>
            <p className="mt-2 text-xs leading-5 text-muted">
              Shown quietly on Overview and included in JSON backups. Stored only on this device.
            </p>
            <form onSubmit={(event) => void submitProfile(event)} className="mt-3" noValidate>
              <Field label="Display name" htmlFor="settings-name" error={nameError}>
                <input
                  id="settings-name"
                  type="text"
                  value={nameDraft}
                  onChange={(event) => {
                    setNameDraft(event.target.value);
                    if (nameError) setNameError(null);
                  }}
                  maxLength={40}
                  autoComplete="nickname"
                  spellCheck={false}
                  className={inputClass}
                />
              </Field>
              <div className="mt-3 flex justify-end">
                <Button
                  type="submit"
                  variant="secondary"
                  size="sm"
                  disabled={nameBusy || !nameDraft.trim() || nameDraft.trim() === (profile?.name ?? '')}
                >
                  {nameBusy ? 'Saving…' : 'Save name'}
                </Button>
              </div>
            </form>
          </section>

          {/* ------------------------ Cloud sync --------------------- */}
          <section aria-labelledby="settings-sync" className="border-t border-line py-6">
            <div className="flex items-center gap-2">
              <Cloud size={16} strokeWidth={1.5} className="text-muted" aria-hidden="true" />
              <h3 id="settings-sync" className="text-sm font-semibold tracking-[-0.01em] text-ink">
                Cloud sync
              </h3>
            </div>
            <p className="mt-1.5 text-xs leading-5 text-muted">
              Back up your encrypted journal with Google and restore it on another device. Your Vault passphrase
              seals every backup before it leaves this device; Base44 only stores ciphertext and never sees your
              passphrase.
            </p>

            <div className="mt-4">
              {syncLoading ? (
                <p role="status" className="flex items-center gap-2 text-xs leading-5 text-muted">
                  <Loader2 size={14} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                  Checking cloud session…
                </p>
              ) : syncAccount ? (
                <div>
                  <div className="flex flex-wrap items-start justify-between gap-3 border-y border-line py-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium leading-5 text-ink">Signed in with Google</p>
                      <p className="mt-0.5 truncate font-mono text-[11px] leading-5 text-muted">
                        {syncAccount.email}
                      </p>
                      <p className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-subtle">
                        {syncStatusLabel}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      onClick={() => void signOutSync()}
                      disabled={syncBusy !== null}
                      className="shrink-0 text-muted hover:text-ink"
                    >
                      {syncBusy === 'signout' ? (
                        <Loader2 size={14} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                      ) : (
                        <LogOut size={14} strokeWidth={1.5} aria-hidden="true" />
                      )}
                      Sign out
                    </Button>
                  </div>

                  {!vaultOn ? (
                    <div className="mt-3 rounded-xl border border-line bg-canvas p-3">
                      <p className="text-sm font-medium leading-5 text-ink">Vault encryption is required to upload</p>
                      <p className="mt-1 text-xs leading-5 text-muted">
                        Turn on Vault encryption so Tralo can seal your backup before uploading it. If you already
                        backed up from another device, you can restore that encrypted backup now.
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button variant="secondary" size="sm" type="button" onClick={openVaultSetup}>
                          <KeyRound size={14} strokeWidth={1.5} aria-hidden="true" />
                          Set up vault encryption
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          type="button"
                          onClick={() => {
                            clearSyncError();
                            setRestoreOpen(true);
                          }}
                          disabled={!online || syncBusy !== null || syncLoading}
                        >
                          <Download size={14} strokeWidth={1.5} aria-hidden="true" />
                          Restore from cloud
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button
                          variant="primary"
                          size="sm"
                          type="button"
                          onClick={() => void uploadCloudBackup()}
                          disabled={!online || syncBusy !== null || syncLoading}
                        >
                          {syncBusy === 'backup' ? (
                            <Loader2 size={14} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                          ) : (
                            <Upload size={14} strokeWidth={1.5} aria-hidden="true" />
                          )}
                          {syncBusy === 'backup' ? 'Backing up…' : 'Back up now'}
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          type="button"
                          onClick={() => {
                            clearSyncError();
                            setRestoreOpen(true);
                          }}
                          disabled={!online || syncBusy !== null || syncLoading}
                        >
                          <Download size={14} strokeWidth={1.5} aria-hidden="true" />
                          Restore from cloud
                        </Button>
                      </div>
                      <p className="mt-2 text-[11px] leading-5 text-subtle">
                        The backup includes your profile, entries, media, trackers, goals, habits and settings. Use
                        the same Google account and Vault passphrase on your other device to restore it.
                      </p>
                    </>
                  )}

                  {!online ? (
                    <p className="mt-3 flex items-start gap-2 text-xs leading-5 text-muted">
                      <WifiOff size={14} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
                      You&apos;re offline. Cloud backup and restore will be available when you reconnect.
                    </p>
                  ) : null}
                </div>
              ) : (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-y border-line py-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium leading-5 text-ink">Google account</p>
                      <p className="mt-0.5 text-xs leading-5 text-muted">
                        Not signed in. Your journal stays local until you choose to upload an encrypted backup.
                      </p>
                    </div>
                    <Button
                      variant="primary"
                      size="sm"
                      type="button"
                      onClick={() => void signInWithGoogle()}
                      disabled={!online || syncBusy !== null || syncLoading}
                      className="shrink-0"
                    >
                      {syncBusy === 'signin' ? (
                        <Loader2 size={14} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                      ) : (
                        <LogIn size={14} strokeWidth={1.5} aria-hidden="true" />
                      )}
                      {syncBusy === 'signin' ? 'Opening Google…' : 'Sign in with Google'}
                    </Button>
                  </div>
                  {!online ? (
                    <p className="mt-3 flex items-start gap-2 text-xs leading-5 text-muted">
                      <WifiOff size={14} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
                      You&apos;re offline. Sign in to Google when you reconnect to enable cloud sync.
                    </p>
                  ) : null}
                  {!vaultOn ? (
                    <p className="mt-2 text-[11px] leading-5 text-subtle">
                      You&apos;ll need Vault encryption turned on before your first cloud backup.
                    </p>
                  ) : null}
                </div>
              )}

              {syncError ? (
                <p
                  role="alert"
                  className="mt-3 rounded-lg border border-danger/25 bg-danger/10 px-3 py-2 text-xs leading-5 text-danger"
                >
                  {syncError}
                </p>
              ) : null}
            </div>
          </section>

          {/* ---------------------- Backup & import ------------------ */}
          <section aria-labelledby="settings-backup" className="border-t border-line py-6">
            <div className="flex items-center gap-2">
              <Download size={16} strokeWidth={1.5} className="text-muted" aria-hidden="true" />
              <h3 id="settings-backup" className="text-sm font-semibold tracking-[-0.01em] text-ink">
                Backup &amp; import
              </h3>
            </div>
            <p className="mt-1.5 text-xs leading-5 text-muted">
              Your data is yours. Export a full snapshot of your profile, entries, media, trackers, goals and
              habits, import a previous backup or readable file, or start over cleanly.
            </p>

            <div className="mt-3 border-y border-line">
              {/* JSON */}
              <button
                type="button"
                onClick={() => void handleExportJson()}
                disabled={exportBusy !== null}
                className="tap flex w-full items-start gap-3 border-b border-line py-3.5 text-left transition-colors hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent active:scale-[0.99] disabled:opacity-50"
              >
                <FileJson size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium leading-5 text-ink">JSON backup</span>
                  <span className="mt-0.5 block text-xs leading-5 text-muted">
                    Full snapshot: profile, entries, photos, voice notes, goals, habits, recovery trackers and
                    slip history.{' '}
                    {vaultOn
                      ? 'Text and media stay encrypted with your vault passphrase.'
                      : 'Stored as readable JSON, so keep it somewhere safe.'}
                  </span>
                </span>
                <span className="mt-0.5 shrink-0 text-[10px] font-medium uppercase tracking-[0.06em] text-subtle">
                  {exportBusy === 'json' ? 'Preparing…' : '.json'}
                </span>
              </button>

              {/* Markdown */}
              <button
                type="button"
                onClick={handleExportMarkdown}
                disabled={exportBusy !== null}
                className="tap flex w-full items-start gap-3 border-b border-line py-3.5 text-left transition-colors hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent active:scale-[0.99] disabled:opacity-50"
              >
                <FileText size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium leading-5 text-ink">Markdown</span>
                  <span className="mt-0.5 block text-xs leading-5 text-muted">
                    Readable journal archive with frontmatter, tags and voice transcripts. Plain text, not
                    encrypted.
                  </span>
                </span>
                <span className="mt-0.5 shrink-0 text-[10px] font-medium uppercase tracking-[0.06em] text-subtle">
                  .md
                </span>
              </button>

              {/* TXT */}
              <button
                type="button"
                onClick={handleExportText}
                disabled={exportBusy !== null}
                className="tap flex w-full items-start gap-3 border-b border-line py-3.5 text-left transition-colors hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent active:scale-[0.99] disabled:opacity-50"
              >
                <FileText size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium leading-5 text-ink">Plain text</span>
                  <span className="mt-0.5 block text-xs leading-5 text-muted">
                    A simple archive for any reader or notes app. Plain text, not encrypted.
                  </span>
                </span>
                <span className="mt-0.5 shrink-0 text-[10px] font-medium uppercase tracking-[0.06em] text-subtle">
                  .txt
                </span>
              </button>

              {/* Print */}
              <button
                type="button"
                onClick={handlePrint}
                disabled={exportBusy !== null}
                className="tap flex w-full items-start gap-3 py-3.5 text-left transition-colors hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent active:scale-[0.99] disabled:opacity-50"
              >
                <Printer size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium leading-5 text-ink">Print or save PDF</span>
                  <span className="mt-0.5 block text-xs leading-5 text-muted">
                    Opens your browser&apos;s print sheet with a clean, white journal archive. Plain text.
                  </span>
                </span>
                <span className="mt-0.5 shrink-0 text-[10px] font-medium uppercase tracking-[0.06em] text-subtle">
                  PDF
                </span>
              </button>
            </div>

            <p className="mt-2 text-[11px] leading-5 text-subtle">
              {vaultOn
                ? 'JSON backups keep encryption switched on. Markdown, text and print exports are not encrypted.'
                : 'Markdown, text and print exports are readable by anyone who opens the file.'}
            </p>

            {/* Import */}
            <div
              ref={importBoxRef}
              className={cn(
                'mt-5 rounded-xl border p-3 transition-colors',
                settingsIntent === 'import' ? 'border-accent/50 bg-canvas' : 'border-line bg-canvas',
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium leading-5 text-ink">Import</p>
                  <p className="mt-0.5 text-xs leading-5 text-muted">
                    Tralo <span className="font-medium text-muted">.json</span> backups let you merge or replace,
                    and a backup with a profile updates your name automatically.{' '}
                    <span className="font-medium text-muted">.md</span> and{' '}
                    <span className="font-medium text-muted">.txt</span> files are added to your Journal.
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={openFilePicker}
                  disabled={importingText}
                >
                  {importingText ? (
                    <>
                      <Loader2 size={14} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                      Reading…
                    </>
                  ) : (
                    <>
                      <Upload size={14} strokeWidth={1.5} aria-hidden="true" />
                      Choose file
                    </>
                  )}
                </Button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.md,.markdown,.txt,application/json,text/plain,text/markdown"
                  className="hidden"
                  onChange={(event) => void handleImportFile(event)}
                />
              </div>

              {dataMessage ? (
                <p
                  role={dataMessage.tone === 'error' ? 'alert' : 'status'}
                  className={cn(
                    'mt-3 rounded-lg border px-3 py-2 text-xs leading-5',
                    dataMessage.tone === 'error'
                      ? 'border-danger/25 bg-danger/10 text-danger'
                      : 'border-success/25 bg-success/10 text-success',
                  )}
                >
                  {dataMessage.text}
                </p>
              ) : null}
            </div>
          </section>

          {/* ------------------------- Vault ------------------------- */}
          <section ref={vaultSectionRef} aria-labelledby="settings-vault" className="border-t border-line py-6">
            <div className="flex items-center gap-2">
              <ShieldCheck size={16} strokeWidth={1.5} className="text-muted" aria-hidden="true" />
              <h3 id="settings-vault" className="text-sm font-semibold tracking-[-0.01em] text-ink">
                Vault encryption
              </h3>
            </div>
            <p className={cn('mt-2 text-xs leading-5', vaultOn ? 'text-ink' : 'text-muted')}>
              {vaultOn ? 'Encryption is on.' : 'Encryption is off.'}
            </p>
            <p className="mt-1 text-xs leading-5 text-muted">
              {vaultOn
                ? 'Journal entries, slip notes and goal notes are encrypted with AES-GCM 256 before they are saved to this device. Your passphrase is never stored.'
                : 'Encrypt journal entries, slip notes and goal notes with AES-GCM 256 before they are saved to this device. You choose the passphrase; Tralo never stores it.'}
            </p>
            {vaultOn ? (
              <p className="mt-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-subtle">
                PBKDF2-SHA256 · 310,000 iterations · AES-GCM 256
              </p>
            ) : null}

            <div className="mt-3 flex flex-wrap gap-2">
              {vaultOn ? (
                <>
                  <Button variant="secondary" size="sm" onClick={() => openVaultForm('change')} disabled={vaultBusy}>
                    Change passphrase
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted hover:bg-danger/10 hover:text-danger"
                    onClick={() => openVaultForm('disable')}
                    disabled={vaultBusy}
                  >
                    Turn off encryption
                  </Button>
                </>
              ) : (
                <Button variant="secondary" size="sm" onClick={() => openVaultForm('enable')} disabled={vaultBusy}>
                  <KeyRound size={14} strokeWidth={1.5} aria-hidden="true" />
                  Enable encryption
                </Button>
              )}
            </div>

            {vaultForm ? (
              <form onSubmit={(event) => void submitVaultForm(event)} className={inlineFormClass} noValidate>
                {vaultForm === 'disable' ? (
                  <p className="rounded-lg border border-danger/25 bg-danger/10 px-3 py-2 text-xs leading-5 text-danger">
                    Turning encryption off decrypts your journal, slip notes and goal notes on this device. Anyone
                    with access to this browser can then read them.
                  </p>
                ) : null}

                {vaultForm === 'change' || vaultForm === 'disable' ? (
                  <SecretField
                    id="vault-current"
                    label="Current passphrase"
                    value={currentPass}
                    onChange={(value) => {
                      setCurrentPass(value);
                      if (vaultError) setVaultError(null);
                    }}
                    autoComplete="current-password"
                    autoFocus
                  />
                ) : null}

                {vaultForm === 'enable' || vaultForm === 'change' ? (
                  <>
                    <SecretField
                      id="vault-new"
                      label={vaultForm === 'change' ? 'New passphrase' : 'Create a passphrase'}
                      value={newPass}
                      onChange={(value) => {
                        setNewPass(value);
                        if (vaultError) setVaultError(null);
                      }}
                      autoComplete="new-password"
                      autoFocus={vaultForm === 'enable'}
                      hint="At least 8 characters. There is no recovery if you forget it."
                    />
                    <SecretField
                      id="vault-confirm"
                      label={vaultForm === 'change' ? 'Confirm new passphrase' : 'Confirm passphrase'}
                      value={confirmPass}
                      onChange={(value) => {
                        setConfirmPass(value);
                        if (vaultError) setVaultError(null);
                      }}
                      autoComplete="new-password"
                    />
                  </>
                ) : null}

                {vaultError ? (
                  <p role="alert" className="text-xs leading-5 text-danger">
                    {vaultError}
                  </p>
                ) : null}

                <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
                  <Button variant="ghost" size="sm" onClick={() => openVaultForm(vaultForm)} disabled={vaultBusy}>
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    variant={vaultForm === 'disable' ? 'danger-solid' : 'primary'}
                    disabled={vaultBusy}
                    className="sm:min-w-[148px]"
                  >
                    {vaultBusy ? (
                      <>
                        <Loader2 size={14} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                        {vaultBusyLabel}
                      </>
                    ) : vaultForm === 'enable' ? (
                      'Enable encryption'
                    ) : vaultForm === 'change' ? (
                      'Change passphrase'
                    ) : (
                      'Turn off encryption'
                    )}
                  </Button>
                </div>
              </form>
            ) : null}
          </section>

          {/* ------------------------ App lock ----------------------- */}
          <section aria-labelledby="settings-lock" className="border-t border-line py-6">
            <div className="flex items-center gap-2">
              <Lock size={16} strokeWidth={1.5} className="text-muted" aria-hidden="true" />
              <h3 id="settings-lock" className="text-sm font-semibold tracking-[-0.01em] text-ink">
                App lock
              </h3>
            </div>
            <p className="mt-1.5 text-xs leading-5 text-muted">
              A fast local lock. Your PIN is stored only as a salted SHA-256 hash on this device.
            </p>

            <div className="mt-4 space-y-5">
              {/* PIN */}
              <div>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium leading-5 text-ink">
                      4-digit PIN{' '}
                      <span className={cn('ml-1 text-xs font-medium', pinSet ? 'text-success' : 'text-subtle')}>
                        {pinSet ? 'On' : 'Off'}
                      </span>
                    </p>
                    <p className="mt-0.5 text-xs leading-5 text-muted">
                      {pinSet
                        ? 'Asked whenever Tralo is locked.'
                        : 'Add a PIN to lock the app and hide your journal.'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {pinSet ? (
                      <>
                        <Button variant="secondary" size="sm" onClick={() => openPinForm('change')} disabled={pinBusy}>
                          Change PIN
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-muted hover:bg-danger/10 hover:text-danger"
                          onClick={() => openPinForm('remove')}
                          disabled={pinBusy}
                        >
                          Remove
                        </Button>
                      </>
                    ) : (
                      <Button variant="secondary" size="sm" onClick={() => openPinForm('set')} disabled={pinBusy}>
                        Set PIN
                      </Button>
                    )}
                  </div>
                </div>

                {pinForm ? (
                  <form onSubmit={(event) => void submitPinForm(event)} className={inlineFormClass} noValidate>
                    {pinForm === 'change' || pinForm === 'remove' ? (
                      <PinField
                        id="pin-current"
                        label="Current PIN"
                        value={currentPin}
                        onChange={(value) => {
                          setCurrentPin(value);
                          if (pinError) setPinError(null);
                        }}
                        autoFocus
                      />
                    ) : null}

                    {pinForm === 'set' || pinForm === 'change' ? (
                      <>
                        <PinField
                          id="pin-new"
                          label={pinForm === 'set' ? 'Choose a 4-digit PIN' : 'New 4-digit PIN'}
                          value={newPin}
                          onChange={(value) => {
                            setNewPin(value);
                            if (pinError) setPinError(null);
                          }}
                          autoFocus={pinForm === 'set'}
                        />
                        <PinField
                          id="pin-confirm"
                          label="Confirm new PIN"
                          value={confirmPin}
                          onChange={(value) => {
                            setConfirmPin(value);
                            if (pinError) setPinError(null);
                          }}
                        />
                      </>
                    ) : null}

                    {pinForm === 'remove' ? (
                      <p className="text-xs leading-5 text-muted">
                        Removing your PIN turns off app lock{passkeySet ? ' and also disables passkey unlock' : ''}.
                        Your entries stay on this device and your vault encryption, if on, is unchanged.
                      </p>
                    ) : null}

                    {pinError ? (
                      <p role="alert" className="text-xs leading-5 text-danger">
                        {pinError}
                      </p>
                    ) : null}

                    <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
                      <Button variant="ghost" size="sm" onClick={() => openPinForm(pinForm)} disabled={pinBusy}>
                        Cancel
                      </Button>
                      <Button
                        type="submit"
                        size="sm"
                        variant={pinForm === 'remove' ? 'danger-solid' : 'primary'}
                        disabled={pinBusy}
                        className="sm:min-w-[124px]"
                      >
                        {pinBusy ? (
                          <>
                            <Loader2 size={14} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                            Saving…
                          </>
                        ) : pinForm === 'remove' ? (
                          'Remove PIN'
                        ) : pinForm === 'change' ? (
                          'Change PIN'
                        ) : (
                          'Save PIN'
                        )}
                      </Button>
                    </div>
                  </form>
                ) : null}
              </div>

              {/* Passkey */}
              <div className="border-t border-line pt-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-sm font-medium leading-5 text-ink">
                      <Fingerprint size={15} strokeWidth={1.5} className="text-muted" aria-hidden="true" />
                      Passkey unlock{' '}
                      <span className={cn('ml-0.5 text-xs font-medium', passkeySet ? 'text-success' : 'text-subtle')}>
                        {passkeySet ? 'On' : 'Off'}
                      </span>
                    </p>
                    <p className="mt-0.5 text-xs leading-5 text-muted">
                      {passkeySet
                        ? 'Use Face ID, Touch ID or your device screen lock to unlock Tralo on this device.'
                        : !pinSet
                          ? 'Set a PIN first, then add Face ID / Touch ID as a faster way in.'
                          : passkeyAvailable === false
                            ? 'This browser or device does not offer a platform passkey here.'
                            : passkeyAvailable === null
                              ? 'Checking for Face ID / Touch ID…'
                              : 'Use Face ID, Touch ID or your device screen lock instead of typing your PIN.'}
                    </p>
                  </div>
                  <div className="shrink-0">
                    {passkeySet ? (
                      <Button variant="secondary" size="sm" onClick={() => void handleDisablePasskey()} disabled={passkeyBusy}>
                        {passkeyBusy ? 'Working…' : 'Disable passkey'}
                      </Button>
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleEnablePasskey()}
                        disabled={passkeyBusy || !pinSet || passkeyAvailable === false}
                      >
                        {passkeyBusy ? (
                          <>
                            <Loader2 size={14} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                            Waiting…
                          </>
                        ) : (
                          'Enable passkey'
                        )}
                      </Button>
                    )}
                  </div>
                </div>
                {passkeyError ? (
                  <p role="alert" className="mt-2 text-xs leading-5 text-danger">
                    {passkeyError}
                  </p>
                ) : null}
              </div>

              {/* Auto-lock */}
              <div className="space-y-4 border-t border-line pt-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium leading-5 text-ink">Lock when app is hidden</p>
                    <p className="mt-0.5 text-xs leading-5 text-muted">
                      Locks as soon as Tralo leaves the foreground. Open drafts are saved first.
                    </p>
                  </div>
                  <Switch
                    checked={settings.security.lockOnHide}
                    onChange={(next) => handleSecurityChange({ lockOnHide: next })}
                    label="Lock when app is hidden"
                  />
                </div>

                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium leading-5 text-ink">Auto-lock after inactivity</p>
                    <p className="mt-0.5 text-xs leading-5 text-muted">Locks after a stretch without typing or tapping.</p>
                  </div>
                  <div className="relative shrink-0">
                    <select
                      aria-label="Auto-lock after inactivity"
                      value={String(settings.security.autoLockMinutes)}
                      onChange={(event) => handleSecurityChange({ autoLockMinutes: Number(event.target.value) })}
                      className="h-10 w-[124px] appearance-none rounded-lg border border-line bg-elevated pl-3 pr-8 text-base text-ink transition-colors hover:border-white/15 focus:border-accent/60 focus:outline-none focus-visible:ring-1 focus-visible:ring-accent sm:h-9 sm:text-sm"
                    >
                      <option value="0">Off</option>
                      <option value="1">1 minute</option>
                      <option value="5">5 minutes</option>
                      <option value="15">15 minutes</option>
                      <option value="30">30 minutes</option>
                    </select>
                    <ChevronDown
                      size={14}
                      strokeWidth={1.5}
                      className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-subtle"
                      aria-hidden="true"
                    />
                  </div>
                </div>

                {!canLock ? (
                  <p className="text-xs leading-5 text-subtle">
                    Auto-lock and the header lock button become active once a PIN, passkey or vault passphrase is
                    configured.
                  </p>
                ) : null}
              </div>
            </div>
          </section>

          {/* ------------------------ Danger zone -------------------- */}
          <section aria-labelledby="settings-danger" className="border-t border-line py-6">
            <div className="flex items-center gap-2">
              <Trash2 size={16} strokeWidth={1.5} className="text-muted" aria-hidden="true" />
              <h3 id="settings-danger" className="text-sm font-semibold tracking-[-0.01em] text-ink">
                Clear all data
              </h3>
            </div>
            <p className="mt-2 text-xs leading-5 text-muted">
              Permanently erase your profile, entries, photos, voice notes, recovery trackers, goals, habits,
              lock settings and encryption keys from this browser. Tralo returns to onboarding. Export a backup
              first.
            </p>
            <Button variant="danger" size="sm" className="mt-3" onClick={() => setClearOpen(true)}>
              <Trash2 size={14} strokeWidth={1.5} aria-hidden="true" />
              Clear all data
            </Button>
          </section>

          {/* --------------------------- About ----------------------- */}
          <section className="border-t border-line pt-5">
            <div className="flex items-start gap-2.5">
              <ShieldCheck size={16} strokeWidth={1.5} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
              <div>
                <p className="text-xs leading-5 text-muted">
                  <span className="font-medium text-ink">Tralo v1.0.0</span> · Local-first. No account, no server,
                  no tracking. Your journal lives in this browser&apos;s storage.
                </p>
                {!standalone ? (
                  <p className="mt-2 flex items-start gap-2 text-xs leading-5 text-subtle">
                    <Smartphone size={14} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span>
                      <span className="text-muted">Install on iPhone:</span> open Tralo in Safari, tap Share, then
                      Add to Home Screen. It launches full-screen and works offline.
                    </span>
                  </p>
                ) : null}
              </div>
            </div>
          </section>
        </div>
      </Sheet>

      <ImportDialog
        pending={pendingImport}
        onClose={closeImport}
        onImported={() => void handleImported()}
      />
      <CloudRestoreDialog
        open={restoreOpen}
        onClose={() => setRestoreOpen(false)}
        onRestored={() => {
          setRestoreOpen(false);
          setVaultForm(null);
          clearVaultFields();
          setPinForm(null);
          clearPinFields();
          setPasskeyError(null);
        }}
      />
      <ConfirmDialog
        open={clearOpen}
        title="Clear all data?"
        eyebrow="Danger zone"
        tone="danger"
        confirmLabel="Clear everything"
        confirmPhrase="DELETE"
        message={
          <>
            <p>
              This wipes every IndexedDB store and clears local and session storage on this device. Your
              profile, entries, media, trackers, goals, habits and security settings will be gone.
            </p>
            <p className="mt-2">
              This cannot be undone. Type <span className="font-mono text-ink">DELETE</span> to confirm.
            </p>
          </>
        }
        onConfirm={handleClearAll}
        onClose={() => setClearOpen(false)}
      />
    </>
  );
}
