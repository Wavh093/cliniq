#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import * as babel from '@babel/standalone';

const MOBILE_DIR = 'C:\\Users\\wavho\\OneDrive\\Documents\\Claude Projects\\Cliniq\\mobile';
const FILE_PATH = path.join(MOBILE_DIR, 'app/plan/[id].tsx');

let allPass = true;

console.log('Plan Reminder Options Check\n');
console.log('='.repeat(60));

const content = fs.readFileSync(FILE_PATH, 'utf8');

console.log('\nFile: mobile/app/plan/[id].tsx');
console.log('-'.repeat(60));

// Check 1: WhatsApp button still present
const hasWhatsAppBtn = /logo-whatsapp/.test(content) &&
  /wa\.me\//.test(content) &&
  /plan\.patients\?\.phone/.test(content);

if (hasWhatsAppBtn) {
  console.log('  [PASS] WhatsApp button present and gated on phone');
} else {
  console.log('  [FAIL] WhatsApp button missing or not gated on phone');
  allPass = false;
}

// Check 2: Call button present and gated on phone
const hasCallBtn = /name="call"/.test(content) &&
  /callPatient/.test(content) &&
  /plan\.patients\?\.phone/.test(content);

if (hasCallBtn) {
  console.log('  [PASS] Call button present and gated on phone');
} else {
  console.log('  [FAIL] Call button missing or not gated on phone');
  allPass = false;
}

// Check 3: Call handler with tel: URL
const hasCallHandler = /const callPatient/.test(content) &&
  /tel:/.test(content);

if (hasCallHandler) {
  console.log('  [PASS] Call handler with tel: URL present');
} else {
  console.log('  [FAIL] Call handler with tel: URL missing');
  allPass = false;
}

// Check 4: Email button present and gated on email
const hasEmailBtn = /name="mail"/.test(content) &&
  /emailPatient/.test(content) &&
  /plan\.patients\?\.email/.test(content);

if (hasEmailBtn) {
  console.log('  [PASS] Email button present and gated on email');
} else {
  console.log('  [FAIL] Email button missing or not gated on email');
  allPass = false;
}

// Check 5: Email handler with mail.google.com URL
const hasEmailHandler = /const emailPatient/.test(content) &&
  /mail\.google\.com/.test(content) &&
  /view=cm/.test(content);

if (hasEmailHandler) {
  console.log('  [PASS] Email handler with Gmail compose URL present');
} else {
  console.log('  [FAIL] Email handler with Gmail compose URL missing');
  allPass = false;
}

// Check 6: Reminder message helper function
const hasBuildMessageHelper = /const buildReminderMessage/.test(content) &&
  /Hi \$\{p\.patients\?\.first_name\}/.test(content);

if (hasBuildMessageHelper) {
  console.log('  [PASS] buildReminderMessage helper function present');
} else {
  console.log('  [FAIL] buildReminderMessage helper function missing');
  allPass = false;
}

// Check 7: Babel transform succeeds
try {
  const result = babel.transform(content, {
    presets: [
      ['typescript', { isTSX: true, allExtensions: true }],
      'react',
    ],
  });
  console.log('  [PASS] File syntax valid (Babel transform successful)');
} catch (e) {
  console.log(`  [FAIL] Babel transform failed: ${e.message}`);
  allPass = false;
}

// Check 8: canOpenURL checks for Call
const hasCallCanOpenURL = /const callPatient[\s\S]*?Linking\.canOpenURL\(telUrl\)/.test(content);

if (hasCallCanOpenURL) {
  console.log('  [PASS] Call handler includes canOpenURL check');
} else {
  console.log('  [FAIL] Call handler missing canOpenURL check');
  allPass = false;
}

// Check 9: canOpenURL checks for Email
const hasEmailCanOpenURL = /const emailPatient[\s\S]*?Linking\.canOpenURL\(mailUrl\)/.test(content);

if (hasEmailCanOpenURL) {
  console.log('  [PASS] Email handler includes canOpenURL check');
} else {
  console.log('  [FAIL] Email handler missing canOpenURL check');
  allPass = false;
}

console.log('\n' + '='.repeat(60));
if (allPass) {
  console.log('OVERALL: PASS\n');
  process.exit(0);
} else {
  console.log('OVERALL: FAIL\n');
  process.exit(1);
}
