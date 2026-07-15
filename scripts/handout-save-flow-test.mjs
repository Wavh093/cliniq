// Playwright test for Group C.3's full "Save as handout" flow: trigger a
// [[draft:handout]] reply, open SaveHandoutModal, search + select a patient
// (stub db's pt-1 "Jane Smith"), save, and verify the document actually
// landed — via a direct GET against the stub's now-stateful /api/documents
// (scripts/dev-stub-server.js) — with the letterhead markers baked into its
// html_content and {{name}}/{{date}} placeholders substituted for the real
// selected patient.
//
//   node scripts/handout-save-flow-test.mjs
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT   = path.join(__dirname, '..');
const PORT   = 4178;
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

  console.log('\nBoot + open Klara');
  await page.goto(`${BASE}/admin.html`, { waitUntil: 'domcontentloaded' });
  await page.getByText('Patients', { exact: true }).first().waitFor({ timeout: 60000 });
  await page.locator('button[title="Ask Klara"]').click();
  await page.getByText('Klara', { exact: true }).waitFor({ timeout: 10000 });
  check('chat panel opens', true);

  console.log('\nTrigger a handout draft');
  const textarea = page.getByPlaceholder('Ask Klara something…');
  await textarea.fill('__STUB_DRAFT_HANDOUT__');
  await textarea.press('Enter');
  const saveBtn = page.getByRole('button', { name: 'Save as handout…' });
  await saveBtn.waitFor({ timeout: 15000 });
  check('handout draft card rendered', true);

  console.log('\nOpen SaveHandoutModal, search + select a patient');
  await saveBtn.click();
  await page.getByText('Save as patient handout').waitFor({ timeout: 10000 });
  await page.getByPlaceholder('Search by name or email…').fill('Jane');
  const result = page.getByText('Jane Smith', { exact: false }).first();
  await result.waitFor({ timeout: 10000 });
  await result.click();
  check('patient selected (search input replaced by the picked-patient chip)', await page.getByText('Change').isVisible());

  console.log('\nSave');
  await page.getByRole('button', { name: 'Save to patient' }).click();
  await page.getByText(/Saved to Jane Smith/).waitFor({ timeout: 10000 });
  check('success toast shown', true);
  await page.getByText('Save as patient handout').waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
  check('modal closes after saving', !(await page.getByText('Save as patient handout').isVisible().catch(() => false)));
  await page.screenshot({ path: path.join(SHOTS, 'klara-handout-saved.png') });

  console.log('\nVerify the document actually landed with letterhead + substituted placeholders');
  const resp = await page.request.get(`${BASE}/api/documents?patient_id=pt-1`);
  const { documents } = await resp.json();
  const doc = documents.find(d => d.type === 'patient_education');
  check('a patient_education document was created for pt-1', !!doc, { documents });
  if (doc) {
    const full = await (await page.request.get(`${BASE}/api/documents?id=${doc.id}`)).json();
    const html = full.document?.html_content || '';
    check('html_content carries the letterhead page frame', html.includes('class="page"'));
    check('html_content carries a practice-name or letterhead-image marker', html.includes('class="pn"') || html.includes('class="lhimg"'));
    check('{{name}} placeholder was substituted with the real patient first name', html.includes('Jane') && !html.includes('{{name}}'));
    check('{{date}} placeholder was substituted (no raw token left)', !html.includes('{{date}}'));
  }

  await browser.close();
  server.kill();

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) { console.log('Failures:', failures.join(', ')); process.exit(1); }
}

main().catch(e => { console.error(e); process.exit(1); });
