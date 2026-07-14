'use strict';
/**
 * Aggregate "CLINIC STATS" builder for Klara (staff AI assistant).
 * Extracted from api/reviews.js so it can be shared with api/notify.js
 * (mobile assistant) without duplicating the queries.
 *
 * COUNTS + MONEY TOTALS ONLY — no names or other personal identifiers ever
 * leave the database here. This file must stay that way.
 */
const { PRACTICE_ID } = require('./supabase');

/** Current instant shifted to the practice timezone (SAST, UTC+2). The UTC
 *  fields of the returned Date read as SAST wall-clock, so getUTCDay/getUTCDate
 *  and toISOString().slice(0,10) all reflect the practice's local day. */
function practiceNow() {
  return new Date(Date.now() + 2 * 60 * 60 * 1000);
}

/** Today's date in the practice timezone (SAST, UTC+2) as YYYY-MM-DD. */
function practiceToday() {
  return practiceNow().toISOString().slice(0, 10);
}

/**
 * Revenue totals for an appointment-date range, mirroring /api/revenue
 * (estimated from service price + plan sessions; collected via split-stream
 * fields, falling back to legacy amount_paid). Inventory cost is omitted here.
 * Returns { estimated, collected, outstanding } in ZAR.
 */
async function revenueForRange(db, startDate, endDate) {
  let estimated = 0, collected = 0;

  const { data: appts } = await db
    .from('appointments')
    .select('amount_paid, ma_amount_received, patient_portion, services(price_from)')
    .eq('practice_id', PRACTICE_ID)
    .not('status', 'in', '("cancelled","no_show")')
    .is('deleted_at', null)
    .gte('appointment_date', startDate)
    .lte('appointment_date', endDate)
    .limit(5000);
  for (const a of (appts || [])) {
    estimated += Number(a.services?.price_from || 0);
    collected += (a.ma_amount_received != null || a.patient_portion != null)
      ? (Number(a.ma_amount_received || 0) + Number(a.patient_portion || 0))
      : Number(a.amount_paid || 0);
  }

  const { data: sessions } = await db
    .from('treatment_plan_sessions')
    .select('amount_charged, amount_paid, treatment_plans!inner(practice_id)')
    .eq('treatment_plans.practice_id', PRACTICE_ID)
    .not('session_date', 'is', null)
    .gte('session_date', startDate)
    .lte('session_date', endDate)
    .gt('amount_paid', 0)
    .limit(5000);
  for (const s of (sessions || [])) {
    estimated += Number(s.amount_charged || 0);
    collected += Number(s.amount_paid || 0);
  }

  const round = n => Math.round(n * 100) / 100;
  return { estimated: round(estimated), collected: round(collected), outstanding: round(estimated - collected) };
}

/**
 * Build the aggregate "CLINIC STATS" context block injected into every chat.
 * COUNTS + MONEY TOTALS ONLY — no names or other personal identifiers ever leave the database here.
 */
async function buildOpsSnapshot(db) {
  const today = practiceToday();
  const parts = [];

  // ── Today's appointments by status ──
  try {
    const { data: appts } = await db
      .from('appointments')
      .select('status')
      .eq('practice_id', PRACTICE_ID)
      .eq('appointment_date', today)
      .is('deleted_at', null)
      .limit(2000);
    const c = { pending: 0, confirmed: 0, completed: 0, cancelled: 0, no_show: 0 };
    for (const a of (appts || [])) if (a.status in c) c[a.status]++;
    parts.push(
      `Today (${today}) appointments:`,
      `- expected/booked today: ${c.pending + c.confirmed + c.completed}`,
      `- shown up (completed): ${c.completed}`,
      `- still scheduled (pending or confirmed): ${c.pending + c.confirmed}`,
      `- no-shows: ${c.no_show}`,
      `- cancelled: ${c.cancelled}`,
      `- reschedules: NOT tracked separately`,
    );
  } catch (e) { console.error('[ops] appointments', e); }

  // ── This week's appointments (Mon–Sun, practice tz) ──
  try {
    const now = practiceNow();
    const dow = now.getUTCDay();                          // 0=Sun … 6=Sat (already SAST)
    const monday = new Date(now);
    monday.setUTCDate(now.getUTCDate() + (dow === 0 ? -6 : 1 - dow));
    const sunday = new Date(monday);
    sunday.setUTCDate(monday.getUTCDate() + 6);
    const weekStart = monday.toISOString().slice(0, 10);
    const weekEnd   = sunday.toISOString().slice(0, 10);

    const { data: wk } = await db
      .from('appointments')
      .select('status')
      .eq('practice_id', PRACTICE_ID)
      .gte('appointment_date', weekStart)
      .lte('appointment_date', weekEnd)
      .is('deleted_at', null)
      .limit(5000);
    const c = { pending: 0, confirmed: 0, completed: 0, cancelled: 0, no_show: 0 };
    for (const a of (wk || [])) if (a.status in c) c[a.status]++;
    parts.push(
      '',
      `This week (${weekStart} to ${weekEnd}) appointments:`,
      `- booked this week (excl. cancelled): ${c.pending + c.confirmed + c.completed}`,
      `- completed so far: ${c.completed}`,
      `- still upcoming (pending or confirmed): ${c.pending + c.confirmed}`,
      `- no-shows: ${c.no_show}`,
      `- cancelled: ${c.cancelled}`,
    );
  } catch (e) { console.error('[ops] week appointments', e); }

  // ── This month + a daily breakdown for arbitrary date-range questions ──
  // The per-day counts let the model sum ANY custom range inside the window,
  // without us having to pre-bucket every possible range.
  try {
    const now = practiceNow();
    const today = practiceToday();
    const y = now.getUTCFullYear(), mo = now.getUTCMonth();
    const monthStart = new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 10);
    const monthEnd   = new Date(Date.UTC(y, mo + 1, 0)).toISOString().slice(0, 10);

    // Window: 14 days back → 60 days ahead (covers practical "how many on/between …" Qs).
    const winS = new Date(now); winS.setUTCDate(now.getUTCDate() - 14);
    const winE = new Date(now); winE.setUTCDate(now.getUTCDate() + 60);
    const winStart = winS.toISOString().slice(0, 10);
    const winEnd   = winE.toISOString().slice(0, 10);
    const e7  = new Date(now); e7.setUTCDate(now.getUTCDate() + 7);
    const e30 = new Date(now); e30.setUTCDate(now.getUTCDate() + 30);
    const end7  = e7.toISOString().slice(0, 10);
    const end30 = e30.toISOString().slice(0, 10);

    const { data: win } = await db
      .from('appointments')
      .select('appointment_date, status')
      .eq('practice_id', PRACTICE_ID)
      .is('deleted_at', null)
      .gte('appointment_date', winStart)
      .lte('appointment_date', winEnd)
      .limit(10000);

    const byDay = {};
    let monthBooked = 0, next7 = 0, next30 = 0;
    for (const a of (win || [])) {
      if (!['pending', 'confirmed', 'completed'].includes(a.status)) continue; // booked only
      const d = a.appointment_date;
      byDay[d] = (byDay[d] || 0) + 1;
      if (d >= monthStart && d <= monthEnd) monthBooked++;
      if (d >= today && d <= end7)  next7++;
      if (d >= today && d <= end30) next30++;
    }
    const dayLines = Object.keys(byDay).sort().map(d => `${d}:${byDay[d]}`);
    parts.push(
      '',
      `This month (${monthStart} to ${monthEnd}): ${monthBooked} booked appointments (excl. cancelled/no-show).`,
      `Next 7 days (from ${today}): ${next7} booked. Next 30 days: ${next30} booked.`,
      `Daily booked-appointment counts ${winStart}…${winEnd} — you MAY add these up to answer any custom date range inside this window (dates with zero are omitted):`,
      dayLines.length ? dayLines.join(', ') : '(no booked appointments in this window)',
    );
  } catch (e) { console.error('[ops] month/daily appointments', e); }

  // ── New vs existing patients ──
  try {
    const [total, newType, newToday] = await Promise.all([
      db.from('patients').select('id', { count: 'exact', head: true })
        .eq('practice_id', PRACTICE_ID).is('deleted_at', null),
      db.from('patients').select('id', { count: 'exact', head: true })
        .eq('practice_id', PRACTICE_ID).is('deleted_at', null).eq('patient_type', 'new'),
      db.from('patients').select('id', { count: 'exact', head: true })
        .eq('practice_id', PRACTICE_ID).is('deleted_at', null).gte('created_at', today),
    ]);
    const tot = total.count || 0, nw = newType.count || 0;
    parts.push(
      '',
      'Patients:',
      `- total patients: ${tot}`,
      `- marked "new": ${nw}`,
      `- marked "existing": ${Math.max(0, tot - nw)}`,
      `- registered today: ${newToday.count || 0}`,
    );
  } catch (e) { console.error('[ops] patients', e); }

  // ── Reviews summary + recent anonymous snippets ──
  try {
    const { data: revs } = await db
      .from('contact_submissions')
      .select('message, created_at')
      .eq('practice_id', PRACTICE_ID)
      .eq('phone', '__review__')
      .order('created_at', { ascending: false })
      .limit(30);

    const parsed = (revs || []).map(r => {
      let p = {}; try { p = JSON.parse(r.message); } catch {}
      return {
        rating: Number(p.rating) || 0,
        text:   (p.text || '').replace(/\s+/g, ' ').trim(),
        date:   r.created_at ? new Date(r.created_at).toISOString().slice(0, 10) : '?',
      };
    });
    const rated = parsed.filter(r => r.rating > 0);
    const avg   = rated.length ? (rated.reduce((s, r) => s + r.rating, 0) / rated.length).toFixed(1) : 'n/a';
    parts.push(
      '',
      `Reviews (latest ${parsed.length}):`,
      `- average rating: ${avg}/5`,
      `- good (4-5 stars): ${rated.filter(r => r.rating >= 4).length}`,
      `- neutral (3 stars): ${rated.filter(r => r.rating === 3).length}`,
      `- bad (1-2 stars): ${rated.filter(r => r.rating <= 2).length}`,
    );
    const snippets = parsed.filter(r => r.text).slice(0, 8);
    if (snippets.length) {
      parts.push('Recent review comments (anonymous — never attribute to a named person):');
      for (const r of snippets) parts.push(`- [${r.date}] ${r.rating || '?'} stars: ${r.text.slice(0, 240)}`);
    }
  } catch (e) { console.error('[ops] reviews', e); }

  // ── Revenue (this week + this month) ──
  try {
    const now = practiceNow();
    const dow = now.getUTCDay();
    const monday = new Date(now); monday.setUTCDate(now.getUTCDate() + (dow === 0 ? -6 : 1 - dow));
    const sunday = new Date(monday); sunday.setUTCDate(monday.getUTCDate() + 6);
    const wStart = monday.toISOString().slice(0, 10), wEnd = sunday.toISOString().slice(0, 10);
    const y = now.getUTCFullYear(), mo = now.getUTCMonth();
    const mStart = new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 10);
    const mEnd   = new Date(Date.UTC(y, mo + 1, 0)).toISOString().slice(0, 10);

    const [wk, mn] = await Promise.all([
      revenueForRange(db, wStart, wEnd),
      revenueForRange(db, mStart, mEnd),
    ]);
    const R = n => 'R' + Number(n).toFixed(2);
    parts.push(
      '',
      'Revenue (ZAR — estimated = expected from booked services + treatment-plan sessions; collected = actually received; outstanding = estimated minus collected):',
      `- this week (${wStart} to ${wEnd}): estimated ${R(wk.estimated)}, collected ${R(wk.collected)}, outstanding ${R(wk.outstanding)}`,
      `- this month (${mStart} to ${mEnd}): estimated ${R(mn.estimated)}, collected ${R(mn.collected)}, outstanding ${R(mn.outstanding)}`,
    );
  } catch (e) { console.error('[ops] revenue', e); }

  // ── Inventory: items at or below reorder level (product names, not PII) ──
  try {
    const { data: items } = await db
      .from('inventory_items')
      .select('name, current_qty, unit, reorder_threshold')
      .eq('practice_id', PRACTICE_ID)
      .eq('active', true)
      .is('deleted_at', null)
      .not('reorder_threshold', 'is', null)
      .limit(2000);
    const low = (items || []).filter(i => Number(i.current_qty) <= Number(i.reorder_threshold));
    parts.push('', `Inventory: ${low.length} item(s) at or below reorder level.`);
    for (const i of low.slice(0, 20)) {
      parts.push(`- ${i.name}: ${Number(i.current_qty)} ${i.unit || ''} left (reorder at ${Number(i.reorder_threshold)})`);
    }
  } catch (e) { console.error('[ops] inventory', e); }

  if (!parts.length) return null;
  return 'CLINIC STATS (the only clinic-specific data you may use):\n' + parts.join('\n');
}

module.exports = { buildOpsSnapshot, practiceNow, practiceToday, revenueForRange };
