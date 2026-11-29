import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(fileURLToPath(new URL('./20261129141648_multi_branch_patient_access.sql', import.meta.url)), 'utf8');
const activation = readFileSync(fileURLToPath(new URL('./20261129141655_activate_multibranch_request_auth.sql', import.meta.url)), 'utf8');
const requestAuthGrants = readFileSync(fileURLToPath(new URL('./20261129181649_grant_multibranch_request_auth_execute.sql', import.meta.url)), 'utf8');

describe('multi-branch access migration guards', () => {
  it('keeps patient identity clinic-wide and encounters branch-owned', () => {
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS public.patient_branch_links');
    expect(migration).toContain('CREATE POLICY patients_staff_read ON public.patients');
    expect(migration).toContain('FOR SELECT TO anon, authenticated USING (private_auth.is_staff())');
    expect(migration).toContain('CREATE POLICY appointments_staff_all ON public.appointments');
    expect(migration).toContain('USING (private_auth.has_branch_access(location_id))');
  });

  it('validates storage settings objects and string fields before persistence', () => {
    const source = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.save_app_storage_settings'), migration.indexOf('REVOKE ALL ON FUNCTION public.save_app_storage_settings'));
    expect(source).toContain("jsonb_typeof(p_settings) IS DISTINCT FROM 'object'");
    expect(source).toContain("p_settings -> 'id' <> '1'::JSONB");
    expect(source).toContain("jsonb_typeof(p_settings -> key) <> 'string'");
    expect(source).toContain('PERFORM private_auth.require_staff()');
    expect(source).toContain("private_auth.has_tab('settings')");
  });

  it('never returns privileged storage credentials to patient sessions', () => {
    const source = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.get_app_storage_credentials'), migration.indexOf('CREATE OR REPLACE FUNCTION public.save_app_storage_settings'));
    expect(source).toContain('IF private_auth.is_patient() THEN');
    expect(source).toContain("v_result := v_result - ARRAY[");
    expect(source).toContain("'storage_service_key'");
    expect(source).toContain("ELSIF NOT (private_auth.has_tab('settings') OR private_auth.is_admin()) THEN");
  });

  it('activates request authentication as a separate cluster-wide change', () => {
    expect(activation).toContain('BEGIN;');
    expect(activation).toContain("ALTER ROLE authenticator SET pgrst.db_pre_request = 'private_auth.prepare_request'");
    expect(activation).toContain("NOTIFY pgrst, 'reload config'");
    expect(activation).toContain('COMMIT;');
  });

  it('grants request-auth execution to every PostgREST request role', () => {
    expect(requestAuthGrants).toContain('GRANT EXECUTE ON FUNCTION private_auth.prepare_request()');
    expect(requestAuthGrants).toContain('TO anon, authenticated, service_role');
    expect(requestAuthGrants).toContain("NOTIFY pgrst, 'reload config'");
  });
});
