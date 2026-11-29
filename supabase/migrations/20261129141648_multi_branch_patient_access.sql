BEGIN;

CREATE SCHEMA IF NOT EXISTS private_auth;

CREATE TABLE IF NOT EXISTS public.patient_branch_links (
  patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  location_id UUID NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'ENCOUNTER'
    CHECK (source IN ('REGISTRATION', 'ENCOUNTER', 'MANUAL')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (patient_id, location_id)
);

CREATE TABLE IF NOT EXISTS public.staff_branch_assignments (
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  location_id UUID NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, location_id)
);

ALTER TABLE public.patient_branch_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_branch_assignments ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION private_auth.request_context()
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT COALESCE(
    NULLIF(current_setting('private_auth.request_context', true), '')::jsonb,
    '{}'::jsonb
  );
$$;

CREATE OR REPLACE FUNCTION private_auth.actor_id()
RETURNS UUID
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT NULLIF(private_auth.request_context() ->> 'id', '')::UUID;
$$;

CREATE OR REPLACE FUNCTION private_auth.is_staff()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT COALESCE(
    private_auth.request_context() ->> 'kind' IN ('staff', 'service'),
    FALSE
  );
$$;

CREATE OR REPLACE FUNCTION private_auth.is_patient()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT COALESCE(
    private_auth.request_context() ->> 'kind' = 'patient',
    FALSE
  );
$$;

CREATE OR REPLACE FUNCTION private_auth.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT COALESCE(
    private_auth.request_context() ->> 'kind' = 'service'
    OR (
      private_auth.request_context() ->> 'kind' = 'staff'
      AND private_auth.request_context() ->> 'role' = 'admin'
    ),
    FALSE
  );
$$;

CREATE OR REPLACE FUNCTION private_auth.has_tab(p_tab TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT COALESCE(
    private_auth.is_admin()
    OR (
      private_auth.request_context() ->> 'kind' = 'staff'
      AND COALESCE(private_auth.request_context() -> 'allowed_tabs', '[]'::jsonb) ? p_tab
    ),
    FALSE
  );
$$;

CREATE OR REPLACE FUNCTION private_auth.has_branch_access(p_location_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_context JSONB := private_auth.request_context();
  v_user public.users%ROWTYPE;
BEGIN
  IF v_context ->> 'kind' = 'service' THEN
    RETURN TRUE;
  END IF;
  IF v_context ->> 'kind' <> 'staff' THEN
    RETURN FALSE;
  END IF;
  IF v_context ->> 'role' = 'admin' THEN
    RETURN TRUE;
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = (v_context ->> 'id')::UUID;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  IF v_user.role = 'admin'
    OR (v_user.location_id IS NULL AND COALESCE(v_user.allowed_tabs, '[]'::jsonb) ? 'branch-switching') THEN
    RETURN TRUE;
  END IF;
  IF v_user.location_id = p_location_id THEN
    RETURN TRUE;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.staff_branch_assignments
    WHERE user_id = v_user.id AND location_id = p_location_id
  ) THEN
    RETURN TRUE;
  END IF;
  IF v_user.doctor_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.doctor_locations
    WHERE doctor_id = v_user.doctor_id AND location_id = p_location_id
  ) THEN
    RETURN TRUE;
  END IF;
  RETURN FALSE;
END;
$$;

CREATE OR REPLACE FUNCTION private_auth.get_my_branch_ids()
RETURNS TABLE(location_id UUID)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT location.id FROM public.locations AS location
  WHERE private_auth.is_admin()
    OR (
      private_auth.is_staff()
      AND private_auth.has_branch_access(location.id)
    )
    OR (
      private_auth.is_patient()
      AND EXISTS (
        SELECT 1 FROM public.patients
        WHERE patients.id = private_auth.actor_id()
          AND patients.location_id = location.id
      )
    )
  ORDER BY location.id;
$$;

CREATE OR REPLACE FUNCTION private_auth.require_staff()
RETURNS VOID
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NOT private_auth.is_staff() THEN
    RAISE EXCEPTION 'Staff access required' USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION private_auth.require_branch_access(p_location_id UUID)
RETURNS VOID
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NOT private_auth.has_branch_access(p_location_id) THEN
    RAISE EXCEPTION 'You do not have access to this branch' USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION private_auth.prepare_request()
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_headers JSONB;
  v_claims JSONB;
  v_token TEXT;
  v_session JSONB;
  v_context JSONB;
BEGIN
  v_headers := COALESCE(current_setting('request.headers', true), '{}')::jsonb;
  v_token := NULLIF(v_headers ->> 'x-dental-session', '');
  v_claims := COALESCE(
    NULLIF(current_setting('request.jwt.claims', true), ''),
    '{}'
  )::jsonb;

  IF v_claims ->> 'role' = 'service_role' THEN
    v_context := jsonb_build_object('kind', 'service', 'role', 'service_role');
  ELSIF v_token IS NULL THEN
    v_context := '{}'::jsonb;
  ELSE
    v_session := public.secure_auth_validate(v_token);
    IF v_session IS NULL THEN
      RAISE EXCEPTION 'Invalid or expired session' USING ERRCODE = '42501';
    END IF;
    v_context := jsonb_build_object(
      'kind', v_session ->> 'kind',
      'id', v_session ->> 'id',
      'role', v_session ->> 'role',
      'doctor_id', v_session ->> 'doctor_id',
      'location_id', v_session ->> 'location_id',
      'username', v_session ->> 'username',
      'allowed_tabs', COALESCE(v_session -> 'allowed_tabs', '[]'::jsonb)
    );
  END IF;

  PERFORM set_config('private_auth.request_context', v_context::text, TRUE);
END;
$$;

REVOKE ALL ON SCHEMA private_auth FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA private_auth FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private_auth TO postgres, service_role, supabase_admin, anon, authenticated, authenticator;
GRANT EXECUTE ON FUNCTION private_auth.request_context() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION private_auth.actor_id() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION private_auth.is_staff() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION private_auth.is_patient() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION private_auth.is_admin() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION private_auth.has_tab(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION private_auth.has_branch_access(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION private_auth.get_my_branch_ids() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION private_auth.require_staff() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION private_auth.require_branch_access(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION private_auth.prepare_request() TO authenticator;

INSERT INTO public.patient_branch_links (patient_id, location_id, source)
SELECT patient.id, patient.location_id, 'REGISTRATION'
FROM public.patients AS patient
WHERE patient.location_id IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO public.patient_branch_links (patient_id, location_id, source)
SELECT appointment.patient_id, appointment.location_id, 'ENCOUNTER'
FROM public.appointments AS appointment
WHERE appointment.patient_id IS NOT NULL AND appointment.location_id IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO public.patient_branch_links (patient_id, location_id, source)
SELECT treatment.patient_id, treatment.location_id, 'ENCOUNTER'
FROM public.treatments AS treatment
WHERE treatment.patient_id IS NOT NULL AND treatment.location_id IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO public.patient_branch_links (patient_id, location_id, source)
SELECT payment.patient_id, payment.location_id, 'ENCOUNTER'
FROM public.payments AS payment
WHERE payment.patient_id IS NOT NULL AND payment.location_id IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO public.patient_branch_links (patient_id, location_id, source)
SELECT sale.patient_id, sale.location_id, 'ENCOUNTER'
FROM public.medicine_sales AS sale
WHERE sale.patient_id IS NOT NULL AND sale.location_id IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO public.patient_branch_links (patient_id, location_id, source)
SELECT loyalty.patient_id, loyalty.location_id, 'ENCOUNTER'
FROM public.loyalty_transactions AS loyalty
WHERE loyalty.patient_id IS NOT NULL AND loyalty.location_id IS NOT NULL
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.sync_patient_branch_link()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_patient_id UUID;
  v_location_id UUID;
BEGIN
  IF TG_TABLE_NAME = 'patients' THEN
    v_patient_id := NEW.id;
    v_location_id := NEW.location_id;
  ELSE
    v_patient_id := NEW.patient_id;
    v_location_id := NEW.location_id;
  END IF;
  IF v_patient_id IS NOT NULL AND v_location_id IS NOT NULL THEN
    INSERT INTO public.patient_branch_links (patient_id, location_id, source)
    VALUES (v_patient_id, v_location_id, CASE WHEN TG_TABLE_NAME = 'patients' THEN 'REGISTRATION' ELSE 'ENCOUNTER' END)
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_patient_registration_branch()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.location_id IS DISTINCT FROM OLD.location_id THEN
    RAISE EXCEPTION 'Registration branch is immutable; use branch assignments for access' USING ERRCODE = '42501';
  END IF;
  IF private_auth.is_patient()
    AND (
      NEW.balance IS DISTINCT FROM OLD.balance
      OR NEW.loyalty_points IS DISTINCT FROM OLD.loyalty_points
      OR NEW.patient_unique_id IS DISTINCT FROM OLD.patient_unique_id
    ) THEN
    RAISE EXCEPTION 'Patients cannot change account balances or identifiers' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.capture_payment_service_provenance()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_branch_count INTEGER;
  v_has_services BOOLEAN;
BEGIN
  SELECT COUNT(*) > 0, COUNT(DISTINCT treatment.location_id)
  INTO v_has_services, v_branch_count
  FROM unnest(COALESCE(NEW.treatment_ids, '{}'::UUID[])) AS treatment_id(id)
  JOIN public.treatments AS treatment ON treatment.id = treatment_id.id;

  NEW.service_location_id := CASE
    WHEN v_branch_count = 1 THEN (
      SELECT treatment.location_id
      FROM unnest(COALESCE(NEW.treatment_ids, '{}'::UUID[])) AS treatment_id(id)
      JOIN public.treatments AS treatment ON treatment.id = treatment_id.id
      LIMIT 1
    )
    ELSE NULL
  END;
  NEW.service_scope := CASE
    WHEN NOT v_has_services THEN 'ACCOUNT'
    WHEN v_branch_count = 1 THEN 'BRANCH'
    ELSE 'MIXED'
  END;
  RETURN NEW;
END;
$$;

REVOKE UPDATE ON public.payments FROM anon, authenticated;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS service_location_id UUID REFERENCES public.locations(id),
  ADD COLUMN IF NOT EXISTS service_scope TEXT;

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_service_scope_check;
ALTER TABLE public.payments ADD CONSTRAINT payments_service_scope_check
  CHECK (service_scope IN ('ACCOUNT', 'BRANCH', 'MIXED'));

WITH provenance AS (
  SELECT payment.id,
         COUNT(treatment.id) > 0 AS has_services,
         COUNT(DISTINCT treatment.location_id) AS branch_count,
         MIN(treatment.location_id::TEXT)::UUID AS location_id
  FROM public.payments AS payment
  LEFT JOIN LATERAL (
    SELECT linked.id
    FROM unnest(COALESCE(payment.treatment_ids, '{}'::UUID[])) AS linked(id)
  ) AS treatment_id ON TRUE
  LEFT JOIN public.treatments AS treatment ON treatment.id = treatment_id.id
  GROUP BY payment.id
)
UPDATE public.payments AS payment
SET service_location_id = CASE WHEN provenance.branch_count = 1 THEN provenance.location_id ELSE NULL END,
    service_scope = CASE
      WHEN NOT provenance.has_services THEN 'ACCOUNT'
      WHEN provenance.branch_count = 1 THEN 'BRANCH'
      ELSE 'MIXED'
    END
FROM provenance
WHERE provenance.id = payment.id;

DROP TRIGGER IF EXISTS trg_sync_patient_registration_branch_link ON public.patients;
CREATE TRIGGER trg_sync_patient_registration_branch_link
AFTER INSERT OR UPDATE OF location_id ON public.patients
FOR EACH ROW EXECUTE FUNCTION public.sync_patient_branch_link();

DROP TRIGGER IF EXISTS trg_protect_patient_registration_branch ON public.patients;
CREATE TRIGGER trg_protect_patient_registration_branch
BEFORE UPDATE ON public.patients
FOR EACH ROW EXECUTE FUNCTION public.protect_patient_registration_branch();

DROP TRIGGER IF EXISTS trg_sync_appointment_patient_branch ON public.appointments;
CREATE TRIGGER trg_sync_appointment_patient_branch
AFTER INSERT OR UPDATE OF patient_id, location_id ON public.appointments
FOR EACH ROW EXECUTE FUNCTION public.sync_patient_branch_link();

DROP TRIGGER IF EXISTS trg_sync_treatment_patient_branch ON public.treatments;
CREATE TRIGGER trg_sync_treatment_patient_branch
AFTER INSERT OR UPDATE OF patient_id, location_id ON public.treatments
FOR EACH ROW EXECUTE FUNCTION public.sync_patient_branch_link();

DROP TRIGGER IF EXISTS trg_sync_payment_patient_branch ON public.payments;
CREATE TRIGGER trg_sync_payment_patient_branch
AFTER INSERT OR UPDATE OF patient_id, location_id ON public.payments
FOR EACH ROW EXECUTE FUNCTION public.sync_patient_branch_link();

DROP TRIGGER IF EXISTS trg_sync_medicine_sale_patient_branch ON public.medicine_sales;
CREATE TRIGGER trg_sync_medicine_sale_patient_branch
AFTER INSERT OR UPDATE OF patient_id, location_id ON public.medicine_sales
FOR EACH ROW EXECUTE FUNCTION public.sync_patient_branch_link();

DROP TRIGGER IF EXISTS trg_sync_loyalty_patient_branch ON public.loyalty_transactions;
CREATE TRIGGER trg_sync_loyalty_patient_branch
AFTER INSERT OR UPDATE OF patient_id, location_id ON public.loyalty_transactions
FOR EACH ROW EXECUTE FUNCTION public.sync_patient_branch_link();

DROP TRIGGER IF EXISTS trg_capture_payment_service_provenance ON public.payments;
CREATE TRIGGER trg_capture_payment_service_provenance
BEFORE INSERT OR UPDATE OF treatment_ids ON public.payments
FOR EACH ROW EXECUTE FUNCTION public.capture_payment_service_provenance();

DROP TRIGGER IF EXISTS trg_protect_payment_receipt_snapshot_update ON public.payments;
DROP FUNCTION IF EXISTS public.protect_payment_receipt_snapshot_update();

REVOKE ALL ON FUNCTION public.sync_patient_branch_link() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.protect_patient_registration_branch() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.capture_payment_service_provenance() FROM PUBLIC;

DO $$
DECLARE
  v_policy RECORD;
BEGIN
  FOR v_policy IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = ANY (ARRAY[
        'active_staff_sessions', 'app_settings', 'appointment_reschedule_logs',
        'appointment_types', 'appointments', 'assistant_memory', 'audit_logs',
        'branch_receipt_settings', 'conversations', 'doctor_category_commissions',
        'doctor_commission_entries', 'doctor_locations', 'doctor_schedules',
        'doctor_treatment_commissions', 'doctors', 'expenses', 'locations',
        'loyalty_rules', 'loyalty_transactions', 'material_lab_cost_preset_settings',
        'material_lab_cost_presets', 'medicine_sales', 'medicines', 'messages', 'otp_codes',
        'patient_auth', 'patient_branch_links', 'patient_material_costs',
        'patient_types', 'patients', 'payment_allocations', 'payment_corrections',
        'payments', 'scheduled_tasks', 'staff_branch_assignments',
        'treatments', 'users'
      ])
  LOOP
    EXECUTE format('DROP POLICY %I ON %I.%I', v_policy.policyname, v_policy.schemaname, v_policy.tablename);
  END LOOP;
END;
$$;

ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.treatments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.medicine_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.medicines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loyalty_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loyalty_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_auth ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctor_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctor_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctor_category_commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctor_treatment_commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctor_commission_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_material_costs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.active_staff_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointment_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.branch_receipt_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointment_reschedule_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheduled_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_memory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.otp_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.material_lab_cost_preset_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.material_lab_cost_presets ENABLE ROW LEVEL SECURITY;

CREATE POLICY patients_staff_read ON public.patients
FOR SELECT TO anon, authenticated USING (private_auth.is_staff());
CREATE POLICY patients_patient_read ON public.patients
FOR SELECT TO anon, authenticated USING (private_auth.is_patient() AND id = private_auth.actor_id());
CREATE POLICY patients_staff_insert ON public.patients
FOR INSERT TO anon, authenticated
WITH CHECK (private_auth.has_branch_access(location_id));
CREATE POLICY patients_staff_update ON public.patients
FOR UPDATE TO anon, authenticated
USING (private_auth.is_staff())
WITH CHECK (private_auth.is_staff() AND location_id IS NOT DISTINCT FROM patients.location_id);
CREATE POLICY patients_patient_update ON public.patients
FOR UPDATE TO anon, authenticated
USING (private_auth.is_patient() AND id = private_auth.actor_id())
WITH CHECK (private_auth.is_patient() AND id = private_auth.actor_id());
CREATE POLICY patients_admin_delete ON public.patients
FOR DELETE TO anon, authenticated USING (private_auth.is_admin());

CREATE POLICY appointments_staff_all ON public.appointments
FOR ALL TO anon, authenticated
USING (private_auth.has_branch_access(location_id))
WITH CHECK (private_auth.has_branch_access(location_id));
CREATE POLICY appointments_patient_read ON public.appointments
FOR SELECT TO anon, authenticated
USING (private_auth.is_patient() AND patient_id = private_auth.actor_id());
CREATE POLICY appointments_patient_insert ON public.appointments
FOR INSERT TO anon, authenticated
WITH CHECK (private_auth.is_patient() AND patient_id = private_auth.actor_id());
CREATE POLICY appointments_patient_update ON public.appointments
FOR UPDATE TO anon, authenticated
USING (private_auth.is_patient() AND patient_id = private_auth.actor_id())
WITH CHECK (private_auth.is_patient() AND patient_id = private_auth.actor_id());
CREATE POLICY appointments_patient_delete ON public.appointments
FOR DELETE TO anon, authenticated
USING (private_auth.is_patient() AND patient_id = private_auth.actor_id());

CREATE POLICY treatments_staff_read ON public.treatments
FOR SELECT TO anon, authenticated USING (private_auth.is_staff());
CREATE POLICY treatments_patient_read ON public.treatments
FOR SELECT TO anon, authenticated
USING (private_auth.is_patient() AND patient_id = private_auth.actor_id());
CREATE POLICY treatments_staff_write ON public.treatments
FOR ALL TO anon, authenticated
USING (private_auth.has_branch_access(location_id))
WITH CHECK (private_auth.has_branch_access(location_id));

CREATE POLICY payments_staff_read ON public.payments
FOR SELECT TO anon, authenticated USING (private_auth.has_branch_access(location_id));
CREATE POLICY payments_patient_read ON public.payments
FOR SELECT TO anon, authenticated
USING (private_auth.is_patient() AND patient_id = private_auth.actor_id());

CREATE POLICY medicine_sales_staff_read ON public.medicine_sales
FOR SELECT TO anon, authenticated USING (private_auth.has_branch_access(location_id));
CREATE POLICY medicine_sales_patient_read ON public.medicine_sales
FOR SELECT TO anon, authenticated
USING (private_auth.is_patient() AND patient_id = private_auth.actor_id());

CREATE POLICY medicines_staff_read ON public.medicines
FOR SELECT TO anon, authenticated USING (private_auth.is_staff());
CREATE POLICY medicines_staff_insert ON public.medicines
FOR INSERT TO anon, authenticated WITH CHECK (private_auth.has_branch_access(location_id));
CREATE POLICY medicines_staff_update ON public.medicines
FOR UPDATE TO anon, authenticated
USING (private_auth.has_branch_access(location_id))
WITH CHECK (private_auth.has_branch_access(location_id));
CREATE POLICY medicines_staff_delete ON public.medicines
FOR DELETE TO anon, authenticated USING (private_auth.has_branch_access(location_id));

CREATE POLICY loyalty_transactions_staff_read ON public.loyalty_transactions
FOR SELECT TO anon, authenticated USING (private_auth.has_branch_access(location_id));
CREATE POLICY loyalty_transactions_patient_read ON public.loyalty_transactions
FOR SELECT TO anon, authenticated
USING (private_auth.is_patient() AND patient_id = private_auth.actor_id());
CREATE POLICY loyalty_rules_staff_read ON public.loyalty_rules
FOR SELECT TO anon, authenticated USING (private_auth.is_staff());
CREATE POLICY loyalty_rules_admin_write ON public.loyalty_rules
FOR ALL TO anon, authenticated
USING (private_auth.has_tab('settings'))
WITH CHECK (private_auth.has_tab('settings'));

CREATE POLICY expenses_staff_read ON public.expenses
FOR SELECT TO anon, authenticated USING (private_auth.has_branch_access(location_id));
CREATE POLICY expenses_staff_insert ON public.expenses
FOR INSERT TO anon, authenticated
WITH CHECK (
  private_auth.has_branch_access(location_id)
  AND source_type IS NULL
  AND source_id IS NULL
);
CREATE POLICY expenses_staff_update ON public.expenses
FOR UPDATE TO anon, authenticated
USING (
  private_auth.has_branch_access(location_id)
  AND source_type IS NULL
  AND source_id IS NULL
)
WITH CHECK (
  private_auth.has_branch_access(location_id)
  AND source_type IS NULL
  AND source_id IS NULL
);
CREATE POLICY expenses_staff_delete ON public.expenses
FOR DELETE TO anon, authenticated
USING (
  private_auth.has_branch_access(location_id)
  AND source_type IS NULL
  AND source_id IS NULL
);

CREATE POLICY audit_logs_staff_read ON public.audit_logs
FOR SELECT TO anon, authenticated USING (private_auth.has_branch_access(location_id));

CREATE POLICY patient_auth_staff_read ON public.patient_auth
FOR SELECT TO anon, authenticated USING (private_auth.is_staff());
CREATE POLICY patient_auth_patient_read ON public.patient_auth
FOR SELECT TO anon, authenticated
USING (private_auth.is_patient() AND patient_id = private_auth.actor_id());

CREATE POLICY users_admin_all ON public.users
FOR ALL TO anon, authenticated
USING (private_auth.is_admin())
WITH CHECK (private_auth.is_admin());
CREATE POLICY users_staff_self_read ON public.users
FOR SELECT TO anon, authenticated
USING (private_auth.is_staff() AND id = private_auth.actor_id());

CREATE POLICY doctors_safe_read ON public.doctors
FOR SELECT TO anon, authenticated USING (private_auth.is_staff() OR private_auth.is_patient());
CREATE POLICY doctors_admin_write ON public.doctors
FOR ALL TO anon, authenticated
USING (private_auth.is_admin())
WITH CHECK (private_auth.is_admin());

CREATE POLICY doctor_locations_staff_read ON public.doctor_locations
FOR SELECT TO anon, authenticated USING (private_auth.is_staff());
CREATE POLICY doctor_locations_admin_write ON public.doctor_locations
FOR ALL TO anon, authenticated
USING (private_auth.is_admin())
WITH CHECK (private_auth.is_admin());
CREATE POLICY doctor_schedules_staff_read ON public.doctor_schedules
FOR SELECT TO anon, authenticated USING (private_auth.is_staff() OR private_auth.is_patient());
CREATE POLICY doctor_schedules_branch_write ON public.doctor_schedules
FOR ALL TO anon, authenticated
USING (
  private_auth.is_admin()
  OR (private_auth.is_staff() AND EXISTS (
    SELECT 1 FROM public.doctor_locations AS assignment
    WHERE assignment.doctor_id = doctor_schedules.doctor_id
      AND private_auth.has_branch_access(assignment.location_id)
  ))
  OR (private_auth.request_context() ->> 'doctor_id' = doctor_schedules.doctor_id::TEXT)
)
WITH CHECK (
  private_auth.is_admin()
  OR (private_auth.is_staff() AND EXISTS (
    SELECT 1 FROM public.doctor_locations AS assignment
    WHERE assignment.doctor_id = doctor_schedules.doctor_id
      AND private_auth.has_branch_access(assignment.location_id)
  ))
  OR (private_auth.request_context() ->> 'doctor_id' = doctor_schedules.doctor_id::TEXT)
);

CREATE POLICY doctor_category_commissions_staff_read ON public.doctor_category_commissions
FOR SELECT TO anon, authenticated USING (private_auth.is_staff());
CREATE POLICY doctor_category_commissions_admin_write ON public.doctor_category_commissions
FOR ALL TO anon, authenticated USING (private_auth.is_admin()) WITH CHECK (private_auth.is_admin());
CREATE POLICY doctor_treatment_commissions_staff_read ON public.doctor_treatment_commissions
FOR SELECT TO anon, authenticated USING (private_auth.is_staff());
CREATE POLICY doctor_treatment_commissions_admin_write ON public.doctor_treatment_commissions
FOR ALL TO anon, authenticated USING (private_auth.is_admin()) WITH CHECK (private_auth.is_admin());
CREATE POLICY doctor_commission_entries_read ON public.doctor_commission_entries
FOR SELECT TO anon, authenticated
USING (
  private_auth.has_branch_access(location_id)
  OR (private_auth.request_context() ->> 'doctor_id' = doctor_id::TEXT)
);

CREATE POLICY payment_allocations_staff_read ON public.payment_allocations
FOR SELECT TO anon, authenticated
USING (EXISTS (
  SELECT 1 FROM public.payments AS payment
  WHERE payment.id = payment_allocations.payment_id
    AND private_auth.has_branch_access(payment.location_id)
));
CREATE POLICY payment_allocations_patient_read ON public.payment_allocations
FOR SELECT TO anon, authenticated
USING (EXISTS (
  SELECT 1 FROM public.payments AS payment
  WHERE payment.id = payment_allocations.payment_id
    AND payment.patient_id = private_auth.actor_id()
));
CREATE POLICY payment_corrections_staff_read ON public.payment_corrections
FOR SELECT TO anon, authenticated
USING (EXISTS (
  SELECT 1 FROM public.payments AS payment
  WHERE payment.id = payment_corrections.payment_id
    AND private_auth.has_branch_access(payment.location_id)
));
CREATE POLICY patient_material_costs_staff_read ON public.patient_material_costs
FOR SELECT TO anon, authenticated
USING (EXISTS (
  SELECT 1 FROM public.audit_logs AS audit
  WHERE audit.id = patient_material_costs.audit_log_id
    AND private_auth.has_branch_access(audit.location_id)
));

CREATE POLICY active_staff_sessions_staff_read ON public.active_staff_sessions
FOR SELECT TO anon, authenticated
USING (
  user_id = private_auth.actor_id()
  OR (private_auth.has_tab('settings') AND private_auth.has_branch_access(location_id))
  OR private_auth.is_admin()
);

CREATE POLICY app_settings_public_read ON public.app_settings
FOR SELECT TO anon, authenticated USING (TRUE);
CREATE POLICY app_settings_settings_write ON public.app_settings
FOR ALL TO anon, authenticated
USING (private_auth.has_tab('settings'))
WITH CHECK (private_auth.has_tab('settings'));
CREATE POLICY locations_public_read ON public.locations
FOR SELECT TO anon, authenticated USING (TRUE);
CREATE POLICY locations_admin_write ON public.locations
FOR ALL TO anon, authenticated USING (private_auth.is_admin()) WITH CHECK (private_auth.is_admin());
CREATE POLICY patient_types_public_read ON public.patient_types
FOR SELECT TO anon, authenticated USING (TRUE);
CREATE POLICY patient_types_admin_write ON public.patient_types
FOR ALL TO anon, authenticated USING (private_auth.is_admin()) WITH CHECK (private_auth.is_admin());
CREATE POLICY appointment_types_public_read ON public.appointment_types
FOR SELECT TO anon, authenticated USING (TRUE);
CREATE POLICY appointment_types_admin_write ON public.appointment_types
FOR ALL TO anon, authenticated USING (private_auth.is_admin()) WITH CHECK (private_auth.is_admin());

CREATE POLICY branch_receipt_settings_staff_read ON public.branch_receipt_settings
FOR SELECT TO anon, authenticated USING (private_auth.has_branch_access(location_id));
CREATE POLICY branch_receipt_settings_staff_write ON public.branch_receipt_settings
FOR ALL TO anon, authenticated
USING (private_auth.has_branch_access(location_id) AND private_auth.has_tab('settings'))
WITH CHECK (private_auth.has_branch_access(location_id) AND private_auth.has_tab('settings'));
CREATE POLICY appointment_reschedule_logs_staff_read ON public.appointment_reschedule_logs
FOR SELECT TO anon, authenticated USING (private_auth.has_branch_access(location_id));
CREATE POLICY appointment_reschedule_logs_staff_write ON public.appointment_reschedule_logs
FOR ALL TO anon, authenticated
USING (private_auth.has_branch_access(location_id))
WITH CHECK (private_auth.has_branch_access(location_id));

CREATE POLICY conversations_staff_read ON public.conversations
FOR SELECT TO anon, authenticated
USING (private_auth.has_branch_access(location_id) OR private_auth.is_admin());
CREATE POLICY conversations_patient_read ON public.conversations
FOR SELECT TO anon, authenticated
USING (private_auth.is_patient() AND patient_id = private_auth.actor_id());
CREATE POLICY conversations_participant_read ON public.conversations
FOR SELECT TO anon, authenticated
USING (private_auth.is_staff() AND (doctor_user_id = private_auth.actor_id() OR admin_id = private_auth.actor_id()));
CREATE POLICY conversations_staff_insert ON public.conversations
FOR INSERT TO anon, authenticated
WITH CHECK (
  private_auth.has_branch_access(location_id)
  AND admin_id = private_auth.actor_id()
  AND ((patient_id IS NOT NULL AND doctor_user_id IS NULL)
    OR (patient_id IS NULL AND doctor_user_id IS NOT NULL))
);
CREATE POLICY conversations_staff_update ON public.conversations
FOR UPDATE TO anon, authenticated
USING (
  private_auth.has_branch_access(location_id)
  AND (admin_id = private_auth.actor_id() OR doctor_user_id = private_auth.actor_id())
)
WITH CHECK (
  private_auth.has_branch_access(location_id)
  AND (admin_id = private_auth.actor_id() OR doctor_user_id = private_auth.actor_id())
);
CREATE POLICY conversations_patient_insert ON public.conversations
FOR INSERT TO anon, authenticated
WITH CHECK (
  private_auth.is_patient()
  AND patient_id = private_auth.actor_id()
  AND doctor_user_id IS NULL
  AND admin_id IS NOT NULL
);
CREATE POLICY conversations_patient_update ON public.conversations
FOR UPDATE TO anon, authenticated
USING (private_auth.is_patient() AND patient_id = private_auth.actor_id())
WITH CHECK (private_auth.is_patient() AND patient_id = private_auth.actor_id());
CREATE POLICY conversations_admin_delete ON public.conversations
FOR DELETE TO anon, authenticated USING (private_auth.is_admin());
CREATE POLICY messages_staff_read ON public.messages
FOR SELECT TO anon, authenticated
USING (EXISTS (
  SELECT 1 FROM public.conversations AS conversation
  WHERE conversation.id = messages.conversation_id
    AND (private_auth.has_branch_access(conversation.location_id)
      OR (private_auth.is_staff() AND (conversation.doctor_user_id = private_auth.actor_id() OR conversation.admin_id = private_auth.actor_id())))
));
CREATE POLICY messages_patient_read ON public.messages
FOR SELECT TO anon, authenticated
USING (EXISTS (
  SELECT 1 FROM public.conversations AS conversation
  WHERE conversation.id = messages.conversation_id
    AND conversation.patient_id = private_auth.actor_id()
));
CREATE POLICY messages_staff_insert ON public.messages
FOR INSERT TO anon, authenticated
WITH CHECK (EXISTS (
  SELECT 1 FROM public.conversations AS conversation
  WHERE conversation.id = messages.conversation_id
    AND private_auth.has_branch_access(conversation.location_id)
    AND (conversation.admin_id = private_auth.actor_id() OR conversation.doctor_user_id = private_auth.actor_id())
    AND messages.sender_id = private_auth.actor_id()
    AND messages.sender_type = 'admin'
    AND (
      (conversation.patient_id IS NOT NULL AND messages.recipient_type = 'patient' AND messages.recipient_id = conversation.patient_id)
      OR (conversation.doctor_user_id IS NOT NULL AND messages.recipient_type = 'admin' AND messages.recipient_id = conversation.doctor_user_id)
    )
));
CREATE POLICY messages_patient_insert ON public.messages
FOR INSERT TO anon, authenticated
WITH CHECK (EXISTS (
  SELECT 1 FROM public.conversations AS conversation
  WHERE conversation.id = messages.conversation_id
    AND conversation.patient_id = private_auth.actor_id()
    AND messages.sender_id = private_auth.actor_id()
    AND messages.sender_type = 'patient'
    AND messages.recipient_type = 'admin'
    AND messages.recipient_id = conversation.admin_id
));
CREATE POLICY messages_staff_read_receipt ON public.messages
FOR UPDATE TO anon, authenticated
USING (EXISTS (
  SELECT 1 FROM public.conversations AS conversation
  WHERE conversation.id = messages.conversation_id
    AND private_auth.has_branch_access(conversation.location_id)
    AND messages.recipient_id = private_auth.actor_id()
    AND messages.recipient_type = 'admin'
))
WITH CHECK (EXISTS (
  SELECT 1 FROM public.conversations AS conversation
  WHERE conversation.id = messages.conversation_id
    AND private_auth.has_branch_access(conversation.location_id)
    AND messages.recipient_id = private_auth.actor_id()
    AND messages.recipient_type = 'admin'
));
CREATE POLICY messages_patient_read_receipt ON public.messages
FOR UPDATE TO anon, authenticated
USING (
  private_auth.is_patient()
  AND messages.recipient_id = private_auth.actor_id()
  AND messages.recipient_type = 'patient'
  AND EXISTS (
    SELECT 1 FROM public.conversations AS conversation
    WHERE conversation.id = messages.conversation_id
      AND conversation.patient_id = private_auth.actor_id()
  )
)
WITH CHECK (
  private_auth.is_patient()
  AND messages.recipient_id = private_auth.actor_id()
  AND messages.recipient_type = 'patient'
  AND EXISTS (
    SELECT 1 FROM public.conversations AS conversation
    WHERE conversation.id = messages.conversation_id
      AND conversation.patient_id = private_auth.actor_id()
  )
);
CREATE POLICY messages_admin_delete ON public.messages
FOR DELETE TO anon, authenticated USING (private_auth.is_admin());

REVOKE UPDATE ON public.conversations FROM anon, authenticated;
GRANT UPDATE (last_message, last_message_time, updated_at) ON public.conversations TO anon, authenticated;
REVOKE UPDATE ON public.messages FROM anon, authenticated;
GRANT UPDATE (read) ON public.messages TO anon, authenticated;

UPDATE public.conversations AS conversation
SET location_id = patient.location_id
FROM public.patients AS patient
WHERE conversation.location_id IS NULL
  AND conversation.patient_id = patient.id
  AND patient.location_id IS NOT NULL;


CREATE POLICY scheduled_tasks_staff_read ON public.scheduled_tasks
FOR SELECT TO anon, authenticated USING (private_auth.has_branch_access(location_id));
CREATE POLICY scheduled_tasks_staff_write ON public.scheduled_tasks
FOR ALL TO anon, authenticated
USING (private_auth.has_branch_access(location_id))
WITH CHECK (private_auth.has_branch_access(location_id));
CREATE POLICY assistant_memory_admin_all ON public.assistant_memory
FOR ALL TO anon, authenticated USING (private_auth.is_admin()) WITH CHECK (private_auth.is_admin());
CREATE POLICY material_lab_cost_preset_settings_read ON public.material_lab_cost_preset_settings
FOR SELECT TO anon, authenticated USING (private_auth.has_tab('material-cost') OR private_auth.is_admin());
CREATE POLICY material_lab_cost_preset_settings_write ON public.material_lab_cost_preset_settings
FOR ALL TO anon, authenticated USING (private_auth.is_admin()) WITH CHECK (private_auth.is_admin());

CREATE POLICY patient_branch_links_staff_read ON public.patient_branch_links
FOR SELECT TO anon, authenticated
USING (private_auth.has_branch_access(location_id) OR private_auth.is_admin());
CREATE POLICY patient_branch_links_patient_read ON public.patient_branch_links
FOR SELECT TO anon, authenticated
USING (private_auth.is_patient() AND patient_id = private_auth.actor_id());
CREATE POLICY patient_branch_links_staff_write ON public.patient_branch_links
FOR ALL TO anon, authenticated
USING (private_auth.has_branch_access(location_id))
WITH CHECK (private_auth.has_branch_access(location_id));
CREATE POLICY staff_branch_assignments_admin_all ON public.staff_branch_assignments
FOR ALL TO anon, authenticated USING (private_auth.is_admin()) WITH CHECK (private_auth.is_admin());
CREATE POLICY staff_branch_assignments_self_read ON public.staff_branch_assignments
FOR SELECT TO anon, authenticated
USING (private_auth.is_staff() AND user_id = private_auth.actor_id());

CREATE POLICY medicine_sales_staff_insert ON public.medicine_sales
FOR INSERT TO anon, authenticated WITH CHECK (private_auth.has_branch_access(location_id));
CREATE POLICY medicine_sales_staff_delete ON public.medicine_sales
FOR DELETE TO anon, authenticated USING (private_auth.has_branch_access(location_id));
CREATE POLICY loyalty_transactions_staff_insert ON public.loyalty_transactions
FOR INSERT TO anon, authenticated WITH CHECK (private_auth.has_branch_access(location_id));
CREATE POLICY audit_logs_staff_insert ON public.audit_logs
FOR INSERT TO anon, authenticated WITH CHECK (private_auth.has_branch_access(location_id));

CREATE POLICY material_lab_cost_presets_read ON public.material_lab_cost_presets
FOR SELECT TO anon, authenticated USING (private_auth.has_tab('material-cost') OR private_auth.is_admin());
CREATE POLICY material_lab_cost_presets_write ON public.material_lab_cost_presets
FOR ALL TO anon, authenticated USING (private_auth.is_admin()) WITH CHECK (private_auth.is_admin());

CREATE OR REPLACE FUNCTION public.get_app_storage_credentials()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_result JSONB;
BEGIN
  IF NOT (private_auth.is_staff() OR private_auth.is_patient()) THEN
    RAISE EXCEPTION 'Authenticated access required' USING ERRCODE = '42501';
  END IF;
  SELECT jsonb_build_object(
    's3_url', settings.s3_url,
    's3_access_key', settings.s3_access_key,
    's3_secret_key', settings.s3_secret_key,
    's3_region', settings.s3_region,
    'storage_url', settings.storage_url,
    'storage_anon_key', settings.storage_anon_key,
    'storage_service_key', settings.storage_service_key,
    'storage_bucket', settings.storage_bucket,
    'updated_at', settings.updated_at
  ) INTO v_result
  FROM public.app_settings AS settings
  WHERE settings.id = 1;
  IF private_auth.is_patient() THEN
    v_result := v_result - ARRAY[
      's3_url', 's3_access_key', 's3_secret_key', 's3_region',
      'storage_service_key'
    ];
  ELSIF NOT (private_auth.has_tab('settings') OR private_auth.is_admin()) THEN
    v_result := v_result - 'storage_service_key';
  END IF;
  RETURN COALESCE(v_result, '{}'::JSONB);
END;
$$;

REVOKE ALL ON FUNCTION public.get_app_storage_credentials() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_app_storage_credentials() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.save_app_storage_settings(p_settings JSONB)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_allowed CONSTANT TEXT[] := ARRAY[
    'id', 's3_url', 's3_access_key', 's3_secret_key', 's3_region',
    'storage_url', 'storage_anon_key', 'storage_service_key', 'storage_bucket',
    'updated_at'
  ];
  v_key TEXT;
BEGIN
  PERFORM private_auth.require_staff();
  IF NOT private_auth.has_tab('settings') THEN
    RAISE EXCEPTION 'Settings permission required' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_settings) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid application settings payload';
  END IF;
  IF p_settings ? 'id' AND p_settings -> 'id' <> '1'::JSONB THEN
    RAISE EXCEPTION 'Invalid application settings payload';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_settings) AS key
    WHERE NOT (key = ANY (v_allowed))
  ) THEN
    RAISE EXCEPTION 'Unsupported application settings field';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_settings) AS key
    WHERE key <> 'id' AND jsonb_typeof(p_settings -> key) <> 'string'
  ) THEN
    RAISE EXCEPTION 'Invalid application settings payload';
  END IF;

  INSERT INTO public.app_settings (id)
  VALUES (1)
  ON CONFLICT (id) DO NOTHING;

  FOR v_key IN SELECT jsonb_object_keys(p_settings)
  LOOP
    IF v_key = 'id' THEN CONTINUE; END IF;
    EXECUTE format(
      'UPDATE public.app_settings SET %I = $1 WHERE id = 1',
      v_key
    ) USING p_settings ->> v_key;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.save_app_storage_settings(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_app_storage_settings(JSONB) TO anon, authenticated;

DO $$
DECLARE
  v_column RECORD;
  v_secret_columns CONSTANT TEXT[] := ARRAY[
    's3_access_key', 's3_secret_key', 'storage_anon_key', 'storage_service_key'
  ];
BEGIN
  EXECUTE 'REVOKE ALL ON public.app_settings FROM anon, authenticated, PUBLIC';
  EXECUTE 'REVOKE ALL (s3_access_key, s3_secret_key, storage_anon_key, storage_service_key) ON public.app_settings FROM anon, authenticated, PUBLIC';
  FOR v_column IN
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'app_settings'
      AND column_name <> ALL (v_secret_columns)
    ORDER BY ordinal_position
  LOOP
    EXECUTE format('GRANT SELECT (%I) ON public.app_settings TO anon, authenticated', v_column.column_name);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_and_get_staff_presence(
  p_session_id TEXT,
  p_user_id UUID,
  p_username TEXT,
  p_role TEXT,
  p_location_id UUID DEFAULT NULL,
  p_login_at TIMESTAMPTZ DEFAULT NOW(),
  p_seen_at TIMESTAMPTZ DEFAULT NOW(),
  p_cutoff_minutes INTEGER DEFAULT 60
)
RETURNS TABLE (
  session_id TEXT,
  user_id UUID,
  username TEXT,
  role TEXT,
  location_id UUID,
  location_name TEXT,
  display_name TEXT,
  email TEXT,
  phone TEXT,
  login_at TIMESTAMPTZ,
  last_seen TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_context JSONB := private_auth.request_context();
  v_actor UUID := private_auth.actor_id();
  v_user public.users%ROWTYPE;
  v_existing public.active_staff_sessions%ROWTYPE;
  v_role TEXT;
  v_location_id UUID;
  v_cutoff INTEGER := LEAST(GREATEST(COALESCE(p_cutoff_minutes, 60), 1), 180);
  v_can_monitor BOOLEAN := private_auth.is_admin() OR private_auth.has_tab('settings');
BEGIN
  PERFORM private_auth.require_staff();
  IF NULLIF(BTRIM(COALESCE(p_session_id, '')), '') IS NULL
    OR char_length(p_session_id) > 255 THEN
    RAISE EXCEPTION 'Invalid staff session identifier';
  END IF;
  IF v_context ->> 'kind' = 'staff' AND p_user_id IS DISTINCT FROM v_actor THEN
    RAISE EXCEPTION 'Staff presence identity does not match the authenticated session' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = COALESCE(v_actor, p_user_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Staff user was not found'; END IF;
  IF v_context ->> 'kind' = 'staff' THEN
    p_user_id := v_actor;
  END IF;
  v_role := CASE WHEN v_user.doctor_id IS NOT NULL THEN 'doctor' ELSE v_user.role::TEXT END;
  IF v_role NOT IN ('admin', 'normal', 'doctor') THEN v_role := 'normal'; END IF;
  v_location_id := COALESCE(p_location_id, v_user.location_id);
  IF v_location_id IS NOT NULL THEN
    PERFORM private_auth.require_branch_access(v_location_id);
  END IF;

  SELECT * INTO v_existing FROM public.active_staff_sessions
  WHERE active_staff_sessions.session_id = p_session_id;
  IF FOUND AND v_context ->> 'kind' = 'staff' AND v_existing.user_id <> v_actor THEN
    RAISE EXCEPTION 'Staff session identifier is already in use' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.active_staff_sessions (
    session_id, user_id, username_snapshot, role_snapshot, location_id,
    login_at, last_seen, created_at, updated_at
  ) VALUES (
    p_session_id, v_user.id, v_user.username, v_role, v_location_id,
    LEAST(COALESCE(p_login_at, NOW()), NOW()),
    LEAST(COALESCE(p_seen_at, NOW()), NOW()), NOW(), NOW()
  )
  ON CONFLICT (session_id) DO UPDATE SET
    user_id = EXCLUDED.user_id,
    username_snapshot = EXCLUDED.username_snapshot,
    role_snapshot = EXCLUDED.role_snapshot,
    location_id = EXCLUDED.location_id,
    login_at = CASE WHEN public.active_staff_sessions.login_at <= EXCLUDED.login_at
      THEN public.active_staff_sessions.login_at ELSE EXCLUDED.login_at END,
    last_seen = EXCLUDED.last_seen,
    updated_at = NOW();

  PERFORM public.cleanup_stale_active_staff_sessions(v_cutoff);

  RETURN QUERY
  WITH active_sessions AS (
    SELECT DISTINCT ON (ass.user_id)
      ass.session_id, ass.user_id, ass.username_snapshot, ass.role_snapshot,
      ass.location_id, ass.login_at, ass.last_seen
    FROM public.active_staff_sessions AS ass
    WHERE ass.last_seen >= NOW() - make_interval(mins => v_cutoff)
      AND (v_can_monitor OR ass.user_id = v_user.id)
    ORDER BY ass.user_id, ass.last_seen DESC
  )
  SELECT
    active_sessions.session_id::TEXT,
    active_sessions.user_id,
    COALESCE(u.username, active_sessions.username_snapshot)::TEXT,
    active_sessions.role_snapshot::TEXT,
    COALESCE(u.location_id, active_sessions.location_id),
    loc.name::TEXT,
    CASE WHEN active_sessions.role_snapshot = 'doctor'
      THEN COALESCE(d.name, u.username, active_sessions.username_snapshot)
      ELSE COALESCE(u.username, active_sessions.username_snapshot) END::TEXT,
    CASE WHEN active_sessions.role_snapshot = 'doctor' THEN d.email ELSE NULL END::TEXT,
    CASE WHEN active_sessions.role_snapshot = 'doctor' THEN d.phone ELSE NULL END::TEXT,
    active_sessions.login_at,
    active_sessions.last_seen
  FROM active_sessions
  LEFT JOIN public.users AS u ON u.id = active_sessions.user_id
  LEFT JOIN public.doctors AS d ON d.id = u.doctor_id
  LEFT JOIN public.locations AS loc ON loc.id = COALESCE(u.location_id, active_sessions.location_id)
  WHERE v_can_monitor = FALSE
    OR active_sessions.user_id = v_user.id
    OR private_auth.has_branch_access(active_sessions.location_id)
  ORDER BY active_sessions.last_seen DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.clear_active_staff_session_presence(p_session_id TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_existing public.active_staff_sessions%ROWTYPE;
BEGIN
  PERFORM private_auth.require_staff();
  SELECT * INTO v_existing FROM public.active_staff_sessions
  WHERE active_staff_sessions.session_id = p_session_id;
  IF FOUND AND private_auth.request_context() ->> 'kind' = 'staff'
    AND v_existing.user_id <> private_auth.actor_id() THEN
    RAISE EXCEPTION 'Permission denied' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.active_staff_sessions WHERE session_id = p_session_id;
  PERFORM public.cleanup_stale_active_staff_sessions(60);
END;
$$;

REVOKE ALL ON FUNCTION public.update_and_get_staff_presence(TEXT, UUID, TEXT, TEXT, UUID, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.clear_active_staff_session_presence(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.upsert_active_staff_session_presence(TEXT, UUID, TEXT, TEXT, UUID, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cleanup_stale_active_staff_sessions(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_and_get_staff_presence(TEXT, UUID, TEXT, TEXT, UUID, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_active_staff_session_presence(TEXT) TO anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.active_staff_sessions FROM anon, authenticated;

DO $$
BEGIN
  IF to_regclass('public.active_staff_presence_view') IS NOT NULL THEN
    EXECUTE 'ALTER VIEW public.active_staff_presence_view SET (security_invoker = true)';
  END IF;
END;
$$;

DO $$
BEGIN
  IF to_regprocedure('public.complete_appointment_with_clinical_fee(uuid,boolean)') IS NOT NULL
    AND to_regprocedure('public.complete_appointment_with_clinical_fee_legacy(uuid,boolean)') IS NULL THEN
    ALTER FUNCTION public.complete_appointment_with_clinical_fee(UUID, BOOLEAN)
      RENAME TO complete_appointment_with_clinical_fee_legacy;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_appointment_with_clinical_fee(
  p_appointment_id UUID,
  p_skip_clinical_fee BOOLEAN DEFAULT FALSE
)
RETURNS TABLE (
  appointment_id UUID,
  fee_status VARCHAR,
  fee_amount DECIMAL,
  patient_category VARCHAR,
  new_balance DECIMAL
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_location_id UUID;
BEGIN
  PERFORM private_auth.require_staff();
  SELECT appointment.location_id INTO v_location_id
  FROM public.appointments AS appointment WHERE appointment.id = p_appointment_id;
  IF v_location_id IS NULL THEN RAISE EXCEPTION 'Appointment not found'; END IF;
  PERFORM private_auth.require_branch_access(v_location_id);
  RETURN QUERY SELECT * FROM public.complete_appointment_with_clinical_fee_legacy(
    p_appointment_id, p_skip_clinical_fee
  );
END;
$$;

REVOKE ALL ON FUNCTION public.complete_appointment_with_clinical_fee_legacy(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_appointment_with_clinical_fee(UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.complete_appointment_with_clinical_fee(UUID, BOOLEAN) TO anon, authenticated;

GRANT SELECT ON public.patient_branch_links, public.staff_branch_assignments TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.patient_branch_links, public.staff_branch_assignments TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.patient_directory_summaries(p_location_id UUID, p_patient_ids UUID[])
RETURNS TABLE(patient_id UUID, last_visit DATE, next_appointment JSONB, treatments JSONB, doctor_names TEXT[])
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  WITH requested AS (
    SELECT DISTINCT unnest(p_patient_ids) AS id
  ),
  allowed AS (
    SELECT patient.id
    FROM public.patients AS patient
    JOIN requested ON requested.id = patient.id
  )
  SELECT
    allowed.id AS patient_id,
    (
      SELECT MAX(appointment.date)
      FROM public.appointments AS appointment
      WHERE appointment.patient_id = allowed.id
        AND (p_location_id IS NULL OR appointment.location_id = p_location_id)
    ) AS last_visit,
    (
      SELECT jsonb_build_object(
        'id', appointment.id,
        'date', appointment.date,
        'time', appointment.time,
        'status', appointment.status
      )
      FROM public.appointments AS appointment
      WHERE appointment.patient_id = allowed.id
        AND (p_location_id IS NULL OR appointment.location_id = p_location_id)
        AND appointment.status = 'Scheduled'
        AND (appointment.date > CURRENT_DATE
          OR (appointment.date = CURRENT_DATE AND appointment.time >= LOCALTIME))
      ORDER BY appointment.date, appointment.time, appointment.id
      LIMIT 1
    ) AS next_appointment,
    COALESCE((
      SELECT jsonb_agg(to_jsonb(preview) ORDER BY preview.date DESC NULLS LAST, preview.id DESC)
      FROM (
        SELECT treatment.id,
               treatment.date,
               treatment.description,
               treatment.doctor_id,
               doctor.name AS doctor_name
        FROM public.treatments AS treatment
        LEFT JOIN public.doctors AS doctor ON doctor.id = treatment.doctor_id
        WHERE treatment.patient_id = allowed.id
          AND (p_location_id IS NULL OR treatment.location_id = p_location_id)
        ORDER BY treatment.date DESC NULLS LAST, treatment.id DESC
        LIMIT 4
      ) AS preview
    ), '[]'::jsonb) AS treatments,
    COALESCE((
      SELECT array_agg(DISTINCT doctor.name ORDER BY doctor.name)
      FROM public.treatments AS treatment
      JOIN public.doctors AS doctor ON doctor.id = treatment.doctor_id
      WHERE treatment.patient_id = allowed.id
        AND (p_location_id IS NULL OR treatment.location_id = p_location_id)
        AND NULLIF(BTRIM(doctor.name), '') IS NOT NULL
    ), ARRAY[]::TEXT[]) AS doctor_names
  FROM allowed;
$$;

CREATE OR REPLACE FUNCTION public.guard_payment_treatment_references()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_link_count INTEGER := 0;
  v_distinct_link_count INTEGER := 0;
  v_locked_count INTEGER := 0;
BEGIN
  SELECT COUNT(*), COUNT(DISTINCT linked_id)
  INTO v_link_count, v_distinct_link_count
  FROM unnest(COALESCE(NEW.treatment_ids, ARRAY[]::UUID[])) AS linked_id;

  IF v_link_count <> v_distinct_link_count THEN
    RAISE EXCEPTION 'Payment contains duplicate treatment references' USING ERRCODE = '22023';
  END IF;

  SELECT COUNT(*)
  INTO v_locked_count
  FROM (
    SELECT treatment.id
    FROM public.treatments AS treatment
    WHERE treatment.id = ANY(COALESCE(NEW.treatment_ids, ARRAY[]::UUID[]))
      AND treatment.patient_id = NEW.patient_id
    ORDER BY treatment.id
    FOR KEY SHARE
  ) AS locked_treatments;

  IF v_locked_count <> v_link_count THEN
    RAISE EXCEPTION 'Payment contains an invalid treatment reference' USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_patient_atomic(p_patient_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_patient public.patients%ROWTYPE;
  v_preserved_appointments INTEGER := 0;
BEGIN
  IF NOT private_auth.is_admin() THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
  END IF;
  IF p_patient_id IS NULL THEN
    RAISE EXCEPTION 'Patient ID is required';
  END IF;

  SELECT * INTO v_patient FROM public.patients WHERE patients.id = p_patient_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Patient not found';
  END IF;

  UPDATE public.appointments
  SET guest_name = COALESCE(NULLIF(BTRIM(guest_name), ''), COALESCE(NULLIF(BTRIM(v_patient.name), ''), 'Unknown Patient')),
      guest_phone = COALESCE(NULLIF(BTRIM(guest_phone), ''), COALESCE(NULLIF(BTRIM(v_patient.phone), ''), 'N/A'))
  WHERE patient_id = p_patient_id;
  GET DIAGNOSTICS v_preserved_appointments = ROW_COUNT;

  DELETE FROM public.patient_auth WHERE patient_id = p_patient_id;
  DELETE FROM public.payments WHERE patient_id = p_patient_id;
  DELETE FROM public.medicine_sales WHERE patient_id = p_patient_id;
  DELETE FROM public.loyalty_transactions WHERE patient_id = p_patient_id;
  DELETE FROM public.treatments WHERE patient_id = p_patient_id;
  DELETE FROM public.conversations WHERE patient_id = p_patient_id;
  DELETE FROM public.patients WHERE id = p_patient_id;

  RETURN jsonb_build_object(
    'status', 'success',
    'patient_id', p_patient_id,
    'preserved_appointments', v_preserved_appointments
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.record_treatment_atomic(
  p_location_id UUID,
  p_patient_id UUID,
  p_doctor_id UUID,
  p_treatment_type_id UUID,
  p_teeth INTEGER[],
  p_description TEXT,
  p_cost NUMERIC,
  p_standard_cost NUMERIC,
  p_discount_amount NUMERIC,
  p_pricing_note TEXT,
  p_medications JSONB,
  p_treatment_date DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_patient public.patients%ROWTYPE;
  v_treatment public.treatments%ROWTYPE;
  v_rule public.loyalty_rules%ROWTYPE;
  v_medication RECORD;
  v_sale_result JSONB;
  v_sales JSONB := '[]'::JSONB;
  v_earned_points INTEGER := 0;
  v_new_balance NUMERIC(12,2);
  v_appointment_id UUID;
  v_completed_ids JSONB := '[]'::JSONB;
  v_doctor_name TEXT;
BEGIN
  PERFORM private_auth.require_branch_access(p_location_id);
  IF p_location_id IS NULL OR p_patient_id IS NULL THEN
    RAISE EXCEPTION 'Location and patient are required';
  END IF;
  IF p_cost IS NULL OR p_cost < 0 THEN
    RAISE EXCEPTION 'Treatment cost must be at least 0';
  END IF;
  IF COALESCE(p_standard_cost, p_cost) < 0 OR COALESCE(p_discount_amount, 0) < 0 THEN
    RAISE EXCEPTION 'Treatment pricing values must be at least 0';
  END IF;
  IF p_pricing_note IS NOT NULL AND p_pricing_note NOT IN ('FOC', 'DISCOUNT') THEN
    RAISE EXCEPTION 'Invalid treatment pricing note';
  END IF;
  IF jsonb_typeof(COALESCE(p_medications, '[]'::JSONB)) <> 'array' THEN
    RAISE EXCEPTION 'Medications must be a JSON array';
  END IF;

  SELECT * INTO v_patient FROM public.patients WHERE patients.id = p_patient_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Patient not found';
  END IF;

  INSERT INTO public.treatments (
    location_id, patient_id, doctor_id, treatment_type_id, teeth, description,
    cost, standard_cost, discount_amount, pricing_note, doctor_earnings, date
  ) VALUES (
    p_location_id, p_patient_id, p_doctor_id, p_treatment_type_id,
    COALESCE(p_teeth, '{}'::INTEGER[]), p_description, p_cost,
    COALESCE(p_standard_cost, p_cost), COALESCE(p_discount_amount, 0),
    p_pricing_note, 0, COALESCE(p_treatment_date, CURRENT_DATE)
  ) RETURNING * INTO v_treatment;

  FOR v_medication IN
    SELECT item.id::UUID AS id, SUM(item.qty) AS qty
    FROM jsonb_to_recordset(COALESCE(p_medications, '[]'::JSONB)) AS item(id TEXT, qty NUMERIC)
    GROUP BY item.id
    ORDER BY item.id::UUID
  LOOP
    IF v_medication.qty IS NULL OR v_medication.qty <= 0 THEN
      RAISE EXCEPTION 'Medicine quantity must be greater than 0';
    END IF;
    v_sale_result := public.sell_medicine_atomic(
      p_location_id, p_patient_id, v_medication.id, v_medication.qty,
      v_treatment.id, COALESCE(p_treatment_date, CURRENT_DATE)
    );
    v_sales := v_sales || jsonb_build_array(v_sale_result -> 'sale');
  END LOOP;

  SELECT * INTO v_rule FROM public.loyalty_rules
  WHERE location_id = p_location_id AND event_type = 'TREATMENT' AND active = TRUE
  ORDER BY name, id LIMIT 1;

  IF p_cost >= COALESCE(v_rule.min_amount, 0) THEN
    v_earned_points := FLOOR(p_cost * COALESCE(v_rule.points_per_unit, 0.001));
  END IF;

  UPDATE public.patients
  SET balance = COALESCE(balance, 0) + p_cost,
      loyalty_points = COALESCE(loyalty_points, 0) + v_earned_points
  WHERE patients.id = p_patient_id
  RETURNING balance INTO v_new_balance;

  IF v_earned_points > 0 THEN
    INSERT INTO public.loyalty_transactions (patient_id, location_id, points, type, description)
    VALUES (p_patient_id, p_location_id, v_earned_points, 'EARNED',
      FORMAT('Earned from treatment: %s', COALESCE(p_description, 'Treatment')));
  END IF;

  SELECT id INTO v_appointment_id FROM public.appointments
  WHERE location_id = p_location_id AND patient_id = p_patient_id
    AND date = COALESCE(p_treatment_date, CURRENT_DATE) AND status = 'Scheduled'
    AND (p_doctor_id IS NULL OR doctor_id = p_doctor_id)
  ORDER BY time, id LIMIT 1 FOR UPDATE;

  IF v_appointment_id IS NULL AND p_doctor_id IS NOT NULL THEN
    SELECT id INTO v_appointment_id FROM public.appointments
    WHERE location_id = p_location_id AND patient_id = p_patient_id
      AND date = COALESCE(p_treatment_date, CURRENT_DATE) AND status = 'Scheduled'
    ORDER BY time, id LIMIT 1 FOR UPDATE;
  END IF;

  IF v_appointment_id IS NOT NULL THEN
    UPDATE public.appointments
    SET status = 'Completed', clinical_fee_status = 'NOT_APPLICABLE',
        clinical_fee_amount = 0, clinical_fee_patient_category = NULL,
        clinical_fee_applied_at = NULL
    WHERE id = v_appointment_id;
    v_completed_ids := jsonb_build_array(v_appointment_id);
  END IF;

  IF p_doctor_id IS NOT NULL THEN
    SELECT name INTO v_doctor_name FROM public.doctors WHERE id = p_doctor_id;
  END IF;

  RETURN jsonb_build_object(
    'status', 'success', 'new_balance', v_new_balance,
    'completed_appointment_ids', v_completed_ids,
    'medication_sales', v_sales,
    'record', to_jsonb(v_treatment) || jsonb_build_object('doctor_name', v_doctor_name)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.sell_medicine_atomic(
  p_location_id UUID,
  p_patient_id UUID,
  p_medicine_id UUID,
  p_quantity NUMERIC,
  p_treatment_id UUID,
  p_sale_date DATE,
  p_final_total NUMERIC
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_patient public.patients%ROWTYPE;
  v_medicine public.medicines%ROWTYPE;
  v_sale public.medicine_sales%ROWTYPE;
  v_rule public.loyalty_rules%ROWTYPE;
  v_standard_total NUMERIC(12,2);
  v_total NUMERIC(12,2);
  v_discount NUMERIC(12,2);
  v_pricing_note TEXT;
  v_earned_points INTEGER := 0;
  v_new_stock NUMERIC(12,2);
  v_new_balance NUMERIC(12,2);
BEGIN
  PERFORM private_auth.require_branch_access(p_location_id);
  IF p_location_id IS NULL OR p_patient_id IS NULL OR p_medicine_id IS NULL THEN
    RAISE EXCEPTION 'Location, patient, and medicine are required';
  END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Quantity must be greater than 0';
  END IF;

  SELECT * INTO v_patient FROM public.patients WHERE patients.id = p_patient_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Patient not found'; END IF;

  SELECT * INTO v_medicine FROM public.medicines
  WHERE id = p_medicine_id AND location_id = p_location_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Medicine not found in this location'; END IF;
  IF COALESCE(v_medicine.stock, 0) < p_quantity THEN
    RAISE EXCEPTION 'Insufficient stock for %. Available: % %',
      v_medicine.name, COALESCE(v_medicine.stock, 0), COALESCE(v_medicine.unit, '');
  END IF;

  IF p_treatment_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.treatments
    WHERE id = p_treatment_id AND patient_id = p_patient_id
  ) THEN
    RAISE EXCEPTION 'Treatment not found for this patient';
  END IF;

  v_standard_total := ROUND(COALESCE(v_medicine.price, 0) * p_quantity, 2);
  v_total := ROUND(COALESCE(p_final_total, v_standard_total), 2);
  IF v_total < 0 OR v_total > v_standard_total THEN
    RAISE EXCEPTION 'Final medicine charge must be between 0 and the standard total of %', v_standard_total;
  END IF;
  v_discount := ROUND(v_standard_total - v_total, 2);
  v_pricing_note := CASE WHEN v_discount <= 0 THEN NULL WHEN v_total = 0 THEN 'FOC' ELSE 'DISCOUNT' END;

  SELECT * INTO v_rule FROM public.loyalty_rules
  WHERE location_id = p_location_id AND event_type = 'PURCHASE' AND active = TRUE
  ORDER BY name, id LIMIT 1;
  IF v_total >= COALESCE(v_rule.min_amount, 0) THEN
    v_earned_points := FLOOR(v_total * COALESCE(v_rule.points_per_unit, 0.001));
  END IF;

  UPDATE public.medicines SET stock = stock - p_quantity, updated_at = NOW()
  WHERE id = p_medicine_id RETURNING stock INTO v_new_stock;

  INSERT INTO public.medicine_sales (
    location_id, patient_id, medicine_id, quantity, unit_price, total_price,
    standard_total, discount_amount, pricing_note, date, treatment_id, loyalty_points_earned
  ) VALUES (
    p_location_id, p_patient_id, p_medicine_id, p_quantity, COALESCE(v_medicine.price, 0), v_total,
    v_standard_total, v_discount, v_pricing_note, COALESCE(p_sale_date, CURRENT_DATE), p_treatment_id, v_earned_points
  ) RETURNING * INTO v_sale;

  UPDATE public.patients
  SET balance = COALESCE(balance, 0) + v_total,
      loyalty_points = COALESCE(loyalty_points, 0) + v_earned_points
  WHERE patients.id = p_patient_id RETURNING balance INTO v_new_balance;

  IF v_earned_points > 0 THEN
    INSERT INTO public.loyalty_transactions (patient_id, location_id, points, type, description)
    VALUES (p_patient_id, p_location_id, v_earned_points, 'EARNED',
      FORMAT('Earned from medicine purchase: %s (Qty: %s)', v_medicine.name, p_quantity));
  END IF;

  RETURN jsonb_build_object(
    'sale', to_jsonb(v_sale) || jsonb_build_object(
      'patient_name', v_patient.name, 'medicine_name', v_medicine.name, 'medicine_unit', v_medicine.unit
    ),
    'new_stock', v_new_stock, 'new_balance', v_new_balance
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.undo_treatment_atomic(p_treatment_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_treatment public.treatments%ROWTYPE;
  v_patient public.patients%ROWTYPE;
  v_stock RECORD;
  v_sale_ids JSONB := '[]'::JSONB;
  v_restocked JSONB := '[]'::JSONB;
  v_medicine_total NUMERIC(12,2) := 0;
  v_total_reversal NUMERIC(12,2) := 0;
  v_medicine_points INTEGER := 0;
  v_total_points INTEGER := 0;
  v_new_balance NUMERIC(12,2);
  v_new_points INTEGER;
  v_new_stock NUMERIC(12,2);
  v_reversal public.loyalty_transactions%ROWTYPE;
BEGIN
  IF p_treatment_id IS NULL THEN RAISE EXCEPTION 'Treatment ID is required'; END IF;
  SELECT * INTO v_treatment FROM public.treatments WHERE id = p_treatment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Treatment not found'; END IF;
  PERFORM private_auth.require_branch_access(v_treatment.location_id);

  SELECT * INTO v_patient FROM public.patients WHERE id = v_treatment.patient_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Treatment patient was not found'; END IF;

  SELECT * INTO v_treatment FROM public.treatments
  WHERE id = p_treatment_id AND patient_id = v_patient.id AND location_id = v_treatment.location_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Treatment changed while undo was starting; retry'; END IF;
  IF v_treatment.loyalty_points_earned IS NULL THEN
    RAISE EXCEPTION 'This legacy treatment has no exact loyalty snapshot and cannot be safely undone automatically';
  END IF;

  PERFORM 1 FROM public.medicine_sales AS sale WHERE sale.treatment_id = p_treatment_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.medicine_sales AS sale
    WHERE sale.treatment_id = p_treatment_id AND sale.loyalty_points_earned IS NULL
  ) THEN
    RAISE EXCEPTION 'A linked legacy medicine sale has no exact loyalty snapshot and cannot be safely undone automatically';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.payments AS payment
    WHERE payment.patient_id = v_patient.id AND (
      p_treatment_id = ANY(COALESCE(payment.treatment_ids, '{}'::UUID[]))
      OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(payment.receipt_snapshot -> 'treatments') = 'array'
            THEN payment.receipt_snapshot -> 'treatments' ELSE '[]'::JSONB END
        ) AS item WHERE item ->> 'id' = p_treatment_id::TEXT
      )
      OR EXISTS (
        SELECT 1 FROM public.medicine_sales AS sale
        JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(payment.receipt_snapshot -> 'medicines') = 'array'
            THEN payment.receipt_snapshot -> 'medicines' ELSE '[]'::JSONB END
        ) AS item ON item ->> 'id' = sale.id::TEXT
        WHERE sale.treatment_id = p_treatment_id
      )
    )
  ) OR EXISTS (
    SELECT 1 FROM public.doctor_commission_entries WHERE treatment_id = p_treatment_id
  ) THEN
    RAISE EXCEPTION 'Paid or reconciled treatments cannot be undone; correct the payment first';
  END IF;

  SELECT COALESCE(SUM(sale.total_price), 0), COALESCE(SUM(sale.loyalty_points_earned), 0),
         COALESCE(jsonb_agg(to_jsonb(sale.id) ORDER BY sale.id), '[]'::JSONB)
  INTO v_medicine_total, v_medicine_points, v_sale_ids
  FROM public.medicine_sales AS sale WHERE sale.treatment_id = p_treatment_id;

  v_total_reversal := ROUND(COALESCE(v_treatment.cost, 0) + v_medicine_total, 2);
  v_total_points := COALESCE(v_treatment.loyalty_points_earned, 0) + v_medicine_points;
  IF COALESCE(v_patient.balance, 0) + 0.005 < v_total_reversal THEN
    RAISE EXCEPTION 'Patient balance is lower than this treatment total; correct linked financial activity before undo';
  END IF;
  IF COALESCE(v_patient.loyalty_points, 0) < v_total_points THEN
    RAISE EXCEPTION 'Patient has already used loyalty points earned by this treatment; correct loyalty activity before undo';
  END IF;

  FOR v_stock IN
    SELECT sale.medicine_id, SUM(sale.quantity) AS quantity
    FROM public.medicine_sales AS sale WHERE sale.treatment_id = p_treatment_id
    GROUP BY sale.medicine_id ORDER BY sale.medicine_id
  LOOP
    PERFORM 1 FROM public.medicines AS medicine
    WHERE medicine.id = v_stock.medicine_id AND medicine.location_id = v_treatment.location_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Linked medicine was not found in the treatment location'; END IF;
    UPDATE public.medicines SET stock = COALESCE(stock, 0) + v_stock.quantity, updated_at = NOW()
    WHERE id = v_stock.medicine_id RETURNING stock INTO v_new_stock;
    v_restocked := v_restocked || jsonb_build_array(jsonb_build_object(
      'medicine_id', v_stock.medicine_id, 'quantity_added', v_stock.quantity, 'new_stock', v_new_stock
    ));
  END LOOP;

  UPDATE public.patients
  SET balance = ROUND((COALESCE(balance, 0) - v_total_reversal)::NUMERIC, 2),
      loyalty_points = COALESCE(loyalty_points, 0) - v_total_points
  WHERE id = v_patient.id RETURNING balance, loyalty_points INTO v_new_balance, v_new_points;

  IF v_total_points > 0 THEN
    INSERT INTO public.loyalty_transactions (patient_id, location_id, points, type, description)
    VALUES (v_patient.id, v_treatment.location_id, -v_total_points, 'REVERSED',
      FORMAT('Reversed after undoing treatment: %s', COALESCE(v_treatment.description, 'Treatment')))
    RETURNING * INTO v_reversal;
  END IF;

  DELETE FROM public.medicine_sales WHERE treatment_id = p_treatment_id;
  DELETE FROM public.treatments WHERE id = p_treatment_id;

  RETURN jsonb_build_object(
    'status', 'success', 'treatment_id', p_treatment_id, 'patient_id', v_patient.id,
    'new_balance', v_new_balance, 'new_points', v_new_points, 'reversed_points', v_total_points,
    'reversed_medicine_sale_ids', v_sale_ids, 'restocked_medicines', v_restocked,
    'loyalty_reversal', CASE WHEN v_total_points > 0 THEN to_jsonb(v_reversal) ELSE NULL END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.undo_medicine_sale_atomic(p_medicine_sale_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_sale public.medicine_sales%ROWTYPE;
  v_patient public.patients%ROWTYPE;
  v_medicine public.medicines%ROWTYPE;
  v_new_balance NUMERIC(12,2);
  v_new_points INTEGER;
  v_new_stock NUMERIC(12,2);
  v_reversed_points INTEGER;
  v_reversal public.loyalty_transactions%ROWTYPE;
BEGIN
  IF p_medicine_sale_id IS NULL THEN RAISE EXCEPTION 'Medicine sale ID is required'; END IF;
  SELECT * INTO v_sale FROM public.medicine_sales WHERE id = p_medicine_sale_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Medicine record not found'; END IF;
  PERFORM private_auth.require_branch_access(v_sale.location_id);

  SELECT * INTO v_patient FROM public.patients WHERE id = v_sale.patient_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Medicine record patient was not found'; END IF;
  SELECT * INTO v_sale FROM public.medicine_sales
  WHERE id = p_medicine_sale_id AND patient_id = v_patient.id AND location_id = v_sale.location_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Medicine record changed while undo was starting; retry'; END IF;
  IF v_sale.loyalty_points_earned IS NULL THEN
    RAISE EXCEPTION 'This legacy medicine record has no exact loyalty snapshot and cannot be safely undone automatically';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.payments AS payment WHERE payment.patient_id = v_patient.id AND (
      EXISTS (
        SELECT 1 FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(payment.receipt_snapshot -> 'medicines') = 'array'
            THEN payment.receipt_snapshot -> 'medicines' ELSE '[]'::JSONB END
        ) AS item WHERE item ->> 'id' = p_medicine_sale_id::TEXT
      )
      OR (v_sale.treatment_id IS NOT NULL AND (
        v_sale.treatment_id = ANY(COALESCE(payment.treatment_ids, '{}'::UUID[]))
        OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(payment.receipt_snapshot -> 'treatments') = 'array'
              THEN payment.receipt_snapshot -> 'treatments' ELSE '[]'::JSONB END
          ) AS item WHERE item ->> 'id' = v_sale.treatment_id::TEXT
        )
      ))
    )
  ) THEN
    RAISE EXCEPTION 'Paid or receipted medicine records cannot be undone; correct the payment first';
  END IF;

  IF COALESCE(v_patient.balance, 0) + 0.005 < COALESCE(v_sale.total_price, 0) THEN
    RAISE EXCEPTION 'Patient balance is lower than this medicine charge; correct linked financial activity before undo';
  END IF;
  v_reversed_points := COALESCE(v_sale.loyalty_points_earned, 0);
  IF COALESCE(v_patient.loyalty_points, 0) < v_reversed_points THEN
    RAISE EXCEPTION 'Patient has already used loyalty points earned by this medicine record; correct loyalty activity before undo';
  END IF;

  SELECT * INTO v_medicine FROM public.medicines
  WHERE id = v_sale.medicine_id AND location_id = v_sale.location_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventory item was not found in the medicine record location'; END IF;
  UPDATE public.medicines SET stock = COALESCE(stock, 0) + v_sale.quantity, updated_at = NOW()
  WHERE id = v_sale.medicine_id RETURNING stock INTO v_new_stock;

  UPDATE public.patients
  SET balance = ROUND((COALESCE(balance, 0) - COALESCE(v_sale.total_price, 0))::NUMERIC, 2),
      loyalty_points = COALESCE(loyalty_points, 0) - v_reversed_points
  WHERE id = v_sale.patient_id RETURNING balance, loyalty_points INTO v_new_balance, v_new_points;

  IF v_reversed_points > 0 THEN
    INSERT INTO public.loyalty_transactions (patient_id, location_id, points, type, description)
    VALUES (v_sale.patient_id, v_sale.location_id, -v_reversed_points, 'REVERSED',
      FORMAT('Reversed after undoing medicine record: %s (Qty: %s)', v_medicine.name, v_sale.quantity))
    RETURNING * INTO v_reversal;
  END IF;

  DELETE FROM public.medicine_sales WHERE id = p_medicine_sale_id;
  RETURN jsonb_build_object(
    'status', 'success', 'medicine_sale_id', p_medicine_sale_id, 'medicine_id', v_sale.medicine_id,
    'quantity_restocked', v_sale.quantity, 'new_stock', v_new_stock,
    'new_balance', v_new_balance, 'new_points', v_new_points,
    'reversed_points', v_reversed_points,
    'loyalty_reversal', CASE WHEN v_reversed_points > 0 THEN to_jsonb(v_reversal) ELSE NULL END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.guard_payment_treatment_references() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.undo_treatment_atomic(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.undo_medicine_sale_atomic(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.undo_treatment_atomic(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.undo_medicine_sale_atomic(UUID) TO anon, authenticated;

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

CREATE OR REPLACE FUNCTION public.finalize_payment_receipt(
  p_payment_id UUID,
  p_receipt_snapshot JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_payment public.payments%ROWTYPE;
BEGIN
  PERFORM private_auth.require_staff();
  IF jsonb_typeof(p_receipt_snapshot) <> 'object' THEN
    RAISE EXCEPTION 'Receipt snapshot must be a JSON object';
  END IF;
  IF octet_length(p_receipt_snapshot::TEXT) > 1000000 THEN
    RAISE EXCEPTION 'Receipt snapshot is too large';
  END IF;

  SELECT * INTO v_payment FROM public.payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found'; END IF;
  PERFORM private_auth.require_branch_access(v_payment.location_id);

  UPDATE public.payments
  SET receipt_snapshot = p_receipt_snapshot
  WHERE id = v_payment.id
  RETURNING receipt_snapshot INTO p_receipt_snapshot;
  RETURN p_receipt_snapshot;
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_payment_receipt(UUID, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.finalize_payment_receipt(UUID, JSONB) TO anon, authenticated;

DROP FUNCTION IF EXISTS public.process_patient_payment(UUID, NUMERIC, TEXT, UUID[], DATE, JSONB, TEXT, UUID, TEXT);
DROP FUNCTION IF EXISTS public.process_patient_payment(UUID, NUMERIC, TEXT, UUID[], DATE, UUID, TEXT);
DROP FUNCTION IF EXISTS public.process_patient_split_payment(UUID, NUMERIC, JSONB, UUID[], DATE, JSONB, TEXT, UUID, TEXT);

CREATE OR REPLACE FUNCTION public.process_patient_payment(
  p_patient_id UUID,
  p_amount NUMERIC,
  p_payment_method TEXT,
  p_treatment_ids UUID[] DEFAULT '{}'::UUID[],
  p_payment_date DATE DEFAULT CURRENT_DATE,
  p_receipt_snapshot JSONB DEFAULT NULL,
  p_submission_key TEXT DEFAULT NULL,
  p_created_by_user_id UUID DEFAULT NULL,
  p_created_by_user_name TEXT DEFAULT NULL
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
  v_location_id UUID;
BEGIN
  SELECT patient.location_id INTO v_location_id FROM public.patients AS patient WHERE patient.id = p_patient_id;
  IF v_location_id IS NULL THEN RAISE EXCEPTION 'Patient not found'; END IF;
  RETURN QUERY SELECT * FROM public.process_patient_payment_v2(
    v_location_id, p_patient_id, p_amount, p_payment_method, p_treatment_ids,
    p_payment_date, p_receipt_snapshot, p_submission_key,
    p_created_by_user_id, p_created_by_user_name
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.process_patient_payment(
  p_patient_id UUID,
  p_amount NUMERIC,
  p_payment_method TEXT,
  p_treatment_ids UUID[] DEFAULT '{}'::UUID[],
  p_payment_date DATE DEFAULT CURRENT_DATE,
  p_created_by_user_id UUID DEFAULT NULL,
  p_created_by_user_name TEXT DEFAULT NULL
)
RETURNS TABLE(
  id UUID, location_id UUID, patient_id UUID, patient_name TEXT, amount NUMERIC,
  original_amount NUMERIC, cleared_amount NUMERIC, remaining_balance NUMERIC,
  payment_method VARCHAR, payment_status VARCHAR, treatment_ids UUID[],
  receipt_number VARCHAR, payment_date DATE, created_by_user_id UUID,
  created_by_user_name VARCHAR, created_at TIMESTAMPTZ,
  service_location_id UUID, service_scope TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_location_id UUID;
BEGIN
  SELECT patient.location_id INTO v_location_id FROM public.patients AS patient WHERE patient.id = p_patient_id;
  IF v_location_id IS NULL THEN RAISE EXCEPTION 'Patient not found'; END IF;
  RETURN QUERY
  SELECT result.id, result.location_id, result.patient_id, result.patient_name,
         result.amount, result.original_amount, result.cleared_amount,
         result.remaining_balance, result.payment_method, result.payment_status,
         result.treatment_ids, result.receipt_number, result.payment_date,
         result.created_by_user_id, result.created_by_user_name, result.created_at,
         result.service_location_id, result.service_scope
  FROM public.process_patient_payment_v2(
    v_location_id, p_patient_id, p_amount, p_payment_method, p_treatment_ids,
    p_payment_date, NULL, NULL, p_created_by_user_id, p_created_by_user_name
  ) AS result;
END;
$$;

CREATE OR REPLACE FUNCTION public.process_patient_split_payment(
  p_patient_id UUID,
  p_amount NUMERIC,
  p_allocations JSONB,
  p_treatment_ids UUID[] DEFAULT '{}'::UUID[],
  p_payment_date DATE DEFAULT CURRENT_DATE,
  p_receipt_snapshot JSONB DEFAULT NULL,
  p_submission_key TEXT DEFAULT NULL,
  p_created_by_user_id UUID DEFAULT NULL,
  p_created_by_user_name TEXT DEFAULT NULL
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
  v_location_id UUID;
BEGIN
  SELECT patient.location_id INTO v_location_id FROM public.patients AS patient WHERE patient.id = p_patient_id;
  IF v_location_id IS NULL THEN RAISE EXCEPTION 'Patient not found'; END IF;
  RETURN QUERY SELECT * FROM public.process_patient_split_payment_v2(
    v_location_id, p_patient_id, p_amount, p_allocations, p_treatment_ids,
    p_payment_date, p_receipt_snapshot, p_submission_key,
    p_created_by_user_id, p_created_by_user_name
  );
END;
$$;

REVOKE ALL ON FUNCTION public.process_patient_payment(UUID, NUMERIC, TEXT, UUID[], DATE, JSONB, TEXT, UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.process_patient_payment(UUID, NUMERIC, TEXT, UUID[], DATE, UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.process_patient_split_payment(UUID, NUMERIC, JSONB, UUID[], DATE, JSONB, TEXT, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_patient_payment(UUID, NUMERIC, TEXT, UUID[], DATE, JSONB, TEXT, UUID, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_patient_payment(UUID, NUMERIC, TEXT, UUID[], DATE, UUID, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_patient_split_payment(UUID, NUMERIC, JSONB, UUID[], DATE, JSONB, TEXT, UUID, TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.process_patient_payment_with_mls_v2(
  p_location_id UUID,
  p_patient_id UUID,
  p_amount NUMERIC,
  p_payment_method TEXT,
  p_treatment_ids UUID[],
  p_payment_date DATE,
  p_receipt_snapshot JSONB,
  p_submission_key TEXT,
  p_created_by_user_id UUID,
  p_created_by_user_name TEXT,
  p_mls_items JSONB,
  p_session_token TEXT,
  p_request_token UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_result JSONB;
BEGIN
  SELECT to_jsonb(result) INTO v_result
  FROM public.process_patient_payment_v2(
    p_location_id, p_patient_id, p_amount, p_payment_method, p_treatment_ids,
    p_payment_date, p_receipt_snapshot, p_submission_key,
    p_created_by_user_id, p_created_by_user_name
  ) AS result LIMIT 1;
  IF v_result IS NULL THEN RAISE EXCEPTION 'Payment was not recorded.'; END IF;
  PERFORM public.replace_payment_costs(
    (v_result ->> 'id')::UUID, p_mls_items, p_created_by_user_id,
    p_session_token, p_request_token
  );
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.process_patient_split_payment_with_mls_v2(
  p_location_id UUID,
  p_patient_id UUID,
  p_amount NUMERIC,
  p_allocations JSONB,
  p_treatment_ids UUID[],
  p_payment_date DATE,
  p_receipt_snapshot JSONB,
  p_submission_key TEXT,
  p_created_by_user_id UUID,
  p_created_by_user_name TEXT,
  p_mls_items JSONB,
  p_session_token TEXT,
  p_request_token UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_result JSONB;
BEGIN
  SELECT to_jsonb(result) INTO v_result
  FROM public.process_patient_split_payment_v2(
    p_location_id, p_patient_id, p_amount, p_allocations, p_treatment_ids,
    p_payment_date, p_receipt_snapshot, p_submission_key,
    p_created_by_user_id, p_created_by_user_name
  ) AS result LIMIT 1;
  IF v_result IS NULL THEN RAISE EXCEPTION 'Payment was not recorded.'; END IF;
  PERFORM public.replace_payment_costs(
    (v_result ->> 'id')::UUID, p_mls_items, p_created_by_user_id,
    p_session_token, p_request_token
  );
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.process_patient_payment_with_mls_v2(UUID, UUID, NUMERIC, TEXT, UUID[], DATE, JSONB, TEXT, UUID, TEXT, JSONB, TEXT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.process_patient_split_payment_with_mls_v2(UUID, UUID, NUMERIC, JSONB, UUID[], DATE, JSONB, TEXT, UUID, TEXT, JSONB, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_patient_payment_with_mls_v2(UUID, UUID, NUMERIC, TEXT, UUID[], DATE, JSONB, TEXT, UUID, TEXT, JSONB, TEXT, UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_patient_split_payment_with_mls_v2(UUID, UUID, NUMERIC, JSONB, UUID[], DATE, JSONB, TEXT, UUID, TEXT, JSONB, TEXT, UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_pending_mls_commission_recalculations(p_user_id UUID, p_session_token TEXT)
RETURNS TABLE(patient_id UUID, request_token UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  PERFORM private_auth.require_staff();
  IF NOT private_auth.has_tab('material-cost')
    OR (private_auth.request_context() ->> 'kind' = 'staff' AND NULLIF(private_auth.request_context() ->> 'doctor_id', '') IS NOT NULL) THEN
    RAISE EXCEPTION 'A valid staff session with Treatment Costs permission is required.';
  END IF;

  RETURN QUERY
  SELECT pending.patient_id, pending.request_token
  FROM public.pending_commission_recalculations AS pending
  JOIN public.patients AS patient ON patient.id = pending.patient_id
  WHERE private_auth.has_branch_access(patient.location_id)
    OR EXISTS (
      SELECT 1 FROM public.payments AS payment
      WHERE payment.patient_id = pending.patient_id
        AND private_auth.has_branch_access(payment.location_id)
    )
  ORDER BY pending.requested_at
  LIMIT 100;
END;
$$;

CREATE OR REPLACE FUNCTION public.replace_payment_costs(
  p_payment_id UUID,
  p_items JSONB,
  p_user_id UUID,
  p_session_token TEXT,
  p_request_token UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_payment public.payments%ROWTYPE;
  v_audit_log_id UUID;
  v_actor_id UUID;
  v_actor_username TEXT;
  v_total NUMERIC(12,2);
  v_material_total NUMERIC(12,2);
  v_lab_total NUMERIC(12,2);
  v_special_doctor_total NUMERIC(12,2);
  v_material_names TEXT;
  v_lab_names TEXT;
  v_special_doctor_names TEXT;
  v_patient_name TEXT;
  v_treatment_label TEXT;
  v_items JSONB;
BEGIN
  PERFORM private_auth.require_staff();
  IF NOT private_auth.has_tab('material-cost')
    OR (private_auth.request_context() ->> 'kind' = 'staff' AND NULLIF(private_auth.request_context() ->> 'doctor_id', '') IS NOT NULL) THEN
    RAISE EXCEPTION 'A valid staff session with Treatment Costs permission is required.';
  END IF;

  SELECT * INTO v_payment FROM public.payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment was not found.'; END IF;
  PERFORM private_auth.require_branch_access(v_payment.location_id);

  v_actor_id := CASE WHEN private_auth.request_context() ->> 'kind' = 'staff' THEN private_auth.actor_id() ELSE p_user_id END;
  SELECT COALESCE(NULLIF(private_auth.request_context() ->> 'username', ''), actor.username)
  INTO v_actor_username
  FROM public.users AS actor WHERE actor.id = v_actor_id;
  v_actor_username := COALESCE(v_actor_username, 'System');

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN RAISE EXCEPTION 'Cost items must be a JSON array.'; END IF;
  IF jsonb_array_length(p_items) > 100 THEN RAISE EXCEPTION 'A maximum of 100 MLS cost items are allowed.'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) AS raw(item) WHERE jsonb_typeof(raw.item) <> 'object')
    OR EXISTS (
      SELECT 1 FROM jsonb_to_recordset(p_items)
        AS item(material_name TEXT, cost_type TEXT, cost_amount NUMERIC, quantity NUMERIC, doctor_id UUID)
      WHERE BTRIM(COALESCE(item.material_name, '')) = '' OR char_length(BTRIM(item.material_name)) > 255
        OR item.cost_type NOT IN ('material', 'lab', 'special_doctor')
        OR item.cost_amount IS NULL OR item.cost_amount <= 0 OR item.quantity IS NULL OR item.quantity <= 0
        OR (item.doctor_id IS NOT NULL AND item.cost_type <> 'special_doctor')
    ) THEN RAISE EXCEPTION 'Every MLS item requires a valid name, type, positive cost, and positive quantity. Doctor assignment is only allowed for Special Doctor costs.'; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_items) AS item(doctor_id UUID, cost_type TEXT)
    LEFT JOIN public.doctors AS doctor ON doctor.id = item.doctor_id
    WHERE item.cost_type = 'special_doctor' AND item.doctor_id IS NOT NULL AND doctor.id IS NULL
  ) THEN RAISE EXCEPTION 'Selected special doctor was not found.'; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_items) AS item(doctor_id UUID, cost_type TEXT)
    JOIN public.doctors AS doctor ON doctor.id = item.doctor_id
    WHERE item.cost_type = 'special_doctor' AND item.doctor_id IS NOT NULL
      AND doctor.location_id IS DISTINCT FROM v_payment.location_id
      AND NOT EXISTS (
        SELECT 1 FROM public.doctor_locations AS assignment
        WHERE assignment.doctor_id = doctor.id AND assignment.location_id = v_payment.location_id
      )
  ) THEN RAISE EXCEPTION 'Selected special doctor is not assigned to the payment branch.'; END IF;

  SELECT COALESCE(ROUND(SUM(item.cost_amount * item.quantity), 2), 0) INTO v_total
  FROM jsonb_to_recordset(p_items) AS item(cost_amount NUMERIC, quantity NUMERIC);
  IF v_total > COALESCE(v_payment.cleared_amount, v_payment.amount) THEN
    RAISE EXCEPTION 'Payment MLS costs cannot exceed the amount collected in this payment.';
  END IF;

  INSERT INTO public.audit_logs (source_type, source_id, location_id, patient_id, payment_id)
  VALUES ('payment', v_payment.id, v_payment.location_id, v_payment.patient_id, v_payment.id)
  ON CONFLICT (source_type, source_id) DO UPDATE SET location_id = EXCLUDED.location_id,
    patient_id = EXCLUDED.patient_id, payment_id = EXCLUDED.payment_id,
    doctor_id = NULL, treatment_id = NULL, updated_at = NOW()
  RETURNING id INTO v_audit_log_id;

  DELETE FROM public.patient_material_costs WHERE audit_log_id = v_audit_log_id;
  INSERT INTO public.patient_material_costs (audit_log_id, payment_id, material_name, cost_type, cost_amount, quantity, doctor_id, created_by, created_by_name)
  SELECT v_audit_log_id, v_payment.id, BTRIM(item.material_name), item.cost_type,
         ROUND(item.cost_amount, 2), item.quantity,
         CASE WHEN item.cost_type = 'special_doctor' THEN item.doctor_id ELSE NULL END,
         v_actor_id, v_actor_username
  FROM jsonb_to_recordset(p_items)
    AS item(material_name TEXT, cost_type TEXT, cost_amount NUMERIC, quantity NUMERIC, doctor_id UUID);

  SELECT COALESCE(SUM(total_amount) FILTER (WHERE cost_type = 'material'), 0),
         COALESCE(SUM(total_amount) FILTER (WHERE cost_type = 'lab'), 0),
         COALESCE(SUM(total_amount) FILTER (WHERE cost_type = 'special_doctor'), 0),
         COALESCE(string_agg(material_name, ', ' ORDER BY created_at) FILTER (WHERE cost_type = 'material'), ''),
         COALESCE(string_agg(material_name, ', ' ORDER BY created_at) FILTER (WHERE cost_type = 'lab'), ''),
         COALESCE(string_agg(material_name, ', ' ORDER BY created_at) FILTER (WHERE cost_type = 'special_doctor'), '')
  INTO v_material_total, v_lab_total, v_special_doctor_total, v_material_names, v_lab_names, v_special_doctor_names
  FROM public.patient_material_costs WHERE audit_log_id = v_audit_log_id;

  SELECT COALESCE(name, 'Unknown patient') INTO v_patient_name FROM public.patients WHERE id = v_payment.patient_id;
  SELECT COALESCE(string_agg(description, ' + ' ORDER BY date, id), 'Payment') INTO v_treatment_label
  FROM public.treatments WHERE id = ANY(COALESCE(v_payment.treatment_ids, '{}'::UUID[]));
  DELETE FROM public.expenses WHERE source_id = v_audit_log_id AND source_type IN ('material_cost', 'lab_cost', 'special_doctor_cost');
  IF v_material_total > 0 THEN
    INSERT INTO public.expenses (location_id, description, amount, category, date, source_type, source_id, is_system_generated)
    VALUES (v_payment.location_id, 'Material cost - ' || v_patient_name || ' - ' || v_treatment_label || CASE WHEN v_material_names <> '' THEN ' (' || v_material_names || ')' ELSE '' END,
      v_material_total, 'Material Cost', v_payment.payment_date, 'material_cost', v_audit_log_id, TRUE);
  END IF;
  IF v_lab_total > 0 THEN
    INSERT INTO public.expenses (location_id, description, amount, category, date, source_type, source_id, is_system_generated)
    VALUES (v_payment.location_id, 'Lab cost - ' || v_patient_name || ' - ' || v_treatment_label || CASE WHEN v_lab_names <> '' THEN ' (' || v_lab_names || ')' ELSE '' END,
      v_lab_total, 'Lab Cost', v_payment.payment_date, 'lab_cost', v_audit_log_id, TRUE);
  END IF;
  IF v_special_doctor_total > 0 THEN
    INSERT INTO public.expenses (location_id, description, amount, category, date, source_type, source_id, is_system_generated)
    VALUES (v_payment.location_id, 'Special doctor cost - ' || v_patient_name || ' - ' || v_treatment_label || CASE WHEN v_special_doctor_names <> '' THEN ' (' || v_special_doctor_names || ')' ELSE '' END,
      v_special_doctor_total, 'Special Doctor Cost', v_payment.payment_date, 'special_doctor_cost', v_audit_log_id, TRUE);
  END IF;

  INSERT INTO public.pending_commission_recalculations (patient_id, request_token, requested_at)
  VALUES (v_payment.patient_id, p_request_token, NOW())
  ON CONFLICT (patient_id) DO UPDATE SET request_token = EXCLUDED.request_token, requested_at = EXCLUDED.requested_at;

  SELECT COALESCE(jsonb_agg(to_jsonb(costs) ORDER BY costs.created_at, costs.id), '[]'::JSONB) INTO v_items
  FROM public.patient_material_costs AS costs WHERE costs.audit_log_id = v_audit_log_id;
  RETURN jsonb_build_object('audit_log_id', v_audit_log_id, 'payment_id', v_payment.id,
    'material_total', v_material_total, 'lab_total', v_lab_total,
    'special_doctor_total', v_special_doctor_total,
    'total_amount', v_material_total + v_lab_total + v_special_doctor_total, 'items', v_items);
END;
$$;

DO $$
BEGIN
  IF to_regprocedure('public.correct_payment_record(uuid,numeric,text,text,uuid)') IS NOT NULL
    AND to_regprocedure('public.correct_payment_record_legacy(uuid,numeric,text,text,uuid)') IS NULL THEN
    ALTER FUNCTION public.correct_payment_record(uuid, NUMERIC, TEXT, TEXT, UUID)
      RENAME TO correct_payment_record_legacy;
  END IF;
  IF to_regprocedure('public.correct_split_payment_record(uuid,numeric,jsonb,text,uuid)') IS NOT NULL
    AND to_regprocedure('public.correct_split_payment_record_legacy(uuid,numeric,jsonb,text,uuid)') IS NULL THEN
    ALTER FUNCTION public.correct_split_payment_record(uuid, NUMERIC, JSONB, TEXT, UUID)
      RENAME TO correct_split_payment_record_legacy;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.correct_payment_record(
  p_payment_id UUID,
  p_new_amount NUMERIC,
  p_new_method TEXT,
  p_reason TEXT,
  p_edited_by_user_id UUID
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_actor_id UUID;
BEGIN
  IF NOT private_auth.is_admin() THEN
    RAISE EXCEPTION 'Only admins can correct payments' USING ERRCODE = '42501';
  END IF;
  v_actor_id := CASE WHEN private_auth.request_context() ->> 'kind' = 'staff' THEN private_auth.actor_id() ELSE p_edited_by_user_id END;
  RETURN public.correct_payment_record_legacy(p_payment_id, p_new_amount, p_new_method, p_reason, v_actor_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.correct_split_payment_record(
  p_payment_id UUID,
  p_new_amount NUMERIC,
  p_new_allocations JSONB,
  p_reason TEXT,
  p_edited_by_user_id UUID
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_actor_id UUID;
BEGIN
  IF NOT private_auth.is_admin() THEN
    RAISE EXCEPTION 'Only admins can correct payments' USING ERRCODE = '42501';
  END IF;
  v_actor_id := CASE WHEN private_auth.request_context() ->> 'kind' = 'staff' THEN private_auth.actor_id() ELSE p_edited_by_user_id END;
  RETURN public.correct_split_payment_record_legacy(p_payment_id, p_new_amount, p_new_allocations, p_reason, v_actor_id);
END;
$$;

REVOKE ALL ON FUNCTION public.correct_payment_record_legacy(UUID, NUMERIC, TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.correct_split_payment_record_legacy(UUID, NUMERIC, JSONB, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.correct_payment_record(UUID, NUMERIC, TEXT, TEXT, UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.correct_split_payment_record(UUID, NUMERIC, JSONB, TEXT, UUID) TO anon, authenticated;

REVOKE SELECT ON public.doctors FROM anon, authenticated;
GRANT SELECT (
  id, location_id, name, email, phone, specialization, commission_percentage,
  commission_per_visit, commission_type, created_at
) ON public.doctors TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
