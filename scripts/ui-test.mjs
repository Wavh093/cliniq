// UI tests for the admin dashboard — drives the real admin.html in Chromium
// against scripts/dev-stub-server.js (no Supabase/network needed).
//
//   node scripts/dev-stub-server.js 4173 &   (the test starts its own by default)
//   node scripts/ui-test.mjs
//
// CDN scripts are served from local node_modules so the suite runs offline.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT   = path.join(__dirname, '..');
const PORT   = 4173;
const BASE   = `http://localhost:${PORT}`;
const SHOTS  = process.env.SHOT_DIR || path.join(ROOT, '.ui-shots');
mkdirSync(SHOTS, { recursive: true });

// ── Local stand-ins for CDN scripts ─────────────────────────────────
const LOCAL_SCRIPTS = [
  [/unpkg\.com\/react@[^/]+\/umd\/react\.(production\.min|development)\.js/,        'node_modules/react-local/react.production.min.js'],
  [/unpkg\.com\/react-dom@[^/]+\/umd\/react-dom\.(production\.min|development)\.js/,'node_modules/react-local/react-dom.production.min.js'],
  [/unpkg\.com\/@babel\/standalone[^ ]*babel\.min\.js/,                             'node_modules/@babel/standalone/babel.min.js'],
  [/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2[^ ]*supabase\.js/,            'node_modules/@supabase/supabase-js/dist/umd/supabase.js'],
  [/cdn\.jsdelivr\.net\/npm\/chart\.js@4[^ ]*/,                                     'node_modules/chart.js/dist/chart.umd.js'],
];
const STUB_JS_RE = /jspdf/i;   // pdf libs only used on button click — stub them

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, extra) {
  if (cond) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}${extra !== undefined ? ' — ' + JSON.stringify(extra) : ''}`); }
}

async function main() {
  // Start stub server
  // NB: don't inherit stderr — an orphaned child holding our stdio pipe keeps
  // `node ui-test.mjs | tail` alive forever after a crash.
  const server = spawn(process.execPath, [path.join(__dirname, 'dev-stub-server.js'), String(PORT)], { stdio: ['ignore', 'pipe', 'ignore'] });
  process.on('exit', () => { try { server.kill(); } catch {} });
  await new Promise(res => server.stdout.on('data', d => { if (String(d).includes('stub server on')) res(); }));

  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });

  // Route CDN → local files; block everything else that leaves localhost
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

  // Seed a long-lived Supabase session so the app boots straight to the Shell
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

  // ── Boot ──
  console.log('\nBoot');
  await page.goto(`${BASE}/admin.html`, { waitUntil: 'domcontentloaded' });
  const nav = page.locator('nav, aside').getByText('Patients', { exact: true }).first();
  await page.getByText('Patients', { exact: true }).first().waitFor({ timeout: 60000 });
  check('dashboard shell boots with seeded session', true);

  // ── Patients tab ──
  console.log('\nPatients tab');
  await page.getByText('Patients', { exact: true }).first().click();
  await page.getByText('Jane Smith').first().waitFor({ timeout: 15000 });
  check('patient list renders', await page.getByText('Jane Smith').first().isVisible());
  check('record count shown', await page.getByText('2 records').isVisible());

  // Search
  await page.getByPlaceholder('Search by name, email or phone…').fill('bob');
  await page.waitForTimeout(700); // 400ms debounce + fetch
  check('search filters to Bob', await page.getByText('Bob Jones').isVisible() && !(await page.getByText('Jane Smith').first().isVisible().catch(() => false)));
  await page.getByPlaceholder('Search by name, email or phone…').fill('');
  await page.waitForTimeout(700);

  // Open drawer
  await page.getByText('Jane Smith').first().click();
  await page.getByText('Personal information').waitFor({ timeout: 10000 });
  check('patient drawer opens on Profile tab', true);
  await page.screenshot({ path: path.join(SHOTS, '1-patient-profile.png') });

  // WhatsApp link must use international form (2782…), never wa.me/0…
  const waHref = await page.locator('a[href*="wa.me"]').first().getAttribute('href');
  check('drawer WhatsApp link uses 27… not 0…', /wa\.me\/27\d/.test(waHref || ''), { waHref });

  // Z-index regression test: Statement modal must stack ABOVE the drawer (z-index 10000 > 9999)
  // Scroll drawer to ensure Statement button is visible
  await page.locator('.pt-drawer').evaluate(el => el.scrollTo(0, 0));
  await page.waitForTimeout(200);
  const stmtBtn = page.locator('button').filter({ hasText: 'Statement' }).first();
  await stmtBtn.scrollIntoViewIfNeeded();
  await stmtBtn.click();
  await page.getByText('Statement of account').waitFor({ timeout: 10000 });
  await page.waitForTimeout(400); // ensure render complete
  const zIndexResult = await page.evaluate(() => {
    const overlays = document.querySelectorAll('.overlay');
    if (overlays.length === 0) return { error: 'no overlay found' };
    const overlay = overlays[overlays.length - 1]; // last overlay should be the statement modal
    const overlayZ = parseInt(window.getComputedStyle(overlay).zIndex);
    const drawer = document.querySelector('.pt-drawer');
    const drawerZ = drawer ? parseInt(window.getComputedStyle(drawer).zIndex) : null;
    return { overlayZ, drawerZ, allOverlaysCount: overlays.length };
  });
  check('statement modal overlay z-index is higher than drawer', zIndexResult.overlayZ > zIndexResult.drawerZ, zIndexResult);
  // Verify the modal is actually above by checking what element is at the modal's center
  const modalCenterElement = await page.evaluate(() => {
    const overlays = document.querySelectorAll('.overlay');
    const modal = overlays[overlays.length - 1];
    if (!modal) return null;
    const rect = modal.getBoundingClientRect();
    return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2).className || 'unknown';
  });
  check('statement modal receives clicks (element stacking correct)', modalCenterElement !== null && !modalCenterElement.includes('pt-drawer'), { modalCenterElement });
  // Statement modal has two "Close"-labelled buttons (header ✕ and footer Close) and the
  // drawer behind it has its own "Close patient record" button — scope to the topmost
  // overlay and take the first match to avoid a strict-mode ambiguity.
  await page.locator('.overlay').last().getByRole('button', { name: 'Close' }).first().click();
  await page.waitForTimeout(300);

  // Escape closes the drawer (nothing being edited)
  await page.keyboard.press('Escape');
  await page.getByText('Personal information').waitFor({ state: 'detached', timeout: 5000 });
  check('Escape closes patient drawer', true);
  await page.getByText('Jane Smith').first().click();
  await page.getByText('Personal information').waitFor({ timeout: 10000 });

  // ── Health tab / dental chart ──
  console.log('\nDental chart');
  await page.getByRole('tab', { name: 'Health' }).click();
  await page.getByText('Dental Chart').first().waitFor({ timeout: 10000 });
  const summary = page.locator('[data-testid="chart-summary"]');
  await summary.waitFor({ timeout: 10000 });
  check('summary chip: 1 filled', /1 filled/.test(await summary.innerText()));
  check('summary chip: 1 note',  /1 note/.test(await summary.innerText()));

  // Tooth 26 (quadrant 2) — mesial must be on the LEFT
  await page.locator('[title^="Tooth 26"]').click();
  await page.getByText('SURFACE CONDITIONS').waitFor({ timeout: 5000 });
  let mBox = await page.locator('[title="Mesial"]').boundingBox();
  let dBox = await page.locator('[title="Distal"]').boundingBox();
  check('tooth 26 (Q2): mesial left of distal', mBox && dBox && mBox.x < dBox.x, { m: mBox?.x, d: dBox?.x });
  check('buccal surface present',  await page.locator('[title="Buccal"]').isVisible());
  check('occlusal is centre segment', await page.locator('[title="Occlusal"]').isVisible());

  // Tooth 16 (quadrant 1) — mesial must be on the RIGHT
  await page.locator('[title^="Tooth 16"]').click();
  await page.getByText('SURFACE CONDITIONS').waitFor({ timeout: 5000 });
  mBox = await page.locator('[title="Mesial"]').boundingBox();
  dBox = await page.locator('[title="Distal"]').boundingBox();
  check('tooth 16 (Q1): mesial right of distal', mBox && dBox && mBox.x > dBox.x, { m: mBox?.x, d: dBox?.x });

  // Set tooth 16 status → Cavity; summary + cell update
  await page.getByRole('button', { name: 'Cavity', exact: true }).click();
  await page.waitForTimeout(400);
  check('tooth cell shows CAV', await page.locator('[title^="Tooth 16"]').innerText().then(t => t.includes('CAV')));
  check('summary chip: 1 cavity', /1 cavity/.test(await summary.innerText()));

  // Add a note on tooth 16 via Enter key
  await page.getByPlaceholder('Add a note for this tooth...').fill('Watch distal margin');
  await page.getByPlaceholder('Add a note for this tooth...').press('Enter');
  await page.getByText('Watch distal margin').waitFor({ timeout: 5000 });
  check('tooth note added via Enter', true);
  check('summary notes chip incremented', /2 notes/.test(await summary.innerText()));

  // Surface condition: mark tooth 16 occlusal as filled via the quadrant diagram
  await page.locator('[title="Occlusal"]').click();
  await page.getByText('OCCLUSAL — SELECT STATUS').waitFor({ timeout: 5000 });
  await page.getByText('OCCLUSAL — SELECT STATUS').locator('..').getByRole('button', { name: 'Filled', exact: true }).click();
  await page.waitForTimeout(600); // save + surfaces refetch
  const occBg = await page.locator('[title="Occlusal"]').evaluate(el => getComputedStyle(el).backgroundColor);
  check('occlusal surface saved as filled (colour)', occBg === 'rgb(219, 234, 254)', { occBg });
  await page.screenshot({ path: path.join(SHOTS, '2-dental-chart.png') });

  // Close the drawer
  await page.getByRole('button', { name: 'Close patient record' }).click();

  // ── Add patient wizard — reactive validation ──
  console.log('\nRegistration wizard');
  await page.getByRole('button', { name: '+ Add patient' }).click();
  await page.getByText('New patient').first().waitFor({ timeout: 5000 });

  const phone = page.getByPlaceholder('0710000000');
  await phone.fill('08212345678999');
  check('phone input capped at 10 digits', (await phone.inputValue()) === '0821234567', { got: await phone.inputValue() });

  // Dirty guard: Escape must NOT discard typed data
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  check('Escape does not close a dirty wizard', await page.getByPlaceholder('0710000000').isVisible());
  // Outside click on the overlay must also be ignored while dirty
  await page.mouse.click(5, 5);
  await page.waitForTimeout(200);
  check('overlay click does not discard typed data', await page.getByPlaceholder('0710000000').isVisible());
  await phone.fill('12345');
  check('phone error shows instantly', await page.getByText('Phone number must start with 0 or +27.').isVisible());
  await phone.fill('+27821234567');
  check('+27 format accepted', !(await page.getByText('Phone number must start with 0 or +27.').isVisible().catch(() => false)));
  await phone.fill('0821234567');

  const email = page.getByPlaceholder('jane@example.com');
  await email.fill('not-an-email');
  check('email error shows instantly', await page.getByText('Please enter a valid email address.').isVisible());
  await email.fill('test.user@example.com');
  check('email error clears', !(await page.getByText('Please enter a valid email address.').isVisible().catch(() => false)));

  const idInput = page.getByPlaceholder('13-digit SA ID number');
  await idInput.fill('8099015009087');   // month 99 — impossible
  check('impossible birth month flagged', await page.getByText(/invalid birth month/).isVisible());
  await idInput.fill('8001015009088');   // valid date, wrong check digit
  check('bad checksum flagged', await page.getByText(/checksum/).isVisible());
  await idInput.fill('8001015009087');   // genuinely valid SA ID
  check('valid SA ID shows green tick', await page.getByText('✓ Valid SA ID').isVisible());

  await page.getByPlaceholder('Jane', { exact: true }).fill('Test');
  await page.getByPlaceholder('Smith').fill('User');
  await page.locator('select').first().selectOption('male');

  await page.getByRole('button', { name: 'Continue →' }).click();
  await page.getByText('Medical aid details — skip this section if the patient pays themselves.').waitFor({ timeout: 5000 });
  check('advances to Medical aid step', true);

  // "Other…" scheme — the fixed bug: free-text input must appear
  await page.getByRole('button', { name: 'Has medical aid' }).click();
  await page.locator('select').first().selectOption('__other__');
  const otherInput = page.getByPlaceholder('Enter medical aid name');
  await otherInput.waitFor({ timeout: 3000 });
  check('"Other…" reveals free-text scheme field', await otherInput.isVisible());
  await otherInput.fill('Sizwe Hosmed');
  check('custom scheme text persists', (await otherInput.inputValue()) === 'Sizwe Hosmed');
  await page.screenshot({ path: path.join(SHOTS, '3-wizard-other-scheme.png') });

  await page.getByPlaceholder('e.g. 12345678').fill('SZ-998877');
  await page.getByPlaceholder('e.g. Classic Comprehensive').fill('Core');
  await page.getByRole('button', { name: 'Continue →' }).click();
  await page.getByText('Optional — helps with practice reporting.').waitFor({ timeout: 5000 });

  const postal = page.getByPlaceholder('e.g. 1739');
  await postal.fill('17ab39999');
  check('postal code digits-only, capped at 4', (await postal.inputValue()) === '1739', { got: await postal.inputValue() });

  await page.getByRole('button', { name: 'Add patient', exact: true }).click();
  await page.getByText('Test User added').waitFor({ timeout: 8000 });
  check('patient saved (toast)', true);
  await page.getByText('Test User').first().waitFor({ timeout: 8000 });
  check('new patient appears in list', true);

  // ── Treatment plans ──
  console.log('\nTreatment plans');
  await page.getByText('Treatment Plans', { exact: true }).first().click();
  await page.getByText('Root Canal Treatment — Tooth 16').first().waitFor({ timeout: 10000 });
  await page.getByText('Root Canal Treatment — Tooth 16').first().click();
  await page.getByText(/1 \/ 3 sessions/).waitFor({ timeout: 8000 });
  check('plan modal shows 1 / 3 progress', true);
  check('payment summary visible', await page.getByText('Outstanding').first().isVisible());
  check('session paid-in-full flag', await page.getByText('Paid in full').isVisible());

  // Reopen a completed session
  await page.getByRole('button', { name: '↺ Reopen' }).first().click();
  await page.getByText(/0 \/ 3 sessions/).waitFor({ timeout: 8000 });
  check('reopen sets progress back to 0 / 3', true);
  // …and complete it again
  await page.getByRole('button', { name: '✓ Done' }).first().click();
  await page.getByText(/1 \/ 3 sessions/).waitFor({ timeout: 8000 });
  check('re-complete restores 1 / 3', true);

  // Add session — numbering must skip the gap (sessions 1 & 3 exist → next is 4)
  await page.getByRole('button', { name: 'Add session' }).click();
  await page.getByText('Add session 4').waitFor({ timeout: 5000 });
  check('next session number is max+1 (4), not count+1 (3)', true);
  check('extend-plan warning shown', await page.getByText(/the plan will be extended to 4/).isVisible());
  await page.getByRole('button', { name: 'Add session', exact: true }).last().click();
  await page.getByText(/1 \/ 4 sessions/).waitFor({ timeout: 8000 });
  check('plan auto-extended to 4 sessions', true);

  // Edit plan inline
  await page.getByRole('button', { name: 'Edit plan' }).click();
  const totalInput = page.locator('input[type="number"]');
  await totalInput.fill('2');
  await page.getByRole('button', { name: 'Save changes' }).click();
  check('total below existing sessions rejected', await page.getByText(/Total sessions must be at least 4/).isVisible());
  await totalInput.fill('6');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByText(/1 \/ 6 sessions/).waitFor({ timeout: 8000 });
  check('plan edit saves (1 / 6)', true);
  await page.screenshot({ path: path.join(SHOTS, '4-treatment-plan.png') });

  // ── Appointments — unlinked bookings panel ──
  console.log('\nAppointments — unlinked bookings panel');

  // Step 0: Close the plan modal and navigate away
  await page.keyboard.press('Escape');
  await page.getByText(/1 \/ 6 sessions/).waitFor({ state: 'hidden', timeout: 8000 }).catch(() => {});
  await page.getByText('Patients', { exact: true }).first().click();
  await page.getByText('Jane Smith').first().waitFor({ timeout: 8000 });

  // Step 1: Register configurable route for the unlinked fetch
  let unlinkedDelayMs = 600;
  let unlinkedBody = { appointments: [] };
  await context.route(u => u.href.includes('needs_link=true'), async route => {
    if (unlinkedDelayMs) await new Promise(r => setTimeout(r, unlinkedDelayMs));
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(unlinkedBody) });
  });

  // Step 2: EMPTY CASE — panel should never render, even while fetching
  // Text-based sentinel scoped to #root: the inline <script type="text/babel"> is a
  // sibling of #root inside <body>, so document.body.textContent ALWAYS contains the
  // literal 'Online bookings' JSX source — #root.textContent is rendered text only.
  await page.evaluate(() => {
    window.__unlinkedPanelSeen = false;
    const root = document.getElementById('root');
    const probe = () => { if (root.textContent.includes('Online bookings')) window.__unlinkedPanelSeen = true; };
    new MutationObserver(probe).observe(root, { childList: true, subtree: true, characterData: true });
    probe();
  });

  const respP = page.waitForResponse(r => r.url().includes('needs_link=true'));
  await page.getByText('Appointments', { exact: true }).first().click();

  // Wait for the page to mount (check for status filter) while fetch is still pending
  await page.locator('select').first().waitFor({ timeout: 8000 });

  // Mid-flight sample (~250-300ms after click)
  await page.waitForTimeout(300);
  check('empty: panel absent mid-fetch',
    (await page.locator('#root').getByText('Online bookings', { exact: false }).count() === 0) &&
    (await page.evaluate(() => window.__unlinkedPanelSeen) === false)
  );

  // Wait for response and verify panel never appeared
  await respP;
  await page.waitForTimeout(400);
  check('empty: panel never appeared during entire lifecycle', await page.evaluate(() => window.__unlinkedPanelSeen) === false);
  check('empty: needs_link fetch actually fired', (await respP).ok());

  // Step 3: NON-EMPTY CASE — panel should appear when there is data
  unlinkedDelayMs = 0;
  unlinkedBody = {
    appointments: [{
      id: 'unl-1',
      appointment_date: '2026-07-10',
      appointment_time: '09:00:00',
      status: 'pending',
      needs_patient_link: true,
      patients: { first_name: 'Walkin', last_name: 'Booker', phone: '0821112222' },
      services: { name: 'Consultation' }
    }]
  };

  // Remount Appointments page: click Patients first, wait for stable list, then click Appointments
  await page.getByText('Patients', { exact: true }).first().click();
  await page.getByText('Jane Smith').first().waitFor({ timeout: 8000 });

  await page.getByText('Appointments', { exact: true }).first().click();

  // Assert panel appears with data
  await page.locator('#root').getByText('Online bookings', { exact: false }).waitFor({ timeout: 8000 });
  check('non-empty: header text appears', true);
  // The same MutationObserver from the empty case is still installed (SPA, no navigation):
  // it MUST have fired now that the panel is rendered — proves the empty-case pass was not vacuous.
  check('sentinel detects panel when present (detector sanity)', await page.evaluate(() => window.__unlinkedPanelSeen) === true);
  check('non-empty: count badge shows 1', await page.locator('span').filter({ hasText: /^1$/ }).first().isVisible());
  check('non-empty: row renders Walkin Booker', await page.getByText('Walkin Booker').isVisible());
  check('non-empty: service name Consultation shown', await page.getByText('Consultation').isVisible());

  await page.screenshot({ path: path.join(SHOTS, '5-unlinked-panel.png') });

  // ── Summary ──
  console.log(`\n${passed} passed, ${failed} failed`);
  await browser.close();
  server.kill();
  if (failed) { console.log('Failures:', failures); process.exit(1); }
}

main().catch(e => { console.error(e); process.exit(1); });
