import { BookOpen, Flame, LayoutGrid, Target, type LucideIcon } from 'lucide-react';
import { useTralo } from '../store/TraloContext';
import type { Tab } from '../types';
import { cn } from '../lib/utils';

const TABS: Array<{ id: Tab; label: string; icon: LucideIcon }> = [
  { id: 'journal', label: 'Journal', icon: BookOpen },
  { id: 'recovery', label: 'Recovery', icon: Flame },
  { id: 'goals', label: 'Goals', icon: Target },
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
];

export function BottomNav() {
  const { activeTab, setActiveTab } = useTralo();

  return (
    <nav
      aria-label="Primary"
      className="no-print pointer-events-none fixed inset-x-0 bottom-0 z-40 px-4"
      style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)' }}
    >
      <div className="pointer-events-auto mx-auto grid max-w-[420px] grid-cols-4 gap-1 rounded-full border border-line bg-surface/90 p-1 backdrop-blur-md">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'tap relative flex min-h-12 select-none flex-col items-center justify-center gap-1 rounded-full text-[11px] font-medium leading-none tracking-[-0.01em] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]',
                active ? 'bg-elevated text-accent' : 'text-subtle hover:text-ink',
              )}
            >
              <Icon size={19} strokeWidth={1.5} aria-hidden="true" />
              <span>{tab.label}</span>
              {active ? (
                <span
                  aria-hidden="true"
                  className="absolute bottom-1 h-[2px] w-4 rounded-full bg-accent"
                />
              ) : null}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
