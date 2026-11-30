-- Run after 20261130120000_restore_doctor_commission_entry_writes.sql.
-- Every query below must return the documented expectation.

-- 1. The branch-scoped write policy exists and is permissive for both app roles.
--    Expect: cmd = ALL, roles = {anon,authenticated}, branch check in both clauses.
SELECT policyname, cmd, roles, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename = 'doctor_commission_entries'
ORDER BY policyname;

-- 2. RLS must stay enabled on the ledger.
--    Expect: relrowsecurity = true.
SELECT relname, relrowsecurity, relforcerowsecurity
FROM pg_class
WHERE oid = 'public.doctor_commission_entries'::regclass;

-- 3. No stale pending recalculations after the repair retry.
--    Expect: 0 rows (or explain each remaining patient).
SELECT pending.patient_id, pending.request_token, pending.requested_at, patient.name
FROM public.pending_commission_recalculations AS pending
LEFT JOIN public.patients AS patient ON patient.id = pending.patient_id
ORDER BY pending.requested_at;

-- 4. Payments created since the multi-branch rollout should carry ledger rows
--    unless they intentionally have no linked treatment.
--    Expect: only zero-treatment payments (e.g. service-fee-only) appear here.
SELECT payment.id, payment.created_at, payment.amount,
  array_length(payment.treatment_ids, 1) AS treatment_count
FROM public.payments AS payment
WHERE payment.created_at > '2026-11-29 17:49:41+00'
  AND NOT EXISTS (
    SELECT 1 FROM public.doctor_commission_entries AS entry
    WHERE entry.payment_id = payment.id
  )
ORDER BY payment.created_at;

-- 5. Doctor earnings must move with the ledger after a recalculation.
--    Expect: no rows where stored earnings contradict the ledger total.
WITH ledger AS (
  SELECT payment_id, round(SUM(earnings), 2) AS ledger_earnings
  FROM public.doctor_commission_entries
  GROUP BY payment_id
)
SELECT treatment.id, treatment.patient_id, treatment.doctor_earnings, ledger.ledger_earnings
FROM public.treatments AS treatment
JOIN public.payments AS payment ON treatment.id = ANY(payment.treatment_ids)
LEFT JOIN ledger ON ledger.payment_id = payment.id
WHERE payment.created_at > '2026-11-29 17:49:41+00'
  AND treatment.doctor_earnings > 0
  AND ledger.ledger_earnings IS NULL;
