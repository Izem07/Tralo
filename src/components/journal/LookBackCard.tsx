import { useEffect, useMemo, useState } from 'react';
import { History, Shuffle } from 'lucide-react';
import type { Entry } from '../../types';
import { buildLookBack } from '../../lib/lookback';
import { truncate } from '../../lib/utils';

interface LookBackCardProps {
  entries: Entry[];
  mediaUrls: Record<string, string>;
  todayKey: string;
  onOpen: (entryId: string) => void;
}

/** Periodic recall card at the top of the Journal timeline. Hidden when nothing predates today. */
export function LookBackCard({ entries, mediaUrls, todayKey, onOpen }: LookBackCardProps) {
  const picks = useMemo(() => buildLookBack(entries, todayKey), [entries, todayKey]);
  const [cursor, setCursor] = useState(0);
  const poolKey = picks.map((pick) => `${pick.entry.id}:${pick.kind}`).join('|');

  useEffect(() => {
    setCursor(0);
  }, [poolKey, todayKey]);

  if (picks.length === 0) return null;

  const pick = picks[cursor % picks.length];
  const entry = pick.entry;
  const title = entry.title.trim() || 'Untitled entry';
  const imageId = entry.imageIds[0];
  const imageUrl = imageId ? mediaUrls[imageId] : undefined;
  const canShuffle = picks.length > 1;

  const shuffle = () => {
    if (!canShuffle) return;
    setCursor((value) => (value + 1) % picks.length);
  };

  return (
    <section aria-labelledby="look-back-heading" className="mt-6">
      <div className="flex items-center justify-between gap-3 border-b border-line pb-2">
        <h2
          id="look-back-heading"
          className="flex items-center gap-1.5 text-sm font-semibold tracking-[-0.01em] text-ink"
        >
          <History size={13} strokeWidth={1.5} className="text-muted" aria-hidden="true" />
          Look Back
        </h2>
        {canShuffle ? (
          <button
            type="button"
            onClick={shuffle}
            className="tap inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-muted transition-colors hover:bg-white/5 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]"
          >
            <Shuffle size={12} strokeWidth={1.5} aria-hidden="true" />
            Shuffle
          </button>
        ) : null}
      </div>

      <button
        type="button"
        onClick={() => onOpen(entry.id)}
        aria-label={`Open memory: ${title}`}
        data-lookback-kind={pick.kind}
        className="tap group flex w-full items-start gap-3 border-b border-line py-3 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent active:scale-[0.99]"
      >
        {imageUrl ? (
          <img
            src={imageUrl}
            alt=""
            className="h-11 w-11 shrink-0 rounded-md border border-line object-cover"
          />
        ) : null}
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="font-mono text-[11px] leading-5 text-muted">{pick.label}</span>
            <span className="font-mono text-[10px] leading-5 text-subtle">{entry.wordCount}w</span>
          </span>
          <span className="mt-0.5 block truncate text-sm font-medium leading-5 tracking-[-0.01em] text-ink">
            {title}
          </span>
          <span className="mt-0.5 block truncate text-xs leading-5 text-muted">
            {truncate(entry.body || entry.transcript || 'No body text.', 110)}
          </span>
        </span>
      </button>
    </section>
  );
}
