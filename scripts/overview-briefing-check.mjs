// Static checks for Overview's Phase-B morning briefing card.
//
// Note on scope vs. the original plan: the plan called for a 5th
// Promise.all() entry (unread-message count) and count-rows repeating
// low-stock/unread/follow-up numbers. Built leaner instead — unreadMsgs was
// already an existing Overview prop (no new fetch needed), and the count
// rows were dropped because "Needs your attention" immediately above
// already shows those exact numbers as persistent alert rows; repeating
// them in a dismiss-once-per-day card directly below looked redundant when
// actually rendered (see .ui-shots/morning-briefing-populated.png). This
// check verifies what was actually built.
//   node scripts/overview-briefing-check.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const adminPath = path.join(__dirname, '..', 'admin.html');
const content = fs.readFileSync(adminPath, 'utf8');

let passed = 0, failed = 0;
const failures = [];
function check(name, cond) {
  if (cond) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}`); }
}

console.log('=== Morning briefing — static checks ===\n');

const ovStart = content.indexOf("function Overview(");
const ovEnd = content.indexOf('\nfunction ', ovStart + 1);
const overviewSrc = content.slice(ovStart, ovEnd);

check('Overview component found', ovStart !== -1);
check('briefingSeen state reads cliniq_briefing_seen from localStorage', /localStorage\.getItem\('cliniq_briefing_seen'\)/.test(overviewSrc));
check('dismissBriefing writes cliniq_briefing_seen to localStorage', /localStorage\.setItem\('cliniq_briefing_seen'/.test(overviewSrc));
check('scheduleShape is computed client-side (no extra fetch — derived from `appts`)', /const scheduleShape = useMemo\(\(\) => \{/.test(overviewSrc));

// Card must sit between "Needs your attention" and "Today's schedule" in source order.
const attentionIdx = overviewSrc.indexOf('Needs your attention');
const briefingIdx  = overviewSrc.indexOf('{/* ── Morning briefing'); // JSX comment specifically — a code comment with similar text exists earlier, near the state declarations
const scheduleIdx  = overviewSrc.indexOf("Today's schedule — the main focus");
check('briefing JSX is positioned after "Needs your attention" in source', attentionIdx !== -1 && briefingIdx !== -1 && briefingIdx > attentionIdx);
check('briefing JSX is positioned before "Today\'s schedule" in source', briefingIdx !== -1 && scheduleIdx !== -1 && briefingIdx < scheduleIdx);

check('empty-day case still shows a message rather than nothing', overviewSrc.includes('No appointments booked today'));
check('Dismiss control present', /title="Dismiss for today"/.test(overviewSrc));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) { console.log('Failures:', failures.join(', ')); process.exit(1); }
