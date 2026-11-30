-- Restore staff writes to the doctor commission ledger.
--
-- 20261129141648_multi_branch_patient_access.sql dropped every policy on
-- public.doctor_commission_entries and re-created only a SELECT policy. The
-- application still recalculates commissions from the browser
-- (services/api.ts -> recalculatePatientDoctorCommissions), so every ledger
-- upsert/delete failed with 42501 "new row violates row-level security policy".
-- Pending commission recalculations could therefore never be acknowledged and
-- the MLS tab reported an un-retryable warning.
--
-- This policy matches the existing treatments_staff_write rule: staff may write
-- ledger rows only for branches they can already access.
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $$
BEGIN
  IF to_regclass('public.doctor_commission_entries') IS NULL
     OR to_regprocedure('private_auth.has_branch_access(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Multi-branch access migration must be installed before restoring commission ledger writes.';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_class
    WHERE oid = 'public.doctor_commission_entries'::regclass
      AND relrowsecurity
  ) THEN
    RAISE EXCEPTION 'doctor_commission_entries must have row-level security enabled before adding the write policy.';
  END IF;
END;
$$;

DROP POLICY IF EXISTS doctor_commission_entries_staff_write ON public.doctor_commission_entries;
CREATE POLICY doctor_commission_entries_staff_write ON public.doctor_commission_entries
FOR ALL TO anon, authenticated
USING (private_auth.has_branch_access(location_id))
WITH CHECK (private_auth.has_branch_access(location_id));

NOTIFY pgrst, 'reload schema';

COMMIT;
