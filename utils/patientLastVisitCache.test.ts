import { describe, expect, it, vi } from 'vitest';
import { createPatientLastVisitCache } from './patientLastVisitCache';

const buildCache = (values: Record<string, string | null> = {}, ttlMs = 30_000) => {
  let currentTime = 1_000;
  const fetchLastVisits = vi.fn(async (_locationId: string, patientIds: string[]) => {
    const result: Record<string, string | null> = {};
    patientIds.forEach((patientId) => {
      result[patientId] = values[patientId] ?? null;
    });
    return result;
  });
  const cache = createPatientLastVisitCache({ fetchLastVisits, ttlMs, now: () => currentTime });
  return {
    cache,
    fetchLastVisits,
    advance: (milliseconds: number) => { currentTime += milliseconds; }
  };
};

describe('patient last visit cache', () => {
  it('serves a patient from memory instead of repeating the request', async () => {
    const { cache, fetchLastVisits } = buildCache({ 'patient-1': '2026-10-20' });

    await expect(cache.load('branch-1', ['patient-1'])).resolves.toEqual({ 'patient-1': '2026-10-20' });
    await expect(cache.load('branch-1', ['patient-1'])).resolves.toEqual({ 'patient-1': '2026-10-20' });

    expect(fetchLastVisits).toHaveBeenCalledTimes(1);
  });

  it('requests only the patients a page has not loaded yet', async () => {
    const { cache, fetchLastVisits } = buildCache({
      'patient-1': '2026-10-20',
      'patient-2': '2026-11-01'
    });

    await cache.load('branch-1', ['patient-1']);
    await expect(cache.load('branch-1', ['patient-1', 'patient-2']))
      .resolves.toEqual({ 'patient-1': '2026-10-20', 'patient-2': '2026-11-01' });

    expect(fetchLastVisits).toHaveBeenCalledTimes(2);
    expect(fetchLastVisits.mock.calls[1][1]).toEqual(['patient-2']);
  });

  it('re-reads a patient once the value expires', async () => {
    const { cache, fetchLastVisits, advance } = buildCache({ 'patient-1': '2026-10-20' });

    await cache.load('branch-1', ['patient-1']);
    advance(29_000);
    await cache.load('branch-1', ['patient-1']);
    expect(fetchLastVisits).toHaveBeenCalledTimes(1);

    advance(2_000);
    await cache.load('branch-1', ['patient-1']);
    expect(fetchLastVisits).toHaveBeenCalledTimes(2);
  });

  it('keeps a patient without visits distinct from an unknown patient', async () => {
    const { cache } = buildCache();

    await expect(cache.load('branch-1', ['patient-9'])).resolves.toEqual({ 'patient-9': null });
  });

  it('splits a large page into bounded requests', async () => {
    const { cache, fetchLastVisits } = buildCache();
    const patientIds = Array.from({ length: 130 }, (_, index) => `patient-${index}`);

    await cache.load('branch-1', patientIds);

    expect(fetchLastVisits.mock.calls.map((call) => call[1].length)).toEqual([100, 30]);
  });

  it('shares one request between identical concurrent loads', async () => {
    let release: (() => void) | undefined;
    const fetchLastVisits = vi.fn((_locationId: string, patientIds: string[]) => new Promise<Record<string, string | null>>((resolve) => {
      release = () => resolve(Object.fromEntries(patientIds.map((patientId) => [patientId, '2026-10-20'])));
    }));
    const cache = createPatientLastVisitCache({ fetchLastVisits });

    const first = cache.load('branch-1', ['patient-1']);
    const second = cache.load('branch-1', ['patient-1']);
    release?.();

    await expect(Promise.all([first, second])).resolves.toEqual([
      { 'patient-1': '2026-10-20' },
      { 'patient-1': '2026-10-20' }
    ]);
    expect(fetchLastVisits).toHaveBeenCalledTimes(1);
  });

  it('never mixes branches', async () => {
    const { cache, fetchLastVisits } = buildCache({ 'patient-1': '2026-10-20' });

    await cache.load('branch-1', ['patient-1']);
    await cache.load('branch-2', ['patient-1']);

    expect(fetchLastVisits).toHaveBeenCalledTimes(2);
    expect(fetchLastVisits.mock.calls.map((call) => call[0])).toEqual(['branch-1', 'branch-2']);
  });

  it('drops cached dates so a saved visit is re-read', async () => {
    const { cache, fetchLastVisits } = buildCache({ 'patient-1': '2026-10-20' });

    await cache.load('branch-1', ['patient-1']);
    cache.invalidate();
    await cache.load('branch-1', ['patient-1']);

    expect(fetchLastVisits).toHaveBeenCalledTimes(2);
  });

  it('sends no request and reports nothing without patients', async () => {
    const { cache, fetchLastVisits } = buildCache();

    await expect(cache.load('branch-1', [])).resolves.toEqual({});
    await expect(cache.load('branch-1', ['', ''])).resolves.toEqual({});

    expect(fetchLastVisits).not.toHaveBeenCalled();
  });
});
