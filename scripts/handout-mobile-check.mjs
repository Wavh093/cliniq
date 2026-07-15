#!/usr/bin/env node
// Group C.3: mobile/lib/api.ts's saveDocument() type union is widened to
// include 'patient_education' (authoring stays web-only for v1 — this just
// lets the mobile app's document list/view path handle the new type without
// a TS error), and the file still transforms cleanly.
//   node scripts/handout-mobile-check.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as babel from '@babel/standalone';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FILE_PATH = path.join(__dirname, '..', 'mobile', 'lib', 'api.ts');

let allPass = true;
console.log('Handout mobile-parity check\n');
console.log('='.repeat(60));

const content = fs.readFileSync(FILE_PATH, 'utf8');
console.log('\nFile: mobile/lib/api.ts');
console.log('-'.repeat(60));

const hasWidenedUnion = /type:\s*'sick_note'\s*\|\s*'referral_letter'\s*\|\s*'prescription'\s*\|\s*'patient_education'/.test(content);
if (hasWidenedUnion) {
  console.log('  [PASS] saveDocument() type union includes "patient_education"');
} else {
  console.log('  [FAIL] saveDocument() type union missing "patient_education"');
  allPass = false;
}

try {
  babel.transform(content, {
    presets: [['typescript', { isTSX: false, allExtensions: true }]],
    filename: 'api.ts',
  });
  console.log('  [PASS] File syntax valid (Babel transform successful)');
} catch (e) {
  console.log(`  [FAIL] Babel transform failed: ${e.message}`);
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
