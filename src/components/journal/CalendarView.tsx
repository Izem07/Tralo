import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Entry } from '../../types';
import { addDays, formatDateLong, formatMonthYear, fromDateKey, pad2, startOfWeek, toDateKey } from '../../lib/dates';
import { cn } from '../../lib/utils';
import { IconButton } from '../ui/Button';
import { EntryRow } from './EntryRow';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface CalendarViewProps {
  entries: Entry[];
  mediaUrls: Record<string, string>;
  todayKey: string;
  onOpenEntry: (id: string) => void;
}

export function CalendarView({ entries, mediaUrls, todayKey, onOpenEntry }: CalendarViewProps) {
  const today = fromDateKey(todayKey);
  const [monthCursor, setMonthCursor] = useState<Date>(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [selectedDay, setSelectedDay] = useState<string>(todayKey);

  const entriesByDay = useMemo(() => {
    const map = new Map<string, Entry[]>();
    for (const entry of entries) {
      const key = toDateKey(new Date(entry.createdAt));
      const list = map.get(key);
      if (list) list.push(entry);
      else map.set(key, [entry]);
    }
    return map;
  }, [entries]);

  const cells = useMemo(() => {
    const first = new Date(monthCursor.getFullYear(), monthCursor.getMonth(), 1);
    const gridStart = startOfWeek(first);
    const daysInMonth = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + 1, 0).getDate();
    const leading = (first.getDay() + 6) % 7;
    const weeks = Math.ceil((leading + daysInMonth) / 7);
    const total = weeks * 7;
    return Array.from({ length: total }, (_, index) => {
      const date = addDays(gridStart, index);
      const key = toDateKey(date);
      return {
        key,
        day: date.getDate(),
        inMonth: date.getMonth() === monthCursor.getMonth() && date.getFullYear() === monthCursor.getFullYear(),
        isToday: key === todayKey,
        count: entriesByDay.get(key)?.length ?? 0,
      };
    });
  }, [entriesByDay, monthCursor, todayKey]);

  const monthPrefix = `${monthCursor.getFullYear()}-${pad2(monthCursor.getMonth() + 1)}`;
  const monthEntryCount = useMemo(
    () => entries.filter((entry) => toDateKey(new Date(entry.createdAt)).startsWith(monthPrefix)).length,
    [entries, monthPrefix],
  );

  const isCurrentMonth =
    monthCursor.getFullYear() === today.getFullYear() && monthCursor.getMonth() === today.getMonth();

  const changeMonth = (delta: number) => {
    const next = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + delta, 1);
    setMonthCursor(next);
    const now = fromDateKey(todayKey);
    if (next.getFullYear() === now.getFullYear() && next.getMonth() === now.getMonth()) {
      setSelectedDay(todayKey);
    } else {
      setSelectedDay('');
    }
  };

  const goToToday = () => {
    const now = fromDateKey(todayKey);
    setMonthCursor(new Date(now.getFullYear(), now.getMonth(), 1));
    setSelectedDay(todayKey);
  };

  const selectedEntries = selectedDay ? (entriesByDay.get(selectedDay) ?? []) : [];

  return (
    <div className="mt-5">
      <div className="flex items-center justify-between gap-3 border-b border-line pb-3">
        <div className="min-w-0">
          <h3 className="font-mono text-sm font-medium uppercase tracking-[0.08em] text-ink">
            {formatMonthYear(monthCursor)}
          </h3>
          <p className="mt-1 font-mono text-[10px] text-subtle">
            {monthEntryCount} {monthEntryCount === 1 ? 'entry' : 'entries'} this month
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {!isCurrentMonth ? (
            <button
              type="button"
              onClick={goToToday}
              className="tap mr-1 inline-flex h-8 items-center rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-muted hover:border-white/15 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]"
            >
              Today
            </button>
          ) : null}
          <IconButton label="Previous month" onClick={() => changeMonth(-1)}>
            <ChevronLeft size={18} strokeWidth={1.5} />
          </IconButton>
          <IconButton label="Next month" onClick={() => changeMonth(1)}>
            <ChevronRight size={18} strokeWidth={1.5} />
          </IconButton>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-7 text-center font-mono text-[10px] uppercase tracking-[0.08em] text-subtle" aria-hidden="true">
        {WEEKDAYS.map((day) => (
          <span key={day} className="py-1">
            {day}
          </span>
        ))}
      </div>

      <div className="mt-1 grid grid-cols-7 gap-1" role="group" aria-label="Calendar days">
        {cells.map((cell) => {
          if (!cell.inMonth) return <span key={cell.key} aria-hidden="true" className="h-11" />;
          const selected = selectedDay === cell.key;
          const hasEntries = cell.count > 0;
          return (
            <button
              key={cell.key}
              type="button"
              onClick={() => setSelectedDay(cell.key)}
              aria-pressed={selected}
              aria-label={`${formatDateLong(fromDateKey(cell.key))} — ${cell.count} ${cell.count === 1 ? 'entry' : 'entries'}`}
              className={cn(
                'tap relative flex h-11 items-center justify-center rounded-lg font-mono text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]',
                selected
                  ? 'bg-accent font-semibold text-canvas hover:bg-accent'
                  : cn(
                      'hover:bg-white/5',
                      cell.isToday ? 'text-accent' : hasEntries ? 'text-ink' : 'text-muted',
                    ),
              )}
            >
              {cell.day}
              {hasEntries ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute bottom-1 h-1 w-1 rounded-full',
                    selected ? 'bg-canvas' : 'bg-accent',
                  )}
                />
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="mt-6 border-t border-line pt-4">
        {selectedDay ? (
          <>
            <div className="flex items-baseline justify-between gap-3 border-b border-line pb-2">
              <h4 className="font-mono text-[11px] font-medium uppercase tracking-[0.1em] text-muted">
                {formatDateLong(fromDateKey(selectedDay))}
              </h4>
              <span className="shrink-0 font-mono text-[10px] text-subtle">
                {selectedEntries.length} {selectedEntries.length === 1 ? 'entry' : 'entries'}
              </span>
            </div>
            {selectedEntries.length > 0 ? (
              <ul>
                {selectedEntries.map((entry) => (
                  <li key={entry.id} className="border-b border-line last:border-b-0">
                    <EntryRow entry={entry} mediaUrls={mediaUrls} onOpen={() => onOpenEntry(entry.id)} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="pt-4 text-sm leading-6 text-muted">No entries on this day.</p>
            )}
          </>
        ) : (
          <p className="text-sm leading-6 text-muted">Select a highlighted day to read its entries.</p>
        )}
      </div>
    </div>
  );
}
