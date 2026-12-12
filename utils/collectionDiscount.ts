export type CollectionDiscountType = 'AMOUNT' | 'PERCENT';

const money = (value: number): number => Math.round((value + Number.EPSILON * Math.max(1, Math.abs(value))) * 100) / 100;

/** Discounts only the current treatment batch; never medicine, fees or old debt. */
export const calculateCollectionDiscount = (
  originalDue: number,
  treatmentSubtotal: number,
  serviceFee: number,
  type: CollectionDiscountType,
  value: number
): { discountAmount: number; netDue: number; error: string | null } => {
  const due = Number.isFinite(originalDue) ? Math.max(0, money(originalDue)) : 0;
  const eligible = Math.max(0, Math.min(money(treatmentSubtotal), money(due - serviceFee)));
  const invalid = !Number.isFinite(value) || value < 0 || (type === 'PERCENT' && value > 100);
  const discountAmount = invalid ? 0 : money(type === 'PERCENT' ? treatmentSubtotal * value / 100 : value);
  const error = value > 0 && discountAmount === 0 && !invalid
    ? 'Discount must be at least 0.01 after rounding.'
    : invalid
    ? 'Enter a valid discount amount or a percentage between 0 and 100.'
    : !Number.isFinite(discountAmount) || discountAmount > eligible
      ? 'Discount cannot exceed the current treatment charges or outstanding treatment balance.'
      : null;
  return { discountAmount: error ? 0 : discountAmount, netDue: error ? due : money(due - discountAmount), error };
};