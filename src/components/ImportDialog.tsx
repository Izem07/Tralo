import { useEffect, useState } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import type { BackupFile } from '../types';
import type { BackupSummary } from '../lib/export';
import { formatDateMedium, formatTime } from '../lib/dates';
import { useTralo } from '../store/TraloContext';
import { cn } from '../lib/utils';
import { Button, Field, inputClass } from './ui/Button';
import { Sheet } from './ui/Sheet';

export interface PendingImport {
  filename: string;
  backup: BackupFile;
  summary: BackupSummary;
}

interface ImportDialogProps {
  pending: PendingImport | null;
  onClose: () => void;
  onImported: () => void;
}

type ImportMode = 'merge' | 'replace';

export function ImportDialog({ pending, onClose, onImported }: ImportDialogProps) {
  const { importBackup, settings } = useTralo();
  const [mode, setMode] = useState<ImportMode>('merge');
  const [passphrase, setPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!pending) return;
    setMode('merge');
    setPassphrase('');
    setShowPassphrase(false);
    setError(null);
    setBusy(false);
  }, [pending]);

  const summary = pending?.summary;
  const needsPassphrase = Boolean(summary?.encrypted);
  const currentVaultOn = settings.vault.enabled;

  const handleImport = async () => {
    if (!pending || busy) return;
    if (needsPassphrase && !passphrase) {
      setError('Enter the passphrase for this backup.');
      return;
    }
    setBusy(true);
    setError(null);
    const result = await importBackup(pending.backup, mode, passphrase);
    if (result.ok) {
      setPassphrase('');
      onImported();
    } else {
      setError(result.error ?? 'The backup could not be imported.');
      setBusy(false);
    }
  };

  const exportedDate = summary ? new Date(summary.exportedAt) : null;

  return (
    <Sheet
      open={pending !== null}
      onClose={() => {
        if (!busy) onClose();
      }}
      title="Import backup"
      eyebrow={pending ? pending.filename : 'Backup'}
      size="md"
      layer={70}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy} className="sm:min-w-[96px]">
            Cancel
          </Button>
          <Button
            variant={mode === 'replace' ? 'danger-solid' : 'primary'}
            onClick={() => void handleImport()}
            disabled={busy || (needsPassphrase && !passphrase)}
            className="sm:min-w-[156px]"
          >
            {busy ? (
              <>
                <Loader2 size={15} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                Importing…
              </>
            ) : mode === 'replace' ? (
              'Replace everything'
            ) : (
              'Merge backup'
            )}
          </Button>
        </div>
      }
    >
      {pending && summary && exportedDate ? (
        <div className="space-y-5">
          {/* Summary */}
          <div className="border-y border-line py-3">
            <p className="font-mono text-[11px] leading-5 text-muted">
              Exported {formatDateMedium(exportedDate)} · {formatTime(exportedDate)}
            </p>
            {summary.profileName ? (
              <p className="mt-1.5 text-sm leading-6 text-ink">
                Profile: <span className="font-medium">{summary.profileName}</span>
              </p>
            ) : null}
            <p className="mt-1 text-sm leading-6 text-ink">
              <span className="font-mono">{summary.entries}</span> entries ·{' '}
              <span className="font-mono">{summary.trackers}</span> trackers ·{' '}
              <span className="font-mono">{summary.goals}</span> goals ·{' '}
              <span className="font-mono">{summary.habits}</span> habits ·{' '}
              <span className="font-mono">{summary.media}</span> media {summary.media === 1 ? 'file' : 'files'}
            </p>
            <p className="mt-1 text-xs leading-5 text-subtle">
              {summary.encrypted
                ? 'This backup contains encrypted content and needs its passphrase to be read.'
                : 'This backup is not encrypted.'}
            </p>
          </div>

          {/* Mode */}
          <div>
            <p className="mb-2 text-xs font-medium text-muted">How should Tralo import it?</p>
            <div className="space-y-2" role="radiogroup" aria-label="Import mode">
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
                  <span className="block text-sm font-medium leading-5 text-ink">Merge with my journal</span>
                  <span className="mt-0.5 block text-xs leading-5 text-muted">
                    Keep what is on this device and add the backup. Records with the same ID are replaced by the
                    backup&apos;s version; habit history is combined.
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
                  <span className="block text-sm leading-5 text-ink">
                    <span className="font-medium">Replace everything</span>
                  </span>
                  <span className="mt-0.5 block text-xs leading-5 text-muted">
                    Overwrite this device with the backup. Entries, trackers, goals, habits, media, PIN and vault
                    settings are restored from the backup; passkeys stay device-bound and are not imported.
                  </span>
                </span>
              </button>
            </div>
          </div>

          {mode === 'replace' ? (
            <p className="rounded-lg border border-danger/25 bg-danger/10 px-3 py-2 text-xs leading-5 text-danger">
              Your current data and lock settings will be replaced. This cannot be undone unless you have exported a
              backup first.
            </p>
          ) : null}

          {mode === 'merge' && summary.vaultEnabled && !currentVaultOn ? (
            <p className="rounded-lg border border-line bg-canvas px-3 py-2 text-xs leading-5 text-muted">
              Encryption is currently off on this device. Merging this encrypted backup turns encryption on for
              every entry, using the backup&apos;s passphrase.
            </p>
          ) : null}

          {/* Passphrase */}
          {needsPassphrase ? (
            <Field
              label="Backup passphrase"
              htmlFor="import-passphrase"
              hint={
                summary.vaultEnabled
                  ? 'Enter the passphrase that was set on the device that created this backup.'
                  : 'This backup contains encrypted media and needs its passphrase.'
              }
            >
              <div className="relative">
                <input
                  id="import-passphrase"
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
                  placeholder="Backup passphrase"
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
          ) : null}

          {error ? (
            <p role="alert" className="rounded-lg border border-danger/25 bg-danger/10 px-3 py-2 text-xs leading-5 text-danger">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </Sheet>
  );
}
