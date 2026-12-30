import { useEffect, useRef, useState } from 'react';
import { Check, Pencil, Plus, Target, Trash2 } from 'lucide-react';
import { useTralo } from '../../store/TraloContext';
import type { Goal, Habit, Priority } from '../../types';
import {
  addDaysToKey,
  formatCountdown,
  formatDateMedium,
  fromDateKey,
} from '../../lib/dates';
import { cn } from '../../lib/utils';
import { Button, IconButton } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { GoalSheet } from './GoalSheet';
import { HabitSheet } from './HabitSheet';

const PRIORITY_STYLE: Record<Priority, { dot: string; text: string }> = {
  High: { dot: 'bg-danger', text: 'text-danger' },
  Medium: { dot: 'bg-muted', text: 'text-muted' },
  Low: { dot: 'bg-subtle', text: 'text-subtle' },
};

function habitStreak(completions: string[], todayKey: string): number {
  const done = new Set(completions);
  let cursor = done.has(todayKey) ? todayKey : addDaysToKey(todayKey, -1);
  let count = 0;
  while (done.has(cursor)) {
    count += 1;
    cursor = addDaysToKey(cursor, -1);
  }
  return count;
}

function GoalRow({
  goal,
  todayKey,
  onEdit,
  onDelete,
  onCommitProgress,
}: {
  goal: Goal;
  todayKey: string;
  onEdit: (goal: Goal) => void;
  onDelete: (goal: Goal) => void;
  onCommitProgress: (id: string, progress: number) => void;
}) {
  const [value, setValue] = useState(goal.progress);
  const lastCommittedRef = useRef(goal.progress);

  useEffect(() => {
    setValue(goal.progress);
    lastCommittedRef.current = goal.progress;
  }, [goal.progress]);

  const commit = () => {
    if (value === lastCommittedRef.current) return;
    lastCommittedRef.current = value;
    onCommitProgress(goal.id, value);
  };

  const countdown = formatCountdown(goal.targetDate, todayKey);
  const priority = PRIORITY_STYLE[goal.priority];

  return (
    <li className="border-b border-line py-5 last:border-b-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words text-[15px] font-semibold leading-6 tracking-[-0.01em] text-ink sm:text-base">
            {goal.title}
          </h3>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] leading-5">
            <span className={cn('inline-flex items-center gap-1.5 font-medium', priority.text)}>
              <span aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-full', priority.dot)} />
              {goal.priority} priority
            </span>
            <span aria-hidden="true" className="text-subtle">
              ·
            </span>
            <span
              className={cn(
                'font-mono',
                countdown.tone === 'overdue'
                  ? 'text-danger'
                  : countdown.tone === 'soon'
                    ? 'text-ink'
                    : 'text-muted',
              )}
            >
              {countdown.text}
            </span>
            <span aria-hidden="true" className="text-subtle">
              ·
            </span>
            <span className="font-mono text-subtle">{formatDateMedium(fromDateKey(goal.targetDate))}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <IconButton size="sm" label={`Edit ${goal.title}`} onClick={() => onEdit(goal)}>
            <Pencil size={15} strokeWidth={1.5} />
          </IconButton>
          <IconButton size="sm" label={`Delete ${goal.title}`} tone="danger" onClick={() => onDelete(goal)}>
            <Trash2 size={15} strokeWidth={1.5} />
          </IconButton>
        </div>
      </div>

      {goal.notes.trim() ? (
        <p className="mt-2 line-clamp-2 whitespace-pre-line text-sm leading-6 text-muted">{goal.notes}</p>
      ) : null}

      <div className="mt-3">
        <div className="flex items-center justify-between gap-3">
          <label
            htmlFor={`goal-progress-${goal.id}`}
            className="text-[11px] font-medium uppercase tracking-[0.08em] text-subtle"
          >
            Progress
          </label>
          <span className="font-mono text-xs tabular-nums text-ink">{value}%</span>
        </div>
        <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-elevated" aria-hidden="true">
          <div
            className="h-full rounded-full bg-accent transition-[width] duration-150 ease-out"
            style={{ width: `${value}%` }}
          />
        </div>
        <input
          id={`goal-progress-${goal.id}`}
          type="range"
          min={0}
          max={100}
          step={1}
          value={value}
          onChange={(event) => setValue(Number(event.target.value))}
          onPointerUp={commit}
          onTouchEnd={commit}
          onKeyUp={commit}
          onBlur={commit}
          aria-valuetext={`${value} percent`}
          className="mt-3 w-full"
        />
      </div>
    </li>
  );
}

export function GoalsView() {
  const {
    goals,
    habits,
    todayKey,
    updateGoalProgress,
    deleteGoal,
    deleteHabit,
    toggleHabit,
    showToast,
  } = useTralo();

  const [goalSheetOpen, setGoalSheetOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<Goal | null>(null);
  const [habitSheetOpen, setHabitSheetOpen] = useState(false);
  const [editingHabit, setEditingHabit] = useState<Habit | null>(null);
  const [deleteGoalTarget, setDeleteGoalTarget] = useState<Goal | null>(null);
  const [deleteHabitTarget, setDeleteHabitTarget] = useState<Habit | null>(null);

  const doneToday = habits.filter((habit) => habit.completions.includes(todayKey)).length;
  const habitPct = habits.length > 0 ? Math.round((doneToday / habits.length) * 100) : 0;

  const openAddGoal = () => {
    setEditingGoal(null);
    setGoalSheetOpen(true);
  };

  const openEditGoal = (goal: Goal) => {
    setEditingGoal(goal);
    setGoalSheetOpen(true);
  };

  const openAddHabit = () => {
    setEditingHabit(null);
    setHabitSheetOpen(true);
  };

  const openEditHabit = (habit: Habit) => {
    setEditingHabit(habit);
    setHabitSheetOpen(true);
  };

  const commitProgress = (id: string, progress: number) => {
    void updateGoalProgress(id, progress).catch(() => {
      showToast('Could not save that progress. Try again.', 'danger');
    });
  };

  const confirmDeleteGoal = async () => {
    if (!deleteGoalTarget) return;
    try {
      await deleteGoal(deleteGoalTarget.id);
      setDeleteGoalTarget(null);
    } catch {
      showToast('Could not delete that goal. Try again.', 'danger');
    }
  };

  const confirmDeleteHabit = async () => {
    if (!deleteHabitTarget) return;
    try {
      await deleteHabit(deleteHabitTarget.id);
      setDeleteHabitTarget(null);
    } catch {
      showToast('Could not delete that habit. Try again.', 'danger');
    }
  };

  return (
    <div className="pt-5">
      <p className="eyebrow">Targets and routines</p>
      <h1 className="mt-1 text-2xl font-bold tracking-[-0.02em] text-ink">Goals &amp; Habits</h1>
      <p className="mt-2 max-w-lg text-sm leading-6 text-muted">
        Deadlines for the bigger arcs. A daily checklist for the small things that get you there.
      </p>

      {/* Goals */}
      <section aria-labelledby="goals-heading" className="mt-7">
        <div className="flex items-end justify-between gap-3 border-b border-line pb-3">
          <div>
            <p className="eyebrow">Longer arcs</p>
            <h2 id="goals-heading" className="mt-1 text-lg font-semibold tracking-[-0.02em] text-ink">
              Goals
            </h2>
          </div>
          {goals.length > 0 ? (
            <Button variant="secondary" size="sm" onClick={openAddGoal}>
              <Plus size={14} strokeWidth={1.5} aria-hidden="true" />
              Add goal
            </Button>
          ) : null}
        </div>

        {goals.length === 0 ? (
          <div className="border-b border-line py-8">
            <Target size={20} strokeWidth={1.5} className="text-subtle" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-ink">No goals yet</p>
            <p className="mt-1 max-w-md text-sm leading-6 text-muted">
              Give a goal a date, a priority and a progress bar you can nudge forward each week.
            </p>
            <Button variant="primary" size="md" className="mt-4" onClick={openAddGoal}>
              <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
              Create Goal
            </Button>
          </div>
        ) : (
          <ul>
            {goals.map((goal) => (
              <GoalRow
                key={goal.id}
                goal={goal}
                todayKey={todayKey}
                onEdit={openEditGoal}
                onDelete={setDeleteGoalTarget}
                onCommitProgress={commitProgress}
              />
            ))}
          </ul>
        )}
      </section>

      {/* Habits */}
      <section aria-labelledby="habits-heading" className="mt-8">
        <div className="flex items-end justify-between gap-3 border-b border-line pb-3">
          <div>
            <p className="eyebrow">Today only</p>
            <h2 id="habits-heading" className="mt-1 text-lg font-semibold tracking-[-0.02em] text-ink">
              Daily habits
            </h2>
          </div>
          {habits.length > 0 ? (
            <Button variant="secondary" size="sm" onClick={openAddHabit}>
              <Plus size={14} strokeWidth={1.5} aria-hidden="true" />
              Add habit
            </Button>
          ) : null}
        </div>

        {habits.length === 0 ? (
          <div className="border-b border-line py-8">
            <p className="text-sm font-medium text-ink">No daily habits yet</p>
            <p className="mt-1 max-w-md text-sm leading-6 text-muted">
              Add a small action you can repeat. The checklist starts fresh at midnight, and your history is kept
              for the Overview heatmap.
            </p>
            <Button variant="primary" size="md" className="mt-4" onClick={openAddHabit}>
              <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
              Add Habit
            </Button>
          </div>
        ) : (
          <>
            <div className="mt-4">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-sm text-muted">
                  <span className="font-mono text-ink">{doneToday}</span> of{' '}
                  <span className="font-mono text-ink">{habits.length}</span> completed today
                </p>
                <p className="font-mono text-[11px] text-muted">{habitPct}%</p>
              </div>
              <div
                className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-elevated"
                role="progressbar"
                aria-label="Daily habits completed today"
                aria-valuemin={0}
                aria-valuemax={habits.length}
                aria-valuenow={doneToday}
              >
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-300 ease-out"
                  style={{ width: `${habitPct}%` }}
                />
              </div>
              <p className="mt-2 text-[11px] leading-5 text-subtle">
                Resets at midnight local time. Completion history stays saved.
              </p>
            </div>

            <ul className="mt-4 border-t border-line">
              {habits.map((habit) => {
                const done = habit.completions.includes(todayKey);
                const streak = habitStreak(habit.completions, todayKey);
                return (
                  <li key={habit.id} className="flex items-center gap-2.5 border-b border-line py-3 last:border-b-0">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={done}
                      aria-label={`${done ? 'Mark as not done' : 'Mark as done'}: ${habit.title}`}
                      onClick={() => void toggleHabit(habit.id)}
                      className={cn(
                        'tap flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.95]',
                        done
                          ? 'border-accent bg-accent text-canvas'
                          : 'border-line-strong bg-surface text-transparent hover:border-white/30',
                      )}
                    >
                      <Check size={15} strokeWidth={2.25} aria-hidden="true" />
                    </button>
                    <span
                      className={cn(
                        'min-w-0 flex-1 break-words text-sm leading-6 sm:text-[15px]',
                        done ? 'text-muted' : 'text-ink',
                      )}
                    >
                      {habit.title}
                    </span>
                    {streak > 0 ? (
                      <span
                        className="shrink-0 font-mono text-[10px] tabular-nums text-subtle"
                        title={`${streak} day${streak === 1 ? '' : 's'} in a row`}
                      >
                        {streak}d
                      </span>
                    ) : null}
                    <IconButton size="sm" label={`Edit ${habit.title}`} onClick={() => openEditHabit(habit)}>
                      <Pencil size={14} strokeWidth={1.5} />
                    </IconButton>
                    <IconButton
                      size="sm"
                      label={`Delete ${habit.title}`}
                      tone="danger"
                      onClick={() => setDeleteHabitTarget(habit)}
                    >
                      <Trash2 size={14} strokeWidth={1.5} />
                    </IconButton>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      <GoalSheet
        open={goalSheetOpen}
        goal={editingGoal}
        onClose={() => {
          setGoalSheetOpen(false);
          setEditingGoal(null);
        }}
      />
      <HabitSheet
        open={habitSheetOpen}
        habit={editingHabit}
        onClose={() => {
          setHabitSheetOpen(false);
          setEditingHabit(null);
        }}
      />
      <ConfirmDialog
        open={deleteGoalTarget !== null}
        title="Delete this goal?"
        eyebrow="Goals"
        tone="danger"
        message={
          deleteGoalTarget
            ? `“${deleteGoalTarget.title}” and its progress will be removed from this device.`
            : ''
        }
        confirmLabel="Delete goal"
        onConfirm={confirmDeleteGoal}
        onClose={() => setDeleteGoalTarget(null)}
      />
      <ConfirmDialog
        open={deleteHabitTarget !== null}
        title="Delete this habit?"
        eyebrow="Daily habits"
        tone="danger"
        message={
          deleteHabitTarget
            ? `“${deleteHabitTarget.title}” and its completion history will be removed.`
            : ''
        }
        confirmLabel="Delete habit"
        onConfirm={confirmDeleteHabit}
        onClose={() => setDeleteHabitTarget(null)}
      />
    </div>
  );
}
