-- Admin-only reversal of a duplicate entry where no second collection occurred.
-- The complete payment and correction history is archived before removing the
-- active payment and restoring the patient's balance in the same transaction.
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

CREATE TABLE IF NOT EXISTS public.voided_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  original_payment_id UUID NOT NULL UNIQUE,
  -- Keep snapshot IDs even if the patient, branch, or user is later removed.
  patient_id UUID NOT NULL,
  location_id UUID,
  payment_snapshot JSONB NOT NULL,
  reason TEXT NOT NULL CHECK (char_length(btrim(reason)) >= 10),
  voided_by UUID NOT NULL,
  voided_by_name TEXT,
  voided_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_voided_payments_patient_id
  ON public.voided_payments (patient_id, voided_at DESC);

ALTER TABLE public.voided_payments
  ADD COLUMN IF NOT EXISTS voided_by_name TEXT;

ALTER TABLE public.voided_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.voided_payments FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.prevent_voided_payment_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'voided_payments is immutable; update/delete is not allowed'
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_voided_payment_mutation ON public.voided_payments;
CREATE TRIGGER trg_prevent_voided_payment_mutation
BEFORE UPDATE OR DELETE ON public.voided_payments
FOR EACH ROW
EXECUTE FUNCTION public.prevent_voided_payment_mutation();

-- Corrections are normally immutable. A cascade may remove them only after
-- this void function has archived their exact rows.
CREATE OR REPLACE FUNCTION public.prevent_payment_correction_mutation()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND EXISTS (
    SELECT 1 FROM public.voided_payments archived
    CROSS JOIN LATERAL jsonb_array_elements(
      COALESCE(archived.payment_snapshot -> 'corrections', '[]'::JSONB)
    ) item(value)
    WHERE archived.original_payment_id = OLD.payment_id
      AND item.value ->> 'id' = OLD.id::TEXT
  ) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'payment_corrections is immutable; update/delete is not allowed';
END;
$$;

CREATE OR REPLACE FUNCTION public.void_duplicate_payment(
  p_payment_id UUID,
  p_reason TEXT,
  p_voided_by_user_id UUID,
  p_staff_session_token UUID
)
RETURNS TABLE (patient_id UUID, new_balance NUMERIC(12,2))
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_payment public.payments%ROWTYPE;
  v_request_context JSONB;
  v_actor_name TEXT;
  v_balance NUMERIC(12,2);
  v_amount NUMERIC(12,2);
  v_service_fee_amount NUMERIC(12,2) := 0;
  v_balance_delta NUMERIC(12,2);
  v_next_balance NUMERIC(12,2);
  v_snapshot JSONB;
BEGIN
  IF char_length(btrim(COALESCE(p_reason, ''))) < 10 THEN
    RAISE EXCEPTION 'Void reason must be at least 10 characters' USING ERRCODE = '22023';
  END IF;

  v_request_context := COALESCE(
    NULLIF(current_setting('private_auth.request_context', true), '')::JSONB,
    '{}'::JSONB
  );
  IF v_request_context ->> 'kind' = 'staff' AND (
    v_request_context ->> 'role' IS DISTINCT FROM 'admin'
    OR NULLIF(v_request_context ->> 'doctor_id', '') IS NOT NULL
    OR NULLIF(v_request_context ->> 'id', '') IS DISTINCT FROM p_voided_by_user_id::TEXT
  ) THEN
    RAISE EXCEPTION 'Payment not found, or an active admin session is required' USING ERRCODE = '42501';
  END IF;

  SELECT actor.username INTO v_actor_name
  FROM public.users actor
  JOIN public.staff_auth_sessions session
    ON session.user_id = actor.id
   AND session.session_token = p_staff_session_token
   AND session.revoked_at IS NULL
   AND session.expires_at > NOW()
  WHERE actor.id = p_voided_by_user_id
    AND actor.role = 'admin'
    AND actor.doctor_id IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment not found, or an active admin session is required' USING ERRCODE = '42501';
  END IF;

  SELECT payment.* INTO v_payment
  FROM public.payments payment
  WHERE payment.id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment not found, or an active admin session is required' USING ERRCODE = '42501';
  END IF;

  SELECT balance INTO v_balance FROM public.patients
  WHERE id = v_payment.patient_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment patient not found'; END IF;

  -- MLS rows may represent real lab or material expenses. Require their
  -- removal/reconciliation before voiding, so a cascade cannot hide them.
  IF EXISTS (
    SELECT 1 FROM public.patient_material_costs cost
    LEFT JOIN public.audit_logs audit ON audit.id = cost.audit_log_id
    WHERE cost.payment_id = v_payment.id
       OR (audit.source_type = 'payment' AND audit.source_id = v_payment.id)
  ) THEN
    RAISE EXCEPTION 'Payment has MLS costs. Review and remove those costs before voiding it.';
  END IF;

  v_amount := ROUND(COALESCE(v_payment.cleared_amount, v_payment.amount), 2);
  BEGIN
    v_service_fee_amount := GREATEST(0, ROUND(COALESCE(
      NULLIF(BTRIM(COALESCE(v_payment.receipt_snapshot #>> '{payment,serviceFeeAmount}', '')), ''), '0'
    )::NUMERIC, 2));
  EXCEPTION WHEN invalid_text_representation THEN
    v_service_fee_amount := 0;
  END;

  -- A service fee added to balance_before during payment processing was never
  -- part of the patient's pre-payment treatment debt, so reverse only the net
  -- balance effect of this payment.
  v_balance_delta := ROUND(v_amount - v_service_fee_amount, 2);
  v_next_balance := ROUND(COALESCE(v_balance, 0) + v_balance_delta, 2);
  IF v_next_balance < 0 THEN
    RAISE EXCEPTION 'Voiding this payment would make patient balance negative (%). Review later payments first.', v_next_balance;
  END IF;

  v_snapshot := jsonb_build_object(
    'payment', to_jsonb(v_payment),
    'service_fee_amount', v_service_fee_amount,
    'balance_before_void', ROUND(COALESCE(v_balance, 0), 2),
    'balance_delta', v_balance_delta,
    'balance_after_void', v_next_balance,
    'allocations', COALESCE((
      SELECT jsonb_agg(to_jsonb(allocation) ORDER BY allocation.created_at, allocation.id)
      FROM public.payment_allocations allocation WHERE allocation.payment_id = v_payment.id
    ), '[]'::JSONB),
    'corrections', COALESCE((
      SELECT jsonb_agg(to_jsonb(correction) ORDER BY correction.edited_at, correction.id)
      FROM public.payment_corrections correction WHERE correction.payment_id = v_payment.id
    ), '[]'::JSONB),
    'doctor_commissions', COALESCE((
      SELECT jsonb_agg(to_jsonb(entry) ORDER BY entry.id)
      FROM public.doctor_commission_entries entry WHERE entry.payment_id = v_payment.id
    ), '[]'::JSONB),
    'audit_logs', COALESCE((
      SELECT jsonb_agg(to_jsonb(audit) ORDER BY audit.id)
      FROM public.audit_logs audit
      WHERE audit.payment_id = v_payment.id
         OR (audit.source_type = 'payment' AND audit.source_id = v_payment.id)
    ), '[]'::JSONB)
  );

  INSERT INTO public.voided_payments (
    original_payment_id,
    patient_id,
    location_id,
    payment_snapshot,
    reason,
    voided_by,
    voided_by_name
  ) VALUES (
    v_payment.id,
    v_payment.patient_id,
    v_payment.location_id,
    v_snapshot,
    btrim(p_reason),
    p_voided_by_user_id,
    v_actor_name
  );

  UPDATE public.patients
  SET balance = v_next_balance
  WHERE id = v_payment.patient_id
  RETURNING balance INTO new_balance;

  DELETE FROM public.audit_logs
  WHERE source_type = 'payment' AND source_id = v_payment.id;

  DELETE FROM public.payments WHERE id = v_payment.id;
  patient_id := v_payment.patient_id;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_voided_payment_mutation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_payment_correction_mutation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.void_duplicate_payment(UUID, TEXT, UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.void_duplicate_payment(UUID, TEXT, UUID, UUID) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
