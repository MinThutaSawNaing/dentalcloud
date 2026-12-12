import { beforeEach, describe, expect, it, vi } from 'vitest';

const supabaseMock = vi.hoisted(() => {
  const state: any = { rpcCalls: [], rpcResults: [] };
  state.rpc = vi.fn(async (functionName: string, payload: any) => {
    state.rpcCalls.push({ functionName, payload });
    return state.rpcResults.shift();
  });
  return state;
});

vi.mock('./supabase', () => ({
  supabase: { rpc: supabaseMock.rpc },
  supabaseUrl: '',
  supabaseAnonKey: ''
}));

import { api } from './api';

const paymentRow = {
  id: 'payment-1',
  location_id: 'location-1',
  patient_id: 'patient-1',
  patient_name: 'Patient One',
  amount: 100,
  original_amount: 100,
  cleared_amount: 100,
  balance_before: 150,
  remaining_balance: 50,
  payment_method: 'CASH',
  payment_status: 'PARTIAL',
  treatment_ids: ['treatment-1'],
  receipt_number: 'REC-1',
  payment_date: '2026-07-03',
  receipt_snapshot: null,
  created_by_user_id: null,
  created_by_user_name: 'Front Desk',
  created_at: '2026-07-03T00:00:00Z'
};

describe('finance.processPayment', () => {
  beforeEach(() => {
    supabaseMock.rpcCalls = [];
    supabaseMock.rpcResults = [];
    supabaseMock.rpc.mockClear();
  });

  it('submits a collection discount atomically without counting it as cash', async () => {
    supabaseMock.rpcResults.push({ data: { ...paymentRow, amount: 80, cleared_amount: 80 }, error: null });
    const result = await api.finance.processPayment({
      patientId: 'patient-1', locationId: 'location-1', amount: 80,
      paymentMethod: 'CASH', submissionKey: 'discount-1', treatmentIds: ['treatment-1'],
      discountType: 'PERCENT', discountValue: 20, discountAmount: 20
    });
    expect(supabaseMock.rpcCalls[0]).toMatchObject({
      functionName: 'process_patient_discounted_payment_v2',
      payload: { p_amount: 80, p_discount_type: 'PERCENT', p_discount_value: 20,
        p_expected_discount_amount: 20, p_allocations: [{ method: 'CASH', amount: 80 }] }
    });
    expect(result.payment.amount).toBe(80);
  });

  it('allows a fully discounted zero-cash receipt without a fake payment allocation', async () => {
    supabaseMock.rpcResults.push({ data: { ...paymentRow, amount: 0, cleared_amount: 0, remaining_balance: 0 }, error: null });
    const result = await api.finance.processPayment({
      patientId: 'patient-1', locationId: 'location-1', amount: 0, paymentMethod: 'UNKNOWN',
      submissionKey: 'discount-full', discountType: 'PERCENT', discountValue: 100, discountAmount: 100
    });
    expect(supabaseMock.rpcCalls[0].payload.p_allocations).toEqual([]);
    expect(result.payment.amount).toBe(0);
  });

  it('does not fall back to an undiscounted payment if the discount migration is missing', async () => {
    supabaseMock.rpcResults.push({ data: null, error: { code: 'PGRST202', message: 'Could not find the function process_patient_discounted_payment_v2' } });
    await expect(api.finance.processPayment({
      patientId: 'patient-1', locationId: 'location-1', amount: 80, paymentMethod: 'CASH',
      submissionKey: 'discount-missing', discountType: 'AMOUNT', discountValue: 20, discountAmount: 20
    })).rejects.toThrow(/collection discounts are not installed/i);
    expect(supabaseMock.rpcCalls).toHaveLength(1);
  });

  it('rejects an inconsistent discount instead of silently collecting without it', async () => {
    await expect(api.finance.processPayment({
      patientId: 'patient-1', locationId: 'location-1', amount: 100, paymentMethod: 'CASH',
      submissionKey: 'missing-discount-preview', discountType: 'PERCENT', discountValue: 20
    })).rejects.toThrow(/valid collection discount/i);
    expect(supabaseMock.rpcCalls).toHaveLength(0);
  });

  it('passes a submission key to the payment RPC for idempotency', async () => {
    supabaseMock.rpcResults.push({ data: [paymentRow], error: null });

    const result = await api.finance.processPayment({
      patientId: 'patient-1',
      locationId: 'location-1',
      amount: 100,
      paymentMethod: 'CASH',
      treatmentIds: ['treatment-1'],
      paymentDate: '2026-07-03',
      submissionKey: 'submit-123',
      createdByUserName: 'Front Desk'
    });

    expect(supabaseMock.rpcCalls).toHaveLength(1);
    expect(supabaseMock.rpcCalls[0]).toMatchObject({
      functionName: 'process_patient_payment_v2',
      payload: {
        p_location_id: 'location-1',
        p_patient_id: 'patient-1',
        p_amount: 100,
        p_payment_method: 'CASH',
        p_treatment_ids: ['treatment-1'],
        p_payment_date: '2026-07-03',
        p_submission_key: 'submit-123',
        p_created_by_user_name: 'Front Desk'
      }
    });
    expect(result.payment.id).toBe('payment-1');
  });

  it('passes service fee metadata through the receipt snapshot for server-side balance validation', async () => {
    supabaseMock.rpcResults.push({ data: [paymentRow], error: null });

    await api.finance.processPayment({
      patientId: 'patient-1',
      locationId: 'location-1',
      amount: 5000,
      paymentMethod: 'CASH',
      treatmentIds: [],
      paymentDate: '2026-07-03',
      submissionKey: 'service-fee-123',
      receiptSnapshot: {
        payment: {
          serviceFeeAmount: 5000,
          serviceFeeCategory: 'RETURNING'
        }
      },
      createdByUserName: 'Front Desk'
    });

    expect(supabaseMock.rpcCalls).toHaveLength(1);
    expect(supabaseMock.rpcCalls[0]).toMatchObject({
      functionName: 'process_patient_payment_v2',
      payload: {
        p_location_id: 'location-1',
        p_amount: 5000,
        p_treatment_ids: [],
        p_receipt_snapshot: {
          payment: {
            serviceFeeAmount: 5000,
            serviceFeeCategory: 'RETURNING'
          }
        },
        p_submission_key: 'service-fee-123'
      }
    });
  });

  it('fails closed when idempotent payment storage is not installed', async () => {
    supabaseMock.rpcResults.push(
      { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.process_patient_payment with parameter p_submission_key' } }
    );

    await expect(api.finance.processPayment({
      patientId: 'patient-1',
      locationId: 'location-1',
      amount: 100,
      paymentMethod: 'CASH',
      submissionKey: 'submit-123'
    })).rejects.toThrow(/idempotent payment storage is not installed/i);

    expect(supabaseMock.rpcCalls).toHaveLength(1);
    expect(supabaseMock.rpcCalls[0].payload.p_submission_key).toBe('submit-123');
  });

  it('posts split allocations through the dedicated atomic RPC', async () => {
    supabaseMock.rpcResults.push({ data: [{ ...paymentRow, payment_method: 'MIXED' }], error: null });

    const result = await api.finance.processPayment({
      patientId: 'patient-1',
      locationId: 'location-1',
      amount: 100,
      paymentMethod: 'MIXED',
      allocations: [{ method: 'CASH', amount: 40 }, { method: 'KPAY', amount: 60 }],
      submissionKey: 'split-123'
    });

    expect(supabaseMock.rpcCalls).toHaveLength(1);
    expect(supabaseMock.rpcCalls[0]).toMatchObject({
      functionName: 'process_patient_split_payment_v2',
      payload: {
        p_location_id: 'location-1',
        p_amount: 100,
        p_submission_key: 'split-123',
        p_allocations: [
          { method: 'CASH', amount: 40, reference: null },
          { method: 'KPAY', amount: 60, reference: null }
        ]
      }
    });
    expect(result.payment.paymentMethod).toBe('MIXED');
    expect(result.payment.allocations).toEqual([
      { method: 'CASH', amount: 40 },
      { method: 'KPAY', amount: 60 }
    ]);
  });

  it('finalizes receipts through the authorized RPC instead of direct table mutation', async () => {
    const snapshot = { payment: { amount: 100 } } as any;
    supabaseMock.rpcResults.push({ data: snapshot, error: null });

    await expect(api.finance.saveReceiptSnapshot('payment-1', snapshot)).resolves.toEqual(snapshot);
    expect(supabaseMock.rpcCalls).toEqual([{
      functionName: 'finalize_payment_receipt',
      payload: { p_payment_id: 'payment-1', p_receipt_snapshot: snapshot }
    }]);
  });

  it('fails closed when receipt finalization is not installed', async () => {
    supabaseMock.rpcResults.push({ data: null, error: { code: 'PGRST202', message: 'Function not found' } });
    await expect(api.finance.saveReceiptSnapshot('payment-1', {} as any))
      .rejects.toThrow(/Authorized receipt finalization is not installed/);
  });

  it('never downgrades a split payment when its migration is missing', async () => {
    supabaseMock.rpcResults.push({ data: null, error: { code: 'PGRST202', message: 'Could not find process_patient_split_payment' } });

    await expect(api.finance.processPayment({
      patientId: 'patient-1',
      locationId: 'location-1',
      amount: 100,
      paymentMethod: 'MIXED',
      allocations: [{ method: 'CASH', amount: 40 }, { method: 'KPAY', amount: 60 }]
    })).rejects.toThrow(/split payment storage is not installed/i);

    expect(supabaseMock.rpcCalls).toHaveLength(1);
    expect(supabaseMock.rpcCalls[0].functionName).toBe('process_patient_split_payment_v2');
  });
});
