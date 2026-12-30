import { useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CalendarDays,
  ChevronDown,
  List,
  Plus,
  Search,
  Shuffle,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react';
import { useTralo } from '../../store/TraloContext';
import { MOODS, NOTEBOOKS, type Entry, type Mood, type Notebook } from '../../types';
import { dateHeading, DAY_MS, toDateKey } from '../../lib/dates';
import { cn } from '../../lib/utils';
import { Button, Chip } from '../ui/Button';
import { CalendarView } from './CalendarView';
import { EntryRow } from './EntryRow';
import { LookBackCard } from './LookBackCard';

type JournalMode = 'timeline' | 'calendar';

export function JournalView() {
  const { entries, mediaUrls, openEditor, openSettings, todayKey, showToast } = useTralo();
  const [mode, setMode] = useState<JournalMode>('timeline');
  const [query, setQuery] = useState('');
  const [notebookFilter, setNotebookFilter] = useState<Notebook | 'All'>('All');
  const [moodFilter, setMoodFilter] = useState<Mood | 'All'>('All');
  const [tagFilters, setTagFilters] = useState<string[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const totalWords = useMemo(() => entries.reduce((sum, entry) => sum + entry.wordCount, 0), [entries]);

  const notebookCounts = useMemo(() => {
    const counts = new Map<Notebook, number>();
    for (const entry of entries) counts.set(entry.notebook, (counts.get(entry.notebook) ?? 0) + 1);
    return counts;
  }, [entries]);

  const availableTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of entries) {
      for (const tag of entry.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag]) => tag);
  }, [entries]);

  const filtered = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return entries.filter((entry) => {
      if (notebookFilter !== 'All' && entry.notebook !== notebookFilter) return false;
      if (moodFilter !== 'All' && entry.mood !== moodFilter) return false;
      if (tagFilters.length > 0 && !tagFilters.every((tag) => entry.tags.includes(tag))) return false;
      if (terms.length === 0) return true;
      const haystack = [entry.title, entry.body, entry.tags.map((tag) => `#${tag}`).join(' '), entry.transcript]
        .join('\n')
        .toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }, [entries, notebookFilter, moodFilter, tagFilters, query]);

  const groups = useMemo(() => {
    const map = new Map<string, Entry[]>();
    for (const entry of filtered) {
      const key = toDateKey(new Date(entry.createdAt));
      const list = map.get(key);
      if (list) list.push(entry);
      else map.set(key, [entry]);
    }
    return Array.from(map.entries());
  }, [filtered]);

  const activeRefinements = (moodFilter !== 'All' ? 1 : 0) + tagFilters.length;
  const hasAnyFilter =
    notebookFilter !== 'All' || moodFilter !== 'All' || tagFilters.length > 0 || query.trim().length > 0;

  const resetAll = () => {
    setQuery('');
    setNotebookFilter('All');
    setMoodFilter('All');
    setTagFilters([]);
  };

  const resetRefinements = () => {
    setNotebookFilter('All');
    setMoodFilter('All');
    setTagFilters([]);
  };

  const toggleTag = (tag: string) => {
    setTagFilters((previous) => (previous.includes(tag) ? previous.filter((item) => item !== tag) : [...previous, tag]));
  };

  const openRandomMemory = () => {
    if (entries.length === 0) {
      showToast('No memories yet. Write your first entry.');
      return;
    }
    const cutoff = Date.now() - 14 * DAY_MS;
    const older = entries.filter((entry) => new Date(entry.createdAt).getTime() < cutoff);
    const pool = older.length > 0 ? older : entries;
    const choice = pool[Math.floor(Math.random() * pool.length)];
    openEditor(choice.id);
  };

  return (
    <div className="pt-5">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Private journal</p>
          <h1 className="mt-1 text-2xl font-bold tracking-[-0.02em] text-ink">Journal</h1>
        </div>
        <p className="pb-0.5 font-mono text-[11px] text-subtle">
          {entries.length} {entries.length === 1 ? 'entry' : 'entries'} · {totalWords.toLocaleString()} words
        </p>
      </div>

      {entries.length === 0 ? (
        <div className="mt-8 border-t border-line pt-8">
          <BookOpen size={22} strokeWidth={1.5} className="text-subtle" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-semibold tracking-[-0.02em] text-ink">Your journal starts here</h2>
          <p className="mt-1 max-w-md text-sm leading-6 text-muted">
            Write a few honest lines about today, or restore a backup from another device. Entries stay on
            this device and work without a connection.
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
          {/* Search */}
          <div className="relative mt-5">
            <Search
              size={16}
              strokeWidth={1.5}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle"
              aria-hidden="true"
            />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search entries, tags, transcripts…"
              aria-label="Search journal entries"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="h-10 w-full rounded-lg border border-line bg-surface pl-9 pr-10 text-base text-ink placeholder:text-subtle transition-colors hover:border-white/15 focus:border-accent/60 focus:outline-none focus-visible:ring-1 focus-visible:ring-accent sm:text-sm [&::-webkit-search-cancel-button]:hidden"
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setQuery('');
                  searchRef.current?.focus();
                }}
                className="tap absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-subtle hover:bg-white/5 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]"
              >
                <X size={15} strokeWidth={1.5} aria-hidden="true" />
              </button>
            ) : null}
          </div>

          {/* Notebook chips */}
          <div className="no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-0.5 sm:mx-0 sm:px-0" aria-label="Filter by notebook">
            <Chip selected={notebookFilter === 'All'} onClick={() => setNotebookFilter('All')}>
              All
              <span className="font-mono text-[10px] opacity-70">{entries.length}</span>
            </Chip>
            {NOTEBOOKS.map((notebook) => (
              <Chip
                key={notebook}
                selected={notebookFilter === notebook}
                onClick={() => setNotebookFilter(notebook)}
              >
                {notebook}
                <span className="font-mono text-[10px] opacity-70">{notebookCounts.get(notebook) ?? 0}</span>
              </Chip>
            ))}
          </div>

          {/* Filters + random memory */}
          <div className="mt-3 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setFiltersOpen((value) => !value)}
              aria-expanded={filtersOpen}
              aria-controls="journal-refine-panel"
              className={cn(
                'tap inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]',
                filtersOpen || activeRefinements > 0
                  ? 'border-accent/50 bg-accent/10 text-accent'
                  : 'border-line bg-surface text-muted hover:border-white/15 hover:text-ink',
              )}
            >
              <SlidersHorizontal size={14} strokeWidth={1.5} aria-hidden="true" />
              Filters
              {activeRefinements > 0 ? <span className="font-mono">({activeRefinements})</span> : null}
              <ChevronDown
                size={13}
                strokeWidth={1.5}
                aria-hidden="true"
                className={cn('transition-transform duration-150', filtersOpen && 'rotate-180')}
              />
            </button>

            <button
              type="button"
              onClick={openRandomMemory}
              className="tap inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-muted transition-colors hover:border-white/15 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]"
            >
              <Shuffle size={14} strokeWidth={1.5} aria-hidden="true" />
              Random memory
            </button>
          </div>

          {filtersOpen ? (
            <div id="journal-refine-panel" className="animate-fade-in mt-3 space-y-3 border-t border-line pt-3">
              <div className="flex items-center justify-between gap-2">
                <p className="eyebrow">Mood</p>
                {activeRefinements > 0 ? (
                  <button
                    type="button"
                    onClick={resetRefinements}
                    className="tap rounded text-xs font-medium text-muted underline-offset-4 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
                  >
                    Reset filters
                  </button>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by mood">
                <Chip selected={moodFilter === 'All'} onClick={() => setMoodFilter('All')}>
                  Any mood
                </Chip>
                {MOODS.map((mood) => (
                  <Chip key={mood} selected={moodFilter === mood} onClick={() => setMoodFilter(mood)}>
                    {mood}
                  </Chip>
                ))}
              </div>

              {availableTags.length > 0 ? (
                <>
                  <p className="eyebrow pt-1">Tags</p>
                  <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5 sm:mx-0 sm:px-0" role="group" aria-label="Filter by tag">
                    {availableTags.map((tag) => (
                      <Chip key={tag} selected={tagFilters.includes(tag)} onClick={() => toggleTag(tag)}>
                        #{tag}
                      </Chip>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
          ) : null}

          {/* View switch + result count */}
          <div className="mt-4 flex items-center justify-between gap-2">
            <div
              className="inline-flex rounded-lg border border-line bg-surface p-0.5"
              role="group"
              aria-label="Journal view"
            >
              <button
                type="button"
                onClick={() => setMode('timeline')}
                aria-pressed={mode === 'timeline'}
                className={cn(
                  'tap inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]',
                  mode === 'timeline' ? 'bg-elevated text-ink' : 'text-subtle hover:text-ink',
                )}
              >
                <List size={14} strokeWidth={1.5} aria-hidden="true" />
                Timeline
              </button>
              <button
                type="button"
                onClick={() => setMode('calendar')}
                aria-pressed={mode === 'calendar'}
                className={cn(
                  'tap inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]',
                  mode === 'calendar' ? 'bg-elevated text-ink' : 'text-subtle hover:text-ink',
                )}
              >
                <CalendarDays size={14} strokeWidth={1.5} aria-hidden="true" />
                Calendar
              </button>
            </div>
            <p className="font-mono text-[10px] text-subtle" aria-live="polite">
              {filtered.length === entries.length
                ? `${entries.length} shown`
                : `${filtered.length} of ${entries.length}`}
            </p>
          </div>

          {/* Look Back */}
          {mode === 'timeline' && !hasAnyFilter ? (
            <LookBackCard
              entries={entries}
              mediaUrls={mediaUrls}
              todayKey={todayKey}
              onOpen={(id) => openEditor(id)}
            />
          ) : null}

          {/* Body */}
          {mode === 'timeline' ? (
            groups.length === 0 ? (
              <div className="mt-8 border-t border-line pt-8">
                <Search size={20} strokeWidth={1.5} className="text-subtle" aria-hidden="true" />
                <h2 className="mt-3 text-base font-semibold tracking-[-0.02em] text-ink">No entries match</h2>
                <p className="mt-1 text-sm leading-6 text-muted">
                  Try a different word, or clear the active search and filters.
                </p>
                <Button variant="secondary" size="sm" className="mt-4" onClick={resetAll}>
                  Clear search and filters
                </Button>
              </div>
            ) : (
              <div>
                {groups.map(([dateKey, list]) => (
                  <section key={dateKey} className="mt-6">
                    <div className="flex items-baseline justify-between gap-3 border-b border-line pb-2">
                      <h3 className="font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                        {dateHeading(dateKey, todayKey)}
                      </h3>
                      <span className="font-mono text-[10px] text-subtle">
                        {list.length} {list.length === 1 ? 'entry' : 'entries'}
                      </span>
                    </div>
                    <ul>
                      {list.map((entry) => (
                        <li key={entry.id} className="border-b border-line last:border-b-0">
                          <EntryRow entry={entry} mediaUrls={mediaUrls} onOpen={() => openEditor(entry.id)} />
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )
          ) : (
            <CalendarView
              entries={filtered}
              mediaUrls={mediaUrls}
              todayKey={todayKey}
              onOpenEntry={(id) => openEditor(id)}
            />
          )}
        </>
      )}
    </div>
  );
}
