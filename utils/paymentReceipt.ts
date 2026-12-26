import type {
  ClinicalRecord,
  MedicineSale,
  Patient,
  PaymentRecord,
  PaymentReceiptSnapshot,
  PaymentMethod,
  PaymentAllocation,
  PaymentReceiptMedicineLine,
  PaymentReceiptPreviousTreatment,
  PaymentReceiptTreatmentLine
} from '../types';
import type { Currency } from './currency';
import { getPaymentHeaderMethod, normalizePaymentAllocations, normalizePaymentMethod } from './paymentMethods';
import { resolveReceiptHeaderTitle } from './receiptPreferences';
import { resolveMedicineSalePricing } from './medicineSalePricing';
import { dedupePaymentRecords, getPaymentDedupeKey, getPaymentTreatmentIds } from './paymentTreatmentAllocation';
import { getReceiptItemDateKey } from './receiptItemRecency';
import { getPaymentServiceFeeAmount } from './serviceFee';

type ReceiptClinicContext = {
  appName: string;
  receiptHeaderTitle?: string;
  receiptInfo?: { email: string; phone: string };
  locationId?: string;
  branchName?: string;
  address?: string;
  currency: Currency;
};

export const mergeTreatmentRecordsById = (
  existing: ClinicalRecord[],
  incoming: ClinicalRecord[]
): ClinicalRecord[] => Array.from(new Map([...existing, ...incoming].map((record) => [record.id, record])).values());

export const removePatientTreatmentRecords = (
  records: ClinicalRecord[],
  patientId: string
): ClinicalRecord[] => records.filter((record) => record.patient_id !== patientId);

export const removeTreatmentRecordById = (
  records: ClinicalRecord[],
  treatmentId: string
): ClinicalRecord[] => records.filter((record) => record.id !== treatmentId);

export const getUncapturedMedicineSalesForReceipt = (
  medicineSales: MedicineSale[],
  paymentRecords: PaymentRecord[],
  patientId: string,
  selectedTreatments: ClinicalRecord[],
  referenceDate?: string
): MedicineSale[] => {
  const capturedMedicineIds = new Set(paymentRecords
    .filter((payment) => payment.patientId === patientId)
    .flatMap((payment) => (payment.receiptSnapshot?.medicines || []).map((medicine) => medicine.id)));
  const selectedTreatmentIds = new Set(selectedTreatments.map((treatment) => treatment.id));
  const selectedDates = new Set(selectedTreatments.map((treatment) => treatment.date).filter(Boolean));

  return medicineSales.filter((sale) => {
    if (sale.patient_id !== patientId || capturedMedicineIds.has(sale.id)) return false;
    if (sale.treatment_id && selectedTreatmentIds.has(sale.treatment_id)) return true;
    if (sale.date && selectedDates.has(sale.date)) return true;
    return !sale.treatment_id && !!referenceDate && sale.date === referenceDate;
  });
};

const normalizeString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const normalizeNumber = (value: unknown): number => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
};

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

const ISO_DATE_PREFIX_PATTERN = /^(\d{4}-\d{2}-\d{2})/;

const toReceiptDateKey = (value?: string | null): string => {
  const trimmed = normalizeString(value);
  if (!trimmed) return '';
  const prefixMatch = trimmed.match(ISO_DATE_PREFIX_PATTERN);
  if (prefixMatch) return prefixMatch[1];
  return getReceiptItemDateKey(trimmed) || trimmed;
};

const parseTimestampMs = (value?: string | null): number | null => {
  const trimmed = normalizeString(value);
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
};

const wasTreatmentRecordedAfterPayment = (
  treatment: ClinicalRecord,
  paymentCreatedAt?: string | null
): boolean => {
  const treatmentMs = parseTimestampMs(treatment.created_at);
  const paymentMs = parseTimestampMs(paymentCreatedAt);
  if (treatmentMs === null || paymentMs === null) return false;
  return treatmentMs > paymentMs;
};

const isPaymentStrictlyPrior = (
  candidate: PaymentRecord,
  target: PaymentRecord,
  targetReceiptDate: string,
  targetCreatedAt?: string | null
): boolean => {
  if (candidate.patientId !== target.patientId) return false;
  if (candidate.id && target.id && candidate.id === target.id) return false;
  if (getPaymentDedupeKey(candidate) === getPaymentDedupeKey(target)) return false;

  const candidateDate = toReceiptDateKey(candidate.date || candidate.createdAt);
  const targetDate = toReceiptDateKey(targetReceiptDate || target.date || target.createdAt);
  if (!candidateDate || !targetDate) return false;
  if (candidateDate < targetDate) return true;
  if (candidateDate > targetDate) return false;

  const candidateCreatedAt = candidate.createdAt || candidate.receiptSnapshot?.createdAt || null;
  const resolvedTargetCreatedAt = targetCreatedAt || target.createdAt || target.receiptSnapshot?.createdAt || null;
  const candidateMs = parseTimestampMs(candidateCreatedAt);
  const targetMs = parseTimestampMs(resolvedTargetCreatedAt);
  if (candidateMs !== null && targetMs !== null && candidateMs !== targetMs) {
    return candidateMs < targetMs;
  }

  return String(candidate.id || '').localeCompare(String(target.id || '')) < 0;
};

const normalizePaymentMethodValue = (value: unknown): PaymentMethod => normalizePaymentMethod(value);

const normalizeTreatmentLine = (value: any): PaymentReceiptTreatmentLine | null => {
  if (!value || typeof value !== 'object') return null;
  const id = normalizeString(value.id);
  const description = normalizeString(value.description);
  const date = normalizeString(value.date);
  if (!id || !description || !date) return null;

  const doctorId = normalizeString(value.doctorId ?? value.doctor_id);
  const doctorName = normalizeString(value.doctorName ?? value.doctor_name);

  return {
    id,
    date,
    description,
    ...(doctorId ? { doctorId } : {}),
    ...(doctorName ? { doctorName } : {}),
    teeth: Array.isArray(value.teeth) ? value.teeth.map((item: any) => normalizeNumber(item)).filter((item) => Number.isFinite(item)) : [],
    finalCost: normalizeNumber(value.finalCost ?? value.final_cost ?? value.cost),
    standardCost: normalizeNumber(value.standardCost ?? value.standard_cost ?? value.cost),
    discountAmount: normalizeNumber(value.discountAmount ?? value.discount_amount),
    pricingNote: value.pricingNote === 'FOC' || value.pricingNote === 'DISCOUNT'
      ? value.pricingNote
      : value.pricing_note === 'FOC' || value.pricing_note === 'DISCOUNT'
        ? value.pricing_note
        : null
  };
};

const normalizeMedicineLine = (value: any): PaymentReceiptMedicineLine | null => {
  if (!value || typeof value !== 'object') return null;
  const id = normalizeString(value.id);
  const date = normalizeString(value.date);
  const medicineName = normalizeString(value.medicineName ?? value.medicine_name);
  if (!id || !date || !medicineName) return null;

  const pricing = resolveMedicineSalePricing(value);
  return {
    id,
    date,
    medicineName,
    quantity: normalizeNumber(value.quantity),
    unitPrice: normalizeNumber(value.unitPrice ?? value.unit_price),
    totalPrice: pricing.finalTotal,
    standardTotal: pricing.standardTotal,
    discountAmount: pricing.discountAmount,
    pricingNote: pricing.note === 'FOC' ? 'FOC' : pricing.note === 'Discount' ? 'DISCOUNT' : null
  };
};

const normalizePreviousTreatment = (value: any): PaymentReceiptPreviousTreatment | null => {
  if (!value || typeof value !== 'object') return null;
  const id = normalizeString(value.id);
  const date = normalizeString(value.date);
  const description = normalizeString(value.description);
  if (!id || !date || !description) return null;
  const doctorId = normalizeString(value.doctorId ?? value.doctor_id);
  const doctorName = normalizeString(value.doctorName ?? value.doctor_name);
  return {
    id,
    date,
    description,
    ...(doctorId ? { doctorId } : {}),
    ...(doctorName ? { doctorName } : {})
  };
};

const calculateOutstandingTreatmentBalances = (params: {
  patientId: string;
  receiptDate: string;
  treatments: ClinicalRecord[];
  payments: PaymentRecord[];
  excludedTreatmentIds?: string[];
}): { priorTreatments: ClinicalRecord[]; remaining: Map<string, number> } => {
  const receiptDateKey = toReceiptDateKey(params.receiptDate);
  const excludedIds = new Set(params.excludedTreatmentIds || []);
  const allPriorTreatments = params.treatments
    .filter((treatment) => {
      if (treatment.patient_id !== params.patientId || excludedIds.has(treatment.id)) return false;
      const treatmentDateKey = toReceiptDateKey(treatment.date);
      return !!treatmentDateKey && (!receiptDateKey || treatmentDateKey <= receiptDateKey);
    });
  const priorTreatments = allPriorTreatments
    .filter((treatment) => Number(treatment.cost) > 0)
    .sort((a, b) => toReceiptDateKey(a.date).localeCompare(toReceiptDateKey(b.date)) || a.id.localeCompare(b.id));
  const remaining = new Map(priorTreatments.map((treatment) => [treatment.id, Math.max(0, normalizeNumber(treatment.cost))]));
  const byId = new Map(priorTreatments.map((treatment) => [treatment.id, treatment]));
  const zeroCostById = new Map(
    allPriorTreatments
      .filter((treatment) => Number(treatment.cost) <= 0)
      .map((treatment) => [treatment.id, treatment])
  );

  dedupePaymentRecords(params.payments)
    .filter((payment) => {
      if (payment.patientId !== params.patientId) return false;
      const paymentDateKey = toReceiptDateKey(payment.date || payment.createdAt);
      return !!paymentDateKey && (!receiptDateKey || paymentDateKey <= receiptDateKey);
    })
    .sort((a, b) => toReceiptDateKey(a.date || a.createdAt).localeCompare(toReceiptDateKey(b.date || b.createdAt))
      || String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
      || a.id.localeCompare(b.id))
    .forEach((payment) => {
      const paymentDateKey = toReceiptDateKey(payment.date || payment.createdAt);
      const collected = Math.max(0, normalizeNumber(payment.clearedAmount ?? payment.amount));
      const medicineAmount = (payment.receiptSnapshot?.medicines || []).reduce(
        (sum, medicine) => sum + Math.max(0, normalizeNumber(medicine.totalPrice)), 0
      );
      let available = Math.max(0, roundMoney(collected - getPaymentServiceFeeAmount(payment) - medicineAmount));
      if (available <= 0) return;

      const linkedIds = getPaymentTreatmentIds(payment);
      const accountedLinkedIds = linkedIds.filter((id) => {
        const treatment = byId.get(id) || zeroCostById.get(id);
        return treatment && toReceiptDateKey(treatment.date) <= paymentDateKey;
      });
      // A linked treatment may have been undone or may be absent from this
      // history. Do not reassign that receipt to an unrelated older treatment.
      if (linkedIds.length > 0 && accountedLinkedIds.length !== linkedIds.length) return;
      const explicitIds = linkedIds.filter((id) => {
        const treatment = byId.get(id);
        return treatment && toReceiptDateKey(treatment.date) <= paymentDateKey;
      });
      const explicit = explicitIds.filter((id) => (remaining.get(id) || 0) > 0);
      const explicitTotal = explicit.reduce((sum, id) => sum + (remaining.get(id) || 0), 0);
      const explicitPayment = Math.min(available, explicitTotal);
      let allocated = 0;
      explicit.forEach((id, index) => {
        const outstanding = remaining.get(id) || 0;
        const share = index === explicit.length - 1
          ? Math.min(outstanding, roundMoney(explicitPayment - allocated))
          : Math.min(outstanding, roundMoney(explicitPayment * outstanding / explicitTotal));
        remaining.set(id, Math.max(0, roundMoney(outstanding - share)));
        allocated += share;
      });
      available = Math.max(0, roundMoney(available - allocated));

      for (const treatment of priorTreatments) {
        if (toReceiptDateKey(treatment.date) > paymentDateKey || available <= 0) continue;
        const outstanding = remaining.get(treatment.id) || 0;
        const share = Math.min(outstanding, available);
        remaining.set(treatment.id, Math.max(0, roundMoney(outstanding - share)));
        available = Math.max(0, roundMoney(available - share));
      }
    });

  return { priorTreatments, remaining };
};

// Find treatments that still had an unpaid share before this collection. Prior
// receipts do not store a per-treatment balance, so apply their treatment share
// to explicitly linked lines first, then to the oldest outstanding treatment.
// The receipt lists names as references, never a made-up amount per treatment.
export const getOutstandingPreviousTreatments = (params: {
  patientId: string;
  receiptDate: string;
  treatments: ClinicalRecord[];
  payments: PaymentRecord[];
  currentTreatmentIds: string[];
}): PaymentReceiptPreviousTreatment[] => {
  const { priorTreatments, remaining } = calculateOutstandingTreatmentBalances({
    patientId: params.patientId,
    receiptDate: params.receiptDate,
    treatments: params.treatments,
    payments: params.payments,
    excludedTreatmentIds: params.currentTreatmentIds
  });

  return priorTreatments
    .filter((treatment) => (remaining.get(treatment.id) || 0) > 0)
    .map((treatment) => {
      const doctorId = normalizeString(treatment.doctor_id);
      const doctorName = normalizeString(treatment.doctor_name);
      return {
        id: treatment.id,
        date: treatment.date,
        description: normalizeString(treatment.description) || 'Treatment',
        ...(doctorId ? { doctorId } : {}),
        ...(doctorName ? { doctorName } : {})
      };
    });
};

// When collecting payment in Clinical Focus, treatments recorded by a doctor or
// before a page reload / patient reopen are absent from in-memory latestTreatmentBatch.
// Recover uncaptured same-day treatments that have not been paid or linked yet so
// payment slips and collection discounts include the current visit's treatments.
export const getUncapturedCurrentTreatmentsForPayment = (params: {
  patientId: string;
  paymentDate: string;
  patientBalance: number;
  locationId?: string | null;
  latestTreatmentBatch: ClinicalRecord[];
  treatments: ClinicalRecord[];
  payments: PaymentRecord[];
}): ClinicalRecord[] => {
  const batchRecords = params.latestTreatmentBatch.filter((record) => record.patient_id === params.patientId);
  const batchIds = new Set(batchRecords.map((record) => record.id));
  const batchCost = batchRecords.reduce((sum, record) => sum + Math.max(0, normalizeNumber(record.cost)), 0);
  const paymentDateKey = toReceiptDateKey(params.paymentDate);
  if (!paymentDateKey) return batchRecords;

  const patientPayments = dedupePaymentRecords(params.payments)
    .filter((payment) => payment.patientId === params.patientId);
  const linkedTreatmentIds = new Set(patientPayments.flatMap(getPaymentTreatmentIds));

  const { remaining } = calculateOutstandingTreatmentBalances({
    patientId: params.patientId,
    receiptDate: paymentDateKey,
    treatments: params.treatments,
    payments: patientPayments
  });

  const normalizedLocationId = normalizeString(params.locationId);
  const sameDayUnpaidCandidates = params.treatments.filter((treatment) => {
    if (treatment.patient_id !== params.patientId) return false;
    if (batchIds.has(treatment.id) || linkedTreatmentIds.has(treatment.id)) return false;
    if (toReceiptDateKey(treatment.date) !== paymentDateKey) return false;
    if (normalizedLocationId && treatment.location_id && treatment.location_id !== normalizedLocationId) return false;

    const cost = Math.max(0, normalizeNumber(treatment.cost));
    if (cost === 0) return true;
    const outstanding = remaining.get(treatment.id) || 0;
    return Math.abs(outstanding - cost) <= 0.005;
  });

  if (sameDayUnpaidCandidates.length === 0) return batchRecords;

  const remainingBalanceBudget = Math.max(0, roundMoney(normalizeNumber(params.patientBalance) - batchCost));
  const positiveCandidateTotal = sameDayUnpaidCandidates.reduce(
    (sum, treatment) => sum + Math.max(0, normalizeNumber(treatment.cost)),
    0
  );
  const acceptedCandidates = positiveCandidateTotal <= remainingBalanceBudget + 0.005
    ? sameDayUnpaidCandidates
    : sameDayUnpaidCandidates.filter((treatment) => Math.max(0, normalizeNumber(treatment.cost)) === 0);

  return mergeTreatmentRecordsById(batchRecords, acceptedCandidates);
};

const buildTreatmentLines = (treatments: ClinicalRecord[] = []): PaymentReceiptTreatmentLine[] =>
  treatments.map((treatment) => {
    const doctorId = normalizeString(treatment.doctor_id);
    const doctorName = normalizeString(treatment.doctor_name);

    return {
      id: treatment.id,
      date: normalizeString(treatment.date),
      description: normalizeString(treatment.description) || 'Treatment',
      ...(doctorId ? { doctorId } : {}),
      ...(doctorName ? { doctorName } : {}),
      teeth: Array.isArray(treatment.teeth) ? treatment.teeth : [],
      finalCost: normalizeNumber(treatment.cost),
      standardCost: normalizeNumber(treatment.standardCost ?? treatment.cost),
      discountAmount: normalizeNumber(treatment.discountAmount),
      pricingNote: treatment.pricingNote || null
    };
  });

const buildMedicineLines = (medicines: MedicineSale[] = []): PaymentReceiptMedicineLine[] =>
  medicines.map((medicine) => {
    const pricing = resolveMedicineSalePricing(medicine as MedicineSale & Record<string, unknown>);
    return {
      id: medicine.id,
      date: normalizeString(medicine.date),
      medicineName: normalizeString(medicine.medicine_name) || 'Medicine',
      quantity: normalizeNumber(medicine.quantity),
      unitPrice: normalizeNumber(medicine.unit_price),
      totalPrice: pricing.finalTotal,
      standardTotal: pricing.standardTotal,
      discountAmount: pricing.discountAmount,
      pricingNote: pricing.note === 'FOC' ? 'FOC' : pricing.note === 'Discount' ? 'DISCOUNT' : null
    };
  });

export const normalizePaymentReceiptSnapshot = (value: unknown): PaymentReceiptSnapshot | null => {
  if (!value || typeof value !== 'object') return null;

  const raw = value as Record<string, any>;
  const receiptNumber = normalizeString(raw.receiptNumber);
  const receiptDate = normalizeString(raw.receiptDate);
  const currency = raw.currency === 'MMK' ? 'MMK' : raw.currency === 'USD' ? 'USD' : null;
  const method = normalizePaymentMethodValue(raw.payment?.method);
  const amountPaid = normalizeNumber(raw.payment?.amountPaid);
  const allocations = normalizePaymentAllocations(raw.payment?.allocations, method, amountPaid);
  const status = raw.payment?.status === 'FULL' ? 'FULL' : raw.payment?.status === 'PARTIAL' ? 'PARTIAL' : null;

  if (!receiptNumber || !receiptDate || !currency || !status) return null;

  return {
    version: allocations.length > 1 || raw.version === 2 ? 2 : 1,
    ...(raw.allocationReconciled === true ? { allocationReconciled: true } : {}),
    receiptType: 'PAYMENT',
    receiptNumber,
    receiptDate,
    createdAt: normalizeString(raw.createdAt) || null,
    currency,
    clinic: {
      appName: normalizeString(raw.clinic?.appName) || 'DentalCloud Pro',
      headerTitle: normalizeString(raw.clinic?.headerTitle) || 'DentalCloud Pro',
      email: normalizeString(raw.clinic?.email),
      phone: normalizeString(raw.clinic?.phone),
      ...(normalizeString(raw.clinic?.locationId) ? { locationId: normalizeString(raw.clinic.locationId) } : {}),
      ...(normalizeString(raw.clinic?.branchName) ? { branchName: normalizeString(raw.clinic.branchName) } : {}),
      ...(normalizeString(raw.clinic?.address) ? { address: normalizeString(raw.clinic.address) } : {})
    },
    patient: {
      id: normalizeString(raw.patient?.id),
      name: normalizeString(raw.patient?.name) || 'Unknown Patient',
      email: normalizeString(raw.patient?.email),
      phone: normalizeString(raw.patient?.phone),
      patientUniqueId: normalizeString(raw.patient?.patientUniqueId)
    },
    payment: {
      amountPaid,
      method: allocations.length > 1 ? 'MIXED' : method,
      ...(allocations.length > 1 || raw.version === 2 ? { allocations } : {}),
      status,
      balanceBefore: normalizeNumber(raw.payment?.balanceBefore),
      balanceAfter: normalizeNumber(raw.payment?.balanceAfter),
      serviceFeeAmount: normalizeNumber(raw.payment?.serviceFeeAmount),
      serviceFeeCategory: raw.payment?.serviceFeeCategory === 'NEW'
        ? 'NEW'
        : raw.payment?.serviceFeeCategory === 'RETURNING'
          ? 'RETURNING'
          : null,
      recordedByUserName: normalizeString(raw.payment?.recordedByUserName) || null
    },
    treatments: Array.isArray(raw.treatments) ? raw.treatments.map(normalizeTreatmentLine).filter(Boolean) as PaymentReceiptTreatmentLine[] : [],
    ...(Array.isArray(raw.previousTreatments)
      ? { previousTreatments: raw.previousTreatments.map(normalizePreviousTreatment).filter(Boolean) as PaymentReceiptPreviousTreatment[] }
      : {}),
    medicines: Array.isArray(raw.medicines) ? raw.medicines.map(normalizeMedicineLine).filter(Boolean) as PaymentReceiptMedicineLine[] : []
  };
};

export const buildPaymentReceiptSnapshot = (params: {
  patient: Patient;
  amountPaid: number;
  paymentMethod: PaymentMethod;
  allocations?: PaymentAllocation[];
  paymentDate: string;
  receiptNumber: string;
  balanceBefore: number;
  balanceAfter: number;
  paymentStatus: 'FULL' | 'PARTIAL';
  createdAt?: string | null;
  recordedByUserName?: string | null;
  serviceFeeAmount?: number;
  serviceFeeCategory?: 'NEW' | 'RETURNING' | null;
  treatments?: ClinicalRecord[];
  previousTreatments?: PaymentReceiptPreviousTreatment[];
  medicines?: MedicineSale[];
  clinic: ReceiptClinicContext;
}): PaymentReceiptSnapshot => {
  const clinicEmail = normalizeString(params.clinic.receiptInfo?.email);
  const clinicPhone = normalizeString(params.clinic.receiptInfo?.phone);
  const normalizedAppName = normalizeString(params.clinic.appName) || 'DentalCloud Pro';

  const allocations = normalizePaymentAllocations(params.allocations, params.paymentMethod, params.amountPaid);
  const treatments = buildTreatmentLines(params.treatments);
  const medicines = buildMedicineLines(params.medicines);
  const capturedTotal = treatments.reduce((sum, item) => sum + Math.max(0, item.finalCost), 0)
    + medicines.reduce((sum, item) => sum + Math.max(0, item.totalPrice), 0)
    + Math.max(0, normalizeNumber(params.serviceFeeAmount));
  return {
    version: allocations.length > 1 ? 2 : 1,
    ...(Math.abs(capturedTotal - Math.max(0, normalizeNumber(params.amountPaid))) <= 0.005
      ? { allocationReconciled: true as const }
      : {}),
    receiptType: 'PAYMENT',
    receiptNumber: params.receiptNumber,
    receiptDate: params.paymentDate,
    createdAt: params.createdAt || null,
    currency: params.clinic.currency,
    clinic: {
      appName: normalizedAppName,
      headerTitle: resolveReceiptHeaderTitle(params.clinic.receiptHeaderTitle, normalizedAppName),
      email: clinicEmail,
      phone: clinicPhone,
      ...(normalizeString(params.clinic.locationId) ? { locationId: normalizeString(params.clinic.locationId) } : {}),
      ...(normalizeString(params.clinic.branchName) ? { branchName: normalizeString(params.clinic.branchName) } : {}),
      ...(normalizeString(params.clinic.address) ? { address: normalizeString(params.clinic.address) } : {})
    },
    patient: {
      id: params.patient.id,
      name: params.patient.name,
      email: normalizeString(params.patient.email),
      phone: normalizeString(params.patient.phone),
      patientUniqueId: normalizeString(params.patient.patient_unique_id)
    },
    payment: {
      amountPaid: Math.max(0, normalizeNumber(params.amountPaid)),
      method: getPaymentHeaderMethod(allocations),
      ...(allocations.length > 1 ? { allocations } : {}),
      status: params.paymentStatus,
      balanceBefore: Math.max(0, normalizeNumber(params.balanceBefore)),
      balanceAfter: Math.max(0, normalizeNumber(params.balanceAfter)),
      serviceFeeAmount: Math.max(0, normalizeNumber(params.serviceFeeAmount)),
      serviceFeeCategory: params.serviceFeeCategory === 'NEW' || params.serviceFeeCategory === 'RETURNING'
        ? params.serviceFeeCategory
        : null,
      recordedByUserName: normalizeString(params.recordedByUserName) || null
    },
    treatments,
    ...(params.previousTreatments?.length
      ? { previousTreatments: params.previousTreatments.map((treatment) => ({ ...treatment })) }
      : {}),
    medicines
  };
};

export const getReceiptTreatmentAllocationAmount = (
  paymentAmount: unknown,
  receiptSnapshot: unknown
): number => {
  const collected = Math.max(0, normalizeNumber(paymentAmount));
  const snapshot = normalizePaymentReceiptSnapshot(receiptSnapshot);
  if (!snapshot) return collected;
  const treatmentTotal = (snapshot.treatments || []).reduce((sum, item) => sum + Math.max(0, item.finalCost), 0);
  const medicineTotal = (snapshot.medicines || []).reduce((sum, item) => sum + Math.max(0, item.totalPrice), 0);
  const serviceFee = Math.max(0, normalizeNumber(snapshot.payment.serviceFeeAmount));
  return Math.min(treatmentTotal, Math.max(0, collected - serviceFee - medicineTotal));
};

export const buildLegacyPaymentReceiptSnapshot = (
  payment: PaymentRecord,
  clinic: ReceiptClinicContext
): PaymentReceiptSnapshot => {
  const paymentDate = normalizeString(payment.date) || normalizeString(payment.createdAt).slice(0, 10);
  const receiptNumber = normalizeString(payment.receiptNumber) || `REC-${payment.id}`;
  const balanceAfter = Math.max(0, normalizeNumber(payment.remainingBalance));
  const balanceBefore = Math.max(balanceAfter, normalizeNumber(payment.balanceBefore ?? balanceAfter + normalizeNumber(payment.amount)));

  const allocations = normalizePaymentAllocations(payment.allocations, payment.paymentMethod, payment.amount);
  return {
    version: allocations.length > 1 ? 2 : 1,
    receiptType: 'PAYMENT',
    receiptNumber,
    receiptDate: paymentDate,
    createdAt: payment.createdAt || null,
    currency: clinic.currency,
    clinic: {
      appName: normalizeString(clinic.appName) || 'DentalCloud Pro',
      headerTitle: resolveReceiptHeaderTitle(clinic.receiptHeaderTitle, clinic.appName || 'DentalCloud Pro'),
      email: normalizeString(clinic.receiptInfo?.email),
      phone: normalizeString(clinic.receiptInfo?.phone),
      ...(normalizeString(clinic.locationId) ? { locationId: normalizeString(clinic.locationId) } : {}),
      ...(normalizeString(clinic.branchName) ? { branchName: normalizeString(clinic.branchName) } : {}),
      ...(normalizeString(clinic.address) ? { address: normalizeString(clinic.address) } : {})
    },
    patient: {
      id: payment.patientId,
      name: normalizeString(payment.patient_name) || 'Unknown Patient'
    },
    payment: {
      amountPaid: Math.max(0, normalizeNumber(payment.amount)),
      method: getPaymentHeaderMethod(allocations),
      ...(allocations.length > 1 ? { allocations } : {}),
      status: payment.type === 'FULL' ? 'FULL' : 'PARTIAL',
      balanceBefore,
      balanceAfter,
      serviceFeeAmount: 0,
      serviceFeeCategory: null,
      recordedByUserName: normalizeString(payment.createdByUserName) || null
    }
  };
};

export const paymentReceiptSnapshotNeedsTreatmentHydration = (
  snapshot: PaymentReceiptSnapshot
): boolean => {
  const treatments = snapshot.treatments || [];
  if (treatments.length === 0) return true;
  const treatmentTotal = treatments.reduce((sum, item) => sum + Math.max(0, normalizeNumber(item.finalCost)), 0);
  const medicineTotal = (snapshot.medicines || []).reduce((sum, item) => sum + Math.max(0, normalizeNumber(item.totalPrice)), 0);
  const serviceFee = Math.max(0, normalizeNumber(snapshot.payment.serviceFeeAmount));
  const previousTreatmentBalance = Math.max(
    0,
    roundMoney(normalizeNumber(snapshot.payment.balanceBefore) - (treatmentTotal + medicineTotal + serviceFee))
  );
  return previousTreatmentBalance > 0 && !(snapshot.previousTreatments?.length);
};

// Backfill missing treatment lines or brought-forward treatment references when
// reprinting a legacy payment or an older snapshot whose treatments array was
// empty. Existing immutable snapshot lines are preserved without modification.
export const hydratePaymentReceiptSnapshotTreatments = (params: {
  snapshot: PaymentReceiptSnapshot;
  payment: PaymentRecord;
  treatments: ClinicalRecord[];
  payments: PaymentRecord[];
}): PaymentReceiptSnapshot => {
  const { snapshot, payment } = params;
  const existingTreatments = snapshot.treatments || [];
  const existingPreviousTreatments = snapshot.previousTreatments || [];
  if (!paymentReceiptSnapshotNeedsTreatmentHydration(snapshot)) return snapshot;

  const receiptDateKey = toReceiptDateKey(snapshot.receiptDate || payment.date || payment.createdAt);
  const paymentCreatedAt = payment.createdAt || snapshot.createdAt || null;
  const patientTreatments = params.treatments.filter((treatment) => treatment.patient_id === payment.patientId);
  if (patientTreatments.length === 0) return snapshot;

  const eligibleTreatments = patientTreatments.filter(
    (treatment) => !wasTreatmentRecordedAfterPayment(treatment, paymentCreatedAt)
  );
  const targetDedupeKey = getPaymentDedupeKey(payment);
  const otherPayments = dedupePaymentRecords(params.payments).filter(
    (candidate) => candidate.patientId === payment.patientId
      && candidate.id !== payment.id
      && getPaymentDedupeKey(candidate) !== targetDedupeKey
  );
  const priorPayments = otherPayments.filter(
    (candidate) => isPaymentStrictlyPrior(candidate, payment, receiptDateKey, paymentCreatedAt)
  );

  const medicineTotal = (snapshot.medicines || []).reduce(
    (sum, item) => sum + Math.max(0, normalizeNumber(item.totalPrice)),
    0
  );
  const serviceFee = Math.max(0, normalizeNumber(snapshot.payment.serviceFeeAmount));
  const balanceBefore = Math.max(0, normalizeNumber(snapshot.payment.balanceBefore));

  let resolvedTreatments = existingTreatments;
  if (resolvedTreatments.length === 0) {
    const linkedIds = Array.from(new Set((payment.treatmentIds || []).filter(Boolean)));
    if (linkedIds.length > 0) {
      const byId = new Map(patientTreatments.map((treatment) => [treatment.id, treatment]));
      const matched = linkedIds
        .map((id) => byId.get(id))
        .filter((treatment): treatment is ClinicalRecord => Boolean(treatment));
      if (matched.length > 0) {
        resolvedTreatments = buildTreatmentLines(matched);
      }
    } else if (receiptDateKey) {
      const linkedToOtherPayments = new Set(otherPayments.flatMap(getPaymentTreatmentIds));
      const { remaining } = calculateOutstandingTreatmentBalances({
        patientId: payment.patientId,
        receiptDate: receiptDateKey,
        treatments: eligibleTreatments,
        payments: priorPayments
      });

      const sameDayCandidates = eligibleTreatments
        .filter((treatment) => {
          if (toReceiptDateKey(treatment.date) !== receiptDateKey) return false;
          if (linkedToOtherPayments.has(treatment.id)) return false;
          const cost = Math.max(0, normalizeNumber(treatment.cost));
          if (cost === 0) return true;
          const outstanding = remaining.get(treatment.id) || 0;
          return Math.abs(outstanding - cost) <= 0.005;
        })
        .sort((a, b) => toReceiptDateKey(a.date).localeCompare(toReceiptDateKey(b.date)) || a.id.localeCompare(b.id));

      if (sameDayCandidates.length > 0) {
        const availableTreatmentBudget = Math.max(0, roundMoney(balanceBefore - medicineTotal - serviceFee));
        const sameDayPositiveTotal = sameDayCandidates.reduce(
          (sum, treatment) => sum + Math.max(0, normalizeNumber(treatment.cost)),
          0
        );
        const acceptedSameDay = sameDayPositiveTotal <= availableTreatmentBudget + 0.005
          ? sameDayCandidates
          : sameDayCandidates.filter((treatment) => Math.max(0, normalizeNumber(treatment.cost)) === 0);

        if (acceptedSameDay.length > 0) {
          resolvedTreatments = buildTreatmentLines(acceptedSameDay);
        }
      }
    }
  }

  const resolvedTreatmentTotal = resolvedTreatments.reduce(
    (sum, item) => sum + Math.max(0, normalizeNumber(item.finalCost)),
    0
  );
  const previousTreatmentBalance = Math.max(
    0,
    roundMoney(balanceBefore - (resolvedTreatmentTotal + medicineTotal + serviceFee))
  );

  const treatmentsChanged = resolvedTreatments !== existingTreatments && resolvedTreatments.length > 0;
  const resolvedTreatmentIds = new Set(resolvedTreatments.map((treatment) => treatment.id));
  let resolvedPreviousTreatments = treatmentsChanged
    ? existingPreviousTreatments.filter((treatment) => !resolvedTreatmentIds.has(treatment.id))
    : existingPreviousTreatments;

  if (previousTreatmentBalance === 0 && treatmentsChanged) {
    resolvedPreviousTreatments = [];
  } else if (resolvedPreviousTreatments.length === 0 && previousTreatmentBalance > 0 && receiptDateKey) {
    resolvedPreviousTreatments = getOutstandingPreviousTreatments({
      patientId: payment.patientId,
      receiptDate: receiptDateKey,
      treatments: eligibleTreatments,
      payments: priorPayments,
      currentTreatmentIds: resolvedTreatments.map((treatment) => treatment.id)
    });
  }

  const previousChanged = resolvedPreviousTreatments.length !== existingPreviousTreatments.length
    || resolvedPreviousTreatments.some((item, index) => item.id !== existingPreviousTreatments[index]?.id);
  if (!treatmentsChanged && !previousChanged) return snapshot;

  const nextSnapshot: PaymentReceiptSnapshot = {
    ...snapshot,
    ...(treatmentsChanged ? { treatments: resolvedTreatments } : {})
  };
  if (resolvedPreviousTreatments.length > 0) {
    nextSnapshot.previousTreatments = resolvedPreviousTreatments;
  } else if (previousChanged) {
    delete nextSnapshot.previousTreatments;
  }
  return nextSnapshot;
};
