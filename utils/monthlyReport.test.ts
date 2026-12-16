import { describe, expect, it } from 'vitest';
import type { PaymentRecord, TreatmentCostSummary } from '../types';
import { buildMonthlyReport, chunkMonthlyReportPatientIds, groupMonthlyReportDetailRows, MONTHLY_REPORT_PATIENT_BATCH_SIZE, monthlyReportFilename, type MonthlyReportSourceRecord } from './monthlyReport';

const record = (overrides: Partial<MonthlyReportSourceRecord> = {}): MonthlyReportSourceRecord => ({
  id: 'treatment-1', location_id: 'location-1', patient_id: 'patient-1', patient_name: 'Aye Aye',
  patient_age: 35, patient_phone: '0912345', patient_city: 'Yangon', patient_township: 'Bahan', patient_type: 'Walk-in',
  doctor_name: 'Doctor One', teeth: [], description: 'Crown', cost: 100, doctorEarnings: 20, date: '2026-07-10',
  ...overrides
});

const payment = (overrides: Partial<PaymentRecord> = {}): PaymentRecord => ({
  id: 'payment-1', patientId: 'patient-1', amount: 60, clearedAmount: 60, treatmentIds: ['treatment-1'],
  date: '2026-07-10', type: 'PARTIAL', remainingBalance: 40, ...overrides
});

const costs = (overrides: Partial<TreatmentCostSummary> = {}): TreatmentCostSummary => ({
  auditLogId: 'audit-1', materialTotal: 10, materialItemCount: 1, labTotal: 5, labItemCount: 1,
  specialDoctorTotal: 0, specialDoctorItemCount: 0, totalAmount: 15, itemCount: 2, ...overrides
});

describe('monthly report', () => {
  it('deduplicates and limits patient batches to production-safe request sizes', () => {
    const ids = [...Array.from({ length: 45 }, (_, index) => `patient-${index}`), 'patient-0', ''];
    const batches = chunkMonthlyReportPatientIds(ids);
    expect(batches.map(batch => batch.length)).toEqual([20, 20, 5]);
    expect(Math.max(...batches.map(batch => batch.length))).toBe(MONTHLY_REPORT_PATIENT_BATCH_SIZE);
    expect(batches.flat()).toHaveLength(45);
  });

  it('calculates payment, treatment balance, total cost, and production-based net profit', () => {
    const report = buildMonthlyReport({ records: [record()], payments: [payment()], costSummaries: { 'treatment-1': costs({ specialDoctorTotal: 15, specialDoctorItemCount: 1, totalAmount: 30, itemCount: 3 }) } });
    expect(report.rows[0]).toMatchObject({ city: 'Yangon', township: 'Bahan', cost: 100, payment: 60, balance: 40, materialCost: 10, labCost: 5, specialDoctorCost: 15, doctorCost: 20, totalCost: 50, netProfit: 50, netMargin: 0.5 });
    expect(report.summary).toMatchObject({ treatmentCount: 1, patientCount: 1, production: 100, payment: 60, balance: 40, specialDoctorCost: 15, totalCost: 50, netProfit: 50, collectionRate: 0.6 });
  });

  it('keeps production on the treatment date and shows later balance collection as zero-cost detail', () => {
    const treatment = record({ id: 'treatment-1', cost: 250000, date: '2026-09-16' });
    const report = buildMonthlyReport({
      records: [treatment],
      allocationRecords: [treatment],
      payments: [
        payment({ id: 'payment-1', amount: 100000, clearedAmount: 100000, date: '2026-09-16' }),
        payment({ id: 'payment-2', amount: 150000, clearedAmount: 150000, date: '2026-09-25' })
      ],
      costSummaries: {},
      dateFrom: '2026-09-01',
      dateTo: '2026-09-30'
    });

    const detailRows = groupMonthlyReportDetailRows(report.detailRows || []);
    expect(detailRows.map(row => ({ date: row.date, cost: row.cost, payment: row.payment, balance: row.balance }))).toEqual([
      { date: '2026-09-16', cost: 250000, payment: 100000, balance: 0 },
      { date: '2026-09-25', cost: 0, payment: 150000, balance: 0 }
    ]);
    expect(report.summary).toMatchObject({ treatmentCount: 1, production: 250000, payment: 250000 });
  });

  it('allocates a shared payment proportionally and never overpays a treatment', () => {
    const report = buildMonthlyReport({
      records: [record(), record({ id: 'treatment-2', cost: 300, description: 'Implant' })],
      payments: [payment({ amount: 200, clearedAmount: 200, treatmentIds: ['treatment-1', 'treatment-2'] })],
      costSummaries: {}
    });
    expect(report.rows.map(row => row.payment)).toEqual([50, 150]);
    expect(report.summary.balance).toBe(200);
  });

  it('preserves actual daily receipts even when the last receipt exceeds remaining treatment debt', () => {
    const report = buildMonthlyReport({
      records: [record({ cost: 270000, date: '2026-07-10' })],
      payments: [170000, 50000, 100000].map((amount, index) => payment({
        id: `payment-${index}`, amount, clearedAmount: amount, date: `2026-07-${10 + index}`
      })),
      costSummaries: {}, dateFrom: '2026-07-01', dateTo: '2026-07-31'
    });

    expect(report.detailRows?.map(row => row.payment)).toEqual([170000, 50000, 100000]);
    expect(report.summary).toMatchObject({ payment: 270000, balance: 0, periodCollected: 320000 });
  });

  it('does not double-count same-day receivables and reconciles them to the closing treatment balance', () => {
    const report = buildMonthlyReport({
      records: [record(), record({ id: 'treatment-2', cost: 200 })],
      payments: [payment({ amount: 150, clearedAmount: 150, treatmentIds: ['treatment-1', 'treatment-2'] })],
      costSummaries: {}
    });

    expect(groupMonthlyReportDetailRows(report.detailRows || [])[0]).toMatchObject({ payment: 150, balance: 150 });
    expect(report.summary.balance).toBe(150);
  });

  it('separates full mixed-receipt collections from treatment-only allocation and excludes out-of-period receipts', () => {
    const mixed = payment({
      id: 'mixed', amount: 150, clearedAmount: 150,
      receiptSnapshot: {
        treatments: [{ id: 'treatment-1', finalCost: 100 }],
        medicines: [{ id: 'sale-1', totalPrice: 40 }],
        payment: { serviceFeeAmount: 10 }
      } as PaymentRecord['receiptSnapshot']
    });
    const report = buildMonthlyReport({
      records: [record({ cost: 1000 })],
      payments: [
        payment({ id: 'earlier', amount: 50, clearedAmount: 50, date: '2026-06-30' }),
        mixed, { ...mixed },
        payment({ id: 'outside-scope', amount: 999, clearedAmount: 999, treatmentIds: ['other-branch-treatment'] })
      ],
      costSummaries: {}, dateFrom: '2026-07-01', dateTo: '2026-07-31'
    });

    expect(report.summary).toMatchObject({ payment: 150, balance: 850, periodCollected: 150, paymentOnlyPatientCount: 0, paymentOnlyCollected: 0 });
    expect(report.detailRows).toHaveLength(1);
    expect(report.detailRows?.[0]).toMatchObject({ payment: 150, balance: 850 });
  });

  it('includes patients who only made a prior-treatment balance/installment payment in the period', () => {
    const priorTreatment = record({
      id: 'treatment-july',
      patient_id: 'patient-prior',
      patient_name: 'Ma Phyo Yatu Khit',
      patient_age: 12,
      patient_phone: '09975541261',
      patient_city: 'Yangon',
      patient_township: 'North Dagon',
      patient_type: 'OPT(ONP)',
      doctor_name: 'Dr. Ortho',
      description: 'Follow Up',
      cost: 630000,
      date: '2026-07-18'
    });
    const decTreatment = record({
      id: 'treatment-dec',
      patient_id: 'patient-dec',
      patient_name: 'Aye Aye',
      cost: 200000,
      date: '2026-12-04'
    });

    const report = buildMonthlyReport({
      records: [decTreatment],
      allocationRecords: [priorTreatment, decTreatment],
      payments: [
        payment({
          id: 'pay-july',
          patientId: 'patient-prior',
          amount: 100000,
          clearedAmount: 100000,
          treatmentIds: ['treatment-july'],
          paymentMethod: 'CASH',
          date: '2026-07-18'
        }),
        payment({
          id: 'pay-dec-installment',
          patientId: 'patient-prior',
          amount: 100000,
          clearedAmount: 100000,
          treatmentIds: [],
          paymentMethod: 'MMQR',
          date: '2026-12-04'
        }),
        payment({
          id: 'pay-dec-treatment',
          patientId: 'patient-dec',
          amount: 200000,
          clearedAmount: 200000,
          treatmentIds: ['treatment-dec'],
          paymentMethod: 'CASH',
          date: '2026-12-04'
        }),
        payment({
          id: 'pay-other-branch-linked',
          patientId: 'patient-other-branch',
          amount: 50000,
          clearedAmount: 50000,
          treatmentIds: ['other-branch-treatment'],
          paymentMethod: 'CASH',
          date: '2026-12-04'
        })
      ],
      costSummaries: {},
      dateFrom: '2026-12-04',
      dateTo: '2026-12-04'
    });

    expect(report.rows).toHaveLength(1);
    expect(report.summary).toMatchObject({
      treatmentCount: 1,
      patientCount: 1,
      production: 200000,
      payment: 200000,
      balance: 0,
      periodCollected: 300000,
      paymentOnlyPatientCount: 1,
      paymentOnlyCollected: 100000,
      paymentBreakdown: {
        treatment: 300000,
        banking: 0,
        cash: 200000,
        otherMethods: 100000,
        unassigned: 0,
        serviceCharges: 0,
        otherReceipts: 0
      }
    });
    expect(report.detailRows).toHaveLength(2);
    const paymentOnlyRow = report.detailRows?.find(row => row.patientId === 'patient-prior');
    expect(paymentOnlyRow).toMatchObject({
      date: '2026-12-04',
      patientName: 'Ma Phyo Yatu Khit',
      age: 12,
      phone: '09975541261',
      city: 'Yangon',
      township: 'North Dagon',
      patientType: 'OPT(ONP)',
      treatment: 'Prior balance payment',
      doctor: 'Dr. Ortho',
      cost: 0,
      payment: 100000,
      balance: 0,
      isPaymentOnly: true
    });
  });

  it('includes payment-only patients with no treatment history using payment demographics even on zero-treatment days', () => {
    const report = buildMonthlyReport({
      records: [],
      allocationRecords: [],
      payments: [
        payment({
          id: 'pay-service-only',
          patientId: 'patient-service-only',
          patient_name: 'Daw Khin Htay Htay',
          patient_age: 63,
          patient_phone: '09895499436',
          patient_type: 'CSR',
          amount: 10000,
          clearedAmount: 10000,
          treatmentIds: [],
          paymentMethod: 'CASH',
          date: '2026-12-02',
          receiptSnapshot: { payment: { serviceFeeAmount: 10000 } } as PaymentRecord['receiptSnapshot']
        })
      ],
      costSummaries: {},
      dateFrom: '2026-12-02',
      dateTo: '2026-12-02'
    });

    expect(report.rows).toHaveLength(0);
    expect(report.detailRows).toHaveLength(1);
    expect(report.detailRows?.[0]).toMatchObject({
      date: '2026-12-02',
      patientName: 'Daw Khin Htay Htay',
      age: 63,
      phone: '09895499436',
      patientType: 'CSR',
      treatment: 'Service charge payment',
      doctor: 'Unassigned',
      cost: 0,
      payment: 10000,
      isPaymentOnly: true
    });
    expect(report.summary).toMatchObject({
      treatmentCount: 0,
      patientCount: 0,
      production: 0,
      periodCollected: 10000,
      paymentOnlyPatientCount: 1,
      paymentOnlyCollected: 10000
    });
  });

  it('keeps a receipt after treatment debt is fully paid and respects cleared-amount fallback', () => {
    const report = buildMonthlyReport({
      records: [record()],
      payments: [
        payment({ id: 'settled', amount: 100, clearedAmount: undefined }),
        payment({ id: 'extra', amount: 50, clearedAmount: undefined, date: '2026-07-11', treatmentIds: [] }),
        payment({ id: 'zero', amount: 100, clearedAmount: 0, date: '2026-07-12' })
      ],
      costSummaries: {}, dateFrom: '2026-07-01', dateTo: '2026-07-31'
    });

    expect(report.detailRows?.map(row => row.payment)).toEqual([100, 50]);
    expect(report.summary).toMatchObject({ payment: 100, balance: 0, periodCollected: 150 });
  });

  it('groups same-day split treatment payments and separately paid service charges without double-counting', () => {
    const report = buildMonthlyReport({
      records: [record({ cost: 200000 }), record({ id: 'treatment-2', cost: 50000 })],
      payments: [
        payment({ amount: 250000, clearedAmount: 250000, paymentMethod: 'MIXED', treatmentIds: ['treatment-1', 'treatment-2'], allocations: [
          { method: 'AYA_BANKING', amount: 125000 }, { method: 'KBZ_BANKING', amount: 75000 }, { method: 'CASH', amount: 50000 }
        ] }),
        payment({ id: 'service-fee', amount: 10000, clearedAmount: 10000, paymentMethod: 'CASH', treatmentIds: [],
          receiptSnapshot: { payment: { serviceFeeAmount: 10000 } } as PaymentRecord['receiptSnapshot'] })
      ],
      costSummaries: {}
    });
    const expected = { treatment: 250000, banking: 200000, cash: 50000, otherMethods: 0, unassigned: 0, serviceCharges: 10000, otherReceipts: 0 };
    expect(report.summary).toMatchObject({ periodCollected: 260000, payment: 250000, paymentBreakdown: expected });
    expect(groupMonthlyReportDetailRows(report.detailRows || [])).toMatchObject([{ payment: 260000, paymentBreakdown: expected }]);
  });

  it('does not guess which method covered service charges or medicines on a mixed receipt', () => {
    const report = buildMonthlyReport({
      records: [record()],
      payments: [payment({ amount: 150, clearedAmount: 150, date: '2026-07-11', paymentMethod: 'MIXED',
        receiptSnapshot: {
          treatments: [{ id: 'treatment-1', finalCost: 100 }], medicines: [{ totalPrice: 40 }],
          payment: { amountPaid: 150, serviceFeeAmount: 10, allocations: [
            { method: 'CB_BANKING', amount: 100 }, { method: 'CASH', amount: 50 }
          ] }
        } as PaymentRecord['receiptSnapshot'] })],
      costSummaries: {}, dateTo: '2026-07-11'
    });
    const expected = { treatment: 100, banking: 50, cash: 0, otherMethods: 0, unassigned: 50, serviceCharges: 10, otherReceipts: 40 };
    expect(report.summary.paymentBreakdown).toEqual(expected);
    expect(report.detailRows?.[1]).toMatchObject({ date: '2026-07-11', paymentBreakdown: expected });
  });

  it('deduplicates repeated payments and supports legacy oldest-balance allocation', () => {
    const shared = payment({ treatmentIds: [], date: '2026-07-12' });
    const report = buildMonthlyReport({ records: [record()], payments: [shared, { ...shared }], costSummaries: {} });
    expect(report.rows[0].payment).toBe(60);
  });

  it('does not reassign explicitly linked payments outside the report scope', () => {
    const report = buildMonthlyReport({
      records: [record()],
      payments: [payment({ treatmentIds: ['treatment-outside-report'] })],
      costSummaries: {}
    });

    expect(report.rows[0].payment).toBe(0);
  });

  it('reports losses and normalizes missing demographic data', () => {
    const report = buildMonthlyReport({
      records: [record({ patient_age: null, patient_phone: '', patient_city: '', patient_township: '', patient_type: null, doctor_name: '', doctorEarnings: 120 })],
      payments: [], costSummaries: {},
    });
    expect(report.rows[0]).toMatchObject({ age: null, phone: 'Not recorded', city: 'Not recorded', township: 'Not recorded', patientType: 'Not assigned', doctor: 'Unassigned', netProfit: -20 });
  });

  it('uses the report-scoped doctor earning supplied by the loader', () => {
    const report = buildMonthlyReport({ records: [record({ doctorEarnings: 12.5 })], payments: [], costSummaries: {} });
    expect(report.rows[0]).toMatchObject({ doctorCost: 12.5, totalCost: 12.5, netProfit: 87.5 });
  });

  it('builds ranked analysis groups and safe filenames', () => {
    const report = buildMonthlyReport({ records: [record(), record({ id: 'treatment-2', patient_id: 'patient-2', cost: 200 })], payments: [], costSummaries: {} });
    expect(report.byTreatment[0]).toMatchObject({ name: 'Crown', treatments: 2, patients: 2, production: 300 });
    expect(monthlyReportFilename({ dateFrom: '2026-07-01', dateTo: '2026-07-31', locationName: 'Yangon / Main', currency: 'MMK' }, 'xlsx'))
      .toBe('monthly-report-2026-07-01-to-2026-07-31-yangon-main.xlsx');
  });

  it('groups same-patient same-day treatment details without changing financial totals', () => {
    const report = buildMonthlyReport({
      records: [
        record(),
        record({ id: 'treatment-2', description: 'Filling', doctor_name: 'Doctor Two', cost: 200, doctorEarnings: 30 }),
        record({ id: 'treatment-3', description: 'Crown', cost: 50, doctorEarnings: 5 }),
        record({ id: 'treatment-4', description: 'Scaling', doctor_name: 'Doctor Two', cost: 150, doctorEarnings: 10 })
      ],
      payments: [payment({ amount: 250, clearedAmount: 250, treatmentIds: ['treatment-1', 'treatment-2', 'treatment-3', 'treatment-4'] })],
      costSummaries: {
        'treatment-1': costs(),
        'treatment-2': costs({ materialTotal: 20, labTotal: 0, totalAmount: 20 }),
        'treatment-3': costs({ materialTotal: 0, labTotal: 25, totalAmount: 25 }),
        'treatment-4': costs({ materialTotal: 5, labTotal: 0, totalAmount: 5 })
      }
    });

    const grouped = groupMonthlyReportDetailRows(report.rows);

    expect(report.rows).toHaveLength(4);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]).toMatchObject({
      treatmentIds: ['treatment-1', 'treatment-2', 'treatment-3', 'treatment-4'],
      treatmentCount: 4,
      treatment: 'Crown ×2; Filling; Scaling',
      doctor: 'Doctor One; Doctor Two',
      cost: 500,
      payment: 250,
      balance: 250,
      materialCost: 35,
      labCost: 30,
      doctorCost: 65,
      totalCost: 130,
      netProfit: 370,
      netMargin: 0.74
    });
    expect(grouped[0].cost).toBe(report.summary.production);
    expect(grouped[0].payment).toBe(report.summary.payment);
    expect(grouped[0].balance).toBe(report.summary.balance);
    expect(grouped[0].totalCost).toBe(report.summary.totalCost);
    expect(grouped[0].netProfit).toBe(report.summary.netProfit);
  });

  it('separates different patients with the same name and the same patient on different days', () => {
    const rows = buildMonthlyReport({
      records: [
        record(),
        record({ id: 'treatment-2', patient_id: 'patient-2', patient_name: 'Aye Aye' }),
        record({ id: 'treatment-3', date: '2026-07-11' })
      ],
      payments: [],
      costSummaries: {}
    }).rows;

    expect(groupMonthlyReportDetailRows(rows)).toHaveLength(3);
  });

  it('never merges rows with missing identity or malformed dates', () => {
    const rows = buildMonthlyReport({
      records: [
        record({ id: 'treatment-1', patient_id: '', date: '' }),
        record({ id: 'treatment-2', patient_id: 'patient-1', date: '2026-02-30' })
      ],
      payments: [],
      costSummaries: {}
    }).rows;

    expect(groupMonthlyReportDetailRows(rows).map(row => row.treatmentIds)).toEqual([
      ['treatment-1'],
      ['treatment-2']
    ]);
  });

  it('produces stable grouped labels and identifiers regardless of input order', () => {
    const rows = buildMonthlyReport({
      records: [
        record({ id: 'treatment-b', description: 'Filling', doctor_name: 'Doctor Two' }),
        record({ id: 'treatment-a', description: 'Crown', doctor_name: 'Doctor One' })
      ],
      payments: [],
      costSummaries: {}
    }).rows;

    expect(groupMonthlyReportDetailRows([...rows].reverse())[0]).toMatchObject({
      treatmentIds: ['treatment-a', 'treatment-b'],
      treatment: 'Crown; Filling',
      doctor: 'Doctor One; Doctor Two'
    });
  });
});
