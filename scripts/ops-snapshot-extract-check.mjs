// Verifies buildOpsSnapshot was extracted from api/reviews.js into
// api/_lib/opsSnapshot.js with zero behavior change: api/reviews.js requires
// the new module (not a local re-implementation), the module exports a
// working buildOpsSnapshot(db), and its output against a minimal mocked
// Supabase client still produces the expected "CLINIC STATS" header and
// section markers.
//   node scripts/ops-snapshot-extract-check.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const ROOT = path.join(__dirname, '..');

let passed = 0, failed = 0;
const failures = [];
function check(name, cond) {
  if (cond) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}`); }
}

console.log('=== Static checks ===');
const reviewsSrc = fs.readFileSync(path.join(ROOT, 'api', 'reviews.js'), 'utf8');
check('api/reviews.js requires ./_lib/opsSnapshot', /require\(['"]\.\/_lib\/opsSnapshot['"]\)/.test(reviewsSrc));
check('api/reviews.js no longer defines buildOpsSnapshot locally', !/async function buildOpsSnapshot/.test(reviewsSrc));
check('api/reviews.js no longer defines practiceNow locally', !/function practiceNow/.test(reviewsSrc));
check('api/reviews.js no longer defines revenueForRange locally', !/async function revenueForRange/.test(reviewsSrc));
// As of Phase 1, api/reviews.js's handleChat no longer calls buildOpsSnapshot
// directly — it was replaced by on-demand tool-calling (KLARA_TOOLS), which is
// the whole point of that phase. buildOpsSnapshot itself is kept (and still
// exported) for reuse by later phases (e.g. the mobile compact snapshot).

const snapshotPath = path.join(ROOT, 'api', '_lib', 'opsSnapshot.js');
check('api/_lib/opsSnapshot.js exists', fs.existsSync(snapshotPath));
const snapshotSrc = fs.readFileSync(snapshotPath, 'utf8');
check('opsSnapshot.js exports buildOpsSnapshot', /module\.exports\s*=\s*\{[^}]*\bbuildOpsSnapshot\b/.test(snapshotSrc));

console.log('\n=== Behavioral check (mocked DB fixture) ===');
// Set required env before requiring anything that touches api/_lib/supabase.js.
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY = 'anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
delete process.env.PRACTICE_ID;

const { buildOpsSnapshot } = require('../api/_lib/opsSnapshot.js');

// Minimal chainable query-builder mock: every method returns `this`, and the
// builder resolves (via `.then`, PostgREST-style — see CLAUDE.md's thenable
// gotcha) to a canned { data, count } depending on the table queried.
function makeBuilder(result) {
  const b = {};
  const chain = ['select', 'eq', 'not', 'is', 'gte', 'lte', 'limit', 'order', 'gt'];
  for (const m of chain) b[m] = () => b;
  b.then = (resolve) => resolve(result);
  return b;
}

const mockDb = {
  from(table) {
    if (table === 'appointments') return makeBuilder({ data: [{ status: 'completed' }, { status: 'pending' }], count: 2 });
    if (table === 'patients')     return makeBuilder({ data: [], count: 5 });
    if (table === 'treatment_plan_sessions') return makeBuilder({ data: [] });
    if (table === 'contact_submissions') return makeBuilder({ data: [] });
    if (table === 'inventory_items') return makeBuilder({ data: [] });
    return makeBuilder({ data: [], count: 0 });
  },
};

const snapshot = await buildOpsSnapshot(mockDb);
check('buildOpsSnapshot returns a non-null string', typeof snapshot === 'string' && snapshot.length > 0);
check('output starts with the CLINIC STATS header', snapshot.startsWith('CLINIC STATS (the only clinic-specific data you may use):'));
check('output includes today\'s appointments section', snapshot.includes("appointments:"));
check('output includes a Patients section', snapshot.includes('Patients:'));
check('output includes a Revenue section', snapshot.includes('Revenue (ZAR'));
check('output includes an Inventory section', snapshot.includes('Inventory:'));
check('output contains no leaked identifiers from the fixture (aggregates only)', !/jane@example\.com|0821234567/.test(snapshot));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) { console.log('Failures:', failures.join(', ')); process.exit(1); }
