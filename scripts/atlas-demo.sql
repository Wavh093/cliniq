-- ══════════════════════════════════════════════════════════
--  Atlas Dentistry — FULL demo seed (Dr Idani)
--  Run in: https://supabase.com/dashboard/project/bbstaqlvhsxlkwgeqdqy/sql/new
--
--  BEFORE running:
--  1. Supabase → Authentication → Users → "Add user"
--       Email: mudauidani23@gmail.com   Password: AtlasDentistry2026!
--       ✅ Auto Confirm User
--  2. Confirm Dr Idani's UUID below matches that user.
--  3. Run this whole script.
--
--  ⚠️  DESTRUCTIVE / REPEATABLE: this RESETS demo data for practice
--  00000000-0000-0000-0000-000000000001 (deletes its appointments,
--  treatment plans, patients, services, inventory, messages/reviews,
--  branches) and reseeds a rich, live-looking data set. Safe to re-run.
--  Only run against the demo practice.
--
--  Seeds: 1 branch, 6 services, 12 patients (all fields), ~8 weeks of
--  appointments (history + today + upcoming) with self-pay & medical-aid
--  split-stream payments, 4 treatment plans with paid sessions, 8
--  inventory items (incl. low stock) + receipts, 7 reviews, 5 messages.
-- ══════════════════════════════════════════════════════════

DO $$
DECLARE
  pid        uuid := '00000000-0000-0000-0000-000000000001';
  dr_idani   uuid := '0da7353a-21c9-4bf0-872c-37f81971a096'; -- mudauidani23@gmail.com
  branch_id  uuid;
BEGIN

-- ── 1. Practice identity ─────────────────────────────────
UPDATE practices
SET name  = 'Atlas Dentistry',
    email = 'mudauidani23@gmail.com',
    phone = '011 660 2400'
WHERE id = pid;

-- ── 2. Dr Idani as admin staff ───────────────────────────
INSERT INTO staff (practice_id, user_id, first_name, last_name, email, role, active)
VALUES (pid, dr_idani, 'Idani', 'Mudau', 'mudauidani23@gmail.com', 'admin', true)
ON CONFLICT (practice_id, user_id) DO UPDATE
  SET role = 'admin', active = true, first_name = 'Idani', last_name = 'Mudau';

-- ── 3. Reset existing demo data (FK-safe order) ──────────
DELETE FROM appointments         WHERE practice_id = pid;   -- cascades appointment_actuals; nulls session links
DELETE FROM treatment_plans      WHERE practice_id = pid;   -- cascades treatment_plan_sessions
DELETE FROM inventory_transactions WHERE practice_id = pid; -- before items
DELETE FROM inventory_items      WHERE practice_id = pid;   -- cascades service_inventory_map
DELETE FROM contact_submissions  WHERE practice_id = pid;   -- messages + reviews
DELETE FROM services             WHERE practice_id = pid;
DELETE FROM patients             WHERE practice_id = pid;
DELETE FROM branches             WHERE practice_id = pid;

-- ── 4. Branch ────────────────────────────────────────────
INSERT INTO branches (practice_id, name, address, phone, active)
VALUES (pid, 'Atlas Dentistry — Krugersdorp', '23 Voortrekker Road, Krugersdorp, 1739', '011 660 2400', true)
RETURNING id INTO branch_id;

-- ── 5. Services (category Title Case per live SVC_CATEGORIES) ──
INSERT INTO services (practice_id, name, category, description, duration_minutes, price_from, price_to, active)
VALUES
  (pid, 'Consultation',         'General',        'New-patient exam, charting and oral-health assessment.',        30,  350,  450, true),
  (pid, 'Scaling & Polishing',  'Periodontics',   'Professional cleaning, scale and polish to remove plaque/tartar.', 45,  650,  850, true),
  (pid, 'Composite Filling',    'General',        'Tooth-coloured composite restoration for caries or chips.',     60,  900, 1400, true),
  (pid, 'Tooth Extraction',     'Oral Surgery',   'Simple or surgical extraction with local anaesthetic.',         45,  800, 1600, true),
  (pid, 'Root Canal Treatment', 'Endodontics',    'Endodontic therapy to save an infected or damaged tooth.',      90, 4500, 6000, true),
  (pid, 'Crown (Porcelain)',    'Prosthodontics', 'Custom porcelain crown to restore a damaged tooth.',            60, 7500, 9500, true);

-- ── 6. Patients (12, fully populated) ────────────────────
INSERT INTO patients (
  practice_id, first_name, last_name, email, phone, date_of_birth, gender, id_number,
  home_address, suburb, city, postal_code, province,
  referral_source, referral_detail,
  has_medical_aid, medical_aid_name, medical_aid_number, medical_aid_plan, main_member, main_member_name,
  allergies, medications, medical_conditions, previous_dentist, dental_anxiety, intake_notes,
  patient_type, consent_signed, consent_date, popia_consent, popia_consent_date, marketing_consent,
  created_at
) VALUES
  (pid,'Thabo','Molefe','thabo.molefe@example.com','0821234567','1985-03-14','male','8503145012083',
   '14 Acacia Street','Noordheuwel','Krugersdorp','1739','Gauteng',
   'google','Searched "dentist near Krugersdorp"',
   true,'Discovery Health','12345678','Classic Comprehensive',true,null,
   ARRAY['Penicillin'],ARRAY[]::text[],ARRAY['Hypertension'],'Dr Naidoo (Roodepoort)','mild','Prefers morning appointments.',
   'returning',true,now()-interval '320 days',true,now()-interval '320 days',true,
   now()-interval '320 days'),

  (pid,'Naledi','Dlamini','naledi.dlamini@example.com','0839876543','1992-07-22','female','9207225034088',
   '7 Protea Avenue','Featherbrooke','Krugersdorp','1746','Gauteng',
   'social_media','Instagram',
   false,null,null,null,true,null,
   ARRAY[]::text[],ARRAY[]::text[],ARRAY[]::text[],null,'none','First dental visit in 3 years.',
   'new',true,now()-interval '12 days',true,now()-interval '12 days',true,
   now()-interval '12 days'),

  (pid,'Sipho','Khumalo','sipho.khumalo@example.com','0761112233','1978-11-05','male','7811055019085',
   '102 Main Reef Road','Luipaardsvlei','Krugersdorp','1739','Gauteng',
   'medical_aid','Momentum network dentist',
   true,'Momentum Health','55667788','Incentive',true,null,
   ARRAY[]::text[],ARRAY['Metformin'],ARRAY['Type 2 Diabetes'],'Dr Pillay','moderate','Anxious about extractions — discuss sedation options.',
   'returning',true,now()-interval '210 days',true,now()-interval '210 days',false,
   now()-interval '210 days'),

  (pid,'Zanele','Nkosi','zanele.nkosi@example.com','0724445566','2000-01-30','female','0001305078086',
   '33 Kruger Street','Rant-en-Dal','Krugersdorp','1751','Gauteng',
   'friend','Referred by Thabo Molefe',
   false,null,null,null,true,null,
   ARRAY['Latex'],ARRAY[]::text[],ARRAY[]::text[],null,'severe','Severe dental anxiety — gentle approach, explain each step.',
   'new',true,now()-interval '5 days',true,now()-interval '5 days',true,
   now()-interval '5 days'),

  (pid,'Bongani','Sithole','bongani.sithole@example.com','0837778899','1968-09-17','male','6809175024084',
   '5 Jacaranda Close','Monument','Krugersdorp','1739','Gauteng',
   'repeat','Long-standing patient',
   true,'Bonitas','99887766','Standard',true,null,
   ARRAY[]::text[],ARRAY['Warfarin'],ARRAY['Atrial fibrillation'],'In-practice','mild','On warfarin — check INR before surgical work.',
   'returning',true,now()-interval '540 days',true,now()-interval '540 days',true,
   now()-interval '540 days'),

  (pid,'Ayasha','Patel','ayasha.patel@example.com','0820001122','1995-04-08','female','9504085087081',
   '18 Lily Road','Wilropark','Roodepoort','1724','Gauteng',
   'google','Google Maps',
   true,'Medihelp','44556677','MedVital',true,null,
   ARRAY['Aspirin'],ARRAY[]::text[],ARRAY[]::text[],'Dr Smith (Randburg)','none','Interested in teeth whitening.',
   'returning',true,now()-interval '160 days',true,now()-interval '160 days',true,
   now()-interval '160 days'),

  (pid,'Luca','van Wyk','luca.vanwyk@example.com','0763334455','1990-12-25','male','9012255021080',
   '21 Olienhout Avenue','Allensnek','Roodepoort','1737','Gauteng',
   'signage','Saw the practice signage',
   false,null,null,null,true,null,
   ARRAY[]::text[],ARRAY[]::text[],ARRAY[]::text[],null,'mild',null,
   'new',true,now()-interval '40 days',true,now()-interval '40 days',false,
   now()-interval '40 days'),

  (pid,'Fatima','Osman','fatima.osman@example.com','0816667788','1983-06-11','female','8306115048087',
   '9 Rose Street','Florida','Roodepoort','1709','Gauteng',
   'friend','Referred by Ayasha Patel',
   true,'Discovery Health','22334455','Coastal Saver',false,'Yusuf Osman',
   ARRAY[]::text[],ARRAY[]::text[],ARRAY[]::text[],'Dr Naidoo','none','Dependant on spouse medical aid.',
   'returning',true,now()-interval '95 days',true,now()-interval '95 days',true,
   now()-interval '95 days'),

  (pid,'Lerato','Mokoena','lerato.mokoena@example.com','0712223344','1998-02-19','female','9802195033082',
   '44 Daisy Lane','Helderkruin','Roodepoort','1724','Gauteng',
   'social_media','Facebook',
   false,null,null,null,true,null,
   ARRAY[]::text[],ARRAY[]::text[],ARRAY[]::text[],null,'mild',null,
   'returning',true,now()-interval '70 days',true,now()-interval '70 days',true,
   now()-interval '70 days'),

  (pid,'Pieter','Botha','pieter.botha@example.com','0828889900','1975-08-30','male','7508305029081',
   '12 Kiepersol Street','Dan Pienaar','Krugersdorp','1739','Gauteng',
   'walk_in','Walk-in',
   true,'Discovery Health','66778899','Essential',true,null,
   ARRAY[]::text[],ARRAY[]::text[],ARRAY['Asthma'],'Dr Pillay','moderate',null,
   'returning',true,now()-interval '260 days',true,now()-interval '260 days',false,
   now()-interval '260 days'),

  (pid,'Amahle','Zulu','amahle.zulu@example.com','0734445500','2015-05-12','female','1505125012088',
   '3 Wattle Avenue','Noordheuwel','Krugersdorp','1739','Gauteng',
   'repeat','Family of Thabo Molefe',
   false,null,null,null,false,'Thabo Molefe',
   ARRAY[]::text[],ARRAY[]::text[],ARRAY[]::text[],null,'moderate','Paediatric patient — parent present.',
   'returning',true,now()-interval '180 days',true,now()-interval '180 days',true,
   now()-interval '180 days'),

  (pid,'Johan','Pretorius','johan.pretorius@example.com','0845556677','1960-10-03','male','6010035017087',
   '77 Hospital Street','Kenmare','Krugersdorp','1739','Gauteng',
   'other','Local pharmacy referral',
   true,'Bonitas','11223344','BonComprehensive',true,null,
   ARRAY['Codeine'],ARRAY['Atorvastatin'],ARRAY['High cholesterol'],'In-practice','none',null,
   'returning',true,now()-interval '400 days',true,now()-interval '400 days',true,
   now()-interval '400 days');

-- ── 7. Appointments: ~8 weeks history + today + 3 weeks ahead ──
-- Patients/services mapped round-robin; payments differ by self-pay vs medical aid.
WITH
pts AS (
  SELECT id, first_name, last_name, email, phone, has_medical_aid,
         (row_number() OVER (ORDER BY created_at)) - 1 AS i,
         count(*) OVER () AS n
  FROM patients WHERE practice_id = pid
),
svc AS (
  SELECT id, price_from, duration_minutes,
         (row_number() OVER (ORDER BY name)) - 1 AS i,
         count(*) OVER () AS n
  FROM services WHERE practice_id = pid
),
gen AS (
  SELECT d::date AS adate,
         (ARRAY['08:00','09:00','10:00','11:00','14:00','15:00'])[sl] AS atime_txt
  FROM generate_series(CURRENT_DATE - 56, CURRENT_DATE + 21, '1 day'::interval) AS d
  CROSS JOIN LATERAL generate_series(
    1,
    CASE WHEN d::date = CURRENT_DATE THEN 6
         ELSE 2 + (extract(day from d)::int % 4) END
  ) AS sl
  WHERE extract(dow from d) BETWEEN 1 AND 5 OR d::date = CURRENT_DATE
),
enum AS (
  SELECT adate, atime_txt::time AS atime,
         (row_number() OVER (ORDER BY adate, atime_txt)) - 1 AS k
  FROM gen
)
INSERT INTO appointments (
  practice_id, patient_id, service_id, branch_id,
  appointment_date, appointment_time, duration_minutes,
  status, clinical_notes, internal_notes, patient_notes,
  patient_first_name, patient_last_name, patient_email, patient_phone,
  amount_paid, payment_method, paid_at,
  ma_amount_charged, ma_amount_received, ma_status,
  patient_portion, patient_method, patient_paid_at,
  confirmed_at, completed_at, created_at
)
SELECT
  pid, p.id, s.id, branch_id,
  e.adate, e.atime, s.duration_minutes,
  st.status,
  CASE WHEN st.status = 'completed'
       THEN (ARRAY[
              'Routine exam. No active caries. Oral hygiene reinforced.',
              'Scaling completed. Mild gingivitis — review in 6 months.',
              'Composite placed. Good margins, occlusion checked.',
              'Extraction uneventful. Post-op instructions given.',
              'RCT progressing well. Temp restoration placed.',
              'Crown prep and impression taken. Temp fitted.'
            ])[1 + (e.k % 6)] END,
  CASE WHEN st.status = 'completed' AND (e.k % 5) = 0 THEN 'Recall reminder to be sent.' END,
  CASE WHEN (e.k % 9) = 0 THEN 'Patient requested an early slot.' END,
  p.first_name, p.last_name, p.email, p.phone,
  -- Self-pay collected (no medical aid)
  CASE WHEN st.status = 'completed' AND NOT p.has_medical_aid THEN s.price_from END,
  CASE WHEN st.status = 'completed' AND NOT p.has_medical_aid
       THEN (ARRAY['cash','card','eft'])[1 + (e.k % 3)] END,
  CASE WHEN st.status = 'completed' AND NOT p.has_medical_aid
       THEN (e.adate + time '16:45') END,
  -- Medical-aid split-stream
  CASE WHEN st.status = 'completed' AND p.has_medical_aid THEN s.price_from END,
  CASE WHEN st.status = 'completed' AND p.has_medical_aid
       THEN CASE WHEN st.ma_pending THEN 0 ELSE round(s.price_from * 0.8, 2) END END,
  CASE WHEN st.status = 'completed' AND p.has_medical_aid
       THEN CASE WHEN st.ma_pending THEN 'pending' ELSE 'received' END END,
  CASE WHEN st.status = 'completed' AND p.has_medical_aid THEN round(s.price_from * 0.2, 2) END,
  CASE WHEN st.status = 'completed' AND p.has_medical_aid THEN 'card' END,
  CASE WHEN st.status = 'completed' AND p.has_medical_aid THEN (e.adate + time '16:45') END,
  -- Status timestamps
  CASE WHEN st.status = 'completed' THEN (e.adate - 1 + time '09:00')
       WHEN st.status = 'confirmed' THEN now() END,
  CASE WHEN st.status = 'completed' THEN (e.adate + time '16:30') END,
  CASE WHEN e.adate <= CURRENT_DATE THEN (e.adate - 7 + time '10:00') ELSE now() END
FROM enum e
JOIN pts p ON p.i = (e.k % p.n)
JOIN svc s ON s.i = (e.k % s.n)
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN e.adate < CURRENT_DATE THEN 'completed'
      WHEN e.adate = CURRENT_DATE THEN CASE WHEN e.atime < time '12:00' THEN 'completed' ELSE 'confirmed' END
      ELSE CASE WHEN (e.k % 5) = 0 THEN 'pending' ELSE 'confirmed' END
    END AS status,
    (e.adate >= CURRENT_DATE - 21 AND (e.k % 3) = 0) AS ma_pending
) st;

-- ── 8. Treatment plans + sessions (trigger computes sessions_done) ──
WITH ip AS (
  INSERT INTO treatment_plans
    (practice_id, patient_id, title, description, total_sessions, status, next_session_due, notes, created_at)
  VALUES
    (pid, (SELECT id FROM patients WHERE practice_id=pid AND first_name='Thabo'  AND last_name='Molefe'  LIMIT 1),
     'Root Canal + Crown (Tooth 26)', 'Endodontic therapy on 26 followed by porcelain crown.',
     3, 'active', CURRENT_DATE + 7, 'Crown lab work ordered.', now()-interval '24 days'),
    (pid, (SELECT id FROM patients WHERE practice_id=pid AND first_name='Sipho'  AND last_name='Khumalo' LIMIT 1),
     'Full-mouth Scaling & Perio', 'Staged periodontal therapy, quadrant by quadrant.',
     4, 'active', CURRENT_DATE + 14, 'Diabetic — monitor healing.', now()-interval '32 days'),
    (pid, (SELECT id FROM patients WHERE practice_id=pid AND first_name='Bongani' AND last_name='Sithole' LIMIT 1),
     'Clear Aligner Treatment', 'Mild lower-anterior crowding correction with aligners.',
     6, 'active', CURRENT_DATE + 10, 'Aligner set 2 issued.', now()-interval '42 days'),
    (pid, (SELECT id FROM patients WHERE practice_id=pid AND first_name='Fatima' AND last_name='Osman'   LIMIT 1),
     'Composite Veneers (Upper 4)', 'Direct composite veneers on upper anteriors.',
     2, 'completed', NULL, 'Completed — patient very happy.', now()-interval '48 days')
  RETURNING id, title
)
INSERT INTO treatment_plan_sessions
  (plan_id, session_number, session_date, status, notes, amount_charged, amount_paid, payment_method, paid_at)
SELECT ip.id, v.sn, CURRENT_DATE + v.off, v.status, v.notes, v.charged, v.paid, v.method,
       CASE WHEN v.status = 'completed' THEN (CURRENT_DATE + v.off + time '11:00') END
FROM (VALUES
  ('Root Canal + Crown (Tooth 26)', 1, -21, 'completed', 'RCT started, canals cleaned.',   4500, 4500, 'medical_aid'),
  ('Root Canal + Crown (Tooth 26)', 2,  -3, 'completed', 'RCT obturated, temp placed.',    1000, 1000, 'card'),
  ('Root Canal + Crown (Tooth 26)', 3,   7, 'scheduled', 'Crown fit.',                      7500,    0, NULL),
  ('Full-mouth Scaling & Perio',    1, -30, 'completed', 'UR/UL scaled and root-planed.',    650,  650, 'cash'),
  ('Full-mouth Scaling & Perio',    2, -16, 'completed', 'LR/LL scaled and root-planed.',    650,  650, 'eft'),
  ('Full-mouth Scaling & Perio',    3,  14, 'scheduled', 'Re-evaluation.',                   650,    0, NULL),
  ('Full-mouth Scaling & Perio',    4,  28, 'scheduled', 'Maintenance.',                     650,    0, NULL),
  ('Clear Aligner Treatment',       1, -40, 'completed', 'Records, scan, aligners issued.', 1500, 1500, 'eft'),
  ('Clear Aligner Treatment',       2, -12, 'completed', 'Progress check, set 2.',          1500, 1500, 'eft'),
  ('Clear Aligner Treatment',       3,  10, 'scheduled', 'Progress check, set 3.',          1500,    0, NULL),
  ('Composite Veneers (Upper 4)',   1, -45, 'completed', 'Shade selection, veneers 11/21.', 3200, 3200, 'medical_aid'),
  ('Composite Veneers (Upper 4)',   2, -31, 'completed', 'Veneers 12/22, polish.',          3200, 3200, 'card')
) AS v(title, sn, off, status, notes, charged, paid, method)
JOIN ip ON ip.title = v.title;

-- ── 9. Inventory items (some at/below reorder level) ─────
INSERT INTO inventory_items
  (practice_id, name, description, category, unit, current_qty, reorder_threshold, reorder_qty,
   cost_per_unit, supplier, supplier_sku, storage_location, expiry_tracking, active)
VALUES
  (pid,'Composite resin syringe','A2 shade nano-hybrid composite','material','syringe',  3, 5, 20, 185.00,'Dental Warehouse SA','CR-A2','Cabinet B2', true, true),
  (pid,'Lignocaine 2% cartridges','Local anaesthetic w/ adrenaline','medication','box',   8,10, 15,  95.50,'Adcock Ingram','LIG-2','Med fridge',   true, true),
  (pid,'Examination gloves (M)','Nitrile, powder-free, medium','ppe','box',              22,15, 30,  78.00,'Medical Supplies Co','GLV-M','Store room', false, true),
  (pid,'Disposable face masks','Type IIR surgical masks','ppe','box',                      4, 6, 20,  62.00,'Medical Supplies Co','MSK-IIR','Store room', false, true),
  (pid,'Prophy paste','Fluoride polishing paste, mint','consumable','tub',               14, 8, 12,  54.00,'Dental Warehouse SA','PP-MINT','Cabinet A1', true, true),
  (pid,'Endodontic files (assorted)','NiTi rotary files, assorted sizes','instrument','pack',9, 4,  6, 240.00,'Dentsply','ENDO-NITI','Cabinet C3', false, true),
  (pid,'Impression material','Polyvinyl siloxane, regular set','material','kit',          6, 3,  5, 410.00,'3M ESPE','PVS-REG','Cabinet B1',     true, true),
  (pid,'Fluoride varnish','5% sodium fluoride varnish','medication','box',               11, 6, 10,  88.00,'Colgate Professional','FV-5','Med fridge', true, true);

-- ── 9b. Inventory receipts (one "in" movement per item) ──
INSERT INTO inventory_transactions
  (practice_id, item_id, type, qty, qty_before, qty_after, unit_cost, reason, created_at)
SELECT pid, id, 'in', current_qty, 0, current_qty, cost_per_unit, 'Initial stock intake',
       now() - interval '50 days'
FROM inventory_items WHERE practice_id = pid;

-- ── 10. Reviews (stored in contact_submissions, phone '__review__') ──
INSERT INTO contact_submissions (practice_id, name, email, phone, topic, message, status, created_at)
VALUES
  (pid,'Thabo M.', null,'__review__', null,
   '{"_review":true,"rating":5,"text":"Dr Idani was fantastic. Painless filling and very professional.","treatment":"Composite Filling","would_recommend":true}',
   'read',  now()-interval '40 days'),
  (pid,'Ayasha P.',null,'__review__', null,
   '{"_review":true,"rating":5,"text":"Lovely clean practice and friendly staff. Highly recommend.","treatment":"Scaling & Polishing","would_recommend":true}',
   'read',  now()-interval '33 days'),
  (pid,'Bongani S.',null,'__review__', null,
   '{"_review":true,"rating":4,"text":"Good experience overall, short wait. Will return.","treatment":"Consultation","would_recommend":true}',
   'read',  now()-interval '25 days'),
  (pid,'Fatima O.',null,'__review__', null,
   '{"_review":true,"rating":5,"text":"My veneers look amazing. Thank you Dr Idani!","treatment":"Composite Veneers","would_recommend":true}',
   'new',   now()-interval '18 days'),
  (pid,'Lerato M.',null,'__review__', null,
   '{"_review":true,"rating":4,"text":"Professional and gentle. Parking can be tricky.","treatment":"Scaling & Polishing","would_recommend":true}',
   'new',   now()-interval '11 days'),
  (pid,'Pieter B.',null,'__review__', null,
   '{"_review":true,"rating":3,"text":"Treatment was fine but I waited a while past my slot.","treatment":"Consultation","would_recommend":true}',
   'new',   now()-interval '6 days'),
  (pid,'Anonymous',null,'__review__', null,
   '{"_review":true,"rating":2,"text":"Felt a bit rushed at reception. The dentist was good though.","treatment":"Tooth Extraction","would_recommend":false}',
   'new',   now()-interval '2 days');

-- ── 11. Messages / contact enquiries ─────────────────────
INSERT INTO contact_submissions (practice_id, name, email, phone, topic, message, status, created_at)
VALUES
  (pid,'Karabo Mahlangu','karabo.m@example.com','0826543210','appointment',
   'Hi, do you have any openings for a check-up next week? Mornings preferred.','new', now()-interval '1 day'),
  (pid,'Sarah Nel','sarah.nel@example.com','0843219876','cosmetic',
   'I would like a quote for teeth whitening and possibly veneers. Thank you.','new', now()-interval '3 days'),
  (pid,'Mandla Khoza','mandla.k@example.com','0731234509','emergency',
   'I have severe toothache since last night. Can I be seen today?','read', now()-interval '4 days'),
  (pid,'Elize du Toit','elize.dt@example.com','0825550011','medical',
   'Does the practice accept Discovery Health? My plan is Classic Comprehensive.','replied', now()-interval '8 days'),
  (pid,'Tshepo Radebe','tshepo.r@example.com','0794445512','general',
   'What are your operating hours on Saturdays?','replied', now()-interval '12 days');

RAISE NOTICE 'Atlas Dentistry demo seeded: 12 patients, 6 services, treatment plans, inventory, reviews and messages, plus ~8 weeks of appointments.';
END $$;
 