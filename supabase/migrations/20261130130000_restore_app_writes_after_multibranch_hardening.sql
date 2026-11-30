-- Restore the application writes that the 2026-11-29 multi-branch hardening
-- accidentally removed. The hardening dropped every old permissive policy and
-- re-created narrower ones, but six tables lost capabilities the client still
-- uses or that the product still needs:
--
--   loyalty_transactions  -> no DELETE policy at all ("Reset all points" left history)
--   messages              -> DELETE was admin-only (doctor/normal chat cleanup was a no-op)
--   conversations         -> DELETE was admin-only (same)
--   audit_logs            -> no UPDATE policy (legacy treatment-cost audit upsert failed)
--   assistant_memory      -> admin-only (non-admin AI memory never saved)
--   treatment_types       -> never hardened; kept anon_full_access (FOR ALL USING true)
--
-- Each policy below is branch-scoped to the same rules the application already
-- uses for reading that data, so no new cross-branch access is introduced.
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $$
DECLARE
  v_table TEXT;
BEGIN
  IF to_regprocedure('private_auth.has_branch_access(uuid)') IS NULL
     OR to_regprocedure('private_auth.has_tab(text)') IS NULL
     OR to_regprocedure('private_auth.actor_id()') IS NULL
     OR to_regprocedure('private_auth.is_patient()') IS NULL
     OR to_regprocedure('private_auth.is_staff()') IS NULL THEN
    RAISE EXCEPTION 'Multi-branch access migration must be installed before restoring application writes.';
  END IF;

  FOREACH v_table IN ARRAY ARRAY[
    'loyalty_transactions', 'messages', 'conversations',
    'audit_logs', 'assistant_memory', 'treatment_types'
  ] LOOP
    IF to_regclass('public.' || v_table) IS NULL THEN
      RAISE EXCEPTION 'Required table public.% is missing; run the multi-branch migration first.', v_table;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_class
      WHERE oid = format('public.%I', v_table)::regclass
        AND relrowsecurity
    ) THEN
      RAISE EXCEPTION 'public.% must have row-level security enabled before restoring writes.', v_table;
    END IF;
  END LOOP;
END;
$$;

-- 1. Settings -> Reset all points also clears the point history.
DROP POLICY IF EXISTS loyalty_transactions_settings_delete ON public.loyalty_transactions;
CREATE POLICY loyalty_transactions_settings_delete ON public.loyalty_transactions
FOR DELETE TO anon, authenticated
USING (private_auth.has_tab('settings') AND private_auth.has_branch_access(location_id));

-- 2. Chat cleanup for the staff/doctor who owns the conversation.
DROP POLICY IF EXISTS messages_staff_delete ON public.messages;
CREATE POLICY messages_staff_delete ON public.messages
FOR DELETE TO anon, authenticated
USING (EXISTS (
  SELECT 1
  FROM public.conversations AS conversation
  WHERE conversation.id = messages.conversation_id
    AND private_auth.has_branch_access(conversation.location_id)
    AND (
      conversation.admin_id = private_auth.actor_id()
      OR conversation.doctor_user_id = private_auth.actor_id()
    )
));

DROP POLICY IF EXISTS conversations_staff_delete ON public.conversations;
CREATE POLICY conversations_staff_delete ON public.conversations
FOR DELETE TO anon, authenticated
USING (
  private_auth.has_branch_access(location_id)
  AND (admin_id = private_auth.actor_id() OR doctor_user_id = private_auth.actor_id())
);

-- 3. Chat cleanup inside the patient portal, limited to the patient's own chats.
DROP POLICY IF EXISTS messages_patient_delete ON public.messages;
CREATE POLICY messages_patient_delete ON public.messages
FOR DELETE TO anon, authenticated
USING (
  private_auth.is_patient()
  AND EXISTS (
    SELECT 1
    FROM public.conversations AS conversation
    WHERE conversation.id = messages.conversation_id
      AND conversation.patient_id = private_auth.actor_id()
  )
);

DROP POLICY IF EXISTS conversations_patient_delete ON public.conversations;
CREATE POLICY conversations_patient_delete ON public.conversations
FOR DELETE TO anon, authenticated
USING (private_auth.is_patient() AND patient_id = private_auth.actor_id());

-- 4. The legacy treatment-cost screen upserts its treatment audit row. Only
-- treatment audits are updatable, and only inside accessible branches, so
-- payment/medicine audit records stay append-only.
DROP POLICY IF EXISTS audit_logs_staff_update ON public.audit_logs;
CREATE POLICY audit_logs_staff_update ON public.audit_logs
FOR UPDATE TO anon, authenticated
USING (private_auth.has_branch_access(location_id) AND source_type = 'treatment')
WITH CHECK (private_auth.has_branch_access(location_id) AND source_type = 'treatment');

-- 5. The AI assistant stores memory under the signed-in user, not only admins.
DROP POLICY IF EXISTS assistant_memory_staff_self_all ON public.assistant_memory;
CREATE POLICY assistant_memory_staff_self_all ON public.assistant_memory
FOR ALL TO anon, authenticated
USING (private_auth.is_staff() AND admin_id = private_auth.actor_id())
WITH CHECK (private_auth.is_staff() AND admin_id = private_auth.actor_id());

-- 6. The service menu was skipped by the multi-branch rollout and kept a
-- world-writable policy. Reads stay public (patients and booking screens need
-- the menu); writes require an accessible branch.
DROP POLICY IF EXISTS anon_full_access_treatment_types ON public.treatment_types;
DROP POLICY IF EXISTS treatment_types_public_read ON public.treatment_types;
CREATE POLICY treatment_types_public_read ON public.treatment_types
FOR SELECT TO anon, authenticated USING (TRUE);

DROP POLICY IF EXISTS treatment_types_staff_write ON public.treatment_types;
CREATE POLICY treatment_types_staff_write ON public.treatment_types
FOR ALL TO anon, authenticated
USING (private_auth.has_branch_access(location_id))
WITH CHECK (private_auth.has_branch_access(location_id));

NOTIFY pgrst, 'reload schema';

COMMIT;
