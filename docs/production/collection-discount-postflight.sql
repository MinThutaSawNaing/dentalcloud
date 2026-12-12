-- Read-only verification. Expected: all checks true, both issue counts zero.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '30s';
SELECT
  to_regprocedure('public.process_patient_discounted_payment_v2(uuid,uuid,numeric,jsonb,uuid[],date,jsonb,text,uuid,text,text,numeric,numeric)') IS NOT NULL AS discount_rpc_exists,
  (SELECT count(*)=4 FROM information_schema.columns WHERE table_schema='public' AND table_name='payments'
    AND column_name IN ('collection_discount_amount','collection_discount_type','collection_discount_value','collection_discount_request')) AS discount_columns_exist,
  (SELECT count(*)=4 AND bool_and(convalidated) FROM pg_constraint WHERE conrelid='public.payments'::regclass
    AND conname IN ('payments_amount_check','payments_original_amount_check','payments_cleared_amount_check','payments_collection_discount_check')) AS constraints_validated,
  EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.payments'::regclass AND tgname='trg_guard_collection_discount_payment_mutation' AND tgenabled='O') AS reversal_guard_enabled,
  (SELECT relrowsecurity FROM pg_class WHERE oid='public.payments'::regclass) AS payment_rls_enabled;
SELECT
  has_function_privilege('anon','public.process_patient_discounted_payment_v2(uuid,uuid,numeric,jsonb,uuid[],date,jsonb,text,uuid,text,text,numeric,numeric)','EXECUTE') AS anon_rpc_granted,
  has_function_privilege('authenticated','public.process_patient_discounted_payment_v2(uuid,uuid,numeric,jsonb,uuid[],date,jsonb,text,uuid,text,text,numeric,numeric)','EXECUTE') AS authenticated_rpc_granted,
  NOT EXISTS(SELECT 1 FROM pg_proc p, LATERAL aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.oid='public.process_patient_discounted_payment_v2(uuid,uuid,numeric,jsonb,uuid[],date,jsonb,text,uuid,text,text,numeric,numeric)'::regprocedure
      AND a.grantee=0 AND a.privilege_type='EXECUTE') AS public_rpc_revoked;
SELECT count(*) AS invalid_cash_allocations FROM public.payments p
LEFT JOIN LATERAL (SELECT sum(amount) AS total,count(*) AS n FROM public.payment_allocations a WHERE a.payment_id=p.id) a ON true
WHERE (p.amount>0 AND (a.n=0 OR a.total IS DISTINCT FROM p.cleared_amount))
   OR (p.amount=0 AND (p.collection_discount_amount<=0 OR a.n<>0));
SELECT count(*) AS inconsistent_new_discount_rows FROM public.payments
WHERE collection_discount_amount>0 AND (collection_discount_request IS NULL OR receipt_snapshot IS NULL);
SELECT
  (SELECT count(*) FROM public.payments) AS payments,
  (SELECT count(*) FROM public.treatments) AS treatments,
  (SELECT count(*) FROM public.patients) AS patients,
  (SELECT count(*) FROM public.payments WHERE collection_discount_amount>0) AS collection_discount_payments;
COMMIT;