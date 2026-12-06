import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20261206010000_audit_doctor_commission_changes.sql'),
  'utf8'
);

describe('doctor commission change history migration', () => {
  it('stores immutable old/new commission values with actor and time metadata', () => {
    expect(migration).toContain("SET LOCAL lock_timeout = '5s';");
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.doctor_commission_change_history');
    expect(migration).toContain('old_commission_percentage');
    expect(migration).toContain('new_commission_percentage');
    expect(migration).toContain('changed_by_name');
    expect(migration).toContain('changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()');
    expect(migration).toContain('BEFORE UPDATE OR DELETE ON public.doctor_commission_change_history');
  });

  it('keeps history private and restricts commission updates to active non-doctor admins', () => {
    expect(migration).toContain('ALTER TABLE public.doctor_commission_change_history ENABLE ROW LEVEL SECURITY');
    expect(migration).toContain('REVOKE ALL ON TABLE public.doctor_commission_change_history FROM PUBLIC, anon, authenticated');
    expect(migration).toContain('session.revoked_at IS NULL');
    expect(migration).toContain("staff_user.role = 'admin'");
    expect(migration).toContain('staff_user.doctor_id IS NULL');
    expect(migration).not.toContain("staff_user.role = 'normal'");
    expect(migration).toContain('update_doctor_commission_with_audit');
  });

  it('audits direct admin profile updates via request context while blocking unaudited updates', () => {
    expect(migration).toContain('BEFORE UPDATE OF commission_type, commission_percentage, commission_per_visit');
    expect(migration).toContain("current_setting('private_auth.request_context', true)");
    expect(migration).toContain('Doctor commission changes must use update_doctor_commission_with_audit.');
  });
});
