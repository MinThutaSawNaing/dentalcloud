import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx-js-style';
import type { PaymentRecord } from '../types';
import { buildMonthlyReport, type MonthlyReport, type MonthlyReportMetadata } from './monthlyReport';
import { buildMonthlyReportExcelWorkbook } from './monthlyReportExport';

const metadata: MonthlyReportMetadata = {
  dateFrom: '2026-07-01',
  dateTo: '2026-07-31',
  locationName: 'Yangon Main',
  currency: 'MMK',
  generatedAt: new Date('2026-08-01T09:30:00Z')
};

const report: MonthlyReport = {
  rows: [{
    treatmentId: 'treatment-1', date: '2026-07-10', patientId: 'patient-1', patientName: 'Aye Aye', age: 35,
    phone: '0912345', city: 'Yangon', township: 'Bahan', patientType: 'Walk-in', treatment: 'Crown', doctor: 'Doctor One',
    cost: 100000, payment: 60000, balance: 40000, materialCost: 10000, labCost: 5000, specialDoctorCost: 0, doctorCost: 20000,
    totalCost: 35000, netProfit: 65000, netMargin: 0.65
  }],
  summary: {
    treatmentCount: 1, patientCount: 1, production: 100000, payment: 60000, balance: 40000,
    materialCost: 10000, labCost: 5000, specialDoctorCost: 0, doctorCost: 20000, totalCost: 35000, netProfit: 65000,
    netMargin: 0.65, collectionRate: 0.6
  },
  byTreatment: [{ name: 'Crown', treatments: 1, patients: 1, production: 100000, payment: 60000, totalCost: 35000, netProfit: 65000, netMargin: 0.65 }],
  byDoctor: [{ name: 'Doctor One', treatments: 1, patients: 1, production: 100000, payment: 60000, totalCost: 35000, netProfit: 65000, netMargin: 0.65 }],
  byPatientType: [{ name: 'Walk-in', treatments: 1, patients: 1, production: 100000, payment: 60000, totalCost: 35000, netProfit: 65000, netMargin: 0.65 }]
};

describe('monthly report Excel workbook', () => {
  it('distinguishes treatment charges from expenses with unique column headings', async () => {
    const workbook = await buildMonthlyReportExcelWorkbook(report, metadata);
    for (const name of workbook.SheetNames.filter(name => name !== 'Executive Summary')) {
      const headers = XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1 })[3] as string[];
      expect(new Set(headers).size).toBe(headers.length);
    }
  });

  it('writes full daily collections and reconciled totals to the actual XLSX file', async () => {
    const source = buildMonthlyReport({
      records: [{ id: 'treatment-1', location_id: 'location-1', patient_id: 'patient-1', patient_name: 'Aye Aye',
        teeth: [], description: 'Crown', cost: 270000, doctorEarnings: 20000, date: '2026-07-10' }],
      payments: [170000, 50000, 100000].map((amount, index) => ({
        id: `payment-${index}`, patientId: 'patient-1', amount, clearedAmount: amount,
        treatmentIds: ['treatment-1'], date: `2026-07-${10 + index}`, type: 'PARTIAL' as const, remainingBalance: 0,
        paymentMethod: (['KBZ_BANKING', 'CASH', 'UNKNOWN'] as const)[index],
        receiptSnapshot: index === 0 ? { payment: { serviceFeeAmount: 10000 } } as PaymentRecord['receiptSnapshot'] : undefined
      })),
      costSummaries: {}, dateFrom: metadata.dateFrom, dateTo: metadata.dateTo
    });
    const workbook = await buildMonthlyReportExcelWorkbook(source, metadata);
    const reopened = XLSX.read(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer', cellNF: true });
    const detail = reopened.Sheets['Treatment Detail'];
    expect([detail.K5.v, detail.K6.v, detail.K7.v]).toEqual([170000, 50000, 100000]);
    expect(detail.K8.v).toBe(320000);
    expect(detail.L8.v).toBe(0);
    const summary = reopened.Sheets['Executive Summary'];
    expect(detail.K4.v).toBe('Period Receipts');
    expect(summary.D7.v).toBe('Period Receipts');
    expect(summary.E7.v).toBe(320000);
    expect(summary.E10.v).toBe(270000);
    expect(summary.E9.v).toBe(1);
    expect(summary.A16.v).toContain('full receipts');
    const breakdown = reopened.Sheets['Payment Breakdown'];
    expect(['C4', 'D4', 'F4', 'H4', 'J4'].map(cell => breakdown[cell].v))
      .toEqual(['Banking', 'Cash', 'Method Unassigned', 'Service Charges', 'Total Receipts']);
    expect(['C8', 'D8', 'F8', 'G8', 'H8', 'J8'].map(cell => breakdown[cell].v))
      .toEqual([160000, 50000, 100000, 310000, 10000, 320000]);
    for (const name of ['By Treatment', 'By Clinician', 'By Patient Type']) {
      expect(reopened.Sheets[name].E5.v).toBe(270000);
    }
  });

  it('builds a structured, readable workbook with professional report sections', async () => {
    const workbook = await buildMonthlyReportExcelWorkbook(report, metadata);

    expect(workbook.SheetNames).toEqual([
      'Executive Summary', 'Treatment Detail', 'By Treatment', 'By Clinician', 'By Patient Type'
    ]);

    const summary = workbook.Sheets['Executive Summary'];
    expect(summary.A1.v).toBe('MONTHLY TREATMENT & PROFITABILITY REPORT');
    expect(summary.A5.v).toBe('REPORT VOLUME');
    expect(summary.D5.v).toBe('REVENUE & COLLECTIONS');
    expect(summary.G5.v).toBe('COSTS & PROFITABILITY');
    expect(summary.E6.z).toBe('#,##0" Ks"');
    expect(summary.E9.z).toBe('0.0%');
    expect(summary.H11.z).toBe('#,##0" Ks"');
    expect(summary.H11.v).toBe(65000);
    expect(summary.H12.z).toBe('0.0%');
    expect(summary.H12.v).toBe(0.65);
    expect(summary.E10.z).toBe('#,##0" Ks"');
    expect(summary.A1.s).toMatchObject({
      fill: { patternType: 'solid', fgColor: { rgb: '0F172A' } },
      font: { bold: true, color: { rgb: 'FFFFFF' } }
    });
    expect(summary.A5.s).toMatchObject({
      fill: { patternType: 'solid', fgColor: { rgb: '4F46E5' } },
      border: { bottom: { style: 'medium' } }
    });
    expect(summary.H11.s).toMatchObject({
      fill: { patternType: 'solid', fgColor: { rgb: 'DCFCE7' } },
      font: { color: { rgb: '166534' } }
    });
    expect(summary['!merges']).toHaveLength(10);
    expect(summary.A14.v).toBe('REPORT DEFINITION');
    expect(summary.A16.v).toContain('Actual period receipts are unavailable');
    expect(summary.D7.v).toBe('Allocated Treatment Payment');
    expect(workbook.Sheets['Treatment Detail'].K4.v).toBe('Allocated Treatment Payment');
    expect(summary.A17.v).toContain('not the patient account balance');
    expect(summary['!freeze']).toMatchObject({ ySplit: 4, topLeftCell: 'A5' });

    const detail = workbook.Sheets['Treatment Detail'];
    expect(detail.A4.v).toBe('Activity Date');
    expect(detail.B4.v).toBe('Patient Name');
    expect(detail.F4.v).toBe('Township');
    expect(detail.F5.v).toBe('Bahan');
    expect(detail.J4.v).toBe('Treatment Charges');
    expect(detail.L4.v).toBe('Closing Treatment Balance');
    expect(detail.P4.v).toBe('Doctor Commission');
    expect(detail.Q4.v).toBe('Total Expenses');
    expect(detail.A6.v).toBe('REPORT TOTAL');
    expect(detail.J5.z).toBe('#,##0" Ks"');
    expect(detail.S5.z).toBe('0.0%');
    expect(detail.A4.s).toMatchObject({
      fill: { patternType: 'solid', fgColor: { rgb: '4F46E5' } },
      border: { left: { style: 'medium' } }
    });
    expect(detail.A5.s).toMatchObject({ border: { bottom: { style: 'thin' } } });
    expect(detail.R5.s).toMatchObject({ fill: { fgColor: { rgb: 'DCFCE7' } } });
    expect(detail.B6.s).toMatchObject({
      fill: { patternType: 'solid', fgColor: { rgb: 'E2E8F0' } },
      border: { top: { style: 'medium' }, bottom: { style: 'medium' } }
    });
    expect(detail.A6.s).toMatchObject({
      fill: { patternType: 'solid', fgColor: { rgb: 'E2E8F0' } },
      border: { top: { style: 'medium' } }
    });
    expect(detail['!autofilter']).toEqual({ ref: 'A4:S5' });
    expect(detail['!freeze']).toMatchObject({ ySplit: 4, topLeftCell: 'A5' });
    expect(detail['!cols'][7].wch).toBe(32);

    const clinician = workbook.Sheets['By Clinician'];
    expect(clinician.A1.v).toBe('CLINICIAN PERFORMANCE');
    expect(clinician.A4.v).toBe('Clinician');
    expect(clinician.D4.v).toBe('Treatment Charges');
    expect(clinician.E4.v).toBe('Allocated Treatment Payment');
    expect(clinician.F4.v).toBe('Total Expenses');
    expect(clinician.A6.v).toBe('REPORT TOTAL');
  });

  it('preserves report labels and numeric formats in the written XLSX file', async () => {
    const workbook = await buildMonthlyReportExcelWorkbook(report, metadata);
    const file = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx', compression: true, cellStyles: true });
    const reopened = XLSX.read(file, { type: 'buffer', cellNF: true, cellStyles: true });
    const detail = reopened.Sheets['Treatment Detail'];

    expect(detail.B5.v).toBe('Aye Aye');
    expect(detail.F5.v).toBe('Bahan');
    expect(detail.J5.v).toBe(100000);
    expect(detail.J5.z).toBe('#,##0" Ks"');
    expect(detail.S5.v).toBe(0.65);
    expect(detail.S5.z).toBe('0.0%');
    expect(detail.A4.s?.fgColor?.rgb).toBe('4F46E5');
    expect(detail.R5.s?.fgColor?.rgb).toBe('DCFCE7');
    expect(detail.A6.v).toBe('REPORT TOTAL');
    expect(reopened.Props?.Title).toBe('Monthly Treatment & Profitability Report');

    const uncompressed = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx', compression: false, cellStyles: true });
    const openXml = uncompressed.toString('utf8');
    expect(openXml).toContain('<borders count=');
    expect(openXml).toContain('style="medium"');
    expect(openXml).toContain('4F46E5');
    expect(openXml).toContain('CBD5E1');
  });

  it('keeps empty reporting periods structured and filterable', async () => {
    const emptyReport: MonthlyReport = {
      rows: [],
      summary: {
        treatmentCount: 0, patientCount: 0, production: 0, payment: 0, balance: 0, materialCost: 0,
        labCost: 0, specialDoctorCost: 0, doctorCost: 0, totalCost: 0, netProfit: 0, netMargin: 0, collectionRate: 0
      },
      byTreatment: [],
      byDoctor: [],
      byPatientType: []
    };
    const workbook = await buildMonthlyReportExcelWorkbook(emptyReport, metadata);
    const detail = workbook.Sheets['Treatment Detail'];

    expect(detail.A4.v).toBe('Activity Date');
    expect(detail.A5.v).toBe('REPORT TOTAL');
    expect(detail.J5.v).toBe(0);
    expect(detail.J5.z).toBe('#,##0" Ks"');
    expect(detail['!autofilter']).toEqual({ ref: 'A4:S4' });
  });

  it('uses an explicit loss treatment without changing the underlying numeric value', async () => {
    const lossReport: MonthlyReport = {
      ...report,
      rows: [{ ...report.rows[0], netProfit: -5000, netMargin: -0.05 }],
      summary: { ...report.summary, netProfit: -5000, netMargin: -0.05 },
      byTreatment: [{ ...report.byTreatment[0], netProfit: -5000, netMargin: -0.05 }],
      byDoctor: [{ ...report.byDoctor[0], netProfit: -5000, netMargin: -0.05 }],
      byPatientType: [{ ...report.byPatientType[0], netProfit: -5000, netMargin: -0.05 }]
    };
    const workbook = await buildMonthlyReportExcelWorkbook(lossReport, metadata);
    const detail = workbook.Sheets['Treatment Detail'];

    expect(detail.R5.v).toBe(-5000);
    expect(detail.R5.s).toMatchObject({
      fill: { patternType: 'solid', fgColor: { rgb: 'FEE2E2' } },
      font: { color: { rgb: 'B91C1C' } }
    });
    expect(workbook.Sheets['Executive Summary'].H11.s?.fill?.fgColor?.rgb).toBe('FEE2E2');
  });

  it('exports same-patient same-day treatments as one detail row without changing treatment analysis', async () => {
    const groupedReport: MonthlyReport = {
      ...report,
      rows: [
        report.rows[0],
        { ...report.rows[0], treatmentId: 'treatment-2', treatment: 'Filling', doctor: 'Doctor Two', cost: 50000, payment: 30000, balance: 20000, materialCost: 5000, labCost: 0, doctorCost: 10000, totalCost: 15000, netProfit: 35000, netMargin: 0.7 },
        { ...report.rows[0], treatmentId: 'treatment-3', treatment: 'Crown', cost: 25000, payment: 10000, balance: 15000, materialCost: 0, labCost: 5000, doctorCost: 5000, totalCost: 10000, netProfit: 15000, netMargin: 0.6 },
        { ...report.rows[0], treatmentId: 'treatment-4', treatment: 'Scaling', doctor: 'Doctor Two', cost: 25000, payment: 0, balance: 25000, materialCost: 0, labCost: 0, doctorCost: 5000, totalCost: 5000, netProfit: 20000, netMargin: 0.8 }
      ],
      summary: {
        treatmentCount: 4, patientCount: 1, production: 200000, payment: 100000, balance: 100000,
        materialCost: 15000, labCost: 10000, specialDoctorCost: 0, doctorCost: 40000, totalCost: 65000, netProfit: 135000,
        netMargin: 0.675, collectionRate: 0.5
      },
      byTreatment: [
        { name: 'Crown', treatments: 2, patients: 1, production: 125000, payment: 70000, totalCost: 45000, netProfit: 80000, netMargin: 0.64 },
        { name: 'Filling', treatments: 1, patients: 1, production: 50000, payment: 30000, totalCost: 15000, netProfit: 35000, netMargin: 0.7 },
        { name: 'Scaling', treatments: 1, patients: 1, production: 25000, payment: 0, totalCost: 5000, netProfit: 20000, netMargin: 0.8 }
      ]
    };

    const workbook = await buildMonthlyReportExcelWorkbook(groupedReport, metadata);
    const detail = workbook.Sheets['Treatment Detail'];
    const byTreatment = workbook.Sheets['By Treatment'];

    expect(detail.H5.v).toBe('Crown ×2; Filling; Scaling');
    expect(detail.I5.v).toBe('Doctor One; Doctor Two');
    expect(detail.J5.v).toBe(200000);
    expect(detail.R5.v).toBe(135000);
    expect(detail.S5.v).toBe(0.675);
    expect(detail.A6.v).toBe('REPORT TOTAL');
    expect(detail['!autofilter']).toEqual({ ref: 'A4:S5' });
    expect(byTreatment.A5.v).toBe('Crown');
    expect(byTreatment.B5.v).toBe(2);
    expect(byTreatment.A8.v).toBe('REPORT TOTAL');
  });

  it('includes payment-only patients in Executive Summary, Treatment Detail, Payment Breakdown, and Balance-Only Payments sheet', async () => {
    const source = buildMonthlyReport({
      records: [{
        id: 'treatment-dec', location_id: 'location-1', patient_id: 'patient-dec', patient_name: 'Aye Aye',
        teeth: [], description: 'Crown', cost: 200000, doctorEarnings: 20000, date: '2026-12-04'
      }],
      allocationRecords: [
        {
          id: 'treatment-july', location_id: 'location-1', patient_id: 'patient-prior',
          patient_name: 'Ma Phyo Yatu Khit', patient_age: 12, patient_phone: '09975541261',
          patient_city: 'Yangon', patient_township: 'North Dagon', patient_type: 'OPT(ONP)',
          doctor_name: 'Dr. Ortho', teeth: [], description: 'Follow Up', cost: 630000, date: '2026-07-18'
        },
        {
          id: 'treatment-dec', location_id: 'location-1', patient_id: 'patient-dec', patient_name: 'Aye Aye',
          teeth: [], description: 'Crown', cost: 200000, doctorEarnings: 20000, date: '2026-12-04'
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
      costSummaries: {},
      dateFrom: '2026-12-04',
      dateTo: '2026-12-04'
    });

    const workbook = await buildMonthlyReportExcelWorkbook(source, { ...metadata, dateFrom: '2026-12-04', dateTo: '2026-12-04' });
    expect(workbook.SheetNames).toContain('Balance-Only Payments');

    const summary = workbook.Sheets['Executive Summary'];
    expect(summary.A8.v).toBe('Payment-Only Patients');
    expect(summary.B8.v).toBe(1);
    expect(summary.A9.v).toBe('Payment-Only Receipts');
    expect(summary.B9.v).toBe(100000);
    expect(summary.E7.v).toBe(300000);

    const detail = workbook.Sheets['Treatment Detail'];
    expect([detail.B5.v, detail.B6.v]).toEqual(['Aye Aye', 'Ma Phyo Yatu Khit']);
    expect(detail.H6.v).toBe('Prior balance payment');
    expect(detail.J6.v).toBe(0);
    expect(detail.K6.v).toBe(100000);
    expect(detail.K7.v).toBe(300000);

    const balanceOnly = workbook.Sheets['Balance-Only Payments'];
    expect(balanceOnly.B5.v).toBe('Ma Phyo Yatu Khit');
    expect(balanceOnly.H5.v).toBe('Prior balance payment');
    expect(balanceOnly.I5.v).toBe('Dr. Ortho');
    expect(balanceOnly.J5.v).toBe(100000);
    expect(balanceOnly.A6.v).toBe('SUBTOTAL');
    expect(balanceOnly.B6.v).toBe('1 patient');
    expect(balanceOnly.J6.v).toBe(100000);
  });
});
