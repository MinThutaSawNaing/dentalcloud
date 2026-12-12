import { describe, expect, it } from 'vitest';
import { calculateCollectionDiscount } from './collectionDiscount';

describe('collection payment discount preview', () => {
  it('keeps a fully discounted treatment available for a zero-cash settlement', () => {
    expect(calculateCollectionDiscount(100, 100, 0, 'PERCENT', 100)).toEqual({
      discountAmount: 100, netDue: 0, error: null
    });
  });

  it('discounts current treatments, not previous debt or service fees', () => {
    expect(calculateCollectionDiscount(180, 100, 20, 'PERCENT', 10)).toEqual({
      discountAmount: 10, netDue: 170, error: null
    });
  });

  it('rounds money and supports fixed amounts after line-level adjustments', () => {
    expect(calculateCollectionDiscount(123.45, 123.45, 0, 'PERCENT', 15).discountAmount).toBe(18.52);
    expect(calculateCollectionDiscount(80, 80, 0, 'AMOUNT', 20).netDue).toBe(60);
    expect(calculateCollectionDiscount(0.29, 0.29, 0, 'PERCENT', 50).discountAmount).toBe(0.15);
  });

  it('rejects positive discounts that round to zero instead of silently skipping them', () => {
    expect(calculateCollectionDiscount(1, 1, 0, 'PERCENT', 0.01).error).toBeTruthy();
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('rejects invalid discount %s', (value) => {
    expect(calculateCollectionDiscount(100, 100, 0, 'AMOUNT', value).error).toBeTruthy();
  });

  it('rejects over-discounts instead of silently changing the entered value', () => {
    expect(calculateCollectionDiscount(100, 100, 0, 'PERCENT', 101).error).toBeTruthy();
    expect(calculateCollectionDiscount(100, 80, 0, 'AMOUNT', 81).error).toBeTruthy();
    expect(calculateCollectionDiscount(60, 100, 10, 'AMOUNT', 51).error).toBeTruthy();
  });

  it('allows the ordinary payment path without current treatments', () => {
    expect(calculateCollectionDiscount(100, 0, 0, 'AMOUNT', 0)).toEqual({
      discountAmount: 0, netDue: 100, error: null
    });
    expect(calculateCollectionDiscount(100, 0, 0, 'AMOUNT', 1).error).toBeTruthy();
  });
});