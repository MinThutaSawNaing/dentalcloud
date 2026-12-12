-- Collection discounts remain treatment price adjustments, never cash revenue.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS collection_discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS collection_discount_type TEXT,
  ADD COLUMN IF NOT EXISTS collection_discount_value NUMERIC,
  ADD COLUMN IF NOT EXISTS collection_discount_request JSONB;

ALTER TABLE public.payments
  DROP CONSTRAINT IF EXISTS payments_amount_check,
  DROP CONSTRAINT IF EXISTS payments_original_amount_check,
  DROP CONSTRAINT IF EXISTS payments_cleared_amount_check;
ALTER TABLE public.payments
  ADD CONSTRAINT payments_amount_check CHECK (amount > 0 OR (amount = 0 AND collection_discount_amount > 0)),
  ADD CONSTRAINT payments_original_amount_check CHECK (original_amount >= 0),
  ADD CONSTRAINT payments_cleared_amount_check CHECK (cleared_amount > 0 OR (cleared_amount = 0 AND amount = 0 AND collection_discount_amount > 0)),
  ADD CONSTRAINT payments_collection_discount_check CHECK (collection_discount_amount >= 0 AND
    (collection_discount_amount = 0 OR (collection_discount_type IN ('AMOUNT', 'PERCENT') AND collection_discount_value > 0)));

-- Preserve the existing allocation guard, adding only the zero-cash settlement
-- exception. No zero-valued cash allocation is created.
CREATE OR REPLACE FUNCTION public.assert_payment_allocation_total() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_payment public.payments%ROWTYPE;
  v_id UUID;
  v_count INTEGER;
  v_total NUMERIC;
  v_method TEXT;
BEGIN
  IF TG_TABLE_NAME = 'payments' THEN v_id := COALESCE(NEW.id, OLD.id);
  ELSE v_id := COALESCE(NEW.payment_id, OLD.payment_id); END IF;
  SELECT * INTO v_payment FROM public.payments WHERE id = v_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT count(*), COALESCE(sum(amount), 0), min(payment_method)
    INTO v_count, v_total, v_method FROM public.payment_allocations WHERE payment_id = v_id;
  IF v_payment.amount = 0 AND v_payment.cleared_amount = 0 AND v_payment.collection_discount_amount > 0 THEN
    IF v_count <> 0 THEN RAISE EXCEPTION 'Discount-only settlements cannot contain cash allocations'; END IF;
    RETURN NULL;
  END IF;
  IF v_count = 0 OR round(v_total, 2) <> round(COALESCE(v_payment.cleared_amount, v_payment.amount), 2) THEN
    RAISE EXCEPTION 'Payment allocations must equal cash received';
  END IF;
  IF (v_count = 1 AND v_payment.payment_method <> v_method) OR (v_count > 1 AND v_payment.payment_method <> 'MIXED') THEN
    RAISE EXCEPTION 'Payment allocation methods must match payment header';
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_assert_payment_allocation_from_allocation ON public.payment_allocations;
CREATE CONSTRAINT TRIGGER trg_assert_payment_allocation_from_allocation
AFTER INSERT OR UPDATE OR DELETE ON public.payment_allocations DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.assert_payment_allocation_total();
DROP TRIGGER IF EXISTS trg_assert_payment_allocation_from_payment ON public.payments;
CREATE CONSTRAINT TRIGGER trg_assert_payment_allocation_from_payment
AFTER INSERT OR UPDATE OF amount, cleared_amount, payment_method ON public.payments DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.assert_payment_allocation_total();

CREATE FUNCTION public.process_patient_discounted_payment_v2(
  p_location_id UUID, p_patient_id UUID, p_amount NUMERIC, p_allocations JSONB,
  p_treatment_ids UUID[], p_payment_date DATE, p_receipt_snapshot JSONB,
  p_submission_key TEXT, p_created_by_user_id UUID, p_created_by_user_name TEXT,
  p_discount_type TEXT, p_discount_value NUMERIC, p_expected_discount_amount NUMERIC
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_patient public.patients%ROWTYPE;
  v_payment public.payments%ROWTYPE;
  v_treatment public.treatments%ROWTYPE;
  v_result RECORD;
  v_total NUMERIC(12,2) := 0;
  v_discount NUMERIC(12,2);
  v_remaining NUMERIC(12,2);
  v_subtotal NUMERIC(12,2);
  v_share NUMERIC(12,2);
  v_fee NUMERIC(12,2);
  v_snapshot JSONB := p_receipt_snapshot;
  v_lines JSONB := '[]'::JSONB;
  v_line JSONB;
  v_count INTEGER := 0;
  v_request JSONB;
BEGIN
  PERFORM private_auth.require_staff();
  PERFORM private_auth.require_branch_access(p_location_id);
  IF NULLIF(btrim(p_submission_key), '') IS NULL THEN RAISE EXCEPTION 'Submission key is required'; END IF;
  IF p_discount_type NOT IN ('AMOUNT', 'PERCENT') OR p_discount_type IS NULL
     OR p_discount_value IS NULL OR p_discount_value::TEXT IN ('NaN','Infinity','-Infinity')
     OR p_discount_value <= 0 OR (p_discount_type = 'PERCENT' AND p_discount_value > 100)
     OR p_amount IS NULL OR p_amount::TEXT IN ('NaN','Infinity','-Infinity') OR p_amount < 0 THEN
    RAISE EXCEPTION 'Invalid collection discount or payment amount';
  END IF;
  IF jsonb_typeof(v_snapshot) IS DISTINCT FROM 'object' OR octet_length(v_snapshot::TEXT) > 1000000 THEN
    RAISE EXCEPTION 'A valid receipt snapshot is required';
  END IF;
  IF jsonb_typeof(p_allocations) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid cash allocations'; END IF;
  IF p_amount > 0 AND (jsonb_array_length(p_allocations) = 0 OR
      (SELECT sum(round((item ->> 'amount')::NUMERIC, 2)) FROM jsonb_array_elements(p_allocations) item)
        IS DISTINCT FROM round(p_amount, 2)) THEN
    RAISE EXCEPTION 'Payment allocations must equal cash received';
  END IF;
  v_fee := round(COALESCE((v_snapshot #>> '{payment,serviceFeeAmount}')::NUMERIC, 0), 2);
  IF v_fee < 0 OR v_fee::TEXT IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'Invalid service fee'; END IF;
  v_request := jsonb_build_object('type', p_discount_type, 'value', p_discount_value,
    'discount', p_expected_discount_amount, 'amount', p_amount, 'allocations', p_allocations,
    'treatmentIds', p_treatment_ids, 'date', p_payment_date, 'serviceFee', v_fee,
    'actor', private_auth.actor_id());
  PERFORM pg_advisory_xact_lock(hashtextextended(btrim(p_submission_key), 0));
  -- Match the patient-level lock used by treatment/payment insert triggers
  -- before taking the patient row lock, to avoid reversed-order deadlocks.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_patient_id::TEXT, 0));
  SELECT * INTO v_patient FROM public.patients WHERE id = p_patient_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Patient not found'; END IF;
  SELECT * INTO v_payment FROM public.payments WHERE submission_key = btrim(p_submission_key);
  IF FOUND THEN
    IF v_payment.patient_id <> p_patient_id OR v_payment.location_id <> p_location_id
       OR v_payment.collection_discount_request IS DISTINCT FROM v_request THEN
      RAISE EXCEPTION 'Submission key was already used for a different payment';
    END IF;
    RETURN to_jsonb(v_payment) || jsonb_build_object('patient_name', v_patient.name);
  END IF;
  IF COALESCE(array_length(p_treatment_ids, 1), 0) = 0 OR
     (SELECT count(DISTINCT id) FROM unnest(p_treatment_ids) id) <> array_length(p_treatment_ids, 1) THEN
    RAISE EXCEPTION 'Select unique current treatments to discount';
  END IF;
  FOR v_treatment IN SELECT * FROM public.treatments WHERE id = ANY(p_treatment_ids) ORDER BY id FOR UPDATE LOOP
    IF v_treatment.patient_id <> p_patient_id OR v_treatment.location_id <> p_location_id THEN
      RAISE EXCEPTION 'Only current branch treatments for this patient can be discounted';
    END IF;
    IF EXISTS (SELECT 1 FROM public.payments payment WHERE payment.patient_id = p_patient_id AND
      (v_treatment.id = ANY(payment.treatment_ids) OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(COALESCE(payment.receipt_snapshot -> 'treatments', '[]'::JSONB)) line
        WHERE line ->> 'id' = v_treatment.id::TEXT))) THEN
      RAISE EXCEPTION 'A previously paid treatment cannot receive another collection discount';
    END IF;
    v_total := v_total + v_treatment.cost;
    v_count := v_count + 1;
  END LOOP;
  IF v_count <> array_length(p_treatment_ids, 1) THEN RAISE EXCEPTION 'Treatment history changed; reopen patient'; END IF;
  v_discount := round(CASE WHEN p_discount_type = 'PERCENT' THEN v_total * p_discount_value / 100 ELSE p_discount_value END, 2);
  IF v_discount <= 0 OR v_discount > v_total OR v_discount > v_patient.balance
    OR v_discount IS DISTINCT FROM p_expected_discount_amount THEN
    RAISE EXCEPTION 'Discount exceeds eligible charges or the balance changed; reopen patient';
  END IF;
  IF round(p_amount, 2) > v_patient.balance - v_discount + v_fee
     OR (round(p_amount, 2) = 0 AND v_patient.balance - v_discount + v_fee <> 0) THEN
    RAISE EXCEPTION 'Payment must cover a valid balance; zero cash requires a fully discounted account';
  END IF;
  v_remaining := v_discount;
  v_subtotal := v_total;
  FOR v_treatment IN SELECT * FROM public.treatments WHERE id = ANY(p_treatment_ids) ORDER BY id LOOP
    v_share := CASE WHEN v_treatment.cost = 0 THEN 0 WHEN v_treatment.cost = v_subtotal THEN v_remaining
      ELSE LEAST(v_treatment.cost, round(v_treatment.cost / v_subtotal * v_remaining, 2)) END;
    v_remaining := v_remaining - v_share;
    v_subtotal := v_subtotal - v_treatment.cost;
    UPDATE public.treatments SET cost = cost - v_share,
      standard_cost = COALESCE(standard_cost, cost),
      discount_amount = GREATEST(0, COALESCE(standard_cost, cost) - (cost - v_share)),
      pricing_note = CASE WHEN cost - v_share = 0 THEN 'FOC' WHEN v_share > 0 THEN 'DISCOUNT' ELSE pricing_note END
    WHERE id = v_treatment.id RETURNING * INTO v_treatment;
    SELECT line INTO v_line FROM jsonb_array_elements(COALESCE(v_snapshot -> 'treatments', '[]'::JSONB)) line
      WHERE line ->> 'id' = v_treatment.id::TEXT LIMIT 1;
    v_lines := v_lines || jsonb_build_array(COALESCE(v_line, '{}'::JSONB) || jsonb_build_object(
      'id', v_treatment.id, 'date', v_treatment.date, 'description', v_treatment.description,
      'teeth', v_treatment.teeth, 'finalCost', v_treatment.cost, 'standardCost', v_treatment.standard_cost,
      'discountAmount', v_treatment.discount_amount, 'pricingNote', v_treatment.pricing_note));
  END LOOP;
  UPDATE public.patients SET balance = balance - v_discount WHERE id = p_patient_id;
  v_snapshot := jsonb_set(v_snapshot, '{treatments}', v_lines);
  v_snapshot := v_snapshot - 'allocationReconciled';
  IF p_amount > 0 THEN
    IF jsonb_array_length(p_allocations) > 1 THEN
      SELECT * INTO v_result FROM public.process_patient_split_payment_v2(p_location_id, p_patient_id, p_amount,
        p_allocations, p_treatment_ids, p_payment_date, v_snapshot, p_submission_key, p_created_by_user_id, p_created_by_user_name);
    ELSE
      SELECT * INTO v_result FROM public.process_patient_payment_v2(p_location_id, p_patient_id, p_amount,
        p_allocations -> 0 ->> 'method', p_treatment_ids, p_payment_date, v_snapshot, p_submission_key, p_created_by_user_id, p_created_by_user_name);
    END IF;
    SELECT * INTO v_payment FROM public.payments WHERE id = v_result.id;
  ELSE
    IF p_allocations IS DISTINCT FROM '[]'::JSONB THEN RAISE EXCEPTION 'Zero cash cannot have allocations'; END IF;
    INSERT INTO public.payments(location_id, patient_id, amount, original_amount, cleared_amount,
      balance_before, remaining_balance, payment_method, payment_status, treatment_ids, payment_date,
      receipt_snapshot, submission_key, created_by_user_id, created_by_user_name,
      collection_discount_amount, collection_discount_type, collection_discount_value)
    VALUES(p_location_id, p_patient_id, 0, 0, 0, 0, 0, 'MIXED', 'FULL', p_treatment_ids,
      p_payment_date, v_snapshot, btrim(p_submission_key), private_auth.actor_id(), p_created_by_user_name,
      v_discount, p_discount_type, p_discount_value) RETURNING * INTO v_payment;
  END IF;
  v_snapshot := v_snapshot || jsonb_build_object('receiptNumber', v_payment.receipt_number, 'createdAt', v_payment.created_at);
  v_snapshot := jsonb_set(v_snapshot, '{payment}', (v_snapshot -> 'payment') || jsonb_build_object(
    'amountPaid', v_payment.amount, 'method', v_payment.payment_method, 'allocations', p_allocations,
    'status', v_payment.payment_status, 'balanceBefore', v_payment.balance_before, 'balanceAfter', v_payment.remaining_balance));
  UPDATE public.payments SET receipt_snapshot = v_snapshot, collection_discount_amount = v_discount,
    collection_discount_type = p_discount_type, collection_discount_value = p_discount_value,
    collection_discount_request = v_request
  WHERE id = v_payment.id RETURNING * INTO v_payment;
  RETURN to_jsonb(v_payment) || jsonb_build_object('patient_name', v_patient.name);
END;
$$;

-- Existing cash corrections/duplicate voids do not reverse treatment pricing.
-- Fail closed rather than silently corrupting a discounted account.
CREATE FUNCTION public.guard_collection_discount_payment_mutation() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF OLD.collection_discount_amount > 0 THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'Discounted payment reversal requires review of its treatment price adjustments';
    END IF;
    IF ROW(NEW.amount, NEW.cleared_amount, NEW.payment_method, NEW.patient_id, NEW.treatment_ids,
      NEW.collection_discount_amount, NEW.collection_discount_type, NEW.collection_discount_value)
      IS DISTINCT FROM ROW(OLD.amount, OLD.cleared_amount, OLD.payment_method, OLD.patient_id, OLD.treatment_ids,
      OLD.collection_discount_amount, OLD.collection_discount_type, OLD.collection_discount_value) THEN
      RAISE EXCEPTION 'Discounted payment correction requires review of its treatment price adjustments';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_guard_collection_discount_payment_mutation BEFORE DELETE OR UPDATE OF
  amount, cleared_amount, payment_method, patient_id, treatment_ids, collection_discount_amount,
  collection_discount_type, collection_discount_value ON public.payments
FOR EACH ROW EXECUTE FUNCTION public.guard_collection_discount_payment_mutation();

REVOKE ALL ON FUNCTION public.assert_payment_allocation_total() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_collection_discount_payment_mutation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.process_patient_discounted_payment_v2(UUID,UUID,NUMERIC,JSONB,UUID[],DATE,JSONB,TEXT,UUID,TEXT,TEXT,NUMERIC,NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_patient_discounted_payment_v2(UUID,UUID,NUMERIC,JSONB,UUID[],DATE,JSONB,TEXT,UUID,TEXT,TEXT,NUMERIC,NUMERIC) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;