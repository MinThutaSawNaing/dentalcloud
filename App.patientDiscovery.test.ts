import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { transpileModule, ScriptTarget } from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mergePatientsById } from './utils/patientMerge';

const source = readFileSync(fileURLToPath(new URL('./App.tsx', import.meta.url)), 'utf8');
function callback(name: string, end: string) {
  const from = source.indexOf(`  const ${name} =`);
  const to = source.indexOf(end, from);
  if (from < 0 || to <= from) throw new Error(`Missing callback: ${name}`);
  return transpileModule(source.slice(from, to), {
    compilerOptions: { target: ScriptTarget.ES2022 }, fileName: 'search.ts'
  }).outputText;
}
const patientSearchCode = callback('handlePatientSearch', '  const handleAppointmentPatientSearch =');
const appointmentSearchCode = callback('handleAppointmentPatientSearch', '  useEffect(() => {');

function harness(code: string) {
  const matches = [{ id: 'cross-branch', name: 'Branch A Patient', location_id: 'branch-a' }];
  const context: Record<string, any> = {
    api: { patients: { search: vi.fn().mockResolvedValue(matches) } },
    patientSearchDebounceRef: { current: null },
    appointmentPatientSearchDebounceRef: { current: null },
    patientSearchRequestRef: { current: 0 },
    appointmentPatientSearchRequestRef: { current: 0 },
    setPatientSearching: vi.fn(), setPatientSearchResults: vi.fn(), setError: vi.fn(),
    setAppointmentPatientSearchResults: vi.fn(), setAppointmentPatientSearching: vi.fn(), setToast: vi.fn(),
    patients: [{ id: 'existing', name: 'Existing Patient' }],
    setPatients: vi.fn((update: any) => {
      context.patients = typeof update === 'function' ? update(context.patients) : update;
    }),
    mergePatientsById,
    useCallback: (fn: any) => fn
  };
  const run = new Function(...Object.keys(context),
    `${code}\nreturn ${code.includes('handlePatientSearch') ? 'handlePatientSearch' : 'handleAppointmentPatientSearch'};`
  )(...Object.values(context));
  return { context, run };
}

afterEach(() => vi.useRealTimers());

describe('App clinic-wide patient discovery', () => {
  it('searches all patients and merges a cross-branch match into the directory', async () => {
    vi.useFakeTimers();
    const h = harness(patientSearchCode);
    h.run('Branch A Patient');
    await vi.advanceTimersByTimeAsync(300);

    expect(h.context.api.patients.search).toHaveBeenCalledExactlyOnceWith('Branch A Patient');
    expect(h.context.setPatientSearchResults).toHaveBeenCalledWith([
      { id: 'cross-branch', name: 'Branch A Patient', location_id: 'branch-a' }
    ]);
    expect(h.context.patients.map((patient: any) => patient.id)).toEqual(['existing', 'cross-branch']);
    expect(h.context.setPatientSearching).toHaveBeenLastCalledWith(false);
  });

  it('offers clinic-wide matches when creating a branch appointment', async () => {
    vi.useFakeTimers();
    const h = harness(appointmentSearchCode);
    h.run('Branch A Patient');
    await vi.advanceTimersByTimeAsync(250);

    expect(h.context.api.patients.search).toHaveBeenCalledExactlyOnceWith('Branch A Patient');
    expect(h.context.setAppointmentPatientSearchResults).toHaveBeenCalledWith([
      { id: 'cross-branch', name: 'Branch A Patient', location_id: 'branch-a' }
    ]);
    expect(h.context.setAppointmentPatientSearching).toHaveBeenLastCalledWith(false);
  });
});
