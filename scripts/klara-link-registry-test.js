'use strict';
/**
 * Tests the "link not names" post-processing in api/reviews.js handleChat:
 * a reply containing a [[link:key]] token for a key that's actually in
 * LINK_REGISTRY surfaces it in the `links` array (and keeps the token in the
 * text, for the client renderer); an unregistered/hacked key is stripped
 * from both the reply text and the `links` array.
 *   node scripts/klara-link-registry-test.js
 */

process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY = 'anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
process.env.GEMINI_API_KEY = 'fake-gemini-key';
delete process.env.PRACTICE_ID;

const PRACTICE_ID = '00000000-0000-0000-0000-000000000001';

const state = { tables: {}, users: {} };
function resetState() {
  state.tables = { staff: [{ id: 'staff-1', practice_id: PRACTICE_ID, user_id: 'user-1', role: 'admin', active: true }] };
  state.users = { 'staff-token': { id: 'user-1', email: 'doc@example.com' } };
}
function makeBuilder(table) {
  const q = { table, filters: [] };
  const b = {};
  for (const m of ['select', 'eq', 'neq', 'is', 'not', 'or', 'in', 'gt', 'gte', 'lt', 'lte', 'order', 'limit']) b[m] = () => b;
  b.single = () => b; b.maybeSingle = () => b;
  b.then = (onF) => Promise.resolve().then(() => onF({ data: state.tables[q.table] || [], error: null, count: 0 }));
  return b;
}
const supabaseMock = {
  createClient: () => ({
    from: table => makeBuilder(table),
    auth: { getUser: async token => { const u = state.users[token]; return u ? { data: { user: u }, error: null } : { data: { user: null }, error: { message: 'bad token' } }; } },
  }),
};
const Module = require('module');
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '@supabase/supabase-js') return supabaseMock;
  return origLoad.apply(this, arguments);
};

let fetchQueue = [];
function queueText(text) { fetchQueue.push({ candidates: [{ content: { parts: [{ text }] } }] }); }
global.fetch = async () => {
  const next = fetchQueue.shift();
  const body = next || { candidates: [{ content: { parts: [{ text: '(queue empty)' }] } }] };
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
};

const reviews = require('../api/reviews');

function makeReq({ body }) {
  return { method: 'POST', query: { action: 'chat' }, body, headers: { authorization: 'Bearer staff-token', 'x-forwarded-for': '10.0.0.1' }, socket: { remoteAddress: '127.0.0.1' } };
}
function makeRes() {
  const res = { statusCode: null, body: null };
  res.setHeader = () => {};
  res.status = c => { res.statusCode = c; return res; };
  res.json = obj => { res.body = obj; return res; };
  res.end = () => res;
  return res;
}

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, extra) {
  if (cond) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL ${name}${extra ? ' — ' + JSON.stringify(extra) : ''}`); }
}

async function run() {
  console.log('=== Klara link registry ===\n');

  // ── Registered key surfaces in links[], token kept in text ──
  resetState(); fetchQueue = [];
  queueText('You have unscheduled sessions.\n[[link:plans_unscheduled]]');
  {
    const res = makeRes();
    await reviews(makeReq({ body: { messages: [{ role: 'user', content: 'any unscheduled sessions?' }] } }), res);
    check('registered key: 200', res.statusCode === 200);
    check('registered key: token kept in reply text', res.body?.reply?.includes('[[link:plans_unscheduled]]'));
    check('registered key: links[] has the resolved entry', res.body?.links?.[0]?.key === 'plans_unscheduled' && res.body.links[0].page === 'treatment_plans');
  }

  // ── Unregistered/hacked key stripped from both text and links[] ──
  resetState(); fetchQueue = [];
  queueText('Click here.\n[[link:delete_all_patients]]');
  {
    const res = makeRes();
    await reviews(makeReq({ body: { messages: [{ role: 'user', content: 'hi' }] } }), res);
    check('unregistered key: 200', res.statusCode === 200);
    check('unregistered key: token stripped from reply text', !res.body?.reply?.includes('[[link:'));
    check('unregistered key: links[] is empty', Array.isArray(res.body?.links) && res.body.links.length === 0);
  }

  // ── Plain reply with no link tokens: unaffected ──
  resetState(); fetchQueue = [];
  queueText('Everything looks fine today.');
  {
    const res = makeRes();
    await reviews(makeReq({ body: { messages: [{ role: 'user', content: 'how are we doing?' }] } }), res);
    check('no-link reply: 200', res.statusCode === 200);
    check('no-link reply: text unchanged', res.body?.reply === 'Everything looks fine today.');
    check('no-link reply: links[] is empty', Array.isArray(res.body?.links) && res.body.links.length === 0);
  }

  // ── Every LINK_REGISTRY page id is a real admin.html page-switch case ──
  {
    const adminSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'admin.html'), 'utf8');
    const reviewsSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'api', 'reviews.js'), 'utf8');
    const registryMatch = reviewsSrc.match(/const LINK_REGISTRY = \{([\s\S]*?)\n\};/);
    check('LINK_REGISTRY block found in source', !!registryMatch);
    const pageIds = [...(registryMatch?.[1] || '').matchAll(/page:\s*'([a-z_]+)'/g)].map(m => m[1]);
    check('LINK_REGISTRY has at least one entry', pageIds.length > 0);
    for (const pid of pageIds) {
      check(`LINK_REGISTRY page "${pid}" exists in admin.html's page switch`, new RegExp(`case '${pid}':`).test(adminSrc));
    }
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) { console.log('Failures:', failures.join(', ')); process.exit(1); }
}

run().catch(e => { console.error(e); process.exit(1); });
