// Playwright test for Overview's Phase-B morning briefing card: renders
// between "Needs your attention" and "Today's schedule" with the correct
// schedule-shape text, Dismiss persists via localStorage across reload, a
// stale (yesterday's) dismiss date shows it again, and the empty-data case
// still shows a "no appointments" line rather than a fully-collapsed card
// (a deliberate v1 simplification — see admin.html's comment above
// scheduleShape/briefingSeen for why the card doesn't repeat the
// low-stock/unread/follow-up counts already shown in "Needs your attention").
//
//   node scripts/morning-briefing-test.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT   = path.join(__dirname, '..');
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

function startServer(port, env) {
  return new Promise((resolve, reject) => {
    const server = spawn(process.execPath, [path.join(__dirname, 'dev-stub-server.js'), String(port)], {
      stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, ...env },
    });
    const t = setTimeout(() => reject(new Error('stub server did not start in time')), 8000);
    server.stdout.on('data', d => { if (String(d).includes('stub server on')) { clearTimeout(t); resolve(server); } });
  });
}

const session = {
  access_token: 'stub-token', token_type: 'bearer',
  expires_in: 315360000, expires_at: Math.floor(Date.now() / 1000) + 315360000,
  refresh_token: 'stub-refresh',
  user: { id: 'user-1', aud: 'authenticated', role: 'authenticated', email: 'doc@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
};

async function newPage(browser, base) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
  await context.route('**/*', async route => {
    const url = route.request().url();
    if (url.startsWith(base)) return route.continue();
    for (const [re, local] of LOCAL_SCRIPTS) {
      if (re.test(url)) return route.fulfill({ contentType: 'text/javascript', body: readFileSync(path.join(ROOT, local)) });
    }
    if (STUB_JS_RE.test(url)) return route.fulfill({ contentType: 'text/javascript', body: 'window.jspdf = window.jspdf || {};' });
    if (url.includes('fonts.googleapis') || url.includes('fonts.gstatic')) return route.fulfill({ contentType: 'text/css', body: '' });
    return route.abort();
  });
  await context.addInitScript(sess => {
    window.localStorage.setItem('sb-localhost-auth-token', JSON.stringify(sess));
  }, session);
  const page = await context.newPage();
  page.on('pageerror', e => console.log('  [pageerror]', e.message.split('\n')[0]));
  return { context, page };
}

async function main() {
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });

  // ── Scenario A: no appointments today (default stub behavior) ──
  console.log('\nEmpty-day case');
  {
    const PORT = 4177, BASE = `http://localhost:${PORT}`;
    const server = await startServer(PORT, {});
    const { context, page } = await newPage(browser, BASE);
    await page.goto(`${BASE}/admin.html`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Patients', { exact: true }).first().waitFor({ timeout: 60000 });
    check('card shows "no appointments" text on an empty day', await page.getByText('No appointments booked today').isVisible());
    await context.close();
    server.kill();
  }

  // ── Scenario B: seeded appointments (populated schedule shape + gap) ──
  console.log('\nPopulated-day case');
  {
    const PORT = 4178, BASE = `http://localhost:${PORT}`;
    const server = await startServer(PORT, { SEED_TODAY_APPTS: '1' });
    const { context, page } = await newPage(browser, BASE);
    await page.goto(`${BASE}/admin.html`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Patients', { exact: true }).first().waitFor({ timeout: 60000 });

    const attentionY = await page.getByText('Needs your attention').boundingBox().catch(() => null);
    const briefingY = await page.getByText(/first at/).boundingBox();
    const scheduleY = await page.getByText("Today's schedule").first().boundingBox();
    check('briefing text renders with correct counts', await page.getByText(/3.*appointments.*first at.*08:30.*last ends.*14:45/s).first().isVisible().catch(() => false)
      || await page.locator('body').innerText().then(t => /3\s*appointments.*first at.*08:30.*last ends.*14:45/s.test(t.replace(/\s+/g, ' '))));
    check('briefing card positioned between "Needs your attention" and "Today\'s schedule"', !attentionY || (briefingY.y > attentionY.y && briefingY.y < scheduleY.y));
    const bodyText = await page.locator('body').innerText();
    check('shows the biggest gap (09:00–11:30)', /09:00.*11:30/.test(bodyText.replace(/\s+/g, ' ')) || bodyText.includes('09:00–11:30'));
    await page.screenshot({ path: path.join(SHOTS, 'morning-briefing-populated.png') });

    console.log('\nDismiss persists across reload');
    await page.getByTitle('Dismiss for today').click();
    check('card disappears immediately after dismiss', !(await page.getByText(/first at/).isVisible().catch(() => false)));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('Patients', { exact: true }).first().waitFor({ timeout: 60000 });
    check('card stays hidden after reload (localStorage persisted)', !(await page.getByText(/first at/).isVisible().catch(() => false)));

    console.log('\nStale (yesterday) dismiss date shows it again');
    await page.evaluate(() => {
      const y = new Date(Date.now() - 86400000);
      const iso = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`;
      localStorage.setItem('cliniq_briefing_seen', iso);
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('Patients', { exact: true }).first().waitFor({ timeout: 60000 });
    check('card reappears when the stored dismiss date is stale', await page.getByText(/first at/).isVisible());

    await context.close();
    server.kill();
  }

  await browser.close();

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) { console.log('Failures:', failures.join(', ')); process.exit(1); }
}

main().catch(e => { console.error(e); process.exit(1); });
