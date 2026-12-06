import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20261206000000_void_duplicate_payment.sql'),
  'utf8'
);

describe('void duplicate payment migration', () => {
  it('creates an immutable, private voided_payments archive without blocking patient/user deletion', () => {
    expect(migration).toContain("SET LOCAL lock_timeout = '5s';");
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.voided_payments');
    expect(migration).toContain('ALTER TABLE public.voided_payments ENABLE ROW LEVEL SECURITY');
    expect(migration).toContain('REVOKE ALL ON TABLE public.voided_payments FROM PUBLIC, anon, authenticated');
    expect(migration).toContain('BEFORE UPDATE OR DELETE ON public.voided_payments');
    expect(migration).not.toContain('ON DELETE RESTRICT');
  });

  it('enforces active non-doctor admin auth and request context consistency', () => {
    expect(migration).toContain("actor.role = 'admin'");
    expect(migration).toContain('actor.doctor_id IS NULL');
    expect(migration).toContain("current_setting('private_auth.request_context', true)");
    expect(migration).toContain('session.revoked_at IS NULL');
    expect(migration).toContain('session.expires_at > NOW()');
  });

  it('reverses only the net balance effect excluding service fees and guards against negative balance', () => {
    expect(migration).toContain("receipt_snapshot #>> '{payment,serviceFeeAmount}'");
    expect(migration).toContain('v_balance_delta := ROUND(v_amount - v_service_fee_amount, 2);');
    expect(migration).toContain('IF v_next_balance < 0 THEN');
    expect(migration).toContain('Payment has MLS costs. Review and remove those costs before voiding it.');
  });
});
