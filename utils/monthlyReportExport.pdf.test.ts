import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PaymentRecord } from '../types';
import { buildMonthlyReport } from './monthlyReport';

const pdf = vi.hoisted(() => ({
  internal: { pageSize: { width: 420, height: 297 } },
  setFillColor: vi.fn(), rect: vi.fn(), setFontSize: vi.fn(), setTextColor: vi.fn(),
  text: vi.fn(), setDrawColor: vi.fn(), roundedRect: vi.fn(), addPage: vi.fn(),
  getNumberOfPages: vi.fn(() => 2), setPage: vi.fn(), line: vi.fn(), save: vi.fn()
}));

vi.mock('jspdf', () => ({ default: class { constructor() { return pdf; } } }));
vi.mock('jspdf-autotable', () => ({ default: vi.fn() }));

import autoTable from 'jspdf-autotable';
import { exportMonthlyReportToPDF } from './monthlyReportExport';

const metadata = {
  dateFrom: '2026-07-01', dateTo: '2026-07-31', locationName: 'Main', currency: 'MMK' as const
};

describe('monthly report PDF collection labels', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows full period receipts separately from the treatment collection rate', () => {
    const report = buildMonthlyReport({
      records: [{ id: 'treatment-1', location_id: 'location-1', patient_id: 'patient-1',
        patient_name: 'Test Patient', teeth: [], description: 'Crown', cost: 270000, date: '2026-07-10' }],
      payments: [170000, 50000, 100000].map((amount, index) => ({
        id: `payment-${index}`, patientId: 'patient-1', amount, treatmentIds: ['treatment-1'],
        date: `2026-07-${10 + index}`, type: 'PARTIAL' as const, remainingBalance: 0,
        paymentMethod: (['KBZ_BANKING', 'CASH', 'UNKNOWN'] as const)[index],
        receiptSnapshot: index === 0 ? { payment: { serviceFeeAmount: 10000 } } as PaymentRecord['receiptSnapshot'] : undefined
      })),
      costSummaries: {}, dateFrom: metadata.dateFrom, dateTo: metadata.dateTo
    });

    exportMonthlyReportToPDF(report, metadata);

    const text = pdf.text.mock.calls.map(call => call[0]);
    expect(text).toContain('PERIOD RECEIPTS');
    expect(text).toContain('TREATMENT COLLECTION RATE');
    expect(text.some(value => value.includes('not period receipts / charges'))).toBe(true);
    const detail = vi.mocked(autoTable).mock.calls[0][1];
    expect(detail.head[0][10]).toBe('Period Receipts');
    expect(detail.body.map(row => row[10])).toEqual(['170,000Ks', '50,000Ks', '100,000Ks']);
    const headers = detail.head[0];
    expect(Array.isArray(headers)).toBe(true);
    if (!Array.isArray(headers)) throw new Error('Expected an array of detail headers');
    expect(new Set(headers).size).toBe(headers.length);
    expect(text).toContain('Payment Breakdown');
    const paymentTable = vi.mocked(autoTable).mock.calls[1][1];
    expect(paymentTable.head[0]).toEqual(expect.arrayContaining(['Banking', 'Cash', 'Service Charges']));
    expect(paymentTable.foot[0]).toEqual(['REPORT TOTAL', '', '160,000Ks', '50,000Ks', '0Ks', '100,000Ks', '310,000Ks', '10,000Ks', '0Ks', '320,000Ks']);
    expect(pdf.save).toHaveBeenCalledOnce();
  });

  it('includes payment-only patients in the detail table, payment breakdown, and dedicated balance-only section', () => {
    const report = buildMonthlyReport({
      records: [{
        id: 'treatment-dec', location_id: 'location-1', patient_id: 'patient-dec',
        patient_name: 'Aye Aye', teeth: [], description: 'Crown', cost: 200000, date: '2026-12-04'
      }],
      allocationRecords: [
        {
          id: 'treatment-july', location_id: 'location-1', patient_id: 'patient-prior',
          patient_name: 'Ma Phyo Yatu Khit', patient_age: 12, patient_phone: '09975541261',
          patient_city: 'Yangon', patient_township: 'North Dagon', patient_type: 'OPT(ONP)',
          doctor_name: 'Dr. Ortho', teeth: [], description: 'Follow Up', cost: 630000, date: '2026-07-18'
        },
        {
          id: 'treatment-dec', location_id: 'location-1', patient_id: 'patient-dec',
          patient_name: 'Aye Aye', teeth: [], description: 'Crown', cost: 200000, date: '2026-12-04'
        }
      ],
      payments: [
        {
          id: 'pay-dec', patientId: 'patient-dec', amount: 200000, clearedAmount: 200000,
          treatmentIds: ['treatment-dec'], date: '2026-12-04', type: 'FULL', remainingBalance: 0, paymentMethod: 'CASH'
        },
        {
          id: 'pay-prior', patientId: 'patient-prior', amount: 100000, clearedAmount: 100000,
          treatmentIds: [], date: '2026-12-04', type: 'PARTIAL', remainingBalance: 430000, paymentMethod: 'MMQR'
        }
      ],
      costSummaries: {}, dateFrom: '2026-12-04', dateTo: '2026-12-04'
    });

    exportMonthlyReportToPDF(report, { ...metadata, dateFrom: '2026-12-04', dateTo: '2026-12-04' });

    const text = pdf.text.mock.calls.map(call => call[0]);
    expect(text).toContain('Balance / Payment-Only Patients (No Treatment in Period)');
    const detail = vi.mocked(autoTable).mock.calls[0][1];
    expect(detail.body).toEqual(expect.arrayContaining([
      expect.arrayContaining(['2026-12-04', 'Ma Phyo Yatu Khit', '12', '09975541261', 'Yangon', 'North Dagon', 'OPT(ONP)', 'Prior balance payment', 'Dr. Ortho', '0Ks', '100,000Ks'])
    ]));
    const paymentTable = vi.mocked(autoTable).mock.calls[1][1];
    expect(paymentTable.foot[0]).toEqual(['REPORT TOTAL', '', '0Ks', '200,000Ks', '100,000Ks', '0Ks', '300,000Ks', '0Ks', '0Ks', '300,000Ks']);
    const balanceOnlyTable = vi.mocked(autoTable).mock.calls[2][1];
    expect(balanceOnlyTable.body).toEqual([
      ['2026-12-04', 'Ma Phyo Yatu Khit', '12', '09975541261', 'Yangon', 'North Dagon', 'OPT(ONP)', 'Prior balance payment', 'Dr. Ortho', '100,000Ks']
    ]);
    expect(balanceOnlyTable.foot[0]).toEqual(['SUBTOTAL', '1 patient', '', '', '', '', '', '', '', '100,000Ks']);
  });
});