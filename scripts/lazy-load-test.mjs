// Lazy-load verification for CDN scripts — proves chart.js and jspdf are NOT loaded in <head>
// but instead lazy-loaded on-demand via loadScript() helper
//
//   node scripts/lazy-load-test.mjs
//
// Tracks all network requests during boot, analytics load, and PDF generation.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT   = path.join(__dirname, '..');
const PORT   = 4174;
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

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, extra) {
  if (cond) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}${extra !== undefined ? ' — ' + JSON.stringify(extra) : ''}`); }
}

// ── jsPDF stub (fulfills /jspdf@2\.5\.1/ requests) ────────────────────
const jspdfStub = `
(function(){
  function makeDoc(){
    const target = {
      lastAutoTable: { finalY: 40 },
      internal: { pageSize: { getWidth: () => 210, getHeight: () => 297, width: 210, height: 297 }, getNumberOfPages: () => 1 },
      getNumberOfPages: () => 1,
      splitTextToSize: (t) => String(t == null ? '' : t).split('\\n'),
      getTextWidth: () => 20,
      autoTable: function(){ this.lastAutoTable = { finalY: 60 }; return this; },
      save: function(){ window.__pdfSaved = (window.__pdfSaved || 0) + 1; },
    };
    return new Proxy(target, { get(t, p){ if (p in t) return t[p]; return function(){ return this; }; } });
  }
  window.jspdf = { jsPDF: function(){ return makeDoc(); } };
})();
`;

// ── jspdf-autotable stub (fulfills /jspdf-autotable/ requests) ────────
const autotableStub = `window.__autotableLoaded = true;`;

// ── Analytics seed data ──────────────────────────────────────────────
const ANALYTICS_SEED = {
  monthly_bookings: [
    { month: '2026-05-01', total_bookings: 14, completed: 9, cancelled: 2, no_show: 1 },
    { month: '2026-06-01', total_bookings: 18, completed: 12, cancelled: 3, no_show: 0 },
  ],
  revenue: [
    { month: '2026-05-01', total_price_from: 42000 },
    { month: '2026-06-01', total_price_from: 55500 },
  ],
  revenue_collected: [
    { month: '2026-05', total_collected: 39000 },
    { month: '2026-06', total_collected: 51000 },
  ],
  payment_methods: { cash: 5, card: 9, medical_aid: 7 },
  demographics: [],
  inventory_variance: [],
  low_stock: [],
  logs: [],
  rows: [],
};

async function main() {
  // Start stub server on PORT 4174
  const server = spawn(process.execPath, [path.join(__dirname, 'dev-stub-server.js'), String(PORT)], { stdio: ['ignore', 'pipe', 'ignore'] });
  process.on('exit', () => { try { server.kill(); } catch {} });
  await new Promise(res => server.stdout.on('data', d => { if (String(d).includes('stub server on')) res(); }));

  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });

  // Request tracking array
  const requests = [];

  // Route CDN → local files; jspdf URLs → stubs; everything else that leaves localhost aborted
  await context.route('**/*', async route => {
    const url = route.request().url();
    // Track all external requests
    if (!url.startsWith(BASE)) {
      requests.push(url);
    }

    if (url.startsWith(BASE)) return route.continue();

    // Map local scripts
    for (const [re, local] of LOCAL_SCRIPTS) {
      if (re.test(url)) return route.fulfill({ contentType: 'text/javascript', body: readFileSync(path.join(ROOT, local)) });
    }

    // jsPDF stubs
    if (/jspdf@2\.5\.1/.test(url)) return route.fulfill({ contentType: 'text/javascript', body: jspdfStub });
    if (/jspdf-autotable/.test(url)) return route.fulfill({ contentType: 'text/javascript', body: autotableStub });

    // Font stubs
    if (url.includes('fonts.googleapis') || url.includes('fonts.gstatic')) return route.fulfill({ contentType: 'text/css', body: '' });

    // Abort everything else
    return route.abort();
  });

  // Seed a long-lived Supabase session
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
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));

  // Override analytics API BEFORE navigating (page.route takes precedence over context.route)
  await page.route('**/api/analytics*', route => {
    route.fulfill({ contentType: 'application/json', body: JSON.stringify(ANALYTICS_SEED) });
  });

  // ── PHASE 1: BOOT ──
  console.log('\n▶ BOOT');
  requests.length = 0;  // Clear requests array
  await page.goto(`${BASE}/admin.html`, { waitUntil: 'domcontentloaded' });
  await page.getByText('Patients', { exact: true }).first().waitFor({ timeout: 60000 });
  check('dashboard shell boots', true);

  const bootRequests = [...requests];
  const bootExternal = bootRequests.filter(u => !u.startsWith(BASE));
  console.log(`  External requests at boot (${bootExternal.length}):`);
  const dedupedBoot = [...new Set(bootExternal)];
  dedupedBoot.forEach(u => console.log(`    ${u}`));

  check('react URLs loaded at boot', dedupedBoot.some(u => /react(@|\.)/.test(u)));
  check('react-dom URLs loaded at boot', dedupedBoot.some(u => /react-dom(@|\.)/.test(u)));
  check('babel URLs loaded at boot', dedupedBoot.some(u => /babel/.test(u)));
  check('supabase URLs loaded at boot', dedupedBoot.some(u => /supabase/.test(u)));
  check('NO chart.js at boot', !dedupedBoot.some(u => /chart\.js@4|chart\.umd/.test(u)));
  check('NO jspdf at boot', !dedupedBoot.some(u => /jspdf/i.test(u)));

  // ── PHASE 2: ANALYTICS ──
  console.log('\n▶ ANALYTICS');
  const bootLen = requests.length;
  await page.getByText('Analytics', { exact: true }).click();

  // Wait for Chart.js to actually construct
  await page.waitForFunction(
    () => window.Chart && document.querySelector('canvas') && window.Chart.getChart(document.querySelector('canvas')),
    null,
    { timeout: 20000 }
  );

  const analyticsRequests = requests.slice(bootLen);
  const analyticsExternal = analyticsRequests.filter(u => !u.startsWith(BASE));
  const dedupedAnalytics = [...new Set(analyticsExternal)];
  console.log(`  New external requests during analytics (${dedupedAnalytics.length}):`);
  dedupedAnalytics.forEach(u => console.log(`    ${u}`));

  check('chart.js loaded AFTER boot', dedupedAnalytics.some(u => /chart\.js@4/.test(u)));
  check('Chart.getChart returned truthy', await page.evaluate(() => window.Chart?.getChart(document.querySelector('canvas'))) !== null);
  check('NO jspdf in analytics phase', !dedupedAnalytics.some(u => /jspdf/i.test(u)));
  check('NO page errors so far', pageErrors.length === 0, { errors: pageErrors });

  // Verify chart canvas is non-blank
  const hasChartPixels = await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    if (!canvas) return false;
    const ctx = canvas.getContext('2d');
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 0) return true;  // Found a pixel with alpha > 0
    }
    return false;
  });
  check('chart canvas is non-blank', hasChartPixels);

  await page.screenshot({ path: path.join(SHOTS, 'lazy-1-analytics.png') });

  // ── PHASE 3: PDF ──
  console.log('\n▶ PDF (Patient Record)');
  const pdfBootLen = requests.length;

  await page.getByText('Patients', { exact: true }).click();
  await page.getByText('Jane Smith').first().waitFor({ timeout: 15000 });
  const pdfStartLen = requests.length;

  await page.getByText('Jane Smith').first().click();
  await page.getByText('Personal information').waitFor({ timeout: 10000 });

  // Click "Print patient record" button
  await page.locator('button[title="Print patient record"]').click();

  // Wait for PDF to be generated
  await page.waitForFunction(() => (window.__pdfSaved || 0) >= 1, null, { timeout: 15000 });

  const pdfRequests = requests.slice(pdfStartLen);
  const pdfExternal = pdfRequests.filter(u => !u.startsWith(BASE));
  const dedupedPDF = [...new Set(pdfExternal)];
  console.log(`  New external requests during PDF generation (${dedupedPDF.length}):`);
  dedupedPDF.forEach(u => console.log(`    ${u}`));

  const jspdfIdx = pdfRequests.findIndex(u => /jspdf@2\.5\.1/.test(u));
  const autotableIdx = pdfRequests.findIndex(u => /jspdf-autotable/.test(u));

  check('jspdf@2.5.1 loaded in PDF phase', jspdfIdx >= 0);
  check('jspdf-autotable loaded in PDF phase', autotableIdx >= 0);
  check('jspdf loaded BEFORE autotable', jspdfIdx >= 0 && autotableIdx >= 0 && jspdfIdx < autotableIdx, { jspdfIdx, autotableIdx });
  check('window.__pdfSaved >= 1', (await page.evaluate(() => window.__pdfSaved)) >= 1);
  check('NO page errors during PDF', pageErrors.length === 0, { errors: pageErrors });

  // ── Summary ──
  console.log(`\n${passed} passed, ${failed} failed`);
  await browser.close();
  server.kill();
  if (failed) { console.log('Failures:', failures); process.exit(1); }
}

main().catch(e => { console.error(e); process.exit(1); });
