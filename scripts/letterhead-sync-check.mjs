// Group C.3: admin.html's letterheadHtml() duplicates mobile/lib/docTemplate.ts's
// letterhead markup/CSS (no build step means no shared module between the two —
// see the comment above letterheadHtml() in admin.html). This guards against
// silent drift: the CSS block and the genRefSuffix charset must stay identical,
// and the key structural markers (practice-name line, letterhead-image div,
// doc-reference line) must appear in both copies with the same class names.
//   node scripts/letterhead-sync-check.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const mobileSrc = readFileSync(path.join(ROOT, 'mobile', 'lib', 'docTemplate.ts'), 'utf8');
const adminSrc  = readFileSync(path.join(ROOT, 'admin.html'), 'utf8');

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, extra) {
  if (cond) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}${extra !== undefined ? ' — ' + JSON.stringify(extra) : ''}`); }
}

console.log('=== Letterhead sync — admin.html vs mobile/lib/docTemplate.ts ===\n');

const mobileCss = mobileSrc.match(/export const LETTERHEAD_CSS = `([\s\S]*?)`;/)?.[1];
const adminCss  = adminSrc.match(/const LETTERHEAD_CSS_WEB = `([\s\S]*?)`;/)?.[1];
check('mobile LETTERHEAD_CSS block found', !!mobileCss);
check('admin LETTERHEAD_CSS_WEB block found', !!adminCss);
check('CSS blocks are byte-identical', !!mobileCss && !!adminCss && mobileCss === adminCss);

const mobileChars = mobileSrc.match(/const chars = '([^']+)';/)?.[1];
const adminChars  = adminSrc.match(/const chars = '([^']+)';/)?.[1];
check('mobile genRefSuffix charset found', !!mobileChars);
check('admin genRefSuffixWeb charset found', !!adminChars);
check('ref-suffix charsets are identical', !!mobileChars && mobileChars === adminChars);

// Structural markers — same class names, same key substrings.
for (const marker of ['class="lhimg"', 'class="lhdate"', 'class="lh"', 'class="pn"', 'class="ps"', 'class="dd"', 'Practice No: ']) {
  check(`mobile letterheadHeader() contains "${marker}"`, mobileSrc.includes(marker));
  check(`admin letterheadHtml() contains "${marker}"`, adminSrc.includes(marker));
}
check('admin adds a doc-reference line (mobile has no equivalent yet — informational)', adminSrc.includes('class="docref"'));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) { console.log('Failures:', failures.join(', ')); process.exit(1); }
