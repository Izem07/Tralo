import { useEffect, useId, useState, type ReactNode } from 'react';
import { cn } from '../../lib/utils';
import { Button, Field, inputClass } from './Button';
import { Sheet } from './Sheet';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  eyebrow?: string;
  message: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'default';
  /** When set, the confirm button stays disabled until the user types this exact phrase. */
  confirmPhrase?: string;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
}

export function ConfirmDialog({
  open,
  title,
  eyebrow = 'Confirm',
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'default',
  confirmPhrase,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [phraseText, setPhraseText] = useState('');
  const phraseId = useId();
  const phraseReady = !confirmPhrase || phraseText.trim() === confirmPhrase;

  useEffect(() => {
    if (open) setPhraseText('');
  }, [open, confirmPhrase]);

  const handleConfirm = async () => {
    if (busy || !phraseReady) return;
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={title}
      eyebrow={eyebrow}
      size="sm"
      layer={70}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy} className="sm:min-w-[96px]">
            {cancelLabel}
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger-solid' : 'primary'}
            onClick={() => void handleConfirm()}
            disabled={busy || !phraseReady}
            className="sm:min-w-[120px]"
          >
            {busy ? 'Working…' : confirmLabel}
          </Button>
        </div>
      }
    >
      <div className="text-sm leading-6 text-muted">
        {message}
        {confirmPhrase ? (
          <div className="mt-4">
            <Field label={`Type ${confirmPhrase} to confirm`} htmlFor={phraseId}>
              <input
                id={phraseId}
                type="text"
                value={phraseText}
                onChange={(event) => setPhraseText(event.target.value)}
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                placeholder={confirmPhrase}
                className={cn(inputClass, 'font-mono uppercase tracking-[0.08em] placeholder:text-subtle')}
              />
            </Field>
          </div>
        ) : null}
      </div>
    </Sheet>
  );
}
