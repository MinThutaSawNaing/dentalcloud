import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  fileURLToPath(new URL('./20261130130000_restore_app_writes_after_multibranch_hardening.sql', import.meta.url)),
  'utf8'
);

describe('post multi-branch write restoration', () => {
  it('restores loyalty history deletion for settings staff only', () => {
    expect(migration).toContain('CREATE POLICY loyalty_transactions_settings_delete ON public.loyalty_transactions');
    expect(migration).toContain('FOR DELETE TO anon, authenticated');
    expect(migration).toContain("private_auth.has_tab('settings') AND private_auth.has_branch_access(location_id)");
  });

  it('lets conversation owners and patients delete their own chat rows', () => {
    expect(migration).toContain('CREATE POLICY messages_staff_delete ON public.messages');
    expect(migration).toContain('CREATE POLICY conversations_staff_delete ON public.conversations');
    expect(migration).toContain('conversation.admin_id = private_auth.actor_id()');
    expect(migration).toContain('conversation.doctor_user_id = private_auth.actor_id()');
    expect(migration).toContain('CREATE POLICY messages_patient_delete ON public.messages');
    expect(migration).toContain('CREATE POLICY conversations_patient_delete ON public.conversations');
    expect(migration).toContain('conversation.patient_id = private_auth.actor_id()');
    expect(migration).toContain('private_auth.is_patient() AND patient_id = private_auth.actor_id()');
  });

  it('keeps audit writes limited to treatment rows in accessible branches', () => {
    expect(migration).toContain('CREATE POLICY audit_logs_staff_update ON public.audit_logs');
    expect(migration).toContain('FOR UPDATE TO anon, authenticated');
    expect(migration).toContain("private_auth.has_branch_access(location_id) AND source_type = 'treatment'");
  });

  it('scopes assistant memory to its owner instead of admins only', () => {
    expect(migration).toContain('CREATE POLICY assistant_memory_staff_self_all ON public.assistant_memory');
    expect(migration).toContain('private_auth.is_staff() AND admin_id = private_auth.actor_id()');
  });

  it('closes the world-writable service menu and replaces it with branch writes', () => {
    expect(migration).toContain('DROP POLICY IF EXISTS anon_full_access_treatment_types');
    expect(migration).toContain('CREATE POLICY treatment_types_public_read ON public.treatment_types');
    expect(migration).toContain('FOR SELECT TO anon, authenticated USING (TRUE)');
    expect(migration).toContain('CREATE POLICY treatment_types_staff_write ON public.treatment_types');
    expect(migration).toContain('USING (private_auth.has_branch_access(location_id))');
    expect(migration).not.toMatch(/CREATE POLICY treatment_types_staff_write[\s\S]*?USING \(TRUE\)/i);
  });

  it('guards prerequisites and reloads the PostgREST cache', () => {
    expect(migration).toContain("to_regprocedure('private_auth.has_branch_access(uuid)')");
    expect(migration).toContain("to_regprocedure('private_auth.has_tab(text)')");
    expect(migration).toContain('relrowsecurity');
    expect(migration).toContain('RAISE EXCEPTION');
    expect(migration).toContain("NOTIFY pgrst, 'reload schema'");
    expect(migration).toContain('COMMIT;');
  });

  it('only leaves USING (true) on read policies', () => {
    const permissiveWrites = migration
      .split('CREATE POLICY')
      .slice(1)
      .filter((block) => /USING\s*\(\s*TRUE\s*\)/i.test(block) && !/FOR SELECT/i.test(block));
    expect(permissiveWrites).toEqual([]);
  });
});
