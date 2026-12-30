import { useState } from 'react';
import { ArrowUpRight, ChevronDown, Flame, History, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useTralo } from '../../store/TraloContext';
import { MILESTONES, type RecoveryTracker } from '../../types';
import { formatDateMedium, formatDurationShort, formatTime, pad2, splitDuration } from '../../lib/dates';
import { useNow } from '../../lib/hooks';
import {
  MILESTONE_COUNT,
  currentStreakMs,
  milestoneInfo,
  streakStartMs,
} from '../../lib/recovery';
import { cn } from '../../lib/utils';
import { Button, IconButton } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { SlipSheet } from './SlipSheet';
import { TrackerSheet } from './TrackerSheet';

export function RecoveryView() {
  const { trackers, entries, openEditor, deleteTracker, showToast } = useTralo();
  const now = useNow(1000);
  const [trackerSheetOpen, setTrackerSheetOpen] = useState(false);
  const [editingTracker, setEditingTracker] = useState<RecoveryTracker | null>(null);
  const [slipTracker, setSlipTracker] = useState<RecoveryTracker | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RecoveryTracker | null>(null);
  const [historyOpen, setHistoryOpen] = useState<Record<string, boolean>>({});

  const openAddTracker = () => {
    setEditingTracker(null);
    setTrackerSheetOpen(true);
  };

  const openEditTracker = (tracker: RecoveryTracker) => {
    setEditingTracker(tracker);
    setTrackerSheetOpen(true);
  };

  const toggleHistory = (id: string) => {
    setHistoryOpen((previous) => ({ ...previous, [id]: !previous[id] }));
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteTracker(deleteTarget.id);
      setDeleteTarget(null);
    } catch {
      showToast('Could not delete that tracker. Try again.', 'danger');
    }
  };

  return (
    <div className="pt-5">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="eyebrow">One day at a time</p>
          <h1 className="mt-1 text-2xl font-bold tracking-[-0.02em] text-ink">Recovery</h1>
        </div>
        {trackers.length > 0 ? (
          <Button variant="primary" size="sm" className="h-9" onClick={openAddTracker}>
            <Plus size={15} strokeWidth={1.5} aria-hidden="true" />
            Add tracker
          </Button>
        ) : null}
      </div>
      <p className="mt-2 max-w-lg text-sm leading-6 text-muted">
        Live counters since your last slip. A reset is data, not a verdict.
      </p>

      {trackers.length === 0 ? (
        <div className="mt-8 border-t border-line pt-8">
          <Flame size={22} strokeWidth={1.5} className="text-subtle" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-semibold tracking-[-0.02em] text-ink">Nothing to outrun yet</h2>
          <p className="mt-1 max-w-md text-sm leading-6 text-muted">
            Add the habit or substance you are stepping away from. Tralo keeps a live counter, milestone
            progress and an honest slip history.
          </p>
          <Button variant="primary" size="md" className="mt-4" onClick={openAddTracker}>
            <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
            Add Tracker
          </Button>
        </div>
      ) : (
        <div className="mt-6">
          {trackers.map((tracker) => {
            const elapsed = currentStreakMs(tracker, now);
            const parts = splitDuration(elapsed);
            const info = milestoneInfo(elapsed);
            const pct = Math.round(info.progress * 100);
            const baseMs = streakStartMs(tracker);
            const historyVisible = Boolean(historyOpen[tracker.id]);
            const sortedSlips = [...tracker.slips].sort(
              (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime(),
            );

            return (
              <section
                key={tracker.id}
                aria-label={`${tracker.name} recovery tracker`}
                className="border-t border-line pb-8 pt-6 first:pt-6"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <h2 className="break-words text-lg font-semibold leading-7 tracking-[-0.02em] text-ink">
                        {tracker.name}
                      </h2>
                      <span className="rounded-full border border-line px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.08em] text-muted">
                        {tracker.category}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-5 text-subtle">
                      Clean since{' '}
                      <span className="font-mono text-muted">
                        {formatDateMedium(new Date(baseMs))} · {formatTime(new Date(baseMs))}
                      </span>
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <IconButton label={`Edit ${tracker.name}`} onClick={() => openEditTracker(tracker)}>
                      <Pencil size={16} strokeWidth={1.5} />
                    </IconButton>
                    <IconButton label={`Delete ${tracker.name}`} tone="danger" onClick={() => setDeleteTarget(tracker)}>
                      <Trash2 size={16} strokeWidth={1.5} />
                    </IconButton>
                  </div>
                </div>

                {/* Live ticker */}
                <div className="mt-4 grid grid-cols-4 border-y border-line" aria-live="off">
                  {[
                    { label: 'Days', value: String(parts.days) },
                    { label: 'Hours', value: pad2(parts.hours) },
                    { label: 'Minutes', value: pad2(parts.minutes) },
                    { label: 'Seconds', value: pad2(parts.seconds) },
                  ].map((cell, index) => (
                    <div
                      key={cell.label}
                      className={cn('min-w-0 py-3.5', index > 0 && 'border-l border-line pl-3 sm:pl-4')}
                    >
                      <p className="font-mono text-[22px] font-semibold leading-none tabular-nums tracking-[-0.02em] text-ink sm:text-4xl">
                        {cell.value}
                      </p>
                      <p className="mt-2 text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">
                        {cell.label}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Milestone progress */}
                <div className="mt-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <p className="text-sm text-muted">
                      {info.next ? (
                        <>
                          Next milestone <span className="font-mono text-ink">{info.next.label}</span>
                        </>
                      ) : (
                        <span className="text-ink">Every milestone reached</span>
                      )}
                    </p>
                    <p className="font-mono text-[11px] text-muted">
                      {info.next
                        ? `${pct}% · ${formatDurationShort(info.remainingMs)} to go`
                        : `${MILESTONE_COUNT}/${MILESTONE_COUNT} milestones`}
                    </p>
                  </div>
                  <div
                    className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-elevated"
                    role="progressbar"
                    aria-label={info.next ? `Progress toward ${info.next.label} milestone` : 'All milestones reached'}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={pct}
                  >
                    <div
                      className="h-full rounded-full bg-accent transition-[width] duration-700 ease-out"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <p className="mt-2 text-[11px] leading-5 text-subtle">
                    {info.reached.length > 0
                      ? `Reached ${info.reached.length} of ${MILESTONE_COUNT}: ${info.reached.map((item) => item.label).join(' · ')}`
                      : `Milestones: ${MILESTONES.map((item) => item.label).join(' · ')}`}
                  </p>
                </div>

                {/* Actions */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                  <Button variant="danger" size="sm" onClick={() => setSlipTracker(tracker)}>
                    <RotateCcw size={14} strokeWidth={1.5} aria-hidden="true" />
                    Record a slip
                  </Button>
                  {tracker.slips.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => toggleHistory(tracker.id)}
                      aria-expanded={historyVisible}
                      className="tap inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted transition-colors hover:bg-white/5 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]"
                    >
                      <History size={14} strokeWidth={1.5} aria-hidden="true" />
                      Slip history
                      <span className="font-mono text-[10px]">({tracker.slips.length})</span>
                      <ChevronDown
                        size={13}
                        strokeWidth={1.5}
                        aria-hidden="true"
                        className={cn('transition-transform duration-150', historyVisible && 'rotate-180')}
                      />
                    </button>
                  ) : null}
                </div>

                {historyVisible && sortedSlips.length > 0 ? (
                  <ul className="animate-fade-in mt-2 border-t border-line">
                    {sortedSlips.map((slip) => {
                      const slipDate = new Date(slip.at);
                      const hasEntry = entries.some((entry) => entry.id === slip.entryId);
                      return (
                        <li key={slip.id} className="border-b border-line py-3 last:border-b-0">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-mono text-[11px] leading-5 text-muted">
                              {formatDateMedium(slipDate)} · {formatTime(slipDate)}
                            </p>
                            {hasEntry ? (
                              <button
                                type="button"
                                onClick={() => openEditor(slip.entryId)}
                                className="tap inline-flex items-center gap-1 rounded text-xs font-medium text-muted underline-offset-4 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]"
                              >
                                View entry
                                <ArrowUpRight size={12} strokeWidth={1.5} aria-hidden="true" />
                              </button>
                            ) : (
                              <span className="text-[11px] text-subtle">Entry removed</span>
                            )}
                          </div>
                          <p className="mt-1 text-sm leading-6 text-muted">
                            {slip.triggerNote.trim() || 'No trigger note recorded.'}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </section>
            );
          })}
        </div>
      )}

      <TrackerSheet
        open={trackerSheetOpen}
        tracker={editingTracker}
        onClose={() => {
          setTrackerSheetOpen(false);
          setEditingTracker(null);
        }}
      />
      <SlipSheet
        open={slipTracker !== null}
        tracker={slipTracker}
        onClose={() => setSlipTracker(null)}
      />
      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this tracker?"
        eyebrow="Recovery"
        tone="danger"
        message={
          deleteTarget
            ? `“${deleteTarget.name}” and its ${deleteTarget.slips.length} logged ${deleteTarget.slips.length === 1 ? 'slip' : 'slips'} will be removed. Journal entries already written stay in your journal.`
            : ''
        }
        confirmLabel="Delete tracker"
        onConfirm={confirmDelete}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
}
