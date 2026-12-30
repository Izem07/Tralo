import { useEffect, useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { PRIORITIES, type Goal, type Priority } from '../../types';
import { addDays, formatCountdown, fromDateKey, isValidDateKey, toDateKey } from '../../lib/dates';
import { useTralo } from '../../store/TraloContext';
import { cn } from '../../lib/utils';
import { Button, Field, inputClass } from '../ui/Button';
import { Sheet } from '../ui/Sheet';

interface GoalSheetProps {
  open: boolean;
  goal: Goal | null;
  onClose: () => void;
}

export function GoalSheet({ open, goal, onClose }: GoalSheetProps) {
  const { saveGoal, todayKey } = useTralo();
  const [title, setTitle] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [targetTouched, setTargetTouched] = useState(false);
  const [priority, setPriority] = useState<Priority>('Medium');
  const [progress, setProgress] = useState(0);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setBusy(false);
    setTargetTouched(false);
    if (goal) {
      setTitle(goal.title);
      setTargetDate(goal.targetDate);
      setPriority(goal.priority);
      setProgress(goal.progress);
      setNotes(goal.notes);
    } else {
      const today = fromDateKey(todayKey);
      setTitle('');
      setTargetDate(toDateKey(addDays(today, 30)));
      setPriority('Medium');
      setProgress(0);
      setNotes('');
    }
  }, [open, goal, todayKey]);

  const countdown = isValidDateKey(targetDate) ? formatCountdown(targetDate, todayKey) : null;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const trimmed = title.trim();
    if (!trimmed) {
      setError('Give this goal a short, clear name.');
      return;
    }
    if (trimmed.length > 100) {
      setError('Keep the goal under 100 characters.');
      return;
    }
    if (!isValidDateKey(targetDate)) {
      setError('Choose a valid target date.');
      return;
    }
    const dateInPast = targetDate < todayKey;
    if (dateInPast && (!goal || targetDate !== goal.targetDate)) {
      setError('Choose today or a future date for the target.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveGoal({ id: goal?.id, title: trimmed, targetDate, priority, progress, notes });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this goal.');
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={goal ? 'Edit goal' : 'Add goal'}
      eyebrow="Goals"
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy} className="sm:min-w-[96px]">
            Cancel
          </Button>
          <Button type="submit" form="goal-form" variant="primary" disabled={busy} className="sm:min-w-[124px]">
            {busy ? (
              <>
                <Loader2 size={15} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                Saving…
              </>
            ) : goal ? (
              'Save goal'
            ) : (
              'Add goal'
            )}
          </Button>
        </div>
      }
    >
      <form id="goal-form" onSubmit={(event) => void handleSubmit(event)} className="space-y-4" noValidate>
        <Field label="Goal" htmlFor="goal-title">
          <input
            id="goal-title"
            type="text"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              if (error) setError(null);
            }}
            placeholder="e.g. Run a 5K under 25 minutes"
            maxLength={100}
            autoComplete="off"
            autoFocus
            className={inputClass}
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Target date"
            htmlFor="goal-date"
            hint={countdown && (!targetTouched || countdown.tone !== 'overdue') ? countdown.text : undefined}
          >
            <input
              id="goal-date"
              type="date"
              value={targetDate}
              min={goal ? undefined : todayKey}
              onChange={(event) => {
                setTargetDate(event.target.value);
                setTargetTouched(true);
                if (error) setError(null);
              }}
              className={inputClass}
            />
          </Field>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-muted">Priority</span>
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Priority">
              {PRIORITIES.map((item) => {
                const selected = priority === item;
                return (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setPriority(item)}
                    className={cn(
                      'tap h-[42px] select-none rounded-lg border text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]',
                      selected
                        ? 'border-accent/60 bg-accent/10 text-accent'
                        : 'border-line bg-elevated text-muted hover:border-white/15 hover:text-ink',
                    )}
                  >
                    {item}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="goal-progress" className="text-xs font-medium text-muted">
              Progress
            </label>
            <span className="font-mono text-xs tabular-nums text-ink">{progress}%</span>
          </div>
          <input
            id="goal-progress"
            type="range"
            min={0}
            max={100}
            step={1}
            value={progress}
            onChange={(event) => setProgress(Number(event.target.value))}
            aria-valuetext={`${progress} percent`}
            className="mt-3 w-full"
          />
        </div>

        <Field label="Notes (optional)" htmlFor="goal-notes" hint="Encrypted when your vault is on.">
          <textarea
            id="goal-notes"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={3}
            maxLength={1000}
            placeholder="What will make this happen? What will you protect time for?"
            className={`${inputClass} min-h-[88px] resize-y leading-6`}
          />
        </Field>

        {error ? (
          <p role="alert" className="text-xs leading-5 text-danger">
            {error}
          </p>
        ) : null}
      </form>
    </Sheet>
  );
}
