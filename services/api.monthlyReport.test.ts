import { beforeEach, describe, expect, it, vi } from 'vitest';

const queryCalls = vi.hoisted(() => [] as Array<{ table: string; select: string; filters: Array<[string, ...unknown[]]> }>);

const supabaseMock = vi.hoisted(() => ({
  from: vi.fn((table: string) => {
    const call = { table, select: '', filters: [] as Array<[string, ...unknown[]]> };
    queryCalls.push(call);
    const query: any = {
      select: vi.fn((columns: string) => {
        call.select = columns;
        return query;
      }),
      gte: vi.fn((...args: unknown[]) => { call.filters.push(['gte', ...args]); return query; }),
      lte: vi.fn((...args: unknown[]) => { call.filters.push(['lte', ...args]); return query; }),
      eq: vi.fn((...args: unknown[]) => { call.filters.push(['eq', ...args]); return query; }),
      in: vi.fn((...args: unknown[]) => { call.filters.push(['in', ...args]); return query; }),
      order: vi.fn(() => query),
      range: vi.fn(() => query),
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
        const execute = async () => {
          if (table === 'payments') {
            return {
              data: [{
                id: 'pay-dec-installment',
                location_id: 'loc-1',
                patient_id: 'patient-prior',
                amount: 100000,
                cleared_amount: 100000,
                remaining_balance: 430000,
                payment_method: 'MMQR',
                payment_status: 'PARTIAL',
                treatment_ids: [],
                receipt_number: 'REC-20261204-003981',
                payment_date: '2026-12-04',
                created_at: '2026-12-04T04:27:10Z',
                patients: {
                  name: 'Ma Phyo Yatu Khit',
                  age: 12,
                  phone: '09975541261',
                  city: 'Yangon',
                  township: 'North Dagon',
                  balance: 430000,
                  patient_type: 'OPT(ONP)'
                }
              }],
              error: null
            };
          }
          if (table === 'treatments') {
            const isHistoryLookup = call.filters.some(([op]) => op === 'in');
            if (!isHistoryLookup) return { data: [], error: null };
            return {
              data: [{
                id: 'tx-july',
                location_id: 'loc-1',
                patient_id: 'patient-prior',
                doctor_id: 'doc-1',
                teeth: [],
                description: 'Follow Up',
                cost: 630000,
                doctor_earnings: 0,
                date: '2026-07-18',
                patients: {
                  name: 'Ma Phyo Yatu Khit',
                  age: 12,
                  phone: '09975541261',
                  city: 'Yangon',
                  township: 'North Dagon',
                  patient_type: 'OPT(ONP)'
                },
                doctors: { name: 'Dr. Ortho' }
              }],
              error: null
            };
          }
          return { data: [], error: null };
        };
        return execute().then(resolve, reject);
      }
    };
    return query;
  })
}));

vi.mock('./supabase', () => ({
  supabase: supabaseMock,
  supabaseUrl: '',
  supabaseAnonKey: ''
}));

import { api } from './api';

describe('monthly report API loaders', () => {
  beforeEach(() => {
    queryCalls.length = 0;
    vi.clearAllMocks();
  });

  it('loads all period payments with patient demographics for the selected branch and dates', async () => {
    const payments = await api.finance.getMonthlyReportPeriodPayments({
      locationId: 'loc-1',
      dateFrom: '2026-12-04',
      dateTo: '2026-12-04'
    });

    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({
      id: 'pay-dec-installment',
      patientId: 'patient-prior',
      patient_name: 'Ma Phyo Yatu Khit',
      patient_age: 12,
      patient_phone: '09975541261',
      patient_city: 'Yangon',
      patient_township: 'North Dagon',
      patient_type: 'OPT(ONP)',
      amount: 100000,
      date: '2026-12-04'
    });
    expect(queryCalls[0].filters).toEqual([
      ['gte', 'payment_date', '2026-12-04'],
      ['lte', 'payment_date', '2026-12-04'],
      ['eq', 'location_id', 'loc-1']
    ]);
  });

  it('loads prior allocation records for extra payment-only patients even when no treatments occurred in period', async () => {
    const result = await api.treatments.getMonthlyReportRecords({
      locationId: 'loc-1',
      dateFrom: '2026-12-04',
      dateTo: '2026-12-04',
      extraPatientIds: ['patient-prior']
    });

    expect(result.records).toEqual([]);
    expect(result.allocationRecords).toHaveLength(1);
    expect(result.allocationRecords[0]).toMatchObject({
      id: 'tx-july',
      patient_id: 'patient-prior',
      patient_name: 'Ma Phyo Yatu Khit',
      doctor_name: 'Dr. Ortho'
    });
  });
});
