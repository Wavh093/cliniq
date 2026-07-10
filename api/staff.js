'use strict';
/**
 * /api/staff
 *
 * GET  ?resource=config        → { supabaseUrl, supabaseAnon, practice? }  PUBLIC
 * GET  ?resource=practice      → { practice }  Auth required.
 * PATCH ?resource=practice     → { practice }  Auth required.
 * GET  → { staff: [...] }      Auth required.
 * POST { name, email, role? }  → 201 { success: true }  Admin staff only.
 *                                 role defaults to 'receptionist' (least
 *                                 privilege) if omitted or not one of
 *                                 admin/receptionist/dentist.
 * DELETE ?id=UUID              → 200 { success: true }  Admin staff only.
 */
const { createClient } = require('@supabase/supabase-js');
const { adminClient, cors, parseBody, PRACTICE_ID, requireStaff } = require('./_lib/supabase');
const { rateLimit } = require('./_lib/rateLimit');

const PRACTICE_FIELDS = 'id, name, email, phone, address_line1, address_line2, city, postal_code, hpcsa_number, practice_number, doctor_first_name, doctor_last_name, doctor_qualification, institution, logo_data, letterhead_data';
const PRACTICE_UPDATABLE = ['name','email','phone','address_line1','address_line2','city','postal_code','hpcsa_number','practice_number','doctor_first_name','doctor_last_name','doctor_qualification','institution','logo_data','letterhead_data'];

module.exports = async function handler(req, res) {
  if (cors(req, res)) return;

  // ── GET ?resource=config — public Supabase config + optional practice row ──
  if (req.method === 'GET' && req.query.resource === 'config') {
    if (rateLimit(req, res, 30, 60_000)) return;

    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (token) {
      try {
        const anonClient = createClient(
          process.env.SUPABASE_URL,
          process.env.SUPABASE_ANON_KEY,
          { auth: { persistSession: false } },
        );
        const { data: { user } } = await anonClient.auth.getUser(token)
          .catch(() => ({ data: { user: null } }));
        if (user) {
          const db = adminClient();
          // NB: PostgREST builders are thenable but have no .catch() method —
          // errors are returned in the result object, never thrown.
          const { data: practice } = await db
            .from('practices')
            .select('id, name, email, phone, address_line1, hpcsa_number, practice_number, doctor_first_name, doctor_last_name, doctor_qualification, institution, letterhead_data')
            .eq('id', PRACTICE_ID)
            .maybeSingle();
          return res.status(200).json({
            supabaseUrl:  process.env.SUPABASE_URL,
            supabaseAnon: process.env.SUPABASE_ANON_KEY,
            googleMapsKey: process.env.GOOGLE_MAPS_API_KEY || null,
            practice:     practice || null,
          });
        }
      } catch {
        // Fall through to unauthenticated response
      }
    }
    return res.status(200).json({
      supabaseUrl:  process.env.SUPABASE_URL,
      supabaseAnon: process.env.SUPABASE_ANON_KEY,
      googleMapsKey: process.env.GOOGLE_MAPS_API_KEY || null,
    });
  }

  // All remaining routes require verified practice membership
  const user = await requireStaff(req, res);
  if (!user) return;

  const db = adminClient();

  // ── Practice profile GET / PATCH ──────────────────────────────
  if (req.query.resource === 'practice') {
    if (req.method === 'GET') {
      const { data, error } = await db.from('practices').select(PRACTICE_FIELDS).eq('id', PRACTICE_ID).single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ practice: data });
    }
    if (req.method === 'PATCH') {
      const body = await parseBody(req);
      const update = {};
      for (const k of PRACTICE_UPDATABLE) { if (k in body) update[k] = body[k] ?? null; }
      if (!Object.keys(update).length) return res.status(400).json({ error: 'Nothing to update' });
      update.updated_at = new Date().toISOString();
      const { data, error } = await db.from('practices').update(update).eq('id', PRACTICE_ID).select(PRACTICE_FIELDS).single();
      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ practice: data });
    }
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // ── GET — list all staff ──────────────────────────────────────
  if (req.method === 'GET') {
    const { data, error } = await db
      .from('staff')
      .select('id, user_id, first_name, last_name, email, role, active, created_at')
      .eq('practice_id', PRACTICE_ID)
      .eq('active', true)
      .order('created_at', { ascending: true });

    if (error) {
      console.error('[staff GET]', error);
      return res.status(500).json({ error: 'Could not retrieve staff list' });
    }

    const staffList = (data || []).map(s => ({ ...s, name: [s.first_name, s.last_name].filter(Boolean).join(' ') }));
    return res.status(200).json({ staff: staffList });
  }

  // ── POST — invite new staff member ────────────────────────────
  if (req.method === 'POST') {
    if (rateLimit(req, res, 5, 60_000)) return;

    if (user.role !== 'admin') {
      return res.status(403).json({ error: 'Only admins can invite staff members' });
    }

    const body = await parseBody(req);
    const { name, email } = body;

    if (!name?.trim())  return res.status(400).json({ error: 'name is required' });
    if (!email?.trim()) return res.status(400).json({ error: 'email is required' });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return res.status(400).json({ error: 'Invalid email address' });
    }

    // Least privilege by default: only accept a role from the allowed set,
    // otherwise fall back to the lowest-privilege role rather than admin.
    const ALLOWED_ROLES = ['admin', 'receptionist', 'dentist'];
    const role = ALLOWED_ROLES.includes(body.role) ? body.role : 'receptionist';

    // staff.first_name/last_name are separate NOT NULL columns — split the single
    // "full name" field the invite form collects on the first space.
    const trimmedName = name.trim();
    const spaceIdx = trimmedName.indexOf(' ');
    const first_name = spaceIdx === -1 ? trimmedName : trimmedName.slice(0, spaceIdx);
    const last_name  = spaceIdx === -1 ? '' : trimmedName.slice(spaceIdx + 1).trim();

    // Check if already a staff member
    const { data: existing } = await db
      .from('staff')
      .select('id')
      .eq('practice_id', PRACTICE_ID)
      .eq('email', email.toLowerCase().trim())
      .maybeSingle();

    if (existing) {
      return res.status(409).json({ error: 'A staff member with this email already exists' });
    }

    // Create the Supabase Auth user and send invite email
    const { createClient } = require('@supabase/supabase-js');
    const adminSb = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY,
      { auth: { autoRefreshToken: false, persistSession: false } }
    );

    const { data: invited, error: inviteErr } = await adminSb.auth.admin.inviteUserByEmail(
      email.toLowerCase().trim(),
      {
        data: { practice_id: PRACTICE_ID, name: name.trim() },
        redirectTo: `${process.env.VERCEL_URL ? 'https://' + process.env.VERCEL_URL : 'https://oh-dental-studio.vercel.app'}/admin.html`,
      }
    );

    if (inviteErr) {
      console.error('[staff POST] invite error', inviteErr);
      // Supabase returns "User already registered" if the email exists in auth
      if (inviteErr.message?.toLowerCase().includes('already')) {
        return res.status(409).json({ error: 'A user with this email already exists in the system' });
      }
      return res.status(500).json({ error: 'Could not send invite — please try again' });
    }

    // Create staff record
    const { error: staffErr } = await db
      .from('staff')
      .insert({
        practice_id:  PRACTICE_ID,
        user_id:      invited.user?.id || null,
        first_name,
        last_name,
        email:        email.toLowerCase().trim(),
        role,
        active:       true,
      });

    if (staffErr) {
      console.error('[staff POST] staff insert error', staffErr);
      // The Supabase Auth user was created, but the staff row failed (e.g.
      // invited.user?.id was falsy, violating the NOT NULL user_id FK). Left
      // alone, this burns the email address on a ghost auth account that can
      // never log in as staff. Best-effort roll it back and report failure —
      // do NOT return 201, there is no "sync on next login" anywhere.
      if (invited.user?.id) {
        try {
          await adminSb.auth.admin.deleteUser(invited.user.id);
        } catch (rollbackErr) {
          console.error('[staff POST] rollback deleteUser failed', rollbackErr);
        }
      }
      return res.status(500).json({ error: 'Could not create staff record — please try again' });
    }

    return res.status(201).json({ success: true });
  }

  // ── DELETE — deactivate staff member ─────────────────────────
  if (req.method === 'DELETE') {
    if (rateLimit(req, res, 10, 60_000)) return;

    if (user.role !== 'admin') {
      return res.status(403).json({ error: 'Only admins can remove staff members' });
    }

    const { id } = req.query;
    if (!id) return res.status(400).json({ error: 'id is required' });

    // Prevent self-removal
    const { data: target } = await db
      .from('staff')
      .select('user_id, email')
      .eq('id', id)
      .eq('practice_id', PRACTICE_ID)
      .maybeSingle();

    if (!target) return res.status(404).json({ error: 'Staff member not found' });
    if (target.user_id === user.id) {
      return res.status(400).json({ error: 'You cannot remove your own account' });
    }

    // Soft-deactivate in staff table
    const { error } = await db
      .from('staff')
      .update({ active: false })
      .eq('id', id)
      .eq('practice_id', PRACTICE_ID);

    if (error) {
      console.error('[staff DELETE]', error);
      return res.status(500).json({ error: 'Could not remove staff member' });
    }

    // Also disable in Supabase Auth if we have the auth user id
    if (target.user_id) {
      try {
        const { createClient } = require('@supabase/supabase-js');
        const adminSb = createClient(
          process.env.SUPABASE_URL,
          process.env.SUPABASE_SERVICE_ROLE_KEY,
          { auth: { autoRefreshToken: false, persistSession: false } }
        );
        await adminSb.auth.admin.updateUserById(target.user_id, { ban_duration: '876600h' });
      } catch (authErr) {
        console.error('[staff DELETE] auth ban error (non-fatal)', authErr);
      }
    }

    return res.status(200).json({ success: true });
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
