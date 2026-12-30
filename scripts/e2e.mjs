import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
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
