import type { Entry } from '../types';
import { addDaysToKey, calendarDaysBetween, formatDateMedium, fromDateKey, toDateKey } from './dates';

export type LookBackKind = 'anniversary' | 'milestone' | 'oldest' | 'past';

export interface LookBackPick {
  entry: Entry;
  kind: LookBackKind;
  /** Short editorial label, e.g. "1 year ago · Jun 14, 2025" or "Oldest Entry · May 1, 2026". */
  label: string;
}

interface MilestoneDef {
  months?: number;
  days?: number;
  label: string;
  rank: number;
}

/** Closest milestones first. Any match within one calendar day counts. */
const MILESTONES: MilestoneDef[] = [
  { days: 7, label: '1 week ago', rank: 1 },
  { months: 1, label: '1 month ago', rank: 2 },
  { months: 3, label: '3 months ago', rank: 3 },
  { months: 6, label: '6 months ago', rank: 4 },
  { months: 12, label: '1 year ago', rank: 5 },
];

const KIND_ORDER: Record<LookBackKind, number> = {
  anniversary: 0,
  milestone: 1,
  oldest: 2,
  past: 3,
};

function subtractMonthsFromKey(key: string, months: number): string {
  const date = fromDateKey(key);
  const day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() - months);
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(day, lastDay));
  return toDateKey(date);
}

function anniversaryYears(entryKey: string, todayKey: string): number | null {
  const entryDate = fromDateKey(entryKey);
  const today = fromDateKey(todayKey);
  if (entryDate.getFullYear() >= today.getFullYear()) return null;
  if (entryDate.getMonth() !== today.getMonth() || entryDate.getDate() !== today.getDate()) return null;
  return today.getFullYear() - entryDate.getFullYear();
}

function milestoneMatch(
  entryDate: Date,
  todayKey: string,
): { label: string; rank: number; distance: number } | null {
  let best: { label: string; rank: number; distance: number } | null = null;
  for (const milestone of MILESTONES) {
    const targetKey =
      milestone.days !== undefined
        ? addDaysToKey(todayKey, -milestone.days)
        : subtractMonthsFromKey(todayKey, milestone.months ?? 0);
    const distance = Math.abs(calendarDaysBetween(fromDateKey(targetKey), entryDate));
    if (distance > 1) continue;
    const candidate = { label: milestone.label, rank: milestone.rank, distance };
    if (
      !best ||
      candidate.rank < best.rank ||
      (candidate.rank === best.rank && candidate.distance < best.distance)
    ) {
      best = candidate;
    }
  }
  return best;
}

interface RankedPick extends LookBackPick {
  subRank: number;
  distance: number;
  timeMs: number;
}

/**
 * Picks the best past entry to surface in "Look Back":
 * 1) exact same day in a previous year, 2) closest past milestone (±1 day),
 * 3) the oldest journal entry, 4) nothing when there are no entries from before today.
 *
 * The returned list starts with the automatic pick and then includes every other
 * past entry so Shuffle can cycle through them. The first entry's kind is always
 * the winning rule (anniversary > milestone > oldest).
 */
export function buildLookBack(entries: Entry[], todayKey: string): LookBackPick[] {
  const past = entries
    .map((entry) => {
      const date = new Date(entry.createdAt);
      return { entry, date, key: toDateKey(date) };
    })
    .filter((item) => item.key < todayKey);

  if (past.length === 0) return [];

  const oldest = [...past].sort(
    (a, b) => a.date.getTime() - b.date.getTime() || a.entry.id.localeCompare(b.entry.id),
  )[0];

  const ranked: RankedPick[] = past.map(({ entry, date, key }) => {
    const dateLabel = formatDateMedium(date);
    const timeMs = date.getTime();
    const years = anniversaryYears(key, todayKey);
    if (years !== null) {
      return {
        entry,
        kind: 'anniversary',
        label: `${years} ${years === 1 ? 'year' : 'years'} ago · ${dateLabel}`,
        subRank: years,
        distance: 0,
        timeMs,
      };
    }

    const milestone = milestoneMatch(date, todayKey);
    if (milestone) {
      return {
        entry,
        kind: 'milestone',
        label: `${milestone.label} · ${dateLabel}`,
        subRank: milestone.rank,
        distance: milestone.distance,
        timeMs,
      };
    }

    if (entry.id === oldest.entry.id) {
      return {
        entry,
        kind: 'oldest',
        label: `Oldest Entry · ${dateLabel}`,
        subRank: 0,
        distance: 0,
        timeMs,
      };
    }

    return {
      entry,
      kind: 'past',
      label: `From your journal · ${dateLabel}`,
      subRank: 0,
      distance: 0,
      timeMs,
    };
  });

  ranked.sort(
    (a, b) =>
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      a.subRank - b.subRank ||
      a.distance - b.distance ||
      b.timeMs - a.timeMs ||
      a.entry.id.localeCompare(b.entry.id),
  );

  return ranked.map(({ entry, kind, label }) => ({ entry, kind, label }));
}
