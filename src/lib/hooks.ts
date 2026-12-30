import { useEffect, useState } from 'react';
import { toDateKey } from './dates';

/** Re-renders on an interval. Use locally (tickers, relative times) to avoid app-wide re-renders. */
export function useNow(intervalMs = 1000, enabled = true): number {
  const [now, setNow] = useState<number>(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs, enabled]);
  return now;
}

/** Local calendar day key that flips automatically at midnight local time. */
export function useTodayKey(): string {
  const [key, setKey] = useState<string>(() => toDateKey(new Date()));
  useEffect(() => {
    let timer: number | undefined;
    const schedule = () => {
      const now = new Date();
      const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 400);
      timer = window.setTimeout(() => {
        setKey(toDateKey(new Date()));
        schedule();
      }, Math.max(1000, nextMidnight.getTime() - now.getTime()));
    };
    schedule();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') setKey(toDateKey(new Date()));
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
  return key;
}
