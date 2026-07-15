'use strict';
/**
 * Group C.3: api/documents.js's patient_documents POST accepts the new
 * 'patient_education' type alongside the existing three, and still rejects
 * anything not in that list.
 *   node scripts/handout-doc-type-test.js
 */

process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY = 'anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
delete process.env.PRACTICE_ID;

const PRACTICE_ID = '00000000-0000-0000-0000-000000000001';

const state = { tables: {}, users: {} };
function resetState() {
  state.tables = {
    staff: [{ id: 'staff-1', practice_id: PRACTICE_ID, user_id: 'user-1', role: 'admin', active: true }],
    patient_documents: [],
  };
  state.users = { 'staff-token': { id: 'user-1', email: 'doc@example.com' } };
}
function makeBuilder(table) {
  const q = { table, filters: [], insertRow: null };
  const b = {};
  for (const m of ['select', 'eq', 'neq', 'is', 'not', 'or', 'in', 'gt', 'gte', 'lt', 'lte', 'order', 'limit']) {
    b[m] = (...args) => { q.filters.push([m, args]); return b; };
  }
  b.insert = row => { q.insertRow = row; return b; };
  b.single = () => { q.single = true; return b; };
  b.maybeSingle = () => { q.single = 'maybe'; return b; };
  b.then = (onF) => Promise.resolve().then(() => {
    if (q.insertRow) {
      const row = { id: `doc-${state.tables[q.table].length + 1}`, ...q.insertRow };
      state.tables[q.table].push(row);
      return onF({ data: row, error: null });
    }
    const rows = state.tables[q.table] || [];
    return onF({ data: q.single ? rows[0] || null : rows, error: null, count: rows.length });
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

const documents = require('../api/documents');

function makeReq({ method, query = {}, body }) {
  return { method, query, body, headers: { authorization: 'Bearer staff-token' } };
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
  console.log('=== patient_documents type enum — patient_education ===\n');

  resetState();
  {
    const res = makeRes();
    await documents(makeReq({
      method: 'POST',
      body: { type: 'patient_education', patient_id: 'pt-1', title: 'Post-Extraction Care', html_content: '<p>hi</p>' },
    }), res);
    check('type:"patient_education" accepted (201)', res.statusCode === 201, { statusCode: res.statusCode, body: res.body });
    check('response has an id', typeof res.body?.id === 'string');
  }

  resetState();
  {
    const res = makeRes();
    await documents(makeReq({
      method: 'POST',
      body: { type: 'garbage', patient_id: 'pt-1', title: 'x', html_content: '<p>hi</p>' },
    }), res);
    check('type:"garbage" still 400s', res.statusCode === 400, { statusCode: res.statusCode, body: res.body });
  }

  // Existing types unaffected — regression guard.
  for (const type of ['sick_note', 'referral_letter', 'prescription']) {
    resetState();
    const res = makeRes();
    await documents(makeReq({
      method: 'POST',
      body: { type, appointment_id: 'appt-1', title: 'x', html_content: '<p>hi</p>' },
    }), res);
    check(`type:"${type}" still accepted (201)`, res.statusCode === 201, { statusCode: res.statusCode, body: res.body });
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) { console.log('Failures:', failures.join(', ')); process.exit(1); }
}

run().catch(e => { console.error(e); process.exit(1); });
