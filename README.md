# <img src="public/icons/icon-192.png" width="44" height="44" alt="Tralo app icon" /> Tralo v1

A private, local-first, iOS-first Progressive Web App for journaling, recovery tracking, goals, and daily habits. Everything lives in the browser's IndexedDB on your device and the app works fully offline once loaded. An optional **Cloud sync** feature lets you upload a sealed backup to Base44 with Google sign-in and restore it on another device — no account is required to use Tralo.

Live at **[https://izem07.github.io/Tralo/](https://izem07.github.io/Tralo/)** — deployed automatically from `main` via GitHub Actions.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173/Tralo/ (no service worker in dev)
```

Production build with the offline service worker:

```bash
npm run build
npm run preview    # http://localhost:4173/Tralo/
```

Other scripts:

| Script | What it does |
| --- | --- |
| `npm run typecheck` | TypeScript project build, no emit |
| `npm run e2e` | Builds, serves `dist/` on `http://localhost:4183/Tralo/`, and runs the end-to-end checks in system Chrome/Chromium |
| `npm run icons` | Regenerates PWA icons and `public/favicon.svg` from scratch (zero dependencies) |

`npm run e2e` covers fresh-origin onboarding and empty states, Look Back priority and Shuffle, profile editing, backup export, Clear All Data, restore from the onboarding importer, encrypted-vault backup and unlock, Markdown import, and encrypted cloud sync across two simulated devices (Google redirect, vault-gated upload, ciphertext-only checks, wrong-passphrase handling, Replace and Merge restore, Clear All Data clearing the session, and sign-out). Base44 is mocked in the E2E suite so tests stay deterministic and offline-safe. Set `E2E_SKIP_BUILD=1` to reuse the existing `dist/`, `E2E_SCREENSHOTS=<dir>` to save screenshots, or `E2E_PORT` to change the preview port. It uses the locally installed Chrome/Chromium (override with `CHROME_PATH`).

The service worker is only registered in the production build, and it precaches the app shell, fonts, icons, and both lazy chunks. After one online visit to the preview/production URL, Tralo launches and works with no network at all.

### Install on iPhone

1. Open [https://izem07.github.io/Tralo/](https://izem07.github.io/Tralo/) on your iPhone (or host the `dist/` folder over HTTPS with the same `/Tralo/` base path).
2. In Safari, tap **Share → Add to Home Screen**.
3. Tralo launches standalone with `viewport-fit=cover`, safe-area padding, and `apple-touch-icon`.

Service workers, Web Crypto, and passkeys require a secure context: HTTPS, or `localhost` during development. Passkeys also need a real hostname, so use `http://localhost:4173/Tralo/` rather than `http://127.0.0.1:4173/Tralo/` when trying passkey unlock locally. Data is stored per origin, so use **Settings → Backup & import** (or **Settings → Cloud sync**) to move a journal between `localhost` and a deployed domain.

## First run

Tralo starts completely empty — there is no seed data. A new origin opens a three-step onboarding sheet before any tab renders:

1. **Display name** (required) — saved locally as the profile and shown subtly in Overview as `Journal of [name]`.
2. **Optional security** (skippable) — set a 4-digit PIN and/or enable the Vault passphrase now, or add them later in Settings.
3. **Start fresh or restore** — `Start Fresh` opens the empty Journal, while `Import Backup` opens the file picker directly for a Tralo `.json` backup or a `.md` / `.txt` journal file.

Every tab has a left-aligned empty state with a clear primary action (`Write First Entry`, `Add Tracker`, `Create Goal`, `Add Habit`, `Import Backup`). The profile name can be edited in Settings, and **Clear All Data** (typing `DELETE` to confirm) wipes every IndexedDB store and all localStorage/sessionStorage keys, then reloads into a clean onboarding screen.

## Cloud sync (optional)

Cloud sync uses **Base44** storage with **Google sign-in**. It uploads a single sealed snapshot and downloads it on another device — it is an encrypted backup/sync, not per-record realtime sync.

1. On the first device, open **Settings → Cloud sync → Sign in with Google**. Base44 only accepts OAuth redirect URLs on its own app domain, so the flow returns to the tiny Base44-hosted bridge (`https://tralo-travel-track.base44.app/`) and the bridge forwards the token back to `/Tralo/`. The access token is saved and immediately stripped from the URL.
2. Turn on **Vault encryption** if it is not already on (cloud sync requires it), then tap **Back up now**. Tralo builds the full JSON backup, encrypts the entire backup JSON with your Vault key (AES-GCM 256), uploads the ciphertext to Base44 private file storage, and writes a small manifest to the `TraloSnapshot` entity.
3. On another device, finish onboarding (`Start Fresh` is fine), open **Settings → Cloud sync → Sign in with Google**, tap **Restore from cloud**, and enter the **Vault passphrase used when the backup was uploaded**. Choose **Merge with this device** or **Replace everything**. Decryption happens locally before anything is written; a wrong passphrase leaves local data untouched.

Notes:

- Both devices must sign in with the same Google account and use the same Vault passphrase to read the snapshot. If you change the Vault passphrase, upload a new backup so the cloud copy is re-sealed under the new key.
- **Clear All Data** wipes IndexedDB, localStorage (including the Base44 token and sync metadata), and sessionStorage on that device, but it does **not** delete the cloud backup. Sign out clears the local session; the cloud snapshot stays until you overwrite it.
- The Base44 App ID is public and defaults to `6b3491144fe56bf9b36bee23` in `src/lib/sync.ts`. Override it at build time with `VITE_BASE44_APP_ID` if you use your own Base44 app. The auth bridge URL defaults to `https://tralo-travel-track.base44.app/` and can be overridden with `VITE_BASE44_AUTH_BRIDGE_URL` (the bridge only forwards tokens to `https://izem07.github.io` or localhost development origins).
- Base44's OAuth callback validates both the initiating domain and the return URL. Tralo opens Base44's login page with no `Referer` (`<meta name="referrer" content="no-referrer">` in `index.html`) and returns through the Base44-hosted bridge; removing either causes Google sign-in to fail with `Domain is not valid`.
- Backend schema lives in [`base44/config.jsonc`](base44/config.jsonc) and [`base44/entities/TraloSnapshot.json`](base44/entities/TraloSnapshot.json), with row-level security limited to the signed-in owner (`created_by_id`). To deploy schema changes:

```bash
npx --yes base44@latest link --app-id 6b3491144fe56bf9b36bee23
npx --yes base44@latest entities push -y
```

- Keep the Base44 app published: its Base44-hosted site (`https://tralo-travel-track.base44.app`) serves the OAuth bridge and its domain is the one Base44 accepts as an OAuth redirect. The bridge is the static page in [`base44/bridge/index.html`](base44/bridge/index.html), published as the app's Base44-hosted site (`dist` deploy). Republish it after editing:

```bash
tar -czf /tmp/tralo-bridge.tar.gz -C base44/bridge index.html
npx --yes base44@latest api fetch POST /api/apps/{app_id}/deploy-dist --form file=@/tmp/tralo-bridge.tar.gz
```

- Base44 private files cannot be deleted by client apps in this setup, so older unreferenced ciphertext files may remain in the app's private storage after repeated uploads. Only the newest manifest is referenced.

## What is inside

- **Journal** — timeline grouped by day, calendar view, periodic **Look Back** recall card, instant search across titles, bodies, tags, and transcripts, notebook/mood/tag filters. Look Back picks the best past entry automatically: (1) the same day in a previous year, (2) the closest past milestone (`1 week`, `1 month`, `3 months`, `6 months`, or `1 year` ago within ±1 day), (3) the oldest entry labelled `Oldest Entry · [date]`, or (4) hides itself when there are no past entries. `Shuffle` cycles through the other past entries when more than one exists. The composer has Zen mode, four templates, a prompt cycler, drag-and-drop photos compressed on a canvas, voice notes via `MediaRecorder`, live `SpeechRecognition` transcription with a graceful fallback, autosaved drafts, and automatic date/timestamp/word count/mood metadata.
- **Recovery** — live day/hour/minute/second tickers, milestones (`24h` through `365d`) with progress bars and slip history. Recording a slip timestamps it, stores trigger notes, resets the timer, and creates a linked entry in the `Recovery` notebook.
- **Goals & Habits** — target-date countdowns, priority, 0–100% progress sliders; a daily habit checklist that resets at local midnight while keeping completion history for streaks and the heatmap.
- **Overview** — `Journal of [name]`, total entries, total words, current writing streak, longest recovery streak, habits completed today, and a plain CSS grid 12-week activity heatmap.
- **Security** — optional E2EE vault (PBKDF2-SHA256, 310,000 iterations → AES-GCM 256), 4-digit PIN (salted SHA-256), optional WebAuthn platform passkey unlock, lock-on-hide, and inactivity auto-lock. Both PIN and vault can be configured during onboarding.
- **Cloud sync** — optional Google sign-in through Base44 with encrypted snapshot upload and cross-device restore. Requires Vault encryption; the whole backup (profile, entries, media, trackers, goals, habits, settings) is sealed before upload and decrypted only on the restoring device. See [Cloud sync (optional)](#cloud-sync-optional).
- **Data ownership** — Profile, **Cloud sync**, and **Backup & import** sit at the top of Settings. Export a full JSON backup (profile, settings, entries, photos and voice notes, goals, habits, recovery trackers, slip history), Markdown with frontmatter, plain text, or a clean print/PDF archive. Import Tralo `.json` backups with merge or replace, plus `.md` and `.txt` files. A JSON backup with a profile updates the local profile automatically; backups are migrated and validated with Zod before touching local data.

## Privacy model in plain terms

- **Local-first by default.** Without Cloud sync, nothing leaves the device. There is no analytics or telemetry, and the app is a static bundle. The Base44 SDK is loaded lazily only when a cloud session exists or sync is used; cloud actions are disabled offline.
- **Cloud sync never uploads plaintext.** The backup JSON — including profile, entries, media, trackers, goals, habits, and settings — is encrypted on the device with your Vault key before upload. The Base44 manifest contains only a snapshot ID, format version, export timestamp, device platform label (e.g. `iPhone / iPad`, `Windows`), the vault PBKDF2 salt/iterations, the private file URI, byte size, and a SHA-256 digest. Base44 also sees the Google account email used to sign in. Your passphrase is never sent; Base44 cannot decrypt the backup.
- **Vault encryption** seals entry title, body, tags, transcript, and mood, plus slip trigger notes and goal notes, into AES-GCM ciphertext *before* they are written to IndexedDB; the plaintext columns are blanked. The passphrase is never stored; only a random salt, iteration count, and a verifier ciphertext live in settings. Wrong passphrases fail to decrypt the verifier.
- **PIN lock** stores only a random salt and a salted SHA-256 hash (4,096 iterations). It gates the UI — it is a convenience lock, not disk encryption. Turn on the vault if you want data encrypted at rest.
- **Media** (compressed photos and voice notes) is stored as blobs in IndexedDB so it stays local. It is encrypted inside JSON backups when the vault is on, but it is not encrypted at rest in IndexedDB by the vault (only text content and notes are). Markdown, text, and print exports are always plain text and are generated only on explicit request while unlocked.
- **Passkeys** are device-bound and are never stored in a backup; restoring a backup with "Replace everything" restores PIN and vault settings but leaves the passkey slot empty.
- **Autosave and locking** — closing/hiding the app flushes the open draft, then locks (when lock-on-hide is on). Locking clears decrypted entries, media URLs, and the in-memory vault key.
- **Forgotten passphrase = unrecoverable content.** That is the point of E2EE; keep an exported backup and your passphrase safe. A cloud snapshot is equally unrecoverable without its Vault passphrase.
- **Google session storage.** Signing in stores the Base44 access token in localStorage (`base44_access_token` and legacy `token`) plus sync metadata (`tralo_sync_meta_v1`). Signing out immediately removes the token, sync metadata, and cached client from this device; Clear All Data does the same as part of its full reset. The app never displays or logs the token.

## Project structure

```
src/
  types/index.ts          Domain types, notebooks, moods, milestones
  lib/
    db.ts                 Dexie schema, validated snapshot loading, atomic writes, full wipe
    crypto.ts             Web Crypto helpers, PBKDF2/AES-GCM vault primitives, PIN hashing
    passkey.ts            WebAuthn platform passkey create/verify
    vault.ts              Seal/open entries, slips, goals (AES-GCM)
    schemas.ts            Zod schemas for every stored/imported record and backup
    migrations.ts         Schema versioning and v0 → v1 backup migration
    export.ts             JSON backup, Markdown, TXT, text/markdown import parsers
    sync.ts               Lazy Base44 client, Google sign-in, sealed snapshot upload/download, sync metadata
    lookback.ts           Look Back priority selection (anniversary → milestone → oldest)
    media.ts              Canvas image compression, audio mime selection
    recovery.ts           Streak and milestone math
    dates.ts, hooks.ts, prompts.ts, utils.ts
  store/TraloContext.tsx  App state, profile, onboarding, optimistic updates, lock, vault, import, cloud sync, wipe
  components/
    Header, BottomNav, LockScreen, Onboarding, SettingsSheet, ImportDialog, CloudRestoreDialog, PrintArchive
    useImportFlow.ts      Shared JSON/Markdown/TXT import state for Settings and onboarding
    journal/  JournalView, LookBackCard, CalendarView, EntryRow, EntryEditor
    recovery/ RecoveryView, TrackerSheet, SlipSheet
    goals/    GoalsView, GoalSheet, HabitSheet
    overview/ OverviewView
    ui/       Sheet (bottom sheet mobile / dialog desktop), Button, ConfirmDialog, ToastHost
  index.css               Tailwind v4 theme, base styles, utilities, print stylesheet
  App.tsx, main.tsx
base44/
  config.jsonc            Base44 project config
  entities/TraloSnapshot.json  Owner-only RLS manifest schema for cloud backups
  bridge/index.html       Base44-hosted OAuth relay back to the GitHub Pages app
scripts/
  generate-icons.mjs      Zero-dependency PNG icon + favicon generator
  e2e.mjs                 Playwright E2E checks against the production preview
public/icons/               Generated PWA icons
```

The editor and settings/backup sheet are code-split and prefetched once the app is idle, so the launch bundle contains only the shell and the active tab's data layer. All storage writes are optimistic in React state and persisted to IndexedDB immediately after.

## Design system notes

- Palette: canvas `#0F1115`, surfaces `#161920` / `#1C2029`, accent `#E5B94C`, borders `rgba(255,255,255,0.08)`, text `#F4F4F5` / `#9CA3AF` / `#6B7280`, success `#34D399`, danger `#F87171`.
- Inter for UI and prose (tight `-0.02em` headings); JetBrains Mono only for dates, timestamps, counters, word counts, and numeric stats.
- No gradients except the wordmark's SVG fade mask, no glow shadows, no emojis, no card-in-card nesting. Lists use 1px horizontal dividers on the canvas.
- Empty states and the onboarding steps are left-aligned; the onboarding card docks as a bottom sheet on mobile and a centered dialog on desktop.
- Bottom sheets on mobile become centered dialogs at `sm` and up; the bottom nav is a floating frosted pill with `env(safe-area-inset-bottom)`.
