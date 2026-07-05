#!/usr/bin/env node
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Fixed functions (copied from SickNoteModal.tsx post-fix)
function todayIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

function dayCount(from, to) {
  const a = new Date(from + 'T00:00:00');
  const b = new Date(to   + 'T00:00:00');
  return Math.max(1, Math.round((b.getTime() - a.getTime()) / 86400000) + 1);
}

function validateIsoString(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function runTests() {
  let passed = 0;
  let failed = 0;

  console.log('=== Testing date math (fixed functions) ===\n');

  // Test dayCount + addDays: dayCount(from, addDays(from, d - 1)) === d
  const fromDate = '2026-07-05';
  const testDurations = [1, 2, 3, 5, 7, 14];

  console.log(`Testing from ${fromDate}:`);
  for (const d of testDurations) {
    const toDate = addDays(fromDate, d - 1);
    const computed = dayCount(fromDate, toDate);
    const pass = computed === d;
    const status = pass ? 'PASS' : 'FAIL';
    console.log(`  ${status}: duration ${d}d => addDays('${fromDate}', ${d - 1}) = '${toDate}', dayCount = ${computed}`);
    if (pass) passed++;
    else failed++;
  }

  // Test todayIso format and TZ-independence
  console.log(`\nTesting todayIso():`);
  const today = todayIso();
  const isoValid = validateIsoString(today);
  const status = isoValid ? 'PASS' : 'FAIL';
  console.log(`  ${status}: returned '${today}' (valid YYYY-MM-DD: ${isoValid})`);
  if (isoValid) passed++;
  else failed++;

  return { passed, failed };
}

function runTestsUnderTimezone(tz) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [__filename, '--child'], {
      env: { ...process.env, TZ: tz },
      stdio: 'pipe',
    });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (data) => {
      stdout += data.toString();
    });

    child.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    child.on('close', (code) => {
      resolve({ tz, stdout, stderr, code });
    });
  });
}

async function main() {
  // If run as child, just run the tests
  if (process.argv.includes('--child')) {
    const result = runTests();
    console.log(`\n=== Summary ===`);
    console.log(`Passed: ${result.passed}`);
    console.log(`Failed: ${result.failed}`);
    process.exit(result.failed > 0 ? 1 : 0);
  }

  // Run under both timezones
  console.log('Running tests under TZ=Africa/Johannesburg...\n');
  const saST = await runTestsUnderTimezone('Africa/Johannesburg');
  console.log(saST.stdout);
  if (saST.stderr) console.error(saST.stderr);

  console.log('\n===========================================\n');
  console.log('Running tests under TZ=UTC...\n');
  const utc = await runTestsUnderTimezone('UTC');
  console.log(utc.stdout);
  if (utc.stderr) console.error(utc.stderr);

  // Check results
  const saPass = saST.code === 0;
  const utcPass = utc.code === 0;

  console.log('\n===========================================');
  console.log('FINAL RESULT:');
  console.log(`  Africa/Johannesburg: ${saPass ? 'PASS' : 'FAIL'}`);
  console.log(`  UTC:                  ${utcPass ? 'PASS' : 'FAIL'}`);
  console.log('===========================================\n');

  if (!saPass || !utcPass) {
    process.exit(1);
  }
}

main().catch(e => {
  console.error('Test runner error:', e);
  process.exit(1);
});
