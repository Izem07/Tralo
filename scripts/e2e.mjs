import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/*
 * Tralo end-to-end checks.
 * Runs the production build against `vite preview`, then drives system Chrome/Chromium with playwright-core.
 * Usage: npm run e2e   (set E2E_SKIP_BUILD=1 to reuse dist, E2E_SCREENSHOTS=<dir> for screenshots)
 */

const root = process.cwd();
const port = Number(process.env.E2E_PORT ?? 4183);
const baseURL = `http://localhost:${port}/Tralo/`;
const shotsDir = process.env.E2E_SCREENSHOTS ? join(root, process.env.E2E_SCREENSHOTS) : null;

const consoleErrors = [];
let currentTest = 'setup';

function logStep(message) {
  console.log(`\n  • ${message}`);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function toLocalKey(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function addDaysLocal(date, amount) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount, 12, 0, 0, 0);
}

function subtractMonthsLocal(date, months) {
  const day = date.getDate();
  const target = new Date(date.getFullYear(), date.getMonth(), 1, 12, 0, 0, 0);
  target.setMonth(target.getMonth() - months);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day, lastDay));
  return target;
}

function sameDayYearsAgo(date, years) {
  const y = date.getFullYear() - years;
  const month = date.getMonth();
  const day = Math.min(date.getDate(), new Date(y, month + 1, 0).getDate());
  const candidate = new Date(y, month, day, 12, 0, 0, 0);
  if (candidate.getMonth() !== month || candidate.getDate() !== date.getDate()) return null;
  return candidate;
}

function findChromeExecutable() {
  const localAppData = process.env.LOCALAPPDATA;
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    localAppData ? join(localAppData, 'Google/Chrome/Application/chrome.exe') : null,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate));
}

async function maybeScreenshot(page, name) {
  if (!shotsDir) return;
  mkdirSync(shotsDir, { recursive: true });
  await page.screenshot({ path: join(shotsDir, `${name}.png`), fullPage: false });
}

async function waitForPath(url, timeoutMs = 25_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return true;
    } catch {
      // Server is still starting.
    }
    await sleep(200);
  }
  return false;
}

function startPreviewServer() {
  const viteBin = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(
    process.execPath,
    [viteBin, 'preview', '--host', 'localhost', '--port', String(port), '--strictPort'],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  return { child, getStderr: () => stderr };
}

async function newPage(browser, label) {
  const context = await browser.newContext({
    viewport: { width: 430, height: 932 },
    permissions: ['microphone'],
    acceptDownloads: true,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  page.on('console', (message) => {
    const type = message.type();
    if (type === 'error' || type === 'warning') {
      consoleErrors.push(`[${label}] console.${type}: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => {
    consoleErrors.push(`[${label}] pageerror: ${error.message}`);
  });
  return { context, page };
}

async function readIdb(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('tralo-vault');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const readStore = (name, mode) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(name, 'readonly');
        const store = tx.objectStore(name);
        let request;
        if (mode === 'count') request = store.count();
        else if (mode === 'get') request = store.get('app');
        else request = store.getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const names = Array.from(db.objectStoreNames);
    const counts = {};
    for (const name of names) counts[name] = await readStore(name, 'count');
    const settings = names.includes('settings') ? await readStore('settings', 'get') : null;
    const entries = names.includes('entries') ? await readStore('entries', 'all') : [];
    const media = names.includes('media')
      ? (await readStore('media', 'all')).map((item) => ({
          id: item.id,
          entryId: item.entryId,
          kind: item.kind,
          mime: item.mime,
          size: item.blob?.size ?? null,
        }))
      : [];
    const trackers = names.includes('trackers') ? await readStore('trackers', 'all') : [];
    const goals = names.includes('goals') ? await readStore('goals', 'all') : [];
    const habits = names.includes('habits') ? await readStore('habits', 'all') : [];
    db.close();
    return { storeNames: names, counts, settings, entries, media, trackers, goals, habits };
  });
}

async function onboardingStepOne(page, name) {
  await page.getByRole('heading', { name: 'Set up your journal' }).waitFor();
  if (name !== undefined) await page.locator('#onboarding-name').fill(name);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('heading', { name: 'Lock this device' }).waitFor();
}

async function skipSecurity(page) {
  await page.getByRole('button', { name: 'Skip for now', exact: true }).click();
  await page.getByRole('heading', { name: 'Start fresh or restore' }).waitFor();
}

async function startFreshFromOnboarding(page) {
  await page.getByRole('button', { name: 'Start Fresh' }).click();
  await page.getByRole('heading', { level: 1, name: 'Journal', exact: true }).waitFor();
}

async function openSettings(page) {
  await page.getByRole('button', { name: 'Settings and backup' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings & backup' });
  await dialog.waitFor();
  return dialog;
}

async function closeSettings(dialog) {
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
}

function editorDialog(page) {
  return page.getByRole('dialog', { name: /(New|Edit) journal entry/ });
}

async function switchTab(page, name) {
  await page.locator('nav[aria-label="Primary"]').getByRole('button', { name }).click();
  await page.waitForTimeout(80);
}

async function overviewNameText(page) {
  const line = page.locator('#app-root main p').filter({ hasText: 'Journal of' }).first();
  await line.waitFor({ state: 'visible' });
  return (await line.innerText()).replace(/\s+/g, ' ').trim();
}

async function expectOverviewName(page, expected) {
  const text = await overviewNameText(page);
  assert(text === `Journal of ${expected}`, `Expected Overview name line "Journal of ${expected}", got "${text}".`);
}

async function lookBackState(page) {
  const heading = page.locator('#look-back-heading');
  if ((await heading.count()) === 0) return { visible: false };
  const button = page.locator('[data-lookback-kind]').first();
  return {
    visible: true,
    kind: await button.getAttribute('data-lookback-kind'),
    label: (await button.locator('span.font-mono').first().innerText()).replace(/\s+/g, ' ').trim(),
    title: (await button.locator('span.truncate').first().innerText()).trim(),
    shuffleCount: await page.getByRole('button', { name: 'Shuffle', exact: true }).count(),
  };
}

async function importMarkdownViaSettings(page, filename, title, dateKey, body) {
  const dialog = await openSettings(page);
  const markdown = `---\ntitle: ${title}\ndate: ${dateKey}\nnotebook: Daily Log\ntags: [imported]\n---\n${body}\n`;
  await dialog.locator('input[type="file"]').setInputFiles({
    name: filename,
    mimeType: 'text/markdown',
    buffer: Buffer.from(markdown, 'utf8'),
  });
  await dialog.getByRole('status').filter({ hasText: /Imported 1 entry/ }).waitFor();
  await closeSettings(dialog);
  await page.getByRole('button', { name: `Open entry: ${title}` }).waitFor();
}

/* ------------------------------------------------------------------ */
/* Scenario 1: clean onboarding, empty states, Look Back, backup/clear/restore */
/* ------------------------------------------------------------------ */

async function scenarioMain(browser, dates) {
  currentTest = 'scenario-main';
  console.log(`\nScenario 1 — onboarding, empty states, Look Back, backup/clear/restore`);
  const { context, page } = await newPage(browser, 'main');
  try {
    logStep('Fresh origin opens onboarding with zero pre-populated data');
    await page.goto(baseURL, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Set up your journal' }).waitFor();
    assert(await page.getByText('Step 1 of 3').isVisible(), 'Onboarding should show step 1 of 3.');
    const fresh = await readIdb(page);
    assert(fresh.counts.entries === 0, `Expected 0 entries, got ${fresh.counts.entries}.`);
    assert(fresh.counts.trackers === 0, `Expected 0 trackers, got ${fresh.counts.trackers}.`);
    assert(fresh.counts.goals === 0, `Expected 0 goals, got ${fresh.counts.goals}.`);
    assert(fresh.counts.habits === 0, `Expected 0 habits, got ${fresh.counts.habits}.`);
    assert(fresh.counts.media === 0, `Expected 0 media, got ${fresh.counts.media}.`);
    assert(fresh.settings?.profile === null, 'Fresh settings should have no profile yet.');
    assert(!(await page.getByRole('heading', { level: 1, name: 'Journal', exact: true }).count()), 'App tabs must not render before onboarding.');
    await maybeScreenshot(page, '01-onboarding-step1');

    logStep('Display name is required');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByText('Enter a display name to continue.').waitFor();
    assert(await page.getByRole('heading', { name: 'Set up your journal' }).isVisible(), 'Empty name should stay on step 1.');

    logStep('Skip optional security and Start Fresh into clean empty states');
    await onboardingStepOne(page, 'Alex');
    await page.getByRole('switch', { name: 'Set a 4-digit PIN' }).waitFor();
    await maybeScreenshot(page, '02-onboarding-step2');
    await skipSecurity(page);
    assert(await page.getByRole('button', { name: 'Start Fresh' }).isVisible(), 'Start Fresh should be visible.');
    assert(await page.getByRole('button', { name: 'Import Backup' }).isVisible(), 'Import Backup should be visible.');
    await maybeScreenshot(page, '03-onboarding-step3');
    await startFreshFromOnboarding(page);

    await page.getByRole('button', { name: 'Write First Entry' }).waitFor();
    await page.getByRole('button', { name: 'Import Backup' }).waitFor();
    assert((await page.locator('#look-back-heading').count()) === 0, 'Look Back must be hidden with 0 entries.');
    assert((await page.getByRole('button', { name: /^Open entry:/ }).count()) === 0, 'Fresh Journal should be empty.');
    await maybeScreenshot(page, '04-journal-empty');

    await switchTab(page, 'Recovery');
    await page.getByRole('button', { name: 'Add Tracker' }).waitFor();
    assert(await page.getByText('Nothing to outrun yet').isVisible(), 'Recovery should show its empty state.');
    await maybeScreenshot(page, '05-recovery-empty');

    await switchTab(page, 'Goals');
    await page.getByRole('button', { name: 'Create Goal' }).waitFor();
    await page.getByRole('button', { name: 'Add Habit' }).waitFor();
    assert(await page.getByText('No goals yet').isVisible(), 'Goals should show its empty state.');
    assert(await page.getByText('No daily habits yet').isVisible(), 'Habits should show its empty state.');
    await maybeScreenshot(page, '06-goals-empty');

    await switchTab(page, 'Overview');
    await expectOverviewName(page, 'Alex');
    await page.getByRole('button', { name: 'Write First Entry' }).waitFor();
    await page.getByRole('button', { name: 'Import Backup' }).waitFor();
    assert(await page.getByText('Nothing to summarize yet').isVisible(), 'Overview should show its empty state.');
    await maybeScreenshot(page, '07-overview-empty');

    logStep('Look Back stays hidden with only one entry written today');
    await switchTab(page, 'Journal');
    await page.getByRole('button', { name: 'Write First Entry' }).click();
    const newEntryDialog = editorDialog(page);
    await newEntryDialog.waitFor();
    await newEntryDialog.getByLabel('Entry title').fill("Today's quiet start");
    await newEntryDialog.getByLabel('Entry body').fill('A first honest line written today with a few extra words.');
    await newEntryDialog.getByRole('button', { name: 'Save', exact: true }).click();
    await newEntryDialog.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: "Open entry: Today's quiet start" }).waitFor();
    assert((await page.locator('#look-back-heading').count()) === 0, 'Look Back must hide when only today has an entry.');
    assert((await page.getByRole('heading', { name: 'On this day' }).count()) === 0, 'Legacy On This Day section should be gone.');

    logStep('Look Back fallback shows Oldest Entry, then milestone, then exact year-ago priority');
    await importMarkdownViaSettings(page, 'older-note.md', 'Older note', dates.fortyDaysAgoKey, 'A memory from forty days ago.');
    let lookBack = await lookBackState(page);
    assert(lookBack.visible, 'Look Back should appear when a past entry exists.');
    assert(lookBack.kind === 'oldest', `Expected oldest fallback, got ${lookBack.kind}.`);
    assert(lookBack.label === 'Oldest Entry · ' + dates.fortyDaysAgoMedium, `Expected Oldest Entry label, got "${lookBack.label}".`);
    assert(lookBack.title === 'Older note', `Expected oldest entry title, got "${lookBack.title}".`);
    assert(lookBack.shuffleCount === 0, 'Shuffle should hide when only one past entry exists.');

    await importMarkdownViaSettings(page, 'one-month.md', 'One month check-in', dates.oneMonthAgoKey, 'A check-in from about one month ago.');
    lookBack = await lookBackState(page);
    assert(lookBack.kind === 'milestone', `Expected milestone pick, got ${lookBack.kind}.`);
    assert(lookBack.label.startsWith('1 month ago · '), `Expected 1 month ago label, got "${lookBack.label}".`);
    assert(lookBack.title === 'One month check-in', `Expected milestone entry, got "${lookBack.title}".`);
    assert(lookBack.shuffleCount === 1, 'Shuffle should be available with multiple past entries.');

    await importMarkdownViaSettings(page, 'year-ago.md', 'One year ago today', dates.yearAgoKey, 'The same day, one year earlier.');
    lookBack = await lookBackState(page);
    assert(lookBack.kind === 'anniversary', `Expected anniversary pick, got ${lookBack.kind}.`);
    assert(lookBack.label.startsWith(`${dates.yearAgoCount} ${dates.yearAgoCount === 1 ? 'year' : 'years'} ago · `), `Expected anniversary label, got "${lookBack.label}".`);
    assert(lookBack.title === 'One year ago today', `Expected year-ago entry, got "${lookBack.title}".`);
    await maybeScreenshot(page, '08-journal-lookback');

    logStep('Shuffle cycles through past entries');
    await page.getByRole('button', { name: 'Shuffle', exact: true }).click();
    lookBack = await lookBackState(page);
    assert(lookBack.kind === 'milestone' && lookBack.title === 'One month check-in', `Shuffle 1 should cycle to milestone, got ${lookBack.kind}/${lookBack.title}.`);
    await page.getByRole('button', { name: 'Shuffle', exact: true }).click();
    lookBack = await lookBackState(page);
    assert(lookBack.kind === 'past' && lookBack.title === 'Older note', `Shuffle 2 should cycle to the other past entry, got ${lookBack.kind}/${lookBack.title}.`);
    assert(lookBack.label.startsWith('From your journal · '), `Shuffled past entry should be labelled clearly, got "${lookBack.label}".`);
    await page.getByRole('button', { name: 'Shuffle', exact: true }).click();
    lookBack = await lookBackState(page);
    assert(lookBack.kind === 'anniversary' && lookBack.title === 'One year ago today', `Shuffle 3 should cycle back to anniversary, got ${lookBack.kind}/${lookBack.title}.`);

    logStep('Edit profile name in Settings and verify subtle Overview name');
    let settings = await openSettings(page);
    await settings.getByLabel('Display name').fill('Alex Rivera');
    await settings.getByRole('button', { name: 'Save name' }).click();
    await page.waitForFunction(() => document.querySelector('input#settings-name')?.value === 'Alex Rivera');
    await closeSettings(settings);
    await switchTab(page, 'Overview');
    await expectOverviewName(page, 'Alex Rivera');
    await switchTab(page, 'Journal');

    logStep('Create photo + voice entry, recovery tracker with slip, goal and habit');
    await page.getByRole('button', { name: 'Quick capture — new journal entry' }).click();
    const mediaDialog = editorDialog(page);
    await mediaDialog.waitFor();
    await mediaDialog.getByLabel('Entry title').fill('Photo and voice day');
    await mediaDialog.getByLabel('Entry body').fill('A photo and a voice note to remember this day.');
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    await mediaDialog.locator('input[type="file"][accept="image/*"]').setInputFiles({
      name: 'memory.png',
      mimeType: 'image/png',
      buffer: png,
    });
    await mediaDialog.getByText('1/8 attached').waitFor();
    await mediaDialog.getByRole('button', { name: 'Record', exact: true }).click();
    const stopButton = mediaDialog.locator('button').filter({ hasText: 'Stop' });
    await stopButton.waitFor();
    await sleep(700);
    await stopButton.click();
    await mediaDialog.locator('audio[aria-label="Voice note recording"]').waitFor({ timeout: 20_000 });
    await mediaDialog.getByRole('button', { name: 'Save', exact: true }).click();
    await mediaDialog.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Open entry: Photo and voice day' }).waitFor();

    await switchTab(page, 'Recovery');
    await page.getByRole('button', { name: 'Add Tracker', exact: true }).click();
    const trackerDialog = page.getByRole('dialog', { name: 'Add tracker' });
    await trackerDialog.waitFor();
    await trackerDialog.locator('#tracker-name').fill('Late-night scrolling');
    await trackerDialog.getByRole('button', { name: 'Add tracker', exact: true }).click();
    await trackerDialog.waitFor({ state: 'detached' });
    await page.getByText('Late-night scrolling').first().waitFor();
    await page.getByRole('button', { name: 'Record a slip' }).click();
    const slipDialog = page.getByRole('dialog', { name: 'Record a slip' });
    await slipDialog.waitFor();
    await slipDialog.locator('#slip-note').fill('Stress after a long day');
    await slipDialog.getByRole('button', { name: 'Log slip & reset timer' }).click();
    await slipDialog.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Slip history' }).waitFor();

    await switchTab(page, 'Goals');
    await page.getByRole('button', { name: 'Create Goal' }).click();
    const goalDialog = page.getByRole('dialog', { name: 'Add goal' });
    await goalDialog.waitFor();
    await goalDialog.locator('#goal-title').fill('Finish a 5K');
    await goalDialog.getByRole('button', { name: 'High', exact: true }).click();
    await goalDialog.getByRole('button', { name: 'Add goal', exact: true }).click();
    await goalDialog.waitFor({ state: 'detached' });
    await page.locator('#app-root main').getByText('Finish a 5K').first().waitFor();
    await page.getByRole('button', { name: 'Add Habit', exact: true }).click();
    const habitDialog = page.getByRole('dialog', { name: 'Add daily habit' });
    await habitDialog.waitFor();
    await habitDialog.locator('#habit-title').fill('Morning walk');
    await habitDialog.getByRole('button', { name: 'Add habit', exact: true }).click();
    await habitDialog.waitFor({ state: 'detached' });
    await page.getByRole('checkbox', { name: /Mark as done: Morning walk/ }).click();
    await page.getByRole('checkbox', { name: /Mark as not done: Morning walk/ }).waitFor();

    const beforeExport = await readIdb(page);
    assert(beforeExport.counts.entries === 6, `Expected 6 entries before export, got ${beforeExport.counts.entries}.`);
    assert(beforeExport.media.length === 2, `Expected 2 media assets, got ${beforeExport.media.length}.`);
    assert(beforeExport.media.some((item) => item.kind === 'image' && item.size > 0), 'Photo blob missing.');
    assert(beforeExport.media.some((item) => item.kind === 'audio' && item.size > 0), 'Voice blob missing.');
    assert(beforeExport.counts.goals === 1 && beforeExport.counts.habits === 1, 'Expected 1 goal and 1 habit.');
    assert(beforeExport.trackers.length === 1 && beforeExport.trackers[0].slips.length === 1, 'Expected one tracker with one slip.');

    logStep('Export full JSON backup and verify its contents');
    settings = await openSettings(page);
    await maybeScreenshot(page, '09-settings-top');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      settings.getByRole('button', { name: /JSON backup/ }).click(),
    ]);
    const backupPath = await download.path();
    assert(backupPath, 'Backup download did not produce a file.');
    const backupText = readFileSync(backupPath, 'utf8');
    const backupBuffer = Buffer.from(backupText, 'utf8');
    const backup = JSON.parse(backupText);
    assert(backup.app === 'Tralo' && backup.kind === 'tralo-backup' && backup.version === 1, 'Unexpected backup envelope.');
    assert(backup.settings.profile?.name === 'Alex Rivera', 'Backup should include the profile.');
    assert(backup.settings.vault.enabled === false, 'Vault should be off in this scenario.');
    assert(backup.data.entries.length === 6, `Backup should have 6 entries, got ${backup.data.entries.length}.`);
    assert(backup.data.media.length === 2, `Backup should have 2 media files, got ${backup.data.media.length}.`);
    assert(backup.data.media.every((item) => item.dataBase64.length > 0 && item.encrypted === false), 'Media blobs should be included unencrypted.');
    assert(backup.data.media.some((item) => item.kind === 'image') && backup.data.media.some((item) => item.kind === 'audio'), 'Backup should include photo and voice blobs.');
    const backupPhotoEntry = backup.data.entries.find((entry) => entry.title === 'Photo and voice day');
    assert(backupPhotoEntry && backupPhotoEntry.imageIds.length === 1 && backupPhotoEntry.voiceId, 'Photo/voice entry should reference both assets.');
    assert(backup.data.trackers.length === 1 && backup.data.trackers[0].slips.length === 1, 'Backup should include tracker slip history.');
    assert(backup.data.trackers[0].slips[0].triggerNote.includes('Stress after a long day'), 'Slip trigger note missing from backup.');
    assert(backup.data.goals.length === 1 && backup.data.goals[0].title === 'Finish a 5K' && backup.data.goals[0].priority === 'High', 'Goal missing from backup.');
    assert(backup.data.habits.length === 1 && backup.data.habits[0].title === 'Morning walk' && backup.data.habits[0].completions.includes(dates.todayKey), 'Habit history missing from backup.');

    logStep('Clear All Data requires DELETE, wipes IndexedDB + storage, and reloads into onboarding');
    await page.evaluate(() => {
      window.localStorage.setItem('tralo-e2e-marker', 'clear-me');
      window.sessionStorage.setItem('tralo-e2e-marker', 'clear-me');
    });
    await settings.getByRole('button', { name: 'Clear all data' }).click();
    const clearDialog = page.getByRole('dialog', { name: 'Clear all data?' });
    await clearDialog.waitFor();
    const clearButton = clearDialog.getByRole('button', { name: 'Clear everything' });
    assert(await clearButton.isDisabled(), 'Clear everything must be disabled until DELETE is typed.');
    await clearDialog.getByLabel('Type DELETE to confirm').fill('DELETE');
    assert(await clearButton.isEnabled(), 'Clear everything should enable after typing DELETE.');
    await clearButton.click();
    await page.getByRole('heading', { name: 'Set up your journal' }).waitFor({ timeout: 20_000 });
    await page.getByText('Step 1 of 3').waitFor();
    const cleared = await readIdb(page);
    assert(cleared.counts.entries === 0 && cleared.counts.trackers === 0 && cleared.counts.goals === 0 && cleared.counts.habits === 0 && cleared.counts.media === 0, 'Clear All Data should empty every store.');
    assert(cleared.settings?.profile === null, 'Clear All Data should remove the profile.');
    const storageKeys = await page.evaluate(() => ({
      local: Object.keys(window.localStorage),
      session: Object.keys(window.sessionStorage),
    }));
    assert(storageKeys.local.length === 0 && storageKeys.session.length === 0, 'Clear All Data should clear localStorage and sessionStorage.');
    assert((await page.locator('#onboarding-name').inputValue()) === '', 'Onboarding should start clean after clearing data.');

    logStep('Onboarding Import Backup opens the importer directly and restores everything');
    await onboardingStepOne(page, 'Temporary Name');
    await skipSecurity(page);
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Import Backup' }).click(),
    ]);
    await chooser.setFiles({
      name: 'tralo-journal-backup.json',
      mimeType: 'application/json',
      buffer: backupBuffer,
    });
    const importDialog = page.getByRole('dialog', { name: 'Import backup' });
    await importDialog.waitFor();
    const importSummary = (await importDialog.innerText()).replace(/\s+/g, ' ');
    assert(importSummary.includes('Profile: Alex Rivera'), `Import summary should show backup profile, got "${importSummary}".`);
    assert(importSummary.includes('6 entries'), 'Import summary should show six entries.');
    await importDialog.getByRole('radio', { name: /Replace everything/i }).click();
    await importDialog.getByRole('button', { name: 'Replace everything', exact: true }).click();
    await page.getByRole('heading', { level: 1, name: 'Journal', exact: true }).waitFor({ timeout: 20_000 });
    assert((await page.locator('#onboarding-name').count()) === 0, 'Onboarding should close after importing a backup with a profile.');

    await page.getByRole('button', { name: 'Open entry: Photo and voice day' }).waitFor();
    assert((await page.getByRole('button', { name: /^Open entry:/ }).count()) === 6, 'Import should restore all 6 entries.');
    lookBack = await lookBackState(page);
    assert(lookBack.visible && lookBack.kind === 'anniversary' && lookBack.title === 'One year ago today', 'Restored Look Back should surface the year-ago entry.');

    const restored = await readIdb(page);
    assert(restored.settings?.profile?.name === 'Alex Rivera', 'Backup import should restore the profile automatically.');
    assert(restored.counts.entries === 6 && restored.counts.goals === 1 && restored.counts.habits === 1 && restored.counts.trackers === 1 && restored.counts.media === 2, `Restored IDB counts unexpected: ${JSON.stringify(restored.counts)}.`);
    assert(restored.trackers[0].slips.length === 1, 'Slip history should be restored.');
    assert(restored.media.some((item) => item.kind === 'image' && item.size > 0) && restored.media.some((item) => item.kind === 'audio' && item.size > 0), 'Photo and voice blobs should be restored.');

    await switchTab(page, 'Overview');
    await expectOverviewName(page, 'Alex Rivera');
    await switchTab(page, 'Recovery');
    await page.getByText('Late-night scrolling').first().waitFor();
    await page.getByRole('button', { name: 'Slip history' }).click();
    await page.locator('#app-root main').getByText('Stress after a long day').first().waitFor();
    await switchTab(page, 'Goals');
    await page.locator('#app-root main').getByText('Finish a 5K').first().waitFor();
    await page.getByRole('checkbox', { name: /Mark as not done: Morning walk/ }).waitFor();
    await switchTab(page, 'Journal');

    logStep('Restored media renders in the editor');
    await page.getByRole('button', { name: 'Open entry: Photo and voice day' }).click();
    const restoredEditor = editorDialog(page);
    await restoredEditor.waitFor();
    await restoredEditor.getByRole('button', { name: 'View photo full size' }).waitFor();
    await restoredEditor.locator('audio[aria-label="Voice note recording"]').waitFor();
    await restoredEditor.getByRole('button', { name: 'Close editor' }).click();
    await restoredEditor.waitFor({ state: 'detached' });

    logStep('Importing a backup with a profile updates an edited local name in Settings');
    settings = await openSettings(page);
    await settings.getByLabel('Display name').fill('Temporary');
    await settings.getByRole('button', { name: 'Save name' }).click();
    await page.waitForFunction(() => document.querySelector('input#settings-name')?.value === 'Temporary');
    await closeSettings(settings);
    await switchTab(page, 'Overview');
    await expectOverviewName(page, 'Temporary');
    settings = await openSettings(page);
    await settings.locator('input[type="file"]').setInputFiles({
      name: 'tralo-journal-backup.json',
      mimeType: 'application/json',
      buffer: backupBuffer,
    });
    const mergeDialog = page.getByRole('dialog', { name: 'Import backup' });
    await mergeDialog.waitFor();
    assert((await mergeDialog.innerText()).includes('Profile: Alex Rivera'), 'Merge import should preview the backup profile.');
    await mergeDialog.getByRole('button', { name: 'Merge backup', exact: true }).click();
    await mergeDialog.waitFor({ state: 'detached' });
    await settings.getByRole('status').filter({ hasText: /Backup imported/ }).waitFor();
    await closeSettings(settings);
    await switchTab(page, 'Overview');
    await expectOverviewName(page, 'Alex Rivera');
    const afterMerge = await readIdb(page);
    assert(afterMerge.counts.entries === 6, `Merge should not duplicate entries, got ${afterMerge.counts.entries}.`);

    logStep('Reload preserves the restored profile and data');
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('heading', { level: 1, name: 'Journal', exact: true }).waitFor();
    assert((await page.locator('#onboarding-name').count()) === 0, 'Reload should not return to onboarding.');
    await page.getByRole('button', { name: 'Open entry: Photo and voice day' }).waitFor();
    await switchTab(page, 'Overview');
    await expectOverviewName(page, 'Alex Rivera');
    await maybeScreenshot(page, '10-overview-populated');
  } catch (error) {
    await maybeScreenshot(page, 'failure-main').catch(() => {});
    throw error;
  } finally {
    await context.close();
  }
}

/* ------------------------------------------------------------------ */
/* Scenario 2: onboarding PIN + vault encryption, lock/unlock, encrypted backup */
/* ------------------------------------------------------------------ */

async function scenarioSecurity(browser) {
  currentTest = 'scenario-security';
  console.log(`\nScenario 2 — onboarding security, vault encryption, lock/unlock`);
  const { context, page } = await newPage(browser, 'security');
  try {
    logStep('Set PIN and Vault passphrase during onboarding');
    await page.goto(baseURL, { waitUntil: 'networkidle' });
    await onboardingStepOne(page, 'Maya');
    await page.getByRole('switch', { name: 'Set a 4-digit PIN' }).click();
    await page.locator('#onboarding-pin').fill('2468');
    await page.locator('#onboarding-pin-confirm').fill('2468');
    await page.getByRole('switch', { name: 'Enable vault encryption' }).click();
    await page.locator('#onboarding-vault').fill('correct horse battery');
    await page.locator('#onboarding-vault-confirm').fill('correct horse battery');
    await maybeScreenshot(page, '11-onboarding-security');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('heading', { name: 'Start fresh or restore' }).waitFor();
    assert(await page.getByText('4-digit PIN on · Vault encryption on').isVisible(), 'Step 3 should summarize chosen security.');
    await startFreshFromOnboarding(page);
    await page.locator('[aria-label="Encrypted on this device."]').waitFor();

    logStep('Vault encrypts new entries at rest');
    await page.getByRole('button', { name: 'Write First Entry' }).click();
    const editor = editorDialog(page);
    await editor.waitFor();
    await editor.getByLabel('Entry title').fill('Secret thought');
    await editor.getByLabel('Entry body').fill('plaintext-canary-xyz should never hit IndexedDB.');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await editor.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Open entry: Secret thought' }).waitFor();

    const encrypted = await readIdb(page);
    assert(encrypted.settings?.vault?.enabled === true, 'Vault should be enabled in settings.');
    assert(Boolean(encrypted.settings?.security?.pinHash), 'PIN hash should be stored in settings.');
    assert(encrypted.entries.length === 1, 'Expected one stored entry.');
    assert(encrypted.entries[0].encrypted === true && Boolean(encrypted.entries[0].ciphertext), 'Stored entry should be encrypted.');
    assert(encrypted.entries[0].body === '' && encrypted.entries[0].title === '', 'Encrypted entry should blank plaintext fields.');
    assert(!JSON.stringify(encrypted.entries).includes('plaintext-canary-xyz'), 'Plaintext canary leaked into IndexedDB.');

    logStep('Encrypted JSON backup includes profile and keeps content sealed');
    let settings = await openSettings(page);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      settings.getByRole('button', { name: /JSON backup/ }).click(),
    ]);
    const backupPath = await download.path();
    assert(backupPath, 'Encrypted backup download missing.');
    const backupText = readFileSync(backupPath, 'utf8');
    const backup = JSON.parse(backupText);
    assert(backup.settings.profile?.name === 'Maya', 'Encrypted backup should include profile.');
    assert(backup.settings.vault.enabled === true, 'Encrypted backup should keep vault enabled.');
    assert(backup.data.entries[0].encrypted === true && backup.data.entries[0].body === '', 'Encrypted backup entry should be sealed.');
    assert(!backupText.includes('plaintext-canary-xyz'), 'Plaintext canary leaked into JSON backup.');
    await closeSettings(settings);

    logStep('Manual lock requires PIN then passphrase to unlock');
    await page.getByRole('button', { name: 'Lock app' }).click();
    await page.getByRole('heading', { name: 'Enter your PIN' }).waitFor();
    for (const digit of ['2', '4', '6', '8']) {
      await page.getByRole('button', { name: `Digit ${digit}` }).click();
    }
    await page.getByRole('heading', { name: 'Enter your vault passphrase' }).waitFor();
    await page.locator('#vault-passphrase').fill('correct horse battery');
    await page.getByRole('button', { name: 'Unlock vault' }).click();
    await page.getByRole('heading', { level: 1, name: 'Journal', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Open entry: Secret thought' }).waitFor();
    assert((await page.locator('#app-root main').innerText()).includes('plaintext-canary-xyz'), 'Decrypted entry should show after unlock.');

    logStep('Reload re-locks the encrypted vault and unlocks again');
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Enter your PIN' }).waitFor();
    assert((await page.locator('#onboarding-name').count()) === 0, 'Reload with a profile must not show onboarding.');
    for (const digit of ['2', '4', '6', '8']) {
      await page.getByRole('button', { name: `Digit ${digit}` }).click();
    }
    await page.getByRole('heading', { name: 'Enter your vault passphrase' }).waitFor();
    await page.locator('#vault-passphrase').fill('correct horse battery');
    await page.getByRole('button', { name: 'Unlock vault' }).click();
    await page.getByRole('heading', { level: 1, name: 'Journal', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Open entry: Secret thought' }).waitFor();
  } catch (error) {
    await maybeScreenshot(page, 'failure-security').catch(() => {});
    throw error;
  } finally {
    await context.close();
  }
}

/* ------------------------------------------------------------------ */
/* Cloud sync mocks: an in-memory Base44 for deterministic E2E checks  */
/* ------------------------------------------------------------------ */

const BASE44_APP_ID = '6b3491144fe56bf9b36bee23';
const E2E_CLOUD_TOKEN = 'e2e-google-token';
const E2E_BRIDGE_ORIGIN = 'https://tralo-travel-track.base44.app';
const bridgeHtmlPath = join(root, 'base44', 'bridge', 'index.html');

function createCloudBackend() {
  return {
    records: [],
    files: new Map(),
    uploads: [],
    bridgeVisits: 0,
    nextId: 1,
    unexpected: [],
  };
}

async function installBase44Mock(context, backend) {
  const apiPrefix = `/api/apps/${BASE44_APP_ID}`;
  const jsonHeaders = { 'content-type': 'application/json', 'access-control-allow-origin': '*' };

  await context.route('https://base44.app/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      'access-control-allow-headers':
        request.headers()['access-control-request-headers'] ||
        'authorization,content-type,x-app-id',
      'access-control-max-age': '600',
    };

    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors, body: '' });
      return;
    }

    const redirectBack = async (target, label) => {
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
        body: `<!doctype html><script>location.replace(${JSON.stringify(target)});</script>${label}`,
      });
    };

    if (url.pathname === '/api/apps/auth/login' && method === 'GET') {
      if (url.searchParams.get('app_id') !== BASE44_APP_ID) {
        backend.unexpected.push(`login app_id was ${url.searchParams.get('app_id')}`);
      }
      const referer = request.headers()['referer'];
      if (referer) {
        backend.unexpected.push(`login leaked referer ${referer}`);
      }
      const fromUrl = url.searchParams.get('from_url') || '';
      let bridgeUrl = null;
      try {
        bridgeUrl = new URL(fromUrl);
      } catch {
        backend.unexpected.push(`login from_url was ${fromUrl}`);
      }
      if (bridgeUrl) {
        if (bridgeUrl.origin !== E2E_BRIDGE_ORIGIN || bridgeUrl.pathname !== '/') {
          backend.unexpected.push(`login from_url was ${fromUrl}`);
        }
        if (bridgeUrl.searchParams.get('return_to') !== baseURL) {
          backend.unexpected.push(`login return_to was ${bridgeUrl.searchParams.get('return_to')}`);
        }
      }
      // Base44's callback only redirects to its own app domain, appending the token there.
      const bridgeCallback = bridgeUrl || new URL(E2E_BRIDGE_ORIGIN);
      bridgeCallback.searchParams.set('access_token', E2E_CLOUD_TOKEN);
      bridgeCallback.searchParams.set('is_new_user', 'false');
      await redirectBack(bridgeCallback.toString(), 'Signing in');
      return;
    }

    if (url.pathname === '/api/apps/auth/logout' && method === 'GET') {
      if (url.searchParams.get('from_url') !== baseURL) {
        backend.unexpected.push(`logout from_url was ${url.searchParams.get('from_url')}`);
      }
      await redirectBack(baseURL, 'Signing out');
      return;
    }

    const authorized = request.headers()['authorization'] === `Bearer ${E2E_CLOUD_TOKEN}`;
    if (!authorized) {
      await route.fulfill({
        status: 401,
        headers: jsonHeaders,
        body: JSON.stringify({ message: 'Unauthorized' }),
      });
      return;
    }

    if (url.pathname === `${apiPrefix}/entities/User/me` && method === 'GET') {
      await route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify({
          id: 'user-e2e',
          email: 'alex@gmail.com',
          full_name: 'Alex Rivera',
          role: 'user',
        }),
      });
      return;
    }

    if (url.pathname === `${apiPrefix}/entities/TraloSnapshot`) {
      if (method === 'GET') {
        const sorted = [...backend.records].sort(
          (a, b) => Date.parse(b.created_date) - Date.parse(a.created_date),
        );
        await route.fulfill({ status: 200, headers: jsonHeaders, body: JSON.stringify(sorted) });
        return;
      }
      if (method === 'POST') {
        const body = request.postDataJSON();
        const now = new Date().toISOString();
        const record = {
          ...body,
          id: `snap-record-${backend.nextId++}`,
          created_date: now,
          updated_date: now,
          created_by_id: 'user-e2e',
        };
        backend.records.push(record);
        await route.fulfill({ status: 200, headers: jsonHeaders, body: JSON.stringify(record) });
        return;
      }
    }

    const recordMatch = url.pathname.match(/\/entities\/TraloSnapshot\/([^/]+)$/);
    if (recordMatch) {
      const id = decodeURIComponent(recordMatch[1]);
      const index = backend.records.findIndex((record) => record.id === id);
      if (index === -1) {
        await route.fulfill({
          status: 404,
          headers: jsonHeaders,
          body: JSON.stringify({ message: 'Record not found' }),
        });
        return;
      }
      if (method === 'PUT') {
        const body = request.postDataJSON();
        const record = {
          ...backend.records[index],
          ...body,
          id,
          updated_date: new Date().toISOString(),
        };
        backend.records[index] = record;
        await route.fulfill({ status: 200, headers: jsonHeaders, body: JSON.stringify(record) });
        return;
      }
      if (method === 'DELETE') {
        backend.records.splice(index, 1);
        await route.fulfill({
          status: 200,
          headers: jsonHeaders,
          body: JSON.stringify({ success: true }),
        });
        return;
      }
    }

    if (url.pathname === `${apiPrefix}/integration-endpoints/Core/UploadPrivateFile` && method === 'POST') {
      const raw = request.postDataBuffer();
      const contentType = request.headers()['content-type'] || '';
      const form = await new Request('http://mock.local/upload', {
        method: 'POST',
        headers: { 'content-type': contentType },
        body: new Uint8Array(raw),
      }).formData();
      const file = form.get('file');
      if (!file || typeof file === 'string') {
        backend.unexpected.push('UploadPrivateFile did not receive a file field');
        await route.fulfill({ status: 400, headers: jsonHeaders, body: JSON.stringify({ message: 'No file' }) });
        return;
      }
      const bytes = Buffer.from(await file.arrayBuffer());
      backend.nextId += 1;
      const uri = `mp/private/${BASE44_APP_ID}/e2e-${Date.now()}-${backend.uploads.length + 1}.json`;
      backend.files.set(uri, { bytes, name: file.name, type: file.type });
      backend.uploads.push({ uri, bytes, name: file.name, type: file.type });
      await route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify({ file_uri: uri }),
      });
      return;
    }

    if (url.pathname === `${apiPrefix}/integration-endpoints/Core/CreateFileSignedUrl` && method === 'POST') {
      const body = request.postDataJSON();
      if (!backend.files.has(body.file_uri)) {
        await route.fulfill({
          status: 404,
          headers: jsonHeaders,
          body: JSON.stringify({ message: 'File not found' }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify({
          signed_url: `https://media.base44.com/e2e?uri=${encodeURIComponent(body.file_uri)}`,
        }),
      });
      return;
    }

    backend.unexpected.push(`Unhandled Base44 request: ${method} ${url.pathname}`);
    await route.fulfill({
      status: 500,
      headers: jsonHeaders,
      body: JSON.stringify({ message: 'Unhandled in mock' }),
    });
  });

  await context.route(`${E2E_BRIDGE_ORIGIN}/**`, async (route) => {
    backend.bridgeVisits += 1;
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      body: readFileSync(bridgeHtmlPath, 'utf8'),
    });
  });

  await context.route('https://media.base44.com/**', async (route) => {
    const url = new URL(route.request().url());
    const uri = url.searchParams.get('uri') || '';
    const file = backend.files.get(uri);
    if (!file) {
      await route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: 'missing' });
      return;
    }
    await route.fulfill({
      status: 200,
      headers: {
        'content-type': 'application/json',
        'access-control-allow-origin': '*',
      },
      body: file.bytes,
    });
  });
}

/* ------------------------------------------------------------------ */
/* Scenario 4: encrypted cloud backup with Google sign-in + restore    */
/* ------------------------------------------------------------------ */

async function scenarioCloudSync(browser) {
  currentTest = 'scenario-cloud';
  console.log(`\nScenario 4 — encrypted cloud backup, Google sign-in, cross-device restore, sign-out`);
  const cloudPass = 'cloud passphrase 42';
  const backend = createCloudBackend();
  const pageA = await newPage(browser, 'cloud-a');
  let pageB = null;
  try {
    await installBase44Mock(pageA.context, backend);
    const page = pageA.page;
    await page.goto(baseURL, { waitUntil: 'networkidle' });
    await onboardingStepOne(page, 'Maya');
    await page.getByRole('switch', { name: 'Enable vault encryption' }).click();
    await page.locator('#onboarding-vault').fill(cloudPass);
    await page.locator('#onboarding-vault-confirm').fill(cloudPass);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('heading', { name: 'Start fresh or restore' }).waitFor();
    await startFreshFromOnboarding(page);
    await page.locator('[aria-label="Encrypted on this device."]').waitFor();

    logStep('Device A writes encrypted journal, media, tracker, goal and habit');
    await page.getByRole('button', { name: 'Write First Entry' }).click();
    const editor = editorDialog(page);
    await editor.waitFor();
    await editor.getByLabel('Entry title').fill('Cloud secret entry');
    await editor.getByLabel('Entry body').fill('cloud-body-canary-9042 should stay sealed in the cloud.');
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    await editor.locator('input[type="file"][accept="image/*"]').setInputFiles({
      name: 'cloud-memory.png',
      mimeType: 'image/png',
      buffer: png,
    });
    await editor.getByText('1/8 attached').waitFor();
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await editor.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Open entry: Cloud secret entry' }).waitFor();

    await switchTab(page, 'Recovery');
    await page.getByRole('button', { name: 'Add Tracker', exact: true }).click();
    const trackerDialog = page.getByRole('dialog', { name: 'Add tracker' });
    await trackerDialog.waitFor();
    await trackerDialog.locator('#tracker-name').fill('cloud-tracker-canary');
    await trackerDialog.getByRole('button', { name: 'Add tracker', exact: true }).click();
    await trackerDialog.waitFor({ state: 'detached' });
    await page.getByText('cloud-tracker-canary').first().waitFor();

    await switchTab(page, 'Goals');
    await page.getByRole('button', { name: 'Create Goal' }).click();
    const goalDialog = page.getByRole('dialog', { name: 'Add goal' });
    await goalDialog.waitFor();
    await goalDialog.locator('#goal-title').fill('cloud-goal-canary');
    await goalDialog.getByRole('button', { name: 'Add goal', exact: true }).click();
    await goalDialog.waitFor({ state: 'detached' });
    await page.locator('#app-root main').getByText('cloud-goal-canary').first().waitFor();
    await page.getByRole('button', { name: 'Add Habit', exact: true }).click();
    const habitDialog = page.getByRole('dialog', { name: 'Add daily habit' });
    await habitDialog.waitFor();
    await habitDialog.locator('#habit-title').fill('cloud-habit-canary');
    await habitDialog.getByRole('button', { name: 'Add habit', exact: true }).click();
    await habitDialog.waitFor({ state: 'detached' });
    await page.getByRole('checkbox', { name: /Mark as done: cloud-habit-canary/ }).click();
    await page.getByRole('checkbox', { name: /Mark as not done: cloud-habit-canary/ }).waitFor();

    logStep('Google sign-in redirects back, strips the URL token and keeps the vault locked');
    let settings = await openSettings(page);
    await settings.getByRole('heading', { name: 'Cloud sync' }).waitFor();
    assert(
      (await settings.innerText()).includes('Base44 only stores ciphertext'),
      'Cloud sync section should explain the encrypted storage model.',
    );
    await settings.getByRole('button', { name: 'Sign in with Google' }).click();
    await page.getByRole('heading', { name: /Enter your vault passphrase|Unlock your vault/ }).waitFor({ timeout: 20_000 });
    await page.locator('#vault-passphrase').fill(cloudPass);
    await page.getByRole('button', { name: 'Unlock vault' }).click();
    await page.getByRole('heading', { level: 1, name: 'Journal', exact: true }).waitFor();

    const storedSession = await page.evaluate(() => ({
      url: window.location.href,
      token: window.localStorage.getItem('base44_access_token'),
      legacy: window.localStorage.getItem('token'),
      meta: window.localStorage.getItem('tralo_sync_meta_v1'),
    }));
    assert(!storedSession.url.includes('access_token'), 'OAuth access token should be stripped from the URL.');
    assert(storedSession.token === E2E_CLOUD_TOKEN, 'Access token should be stored in localStorage.');
    assert(storedSession.legacy === E2E_CLOUD_TOKEN, 'Legacy token key should be stored by the SDK.');
    assert(backend.bridgeVisits > 0, 'Sign-in should pass through the Base44-hosted auth bridge.');
    const sessionMeta = storedSession.meta ? JSON.parse(storedSession.meta) : null;
    assert(sessionMeta?.accountEmail === 'alex@gmail.com', 'Sync metadata should remember the signed-in account.');

    settings = await openSettings(page);
    await settings.getByText('Signed in with Google').waitFor();
    await settings.getByText('alex@gmail.com').waitFor();
    await settings.getByRole('button', { name: 'Back up now' }).waitFor();

    logStep('Uploading seals the whole backup in Base44 private storage');
    await settings.getByRole('button', { name: 'Back up now' }).click();
    await settings.getByText(/Last backup ·/).waitFor({ timeout: 25_000 });
    await settings.getByRole('button', { name: 'Back up now' }).waitFor();
    await maybeScreenshot(page, '13-settings-sync');

    assert(backend.unexpected.length === 0, `Unexpected mock requests: ${backend.unexpected.join('; ')}`);
    assert(backend.records.length === 1, `Expected one cloud manifest, got ${backend.records.length}.`);
    assert(backend.uploads.length === 1, `Expected one private upload, got ${backend.uploads.length}.`);
    const manifest = backend.records[0];
    const upload = backend.uploads[0];
    assert(manifest.snapshotId && manifest.version === 1, 'Cloud manifest envelope invalid.');
    assert(typeof manifest.fileUri === 'string' && manifest.fileUri.startsWith('mp/private/'), 'Manifest should reference a private file URI.');
    assert(manifest.vaultSalt && manifest.vaultIterations >= 1000, 'Manifest should carry the vault KDF metadata.');
    assert(manifest.sizeBytes === upload.bytes.length, 'Manifest size should match uploaded ciphertext size.');
    const uploadHash = createHash('sha256').update(upload.bytes).digest('hex');
    assert(manifest.sha256 === uploadHash, 'Manifest SHA-256 should match uploaded ciphertext.');
    const uploadText = upload.bytes.toString('utf8');
    const envelope = JSON.parse(uploadText);
    assert(
      Object.keys(envelope).sort().join(',') === 'ct,iv' &&
        typeof envelope.iv === 'string' &&
        typeof envelope.ct === 'string',
      'Cloud payload should be an AES-GCM envelope with only iv and ct.',
    );
    const cloudCanaries = [
      'Cloud secret entry',
      'cloud-body-canary-9042',
      'cloud-tracker-canary',
      'cloud-goal-canary',
      'cloud-habit-canary',
      'iVBORw0KGgo',
      'Maya',
    ];
    const manifestText = JSON.stringify(manifest);
    for (const canary of cloudCanaries) {
      assert(!uploadText.includes(canary), `Plaintext "${canary}" leaked into the cloud upload.`);
      assert(!manifestText.includes(canary), `Plaintext "${canary}" leaked into the cloud manifest.`);
    }
    assert(backend.files.has(manifest.fileUri), 'Uploaded private file should be stored under the manifest URI.');
    assert(
      backend.nextId > 1 && backend.uploads[0].name.startsWith('tralo-backup-'),
      'Upload should use a dated Tralo backup filename.',
    );

    logStep('Clear All Data on Device A wipes local state and the Google session but not the cloud backup');
    await settings.getByRole('button', { name: 'Clear all data' }).click();
    const clearDialog = page.getByRole('dialog', { name: 'Clear all data?' });
    await clearDialog.waitFor();
    await clearDialog.getByLabel('Type DELETE to confirm').fill('DELETE');
    await clearDialog.getByRole('button', { name: 'Clear everything' }).click();
    await page.getByRole('heading', { name: 'Set up your journal' }).waitFor({ timeout: 20_000 });
    const clearedStorage = await page.evaluate(() => ({
      local: Object.keys(window.localStorage),
      session: Object.keys(window.sessionStorage),
    }));
    assert(
      clearedStorage.local.length === 0 && clearedStorage.session.length === 0,
      'Clear All Data should remove the Base44 token and sync metadata from local storage.',
    );
    const clearedDb = await readIdb(page);
    assert(clearedDb.counts.entries === 0 && clearedDb.settings?.profile === null, 'Device A should be empty after clearing.');
    assert(backend.records.length === 1 && backend.files.size === 1, 'Clearing a device must not delete the cloud backup.');
    await pageA.context.close();

    logStep('Device B signs in with Google and restores the encrypted backup from the cloud');
    pageB = await newPage(browser, 'cloud-b');
    await installBase44Mock(pageB.context, backend);
    const pageTwo = pageB.page;
    await pageTwo.goto(baseURL, { waitUntil: 'networkidle' });
    await onboardingStepOne(pageTwo, 'Device B');
    await skipSecurity(pageTwo);
    await startFreshFromOnboarding(pageTwo);
    let settingsB = await openSettings(pageTwo);
    await settingsB.getByRole('button', { name: 'Sign in with Google' }).click();
    await settingsB.waitFor({ state: 'detached', timeout: 20_000 });
    await pageTwo.getByRole('heading', { level: 1, name: 'Journal', exact: true }).waitFor();

    settingsB = await openSettings(pageTwo);
    await settingsB.getByText('Signed in with Google').waitFor({ timeout: 20_000 });
    await settingsB.getByText('Vault encryption is required to upload').waitFor();
    await settingsB.getByRole('button', { name: 'Restore from cloud' }).click();
    let restoreDialog = pageTwo.getByRole('dialog', { name: 'Restore from cloud' });
    await restoreDialog.waitFor();
    assert(
      (await restoreDialog.innerText()).toLowerCase().includes('alex@gmail.com'),
      'Restore dialog should show the signed-in email.',
    );

    logStep('Wrong passphrase leaves local data untouched');
    await restoreDialog.locator('#cloud-restore-passphrase').fill('definitely wrong passphrase');
    await restoreDialog.getByRole('button', { name: 'Merge cloud backup' }).click();
    await restoreDialog.getByRole('alert').waitFor({ timeout: 25_000 });
    const wrongAlert = await restoreDialog.getByRole('alert').innerText();
    assert(
      /Incorrect passphrase|damaged/i.test(wrongAlert),
      `Expected a passphrase error, got "${wrongAlert}".`,
    );
    assert(
      await restoreDialog.getByRole('button', { name: 'Merge cloud backup' }).isEnabled(),
      'Restore button should be usable again after a wrong passphrase.',
    );
    const stillLocal = await readIdb(pageTwo);
    assert(
      stillLocal.settings?.profile?.name === 'Device B' && stillLocal.counts.entries === 0,
      'Failed cloud restore must not modify local data.',
    );

    logStep('Correct passphrase + Replace restores data, media, profile and vault settings');
    await restoreDialog.locator('#cloud-restore-passphrase').fill(cloudPass);
    await restoreDialog.getByRole('radio', { name: /Replace everything/i }).click();
    await restoreDialog.getByRole('button', { name: 'Replace with cloud backup' }).click();
    await restoreDialog.waitFor({ state: 'detached', timeout: 35_000 });
    await settingsB.getByText(/Last restored ·/).waitFor({ timeout: 10_000 });
    await closeSettings(settingsB);
    await pageTwo.getByRole('heading', { level: 1, name: 'Journal', exact: true }).waitFor();
    await pageTwo.getByRole('button', { name: 'Open entry: Cloud secret entry' }).waitFor();
    assert(
      !(await pageTwo.getByText('Signed in with Google').count()),
      'Settings sheet should be closed after restore.',
    );

    await pageTwo.getByRole('button', { name: 'Open entry: Cloud secret entry' }).click();
    const restoredEditor = editorDialog(pageTwo);
    await restoredEditor.waitFor();
    assert(
      (await restoredEditor.getByLabel('Entry body').inputValue()).includes('cloud-body-canary-9042'),
      'Cloud-restored entry should decrypt back to its original body.',
    );
    await restoredEditor.getByRole('button', { name: 'View photo full size' }).waitFor();
    await restoredEditor.getByRole('button', { name: 'Close editor' }).click();
    await restoredEditor.waitFor({ state: 'detached' });

    const restored = await readIdb(pageTwo);
    assert(restored.settings?.profile?.name === 'Maya', 'Cloud restore should restore the profile.');
    assert(restored.settings?.vault?.enabled === true, 'Cloud restore should restore the vault configuration.');
    assert(
      restored.counts.entries === 1 &&
        restored.counts.media === 1 &&
        restored.counts.trackers === 1 &&
        restored.counts.goals === 1 &&
        restored.counts.habits === 1,
      `Unexpected restored counts: ${JSON.stringify(restored.counts)}.`,
    );
    assert(
      restored.entries[0].encrypted === true && restored.entries[0].body === '' && restored.entries[0].title === '',
      'Restored entry should be encrypted at rest on Device B.',
    );
    assert(!JSON.stringify(restored.entries).includes('cloud-body-canary'), 'Plaintext leaked into Device B IndexedDB.');
    assert(restored.media.some((item) => item.kind === 'image' && item.size > 0), 'Restored photo blob missing.');
    assert(
      (await pageTwo.locator('#app-root main').innerText()).includes('Cloud secret entry'),
      'Restored entry should appear in the journal timeline.',
    );

    await switchTab(pageTwo, 'Overview');
    await expectOverviewName(pageTwo, 'Maya');
    await switchTab(pageTwo, 'Recovery');
    await pageTwo.getByText('cloud-tracker-canary').first().waitFor();
    await switchTab(pageTwo, 'Goals');
    await pageTwo.locator('#app-root main').getByText('cloud-goal-canary').first().waitFor();
    await pageTwo.getByRole('checkbox', { name: /Mark as not done: cloud-habit-canary/ }).waitFor();
    await switchTab(pageTwo, 'Journal');

    logStep('Reload keeps the restored vault and entry');
    await pageTwo.reload({ waitUntil: 'networkidle' });
    await pageTwo.getByRole('heading', { name: /Enter your vault passphrase|Unlock your vault/ }).waitFor();
    await pageTwo.locator('#vault-passphrase').fill(cloudPass);
    await pageTwo.getByRole('button', { name: 'Unlock vault' }).click();
    await pageTwo.getByRole('heading', { level: 1, name: 'Journal', exact: true }).waitFor();
    await pageTwo.getByRole('button', { name: 'Open entry: Cloud secret entry' }).waitFor();

    logStep('Merge restore is idempotent when the same cloud backup is restored again');
    settingsB = await openSettings(pageTwo);
    await settingsB.getByText('Signed in with Google').waitFor({ timeout: 20_000 });
    await settingsB.getByRole('button', { name: 'Restore from cloud' }).click();
    restoreDialog = pageTwo.getByRole('dialog', { name: 'Restore from cloud' });
    await restoreDialog.waitFor();
    await restoreDialog.locator('#cloud-restore-passphrase').fill(cloudPass);
    await restoreDialog.getByRole('button', { name: 'Merge cloud backup' }).click();
    await restoreDialog.waitFor({ state: 'detached', timeout: 35_000 });
    const afterMerge = await readIdb(pageTwo);
    assert(
      afterMerge.counts.entries === 1 &&
        afterMerge.counts.media === 1 &&
        afterMerge.counts.trackers === 1 &&
        afterMerge.counts.goals === 1 &&
        afterMerge.counts.habits === 1,
      `Cloud merge should not duplicate records: ${JSON.stringify(afterMerge.counts)}.`,
    );
    assert(afterMerge.settings?.profile?.name === 'Maya', 'Cloud merge should keep the profile.');
    assert(backend.unexpected.length === 0, `Unexpected mock requests: ${backend.unexpected.join('; ')}`);

    logStep('Sign out clears the Google session locally and leaves the cloud backup intact');
    await settingsB.getByRole('button', { name: 'Sign out' }).click();
    await settingsB.getByRole('button', { name: 'Sign in with Google' }).waitFor({ timeout: 15_000 });
    assert(
      !(await settingsB.getByText('Signed in with Google').count()),
      'Signed-out Settings should not show the account as connected.',
    );
    const signedOutStorage = await pageTwo.evaluate(() => ({
      url: window.location.href,
      token: window.localStorage.getItem('base44_access_token'),
      legacy: window.localStorage.getItem('token'),
      meta: window.localStorage.getItem('tralo_sync_meta_v1'),
    }));
    assert(!signedOutStorage.url.includes('access_token'), 'Sign out URL should stay clean.');
    assert(
      signedOutStorage.token === null && signedOutStorage.legacy === null && signedOutStorage.meta === null,
      'Sign out should remove the Base44 token keys and sync metadata.',
    );
    assert(backend.records.length === 1, 'Signing out must not delete the cloud backup.');
    assert(backend.unexpected.length === 0, `Unexpected mock requests: ${backend.unexpected.join('; ')}`);
    await maybeScreenshot(pageTwo, '14-settings-signed-out');
  } catch (error) {
    if (pageA?.page) await maybeScreenshot(pageA.page, 'failure-cloud-a').catch(() => {});
    if (pageB?.page) await maybeScreenshot(pageB.page, 'failure-cloud-b').catch(() => {});
    throw error;
  } finally {
    await pageA.context.close().catch(() => {});
    if (pageB) await pageB.context.close().catch(() => {});
  }
}

/* ------------------------------------------------------------------ */
/* Scenario 3: onboarding Import Backup with Markdown lands in the app */
/* ------------------------------------------------------------------ */

async function scenarioOnboardingMarkdown(browser, dates) {
  currentTest = 'scenario-md';
  console.log(`\nScenario 3 — onboarding Markdown import`);
  const { context, page } = await newPage(browser, 'md-import');
  try {
    await page.goto(baseURL, { waitUntil: 'networkidle' });
    await onboardingStepOne(page, 'Maya');
    await skipSecurity(page);
    const markdown = `---\ntitle: Restored from markdown\ndate: ${dates.fortyFiveDaysAgoKey}\nnotebook: Gratitude\ntags: [imported]\n---\nA file brought straight into onboarding.\n`;
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Import Backup' }).click(),
    ]);
    await chooser.setFiles({
      name: 'onboarding-note.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(markdown, 'utf8'),
    });
    await page.getByRole('heading', { level: 1, name: 'Journal', exact: true }).waitFor({ timeout: 15_000 });
    assert((await page.locator('#onboarding-name').count()) === 0, 'Onboarding should close after importing Markdown.');
    await page.getByRole('button', { name: 'Open entry: Restored from markdown' }).waitFor();
    const lookBack = await lookBackState(page);
    assert(lookBack.visible && lookBack.kind === 'oldest' && lookBack.title === 'Restored from markdown', 'Markdown import should feed Look Back.');
    assert(lookBack.label.startsWith('Oldest Entry · '), `Expected Oldest Entry label, got "${lookBack.label}".`);
    await switchTab(page, 'Overview');
    await expectOverviewName(page, 'Maya');
    await maybeScreenshot(page, '12-overview-md-import');
  } catch (error) {
    await maybeScreenshot(page, 'failure-md').catch(() => {});
    throw error;
  } finally {
    await context.close();
  }
}

async function main() {
  if (process.env.E2E_SKIP_BUILD !== '1') {
    console.log('Building Tralo before E2E checks…');
    const build =
      process.platform === 'win32'
        ? spawnSync('npm run build', { cwd: root, stdio: 'inherit', shell: true })
        : spawnSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });
    if (build.status !== 0) throw new Error('npm run build failed.');
  }

  const preview = startPreviewServer();
  let browser;
  try {
    const ready = await waitForPath(baseURL);
    if (!ready) throw new Error(`Preview server did not start on ${baseURL}: ${preview.getStderr()}`);

    const executablePath = findChromeExecutable();
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : { channel: 'chrome' }),
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        '--autoplay-policy=no-user-gesture-required',
      ],
    });

    const today = new Date();
    const fortyDaysAgo = addDaysLocal(today, -40);
    const fortyFiveDaysAgo = addDaysLocal(today, -45);
    const oneMonthAgo = subtractMonthsLocal(today, 1);
    const yearAgoCandidate = sameDayYearsAgo(today, 1);
    const yearAgo = yearAgoCandidate ?? sameDayYearsAgo(today, 2);
    assert(yearAgo, 'Could not construct a same-day previous-year date.');
    const dates = {
      todayKey: toLocalKey(today),
      fortyDaysAgoKey: toLocalKey(fortyDaysAgo),
      fortyDaysAgoMedium: new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(fortyDaysAgo),
      fortyFiveDaysAgoKey: toLocalKey(fortyFiveDaysAgo),
      oneMonthAgoKey: toLocalKey(oneMonthAgo),
      yearAgoKey: toLocalKey(yearAgo),
      yearAgoCount: today.getFullYear() - yearAgo.getFullYear(),
    };

    await scenarioMain(browser, dates);
    await scenarioSecurity(browser);
    await scenarioOnboardingMarkdown(browser, dates);
    await scenarioCloudSync(browser);

    console.log('\nAll E2E scenarios passed.');
  } finally {
    if (browser) await browser.close().catch(() => {});
    preview.child.kill();
    await sleep(150);
  }

  if (consoleErrors.length > 0) {
    throw new Error(`Console errors/warnings detected:\n${consoleErrors.join('\n')}`);
  }
}

main().catch((error) => {
  console.error(`\n✗ E2E failure during ${currentTest}:\n${error?.stack || error}`);
  if (consoleErrors.length > 0) {
    console.error(`\nCaptured console errors/warnings:\n${consoleErrors.join('\n')}`);
  }
  process.exitCode = 1;
});
