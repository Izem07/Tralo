import { Lock, Plus, Settings2, ShieldCheck, WifiOff } from 'lucide-react';
import { useTralo } from '../store/TraloContext';
import { cn } from '../lib/utils';
import { IconButton } from './ui/Button';

/** Inline Tralo wordmark: a bold custom T whose left arm fades through an SVG gradient mask. */
export function TraloWordmark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 76 32"
      role="img"
      aria-label="Tralo"
      className={cn('h-7 w-auto overflow-visible', className)}
      fill="none"
    >
      <defs>
        <linearGradient id="tralo-mark-fade" x1="2" y1="0" x2="16" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="0.55" stopColor="#ffffff" stopOpacity="0.5" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="1" />
        </linearGradient>
        <mask id="tralo-mark-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="34" height="32">
          <rect x="0" y="0" width="34" height="32" fill="url(#tralo-mark-fade)" />
        </mask>
      </defs>
      <g mask="url(#tralo-mark-mask)" fill="currentColor">
        <rect x="2.5" y="5" width="27" height="5.8" rx="1.4" />
        <rect x="13.3" y="5" width="5.8" height="23" rx="1.4" />
      </g>
      <text
        x="34"
        y="25"
        fill="currentColor"
        fontFamily="'Inter Variable', Inter, sans-serif"
        fontWeight="700"
        fontSize="23.5"
        letterSpacing="-0.9"
      >
        ralo
      </text>
    </svg>
  );
}

function VaultStatus() {
  const { settings, online } = useTralo();
  const encrypted = settings.vault.enabled;
  const offline = !online;
  const label = encrypted ? 'Encrypted' : offline ? 'Offline' : 'Offline-ready';
  const title = encrypted
    ? offline
      ? 'Encrypted on this device. Working offline.'
      : 'Encrypted on this device.'
    : offline
      ? 'Offline. Everything still works.'
      : 'Works offline. Your data stays on this device.';

  return (
    <div
      className="flex items-center gap-1.5 px-1.5 text-muted"
      title={title}
      aria-label={title}
    >
      {encrypted ? (
        <ShieldCheck size={15} strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden="true" />
      ) : (
        <WifiOff size={15} strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden="true" />
      )}
      <span className="sr-only text-[10px] font-medium uppercase tracking-[0.08em] text-muted sm:not-sr-only">
        {label}
      </span>
    </div>
  );
}

export function Header() {
  const { activeTab, lockApp, openEditor, openSettings, setActiveTab } = useTralo();

  const quickCapture = () => {
    openEditor(undefined, { notebook: activeTab === 'recovery' ? 'Recovery' : 'Daily Log' });
  };

  return (
    <header className="no-print sticky top-0 z-30 border-b border-line bg-canvas/85 backdrop-blur-md">
      <div className="safe-top">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-2 px-4">
          <button
            type="button"
            onClick={() => setActiveTab('journal')}
            aria-label="Tralo — go to Journal"
            className="tap -ml-1 flex h-10 items-center rounded-lg px-1 text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]"
          >
            <TraloWordmark />
          </button>

          <div className="flex items-center gap-0.5">
            <VaultStatus />
            <IconButton label="Lock app" onClick={() => void lockApp()}>
              <Lock size={18} strokeWidth={1.5} />
            </IconButton>
            <IconButton label="Settings and backup" onClick={() => openSettings()}>
              <Settings2 size={18} strokeWidth={1.5} />
            </IconButton>
            <button
              type="button"
              onClick={quickCapture}
              aria-label="Quick capture — new journal entry"
              title="Quick capture"
              className="tap ml-1 inline-flex h-9 items-center gap-1.5 rounded-full bg-accent px-3 text-sm font-semibold text-canvas hover:bg-accent-strong focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas active:scale-[0.98]"
            >
              <Plus size={18} strokeWidth={2} aria-hidden="true" />
              <span className="hidden sm:inline">Capture</span>
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
