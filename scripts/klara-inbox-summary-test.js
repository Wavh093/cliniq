'use strict';
/**
 * Group C.2 Tier 1: get_inbox_summary() must return counts only — never a
 * message body, submitter name, email or phone — and must exclude review
 * rows (topic='general' + phone sentinel '__review__') from its counts, the
 * same way api/contact.js's real inbox GET does.
 *   node scripts/klara-inbox-summary-test.js
 */

process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY = 'anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
process.env.GEMINI_API_KEY = 'fake-gemini-key';
delete process.env.PRACTICE_ID;

const PRACTICE_ID = '00000000-0000-0000-0000-000000000001';
const LEAK_PATTERNS = [/leaktest@example\.com/i, /0821234567/, /Jane\s+Secretpatient/i, /please help me with my invoice/i];

const state = { tables: {}, users: {} };
function resetState() {
  const now = Date.now();
  const daysAgo = n => new Date(now - n * 86400000).toISOString();
  state.tables = {
    staff: [{ id: 'staff-1', practice_id: PRACTICE_ID, user_id: 'user-1', role: 'admin', active: true }],
    contact_submissions: [
      // Real inbox messages — status/topic/created_at only should ever surface.
      { practice_id: PRACTICE_ID, phone: '0821234567', topic: 'appointment', status: 'new', created_at: daysAgo(3),
        name: 'Jane Secretpatient', email: 'leaktest@example.com', message: 'please help me with my invoice' },
      { practice_id: PRACTICE_ID, phone: '0821234568', topic: 'general', status: 'new', created_at: daysAgo(1),
        name: 'Other Patient', email: 'other@example.com', message: 'question about parking' },
      { practice_id: PRACTICE_ID, phone: '0821234569', topic: 'emergency', status: 'read', created_at: daysAgo(5),
        name: 'Third Patient', email: 'third@example.com', message: 'emergency last week' },
      // Review row — same table, must be excluded from inbox counts (sentinel phone).
      { practice_id: PRACTICE_ID, phone: '__review__', topic: 'general', status: 'new', created_at: daysAgo(0),
        message: JSON.stringify({ _review: true, rating: 5, text: 'Loved it' }) },
    ],
  };
  state.users = { 'staff-token': { id: 'user-1', email: 'doc@example.com' } };
}
function applyFilters(rows, filters) {
  return rows.filter(row => filters.every(([m, args]) => {
    if (m === 'eq') return row[args[0]] === args[1];
    if (m === 'neq') return row[args[0]] !== args[1];
    if (m === 'or') {
      // Only the exact clause api/reviews.js issues: 'phone.is.null,phone.neq.__review__'
      return row.phone == null || row.phone !== '__review__';
    }
    return true;
  }));
}
function makeBuilder(table) {
  const q = { table, filters: [] };
  const b = {};
  for (const m of ['select', 'eq', 'neq', 'is', 'not', 'or', 'in', 'gt', 'gte', 'lt', 'lte', 'order', 'limit']) {
    b[m] = (...args) => { q.filters.push([m, args]); return b; };
  }
  b.single = () => b; b.maybeSingle = () => b;
  b.then = (onF) => Promise.resolve().then(() => {
    const rows = state.tables[q.table] || [];
    const matched = applyFilters(rows, q.filters);
    return onF({ data: matched, error: null, count: matched.length });
  });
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
let fetchCalls = [];
function queueFunctionCall(name, args) { fetchQueue.push({ candidates: [{ content: { parts: [{ functionCall: { name, args } }] } }] }); }
function queueText(text) { fetchQueue.push({ candidates: [{ content: { parts: [{ text }] } }] }); }
global.fetch = async (url, opts) => {
  fetchCalls.push({ url, body: JSON.parse(opts.body) });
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
  console.log('=== Klara get_inbox_summary — Tier 1 metadata ===\n');

  resetState();
  fetchQueue = []; fetchCalls = [];
  queueFunctionCall('get_inbox_summary', {});
  queueText('ok');
  const res = makeRes();
  await reviews(makeReq({ body: { messages: [{ role: 'user', content: 'how is the inbox looking?' }] } }), res);
  check('executed without error', res.statusCode === 200, { statusCode: res.statusCode, body: res.body });

  const fnTurn = fetchCalls[1]?.body?.contents?.find(c => c.role === 'function');
  const result = fnTurn?.parts?.[0]?.functionResponse?.response ?? {};
  const resultJson = JSON.stringify(result);

  check('total excludes the review row (3, not 4)', result.total === 3, { total: result.total });
  check('by_status.new counts only real messages (2)', result.by_status?.new === 2, { by_status: result.by_status });
  check('by_status.read is 1', result.by_status?.read === 1, { by_status: result.by_status });
  check('by_topic breaks down correctly', result.by_topic?.appointment === 1 && result.by_topic?.general === 1 && result.by_topic?.emergency === 1, { by_topic: result.by_topic });
  check('oldest_unread_days reflects the oldest "new" row (~3 days)', result.oldest_unread_days >= 2 && result.oldest_unread_days <= 4, { oldest_unread_days: result.oldest_unread_days });
  check('link_key present when unread > 0', result.link_key === 'messages_unread');

  const leaked = LEAK_PATTERNS.filter(re => re.test(resultJson));
  check('result contains no message bodies, names, emails or phone numbers', leaked.length === 0, { leaked: leaked.map(String), resultJson });
  check('result has no "message" field at all', !('message' in result) && resultJson.indexOf('"message"') === -1);
  check('result has no "name"/"email"/"phone" fields', !/"(name|email|phone)"/.test(resultJson));

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) { console.log('Failures:', failures.join(', ')); process.exit(1); }
}

run().catch(e => { console.error(e); process.exit(1); });
