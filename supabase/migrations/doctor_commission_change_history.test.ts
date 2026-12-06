import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20260927000000_audit_doctor_commission_changes.sql'),
  'utf8'
);

describe('doctor commission change history migration', () => {
  it('stores immutable old/new commission values with actor and time metadata', () => {
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.doctor_commission_change_history');
    expect(migration).toContain('old_commission_percentage');
    expect(migration).toContain('new_commission_percentage');
    expect(migration).toContain('changed_by_name');
    expect(migration).toContain('changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()');
    expect(migration).toContain('BEFORE UPDATE OR DELETE ON public.doctor_commission_change_history');
  });

  it('keeps history private and requires an authorized staff session for changes', () => {
    expect(migration).toContain('ALTER TABLE public.doctor_commission_change_history ENABLE ROW LEVEL SECURITY');
    expect(migration).toContain('REVOKE ALL ON TABLE public.doctor_commission_change_history FROM PUBLIC, anon, authenticated');
    expect(migration).toContain('session.revoked_at IS NULL');
    expect(migration).toContain("staff_user.allowed_tabs ? 'doctors'");
    expect(migration).toContain('update_doctor_commission_with_audit');
  });

  it('blocks direct commission updates that bypass the audited RPC', () => {
    expect(migration).toContain('BEFORE UPDATE OF commission_type, commission_percentage, commission_per_visit');
    expect(migration).toContain('Doctor commission changes must use update_doctor_commission_with_audit.');
  });
});
