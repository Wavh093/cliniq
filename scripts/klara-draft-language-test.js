'use strict';
/**
 * Group C.1 (WhatsApp drafting): SYSTEM_PROMPT carries the four supported
 * languages, the placeholder rule, and both draft fence markers; the
 * server's reply post-processing (link-token stripping) leaves a
 * [[draft]]/[[draft:handout]] fence completely untouched — drafts are not a
 * link-registry concept and must round-trip byte-for-byte.
 *   node scripts/klara-draft-language-test.js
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
let lastFetchBody = null;
global.fetch = async (url, opts) => {
  lastFetchBody = JSON.parse(opts.body);
  const next = fetchQueue.shift();
  const body = next || { candidates: [{ content: { parts: [{ text: '(queue empty)' }] } }] };
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
};

const reviewsSrc = require('fs').readFileSync(require('path').join(__dirname, '..', 'api', 'reviews.js'), 'utf8');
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
  console.log('=== Klara draft-language prompt + fence pass-through ===\n');

  const promptMatch = reviewsSrc.match(/const SYSTEM_PROMPT = \[([\s\S]*?)\]\.join\('\\n'\);/);
  check('SYSTEM_PROMPT block found in source', !!promptMatch);
  const prompt = (promptMatch?.[1] || '');

  for (const lang of ['English', 'Afrikaans', 'isiZulu', 'isiXhosa']) {
    check(`SYSTEM_PROMPT mentions ${lang}`, prompt.includes(lang));
  }
  check('SYSTEM_PROMPT documents the [[draft]] fence', prompt.includes('[[draft]]') && prompt.includes('[[/draft]]'));
  check('SYSTEM_PROMPT documents the [[draft:handout]] fence', prompt.includes('[[draft:handout]]'));
  check('SYSTEM_PROMPT documents the {{name}} placeholder', prompt.includes('{{name}}'));
  check('SYSTEM_PROMPT documents the {{date}} placeholder', prompt.includes('{{date}}'));
  check('SYSTEM_PROMPT documents the {{time}} placeholder', prompt.includes('{{time}}'));
  check('SYSTEM_PROMPT forbids real patient names in drafts', /never put a real patient/i.test(prompt));

  // ── A [[draft]] fence round-trips untouched through handleChat's reply post-processing ──
  resetState(); fetchQueue = [];
  const draftReply = 'Sure:\n[[draft]]Hi {{name}}, see you on {{date}} at {{time}}.[[/draft]]';
  queueText(draftReply);
  {
    const res = makeRes();
    await reviews(makeReq({ body: { messages: [{ role: 'user', content: 'draft a reminder' }] } }), res);
    check('draft reply: 200', res.statusCode === 200);
    check('draft fence text unchanged byte-for-byte', res.body?.reply === draftReply, { got: res.body?.reply });
    check('draft reply: links[] is empty (fence is not a link token)', Array.isArray(res.body?.links) && res.body.links.length === 0);
  }

  // ── A [[draft:handout]] fence round-trips untouched too ──
  resetState(); fetchQueue = [];
  const handoutReply = 'Here:\n[[draft:handout]]Post-op care for {{name}}, dated {{date}}.[[/draft]]';
  queueText(handoutReply);
  {
    const res = makeRes();
    await reviews(makeReq({ body: { messages: [{ role: 'user', content: 'draft a handout' }] } }), res);
    check('handout reply: 200', res.statusCode === 200);
    check('handout fence text unchanged byte-for-byte', res.body?.reply === handoutReply, { got: res.body?.reply });
  }

  // ── Normal chat (no draft request) is unaffected — regression guard ──
  resetState(); fetchQueue = [];
  queueText('We had 4 appointments today.');
  {
    const res = makeRes();
    await reviews(makeReq({ body: { messages: [{ role: 'user', content: 'how many appointments today?' }] } }), res);
    check('non-draft reply: 200', res.statusCode === 200);
    check('non-draft reply: text unchanged', res.body?.reply === 'We had 4 appointments today.');
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) { console.log('Failures:', failures.join(', ')); process.exit(1); }
}

run().catch(e => { console.error(e); process.exit(1); });
