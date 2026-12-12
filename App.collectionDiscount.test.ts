import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const app = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8');
const clinical = readFileSync(new URL('./components/ClinicalView.tsx', import.meta.url), 'utf8');

describe('collection discount flow wiring', () => {
  it('defers the overall discount until payment and removes early overall deduction', () => {
    expect(clinical).not.toContain('distributeOverallTreatmentDiscount');
    expect(clinical).not.toContain('overallTreatmentDiscountInput');
    expect(clinical).toContain('Apply overall fixed-amount or percentage discounts in Collect Payment');
    expect(app).toContain('discountAmount: paymentDiscountAmount');
    expect(app).toContain('discountValue: paymentDraft.discountValue ?? 0');
  });

  it('permits zero cash only for a full discount and preserves the authoritative slip', () => {
    expect(app).toContain('paymentDiscountAmount > 0 && paymentAmountTendered === 0 && paymentNetDue === 0');
    expect(app).toContain('paymentAmountTendered <= 0 && !isDiscountOnlySettlement');
    expect(app).toContain('paymentDiscountAmount > 0 ? paymentRecord.receiptSnapshot : null');
    expect(app).toContain('setShowReceiptPrompt(true)');
    expect(app).toContain('paymentSubmissionKeyRef.current || createPaymentSubmissionKey()');
  });

  it('uses the displayed discounted cash amount for split initialization and balancing', () => {
    const splitControls = app.slice(app.indexOf('<fieldset disabled={isDiscountOnlySettlement}>'), app.indexOf('Allocated {formatCurrency(paymentAllocatedTotal'));
    expect(splitControls).not.toContain('prev.amountTendered');
    expect(splitControls).toContain('paymentAmountTendered / 2');
    expect(splitControls).toContain('paymentAmountTendered - otherTotal - amount');
  });
});