import { ChevronRight, Image as ImageIcon, Mic } from 'lucide-react';
import { MOOD_COLORS, type Entry } from '../../types';
import { formatTime } from '../../lib/dates';
import { cn } from '../../lib/utils';

export function EntryRow({
  entry,
  onOpen,
  mediaUrls,
}: {
  entry: Entry;
  onOpen: () => void;
  mediaUrls: Record<string, string>;
}) {
  const thumbUrl = entry.imageIds.length > 0 ? mediaUrls[entry.imageIds[0]] : undefined;
  const bodyPreview = entry.body.trim();
  const preview = bodyPreview || (entry.transcript.trim() ? `Voice note: ${entry.transcript.trim()}` : '');
  const title = entry.title.trim();

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open entry: ${title || 'Untitled entry'}`}
      className="group tap block w-full py-4 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent active:scale-[0.99]"
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h4
              className={cn(
                'min-w-0 break-words text-[15px] font-semibold leading-6 tracking-[-0.01em] sm:text-base',
                title ? 'text-ink' : 'text-muted',
              )}
            >
              {title || 'Untitled entry'}
            </h4>
            <ChevronRight
              size={15}
              strokeWidth={1.5}
              className="mt-1 shrink-0 text-subtle transition-colors group-hover:text-muted"
              aria-hidden="true"
            />
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] leading-5 text-subtle">
            <span className="font-mono text-muted">{formatTime(entry.createdAt)}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">
              {entry.wordCount} {entry.wordCount === 1 ? 'word' : 'words'}
            </span>
            <span aria-hidden="true">·</span>
            <span>{entry.notebook}</span>
            {entry.mood ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: MOOD_COLORS[entry.mood] }}
                  />
                  {entry.mood}
                </span>
              </>
            ) : null}
            {entry.imageIds.length > 0 ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  <ImageIcon size={12} strokeWidth={1.5} aria-hidden="true" />
                  {entry.imageIds.length}
                </span>
              </>
            ) : null}
            {entry.voiceId ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  <Mic size={12} strokeWidth={1.5} aria-hidden="true" />
                  Voice
                </span>
              </>
            ) : null}
            {entry.linkedSlipId ? (
              <>
                <span aria-hidden="true">·</span>
                <span>Linked slip</span>
              </>
            ) : null}
          </div>

          {preview ? (
            <p
              className={cn(
                'mt-2 line-clamp-2 whitespace-pre-line text-sm leading-6',
                bodyPreview ? 'text-muted' : 'italic text-subtle',
              )}
            >
              {preview}
            </p>
          ) : null}

          {entry.tags.length > 0 ? (
            <p className="mt-2 flex flex-wrap gap-x-2 gap-y-1 text-xs leading-5 text-subtle">
              {entry.tags.slice(0, 4).map((tag) => (
                <span key={tag}>#{tag}</span>
              ))}
              {entry.tags.length > 4 ? <span>+{entry.tags.length - 4}</span> : null}
            </p>
          ) : null}
        </div>

        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-16 w-16 shrink-0 rounded-lg border border-line object-cover"
          />
        ) : null}
      </div>
    </button>
  );
}
