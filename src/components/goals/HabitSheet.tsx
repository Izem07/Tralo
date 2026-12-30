import { useEffect, useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import type { Habit } from '../../types';
import { useTralo } from '../../store/TraloContext';
import { Button, Field, inputClass } from '../ui/Button';
import { Sheet } from '../ui/Sheet';

interface HabitSheetProps {
  open: boolean;
  habit: Habit | null;
  onClose: () => void;
}

export function HabitSheet({ open, habit, onClose }: HabitSheetProps) {
  const { saveHabit } = useTralo();
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setBusy(false);
    setTitle(habit ? habit.title : '');
  }, [open, habit]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const trimmed = title.trim();
    if (!trimmed) {
      setError('Name the habit you want to repeat.');
      return;
    }
    if (trimmed.length > 80) {
      setError('Keep the habit under 80 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveHabit({ id: habit?.id, title: trimmed });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this habit.');
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={habit ? 'Edit habit' : 'Add daily habit'}
      eyebrow="Daily habits"
      size="sm"
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy} className="sm:min-w-[96px]">
            Cancel
          </Button>
          <Button type="submit" form="habit-form" variant="primary" disabled={busy} className="sm:min-w-[124px]">
            {busy ? (
              <>
                <Loader2 size={15} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                Saving…
              </>
            ) : habit ? (
              'Save habit'
            ) : (
              'Add habit'
            )}
          </Button>
        </div>
      }
    >
      <form id="habit-form" onSubmit={(event) => void handleSubmit(event)} className="space-y-4" noValidate>
        <Field
          label="Habit"
          htmlFor="habit-title"
          hint="Keep it small enough to do on a bad day, and specific enough to check off."
        >
          <input
            id="habit-title"
            type="text"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              if (error) setError(null);
            }}
            placeholder="e.g. Ten minutes of fresh air"
            maxLength={80}
            autoComplete="off"
            autoFocus
            className={inputClass}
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
