'use strict';
/**
 * /api/reviews
 *
 * Reviews are stored in contact_submissions using:
 *   topic   = 'general'           (avoids needing migration 014)
 *   phone   = '__review__'        (sentinel — used to distinguish from real messages)
 *   message = JSON { _review:true, rating, text, treatment, would_recommend }
 *
 * POST { name?, email?, rating, text, treatment?, would_recommend? }
 *   → 201 { success, id }  Public (rate-limited).
 *
 * GET ?status=new|read&rating=1-5&page=1&limit=20
 *   → { reviews, total, page, limit, pages, avg_rating }  Auth required.
 *
 * PATCH ?id=UUID { status:'read'|'new' }
 *   → { success: true }  Auth required.
 *
 * POST ?action=chat { messages:[{role,content}] }
 *   → { reply }  Auth required (staff JWT). Staff-only operational assistant —
 *     proxies to Google Gemini (key stays server-side) with Google Search
 *     grounding for web look-ups. The model is given ONLY aggregate clinic stats
 *     (today's appointment counts, new/existing patient counts, review summary) —
 *     never individual patient rows — so it cannot leak PII. Folded in here
 *     (instead of its own /api/chat function) to stay under Vercel's Hobby-plan
 *     12-function-per-deployment limit.
 */
const { adminClient, cors, parseBody, PRACTICE_ID, requireStaff } = require('./_lib/supabase');
const { rateLimit } = require('./_lib/rateLimit');
const { practiceNow, practiceToday, revenueForRange } = require('./_lib/opsSnapshot');

const REVIEW_PHONE = '__review__'; // sentinel that distinguishes reviews from real contact msgs

// ── AI assistant config (Google Gemini) ──────────────────────────────────────
// gemini-2.5-flash 404s ("no longer available to new users") as of 2026-07 —
// env override lets the model be swapped without a redeploy if it happens again.
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash';
const GEMINI_URL   = m => `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`;

const MAX_TURNS         = 12;    // keep only the most recent turns (cost control)
const MAX_MESSAGE_CHARS = 4000;  // per-message cap

const SYSTEM_PROMPT = [
  'You are Klara, the front-desk assistant for this dental practice, used by clinic staff',
  'inside their practice-management dashboard. Answer clearly and concisely in English; keep',
  'replies short and to the point.',
  '',
  'You answer operational questions about the clinic using the tools available to you —',
  'appointment stats, no-show stats, revenue, low-stock inventory, review summary,',
  'unscheduled treatment-plan sessions, and an inbox summary. Call a tool whenever you need a',
  'number; never invent one. If a tool returns an error or a range you cannot cover, say so',
  'rather than guessing.',
  'You do not have a general web-search tool right now — for clinical or external questions',
  'outside the clinic\'s own data, say you cannot look that up and suggest the staff member',
  'search directly.',
  '',
  'When a tool result includes a "link_key" field, you may put the token `[[link:<key>]]`',
  'on its own line at the end of your reply to offer a link into the dashboard. Never invent',
  'a link_key — only use one exactly as returned by a tool. Never output any other link',
  'format.',
  '',
  'DRAFTING MESSAGES: staff may ask you to draft a WhatsApp message or a short patient-education',
  'handout — e.g. a recall nudge, post-op instructions, a reschedule request, or care',
  'instructions. You can write these in English, Afrikaans, isiZulu, or isiXhosa — ask which',
  'language if it is not clear. Keep the tone warm and brief, matching a text message, unless',
  'the staff member asks for a longer handout. Wrap the finished draft in `[[draft]]` and',
  '`[[/draft]]` on their own lines — nothing outside those markers is treated as the draft. If',
  'the draft is a patient-education handout meant to be saved to a patient\'s record rather than',
  'sent as a chat message, use `[[draft:handout]]` and `[[/draft]]` instead.',
  'CRITICAL: never put a real patient\'s name, phone number, or any other identifying detail into',
  'a draft, even if the staff member typed one into the chat. Always use the placeholders',
  '`{{name}}`, `{{date}}`, and `{{time}}` instead — the staff member (or the Save-as-handout',
  'flow) fills these in before it is sent or saved.',
  '',
  'STRICT PRIVACY RULE: never reveal, guess, or look up any individual patient\'s name, phone,',
  'email, ID number, address, medical history, or payment details. Every tool you have only',
  'ever returns aggregate counts and totals — never patient records — so you cannot do this.',
  'If asked about a specific person, or to list/export/identify individual patients, politely',
  'decline and tell the staff member to open the Patients page in the dashboard instead —',
  'never their name.',
].join('\n');

// ── "Link not names" registry — the ONLY navigation targets Klara may ever
// reference. Keys must match the page ids used by admin.html's Shell page
// switch (admin.html ~11489-11500). Anything not in this table is stripped
// from a reply before it ever reaches the client — see handleChat below.
const LINK_REGISTRY = {
  appointments_today:  { page: 'appointments',    payload: {}, label: "Today's appointments" },
  plans_unscheduled:   { page: 'treatment_plans', payload: {}, label: 'Unscheduled sessions' },
  inventory_low_stock: { page: 'inventory',       payload: {}, label: 'Low stock' },
  messages_unread:     { page: 'messages',        payload: {}, label: 'Unread messages' },
  patients_page:       { page: 'patients',        payload: {}, label: 'Patients' },
  billing_page:        { page: 'revenue',         payload: {}, label: 'Revenue' },
};

// ── Klara tools — Gemini functionDeclarations. Every executor below queries
// counts/sums only; none may select a name/email/phone/ID/DOB column. This
// is the load-bearing privacy boundary for the whole tool-calling loop.
const KLARA_TOOLS = [
  {
    name: 'get_appointment_stats',
    description: 'Appointment counts for a date range, optionally broken down by day or by status.',
    parameters: {
      type: 'OBJECT',
      properties: {
        range: { type: 'STRING', enum: ['today', 'week', 'month', 'next7', 'next30'], description: 'Which date range to count.' },
        group_by: { type: 'STRING', enum: ['day', 'status'], description: 'Optional breakdown.' },
      },
      required: ['range'],
    },
  },
  {
    name: 'get_no_show_stats',
    description: 'No-show counts for a date range, optionally broken down by day of week.',
    parameters: {
      type: 'OBJECT',
      properties: {
        range: { type: 'STRING', enum: ['today', 'week', 'month', 'next7', 'next30'], description: 'Which date range to count.' },
        group_by: { type: 'STRING', enum: ['weekday'], description: 'Optional breakdown by weekday name.' },
      },
      required: ['range'],
    },
  },
  {
    name: 'get_revenue',
    description: 'Revenue totals (estimated, collected, outstanding) in ZAR for a date range, optionally broken down by month or by service.',
    parameters: {
      type: 'OBJECT',
      properties: {
        range: { type: 'STRING', enum: ['month', 'last_month', 'quarter', 'last_quarter', 'year'], description: 'Which period to total.' },
        group_by: { type: 'STRING', enum: ['month', 'service'], description: 'Optional breakdown.' },
      },
      required: ['range'],
    },
  },
  {
    name: 'get_low_stock',
    description: 'Inventory items at or below their reorder level, with quantities. Product names only, no patient data.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'get_review_summary',
    description: 'Patient review rating summary and up to 8 recent anonymous review comments (never attributed to a named person).',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'get_unscheduled_sessions_count',
    description: 'Count of active treatment-plan sessions that have no session_date set yet (i.e. not yet booked).',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'get_inbox_summary',
    description: 'Counts of Messages-inbox submissions by status and topic, plus how many days old the oldest unread one is. Never includes message bodies, names, emails or phone numbers.',
    parameters: { type: 'OBJECT', properties: {} },
  },
];

/** Appointment/no-show date-range resolver → { start, end } (YYYY-MM-DD, inclusive), or null for an unknown range. */
function resolveApptRange(range) {
  const today = practiceToday();
  const now = practiceNow();
  if (range === 'today') return { start: today, end: today };
  if (range === 'week') {
    const dow = now.getUTCDay();
    const monday = new Date(now); monday.setUTCDate(now.getUTCDate() + (dow === 0 ? -6 : 1 - dow));
    const sunday = new Date(monday); sunday.setUTCDate(monday.getUTCDate() + 6);
    return { start: monday.toISOString().slice(0, 10), end: sunday.toISOString().slice(0, 10) };
  }
  if (range === 'month') {
    const y = now.getUTCFullYear(), mo = now.getUTCMonth();
    return {
      start: new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 10),
      end:   new Date(Date.UTC(y, mo + 1, 0)).toISOString().slice(0, 10),
    };
  }
  if (range === 'next7') {
    const e = new Date(now); e.setUTCDate(now.getUTCDate() + 7);
    return { start: today, end: e.toISOString().slice(0, 10) };
  }
  if (range === 'next30') {
    const e = new Date(now); e.setUTCDate(now.getUTCDate() + 30);
    return { start: today, end: e.toISOString().slice(0, 10) };
  }
  return null;
}

/** Revenue date-range resolver → { start, end, months: [[year, monthIndex], ...] }, or null for an unknown range. */
function resolveRevenueRange(range) {
  const now = practiceNow();
  const y = now.getUTCFullYear(), mo = now.getUTCMonth();
  const monthBounds = (yr, m) => ({
    start: new Date(Date.UTC(yr, m, 1)).toISOString().slice(0, 10),
    end:   new Date(Date.UTC(yr, m + 1, 0)).toISOString().slice(0, 10),
  });
  if (range === 'month') return { ...monthBounds(y, mo), months: [[y, mo]] };
  if (range === 'last_month') {
    const lm = mo === 0 ? 11 : mo - 1, ly = mo === 0 ? y - 1 : y;
    return { ...monthBounds(ly, lm), months: [[ly, lm]] };
  }
  if (range === 'quarter') {
    const qStart = Math.floor(mo / 3) * 3;
    const months = [0, 1, 2].map(i => [y, qStart + i]);
    return { start: monthBounds(y, qStart).start, end: monthBounds(y, qStart + 2).end, months };
  }
  if (range === 'last_quarter') {
    const thisQStart = Math.floor(mo / 3) * 3;
    const months = [-3, -2, -1].map(offset => {
      const idx = thisQStart + offset;
      const yr = y + Math.floor(idx / 12);
      const m  = ((idx % 12) + 12) % 12;
      return [yr, m];
    });
    return { start: monthBounds(months[0][0], months[0][1]).start, end: monthBounds(months[2][0], months[2][1]).end, months };
  }
  if (range === 'year') {
    return { start: `${y}-01-01`, end: `${y}-12-31`, months: Array.from({ length: 12 }, (_, i) => [y, i]) };
  }
  return null;
}

const round2 = n => Math.round(n * 100) / 100;

async function toolGetAppointmentStats(db, { range, group_by }) {
  const bounds = resolveApptRange(range);
  if (!bounds) return { error: `Unknown range "${range}". Valid: today, week, month, next7, next30.` };
  const { data } = await db
    .from('appointments')
    .select('appointment_date, status')
    .eq('practice_id', PRACTICE_ID)
    .is('deleted_at', null)
    .gte('appointment_date', bounds.start)
    .lte('appointment_date', bounds.end)
    .limit(10000);
  const rows = data || [];
  const counts = { pending: 0, confirmed: 0, completed: 0, cancelled: 0, no_show: 0 };
  for (const a of rows) if (a.status in counts) counts[a.status]++;
  const result = { range, start: bounds.start, end: bounds.end, booked: counts.pending + counts.confirmed + counts.completed, ...counts };
  if (group_by === 'day') {
    const byDay = {};
    for (const a of rows) {
      if (!['pending', 'confirmed', 'completed'].includes(a.status)) continue;
      byDay[a.appointment_date] = (byDay[a.appointment_date] || 0) + 1;
    }
    result.by_day = byDay;
  } else if (group_by === 'status') {
    result.by_status = counts;
  }
  if (range === 'today' && result.booked > 0) result.link_key = 'appointments_today';
  return result;
}

async function toolGetNoShowStats(db, { range, group_by }) {
  const bounds = resolveApptRange(range);
  if (!bounds) return { error: `Unknown range "${range}". Valid: today, week, month, next7, next30.` };
  const { data } = await db
    .from('appointments')
    .select('appointment_date, status')
    .eq('practice_id', PRACTICE_ID)
    .eq('status', 'no_show')
    .is('deleted_at', null)
    .gte('appointment_date', bounds.start)
    .lte('appointment_date', bounds.end)
    .limit(10000);
  const rows = data || [];
  const result = { range, start: bounds.start, end: bounds.end, total_no_shows: rows.length };
  if (group_by === 'weekday') {
    const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const byWeekday = {};
    for (const a of rows) {
      const wd = WD[new Date(a.appointment_date + 'T00:00:00Z').getUTCDay()];
      byWeekday[wd] = (byWeekday[wd] || 0) + 1;
    }
    result.by_weekday = byWeekday;
  }
  return result;
}

async function toolGetRevenue(db, { range, group_by }) {
  const bounds = resolveRevenueRange(range);
  if (!bounds) return { error: `Unknown range "${range}". Valid: month, last_month, quarter, last_quarter, year.` };

  if (group_by === 'month') {
    const by_month = [];
    for (const [yr, m] of bounds.months) {
      const mb = { start: new Date(Date.UTC(yr, m, 1)).toISOString().slice(0, 10), end: new Date(Date.UTC(yr, m + 1, 0)).toISOString().slice(0, 10) };
      const totals = await revenueForRange(db, mb.start, mb.end);
      by_month.push({ month: mb.start.slice(0, 7), ...totals });
    }
    return { range, start: bounds.start, end: bounds.end, by_month };
  }

  if (group_by === 'service') {
    const { data: appts } = await db
      .from('appointments')
      .select('amount_paid, ma_amount_received, patient_portion, services(name, price_from)')
      .eq('practice_id', PRACTICE_ID)
      .not('status', 'in', '("cancelled","no_show")')
      .is('deleted_at', null)
      .gte('appointment_date', bounds.start)
      .lte('appointment_date', bounds.end)
      .limit(5000);
    const byService = {};
    for (const a of (appts || [])) {
      const name = a.services?.name || 'Unknown service';
      const collected = (a.ma_amount_received != null || a.patient_portion != null)
        ? (Number(a.ma_amount_received || 0) + Number(a.patient_portion || 0))
        : Number(a.amount_paid || 0);
      const bucket = byService[name] || (byService[name] = { estimated: 0, collected: 0 });
      bucket.estimated += Number(a.services?.price_from || 0);
      bucket.collected += collected;
    }
    const by_service = Object.entries(byService).map(([service, v]) => ({
      service, estimated: round2(v.estimated), collected: round2(v.collected), outstanding: round2(v.estimated - v.collected),
    }));
    return {
      range, start: bounds.start, end: bounds.end, by_service,
      note: 'Treatment-plan session revenue is not split by service here — use get_revenue without group_by for the full total including sessions.',
    };
  }

  const totals = await revenueForRange(db, bounds.start, bounds.end);
  return { range, start: bounds.start, end: bounds.end, ...totals };
}

async function toolGetLowStock(db) {
  const { data: items } = await db
    .from('inventory_items')
    .select('name, current_qty, unit, reorder_threshold')
    .eq('practice_id', PRACTICE_ID)
    .eq('active', true)
    .is('deleted_at', null)
    .not('reorder_threshold', 'is', null)
    .limit(2000);
  const low = (items || []).filter(i => Number(i.current_qty) <= Number(i.reorder_threshold));
  return {
    count: low.length,
    items: low.slice(0, 20).map(i => ({ name: i.name, current_qty: Number(i.current_qty), unit: i.unit || null, reorder_threshold: Number(i.reorder_threshold) })),
    ...(low.length ? { link_key: 'inventory_low_stock' } : {}),
  };
}

async function toolGetReviewSummary(db) {
  const { data: revs } = await db
    .from('contact_submissions')
    .select('message, created_at')
    .eq('practice_id', PRACTICE_ID)
    .eq('phone', REVIEW_PHONE)
    .order('created_at', { ascending: false })
    .limit(30);
  const parsed = (revs || []).map(r => {
    let p = {}; try { p = JSON.parse(r.message); } catch {}
    return { rating: Number(p.rating) || 0, text: (p.text || '').replace(/\s+/g, ' ').trim(), date: r.created_at ? new Date(r.created_at).toISOString().slice(0, 10) : '?' };
  });
  const rated = parsed.filter(r => r.rating > 0);
  return {
    total: parsed.length,
    average_rating: rated.length ? Number((rated.reduce((s, r) => s + r.rating, 0) / rated.length).toFixed(1)) : null,
    good_4_5: rated.filter(r => r.rating >= 4).length,
    neutral_3: rated.filter(r => r.rating === 3).length,
    bad_1_2: rated.filter(r => r.rating <= 2).length,
    // Anonymous by construction — no name/email field is ever selected above.
    recent_comments: parsed.filter(r => r.text).slice(0, 8).map(r => ({ date: r.date, rating: r.rating || null, text: r.text.slice(0, 240) })),
  };
}

async function toolGetUnscheduledSessionsCount(db) {
  const { count } = await db
    .from('treatment_plan_sessions')
    .select('id, treatment_plans!inner(practice_id, status)', { count: 'exact', head: true })
    .eq('treatment_plans.practice_id', PRACTICE_ID)
    .eq('treatment_plans.status', 'active')
    .is('session_date', null);
  return { count: count || 0, ...((count || 0) > 0 ? { link_key: 'plans_unscheduled' } : {}) };
}

// Inbox message bodies come from an unauthenticated public form — the only
// data class in Klara's toolset where identifying prose could reach the
// model. This tool selects status/topic/created_at ONLY, never message,
// name, email or phone — mirrors the exact review-row exclusion filter used
// by the real inbox list (api/contact.js GET, ~line 43-44) so counts stay
// consistent with what staff see on the Messages page.
async function toolGetInboxSummary(db) {
  const { data } = await db
    .from('contact_submissions')
    .select('status, topic, created_at')
    .eq('practice_id', PRACTICE_ID)
    .neq('topic', 'review')
    .or(`phone.is.null,phone.neq.${REVIEW_PHONE}`)
    .limit(5000);
  const rows = data || [];
  const by_status = {};
  const by_topic = {};
  let oldestUnreadAt = null;
  for (const r of rows) {
    by_status[r.status] = (by_status[r.status] || 0) + 1;
    by_topic[r.topic] = (by_topic[r.topic] || 0) + 1;
    if (r.status === 'new' && (!oldestUnreadAt || r.created_at < oldestUnreadAt)) oldestUnreadAt = r.created_at;
  }
  const oldest_unread_days = oldestUnreadAt
    ? Math.max(0, Math.floor((practiceNow().getTime() - new Date(oldestUnreadAt).getTime()) / 86400000))
    : null;
  return {
    total: rows.length,
    by_status,
    by_topic,
    oldest_unread_days,
    ...((by_status.new || 0) > 0 ? { link_key: 'messages_unread' } : {}),
  };
}

const TOOL_EXECUTORS = {
  get_appointment_stats:        toolGetAppointmentStats,
  get_no_show_stats:            toolGetNoShowStats,
  get_revenue:                  toolGetRevenue,
  get_low_stock:                toolGetLowStock,
  get_review_summary:           toolGetReviewSummary,
  get_unscheduled_sessions_count: toolGetUnscheduledSessionsCount,
  get_inbox_summary:            toolGetInboxSummary,
};

/** Staff-only operational assistant (Gemini). Auth + rate limit handled by the caller. */
async function handleChat(req, res, db) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error('[chat] GEMINI_API_KEY is not set');
    return res.status(500).json({
      error: 'AI assistant is not configured. Please set GEMINI_API_KEY.',
    });
  }

  const body = await parseBody(req);
  const rawMessages = Array.isArray(body.messages) ? body.messages : null;
  if (!rawMessages || !rawMessages.length) {
    return res.status(400).json({ error: 'messages must be a non-empty array' });
  }

  // Sanitise + trim conversation history, mapped to Gemini's `contents` format.
  // This is the seed for the tool-calling loop below — functionCall/functionResponse
  // turns are appended to it server-side as the loop runs, per request only (the
  // full history still round-trips from the client on every call, same as before).
  const contents = rawMessages
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-MAX_TURNS)
    .map(m => ({
      role:  m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content.slice(0, MAX_MESSAGE_CHARS) }],
    }));

  if (!contents.length) {
    return res.status(400).json({ error: 'No valid messages provided' });
  }

  const MAX_TOOL_ITERATIONS = 3;
  let reply = '';
  let lastData = null;

  try {
    for (let i = 0; i < MAX_TOOL_ITERATIONS; i++) {
      const resp = await fetch(`${GEMINI_URL(GEMINI_MODEL)}?key=${encodeURIComponent(apiKey)}`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents,
          tools: [{ functionDeclarations: KLARA_TOOLS }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 800 },
        }),
      });

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        console.error(`[chat] Gemini ${resp.status} ${errText.slice(0, 400)}`);
        return res.status(503).json({ error: 'The AI assistant is busy right now. Please try again in a moment.' });
      }

      lastData = await resp.json();
      const cand = lastData?.candidates?.[0];
      const parts = cand?.content?.parts || [];
      const functionCallPart = parts.find(p => p.functionCall);

      if (!functionCallPart) {
        reply = parts.map(p => p.text).filter(Boolean).join('').trim();
        break;
      }

      // Echo the model's own turn back before the function response, exactly
      // as returned (preserves fields like thoughtSignature/id we don't need
      // to understand — verified live against the real API during Phase 1).
      contents.push({ role: 'model', parts });

      const { name, args } = functionCallPart.functionCall;
      const executor = TOOL_EXECUTORS[name];
      let toolResult;
      if (!executor) {
        toolResult = { error: `Unknown tool "${name}".` };
      } else {
        try {
          toolResult = await executor(db, args || {});
        } catch (e) {
          console.error(`[chat] tool ${name} failed`, e);
          toolResult = { error: 'Tool execution failed.' };
        }
      }

      contents.push({ role: 'function', parts: [{ functionResponse: { name, response: toolResult } }] });
    }
  } catch (e) {
    console.error('[chat] Gemini request failed', e);
    return res.status(503).json({ error: 'The AI assistant is busy right now. Please try again in a moment.' });
  }

  if (!reply) {
    console.error('[chat] no text reply after tool loop', JSON.stringify(lastData).slice(0, 400));
    return res.status(503).json({ error: 'The AI assistant could not respond. Please try again.' });
  }

  // "Link not names" — strip any [[link:key]] token whose key isn't in
  // LINK_REGISTRY; valid tokens stay in the text (the client renders them
  // inline as buttons) and are also surfaced in `links` for that renderer.
  const links = [];
  reply = reply.replace(/\[\[link:([a-zA-Z0-9_]+)\]\]/g, (token, key) => {
    const entry = LINK_REGISTRY[key];
    if (!entry) return '';
    links.push({ key, label: entry.label, page: entry.page, payload: entry.payload });
    return token;
  }).trim();

  return res.status(200).json({ reply, links, model: GEMINI_MODEL });
}

module.exports = async function handler(req, res) {
  if (cors(req, res)) return;
  const db = adminClient();

  // ── GET — admin reviews list ────────────────────────────────────────
  if (req.method === 'GET') {
    const user = await requireStaff(req, res);
    if (!user) return;

    const page  = Math.max(1, parseInt(req.query.page  || '1', 10));
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
    const from  = (page - 1) * limit;
    const to    = from + limit - 1;

    let q = db
      .from('contact_submissions')
      .select('id, name, email, message, status, created_at', { count: 'exact' })
      .eq('practice_id', PRACTICE_ID)
      .eq('phone', REVIEW_PHONE)        // sentinel filter — only review rows
      .order('created_at', { ascending: false })
      .range(from, to);

    if (req.query.status && ['new', 'read'].includes(req.query.status)) {
      q = q.eq('status', req.query.status);
    }

    const { data, error, count } = await q;
    if (error) {
      console.error('[reviews GET]', error);
      return res.status(500).json({ error: 'Could not retrieve reviews' });
    }

    const reviews = (data || []).map(r => {
      let parsed = {};
      try { parsed = JSON.parse(r.message); } catch {}
      return { id: r.id, name: r.name, email: r.email, status: r.status, created_at: r.created_at, ...parsed };
    });

    const ratingFilter = req.query.rating ? parseInt(req.query.rating, 10) : null;
    const filtered = ratingFilter ? reviews.filter(r => r.rating === ratingFilter) : reviews;

    const withRating = filtered.filter(r => r.rating > 0);
    const avg_rating = withRating.length
      ? (withRating.reduce((s, r) => s + r.rating, 0) / withRating.length).toFixed(1)
      : null;

    return res.status(200).json({ reviews: filtered, total: count || 0, page, limit,
      pages: Math.ceil((count || 0) / limit), avg_rating });
  }

  // ── PATCH — mark status ──────────────────────────────────────────────
  if (req.method === 'PATCH') {
    const user = await requireStaff(req, res);
    if (!user) return;

    const { id } = req.query;
    if (!id) return res.status(400).json({ error: 'id is required' });

    const body = await parseBody(req);
    const { status } = body;
    if (!['new', 'read'].includes(status)) {
      return res.status(400).json({ error: 'status must be new or read' });
    }

    const { error } = await db
      .from('contact_submissions')
      .update({ status })
      .eq('id', id)
      .eq('practice_id', PRACTICE_ID)
      .eq('phone', REVIEW_PHONE);      // safety — only update review rows

    if (error) {
      console.error('[reviews PATCH]', error);
      return res.status(500).json({ error: 'Could not update review' });
    }
    return res.status(200).json({ success: true });
  }

  // ── POST ?action=chat — staff-only AI assistant ─────────────────────
  if (req.method === 'POST' && req.query.action === 'chat') {
    const user = await requireStaff(req, res);
    if (!user) return;
    // Match OpenRouter's free-tier ceiling (20 req/min) per IP.
    if (rateLimit(req, res, 20, 60_000)) return;
    return handleChat(req, res, db);
  }

  // ── POST — public review submission ─────────────────────────────────
  if (req.method === 'POST') {
    if (rateLimit(req, res)) return;

    const body = await parseBody(req);
    const { name = null, email = null, rating, text, treatment = null, would_recommend = null } = body;

    const r = Number(rating);
    if (!Number.isInteger(r) || r < 1 || r > 5) {
      return res.status(400).json({ error: 'Please select a star rating (1 to 5 stars)' });
    }
    if (!text?.trim() || text.trim().length < 5) {
      return res.status(400).json({ error: 'Please write at least a few words about your visit' });
    }
    if (text.trim().length > 2000) {
      return res.status(400).json({ error: 'Review is too long (max 2000 characters)' });
    }
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address' });
    }

    const { data: sub, error: dbErr } = await db
      .from('contact_submissions')
      .insert({
        practice_id: PRACTICE_ID,
        name:    name?.trim()              || 'Anonymous',       // NOT NULL
        email:   email?.toLowerCase().trim() || 'review@anonymous.local', // NOT NULL
        phone:   REVIEW_PHONE,             // sentinel — marks this as a review
        topic:   'general',                // use allowed topic; phone sentinel identifies it
        message: JSON.stringify({
          _review:         true,           // additional safety marker
          rating:          r,
          text:            text.trim(),
          treatment:       treatment?.trim() || null,
          would_recommend: would_recommend !== null ? Boolean(would_recommend) : null,
        }),
        status: 'new',
      })
      .select('id')
      .single();

    if (dbErr) {
      console.error('[reviews POST]', dbErr);
      return res.status(500).json({ error: 'Could not save your review. Please try again.' });
    }

    return res.status(201).json({ success: true, id: sub.id });
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
