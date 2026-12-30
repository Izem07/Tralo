import { useEffect, useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import type { RecoveryTracker } from '../../types';
import { formatDurationShort } from '../../lib/dates';
import { useNow } from '../../lib/hooks';
import { currentStreakMs } from '../../lib/recovery';
import { useTralo } from '../../store/TraloContext';
import { Button, Chip, Field, inputClass } from '../ui/Button';
import { Sheet } from '../ui/Sheet';

const TRIGGER_CHIPS = ['Stress', 'Boredom', 'Late night', 'Loneliness', 'Conflict', 'Celebration'];

function triggerLine(label: string): string {
  return `Trigger: ${label}`;
}

interface SlipSheetProps {
  open: boolean;
  tracker: RecoveryTracker | null;
  onClose: () => void;
}

export function SlipSheet({ open, tracker, onClose }: SlipSheetProps) {
  const { logSlip } = useTralo();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const now = useNow(1000, open && tracker !== null);

  useEffect(() => {
    if (!open) return;
    setNote('');
    setError(null);
    setBusy(false);
  }, [open, tracker?.id]);

  const hasChip = (label: string) =>
    note.split('\n').some((line) => line.trim().toLowerCase() === triggerLine(label).toLowerCase());

  const toggleChip = (label: string) => {
    const line = triggerLine(label);
    setNote((previous) => {
      const lines = previous.split('\n');
      const index = lines.findIndex((item) => item.trim().toLowerCase() === line.toLowerCase());
      if (index >= 0) return lines.filter((_, lineIndex) => lineIndex !== index).join('\n').replace(/^\n+/, '');
      return previous.trim() ? `${line}\n${previous}` : `${line}\n`;
    });
    if (error) setError(null);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!tracker || busy) return;
    setBusy(true);
    setError(null);
    try {
      const slip = await logSlip(tracker.id, note);
      if (!slip) {
        setError('That tracker is no longer available.');
        setBusy(false);
        return;
      }
      setNote('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record this slip. Try again.');
      setBusy(false);
    }
  };

  const streakLabel = tracker ? formatDurationShort(currentStreakMs(tracker, now)) : '0m';

  return (
    <Sheet
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title="Record a slip"
      eyebrow={tracker ? tracker.name : 'Recovery'}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy} className="sm:min-w-[96px]">
            Cancel
          </Button>
          <Button
            type="submit"
            form="slip-form"
            variant="danger-solid"
            disabled={busy || !tracker}
            className="sm:min-w-[172px]"
          >
            {busy ? (
              <>
                <Loader2 size={15} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                Resetting…
              </>
            ) : (
              'Log slip & reset timer'
            )}
          </Button>
        </div>
      }
    >
      <form id="slip-form" onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
        <p className="text-sm leading-6 text-muted">
          Your timer resets to now. The streak you just had stays in your slip history, and Tralo writes a
          linked entry in your <span className="text-ink">Recovery</span> notebook so the moment is not lost.
        </p>

        <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-canvas px-3 py-2.5">
          <span className="text-xs text-muted">Current streak</span>
          <span className="font-mono text-sm text-ink">{streakLabel}</span>
        </div>

        <div>
          <p className="mb-2 text-xs font-medium text-muted">What was happening right before? (optional)</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Quick trigger tags">
            {TRIGGER_CHIPS.map((label) => (
              <Chip key={label} selected={hasChip(label)} onClick={() => toggleChip(label)}>
                {label}
              </Chip>
            ))}
          </div>
        </div>

        <Field
          label="Trigger note"
          htmlFor="slip-note"
          hint="A sentence is enough. It is saved with the slip and the linked entry, and encrypted when your vault is on."
        >
          <textarea
            id="slip-note"
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
              if (error) setError(null);
            }}
            rows={4}
            maxLength={1000}
            placeholder="What happened just before? What were you feeling or needing?"
            className={`${inputClass} min-h-[110px] resize-y leading-6`}
          />
        </Field>

        {error ? (
          <p role="alert" className="text-xs leading-5 text-danger">
            {error}
          </p>
        ) : null}

        <p className="text-xs leading-5 text-subtle">
          A slip is information, not a verdict. Logging it honestly is the opposite of hiding.
        </p>
      </form>
    </Sheet>
  );
}
