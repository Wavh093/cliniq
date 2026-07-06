#!/usr/bin/env node
import fs from 'fs';
import path from 'path';

const APPOINTMENT_FILE = 'C:\\Users\\wavho\\OneDrive\\Documents\\Claude Projects\\Cliniq\\mobile\\app\\appointment\\[id].tsx';
const PLAN_FILE = 'C:\\Users\\wavho\\OneDrive\\Documents\\Claude Projects\\Cliniq\\mobile\\app\\plan\\[id].tsx';

const REMOVED_IDENTIFIERS = [
  'savePayment',
  'paymentMethod',
  'paymentAmount',
  'useCoPayment',
  'maAmountCharged',
  'patientPortion',
  'patientMethod',
  'paymentSaving',
  'paymentSaved',
  'handleSavePayment',
  'paymentCard',
  'coPayToggle',
  'coPayLabel',
  'paymentFields',
  'payFieldLabel',
  'payInput',
  'methodRow',
  'methodChip',
  'methodChipActive',
  'methodChipText',
  'methodChipTextActive',
  'payStepHint',
  'paySubmitBtn',
  'paymentSavedBanner',
  'paymentSavedText',
];

async function runTests() {
  let allPass = true;

  console.log('Appointment Payment Removal Verification\n');
  console.log('='.repeat(70));

  // Test 1: Check that appointment/[id].tsx has no removed identifiers
  console.log('\n[TEST 1] Removed identifiers absent from appointment/[id].tsx');
  console.log('-'.repeat(70));

  const appointmentContent = fs.readFileSync(APPOINTMENT_FILE, 'utf8');
  let foundRemovedIds = [];

  REMOVED_IDENTIFIERS.forEach(id => {
    const regex = new RegExp(`\\b${id}\\b`, 'g');
    if (regex.test(appointmentContent)) {
      foundRemovedIds.push(id);
    }
  });

  if (foundRemovedIds.length === 0) {
    console.log('  [PASS] No removed identifiers found in appointment/[id].tsx');
  } else {
    console.log(`  [FAIL] Found removed identifiers: ${foundRemovedIds.join(', ')}`);
    allPass = false;
  }

  // Test 2: Check that Patient documents section is intact
  console.log('\n[TEST 2] Patient documents section still present');
  console.log('-'.repeat(70));

  const hasPatientDocsMarker = /PATIENT DOCUMENTS/.test(appointmentContent);
  const hasDocsHeaderRow = /s\.docsHeaderRow/.test(appointmentContent);
  const hasDocsTitle = /s\.docsTitle/.test(appointmentContent);
  const hasDocsCard = /s\.docsCard/.test(appointmentContent);
  const hasSickNoteModal = /SickNoteModal/.test(appointmentContent);

  if (hasPatientDocsMarker && hasDocsHeaderRow && hasDocsTitle && hasDocsCard && hasSickNoteModal) {
    console.log('  [PASS] Patient documents section fully intact');
    console.log('    - PATIENT DOCUMENTS comment present');
    console.log('    - docsHeaderRow style used');
    console.log('    - docsTitle style used');
    console.log('    - docsCard style used');
    console.log('    - SickNoteModal rendered');
  } else {
    console.log('  [FAIL] Patient documents section damaged:');
    if (!hasPatientDocsMarker) console.log('    - PATIENT DOCUMENTS marker missing');
    if (!hasDocsHeaderRow) console.log('    - docsHeaderRow style missing');
    if (!hasDocsTitle) console.log('    - docsTitle style missing');
    if (!hasDocsCard) console.log('    - docsCard style missing');
    if (!hasSickNoteModal) console.log('    - SickNoteModal missing');
    allPass = false;
  }

  // Test 3: Check that plan/[id].tsx still has payment UI
  console.log('\n[TEST 3] Plan screen payment UI still intact');
  console.log('-'.repeat(70));

  const planContent = fs.readFileSync(PLAN_FILE, 'utf8');
  const hasPaymentSummary = /Payment summary/.test(planContent);
  const hasSaveSessionPayment = /saveSessionPayment/.test(planContent);
  const hasPaymentModal = /function PaymentModal/.test(planContent);
  const hasPaymentMethod = /payment_method/.test(planContent);

  if (hasPaymentSummary && hasSaveSessionPayment && hasPaymentModal && hasPaymentMethod) {
    console.log('  [PASS] Plan screen payment UI fully intact');
    console.log('    - Payment summary section present');
    console.log('    - saveSessionPayment function imported/used');
    console.log('    - PaymentModal component present');
    console.log('    - Payment method handling present');
  } else {
    console.log('  [FAIL] Plan screen payment UI damaged:');
    if (!hasPaymentSummary) console.log('    - Payment summary section missing');
    if (!hasSaveSessionPayment) console.log('    - saveSessionPayment missing');
    if (!hasPaymentModal) console.log('    - PaymentModal missing');
    if (!hasPaymentMethod) console.log('    - Payment method handling missing');
    allPass = false;
  }

  // Test 4: Babel transform check
  console.log('\n[TEST 4] Babel syntax validation');
  console.log('-'.repeat(70));

  try {
    const babel = await import('@babel/standalone');
    const babelModule = babel.default;

    const result = babelModule.transform(appointmentContent, {
      presets: [
        ['typescript', { isTSX: true, allExtensions: true }],
        'react'
      ]
    });

    if (result && result.code) {
      console.log('  [PASS] Babel transformation successful (syntax valid)');
    } else {
      console.log('  [FAIL] Babel transformation produced no output');
      allPass = false;
    }
  } catch (e) {
    console.log('  [FAIL] Babel transformation error:');
    console.log(`    ${e.message}`);
    allPass = false;
  }

  // Test 5: Check docsHeaderRow and docsTitle style definitions are present
  console.log('\n[TEST 5] Shared style definitions intact');
  console.log('-'.repeat(70));

  const hasDocsHeaderRowStyle = /docsHeaderRow:\s*\{/.test(appointmentContent);
  const hasDocsTitleStyle = /docsTitle:\s*\{/.test(appointmentContent);

  if (hasDocsHeaderRowStyle && hasDocsTitleStyle) {
    console.log('  [PASS] Shared style definitions present');
    console.log('    - docsHeaderRow style definition intact');
    console.log('    - docsTitle style definition intact');
  } else {
    console.log('  [FAIL] Shared style definitions missing:');
    if (!hasDocsHeaderRowStyle) console.log('    - docsHeaderRow definition missing');
    if (!hasDocsTitleStyle) console.log('    - docsTitle definition missing');
    allPass = false;
  }

  // Test 6: Verify btnDim is still used (shared style)
  console.log('\n[TEST 6] Shared btnDim style still in use');
  console.log('-'.repeat(70));

  const btnDimMatches = appointmentContent.match(/saving && s\.btnDim/g) || [];
  const hasBtnDimStyle = /btnDim:\s*\{\s*opacity:\s*0\.5\s*\}/.test(appointmentContent);

  if (btnDimMatches.length > 0 && hasBtnDimStyle) {
    console.log('  [PASS] btnDim style still in use for other buttons');
    console.log(`    - ${btnDimMatches.length} usage(s) found (action buttons)`);
    console.log('    - btnDim style definition intact');
  } else {
    console.log('  [FAIL] btnDim style issue:');
    if (btnDimMatches.length === 0) console.log('    - No btnDim usage found');
    if (!hasBtnDimStyle) console.log('    - btnDim definition missing');
    allPass = false;
  }

  // Summary
  console.log('\n' + '='.repeat(70));
  if (allPass) {
    console.log('OVERALL: PASS\n');
    process.exit(0);
  } else {
    console.log('OVERALL: FAIL\n');
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Test execution error:', err);
  process.exit(1);
});
