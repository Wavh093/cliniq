import { readFileSync } from 'fs';
import { chromium } from 'playwright-core';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');

let testsPassed = 0;
let testsFailed = 0;
let browserChannel = null;

function assert(condition, message) {
  if (!condition) {
    console.error(`FAIL: ${message}`);
    testsFailed++;
    process.exitCode = 1;
  } else {
    console.log(`PASS: ${message}`);
    testsPassed++;
  }
}

function testSection(name) {
  console.log(`\n=== ${name} ===`);
}

// Helper to extract step value for a given field identifier
function findStepForField(html, fieldIdentifier) {
  // For fields with value={...}, find the input containing that value binding
  // and extract the step attribute from anywhere in that input tag
  const patterns = [
    new RegExp(`value=\\{${fieldIdentifier}\\}[^>]*?step="([^"]+)"`, 'i'),
    new RegExp(`step="([^"]+)"[^>]*?value=\\{${fieldIdentifier}\\}`, 'i'),
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) return match[1];
  }
  return null;
}

// Read admin.html
const adminHtml = readFileSync(resolve(repoRoot, 'admin.html'), 'utf8');

testSection('(a) Static checks on admin.html');

// Check no step="100" exists
const step100Count = (adminHtml.match(/step="100"/g) || []).length;
assert(step100Count === 0, `No step="100" found (found ${step100Count})`);

// Extract step values for money fields
const maAmountStep = findStepForField(adminHtml, 'form\\.ma_amount_charged');
const patientPortionStep = findStepForField(adminHtml, 'form\\.patient_portion');
const authorisedAmountStep = findStepForField(adminHtml, 'form\\.authorised_amount');
const priceFromStep = findStepForField(adminHtml, 'form\\.price_from');
const priceToStep = findStepForField(adminHtml, 'form\\.price_to');

// For amount_paid, we need to find both instances
// First, the payment form one (after "Amount received" label)
const amountPaidPaymentMatch = adminHtml.match(/Amount received[^<]*<\/label>[^<]*<input[^>]*type="number"[^>]*step="([^"]+)"[^>]*value=\{form\.amount_paid\}/);
const amountPaidPaymentStep = amountPaidPaymentMatch ? amountPaidPaymentMatch[1] : null;

// For session modal amount_paid (after "Amount paid (R)" label in the modal section)
const sessionModalMatch = adminHtml.match(/Amount paid \(R\)<\/label>[\s\S]{0,500}?<input[\s\S]{0,200}?type="number"[\s\S]{0,200}?step="([^"]+)"[\s\S]{0,200}?value=\{form\.amount_paid\}/);
const sessionModalAmountPaidStep = sessionModalMatch ? sessionModalMatch[1] : null;

// For session modal amount_charged
const sessionChargedMatch = adminHtml.match(/Amount charged \(R\)<\/label>[\s\S]{0,500}?<input[\s\S]{0,200}?type="number"[\s\S]{0,200}?step="([^"]+)"[\s\S]{0,200}?value=\{form\.amount_charged\}/);
const sessionModalAmountChargedStep = sessionChargedMatch ? sessionChargedMatch[1] : null;

assert(maAmountStep === '0.01', `ma_amount_charged has step="0.01" (found "${maAmountStep}")`);
assert(patientPortionStep === '0.01', `patient_portion has step="0.01" (found "${patientPortionStep}")`);
assert(amountPaidPaymentStep === '0.01', `amount_paid (payment form) has step="0.01" (found "${amountPaidPaymentStep}")`);
assert(sessionModalAmountChargedStep === '0.01', `amount_charged (session modal) has step="0.01" (found "${sessionModalAmountChargedStep}")`);
assert(sessionModalAmountPaidStep === '0.01', `amount_paid (session modal) has step="0.01" (found "${sessionModalAmountPaidStep}")`);
assert(authorisedAmountStep === '0.01', `authorised_amount has step="0.01" (found "${authorisedAmountStep}")`);
assert(priceFromStep === '0.01', `price_from has step="0.01" (found "${priceFromStep}")`);
assert(priceToStep === '0.01', `price_to has step="0.01" (found "${priceToStep}")`);

// Check total_sessions does NOT have step="0.01"
const totalSessionsRegex = /placeholder="1"[^>]{0,200}type="number"[^>]{0,200}step="([^"]+)"/;
const totalSessionsMatch = adminHtml.match(totalSessionsRegex);
const totalSessionsStep = totalSessionsMatch ? totalSessionsMatch[1] : 'not found';
assert(totalSessionsStep !== '0.01', `total_sessions does NOT have step="0.01" (found "${totalSessionsStep}")`);

testSection('(b) Static checks on mobile files');

// Read mobile files
const appointmentTsx = readFileSync(resolve(repoRoot, 'mobile/app/appointment/[id].tsx'), 'utf8');
const planTsx = readFileSync(resolve(repoRoot, 'mobile/app/plan/[id].tsx'), 'utf8');
const plansTsx = readFileSync(resolve(repoRoot, 'mobile/app/(tabs)/plans.tsx'), 'utf8');

// Check appointment/[id].tsx
const appointmentDecimalPads = (appointmentTsx.match(/keyboardType="decimal-pad"/g) || []).length;
const appointmentNumeric = (appointmentTsx.match(/keyboardType="numeric"/g) || []).length;
const appointmentMultiplesHint = appointmentTsx.includes('Enter amount in multiples of R100');

assert(appointmentDecimalPads === 3, `appointment/[id].tsx has exactly 3 keyboardType="decimal-pad" (found ${appointmentDecimalPads})`);
assert(appointmentNumeric === 0, `appointment/[id].tsx has 0 keyboardType="numeric" (found ${appointmentNumeric})`);
assert(!appointmentMultiplesHint, `"multiples of R100" hint is removed from appointment/[id].tsx`);

// Check plan/[id].tsx
const planDecimalPads = (planTsx.match(/keyboardType="decimal-pad"/g) || []).length;
const planNumeric = (planTsx.match(/keyboardType="numeric"/g) || []).length;

assert(planDecimalPads === 2, `plan/[id].tsx has exactly 2 keyboardType="decimal-pad" (found ${planDecimalPads})`);
assert(planNumeric === 1, `plan/[id].tsx has exactly 1 keyboardType="numeric" (found ${planNumeric})`);

// Check plans.tsx still has numeric for total sessions
const plansNumeric = (plansTsx.match(/keyboardType="numeric"/g) || []).length;
assert(plansNumeric > 0, `plans.tsx still has keyboardType="numeric" for total sessions (found ${plansNumeric})`);

testSection('(c) Behavioral check with Playwright');

// Try to launch browser
let browser = null;
let skippedBehavioral = false;

try {
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    browserChannel = 'chrome';
  } catch (e) {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    browserChannel = 'msedge';
  }

  const page = await browser.newPage();

  // Extract the actual step value from admin.html
  const actualStep = findStepForField(adminHtml, 'form\\.ma_amount_charged') || '0.01';

  // Test 1: Form with extracted step value (should work)
  const htmlContent = `
    <html>
      <body>
        <form id="f">
          <input id="amt" type="number" min="0" step="${actualStep}">
          <button type="submit">Save</button>
        </form>
        <script>
          document.getElementById('f').addEventListener('submit', function(e) {
            e.preventDefault();
            window.__submitted = true;
          });
        </script>
      </body>
    </html>
  `;

  await page.setContent(htmlContent);
  await page.fill('#amt', '150.50');
  const input = await page.$('#amt');
  const isValid = await input.evaluate(el => el.checkValidity());
  assert(isValid === true, `Input with step="${actualStep}" accepts 150.50 and checkValidity() === true`);

  await page.click('button[type="submit"]');
  const wasSubmitted = await page.evaluate(() => window.__submitted === true);
  assert(wasSubmitted === true, `Form submission succeeded with decimal amount (step="${actualStep}")`);

  // Test 2: Contrast test with old step="100"
  const oldHtmlContent = `
    <html>
      <body>
        <form id="f">
          <input id="amt" type="number" min="0" step="100">
          <button type="submit">Save</button>
        </form>
        <script>
          document.getElementById('f').addEventListener('submit', function(e) {
            e.preventDefault();
            window.__submitted = true;
          });
        </script>
      </body>
    </html>
  `;

  await page.setContent(oldHtmlContent);
  await page.fill('#amt', '150.50');
  const oldInput = await page.$('#amt');
  const oldIsValid = await oldInput.evaluate(el => el.checkValidity());
  assert(oldIsValid === false, `Input with step="100" rejects 150.50 and checkValidity() === false`);

  // Set up submit listener for old form
  await page.evaluate(() => {
    window.__submitted = false;
    document.getElementById('f').addEventListener('submit', function(e) {
      e.preventDefault();
      window.__submitted = true;
    });
  });

  await page.click('button[type="submit"]');
  const oldWasSubmitted = await page.evaluate(() => window.__submitted);
  assert(oldWasSubmitted === false, `Form submission blocked with step="100" and decimal amount`);

  await browser.close();
  console.log(`\nBehavioral check executed with browser channel: ${browserChannel}`);
} catch (e) {
  if (browser) await browser.close();
  console.warn(`\nSKIPPED behavioral check: no system browser available\n${e.message}`);
  skippedBehavioral = true;
}

testSection('JSX Syntax Check');

try {
  const babel = await import('@babel/standalone');
  const scriptMatch = adminHtml.match(/<script type="text\/babel">([\s\S]*?)<\/script>/);
  if (scriptMatch) {
    try {
      babel.transform(scriptMatch[1], { presets: ['react'] });
      console.log('JSX OK');
      testsPassed++;
    } catch (e) {
      console.error(`JSX syntax error: ${e.message}`);
      testsFailed++;
      process.exitCode = 1;
    }
  }
} catch (e) {
  console.warn(`Could not load @babel/standalone: ${e.message}`);
}

testSection('Test Summary');
console.log(`Passed: ${testsPassed}`);
console.log(`Failed: ${testsFailed}`);
if (skippedBehavioral) {
  console.log(`Behavioral check: SKIPPED (no system browser)`);
} else {
  console.log(`Behavioral check: EXECUTED (channel: ${browserChannel})`);
}

if (testsFailed > 0) {
  process.exitCode = 1;
}
