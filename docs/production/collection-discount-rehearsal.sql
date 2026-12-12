-- SYNTHETIC DATA ONLY, IN AN ISOLATED RESTORED DATABASE. Never run on production.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '30s';
SELECT set_config('private_auth.request_context', '{"kind":"service"}', true);
DO $$
DECLARE
  branch UUID;
  patient UUID;
  treatment UUID;
  full_patient UUID;
  full_treatment UUID;
  result JSONB;
  retry JSONB;
  snapshot JSONB := '{"version":1,"receiptType":"PAYMENT","receiptNumber":"PENDING","receiptDate":"2026-12-12","currency":"MMK","clinic":{"appName":"Rehearsal","headerTitle":"Rehearsal","email":"","phone":""},"patient":{"id":"synthetic","name":"Synthetic rehearsal"},"payment":{"serviceFeeAmount":0},"treatments":[],"medicines":[]}';
BEGIN
  SELECT id INTO branch FROM public.locations ORDER BY id LIMIT 1;
  INSERT INTO public.patients(name,location_id,balance) VALUES('SYNTHETIC DISCOUNT REHEARSAL',branch,200) RETURNING id INTO patient;
  INSERT INTO public.treatments(patient_id,location_id,description,cost,standard_cost,discount_amount,date,teeth)
    VALUES(patient,branch,'Synthetic Crown',200,200,0,CURRENT_DATE,ARRAY[11]) RETURNING id INTO treatment;
  result := public.process_patient_discounted_payment_v2(branch,patient,80,
    '[{"method":"CASH","amount":30},{"method":"KPAY","amount":50}]',ARRAY[treatment],CURRENT_DATE,
    snapshot,'synthetic-discount-split',NULL,'Synthetic rehearsal','PERCENT',10,20);
  IF (SELECT balance FROM public.patients WHERE id=patient) <> 100 THEN RAISE EXCEPTION 'Wrong partial balance'; END IF;
  IF (SELECT cost FROM public.treatments WHERE id=treatment) <> 180 THEN RAISE EXCEPTION 'Wrong treatment price'; END IF;
  IF (SELECT sum(amount) FROM public.payment_allocations WHERE payment_id=(result->>'id')::uuid) <> 80 THEN RAISE EXCEPTION 'Wrong cash allocation'; END IF;
  IF result #>> '{receipt_snapshot,treatments,0,finalCost}' <> '180.00' THEN RAISE EXCEPTION 'Stale receipt'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.audit_logs WHERE payment_id=(result->>'id')::uuid) THEN RAISE EXCEPTION 'Missing payment audit'; END IF;
  retry := public.process_patient_discounted_payment_v2(branch,patient,80,
    '[{"method":"CASH","amount":30},{"method":"KPAY","amount":50}]',ARRAY[treatment],CURRENT_DATE,
    snapshot,'synthetic-discount-split',NULL,'Synthetic rehearsal','PERCENT',10,20);
  IF retry->>'id' <> result->>'id' THEN RAISE EXCEPTION 'Retry duplicated payment'; END IF;
  BEGIN
    PERFORM public.process_patient_discounted_payment_v2(branch,patient,50,'[{"method":"CASH","amount":50}]',
      ARRAY[treatment],CURRENT_DATE,snapshot,'synthetic-second-discount',NULL,'Synthetic rehearsal','AMOUNT',10,10);
    RAISE EXCEPTION 'TEST FAILURE: historical repricing accepted';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
  INSERT INTO public.patients(name,location_id,balance) VALUES('SYNTHETIC FULL DISCOUNT',branch,100) RETURNING id INTO full_patient;
  INSERT INTO public.treatments(patient_id,location_id,description,cost,standard_cost,discount_amount,date,teeth)
    VALUES(full_patient,branch,'Synthetic FOC',100,100,0,CURRENT_DATE,ARRAY[12]) RETURNING id INTO full_treatment;
  result := public.process_patient_discounted_payment_v2(branch,full_patient,0,'[]',ARRAY[full_treatment],CURRENT_DATE,
    snapshot,'synthetic-full-discount',NULL,'Synthetic rehearsal','PERCENT',100,100);
  IF (SELECT balance FROM public.patients WHERE id=full_patient) <> 0 OR (SELECT cost FROM public.treatments WHERE id=full_treatment) <> 0 THEN RAISE EXCEPTION 'Full discount failed'; END IF;
  IF result->>'receipt_number' IS NULL OR (result->>'amount')::numeric <> 0 THEN RAISE EXCEPTION 'Missing zero-cash receipt'; END IF;
  IF EXISTS(SELECT 1 FROM public.payment_allocations WHERE payment_id=(result->>'id')::uuid) THEN RAISE EXCEPTION 'Fake cash allocation'; END IF;
  RAISE NOTICE 'Restored live-schema rehearsal passed: discounts, partial split, zero-cash receipt, audit triggers, retries';
END $$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;