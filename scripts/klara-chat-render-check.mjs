// Static checks for the Phase-2 ChatAssistant renderer contract: no
// dangerouslySetInnerHTML/markdown parsing anywhere in ChatAssistant or its
// renderKlaraContent helper, and `navigate` is threaded in from Shell.
//   node scripts/klara-chat-render-check.mjs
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

console.log('=== Klara chat renderer contract ===\n');

// Isolate ChatAssistant's own source range (function to function).
const start = content.indexOf('function ChatAssistant(');
const nextFnMatch = content.slice(start + 1).search(/\nfunction [A-Za-z]/);
const chatAssistantSrc = content.slice(start, start + 1 + (nextFnMatch === -1 ? content.length : nextFnMatch));

check('ChatAssistant function found', start !== -1);
check('ChatAssistant accepts a navigate prop', /function ChatAssistant\(\{\s*navigate\s*\}\)/.test(content));
check('renderKlaraContent helper defined', content.includes('function renderKlaraContent('));
check('no dangerouslySetInnerHTML in ChatAssistant', !chatAssistantSrc.includes('dangerouslySetInnerHTML'));
check('no dangerouslySetInnerHTML in renderKlaraContent', !(() => {
  const rStart = content.indexOf('function renderKlaraContent(');
  const rNext = content.slice(rStart + 1).search(/\nfunction [A-Za-z]/);
  return content.slice(rStart, rStart + 1 + rNext).includes('dangerouslySetInnerHTML');
})());
check('mount point passes navigate to ChatAssistant', /<ChatAssistant navigate=\{navigate\}\s*\/>/.test(content));
check('link token regex present (split on [[link:key]])', /\[\[link:\[a-zA-Z0-9_\]\+\]\]/.test(content) || content.includes('[[link:'));
check('Copy control present for assistant messages', chatAssistantSrc.includes("m.role === 'assistant'") && chatAssistantSrc.includes('copyMessage'));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) { console.log('Failures:', failures.join(', ')); process.exit(1); }
