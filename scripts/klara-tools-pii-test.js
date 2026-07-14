'use strict';
/**
 * Executable version of Klara's "aggregates only" invariant: every KLARA_TOOLS
 * result — as it would actually be sent back to Gemini in a functionResponse
 * turn — must contain none of the PII literals seeded into the mocked DB,
 * even when the DB row itself carries extra PII-shaped fields the tool never
 * asked for (defense in depth: the tools manually pick fields rather than
 * spreading raw rows, so this should hold regardless of column projection).
 *   node scripts/klara-tools-pii-test.js
 */

process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY = 'anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
process.env.GEMINI_API_KEY = 'fake-gemini-key';
delete process.env.PRACTICE_ID;

const PRACTICE_ID = '00000000-0000-0000-0000-000000000001';
const LEAK_PATTERNS = [/leaktest@example\.com/i, /0821234567/, /Jane\s+Secretpatient/i, /9001015009087/];

// ── Same generic mock as klara-tool-calling-test.js ─────────────────────
const state = { tables: {}, users: {} };
function resetState() {
  state.tables = {
    staff: [{ id: 'staff-1', practice_id: PRACTICE_ID, user_id: 'user-1', role: 'admin', active: true }],
    appointments: [
      {
        appointment_date: '2026-07-14', status: 'completed', practice_id: PRACTICE_ID, deleted_at: null,
        amount_paid: 500, ma_amount_received: null, patient_portion: null,
        services: { name: 'Checkup', price_from: 650 },
        // Deliberately leaked columns a real join could carry — tools must not surface these.
        patient_name: 'Jane Secretpatient', patient_email: 'leaktest@example.com', patient_phone: '0821234567',
      },
    ],
    contact_submissions: [
      {
        practice_id: PRACTICE_ID, phone: '__review__',
        message: JSON.stringify({ _review: true, rating: 5, text: 'Great visit!' }),
        created_at: '2026-07-01T00:00:00Z',
        name: 'Jane Secretpatient', email: 'leaktest@example.com',
      },
    ],
    inventory_items: [
      { practice_id: PRACTICE_ID, active: true, deleted_at: null, name: 'Gloves (box)', current_qty: 1, unit: 'box', reorder_threshold: 5 },
    ],
    treatment_plan_sessions: [
      { session_date: null, treatment_plans: { practice_id: PRACTICE_ID, status: 'active' }, patient_id_number: '9001015009087' },
    ],
  };
  state.users = { 'staff-token': { id: 'user-1', email: 'doc@example.com' } };
}
function applyFilters(rows, filters) {
  return rows.filter(row => filters.every(([m, args]) => {
    if (m === 'eq') return row[args[0]] === args[1];
    if (m === 'neq') return row[args[0]] !== args[1];
    if (m === 'is' && args[1] === null) return row[args[0]] == null;
    return true;
  }));
}
function makeBuilder(table) {
  const q = { table, filters: [], single: null, head: false, limitN: null, orders: [] };
  const b = {};
  const chainable = ['select', 'eq', 'neq', 'is', 'not', 'or', 'in', 'gt', 'gte', 'lt', 'lte', 'order', 'limit'];
  for (const m of chainable) {
    b[m] = (...args) => {
      if (m === 'select' && args[1]?.head) q.head = true;
      else if (m === 'order') q.orders.push([args[0], args[1]]);
      else if (m === 'limit') q.limitN = args[0];
      else if (m !== 'select') q.filters.push([m, args]);
      return b;
    };
  }
  b.single = () => { q.single = 'single'; return b; };
  b.maybeSingle = () => { q.single = 'maybe'; return b; };
  b.then = (onF, onR) => Promise.resolve().then(() => resolve()).then(onF, onR);
  return b;

  function resolve() {
    const rows = state.tables[q.table] || (state.tables[q.table] = []);
    let matched = applyFilters(rows, q.filters);
    if (q.orders.length) {
      matched = [...matched].sort((a, b2) => {
        for (const [col, opts] of q.orders) {
          const av = String(a[col] ?? ''), bv = String(b2[col] ?? '');
          const cmp = av < bv ? -1 : av > bv ? 1 : 0;
          if (cmp) return opts?.ascending !== false ? cmp : -cmp;
        }
        return 0;
      });
    }
    if (q.limitN) matched = matched.slice(0, q.limitN);
    if (q.single === 'single') return matched.length ? { data: matched[0], error: null } : { data: null, error: { message: '0 rows' } };
    if (q.single === 'maybe') return { data: matched[0] ?? null, error: null };
    return { data: q.head ? null : matched, error: null, count: matched.length };
  }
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

const TOOL_CALLS = [
  ['get_appointment_stats', { range: 'today', group_by: 'day' }],
  ['get_no_show_stats', { range: 'week', group_by: 'weekday' }],
  ['get_revenue', { range: 'month' }],
  ['get_revenue', { range: 'month', group_by: 'service' }],
  ['get_low_stock', {}],
  ['get_review_summary', {}],
  ['get_unscheduled_sessions_count', {}],
];

async function run() {
  console.log('=== Klara tools — PII invariant ===\n');
  for (const [name, args] of TOOL_CALLS) {
    resetState();
    fetchQueue = []; fetchCalls = [];
    queueFunctionCall(name, args);
    queueText('ok');
    const res = makeRes();
    await reviews(makeReq({ body: { messages: [{ role: 'user', content: `call ${name}` }] } }), res);

    const fnTurn = fetchCalls[1]?.body?.contents?.find(c => c.role === 'function');
    const resultJson = JSON.stringify(fnTurn?.parts?.[0]?.functionResponse?.response ?? {});
    check(`${name}: executed without error`, res.statusCode === 200, { statusCode: res.statusCode, body: res.body });
    const leaked = LEAK_PATTERNS.filter(re => re.test(resultJson));
    check(`${name}: result contains no seeded PII`, leaked.length === 0, { leaked: leaked.map(String), resultJson });
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) { console.log('Failures:', failures.join(', ')); process.exit(1); }
}

run().catch(e => { console.error(e); process.exit(1); });
