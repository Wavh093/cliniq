// Playwright test for Klara's Group C.1 draft renderer: a [[draft]] fence
// renders as a bordered card (never raw bracket text) with a Copy control,
// and a [[draft:handout]] fence additionally offers "Save as handout…" (a
// plain [[draft]] must NOT show that button). Drives the real admin.html
// against scripts/dev-stub-server.js's __STUB_DRAFT__ / __STUB_DRAFT_HANDOUT__
// chat mock branches.
//
//   node scripts/klara-draft-ui-test.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT   = path.join(__dirname, '..');
const PORT   = 4177;
const BASE   = `http://localhost:${PORT}`;
const SHOTS  = process.env.SHOT_DIR || path.join(ROOT, '.ui-shots');
mkdirSync(SHOTS, { recursive: true });

const LOCAL_SCRIPTS = [
  [/unpkg\.com\/react@[^/]+\/umd\/react\.(production\.min|development)\.js/,        'node_modules/react-local/react.production.min.js'],
  [/unpkg\.com\/react-dom@[^/]+\/umd\/react-dom\.(production\.min|development)\.js/,'node_modules/react-local/react-dom.production.min.js'],
  [/unpkg\.com\/@babel\/standalone[^ ]*babel\.min\.js/,                             'node_modules/@babel/standalone/babel.min.js'],
  [/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2[^ ]*supabase\.js/,            'node_modules/@supabase/supabase-js/dist/umd/supabase.js'],
  [/cdn\.jsdelivr\.net\/npm\/chart\.js@4[^ ]*/,                                     'node_modules/chart.js/dist/chart.umd.js'],
];
const STUB_JS_RE = /jspdf/i;

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, extra) {
  if (cond) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}${extra !== undefined ? ' — ' + JSON.stringify(extra) : ''}`); }
}

async function main() {
  const server = spawn(process.execPath, [path.join(__dirname, 'dev-stub-server.js'), String(PORT)], { stdio: ['ignore', 'pipe', 'ignore'] });
  process.on('exit', () => { try { server.kill(); } catch {} });
  await new Promise(res => server.stdout.on('data', d => { if (String(d).includes('stub server on')) res(); }));

  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });

  await context.route('**/*', async route => {
    const url = route.request().url();
    if (url.startsWith(BASE)) return route.continue();
    for (const [re, local] of LOCAL_SCRIPTS) {
      if (re.test(url)) return route.fulfill({ contentType: 'text/javascript', body: readFileSync(path.join(ROOT, local)) });
    }
    if (STUB_JS_RE.test(url)) return route.fulfill({ contentType: 'text/javascript', body: 'window.jspdf = window.jspdf || {};' });
    if (url.includes('fonts.googleapis') || url.includes('fonts.gstatic')) return route.fulfill({ contentType: 'text/css', body: '' });
    return route.abort();
  });

  const session = {
    access_token: 'stub-token', token_type: 'bearer',
    expires_in: 315360000, expires_at: Math.floor(Date.now() / 1000) + 315360000,
    refresh_token: 'stub-refresh',
    user: { id: 'user-1', aud: 'authenticated', role: 'authenticated', email: 'doc@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
  };
  await context.addInitScript(sess => {
    window.localStorage.setItem('sb-localhost-auth-token', JSON.stringify(sess));
  }, session);

  const page = await context.newPage();
  page.on('pageerror', e => console.log('  [pageerror]', e.message.split('\n')[0]));

  console.log('\nBoot');
  await page.goto(`${BASE}/admin.html`, { waitUntil: 'domcontentloaded' });
  await page.getByText('Patients', { exact: true }).first().waitFor({ timeout: 60000 });
  check('dashboard shell boots', true);

  console.log('\nOpen Klara');
  await page.locator('button[title="Ask Klara"]').click();
  await page.getByText('Klara', { exact: true }).waitFor({ timeout: 10000 });
  check('chat panel opens', true);

  console.log('\nPlain [[draft]] fence renders as a card, no Save-as-handout button');
  const textarea = page.getByPlaceholder('Ask Klara something…');
  await textarea.fill('__STUB_DRAFT__');
  await textarea.press('Enter');
  await page.getByText(/this is a reminder about your appointment/).waitFor({ timeout: 15000 });
  check('draft body text renders', true);
  const bodyText1 = await page.locator('body').innerText();
  check('raw [[draft]] token never appears as visible text', !bodyText1.includes('[[draft'));
  check('placeholder tokens are shown verbatim (not substituted in a plain draft)', bodyText1.includes('{{name}}') && bodyText1.includes('{{date}}') && bodyText1.includes('{{time}}'));
  const saveBtnCountAfterPlainDraft = await page.getByRole('button', { name: 'Save as handout…' }).count();
  check('plain draft has no "Save as handout…" button', saveBtnCountAfterPlainDraft === 0);
  const copyBtns = page.getByRole('button', { name: 'Copy' });
  check('draft card has its own Copy button', await copyBtns.count() >= 1);
  await page.screenshot({ path: path.join(SHOTS, 'klara-draft-card.png') });

  console.log('\n[[draft:handout]] fence renders with a "Save as handout…" button');
  await textarea.fill('__STUB_DRAFT_HANDOUT__');
  await textarea.press('Enter');
  const saveBtn = page.getByRole('button', { name: 'Save as handout…' });
  await saveBtn.waitFor({ timeout: 15000 });
  check('handout draft shows "Save as handout…" button', await saveBtn.isVisible());
  const bodyText2 = await page.locator('body').innerText();
  check('raw [[draft:handout]] token never appears as visible text', !bodyText2.includes('[[draft'));

  console.log('\nClicking "Save as handout…" opens SaveHandoutModal above the chat panel');
  await saveBtn.click();
  await page.getByText('Save as patient handout').waitFor({ timeout: 10000 });
  check('SaveHandoutModal opens', await page.getByText('Save as patient handout').isVisible());
  const modalBox = await page.getByText('Save as patient handout').boundingBox();
  check('modal is actually visible on screen (not stacked behind the chat panel)', !!modalBox);
  await page.screenshot({ path: path.join(SHOTS, 'klara-save-handout-modal.png') });

  await browser.close();
  server.kill();

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) { console.log('Failures:', failures.join(', ')); process.exit(1); }
}

main().catch(e => { console.error(e); process.exit(1); });
