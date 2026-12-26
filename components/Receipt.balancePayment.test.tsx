import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ClinicalRecord, Patient, PaymentRecord } from '../types';
import { buildLegacyPaymentReceiptSnapshot, buildPaymentReceiptSnapshot, hydratePaymentReceiptSnapshotTreatments } from '../utils/paymentReceipt';
import Receipt from './Receipt';

const patient: Patient = {
  id: 'patient-1',
  location_id: 'branch-1',
  name: 'Example Patient',
  email: '',
  phone: '',
  balance: 630_000,
  loyalty_points: 0
};

const renderBalanceReceipt = (receiptSize: 'A4' | 'THERMAL_80MM', treatments: ClinicalRecord[] = [], withPreviousName = false) => {
  const snapshot = buildPaymentReceiptSnapshot({
    patient,
    amountPaid: 500_000,
    paymentMethod: 'CASH',
    paymentDate: '2026-12-06',
    receiptNumber: 'REC-EXAMPLE',
    balanceBefore: 1_130_000,
    balanceAfter: 630_000,
    paymentStatus: 'PARTIAL',
    treatments,
    previousTreatments: withPreviousName ? [{ id: 'old-crown', date: '2026-11-01', description: 'Crown' }] : [],
    clinic: {
      appName: 'My Dentist',
      receiptHeaderTitle: 'My Dentist',
      receiptInfo: { email: '', phone: '' },
      currency: 'MMK'
    }
  });

  return renderToStaticMarkup(
    <Receipt patient={patient} treatments={[]} currency="MMK" receiptSize={receiptSize} paymentReceiptSnapshot={snapshot} onClose={() => {}} />
  );
};

describe('balance payment receipts', () => {
  it.each(['A4', 'THERMAL_80MM'] as const)('prints a fully discounted zero-cash payment slip on %s', (receiptSize) => {
    const snapshot = buildPaymentReceiptSnapshot({
      patient, amountPaid: 0, paymentMethod: 'UNKNOWN', allocations: [],
      paymentDate: '2026-12-12', receiptNumber: 'REC-FULL-DISCOUNT',
      balanceBefore: 0, balanceAfter: 0, paymentStatus: 'FULL',
      treatments: [{ id: 'free-crown', patient_id: patient.id, location_id: 'branch-1',
        description: 'Discounted Crown', cost: 0, standardCost: 100, discountAmount: 100,
        pricingNote: 'FOC', date: '2026-12-12', teeth: [11] }],
      clinic: { appName: 'My Dentist', currency: 'MMK' }
    });
    const receipt = renderToStaticMarkup(<Receipt patient={patient} treatments={[]} paymentAmount={999} paymentMethod="CASH" currency="MMK" receiptSize={receiptSize} paymentReceiptSnapshot={snapshot} onClose={() => {}} />);
    expect(receipt).toContain('REC-FULL-DISCOUNT');
    expect(receipt).toContain('Discounted Crown');
    expect(receipt).toContain('100Ks');
    expect(receipt).toContain('0Ks');
    expect(receipt).not.toContain('999Ks');
  });
  it.each(['A4', 'THERMAL_80MM'] as const)('shows the brought-forward treatment balance on %s', (receiptSize) => {
    const receipt = renderBalanceReceipt(receiptSize);

    expect(receipt).toContain('Previous Account Balance');
    expect(receipt).toContain('1,130,000Ks');
    expect(receipt).toContain('Total Due:');
    expect(receipt).toContain('500,000Ks');
    expect(receipt).toContain('630,000Ks');
    expect(receipt).not.toContain('No treatment services recorded');
    expect(receipt).not.toContain('Subtotal:');
  });

  it('shows only the balance brought forward alongside a new treatment charge', () => {
    const receipt = renderBalanceReceipt('THERMAL_80MM', [{
      id: 'follow-up',
      location_id: 'branch-1',
      patient_id: 'patient-1',
      description: 'Follow Up',
      cost: 30_000,
      date: '2026-12-06',
      teeth: []
    }]);

    expect(receipt).toContain('Follow Up');
    expect(receipt).toContain('30,000Ks');
    expect(receipt).toContain('1,100,000Ks');
    expect(receipt).toContain('1,130,000Ks');
  });

  it.each(['A4', 'THERMAL_80MM'] as const)('prints the saved previous treatment name on %s', (receiptSize) => {
    const receipt = renderBalanceReceipt(receiptSize, [], true);
    expect(receipt).toContain('Previous Treatment Balance');
    expect(receipt).toContain('Crown');
    expect(receipt).toContain('Nov 1, 2026');
  });

  it.each(['A4', 'THERMAL_80MM'] as const)('formats ISO timestamps safely for previous treatment references on %s', (receiptSize) => {
    const snapshot = buildPaymentReceiptSnapshot({
      patient,
      amountPaid: 500_000,
      paymentMethod: 'CASH',
      paymentDate: '2026-12-06',
      receiptNumber: 'REC-ISO-DATE',
      balanceBefore: 1_130_000,
      balanceAfter: 630_000,
      paymentStatus: 'PARTIAL',
      treatments: [],
      previousTreatments: [{ id: 'old-crown', date: '2026-11-01T10:30:00Z', description: 'Crown' }],
      clinic: {
        appName: 'My Dentist',
        receiptHeaderTitle: 'My Dentist',
        receiptInfo: { email: '', phone: '' },
        currency: 'MMK'
      }
    });
    const receipt = renderToStaticMarkup(
      <Receipt patient={patient} treatments={[]} currency="MMK" receiptSize={receiptSize} paymentReceiptSnapshot={snapshot} onClose={() => {}} />
    );

    expect(receipt).toContain('Crown');
    expect(receipt).toContain('Nov 1, 2026');
    expect(receipt).not.toContain('T00:00:00');
  });

  it.each(['A4', 'THERMAL_80MM'] as const)('prints hydrated treatment history on reprinted legacy receipts on %s', (receiptSize) => {
    const payment: PaymentRecord = {
      id: 'pay-reprint-1',
      patientId: patient.id,
      patient_name: patient.name,
      amount: 150_000,
      date: '2026-12-19',
      createdAt: '2026-12-19T10:00:00Z',
      type: 'PARTIAL',
      balanceBefore: 250_000,
      remainingBalance: 100_000,
      paymentMethod: 'CASH',
      receiptNumber: 'REC-REPRINT-1'
    };
    const treatments: ClinicalRecord[] = [
      {
        id: 'old-crown',
        location_id: 'branch-1',
        patient_id: patient.id,
        teeth: [16],
        description: 'Crown',
        cost: 200_000,
        date: '2026-11-01',
        created_at: '2026-11-01T09:00:00Z'
      },
      {
        id: 'today-scaling',
        location_id: 'branch-1',
        patient_id: patient.id,
        doctor_id: 'doc-1',
        doctor_name: 'Dr. Thiri',
        teeth: [11],
        description: 'Scaling',
        cost: 50_000,
        date: '2026-12-19',
        created_at: '2026-12-19T09:00:00Z'
      }
    ];
    const snapshot = hydratePaymentReceiptSnapshotTreatments({
      snapshot: buildLegacyPaymentReceiptSnapshot(payment, {
        appName: 'My Dentist',
        receiptHeaderTitle: 'My Dentist',
        receiptInfo: { email: '', phone: '' },
        currency: 'MMK'
      }),
      payment,
      treatments,
      payments: [payment]
    });

    const receipt = renderToStaticMarkup(
      <Receipt patient={patient} treatments={[]} currency="MMK" receiptSize={receiptSize} paymentReceiptSnapshot={snapshot} onClose={() => {}} />
    );

    expect(receipt).toContain('Scaling');
    expect(receipt).toContain('Dr. Thiri');
    expect(receipt).toContain('50,000Ks');
    expect(receipt).toContain('Previous Treatment Balance');
    expect(receipt).toContain('Crown');
    expect(receipt).toContain('200,000Ks');
    expect(receipt).not.toContain('No treatment services recorded');
  });

  it.each(['A4', 'THERMAL_80MM'] as const)('prints doctor names for brought-forward previous treatments from snapshot or lookup on %s', (receiptSize) => {
    const snapshot = buildPaymentReceiptSnapshot({
      patient,
      amountPaid: 500_000,
      paymentMethod: 'CASH',
      paymentDate: '2026-12-20',
      receiptNumber: 'REC-PREV-DOC-1',
      balanceBefore: 500_000,
      balanceAfter: 0,
      paymentStatus: 'FULL',
      treatments: [],
      previousTreatments: [
        { id: 'old-crown', date: '2026-11-01', description: 'Crown', doctorName: 'Dr. Thiri' },
        { id: 'old-filling', date: '2026-11-05', description: 'Filling' }
      ],
      clinic: {
        appName: 'My Dentist',
        receiptHeaderTitle: 'My Dentist',
        receiptInfo: { email: '', phone: '' },
        currency: 'MMK'
      }
    });

    const receipt = renderToStaticMarkup(
      <Receipt
        patient={patient}
        treatments={[]}
        currency="MMK"
        receiptSize={receiptSize}
        paymentReceiptSnapshot={snapshot}
        treatmentDoctorLookup={{ 'old-filling': 'Dr. Aung' }}
        onClose={() => {}}
      />
    );

    expect(receipt).toContain('Crown');
    expect(receipt).toContain('Dr. Thiri');
    expect(receipt).toContain('Filling');
    expect(receipt).toContain('Dr. Aung');
  });
});
