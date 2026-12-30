import { useMemo } from 'react';
import { ArrowRight, BookOpen, ChevronRight, Plus, Upload } from 'lucide-react';
import { useTralo } from '../../store/TraloContext';
import { Button } from '../ui/Button';
import type { Entry, RecoveryTracker } from '../../types';
import {
  addDays,
  addDaysToKey,
  DAY_MS,
  formatCountdown,
  formatDateMedium,
  formatMonthShort,
  fromDateKey,
  splitDuration,
  startOfWeek,
  toDateKey,
} from '../../lib/dates';
import { useNow } from '../../lib/hooks';
import {
  currentStreakMs,
  longestRecoveryStreakMs,
  milestoneInfo,
} from '../../lib/recovery';
import { cn } from '../../lib/utils';

const HEAT_COLORS = ['#1C2029', 'rgba(229, 185, 76, 0.30)', 'rgba(229, 185, 76, 0.52)', 'rgba(229, 185, 76, 0.76)', '#E5B94C'];
const DAY_LABELS = ['Mon', '', 'Wed', '', 'Fri', '', ''];
const WEEKS = 12;

function heatLevel(count: number): number {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count <= 3) return 2;
  if (count <= 5) return 3;
  return 4;
}

function writingStreak(entries: Entry[], todayKey: string): number {
  const activeDays = new Set(entries.map((entry) => toDateKey(new Date(entry.createdAt))));
  let cursor = activeDays.has(todayKey) ? todayKey : addDaysToKey(todayKey, -1);
  let streak = 0;
  while (activeDays.has(cursor)) {
    streak += 1;
    cursor = addDaysToKey(cursor, -1);
  }
  return streak;
}

interface HeatCell {
  key: string;
  date: Date;
  count: number;
  level: number;
  future: boolean;
  isToday: boolean;
}

export function OverviewView() {
  const { entries, habits, trackers, goals, profile, todayKey, setActiveTab, openEditor, openSettings } =
    useTralo();
  const now = useNow(60_000);

  const today = fromDateKey(todayKey);
  const isEmpty = entries.length === 0 && trackers.length === 0 && goals.length === 0 && habits.length === 0;

  const totalWords = useMemo(() => entries.reduce((sum, entry) => sum + entry.wordCount, 0), [entries]);
  const streak = useMemo(() => writingStreak(entries, todayKey), [entries, todayKey]);
  const longestRecoveryDays = Math.floor(longestRecoveryStreakMs(trackers, now) / DAY_MS);
  const doneToday = habits.filter((habit) => habit.completions.includes(todayKey)).length;

  const { cells, monthLabels, activeDays, totalActivities } = useMemo(() => {
    const entryCounts = new Map<string, number>();
    for (const entry of entries) {
      const key = toDateKey(new Date(entry.createdAt));
      entryCounts.set(key, (entryCounts.get(key) ?? 0) + 1);
    }
    const habitCounts = new Map<string, number>();
    for (const habit of habits) {
      for (const key of habit.completions) habitCounts.set(key, (habitCounts.get(key) ?? 0) + 1);
    }

    const currentToday = fromDateKey(todayKey);
    const start = addDays(startOfWeek(currentToday), -(WEEKS - 1) * 7);
    const list: HeatCell[] = [];
    let active = 0;
    let total = 0;
    for (let index = 0; index < WEEKS * 7; index++) {
      const date = addDays(start, index);
      const key = toDateKey(date);
      const future = date.getTime() > currentToday.getTime();
      const count = future ? 0 : (entryCounts.get(key) ?? 0) + (habitCounts.get(key) ?? 0);
      if (!future && count > 0) {
        active += 1;
        total += count;
      }
      list.push({
        key,
        date,
        count,
        level: heatLevel(count),
        future,
        isToday: key === todayKey,
      });
    }

    const labels: Array<{ column: number; label: string }> = [];
    let previousMonth = -1;
    for (let week = 0; week < WEEKS; week++) {
      const monday = addDays(start, week * 7);
      const month = monday.getMonth();
      if (month !== previousMonth) {
        labels.push({ column: week + 1, label: formatMonthShort(monday) });
        previousMonth = month;
      }
    }
    return { cells: list, monthLabels: labels, activeDays: active, totalActivities: total };
  }, [entries, habits, todayKey]);

  return (
    <div className="pt-5">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="eyebrow">At a glance</p>
          <h1 className="mt-1 text-2xl font-bold tracking-[-0.02em] text-ink">Overview</h1>
        </div>
        <p className="pb-0.5 font-mono text-[11px] text-subtle">{formatDateMedium(today)}</p>
      </div>
      {profile ? (
        <p className="mt-2 text-xs leading-5 text-muted">
          Journal of <span className="font-medium text-ink">{profile.name}</span>
        </p>
      ) : null}

      {isEmpty ? (
        <div className="mt-8 border-t border-line pt-8">
          <BookOpen size={22} strokeWidth={1.5} className="text-subtle" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-semibold tracking-[-0.02em] text-ink">Nothing to summarize yet</h2>
          <p className="mt-1 max-w-md text-sm leading-6 text-muted">
            Your overview fills in as you write entries, log recovery days, set goals and check off habits.
            Start with a first entry, or restore a backup from another device.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              variant="primary"
              size="md"
              onClick={() => openEditor(undefined, { notebook: 'Daily Log' })}
            >
              <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
              Write First Entry
            </Button>
            <Button variant="secondary" size="md" onClick={() => openSettings('import')}>
              <Upload size={16} strokeWidth={1.5} aria-hidden="true" />
              Import Backup
            </Button>
          </div>
        </div>
      ) : (
        <>
      {/* Headline stats */}
      <div className="mt-6 grid grid-cols-2 gap-x-6 border-t border-line sm:grid-cols-3 lg:grid-cols-5">
        {[
          { label: 'Total entries', value: String(entries.length) },
          { label: 'Words written', value: totalWords.toLocaleString() },
          { label: 'Writing streak', value: String(streak), unit: 'days' },
          { label: 'Longest recovery', value: String(longestRecoveryDays), unit: 'days' },
          { label: 'Habits today', value: `${doneToday}/${habits.length}` },
        ].map((stat) => (
          <div key={stat.label} className="border-b border-line py-4">
            <p className="flex items-baseline gap-1.5">
              <span className="font-mono text-[28px] font-semibold leading-none tabular-nums tracking-[-0.02em] text-ink">
                {stat.value}
              </span>
              {stat.unit ? <span className="text-xs text-subtle">{stat.unit}</span> : null}
            </p>
            <p className="mt-2 text-xs leading-5 text-muted">{stat.label}</p>
          </div>
        ))}
      </div>

      {/* Activity heatmap */}
      <section aria-labelledby="activity-heading" className="mt-8">
        <div className="flex items-end justify-between gap-3 border-b border-line pb-3">
          <div>
            <p className="eyebrow">Consistency over intensity</p>
            <h2 id="activity-heading" className="mt-1 text-lg font-semibold tracking-[-0.02em] text-ink">
              12-week activity
            </h2>
          </div>
          <p className="font-mono text-[11px] text-subtle">
            {activeDays}/{WEEKS * 7} days
          </p>
        </div>

        <div className="no-scrollbar mt-4 overflow-x-auto pb-1">
          <div className="inline-block">
            <div className="flex">
              <div className="w-8 shrink-0" aria-hidden="true" />
              <div
                className="grid h-4"
                style={{ gridTemplateColumns: `repeat(${WEEKS}, 14px)`, columnGap: '3px' }}
                aria-hidden="true"
              >
                {monthLabels.map((item) => (
                  <span
                    key={`${item.column}-${item.label}`}
                    className="whitespace-nowrap font-mono text-[9px] uppercase leading-none text-subtle"
                    style={{ gridColumnStart: item.column }}
                  >
                    {item.label}
                  </span>
                ))}
              </div>
            </div>

            <div className="mt-1.5 flex">
              <div
                className="grid w-8 shrink-0"
                style={{ gridTemplateRows: 'repeat(7, 14px)', rowGap: '3px' }}
                aria-hidden="true"
              >
                {DAY_LABELS.map((label, index) => (
                  <span
                    key={index}
                    className="flex items-center font-mono text-[9px] uppercase leading-none text-subtle"
                  >
                    {label}
                  </span>
                ))}
              </div>
              <div
                className="grid grid-flow-col"
                style={{
                  gridTemplateRows: 'repeat(7, 14px)',
                  gridAutoColumns: '14px',
                  gap: '3px',
                }}
                role="img"
                aria-label={`Activity heatmap for the last ${WEEKS} weeks: ${activeDays} active days and ${totalActivities} total entries and habit completions.`}
              >
                {cells.map((cell) => (
                  <span
                    key={cell.key}
                    title={
                      cell.future
                        ? undefined
                        : `${formatDateMedium(cell.date)} · ${cell.count} ${cell.count === 1 ? 'activity' : 'activities'}`
                    }
                    className={cn('block h-[14px] w-[14px] rounded-[3px]', cell.isToday && 'ring-1 ring-inset ring-white/35')}
                    style={{ backgroundColor: cell.future ? 'transparent' : HEAT_COLORS[cell.level] }}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="text-xs leading-5 text-muted">
            <span className="font-mono text-ink">{activeDays}</span> active {activeDays === 1 ? 'day' : 'days'} in the
            last {WEEKS} weeks
          </p>
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="text-[10px] font-medium uppercase tracking-[0.06em] text-subtle">Less</span>
            {HEAT_COLORS.map((color) => (
              <span key={color} className="h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: color }} />
            ))}
            <span className="text-[10px] font-medium uppercase tracking-[0.06em] text-subtle">More</span>
          </div>
        </div>
        <p className="mt-1.5 text-[11px] leading-5 text-subtle">
          Each square counts journal entries and completed habits for that day.
        </p>
      </section>

      {/* In motion */}
      <section aria-label="Recovery and goals summary" className="mt-8 grid gap-8 border-t border-line pt-6 sm:grid-cols-2">
        <div>
          <div className="flex items-center justify-between border-b border-line pb-2">
            <h2 className="text-sm font-semibold tracking-[-0.01em] text-ink">Recovery</h2>
            <button
              type="button"
              onClick={() => setActiveTab('recovery')}
              className="tap inline-flex items-center gap-1 rounded text-xs font-medium text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]"
            >
              Open
              <ArrowRight size={13} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
          {trackers.length === 0 ? (
            <p className="py-4 text-sm leading-6 text-muted">No recovery trackers yet.</p>
          ) : (
            <ul>
              {trackers.slice(0, 2).map((tracker: RecoveryTracker) => {
                const elapsed = currentStreakMs(tracker, now);
                const parts = splitDuration(elapsed);
                const info = milestoneInfo(elapsed);
                return (
                  <li key={tracker.id} className="border-b border-line last:border-b-0">
                    <button
                      type="button"
                      onClick={() => setActiveTab('recovery')}
                      className="tap group flex w-full items-center justify-between gap-3 py-3 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent active:scale-[0.99]"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium leading-5 text-ink">{tracker.name}</span>
                        <span className="mt-0.5 block text-xs leading-5 text-muted">
                          {info.next ? (
                            <>
                              Next milestone <span className="font-mono text-ink">{info.next.label}</span>
                            </>
                          ) : (
                            'All milestones reached'
                          )}{' '}
                          · <span className="font-mono">{parts.days}d {parts.hours}h</span> clean
                        </span>
                      </span>
                      <ChevronRight
                        size={15}
                        strokeWidth={1.5}
                        className="shrink-0 text-subtle transition-colors group-hover:text-muted"
                        aria-hidden="true"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between border-b border-line pb-2">
            <h2 className="text-sm font-semibold tracking-[-0.01em] text-ink">Goals</h2>
            <button
              type="button"
              onClick={() => setActiveTab('goals')}
              className="tap inline-flex items-center gap-1 rounded text-xs font-medium text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]"
            >
              Open
              <ArrowRight size={13} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
          {goals.length === 0 ? (
            <p className="py-4 text-sm leading-6 text-muted">No goals yet.</p>
          ) : (
            <ul>
              {goals.slice(0, 3).map((goal) => {
                const countdown = formatCountdown(goal.targetDate, todayKey);
                return (
                  <li key={goal.id} className="border-b border-line last:border-b-0">
                    <button
                      type="button"
                      onClick={() => setActiveTab('goals')}
                      className="tap group flex w-full items-center justify-between gap-3 py-3 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent active:scale-[0.99]"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium leading-5 text-ink">{goal.title}</span>
                        <span className="mt-0.5 block text-xs leading-5 text-muted">
                          <span className="font-mono text-ink">{goal.progress}%</span> complete ·{' '}
                          <span className={cn('font-mono', countdown.tone === 'overdue' && 'text-danger')}>
                            {countdown.text}
                          </span>
                        </span>
                      </span>
                      <ChevronRight
                        size={15}
                        strokeWidth={1.5}
                        className="shrink-0 text-subtle transition-colors group-hover:text-muted"
                        aria-hidden="true"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>
        </>
      )}
    </div>
  );
}
