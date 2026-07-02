/**
 * Demo setup for Atlas Dentistry / Dr Idani
 *
 * Run once before the demo:
 *   node scripts/setup-atlas-demo.js
 *
 * Requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in your environment.
 * Either set them in .env.local or pass inline:
 *   SUPABASE_URL=https://xxx.supabase.co SUPABASE_SERVICE_ROLE_KEY=xxx node scripts/setup-atlas-demo.js
 */

const SUPABASE_URL         = process.env.SUPABASE_URL         || 'https://bbstaqlvhsxlkwgeqdqy.supabase.co';
const SERVICE_ROLE_KEY     = process.env.SUPABASE_SERVICE_ROLE_KEY;
const PRACTICE_ID          = '00000000-0000-0000-0000-000000000001';

const DR_IDANI_EMAIL       = 'mudauidani23@gmail.com';
const DR_IDANI_FULL_NAME   = 'Dr Idani';
const DR_IDANI_TEMP_PASS   = 'AtlasDentistry2026!';  // they can reset after

if (!SERVICE_ROLE_KEY) {
  console.error('ERROR: Set SUPABASE_SERVICE_ROLE_KEY in your environment (.env.local or inline).');
  process.exit(1);
}

const headers = {
  'Content-Type':  'application/json',
  'apikey':        SERVICE_ROLE_KEY,
  'Authorization': `Bearer ${SERVICE_ROLE_KEY}`,
};

async function sb(path, opts = {}) {
  const res = await fetch(`${SUPABASE_URL}${path}`, { headers, ...opts });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${res.status} ${path} — ${JSON.stringify(body)}`);
  return body;
}

async function sbAdmin(path, opts = {}) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/admin${path}`, {
    headers: { ...headers, 'X-Client-Info': 'setup-script' },
    ...opts,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${res.status} /auth/v1/admin${path} — ${JSON.stringify(body)}`);
  return body;
}

function today(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().split('T')[0];
}

async function main() {
  console.log('\n🦷 Setting up Atlas Dentistry demo…\n');

  // ── 1. Update practice name ───────────────────────────────────────────────
  console.log('1/5  Updating practice name to Atlas Dentistry…');
  await sb(`/rest/v1/practices?id=eq.${PRACTICE_ID}`, {
    method: 'PATCH',
    body: JSON.stringify({ name: 'Atlas Dentistry', email: DR_IDANI_EMAIL }),
  });
  console.log('     ✅ Practice updated');

  // ── 2. Create auth user for Dr Idani ─────────────────────────────────────
  console.log('2/5  Creating login for Dr Idani…');
  let userId;
  try {
    const user = await sbAdmin('/users', {
      method: 'POST',
      body: JSON.stringify({
        email:          DR_IDANI_EMAIL,
        password:       DR_IDANI_TEMP_PASS,
        email_confirm:  true,
        user_metadata:  { full_name: DR_IDANI_FULL_NAME },
      }),
    });
    userId = user.id;
    console.log(`     ✅ Auth user created: ${userId}`);
  } catch (e) {
    if (e.message.includes('already been registered') || e.message.includes('already exists')) {
      // User exists — fetch their ID
      const list = await sbAdmin(`/users?email=${encodeURIComponent(DR_IDANI_EMAIL)}`);
      userId = list.users?.[0]?.id;
      console.log(`     ℹ️  User already exists: ${userId}`);
    } else {
      throw e;
    }
  }

  // ── 3. Add staff record ───────────────────────────────────────────────────
  console.log('3/5  Adding staff record for Dr Idani…');
  await sb('/rest/v1/staff', {
    method: 'POST',
    headers: { ...headers, 'Prefer': 'resolution=merge-duplicates' },
    body: JSON.stringify({
      practice_id:  PRACTICE_ID,
      user_id:      userId,
      first_name:   'Idani',
      last_name:    'Dr',
      email:        DR_IDANI_EMAIL,
      role:         'admin',
      active:       true,
    }),
  });
  console.log('     ✅ Staff record created (role: admin)');

  // ── 4. Demo patients ──────────────────────────────────────────────────────
  console.log('4/5  Inserting 8 demo patients…');
  const patients = [
    { first_name:'Thabo',    last_name:'Molefe',    phone:'0821234567', email:'thabo@example.com',    date_of_birth:'1985-03-14', gender:'Male',   has_medical_aid:true,  medical_aid_name:'Discovery', allergies:['Penicillin'] },
    { first_name:'Naledi',   last_name:'Dlamini',   phone:'0839876543', email:'naledi@example.com',   date_of_birth:'1992-07-22', gender:'Female', has_medical_aid:false, medical_aid_name:null,        allergies:[] },
    { first_name:'Sipho',    last_name:'Khumalo',   phone:'0761112233', email:'sipho@example.com',    date_of_birth:'1978-11-05', gender:'Male',   has_medical_aid:true,  medical_aid_name:'Momentum',   allergies:[] },
    { first_name:'Zanele',   last_name:'Nkosi',     phone:'0724445566', email:'zanele@example.com',   date_of_birth:'2000-01-30', gender:'Female', has_medical_aid:false, medical_aid_name:null,        allergies:['Latex'] },
    { first_name:'Bongani',  last_name:'Sithole',   phone:'0837778899', email:'bongani@example.com',  date_of_birth:'1968-09-17', gender:'Male',   has_medical_aid:true,  medical_aid_name:'Bonitas',    allergies:[] },
    { first_name:'Ayasha',   last_name:'Patel',     phone:'0820001122', email:'ayasha@example.com',   date_of_birth:'1995-04-08', gender:'Female', has_medical_aid:true,  medical_aid_name:'Medihelp',   allergies:['Aspirin'] },
    { first_name:'Luca',     last_name:'van Wyk',   phone:'0763334455', email:'luca@example.com',     date_of_birth:'1990-12-25', gender:'Male',   has_medical_aid:false, medical_aid_name:null,        allergies:[] },
    { first_name:'Fatima',   last_name:'Osman',     phone:'0816667788', email:'fatima@example.com',   date_of_birth:'1983-06-11', gender:'Female', has_medical_aid:true,  medical_aid_name:'Discovery',  allergies:[] },
  ];

  const insertedPatients = await sb('/rest/v1/patients', {
    method: 'POST',
    headers: { ...headers, 'Prefer': 'return=representation' },
    body: JSON.stringify(patients.map(p => ({
      ...p,
      practice_id:     PRACTICE_ID,
      medications:     [],
      medical_conditions: [],
      consent_signed:  true,
      popia_consent:   true,
    }))),
  });
  console.log(`     ✅ ${insertedPatients.length} patients added`);

  // ── 5. Demo services (if none exist) ─────────────────────────────────────
  console.log('5/5  Checking services…');
  const existingServices = await sb(`/rest/v1/services?practice_id=eq.${PRACTICE_ID}&limit=1`);
  let serviceIds = [];

  if (!existingServices.length) {
    const services = [
      { name:'Consultation',          category:'General',      price_from:350,  duration_minutes:30 },
      { name:'Scaling & Polishing',   category:'Hygiene',      price_from:650,  duration_minutes:45 },
      { name:'Composite Filling',     category:'Restorative',  price_from:900,  duration_minutes:60 },
      { name:'Tooth Extraction',      category:'Surgical',     price_from:800,  duration_minutes:45 },
      { name:'Root Canal Treatment',  category:'Endodontics',  price_from:4500, duration_minutes:90 },
      { name:'Crown (Porcelain)',      category:'Prosthetic',   price_from:7500, duration_minutes:60 },
    ];
    const inserted = await sb('/rest/v1/services', {
      method: 'POST',
      headers: { ...headers, 'Prefer': 'return=representation' },
      body: JSON.stringify(services.map(s => ({ ...s, practice_id: PRACTICE_ID, active: true }))),
    });
    serviceIds = inserted.map(s => s.id);
    console.log(`     ✅ ${inserted.length} demo services added`);
  } else {
    const allServices = await sb(`/rest/v1/services?practice_id=eq.${PRACTICE_ID}&select=id`);
    serviceIds = allServices.map(s => s.id);
    console.log(`     ℹ️  ${serviceIds.length} services already exist`);
  }

  // ── 6. Today's appointments ───────────────────────────────────────────────
  console.log('6/6  Adding today\'s appointments…');
  const times = ['08:00','08:45','09:30','10:30','11:15','14:00','14:45','15:30'];
  const statuses = ['completed','completed','confirmed','confirmed','pending','confirmed','pending','pending'];

  const appointments = insertedPatients.map((p, i) => ({
    practice_id:       PRACTICE_ID,
    patient_id:        p.id,
    service_id:        serviceIds[i % serviceIds.length],
    appointment_date:  today(),
    appointment_time:  times[i],
    duration_minutes:  45,
    status:            statuses[i],
    internal_notes:    null,
    clinical_notes:    i < 2 ? 'Routine check-up completed. No issues found.' : null,
    patient_notes:     i % 3 === 0 ? 'Please call before appointment.' : null,
  }));

  await sb('/rest/v1/appointments', {
    method: 'POST',
    body: JSON.stringify(appointments),
  });
  console.log(`     ✅ ${appointments.length} appointments added for today (${today()})`);

  // ── Done ─────────────────────────────────────────────────────────────────
  console.log('\n✅ Atlas Dentistry demo is ready!\n');
  console.log('   Login:    ' + DR_IDANI_EMAIL);
  console.log('   Password: ' + DR_IDANI_TEMP_PASS);
  console.log('   Dashboard: https://cliniq-five.vercel.app/admin.html\n');
  console.log('   (Dr Idani can change their password after first login)\n');
}

main().catch(e => { console.error('\n❌', e.message); process.exit(1); });
