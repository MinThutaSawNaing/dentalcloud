\set ON_ERROR_STOP on
INSERT INTO patients VALUES ('00000000-0000-0000-0000-000000000002','Discount test',200);
INSERT INTO treatments VALUES
 ('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001',100,100,0,NULL,CURRENT_DATE,'Crown',ARRAY[11]),
 ('00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001',100,100,0,NULL,CURRENT_DATE,'Crown',ARRAY[12]);

CREATE FUNCTION test_discount(amount numeric, allocations jsonb, key text, type text, value numeric, expected numeric, fee numeric DEFAULT 0) RETURNS jsonb
LANGUAGE sql AS $$ SELECT public.process_patient_discounted_payment_v2(
 '00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002',amount,allocations,
 ARRAY['00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000004']::uuid[],
 CURRENT_DATE,jsonb_build_object('version',1,'receiptType','PAYMENT','receiptNumber','PENDING',
   'payment',jsonb_build_object('serviceFeeAmount',fee),'treatments','[]'::jsonb),
 key,NULL,'Front Desk',type,value,expected) $$;

BEGIN;
DO $$ DECLARE result jsonb; retry jsonb; BEGIN
 result := test_discount(150,'[{"method":"CASH","amount":150}]','fixed','AMOUNT',50,50);
 IF (SELECT balance FROM patients) <> 0 THEN RAISE EXCEPTION 'Wrong balance'; END IF;
 IF (SELECT sum(cost) FROM treatments) <> 150 THEN RAISE EXCEPTION 'Wrong treatment prices'; END IF;
 IF (SELECT sum(discount_amount) FROM treatments) <> 50 THEN RAISE EXCEPTION 'Lost discounts'; END IF;
 IF result #>> '{receipt_snapshot,treatments,0,finalCost}' <> '75.00' THEN RAISE EXCEPTION 'Stale receipt: %',result; END IF;
 IF (SELECT sum(amount) FROM payment_allocations) <> 150 THEN RAISE EXCEPTION 'Discount counted as cash'; END IF;
 retry := test_discount(150,'[{"method":"CASH","amount":150}]','fixed','AMOUNT',50,50);
 IF retry ->> 'id' <> result ->> 'id' OR (SELECT count(*) FROM payments) <> 1 THEN RAISE EXCEPTION 'Duplicate retry'; END IF;
 BEGIN
   PERFORM test_discount(140,'[{"method":"CASH","amount":140}]','fixed','AMOUNT',60,60);
   RAISE EXCEPTION 'TEST FAILURE: mismatched retry accepted';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 BEGIN
   UPDATE payments SET amount = 100;
   RAISE EXCEPTION 'TEST FAILURE: unsafe correction accepted';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
END $$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;

BEGIN;
DO $$ DECLARE result jsonb; BEGIN
 result := test_discount(0,'[]','full','PERCENT',100,200);
 IF (SELECT balance FROM patients) <> 0 OR (SELECT sum(cost) FROM treatments) <> 0 THEN RAISE EXCEPTION 'Full discount not settled'; END IF;
 IF (SELECT count(*) FROM payments) <> 1 OR (SELECT count(*) FROM payment_allocations) <> 0 THEN RAISE EXCEPTION 'Invalid zero-cash slip'; END IF;
 IF result ->> 'receipt_number' IS NULL OR result #>> '{receipt_snapshot,payment,amountPaid}' <> '0' THEN RAISE EXCEPTION 'Missing zero-cash receipt'; END IF;
 PERFORM test_discount(0,'[]','full','PERCENT',100,200);
 IF (SELECT sum(discount_amount) FROM treatments) <> 200 THEN RAISE EXCEPTION 'Retry reapplied discount'; END IF;
END $$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;

BEGIN;
DO $$ DECLARE result jsonb; BEGIN
 result := test_discount(80,'[{"method":"CASH","amount":30},{"method":"KPAY","amount":50}]','split','PERCENT',10,20);
 IF (SELECT balance FROM patients) <> 100 THEN RAISE EXCEPTION 'Partial split balance wrong'; END IF;
 IF (SELECT sum(amount) FROM payment_allocations) <> 80 THEN RAISE EXCEPTION 'Split cash incorrect'; END IF;
 BEGIN
   PERFORM test_discount(50,'[{"method":"CASH","amount":50}]','second','AMOUNT',10,10);
   RAISE EXCEPTION 'TEST FAILURE: paid treatment discounted again';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
END $$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;

DO $$ BEGIN
 BEGIN
   PERFORM test_discount(100,'[{"method":"CASH","amount":100}]','stale','PERCENT',20,50);
   RAISE EXCEPTION 'TEST FAILURE: stale discount accepted';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 IF (SELECT sum(cost) FROM treatments) <> 200 OR (SELECT balance FROM patients) <> 200 THEN RAISE EXCEPTION 'Failure changed ledger'; END IF;
END $$;
BEGIN;
UPDATE patients SET balance = balance + 70;
DO $$ DECLARE result jsonb; BEGIN
 result := test_discount(190,'[{"method":"CASH","amount":190}]','old-debt-fee','PERCENT',50,100,20);
 IF (SELECT balance FROM patients) <> 0 THEN RAISE EXCEPTION 'Old debt and service fee not collected'; END IF;
 IF (SELECT sum(cost) FROM treatments) <> 100 THEN RAISE EXCEPTION 'Discount affected non-treatment debt'; END IF;
 IF (result ->> 'amount')::numeric <> 190 THEN RAISE EXCEPTION 'Discount incorrectly counted as cash'; END IF;
END $$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;

BEGIN;
UPDATE patients SET balance = balance + 70;
DO $$ BEGIN
 BEGIN
   PERFORM test_discount(0,'[]','old-debt-full-discount','PERCENT',100,200);
   RAISE EXCEPTION 'TEST FAILURE: full treatment discount erased old debt';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 IF (SELECT balance FROM patients) <> 270 OR (SELECT sum(cost) FROM treatments) <> 200 THEN
   RAISE EXCEPTION 'Rejected zero-cash payment changed debt or prices';
 END IF;
END $$;
ROLLBACK;

BEGIN;
DO $$ BEGIN
 PERFORM test_discount(150,'[{"method":"CASH","amount":150}]','delete-guard','AMOUNT',50,50);
 BEGIN
   DELETE FROM payments;
   RAISE EXCEPTION 'TEST FAILURE: discounted payment deletion accepted';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM LIKE 'TEST FAILURE:%' THEN RAISE; END IF; END;
 IF (SELECT count(*) FROM payments) <> 1 THEN RAISE EXCEPTION 'Guard lost payment'; END IF;
END $$;
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
SELECT 'Collection discount PostgreSQL tests passed' AS result;