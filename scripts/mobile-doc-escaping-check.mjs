import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.dirname(__dirname);

const files = {
  SickNoteModal: path.join(REPO_ROOT, 'mobile/components/SickNoteModal.tsx'),
  ReferralLetterModal: path.join(REPO_ROOT, 'mobile/components/ReferralLetterModal.tsx'),
  PrescriptionModal: path.join(REPO_ROOT, 'mobile/components/PrescriptionModal.tsx'),
};

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`  ✓ ${message}`);
    passed++;
  } else {
    console.error(`  ✗ ${message}`);
    failed++;
  }
}

function checkFile(name, filePath, expectedEscPatterns) {
  console.log(`\n${name}:`);
  const content = fs.readFileSync(filePath, 'utf8');

  // Check esc() function exists
  assert(content.includes('function esc(s: string): string {'), `Contains esc() function`);

  // Check all expected patterns
  for (const pattern of expectedEscPatterns) {
    const regex = new RegExp(pattern);
    assert(regex.test(content), `Contains escaping pattern: ${pattern}`);
  }
}

console.log('=== Mobile Document HTML Escaping Verification ===\n');

// SickNoteModal checks
checkFile('SickNoteModal.tsx', files.SickNoteModal, [
  'esc\\(p\\.patientName\\)',
  'esc\\(p\\.idNumber\\)',
  'esc\\(p\\.reason',
  'esc\\(p\\.clinicianName',
]);

// ReferralLetterModal checks
checkFile('ReferralLetterModal.tsx', files.ReferralLetterModal, [
  'esc\\(p\\.patientName\\)',
  'esc\\(p\\.idNumber\\)',
  'esc\\(p\\.referTo\\)',
  'esc\\(p\\.message',
  'esc\\(p\\.clinicianName',
  '\\.map\\(esc\\)',
]);

// PrescriptionModal checks (verify it already has esc, do NOT modify)
checkFile('PrescriptionModal.tsx', files.PrescriptionModal, [
  'esc\\(s: string\\): string \\{',
]);

console.log(`\n=== Summary ===`);
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

process.exit(failed > 0 ? 1 : 0);
