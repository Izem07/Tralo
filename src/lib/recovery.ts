import { HOUR_MS } from './dates';
import { clamp } from './utils';
import { MILESTONES, type RecoveryTracker } from '../types';

export type Milestone = (typeof MILESTONES)[number];

/** The current clean streak starts at the later of the tracker start and its most recent slip. */
export function streakStartMs(tracker: RecoveryTracker): number {
  let start = new Date(tracker.startAt).getTime();
  for (const slip of tracker.slips) {
    const at = new Date(slip.at).getTime();
    if (at > start) start = at;
  }
  return start;
}

export function currentStreakMs(tracker: RecoveryTracker, now: number): number {
  return Math.max(0, now - streakStartMs(tracker));
}

export interface MilestoneInfo {
  next: Milestone | null;
  progress: number;
  remainingMs: number;
  reached: Milestone[];
  allReached: boolean;
}

/** Progress toward the next milestone, measured from zero to that milestone. */
export function milestoneInfo(elapsedMs: number): MilestoneInfo {
  const elapsedHours = Math.max(0, elapsedMs) / HOUR_MS;
  const next = MILESTONES.find((milestone) => elapsedHours < milestone.hours) ?? null;
  const reached = MILESTONES.filter((milestone) => elapsedHours >= milestone.hours);
  if (!next) {
    return { next: null, progress: 1, remainingMs: 0, reached, allReached: true };
  }
  const targetMs = next.hours * HOUR_MS;
  const progress = clamp(elapsedMs / targetMs, 0, 1);
  return {
    next,
    progress,
    remainingMs: Math.max(0, targetMs - elapsedMs),
    reached,
    allReached: false,
  };
}

/** Longest streak across every tracker, including past streaks that ended in a slip. */
export function longestRecoveryStreakMs(trackers: RecoveryTracker[], now: number): number {
  let longest = 0;
  for (const tracker of trackers) {
    const start = new Date(tracker.startAt).getTime();
    const slipTimes = tracker.slips
      .map((slip) => new Date(slip.at).getTime())
      .filter((time) => time >= start)
      .sort((a, b) => a - b);
    let cursor = start;
    for (const slipTime of slipTimes) {
      longest = Math.max(longest, slipTime - cursor);
      cursor = slipTime;
    }
    longest = Math.max(longest, now - cursor);
  }
  return Math.max(0, longest);
}

export const MILESTONE_COUNT = MILESTONES.length;
