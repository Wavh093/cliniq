// Verifies scripts/dev-stub-server.js's mocks for the Klara chat flows that
// were previously unmocked (POST /api/reviews?action=chat, POST/GET
// /api/notify?action=ai-ask) and the now-stateful time_blocks resource.
// These mocks are a prerequisite for any Playwright test that exercises a
// Klara chat flow — see CLAUDE.md's "test mocks silently missing a path"
// named mistake.
//   node scripts/dev-stub-chat-mock-test.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 4179;
const BASE = `http://localhost:${PORT}`;

let passed = 0, failed = 0;
const failures = [];
function check(name, cond) {
  if (cond) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}`); }
}

async function postChat(content) {
  const r = await fetch(`${BASE}/api/reviews?action=chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content }] }),
  });
  return { status: r.status, body: await r.json() };
}

async function main() {
  const server = spawn(process.execPath, [path.join(__dirname, 'dev-stub-server.js'), String(PORT)], { stdio: ['ignore', 'pipe', 'ignore'] });
  process.on('exit', () => { try { server.kill(); } catch {} });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('stub server did not start in time')), 5000);
    server.stdout.on('data', d => { if (String(d).includes('stub server on')) { clearTimeout(t); resolve(); } });
  });

  console.log('\n=== POST /api/reviews?action=chat ===');
  {
    const { status, body } = await postChat('hello there');
    check('default chat: 200', status === 200);
    check('default chat: has reply/links/model shape', typeof body.reply === 'string' && Array.isArray(body.links) && body.model === 'stub');
  }
  {
    const { body } = await postChat('__STUB_LINK__');
    check('link marker: reply contains link token', body.reply.includes('[[link:plans_unscheduled]]'));
    check('link marker: links array has matching entry', body.links?.[0]?.key === 'plans_unscheduled' && body.links[0].page === 'treatment_plans');
  }
  {
    const { body } = await postChat('__STUB_DRAFT__');
    check('draft marker: reply contains fence markers', body.reply.includes('[[draft]]') && body.reply.includes('[[/draft]]'));
    check('draft marker: contains placeholder tokens', body.reply.includes('{{name}}') && body.reply.includes('{{date}}'));
  }
  {
    const { body } = await postChat('__STUB_ACTION__');
    check('action marker: proposed_action present', body.proposed_action?.type === 'propose_mark_no_show');
    check('action marker: has nonce + expires_at', typeof body.proposed_action.nonce === 'string' && typeof body.proposed_action.expires_at === 'string');
  }
  {
    // Regression: the plain reviews-list GET route must be unaffected by the new chat branch.
    const r = await fetch(`${BASE}/api/reviews?status=new`);
    const body = await r.json();
    check('reviews GET regression: still returns list shape', Array.isArray(body.reviews) && body.total === 0);
  }

  console.log('\n=== /api/notify?action=ai-ask ===');
  {
    const r = await fetch(`${BASE}/api/notify?action=ai-ask`);
    const body = await r.json();
    check('ai-ask GET: fresh usage shape', body.used === 0 && body.limit === 10 && body.remaining === 10);
  }
  {
    let last;
    for (let i = 1; i <= 10; i++) {
      const r = await fetch(`${BASE}/api/notify?action=ai-ask`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: `q${i}` }),
      });
      last = { status: r.status, body: await r.json() };
    }
    check('ai-ask POST 1-10: last (10th) succeeds with used=10/remaining=0', last.status === 200 && last.body.used === 10 && last.body.remaining === 0);
    check('ai-ask POST 1-10: answer shape present', typeof last.body.answer === 'string');

    const r11 = await fetch(`${BASE}/api/notify?action=ai-ask`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: 'q11' }),
    });
    const body11 = await r11.json();
    check('ai-ask POST 11th: 429', r11.status === 429);
    check('ai-ask POST 11th: error shape carries usage', typeof body11.error === 'string' && body11.remaining === 0);
  }
  {
    const r = await fetch(`${BASE}/api/notify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const body = await r.json();
    check('notify default route regression: unaffected by ai-ask branch', body.success === true);
  }

  console.log('\n=== /api/appointments?resource=time_blocks ===');
  {
    const r = await fetch(`${BASE}/api/appointments?resource=time_blocks`);
    const body = await r.json();
    check('time_blocks GET: starts empty', Array.isArray(body.time_blocks) && body.time_blocks.length === 0);
  }
  let blockId;
  {
    const r = await fetch(`${BASE}/api/appointments?resource=time_blocks`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ start_datetime: '2026-08-01T09:00:00', end_datetime: '2026-08-01T10:00:00', reason: 'Test' }),
    });
    const body = await r.json();
    check('time_blocks POST: 201 with time_block shape', r.status === 201 && !!body.time_block?.id);
    blockId = body.time_block?.id;
  }
  {
    const r = await fetch(`${BASE}/api/appointments?resource=time_blocks`);
    const body = await r.json();
    check('time_blocks GET after POST: round-trips the posted block', body.time_blocks.some(b => b.id === blockId));
  }
  {
    const r = await fetch(`${BASE}/api/appointments?resource=time_blocks`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ start_datetime: '2026-08-01T10:00:00', end_datetime: '2026-08-01T09:00:00' }),
    });
    check('time_blocks POST: rejects end before start', r.status === 400);
  }
  {
    const r = await fetch(`${BASE}/api/appointments?resource=time_blocks&id=${blockId}`, { method: 'DELETE' });
    const body = await r.json();
    check('time_blocks DELETE: ok:true', r.status === 200 && body.ok === true);
  }
  {
    const r = await fetch(`${BASE}/api/appointments?resource=time_blocks`);
    const body = await r.json();
    check('time_blocks GET after DELETE: empty again', body.time_blocks.length === 0);
  }

  server.kill();

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) { console.log('Failures:', failures.join(', ')); process.exit(1); }
}

main().catch(e => { console.error(e); process.exit(1); });
