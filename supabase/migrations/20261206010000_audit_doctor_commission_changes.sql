-- Keep an immutable, database-only history of doctor commission changes.
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

CREATE TABLE IF NOT EXISTS public.doctor_commission_change_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Keep snapshot IDs even if the source doctor/user is later removed.
  doctor_id UUID,
  doctor_name TEXT NOT NULL,
  old_commission_type TEXT NOT NULL,
  new_commission_type TEXT NOT NULL,
  old_commission_percentage NUMERIC(5,2) NOT NULL,
  new_commission_percentage NUMERIC(5,2) NOT NULL,
  old_commission_per_visit NUMERIC(12,2) NOT NULL,
  new_commission_per_visit NUMERIC(12,2) NOT NULL,
  changed_by UUID,
  changed_by_name TEXT NOT NULL,
  change_reason TEXT,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT doctor_commission_history_old_type_check
    CHECK (old_commission_type IN ('percentage', 'flat_visit')),
  CONSTRAINT doctor_commission_history_new_type_check
    CHECK (new_commission_type IN ('percentage', 'flat_visit')),
  CONSTRAINT doctor_commission_history_old_percentage_check
    CHECK (old_commission_percentage BETWEEN 0 AND 100),
  CONSTRAINT doctor_commission_history_new_percentage_check
    CHECK (new_commission_percentage BETWEEN 0 AND 100),
  CONSTRAINT doctor_commission_history_old_per_visit_check
    CHECK (old_commission_per_visit >= 0),
  CONSTRAINT doctor_commission_history_new_per_visit_check
    CHECK (new_commission_per_visit >= 0)
);

CREATE INDEX IF NOT EXISTS idx_doctor_commission_history_doctor_time
ON public.doctor_commission_change_history(doctor_id, changed_at DESC);

ALTER TABLE public.doctor_commission_change_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.doctor_commission_change_history FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.audit_doctor_commission_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_actor_id UUID;
  v_actor_name TEXT;
  v_reason TEXT;
  v_request_context JSONB;
  v_context_actor_id UUID;
BEGIN
  IF ROW(
    OLD.commission_type,
    OLD.commission_percentage,
    OLD.commission_per_visit
  ) IS NOT DISTINCT FROM ROW(
    NEW.commission_type,
    NEW.commission_percentage,
    NEW.commission_per_visit
  ) THEN
    RETURN NEW;
  END IF;

  BEGIN
    v_actor_id := NULLIF(current_setting('app.doctor_commission_actor_id', true), '')::UUID;
  EXCEPTION WHEN invalid_text_representation THEN
    v_actor_id := NULL;
  END;
  v_actor_name := NULLIF(current_setting('app.doctor_commission_actor_name', true), '');
  v_reason := NULLIF(current_setting('app.doctor_commission_reason', true), '');

  -- Direct admin profile updates via api.doctors.update carry a verified
  -- PostgREST request context set by private_auth.prepare_request(). Capture
  -- the actor automatically instead of breaking doctor profile saves.
  IF v_actor_id IS NULL OR v_actor_name IS NULL THEN
    v_request_context := COALESCE(
      NULLIF(current_setting('private_auth.request_context', true), '')::JSONB,
      '{}'::JSONB
    );
    IF v_request_context ->> 'kind' = 'staff'
       AND v_request_context ->> 'role' = 'admin'
       AND NULLIF(v_request_context ->> 'doctor_id', '') IS NULL THEN
      BEGIN
        v_context_actor_id := NULLIF(v_request_context ->> 'id', '')::UUID;
      EXCEPTION WHEN invalid_text_representation THEN
        v_context_actor_id := NULL;
      END;

      IF v_context_actor_id IS NOT NULL THEN
        SELECT staff_user.id, staff_user.username
        INTO v_actor_id, v_actor_name
        FROM public.users AS staff_user
        WHERE staff_user.id = v_context_actor_id
          AND staff_user.role = 'admin'
          AND staff_user.doctor_id IS NULL
        LIMIT 1;
        v_reason := COALESCE(v_reason, 'Doctor profile commission update');
      END IF;
    END IF;
  END IF;

  IF v_actor_id IS NULL OR v_actor_name IS NULL THEN
    RAISE EXCEPTION 'Doctor commission changes must use update_doctor_commission_with_audit.'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.doctor_commission_change_history (
    doctor_id,
    doctor_name,
    old_commission_type,
    new_commission_type,
    old_commission_percentage,
    new_commission_percentage,
    old_commission_per_visit,
    new_commission_per_visit,
    changed_by,
    changed_by_name,
    change_reason
  ) VALUES (
    OLD.id,
    OLD.name,
    OLD.commission_type,
    NEW.commission_type,
    COALESCE(OLD.commission_percentage, 0),
    COALESCE(NEW.commission_percentage, 0),
    COALESCE(OLD.commission_per_visit, 0),
    COALESCE(NEW.commission_per_visit, 0),
    v_actor_id,
    v_actor_name,
    v_reason
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS audit_doctor_commission_change ON public.doctors;
CREATE TRIGGER audit_doctor_commission_change
BEFORE UPDATE OF commission_type, commission_percentage, commission_per_visit
ON public.doctors
FOR EACH ROW
EXECUTE FUNCTION public.audit_doctor_commission_change();

CREATE OR REPLACE FUNCTION public.prevent_doctor_commission_history_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Doctor commission history is immutable.' USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS prevent_doctor_commission_history_mutation
ON public.doctor_commission_change_history;
CREATE TRIGGER prevent_doctor_commission_history_mutation
BEFORE UPDATE OR DELETE ON public.doctor_commission_change_history
FOR EACH ROW
EXECUTE FUNCTION public.prevent_doctor_commission_history_mutation();

CREATE OR REPLACE FUNCTION public.update_doctor_commission_with_audit(
  p_doctor_id UUID,
  p_commission_type TEXT,
  p_commission_percentage NUMERIC,
  p_commission_per_visit NUMERIC,
  p_user_id UUID,
  p_session_token TEXT,
  p_reason TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_actor public.users%ROWTYPE;
  v_doctor public.doctors%ROWTYPE;
  v_request_context JSONB;
BEGIN
  v_request_context := COALESCE(
    NULLIF(current_setting('private_auth.request_context', true), '')::JSONB,
    '{}'::JSONB
  );
  IF v_request_context ->> 'kind' = 'staff' AND (
    v_request_context ->> 'role' IS DISTINCT FROM 'admin'
    OR NULLIF(v_request_context ->> 'doctor_id', '') IS NOT NULL
    OR NULLIF(v_request_context ->> 'id', '') IS DISTINCT FROM p_user_id::TEXT
  ) THEN
    RAISE EXCEPTION 'A valid admin session is required to update doctor commissions.'
      USING ERRCODE = '42501';
  END IF;

  SELECT doctor.*
  INTO v_doctor
  FROM public.doctors AS doctor
  WHERE doctor.id = p_doctor_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Doctor not found.' USING ERRCODE = 'P0002';
  END IF;

  -- Align with doctors_admin_write RLS: only non-doctor admins may update
  -- doctor commission configuration across clinic branches.
  SELECT staff_user.*
  INTO v_actor
  FROM public.staff_auth_sessions AS session
  JOIN public.users AS staff_user ON staff_user.id = session.user_id
  WHERE staff_user.id = p_user_id
    AND session.session_token::TEXT = btrim(COALESCE(p_session_token, ''))
    AND session.revoked_at IS NULL
    AND session.expires_at > NOW()
    AND staff_user.role = 'admin'
    AND staff_user.doctor_id IS NULL
  ORDER BY session.created_at DESC
  LIMIT 1;

  IF v_actor.id IS NULL THEN
    RAISE EXCEPTION 'A valid admin session is required to update doctor commissions.'
      USING ERRCODE = '42501';
  END IF;

  IF p_commission_type NOT IN ('percentage', 'flat_visit') THEN
    RAISE EXCEPTION 'Invalid doctor commission type.' USING ERRCODE = '22023';
  END IF;
  IF p_commission_percentage IS NULL OR p_commission_percentage < 0 OR p_commission_percentage > 100 THEN
    RAISE EXCEPTION 'Doctor commission percentage must be between 0 and 100.' USING ERRCODE = '22023';
  END IF;
  IF p_commission_per_visit IS NULL OR p_commission_per_visit < 0 THEN
    RAISE EXCEPTION 'Doctor commission per visit must be non-negative.' USING ERRCODE = '22023';
  END IF;

  PERFORM set_config('app.doctor_commission_actor_id', v_actor.id::TEXT, true);
  PERFORM set_config('app.doctor_commission_actor_name', v_actor.username, true);
  PERFORM set_config(
    'app.doctor_commission_reason',
    COALESCE(NULLIF(btrim(p_reason), ''), 'Doctor profile commission update'),
    true
  );

  UPDATE public.doctors
  SET commission_type = p_commission_type,
      commission_percentage = round(p_commission_percentage, 2),
      commission_per_visit = round(p_commission_per_visit, 2)
  WHERE id = p_doctor_id;
END;
$$;

REVOKE ALL ON FUNCTION public.audit_doctor_commission_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_doctor_commission_history_mutation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_doctor_commission_with_audit(UUID, TEXT, NUMERIC, NUMERIC, UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_doctor_commission_with_audit(UUID, TEXT, NUMERIC, NUMERIC, UUID, TEXT, TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
