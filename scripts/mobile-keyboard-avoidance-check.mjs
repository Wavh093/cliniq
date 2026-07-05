#!/usr/bin/env node
import fs from 'fs';
import path from 'path';

const FILES = [
  'components/SickNoteModal.tsx',
  'components/ReferralLetterModal.tsx',
  'components/PrescriptionModal.tsx',
];

const MOBILE_DIR = 'C:\\Users\\wavho\\OneDrive\\Documents\\Claude Projects\\Cliniq\\mobile';

let allPass = true;

console.log('Mobile Keyboard Avoidance Check\n');
console.log('=' .repeat(60));

FILES.forEach(file => {
  const filePath = path.join(MOBILE_DIR, file);
  const content = fs.readFileSync(filePath, 'utf8');

  console.log(`\n${file}`);
  console.log('-'.repeat(60));

  let filePass = true;

  // Check 1: KeyboardAvoidingView in imports
  const hasKeyboardAvoidingImport = /from\s+['"]react-native['"];/.test(content) &&
    /KeyboardAvoidingView/.test(content.split('\n').slice(0, 15).join('\n'));

  if (hasKeyboardAvoidingImport) {
    console.log('  [PASS] KeyboardAvoidingView imported from react-native');
  } else {
    console.log('  [FAIL] KeyboardAvoidingView not imported from react-native');
    filePass = false;
  }

  // Check 2: KeyboardAvoidingView appears as JSX tag (open and close)
  const hasKAVOpening = /<KeyboardAvoidingView/.test(content);
  const hasKAVClosing = /<\/KeyboardAvoidingView>/.test(content);

  if (hasKAVOpening && hasKAVClosing) {
    console.log('  [PASS] KeyboardAvoidingView JSX tags present (open and close)');
  } else {
    console.log('  [FAIL] KeyboardAvoidingView JSX tags missing');
    filePass = false;
  }

  // Check 3: If file has multiline, it should have InputAccessoryView
  const hasMultiline = /multiline/.test(content);

  if (hasMultiline) {
    const hasInputAccessoryImport = /InputAccessoryView/.test(
      content.split('\n').slice(0, 20).join('\n')
    );
    const hasInputAccessoryView = /<InputAccessoryView/.test(content) &&
      /<\/InputAccessoryView>/.test(content);
    const hasInputAccessoryViewID = /inputAccessoryViewID/.test(content);

    if (!hasInputAccessoryImport) {
      console.log('  [FAIL] File has multiline TextInput but InputAccessoryView not imported');
      filePass = false;
    } else {
      console.log('  [PASS] InputAccessoryView imported');
    }

    if (!hasInputAccessoryView) {
      console.log('  [FAIL] File has multiline TextInput but InputAccessoryView not rendered');
      filePass = false;
    } else {
      console.log('  [PASS] InputAccessoryView rendered');
    }

    if (!hasInputAccessoryViewID) {
      console.log('  [FAIL] Multiline TextInput missing inputAccessoryViewID');
      filePass = false;
    } else {
      console.log('  [PASS] Multiline TextInput has inputAccessoryViewID');
    }
  } else {
    console.log('  [INFO] No multiline TextInput in this file');
  }

  if (!filePass) {
    allPass = false;
  }
});

console.log('\n' + '='.repeat(60));
if (allPass) {
  console.log('OVERALL: PASS\n');
  process.exit(0);
} else {
  console.log('OVERALL: FAIL\n');
  process.exit(1);
}
