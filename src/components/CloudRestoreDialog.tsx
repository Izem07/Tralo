import { useEffect, useState } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { useTralo } from '../store/TraloContext';
import { cn } from '../lib/utils';
import { Button, Field, inputClass } from './ui/Button';
import { Sheet } from './ui/Sheet';

type RestoreMode = 'merge' | 'replace';

interface CloudRestoreDialogProps {
  open: boolean;
  onClose: () => void;
  onRestored: () => void;
}

export function CloudRestoreDialog({ open, onClose, onRestored }: CloudRestoreDialogProps) {
  const { restoreCloudBackup, syncAccount, settings } = useTralo();
  const [mode, setMode] = useState<RestoreMode>('merge');
  const [passphrase, setPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMode('merge');
    setPassphrase('');
    setShowPassphrase(false);
    setError(null);
    setBusy(false);
  }, [open]);

  const handleRestore = async () => {
    if (busy) return;
    if (!passphrase) {
      setError('Enter the Vault passphrase for this cloud backup.');
      return;
    }
    setBusy(true);
    setError(null);
    const result = await restoreCloudBackup(passphrase, mode);
    if (result.ok) {
      setPassphrase('');
      onRestored();
    } else {
      setError(result.error ?? 'The cloud backup could not be restored.');
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title="Restore from cloud"
      eyebrow={syncAccount ? syncAccount.email : 'Encrypted backup'}
      size="md"
      layer={70}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy} className="sm:min-w-[96px]">
            Cancel
          </Button>
          <Button
            variant={mode === 'replace' ? 'danger-solid' : 'primary'}
            onClick={() => void handleRestore()}
            disabled={busy || !passphrase}
            className="sm:min-w-[176px]"
          >
            {busy ? (
              <>
                <Loader2 size={15} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                Restoring…
              </>
            ) : mode === 'replace' ? (
              'Replace with cloud backup'
            ) : (
              'Merge cloud backup'
            )}
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        <p className="text-sm leading-6 text-muted">
          Tralo downloads the encrypted snapshot from Base44 and decrypts it on this device with your Vault
          passphrase. Nothing is changed until decryption succeeds.
        </p>

        <div>
          <p className="mb-2 text-xs font-medium text-muted">How should Tralo restore it?</p>
          <div className="space-y-2" role="radiogroup" aria-label="Restore mode">
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'merge'}
              onClick={() => {
                setMode('merge');
                if (error) setError(null);
              }}
              className={cn(
                'tap flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.99]',
                mode === 'merge' ? 'border-accent/60 bg-accent/5' : 'border-line bg-elevated hover:border-white/15',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                  mode === 'merge' ? 'border-accent' : 'border-line-strong',
                )}
              >
                {mode === 'merge' ? <span className="h-2 w-2 rounded-full bg-accent" /> : null}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium leading-5 text-ink">Merge with this device</span>
                <span className="mt-0.5 block text-xs leading-5 text-muted">
                  Keep what is on this device and add the cloud backup. Records with the same ID are replaced by the
                  cloud version; habit history is combined.
                </span>
              </span>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={mode === 'replace'}
              onClick={() => {
                setMode('replace');
                if (error) setError(null);
              }}
              className={cn(
                'tap flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.99]',
                mode === 'replace' ? 'border-accent/60 bg-accent/5' : 'border-line bg-elevated hover:border-white/15',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                  mode === 'replace' ? 'border-accent' : 'border-line-strong',
                )}
              >
                {mode === 'replace' ? <span className="h-2 w-2 rounded-full bg-accent" /> : null}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium leading-5 text-ink">Replace everything</span>
                <span className="mt-0.5 block text-xs leading-5 text-muted">
                  Overwrite this device with the cloud backup. Entries, trackers, goals, habits, media, profile, PIN
                  and vault settings come from the backup; passkeys stay device-bound and are not imported.
                </span>
              </span>
            </button>
          </div>
        </div>

        {mode === 'replace' ? (
          <p className="rounded-lg border border-danger/25 bg-danger/10 px-3 py-2 text-xs leading-5 text-danger">
            Your current data and lock settings on this device will be replaced. This cannot be undone unless you
            have exported a backup first.
          </p>
        ) : null}

        {mode === 'merge' && !settings.vault.enabled ? (
          <p className="rounded-lg border border-line bg-canvas px-3 py-2 text-xs leading-5 text-muted">
            Encryption is currently off on this device. Merging this encrypted cloud backup turns encryption on for
            every entry, using the cloud backup&apos;s Vault passphrase.
          </p>
        ) : null}

        <Field
          label="Vault passphrase"
          htmlFor="cloud-restore-passphrase"
          hint="Enter the Vault passphrase that was used on the device that uploaded this backup. It is never sent to Base44."
        >
          <div className="relative">
            <input
              id="cloud-restore-passphrase"
              type={showPassphrase ? 'text' : 'password'}
              value={passphrase}
              onChange={(event) => {
                setPassphrase(event.target.value);
                if (error) setError(null);
              }}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="Vault passphrase"
              className={cn(inputClass, 'pr-11')}
            />
            <button
              type="button"
              aria-label={showPassphrase ? 'Hide passphrase' : 'Show passphrase'}
              onClick={() => setShowPassphrase((value) => !value)}
              className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
            >
              {showPassphrase ? (
                <EyeOff size={17} strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <Eye size={17} strokeWidth={1.5} aria-hidden="true" />
              )}
            </button>
          </div>
        </Field>

        {error ? (
          <p role="alert" className="rounded-lg border border-danger/25 bg-danger/10 px-3 py-2 text-xs leading-5 text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}
