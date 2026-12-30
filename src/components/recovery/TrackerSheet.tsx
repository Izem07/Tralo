import { useEffect, useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { TRACKER_CATEGORIES, type RecoveryTracker, type TrackerCategory } from '../../types';
import { formatDateTimeInput, localInputToIso } from '../../lib/dates';
import { useTralo } from '../../store/TraloContext';
import { Button, Field, inputClass, selectClass } from '../ui/Button';
import { Sheet } from '../ui/Sheet';

interface TrackerSheetProps {
  open: boolean;
  tracker: RecoveryTracker | null;
  onClose: () => void;
}

export function TrackerSheet({ open, tracker, onClose }: TrackerSheetProps) {
  const { saveTracker } = useTralo();
  const [name, setName] = useState('');
  const [category, setCategory] = useState<TrackerCategory>('Digital');
  const [startValue, setStartValue] = useState(() => formatDateTimeInput(new Date().toISOString()));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setBusy(false);
    if (tracker) {
      setName(tracker.name);
      setCategory(tracker.category);
      setStartValue(formatDateTimeInput(tracker.startAt));
    } else {
      setName('');
      setCategory('Digital');
      setStartValue(formatDateTimeInput(new Date().toISOString()));
    }
  }, [open, tracker]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Give this tracker a name.');
      return;
    }
    if (trimmed.length > 60) {
      setError('Keep the name under 60 characters.');
      return;
    }
    const iso = localInputToIso(startValue);
    if (!iso) {
      setError('Choose a valid start date and time.');
      return;
    }
    if (new Date(iso).getTime() > Date.now() + 60_000) {
      setError('The start time can’t be in the future.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveTracker({ id: tracker?.id, name: trimmed, category, startAt: iso });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this tracker.');
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={tracker ? 'Edit tracker' : 'Add tracker'}
      eyebrow="Recovery"
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy} className="sm:min-w-[96px]">
            Cancel
          </Button>
          <Button type="submit" form="tracker-form" variant="primary" disabled={busy} className="sm:min-w-[132px]">
            {busy ? (
              <>
                <Loader2 size={15} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                Saving…
              </>
            ) : tracker ? (
              'Save tracker'
            ) : (
              'Add tracker'
            )}
          </Button>
        </div>
      }
    >
      <form id="tracker-form" onSubmit={(event) => void handleSubmit(event)} className="space-y-4" noValidate>
        <Field label="What are you leaving behind?" htmlFor="tracker-name">
          <input
            id="tracker-name"
            type="text"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (error) setError(null);
            }}
            placeholder="e.g. Short-form video & doomscrolling"
            maxLength={60}
            autoComplete="off"
            autoFocus
            className={inputClass}
          />
        </Field>

        <Field label="Category" htmlFor="tracker-category">
          <select
            id="tracker-category"
            value={category}
            onChange={(event) => setCategory(event.target.value as TrackerCategory)}
            className={selectClass}
          >
            {TRACKER_CATEGORIES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </Field>

        <Field
          label={tracker ? 'Clean since' : 'Start of this streak'}
          htmlFor="tracker-start"
          hint={
            tracker
              ? 'Adjusting this shifts the timer from that moment. Your slip history is kept.'
              : 'Your live counter starts from this moment. You can backdate it if the streak began earlier.'
          }
        >
          <input
            id="tracker-start"
            type="datetime-local"
            value={startValue}
            max={formatDateTimeInput(new Date().toISOString())}
            onChange={(event) => setStartValue(event.target.value)}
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
