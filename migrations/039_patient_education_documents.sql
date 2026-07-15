-- Migration 039: patient-education handout document type
--
-- Widens patient_documents.type to include 'patient_education' — handouts
-- drafted by Klara (web chat, Phase 3 / Group C.3) and saved to a patient's
-- Documents tab, printed through the same document.html flow already used
-- for sick_note / referral_letter / prescription.

DO $$
DECLARE
  con text;
BEGIN
  SELECT conname INTO con
  FROM   pg_constraint
  WHERE  conrelid = 'patient_documents'::regclass
    AND  contype  = 'c'
    AND  pg_get_constraintdef(oid) ILIKE '%type%sick_note%';
  IF con IS NOT NULL THEN
    EXECUTE format('ALTER TABLE patient_documents DROP CONSTRAINT %I', con);
  END IF;
END $$;

ALTER TABLE patient_documents
  ADD CONSTRAINT patient_documents_type_check
  CHECK (type IN ('sick_note', 'referral_letter', 'prescription', 'patient_education'));
