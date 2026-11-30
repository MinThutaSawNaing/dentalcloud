import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  fileURLToPath(new URL('./20261130120000_restore_doctor_commission_entry_writes.sql', import.meta.url)),
  'utf8'
);

describe('commission ledger write-policy restoration', () => {
  it('restores a branch-scoped write policy for staff roles', () => {
    expect(migration).toContain('DROP POLICY IF EXISTS doctor_commission_entries_staff_write');
    expect(migration).toContain('CREATE POLICY doctor_commission_entries_staff_write ON public.doctor_commission_entries');
    expect(migration).toContain('FOR ALL TO anon, authenticated');
    expect(migration).toMatch(/USING \(private_auth\.has_branch_access\(location_id\)\)/);
    expect(migration).toMatch(/WITH CHECK \(private_auth\.has_branch_access\(location_id\)\)/);
  });

  it('never widens the ledger to anonymous or cross-branch access', () => {
    expect(migration).not.toMatch(/USING\s*\(\s*true\s*\)/i);
    expect(migration).not.toMatch(/WITH CHECK\s*\(\s*true\s*\)/i);
    expect(migration).not.toMatch(/GRANT[^;]*doctor_commission_entries[^;]*TO (anon|authenticated)/i);
  });

  it('fails loudly when the multi-branch prerequisites are missing', () => {
    expect(migration).toContain("to_regclass('public.doctor_commission_entries')");
    expect(migration).toContain("to_regprocedure('private_auth.has_branch_access(uuid)')");
    expect(migration).toContain('relrowsecurity');
    expect(migration).toContain('RAISE EXCEPTION');
  });

  it('reloads the PostgREST schema cache inside the transaction', () => {
    expect(migration).toContain('BEGIN;');
    expect(migration).toContain("NOTIFY pgrst, 'reload schema'");
    expect(migration).toContain('COMMIT;');
  });
});
