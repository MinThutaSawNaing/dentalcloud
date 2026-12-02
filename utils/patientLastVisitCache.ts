/**
 * Per-patient memo for "last visit" dates.
 *
 * The appointment tab only asks for the patients on the current page, and those
 * pages overlap heavily while paging, filtering or switching tabs. A visit date
 * only changes when a visit is recorded, so entries are kept per patient: a page
 * change requests only patients that were never loaded, identical concurrent
 * requests share one call, and expired entries are refreshed in place.
 */

export type PatientLastVisitMap = Record<string, string | null>;

export interface PatientLastVisitCacheOptions {
  /** Loads the given patient ids for one branch. */
  fetchLastVisits: (locationId: string, patientIds: string[]) => Promise<PatientLastVisitMap>;
  /** How long a resolved value stays fresh. Defaults to the app-wide 30s window. */
  ttlMs?: number;
  /** Maximum ids per request; the RPC is bounded server-side as well. */
  batchSize?: number;
  /** Injectable clock so expiry can be tested without waiting. */
  now?: () => number;
}

export interface PatientLastVisitCache {
  load: (locationId: string, patientIds: string[]) => Promise<PatientLastVisitMap>;
  /** Drops cached dates so the next load re-reads them (e.g. after a visit is saved). */
  invalidate: (locationId?: string) => void;
}

const DEFAULT_TTL_MS = 30_000;
const MAX_BATCH_SIZE = 100;

export const createPatientLastVisitCache = ({
  fetchLastVisits,
  ttlMs = DEFAULT_TTL_MS,
  batchSize = MAX_BATCH_SIZE,
  now = () => Date.now()
}: PatientLastVisitCacheOptions): PatientLastVisitCache => {
  const entries = new Map<string, { value: string | null; expiresAt: number }>();
  const inFlight = new Map<string, Promise<void>>();
  const entryKey = (locationId: string, patientId: string) => `${locationId}\u0000${patientId}`;

  const runBatch = (locationId: string, batch: string[]): Promise<void> => {
    const batchKey = `${locationId}\u0000${batch.join(',')}`;
    const pending = inFlight.get(batchKey);
    if (pending) return pending;

    const request = fetchLastVisits(locationId, batch)
      .then((result) => {
        const expiresAt = now() + ttlMs;
        batch.forEach((patientId) => {
          entries.set(entryKey(locationId, patientId), { value: result[patientId] ?? null, expiresAt });
        });
      })
      .finally(() => {
        if (inFlight.get(batchKey) === request) inFlight.delete(batchKey);
      });
    inFlight.set(batchKey, request);
    return request;
  };

  return {
    async load(locationId, patientIds) {
      const uniqueIds = [...new Set(patientIds.filter(Boolean))];
      const result: PatientLastVisitMap = {};
      if (uniqueIds.length === 0) return result;

      const currentTime = now();
      const missingIds: string[] = [];
      uniqueIds.forEach((patientId) => {
        const entry = entries.get(entryKey(locationId, patientId));
        if (entry && entry.expiresAt > currentTime) {
          result[patientId] = entry.value;
        } else {
          missingIds.push(patientId);
        }
      });

      if (missingIds.length > 0) {
        const batches: string[][] = [];
        for (let index = 0; index < missingIds.length; index += batchSize) {
          batches.push(missingIds.slice(index, index + batchSize));
        }
        await Promise.all(batches.map((batch) => runBatch(locationId, batch)));
        missingIds.forEach((patientId) => {
          result[patientId] = entries.get(entryKey(locationId, patientId))?.value ?? null;
        });
      }

      return result;
    },

    invalidate(locationId) {
      if (locationId === undefined) {
        entries.clear();
        return;
      }
      const prefix = `${locationId}\u0000`;
      for (const key of [...entries.keys()]) {
        if (key.startsWith(prefix)) entries.delete(key);
      }
    }
  };
};
