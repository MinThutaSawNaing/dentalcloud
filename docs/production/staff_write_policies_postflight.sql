-- Run after 20261130130000_restore_app_writes_after_multibranch_hardening.sql.
-- Every query below must return the documented expectation.

-- 1. The six tables must expose the restored capabilities.
--    Expect: the DELETE policies for loyalty/messages/conversations,
--    audit_logs_staff_update, assistant_memory_staff_self_all, and
--    treatment_types_staff_write.
SELECT tablename, policyname, cmd, roles
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'loyalty_transactions', 'messages', 'conversations',
    'audit_logs', 'assistant_memory', 'treatment_types'
  )
ORDER BY tablename, cmd, policyname;

-- 2. No table may keep a world-writable policy.
--    Expect: only SELECT policies may use "true".
SELECT tablename, policyname, cmd, qual
FROM pg_policies
WHERE schemaname = 'public'
  AND qual = 'true'
  AND cmd <> 'SELECT'
ORDER BY tablename, policyname;

-- 3. The service menu must no longer be world-writable.
--    Expect: treatment_types_public_read (SELECT) and
--    treatment_types_staff_write (ALL, branch-scoped).
SELECT policyname, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename = 'treatment_types'
ORDER BY policyname;

-- 4. Chat deletion must be limited to the conversation owner or the patient.
--    Expect: admin, staff-participant, and patient-participant policies only.
SELECT tablename, policyname, cmd, qual
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('messages', 'conversations')
  AND cmd = 'DELETE'
ORDER BY tablename, policyname;

-- 5. Audit updates must stay limited to treatment rows.
SELECT policyname, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename = 'audit_logs'
  AND cmd = 'UPDATE';
