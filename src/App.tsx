import { lazy, Suspense, useEffect } from 'react';
import { TraloProvider, useTralo } from './store/TraloContext';
import { Header } from './components/Header';
import { BottomNav } from './components/BottomNav';
import { LockScreen } from './components/LockScreen';
import { Onboarding } from './components/Onboarding';
import { ToastHost } from './components/ui/ToastHost';
import { Button } from './components/ui/Button';
import { JournalView } from './components/journal/JournalView';
import { RecoveryView } from './components/recovery/RecoveryView';
import { GoalsView } from './components/goals/GoalsView';
import { OverviewView } from './components/overview/OverviewView';
import { PrintArchive } from './components/PrintArchive';

// The composer and the settings/backup sheet carry most of the optional UI weight,
// so they are split out of the launch bundle and prefetched as soon as the app is idle.
const EntryEditor = lazy(() =>
  import('./components/journal/EntryEditor').then((module) => ({ default: module.EntryEditor })),
);
const SettingsSheet = lazy(() =>
  import('./components/SettingsSheet').then((module) => ({ default: module.SettingsSheet })),
);

function prefetchOptionalUi() {
  void import('./components/journal/EntryEditor');
  void import('./components/SettingsSheet');
}

/** Mirrors the inline boot splash in index.html so the first paint never flashes or shifts. */
function BootScreen() {
  return (
    <div id="app-root" className="min-h-dvh bg-canvas">
      <div className="safe-top">
        <div className="mx-auto flex w-full max-w-3xl items-start justify-between px-4 pt-5">
          <span className="text-xl font-bold leading-7 tracking-[-0.02em] text-ink">Tralo</span>
          <span className="eyebrow pt-1.5">Opening vault</span>
        </div>
      </div>
    </div>
  );
}

function AppShell() {
  const {
    ready,
    initError,
    needsOnboarding,
    locked,
    editorTarget,
    activeTab,
    settingsOpen,
    closeSettings,
  } = useTralo();

  // Any lock (manual, auto-lock, hidden tab) dismisses open settings immediately.
  useEffect(() => {
    if (locked) closeSettings();
  }, [locked, closeSettings]);

  // Warm the lazy chunks once startup work is done so the first capture/settings open is instant.
  useEffect(() => {
    if (!ready) return;
    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    if (typeof idleWindow.requestIdleCallback === 'function') {
      const handle = idleWindow.requestIdleCallback(prefetchOptionalUi, { timeout: 2500 });
      return () => idleWindow.cancelIdleCallback?.(handle);
    }
    const timer = window.setTimeout(prefetchOptionalUi, 1200);
    return () => window.clearTimeout(timer);
  }, [ready]);

  if (!ready) return <BootScreen />;

  if (initError) {
    return (
      <div id="app-root" className="flex min-h-dvh flex-col bg-canvas">
        <div className="safe-top">
          <div className="mx-auto flex h-14 w-full max-w-3xl items-center px-4">
            <span className="text-xl font-bold leading-7 tracking-[-0.02em] text-ink">Tralo</span>
          </div>
        </div>
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 pt-10">
          <p className="eyebrow">Local storage unavailable</p>
          <h1 className="mt-2 text-2xl font-bold leading-8 tracking-[-0.02em] text-ink">
            Tralo couldn&apos;t open its local vault
          </h1>
          <p className="mt-3 max-w-md text-sm leading-6 text-muted">{initError}</p>
          <p className="mt-2 max-w-md text-sm leading-6 text-muted">
            Private browsing or blocked site data can stop IndexedDB from opening. Allow site data for this page,
            then reload. Nothing was lost; your journal only lives in this browser.
          </p>
          <div className="mt-5">
            <Button variant="primary" onClick={() => window.location.reload()}>
              Reload Tralo
            </Button>
          </div>
        </main>
      </div>
    );
  }

  // First run (no profile in IndexedDB) always starts with onboarding.
  if (needsOnboarding) {
    return (
      <div id="app-root" className="min-h-dvh bg-canvas">
        <Onboarding />
      </div>
    );
  }

  if (locked) {
    return (
      <div id="app-root" className="min-h-dvh bg-canvas">
        <LockScreen />
      </div>
    );
  }

  return (
    <>
      <div id="app-root" className="min-h-dvh bg-canvas">
        <Header />

        <main className="mx-auto w-full max-w-3xl px-4 pb-dock">
          {activeTab === 'journal' ? <JournalView /> : null}
          {activeTab === 'recovery' ? <RecoveryView /> : null}
          {activeTab === 'goals' ? <GoalsView /> : null}
          {activeTab === 'overview' ? <OverviewView /> : null}
        </main>

        <BottomNav />

        {editorTarget ? (
          <Suspense fallback={<div className="fixed inset-0 z-50 bg-canvas" aria-hidden="true" />}>
            <EntryEditor key={editorTarget.key} />
          </Suspense>
        ) : null}

        {settingsOpen ? (
          <Suspense fallback={null}>
            <SettingsSheet open onClose={closeSettings} />
          </Suspense>
        ) : null}
        <ToastHost />
      </div>

      <PrintArchive />
    </>
  );
}

export default function App() {
  return (
    <TraloProvider>
      <AppShell />
    </TraloProvider>
  );
}
