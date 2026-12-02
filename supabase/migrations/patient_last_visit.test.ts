import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(fileURLToPath(new URL(
  './20261202120000_reliable_patient_last_visit.sql',
  import.meta.url
)), 'utf8').replace(/\r\n/g, '\n');

describe('reliable patient last visit migration', () => {
  it('counts a visit only when the appointment was completed', () => {
    // Both date aggregates (the lean lookup and the directory summary) must be
    // paired with the Completed filter, so Scheduled and Cancelled rows can
    // never be reported as a visit.
    expect(migration.match(/MAX\(appointment\.date\)/g)).toHaveLength(2);
    expect(migration.match(/appointment\.status = 'Completed'/g)).toHaveLength(2);
    expect(migration.match(/appointment\.date <= CURRENT_DATE/g)).toHaveLength(2);
  });

  it('recovers visits that were charted without completing the appointment', () => {
    expect(migration.match(/MAX\(treatment\.date\)/g)).toHaveLength(2);
    expect(migration.match(/treatment\.date <= CURRENT_DATE/g)).toHaveLength(2);
  });

  it('adds a bounded, invoker-rights lookup function for the appointment tab', () => {
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.patient_last_visits(');
    expect(migration).toContain('RETURNS TABLE (\n  patient_id UUID,\n  last_visit DATE\n)');
    expect(migration).toContain('LANGUAGE sql\nSTABLE\nSET search_path = public, pg_temp');
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.patient_last_visits(UUID, UUID[]) FROM PUBLIC');
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.patient_last_visits(UUID, UUID[]) TO anon, authenticated');
  });

  it('keeps the directory summary contract the patient tab already uses', () => {
    expect(migration).toContain('CREATE OR REPLACE FUNCTION public.patient_directory_summaries(');
    expect(migration).toContain('RETURNS TABLE (\n  patient_id UUID,\n  last_visit DATE,\n  next_appointment JSONB,\n  treatments JSONB,\n  doctor_names TEXT[]\n)');
    expect(migration).toContain('REVOKE ALL ON FUNCTION public.patient_directory_summaries(UUID, UUID[]) FROM PUBLIC');
    expect(migration).toContain('GRANT EXECUTE ON FUNCTION public.patient_directory_summaries(UUID, UUID[]) TO anon, authenticated');
    expect(migration).toContain('WITH requested AS (');
    expect(migration).toContain('SELECT patient.id');
  });
});
