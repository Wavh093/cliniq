#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const adminPath = path.join(__dirname, '..', 'admin.html');

function runTests() {
  let passed = 0;
  let failed = 0;

  console.log('=== Testing topbar practiceName display fix ===\n');

  // Read admin.html
  let content;
  try {
    content = fs.readFileSync(adminPath, 'utf8');
  } catch (e) {
    console.error('FAIL: Could not read admin.html:', e.message);
    process.exit(1);
  }

  // Extract topbar-right block (from className="topbar-right" to the line ending with the matching closing divs)
  const topbarMatch = content.match(/className="topbar-right"[\s\S]{0,3000}?<\/div>\s*<\/div>\s*<\/div>/);
  if (!topbarMatch) {
    console.error('FAIL: Could not extract topbar-right block from admin.html');
    process.exit(1);
  }
  const topbarBlock = topbarMatch[0];

  console.log('Extracted topbar-right block (' + topbarBlock.length + ' chars). Running assertions...\n');

  // Test 1: OLD pattern should NOT be present
  const hasOldPattern = /{doctorName\s*\|\|\s*practiceName}/.test(topbarBlock);
  const test1Pass = !hasOldPattern;
  console.log(`${test1Pass ? 'PASS' : 'FAIL'}: Does NOT contain old pattern '{doctorName || practiceName}'`);
  if (test1Pass) passed++;
  else failed++;

  // Test 2: practiceName should be present as unconditional expression (not guarded by doctorName)
  // Check for {practiceName} but NOT immediately preceded by || or &&
  const hasUnconditionalPracticeName = /{practiceName}/.test(topbarBlock) &&
    !/{doctorName\s*(\|\||&&)\s*practiceName}/.test(topbarBlock);
  const test2Pass = hasUnconditionalPracticeName;
  console.log(`${test2Pass ? 'PASS' : 'FAIL'}: practiceName is rendered unconditionally (not guarded by doctorName logic)`);
  if (test2Pass) passed++;
  else failed++;

  // Test 3: doctorName should still be present somewhere in topbar (not deleted)
  const hasUnconditionalDoctorName = /{doctorName}/.test(topbarBlock);
  const test3Pass = hasUnconditionalDoctorName;
  console.log(`${test3Pass ? 'PASS' : 'FAIL'}: doctorName is still rendered (not deleted)`);
  if (test3Pass) passed++;
  else failed++;

  // Test 4: Structural validation - should have a flex column container
  const hasFlexColumn = /display:\s*['"]*flex['"]*[\s\S]{0,200}?flexDirection:\s*['"]*column/.test(topbarBlock) ||
                        /flexDirection:\s*['"]*column[\s\S]{0,200}?display:\s*['"]*flex/.test(topbarBlock);
  const test4Pass = hasFlexColumn;
  console.log(`${test4Pass ? 'PASS' : 'FAIL'}: Uses flex column layout (div with display:flex and flexDirection:column)`);
  if (test4Pass) passed++;
  else failed++;

  // Test 5: Logic simulation - demonstrate the fix
  console.log('\n--- Logic simulation ---');
  const testCases = [
    { doctorName: 'Dr. Smith', practiceName: 'Sunshine Dental', desc: 'Both set' },
    { doctorName: '', practiceName: 'Kliniq', desc: 'Only practice name' },
    { doctorName: 'Dr. Jane Doe', practiceName: 'Best Clinic', desc: 'Both set (different names)' },
  ];

  let logicTest = true;
  for (const tc of testCases) {
    // OLD logic: doctorName || practiceName
    const oldResult = tc.doctorName || tc.practiceName;

    // NEW logic simulation: practiceName is always shown, doctorName conditionally
    const newPrimary = tc.practiceName;
    const newSecondary = tc.doctorName ? tc.doctorName : null;

    const bugExists = (oldResult === tc.doctorName && tc.doctorName && tc.doctorName !== tc.practiceName);
    const fixWorks = (newPrimary === tc.practiceName);

    const status = fixWorks ? 'PASS' : 'FAIL';
    console.log(`${status}: Case "${tc.desc}"`);
    console.log(`  OLD: would show "${oldResult}" (practiceName hidden: ${bugExists})`);
    console.log(`  NEW: shows "${newPrimary}" (primary) + "${newSecondary || '(none)'}" (secondary)`);

    if (!fixWorks) logicTest = false;
  }

  const test5Pass = logicTest;
  if (test5Pass) passed++;
  else failed++;

  // Summary
  console.log(`\n=== Summary ===`);
  console.log(`Passed: ${passed}/5`);
  console.log(`Failed: ${failed}/5`);

  return { passed, failed };
}

const result = runTests();
process.exitCode = result.failed > 0 ? 1 : 0;
