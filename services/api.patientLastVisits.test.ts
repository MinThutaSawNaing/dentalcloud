import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());

vi.mock('./supabase', () => ({
  supabase: { rpc, from: vi.fn() },
  supabaseUrl: '',
  supabaseAnonKey: ''
}));

import { api } from './api';

describe('patient last visits', () => {
  beforeEach(() => {
    rpc.mockReset();
    api.patients.invalidateLastVisits();
  });

  it('requests one bounded, branch-scoped RPC and maps the date', async () => {
    rpc.mockResolvedValue({
      data: [{ patient_id: 'patient-1', last_visit: '2026-10-20' }],
      error: null
    });

    await expect(api.patients.getLastVisits('branch-1', ['patient-1', 'patient-1']))
      .resolves.toEqual({ 'patient-1': '2026-10-20' });

    expect(rpc).toHaveBeenCalledExactlyOnceWith('patient_last_visits', {
      p_location_id: 'branch-1',
      p_patient_ids: ['patient-1']
    });
  });

  it('reports patients with no completed visit as null', async () => {
    rpc.mockResolvedValue({ data: [], error: null });

    await expect(api.patients.getLastVisits('branch-1', ['patient-2']))
      .resolves.toEqual({ 'patient-2': null });
  });

  it('does not repeat the request when the same patient is shown again', async () => {
    rpc.mockResolvedValue({
      data: [{ patient_id: 'patient-1', last_visit: '2026-10-20' }],
      error: null
    });

    await api.patients.getLastVisits('branch-1', ['patient-1']);
    await api.patients.getLastVisits('branch-1', ['patient-1']);

    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('invalidates a memoised date after a visit is saved', async () => {
    rpc.mockResolvedValue({
      data: [{ patient_id: 'patient-1', last_visit: '2026-10-20' }],
      error: null
    });
    await api.patients.getLastVisits('branch-1', ['patient-1']);

    rpc.mockResolvedValue({
      data: [{ patient_id: 'patient-1', last_visit: '2026-12-02' }],
      error: null
    });
    api.patients.invalidateLastVisits();

    await expect(api.patients.getLastVisits('branch-1', ['patient-1']))
      .resolves.toEqual({ 'patient-1': '2026-12-02' });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('surfaces a missing migration with a clear message', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'function patient_last_visits does not exist' } });

    await expect(api.patients.getLastVisits('branch-1', ['patient-1']))
      .rejects.toThrow('Patient last visits are not installed yet. Apply the reliable last visit migration.');
  });

  it('skips the network entirely without patient ids', async () => {
    await expect(api.patients.getLastVisits('branch-1', [])).resolves.toEqual({});

    expect(rpc).not.toHaveBeenCalled();
  });
});
