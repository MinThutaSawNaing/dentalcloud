\set ON_ERROR_STOP on
CREATE ROLE anon; CREATE ROLE authenticated;
CREATE SCHEMA private_auth;
CREATE FUNCTION private_auth.require_staff() RETURNS void LANGUAGE plpgsql AS $$ BEGIN END $$;
CREATE FUNCTION private_auth.require_branch_access(uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF $1 <> '00000000-0000-0000-0000-000000000001'::uuid THEN RAISE EXCEPTION 'access denied'; END IF; END $$;
CREATE FUNCTION private_auth.actor_id() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
CREATE FUNCTION private_auth.request_context() RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE TABLE users(id uuid PRIMARY KEY);
CREATE TABLE patients(id uuid PRIMARY KEY, name text, balance numeric);
CREATE TABLE treatments(id uuid PRIMARY KEY, patient_id uuid, location_id uuid, cost numeric, standard_cost numeric, discount_amount numeric, pricing_note text, date date, description text, teeth int[]);
CREATE TABLE payments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), location_id uuid, patient_id uuid, amount numeric CONSTRAINT payments_amount_check CHECK(amount>0), original_amount numeric CONSTRAINT payments_original_amount_check CHECK(original_amount>0), cleared_amount numeric CONSTRAINT payments_cleared_amount_check CHECK(cleared_amount>0), balance_before numeric, remaining_balance numeric, payment_method varchar, payment_status varchar, treatment_ids uuid[], receipt_number varchar DEFAULT gen_random_uuid()::text, payment_date date, receipt_snapshot jsonb, submission_key text UNIQUE, created_by_user_id uuid, created_by_user_name varchar, created_at timestamptz DEFAULT now(), service_location_id uuid, service_scope text);
CREATE TABLE payment_allocations(id uuid DEFAULT gen_random_uuid(), payment_id uuid REFERENCES payments(id) ON DELETE CASCADE, payment_method text, amount numeric CHECK(amount>0), reference text, UNIQUE(payment_id,payment_method));
CREATE FUNCTION assert_payment_allocation_total() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
CREATE OR REPLACE FUNCTION public.create_legacy_payment_allocation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.payment_method <> 'MIXED' THEN
    INSERT INTO public.payment_allocations (payment_id, payment_method, amount)
    VALUES (NEW.id, NEW.payment_method, COALESCE(NEW.cleared_amount, NEW.amount))
    ON CONFLICT (payment_id, payment_method) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_create_legacy_payment_allocation ON public.payments;
CREATE TRIGGER trg_create_legacy_payment_allocation
AFTER INSERT ON public.payments
FOR EACH ROW
EXECUTE FUNCTION public.create_legacy_payment_allocation();

CREATE OR REPLACE FUNCTION public.process_patient_payment_v2(
  p_location_id UUID,
  p_patient_id UUID,
  p_amount NUMERIC,
  p_payment_method TEXT,
  p_treatment_ids UUID[],
  p_payment_date DATE,
  p_receipt_snapshot JSONB,
  p_submission_key TEXT,
  p_created_by_user_id UUID,
  p_created_by_user_name TEXT
)
RETURNS TABLE(
  id UUID, location_id UUID, patient_id UUID, patient_name TEXT, amount NUMERIC,
  original_amount NUMERIC, cleared_amount NUMERIC, balance_before NUMERIC,
  remaining_balance NUMERIC, payment_method VARCHAR, payment_status VARCHAR,
  treatment_ids UUID[], receipt_number VARCHAR, payment_date DATE,
  receipt_snapshot JSONB, created_by_user_id UUID, created_by_user_name VARCHAR,
  created_at TIMESTAMPTZ, service_location_id UUID, service_scope TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_patient public.patients%ROWTYPE;
  v_payment public.payments%ROWTYPE;
  v_method TEXT := UPPER(BTRIM(COALESCE(p_payment_method, '')));
  v_amount NUMERIC(12,2) := ROUND(COALESCE(p_amount, 0), 2);
  v_balance_before NUMERIC(12,2);
  v_created_by_user_id UUID;
  v_submission_key TEXT := NULLIF(BTRIM(COALESCE(p_submission_key, '')), '');
  v_service_fee_amount NUMERIC(12,2) := ROUND(COALESCE(
    NULLIF(BTRIM(COALESCE(p_receipt_snapshot #>> '{payment,serviceFeeAmount}', '')), ''), '0'
  )::NUMERIC, 2);
  v_service_location_id UUID;
  v_service_scope TEXT;
  v_has_services BOOLEAN;
  v_link_count INTEGER;
  v_branch_count INTEGER;
BEGIN
  PERFORM private_auth.require_staff();
  PERFORM private_auth.require_branch_access(p_location_id);
  IF v_amount <= 0 THEN RAISE EXCEPTION 'Payment amount must be greater than 0'; END IF;
  IF v_service_fee_amount < 0 THEN RAISE EXCEPTION 'Service fee amount cannot be negative'; END IF;
  IF v_method NOT IN ('KPAY', 'WAVEPAY', 'CASH', 'MMQR', 'DEBIT_CARD', 'CREDIT_CARD', 'AYA_PAY', 'UAB_PAY', 'AYA_BANKING', 'KBZ_BANKING', 'CB_BANKING') THEN
    RAISE EXCEPTION 'Invalid payment method';
  END IF;

  v_created_by_user_id := CASE
    WHEN private_auth.request_context() ->> 'kind' = 'staff' THEN private_auth.actor_id()
    ELSE p_created_by_user_id
  END;

  SELECT COUNT(*), COUNT(*) > 0, COUNT(DISTINCT treatment.location_id), MIN(treatment.location_id::TEXT)::UUID
  INTO v_link_count, v_has_services, v_branch_count, v_service_location_id
  FROM unnest(COALESCE(p_treatment_ids, '{}'::UUID[])) AS linked_id(id)
  JOIN public.treatments AS treatment ON treatment.id = linked_id.id
  WHERE treatment.patient_id = p_patient_id;
  IF v_link_count <> COALESCE(ARRAY_LENGTH(p_treatment_ids, 1), 0) THEN
    RAISE EXCEPTION 'Payment contains an invalid treatment reference';
  END IF;
  v_service_location_id := CASE WHEN v_branch_count = 1 THEN v_service_location_id ELSE NULL END;
  v_service_scope := CASE WHEN NOT v_has_services THEN 'ACCOUNT' WHEN v_branch_count = 1 THEN 'BRANCH' ELSE 'MIXED' END;

  IF v_submission_key IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(v_submission_key, 0));
  END IF;

  SELECT * INTO v_patient FROM public.patients WHERE patients.id = p_patient_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Patient not found'; END IF;

  IF v_submission_key IS NOT NULL THEN
    SELECT * INTO v_payment FROM public.payments WHERE submission_key = v_submission_key;
    IF FOUND THEN
      IF v_payment.patient_id <> p_patient_id
        OR v_payment.location_id <> p_location_id
        OR ROUND(v_payment.amount, 2) <> v_amount
        OR v_payment.payment_method <> v_method
        OR v_payment.payment_date <> COALESCE(p_payment_date, CURRENT_DATE)
        OR v_payment.treatment_ids <> COALESCE(p_treatment_ids, '{}'::UUID[])
        OR v_payment.service_location_id IS DISTINCT FROM v_service_location_id
        OR v_payment.service_scope IS DISTINCT FROM v_service_scope
        OR v_payment.created_by_user_id IS DISTINCT FROM v_created_by_user_id THEN
        RAISE EXCEPTION 'Submission key was already used for a different payment';
      END IF;
      RETURN QUERY SELECT
        v_payment.id, v_payment.location_id, v_payment.patient_id, v_patient.name::TEXT,
        v_payment.amount, v_payment.original_amount, v_payment.cleared_amount,
        v_payment.balance_before, v_payment.remaining_balance, v_payment.payment_method,
        v_payment.payment_status, v_payment.treatment_ids, v_payment.receipt_number,
        v_payment.payment_date, v_payment.receipt_snapshot, v_payment.created_by_user_id,
        v_payment.created_by_user_name, v_payment.created_at,
        v_payment.service_location_id, v_payment.service_scope;
      RETURN;
    END IF;
  END IF;

  IF (COALESCE(v_patient.balance, 0) + v_service_fee_amount) <= 0 THEN
    RAISE EXCEPTION 'Patient has no outstanding balance';
  END IF;
  IF v_amount > (COALESCE(v_patient.balance, 0) + v_service_fee_amount) THEN
    RAISE EXCEPTION 'Payment amount cannot exceed the outstanding balance';
  END IF;
  v_balance_before := ROUND(COALESCE(v_patient.balance, 0) + v_service_fee_amount, 2);

  IF v_created_by_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users WHERE users.id = v_created_by_user_id) THEN
    RAISE EXCEPTION 'Payment creator was not found';
  END IF;

  UPDATE public.patients SET balance = ROUND(v_balance_before - v_amount, 2)
  WHERE patients.id = p_patient_id RETURNING * INTO v_patient;

  INSERT INTO public.payments (
    location_id, patient_id, amount, original_amount, cleared_amount, balance_before,
    remaining_balance, payment_method, payment_status, treatment_ids, payment_date,
    receipt_snapshot, submission_key, created_by_user_id, created_by_user_name
  ) VALUES (
    p_location_id, v_patient.id, v_amount, v_amount, v_amount, v_balance_before,
    COALESCE(v_patient.balance, 0), v_method,
    CASE WHEN COALESCE(v_patient.balance, 0) = 0 THEN 'FULL' ELSE 'PARTIAL' END,
    COALESCE(p_treatment_ids, '{}'), COALESCE(p_payment_date, CURRENT_DATE),
    p_receipt_snapshot, v_submission_key, v_created_by_user_id,
    NULLIF(BTRIM(COALESCE(p_created_by_user_name, '')), '')
  ) RETURNING * INTO v_payment;

  RETURN QUERY SELECT
    v_payment.id, v_payment.location_id, v_payment.patient_id, v_patient.name::TEXT,
    v_payment.amount, v_payment.original_amount, v_payment.cleared_amount,
    v_payment.balance_before, v_payment.remaining_balance, v_payment.payment_method,
    v_payment.payment_status, v_payment.treatment_ids, v_payment.receipt_number,
    v_payment.payment_date, v_payment.receipt_snapshot, v_payment.created_by_user_id,
    v_payment.created_by_user_name, v_payment.created_at,
    v_payment.service_location_id, v_payment.service_scope;
END;
$$;

CREATE OR REPLACE FUNCTION public.process_patient_split_payment_v2(
  p_location_id UUID,
  p_patient_id UUID,
  p_amount NUMERIC,
  p_allocations JSONB,
  p_treatment_ids UUID[],
  p_payment_date DATE,
  p_receipt_snapshot JSONB,
  p_submission_key TEXT,
  p_created_by_user_id UUID,
  p_created_by_user_name TEXT
)
RETURNS TABLE(
  id UUID, location_id UUID, patient_id UUID, patient_name TEXT, amount NUMERIC,
  original_amount NUMERIC, cleared_amount NUMERIC, balance_before NUMERIC,
  remaining_balance NUMERIC, payment_method VARCHAR, payment_status VARCHAR,
  treatment_ids UUID[], receipt_number VARCHAR, payment_date DATE,
  receipt_snapshot JSONB, created_by_user_id UUID, created_by_user_name VARCHAR,
  created_at TIMESTAMPTZ, service_location_id UUID, service_scope TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_patient public.patients%ROWTYPE;
  v_payment public.payments%ROWTYPE;
  v_amount NUMERIC(12,2) := ROUND(COALESCE(p_amount, 0), 2);
  v_balance_before NUMERIC(12,2);
  v_submission_key TEXT := NULLIF(BTRIM(COALESCE(p_submission_key, '')), '');
  v_service_fee_amount NUMERIC(12,2) := ROUND(COALESCE(
    NULLIF(BTRIM(COALESCE(p_receipt_snapshot #>> '{payment,serviceFeeAmount}', '')), ''), '0'
  )::NUMERIC, 2);
  v_created_by_user_id UUID;
  v_allocation_count INTEGER;
  v_allocation_total NUMERIC(12,2);
  v_service_location_id UUID;
  v_service_scope TEXT;
  v_has_services BOOLEAN;
  v_link_count INTEGER;
  v_branch_count INTEGER;
BEGIN
  PERFORM private_auth.require_staff();
  PERFORM private_auth.require_branch_access(p_location_id);
  IF v_amount <= 0 THEN RAISE EXCEPTION 'Payment amount must be greater than 0'; END IF;
  IF v_service_fee_amount < 0 THEN RAISE EXCEPTION 'Service fee amount cannot be negative'; END IF;
  IF jsonb_typeof(p_allocations) <> 'array' OR jsonb_array_length(p_allocations) < 2 THEN
    RAISE EXCEPTION 'A split payment requires at least two allocations';
  END IF;

  v_created_by_user_id := CASE
    WHEN private_auth.request_context() ->> 'kind' = 'staff' THEN private_auth.actor_id()
    ELSE p_created_by_user_id
  END;

  SELECT COUNT(*), COUNT(*) > 0, COUNT(DISTINCT treatment.location_id), MIN(treatment.location_id::TEXT)::UUID
  INTO v_link_count, v_has_services, v_branch_count, v_service_location_id
  FROM unnest(COALESCE(p_treatment_ids, '{}'::UUID[])) AS linked_id(id)
  JOIN public.treatments AS treatment ON treatment.id = linked_id.id
  WHERE treatment.patient_id = p_patient_id;
  IF v_link_count <> COALESCE(ARRAY_LENGTH(p_treatment_ids, 1), 0) THEN
    RAISE EXCEPTION 'Payment contains an invalid treatment reference';
  END IF;
  v_service_location_id := CASE WHEN v_branch_count = 1 THEN v_service_location_id ELSE NULL END;
  v_service_scope := CASE WHEN NOT v_has_services THEN 'ACCOUNT' WHEN v_branch_count = 1 THEN 'BRANCH' ELSE 'MIXED' END;

  IF v_submission_key IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(v_submission_key, 0));
  END IF;

  SELECT * INTO v_patient FROM public.patients WHERE patients.id = p_patient_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Patient not found'; END IF;

  IF v_submission_key IS NOT NULL THEN
    SELECT * INTO v_payment FROM public.payments WHERE submission_key = v_submission_key;
    IF FOUND THEN
      IF v_payment.patient_id <> p_patient_id
        OR v_payment.location_id <> p_location_id
        OR ROUND(v_payment.amount, 2) <> v_amount
        OR v_payment.payment_method <> 'MIXED'
        OR v_payment.payment_date <> COALESCE(p_payment_date, CURRENT_DATE)
        OR v_payment.treatment_ids <> COALESCE(p_treatment_ids, '{}'::UUID[])
        OR v_payment.service_location_id IS DISTINCT FROM v_service_location_id
        OR v_payment.service_scope IS DISTINCT FROM v_service_scope
        OR v_payment.created_by_user_id IS DISTINCT FROM v_created_by_user_id THEN
        RAISE EXCEPTION 'Submission key was already used for a different payment';
      END IF;
      IF EXISTS (
        WITH requested AS (
          SELECT UPPER(BTRIM(item ->> 'method')) AS method,
                 ROUND((item ->> 'amount')::NUMERIC, 2) AS amount,
                 NULLIF(BTRIM(item ->> 'reference'), '') AS reference
          FROM jsonb_array_elements(p_allocations) AS item
        ), stored AS (
          SELECT payment_method AS method, amount, reference
          FROM public.payment_allocations WHERE payment_id = v_payment.id
        )
        (SELECT * FROM requested EXCEPT SELECT * FROM stored)
        UNION ALL
        (SELECT * FROM stored EXCEPT SELECT * FROM requested)
      ) THEN
        RAISE EXCEPTION 'Submission key was already used with different allocations';
      END IF;
      RETURN QUERY SELECT
        v_payment.id, v_payment.location_id, v_payment.patient_id, v_patient.name::TEXT,
        v_payment.amount, v_payment.original_amount, v_payment.cleared_amount,
        v_payment.balance_before, v_payment.remaining_balance, v_payment.payment_method,
        v_payment.payment_status, v_payment.treatment_ids, v_payment.receipt_number,
        v_payment.payment_date, v_payment.receipt_snapshot, v_payment.created_by_user_id,
        v_payment.created_by_user_name, v_payment.created_at,
        v_payment.service_location_id, v_payment.service_scope;
      RETURN;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_allocations) AS item
    WHERE UPPER(BTRIM(item ->> 'method')) NOT IN ('KPAY','WAVEPAY','CASH','MMQR','DEBIT_CARD','CREDIT_CARD','AYA_PAY','UAB_PAY','AYA_BANKING','KBZ_BANKING','CB_BANKING')
      OR COALESCE((item ->> 'amount')::NUMERIC, 0) <= 0
      OR char_length(COALESCE(item ->> 'reference', '')) > 200
  ) THEN RAISE EXCEPTION 'Invalid payment allocation'; END IF;

  SELECT COUNT(*), ROUND(SUM((item ->> 'amount')::NUMERIC), 2)
  INTO v_allocation_count, v_allocation_total
  FROM jsonb_array_elements(p_allocations) AS item;
  IF v_allocation_count <> (
    SELECT COUNT(DISTINCT UPPER(BTRIM(item ->> 'method'))) FROM jsonb_array_elements(p_allocations) AS item
  ) THEN RAISE EXCEPTION 'Each payment method can only be used once'; END IF;
  IF v_allocation_total <> v_amount THEN RAISE EXCEPTION 'Payment allocations must exactly equal payment amount'; END IF;
  IF (COALESCE(v_patient.balance, 0) + v_service_fee_amount) <= 0 THEN RAISE EXCEPTION 'Patient has no outstanding balance'; END IF;
  IF v_amount > (COALESCE(v_patient.balance, 0) + v_service_fee_amount) THEN RAISE EXCEPTION 'Payment amount cannot exceed outstanding balance'; END IF;
  v_balance_before := ROUND(COALESCE(v_patient.balance, 0) + v_service_fee_amount, 2);

  IF v_created_by_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users WHERE users.id = v_created_by_user_id) THEN
    RAISE EXCEPTION 'Payment creator was not found';
  END IF;

  UPDATE public.patients SET balance = ROUND(v_balance_before - v_amount, 2)
  WHERE patients.id = p_patient_id RETURNING * INTO v_patient;

  INSERT INTO public.payments (
    location_id, patient_id, amount, original_amount, cleared_amount, balance_before,
    remaining_balance, payment_method, payment_status, treatment_ids, payment_date,
    receipt_snapshot, submission_key, created_by_user_id, created_by_user_name
  ) VALUES (
    p_location_id, v_patient.id, v_amount, v_amount, v_amount, v_balance_before,
    COALESCE(v_patient.balance, 0), 'MIXED',
    CASE WHEN COALESCE(v_patient.balance, 0) = 0 THEN 'FULL' ELSE 'PARTIAL' END,
    COALESCE(p_treatment_ids, '{}'), COALESCE(p_payment_date, CURRENT_DATE),
    p_receipt_snapshot, v_submission_key, v_created_by_user_id,
    NULLIF(BTRIM(COALESCE(p_created_by_user_name, '')), '')
  ) RETURNING * INTO v_payment;

  INSERT INTO public.payment_allocations (payment_id, payment_method, amount, reference)
  SELECT v_payment.id, UPPER(BTRIM(item ->> 'method')), ROUND((item ->> 'amount')::NUMERIC, 2),
         NULLIF(BTRIM(item ->> 'reference'), '')
  FROM jsonb_array_elements(p_allocations) AS item;

  RETURN QUERY SELECT
    v_payment.id, v_payment.location_id, v_payment.patient_id, v_patient.name::TEXT,
    v_payment.amount, v_payment.original_amount, v_payment.cleared_amount,
    v_payment.balance_before, v_payment.remaining_balance, v_payment.payment_method,
    v_payment.payment_status, v_payment.treatment_ids, v_payment.receipt_number,
    v_payment.payment_date, v_payment.receipt_snapshot, v_payment.created_by_user_id,
    v_payment.created_by_user_name, v_payment.created_at,
    v_payment.service_location_id, v_payment.service_scope;
END;
$$;

REVOKE ALL ON FUNCTION public.process_patient_payment_v2(UUID, UUID, NUMERIC, TEXT, UUID[], DATE, JSONB, TEXT, UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.process_patient_split_payment_v2(UUID, UUID, NUMERIC, JSONB, UUID[], DATE, JSONB, TEXT, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_patient_payment_v2(UUID, UUID, NUMERIC, TEXT, UUID[], DATE, JSONB, TEXT, UUID, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_patient_split_payment_v2(UUID, UUID, NUMERIC, JSONB, UUID[], DATE, JSONB, TEXT, UUID, TEXT) TO anon, authenticated;


\ir ../supabase/migrations/20261212000000_collection_treatment_discounts.sql
