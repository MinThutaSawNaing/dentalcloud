import type { ClinicalRecord, PaymentRecord, TreatmentCostSummary } from '../types';
import type { Currency } from './currency';
import { allocateCommissionablePayments } from './doctorCommissionLedger';
import {
  dedupePaymentRecords,
  getPaymentTreatmentIds,
  getPaymentTreatmentShare
} from './paymentTreatmentAllocation';
import { chunkUniqueIds, REPORT_URL_BATCH_SIZE } from './reportBatching';
import { getPaymentReceivedAmount } from './paymentHistory';
import { getPaymentAllocationTotal, normalizePaymentAllocations } from './paymentMethods';
import { getPaymentServiceFeeAmount } from './serviceFee';

export interface MonthlyReportSourceRecord extends ClinicalRecord {
  patient_age?: number | null;
  patient_phone?: string | null;
  patient_city?: string | null;
  patient_township?: string | null;
}

export interface MonthlyReportData {
  records: MonthlyReportSourceRecord[];
  allocationRecords?: MonthlyReportSourceRecord[];
  payments: PaymentRecord[];
  costSummaries: Record<string, TreatmentCostSummary>;
  dateFrom?: string;
  dateTo?: string;
}

export interface MonthlyReportRow {
  treatmentId: string;
  date: string;
  patientId: string;
  patientName: string;
  age: number | null;
  phone: string;
  city: string;
  township: string;
  patientType: string;
  treatment: string;
  doctor: string;
  cost: number;
  payment: number;
  paymentBreakdown?: MonthlyReportPaymentBreakdown;
  isPaymentOnly?: boolean;
  balance: number;
  labCost: number;
  materialCost: number;
  specialDoctorCost: number;
  doctorCost: number;
  totalCost: number;
  netProfit: number;
  netMargin: number;
}

export interface MonthlyReportPaymentBreakdown {
  treatment: number;
  banking: number;
  cash: number;
  otherMethods: number;
  unassigned: number;
  serviceCharges: number;
  otherReceipts: number;
}

export interface MonthlyReportDetailRow extends MonthlyReportRow {
  treatmentIds: string[];
  treatmentCount: number;
}

export interface MonthlyReportSummary {
  treatmentCount: number;
  patientCount: number;
  production: number;
  payment: number;
  balance: number;
  labCost: number;
  materialCost: number;
  specialDoctorCost: number;
  doctorCost: number;
  totalCost: number;
  netProfit: number;
  netMargin: number;
  collectionRate: number;
  // Actual receipts on payment dates, not capped by treatment debt. Optional
  // for compatibility with callers supplying treatment-only report fixtures.
  periodCollected?: number;
  paymentBreakdown?: MonthlyReportPaymentBreakdown;
  paymentOnlyPatientCount?: number;
  paymentOnlyCollected?: number;
}

export interface MonthlyReportGroup {
  name: string;
  treatments: number;
  patients: number;
  production: number;
  payment: number;
  totalCost: number;
  netProfit: number;
  netMargin: number;
}

export interface MonthlyReport {
  rows: MonthlyReportRow[];
  // Detail rows are date-based: treatment production stays on the treatment
  // date, while later collections are represented by zero-production rows on
  // their payment dates. Balances are closing treatment receivables, while
  // `rows` remains the treatment-only source used by the analysis groups.
  detailRows?: MonthlyReportRow[];
  summary: MonthlyReportSummary;
  byTreatment: MonthlyReportGroup[];
  byDoctor: MonthlyReportGroup[];
  byPatientType: MonthlyReportGroup[];
}

export interface MonthlyReportMetadata {
  dateFrom: string;
  dateTo: string;
  locationName: string;
  currency: Currency;
  generatedAt?: Date;
}

export interface MonthlyReportProgress {
  percent: number;
  label: string;
}

export type MonthlyReportProgressCallback = (progress: MonthlyReportProgress) => void;

// Keep PostgREST `in.(...)` URLs below production proxy limits. Larger UUID batches can
// be rejected by the gateway before CORS headers are added, which browsers report as a
// misleading CORS failure rather than an HTTP 414/502 response.
export const MONTHLY_REPORT_PATIENT_BATCH_SIZE = REPORT_URL_BATCH_SIZE;

export const chunkMonthlyReportPatientIds = (patientIds: string[]): string[][] => chunkUniqueIds(patientIds);

const money = (value: unknown): number => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.round(numeric * 100) / 100 : 0;
};

const positiveMoney = (value: unknown): number => Math.max(0, money(value));

const emptyBreakdown = (): MonthlyReportPaymentBreakdown => ({
  treatment: 0, banking: 0, cash: 0, otherMethods: 0, unassigned: 0, serviceCharges: 0, otherReceipts: 0
});

const sumBreakdowns = (a: MonthlyReportPaymentBreakdown, b?: MonthlyReportPaymentBreakdown): MonthlyReportPaymentBreakdown => ({
  treatment: money(a.treatment + (b?.treatment ?? 0)),
  banking: money(a.banking + (b?.banking ?? 0)),
  cash: money(a.cash + (b?.cash ?? 0)),
  otherMethods: money(a.otherMethods + (b?.otherMethods ?? 0)),
  unassigned: money(a.unassigned + (b?.unassigned ?? 0)),
  serviceCharges: money(a.serviceCharges + (b?.serviceCharges ?? 0)),
  otherReceipts: money(a.otherReceipts + (b?.otherReceipts ?? 0))
});

const buildReceiptBreakdown = (payment: PaymentRecord, amount: number): MonthlyReportPaymentBreakdown => {
  const snapshot = payment.receiptSnapshot?.payment;
  const serviceCharges = Math.min(amount, positiveMoney(getPaymentServiceFeeAmount(payment)));
  const treatment = Math.min(positiveMoney(getPaymentTreatmentShare(payment)), money(amount - serviceCharges));
  const nonTreatment = money(amount - treatment);
  const recorded = normalizePaymentAllocations(payment.allocations);
  const snapshotAllocations = normalizePaymentAllocations(snapshot?.allocations, snapshot?.method, snapshot?.amountPaid);
  const allocations = recorded.length > 0 ? recorded : normalizePaymentAllocations([], payment.paymentMethod, amount);
  const methods = allocations.length > 0 ? allocations : (!payment.corrections?.length && getPaymentAllocationTotal(snapshotAllocations) === amount ? snapshotAllocations : []);
  const totals = emptyBreakdown();
  if (getPaymentAllocationTotal(methods) <= amount) {
    for (const allocation of methods) {
      const bucket = allocation.method === 'CASH' ? 'cash' : allocation.method.endsWith('_BANKING') ? 'banking' : 'otherMethods';
      totals[bucket] = money(totals[bucket] + allocation.amount);
    }
  }

  // Allocations describe the full receipt, not its line items. Only attribute
  // the portion that must be treatment even if this bucket paid all other items.
  const banking = positiveMoney(totals.banking - nonTreatment);
  const cash = positiveMoney(totals.cash - nonTreatment);
  const otherMethods = positiveMoney(totals.otherMethods - nonTreatment);
  return {
    treatment, banking, cash, otherMethods,
    unassigned: money(treatment - banking - cash - otherMethods),
    serviceCharges,
    otherReceipts: money(nonTreatment - serviceCharges)
  };
};

const combineLabels = (labels: string[]): string => {
  const counts = new Map<string, number>();
  labels.forEach(label => counts.set(label, (counts.get(label) || 0) + 1));
  return Array.from(counts, ([label, count]) => count > 1 ? `${label} ×${count}` : label).join('; ');
};

const combineDistinctLabels = (labels: string[]): string => Array.from(new Set(labels)).join('; ');

const isValidLocalDate = (value: string): boolean => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

export const groupMonthlyReportDetailRows = (rows: MonthlyReportRow[]): MonthlyReportDetailRow[] => {
  const groups = new Map<string, MonthlyReportRow[]>();

  rows.forEach((row, index) => {
    const hasPatientId = Boolean(row.patientId?.trim());
    const hasLocalDate = isValidLocalDate(row.date || '');
    const key = hasPatientId && hasLocalDate
      ? `${row.patientId.trim()}|${row.date}`
      : `treatment:${row.treatmentId || index}`;
    groups.set(key, [...(groups.get(key) || []), row]);
  });

  return Array.from(groups.values()).map(group => {
    const sortedGroup = [...group].sort((a, b) => a.treatmentId.localeCompare(b.treatmentId));
    const first = sortedGroup[0];
    const sum = (selector: (row: MonthlyReportRow) => number) => money(sortedGroup.reduce((total, row) => total + selector(row), 0));
    const cost = sum(row => row.cost);
    const payment = sum(row => row.payment);
    const balance = sum(row => row.balance);
    const labCost = sum(row => row.labCost);
    const materialCost = sum(row => row.materialCost);
    const specialDoctorCost = sum(row => row.specialDoctorCost);
    const doctorCost = sum(row => row.doctorCost);
    const totalCost = sum(row => row.totalCost);
    const netProfit = sum(row => row.netProfit);

    return {
      ...first,
      treatmentId: sortedGroup.map(row => row.treatmentId).join('|'),
      treatmentIds: sortedGroup.map(row => row.treatmentId),
      treatmentCount: sortedGroup.length,
      treatment: combineLabels(sortedGroup.map(row => row.treatment)),
      doctor: combineDistinctLabels(sortedGroup.map(row => row.doctor)),
      cost,
      payment,
      paymentBreakdown: sortedGroup.some(row => row.paymentBreakdown)
        ? sortedGroup.reduce((total, row) => sumBreakdowns(total, row.paymentBreakdown), emptyBreakdown())
        : undefined,
      ...(sortedGroup.every(row => row.isPaymentOnly) ? { isPaymentOnly: true } : {}),
      balance,
      labCost,
      materialCost,
      specialDoctorCost,
      doctorCost,
      totalCost,
      netProfit,
      netMargin: cost > 0 ? netProfit / cost : 0
    };
  }).sort((a, b) => (
    a.date.localeCompare(b.date)
    || a.patientName.localeCompare(b.patientName)
    || a.patientId.localeCompare(b.patientId)
    || a.treatmentIds[0].localeCompare(b.treatmentIds[0])
  ));
};

const buildPaymentAllocations = (
  records: MonthlyReportSourceRecord[],
  payments: PaymentRecord[]
) => {
  const uniquePayments = dedupePaymentRecords(payments);
  return allocateCommissionablePayments(
    records.map(record => ({
      id: record.id,
      patientId: record.patient_id,
      date: record.date,
      cost: positiveMoney(record.cost)
    })),
    uniquePayments.map(payment => ({
      id: payment.id,
      patientId: payment.patientId,
      date: payment.date,
      createdAt: payment.createdAt,
      commissionableAmount: getPaymentTreatmentShare(payment),
      treatmentIds: getPaymentTreatmentIds(payment)
    }))
  );
};

const buildPaymentByTreatment = (allocations: ReturnType<typeof buildPaymentAllocations>): Map<string, number> => {
  return allocations.reduce((map, allocation) => {
    map.set(allocation.treatmentId, money((map.get(allocation.treatmentId) || 0) + allocation.amount));
    return map;
  }, new Map<string, number>());
};

const firstTrimmed = (...values: Array<string | null | undefined>): string => {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return '';
};

const parseAge = (...values: Array<number | null | undefined>): number | null => {
  for (const value of values) {
    if (value !== null && value !== undefined && String(value).trim() !== '' && Number.isFinite(Number(value))) {
      return Number(value);
    }
  }
  return null;
};

const buildDateBasedDetailRows = (
  treatmentRows: MonthlyReportRow[],
  allocationRecords: MonthlyReportSourceRecord[],
  payments: PaymentRecord[],
  paymentAllocations: ReturnType<typeof buildPaymentAllocations>,
  dateFrom?: string,
  dateTo?: string
): MonthlyReportRow[] => {
  const uniquePayments = dedupePaymentRecords(payments);
  if (treatmentRows.length === 0 && uniquePayments.length === 0) return [];

  const dateSource = treatmentRows.length > 0
    ? treatmentRows.map(row => row.date).filter(Boolean)
    : uniquePayments.map(payment => payment.date).filter(Boolean);
  const inferredFrom = dateSource.length > 0
    ? dateSource.reduce((earliest, value) => value < earliest ? value : earliest, dateSource[0])
    : '';
  const inferredTo = dateSource.length > 0
    ? dateSource.reduce((latest, value) => value > latest ? value : latest, dateSource[0])
    : '';
  const from = dateFrom || inferredFrom;
  const to = dateTo || inferredTo;
  const recordsById = new Map(allocationRecords.map(record => [record.id, record]));
  const reportPatientIds = new Set(treatmentRows.map(row => row.patientId));
  const allocatedTreatmentIdsByPayment = new Map<string, string[]>();
  paymentAllocations.forEach((allocation) => {
    const list = allocatedTreatmentIdsByPayment.get(allocation.paymentId) || [];
    if (!list.includes(allocation.treatmentId)) list.push(allocation.treatmentId);
    allocatedTreatmentIdsByPayment.set(allocation.paymentId, list);
  });

  const paymentByPatientDate = new Map<string, {
    amount: number;
    breakdown: MonthlyReportPaymentBreakdown;
    paymentIds: string[];
    treatmentIds: string[];
    payments: PaymentRecord[];
  }>();

  // Collections are receipts, not commissionable treatment allocations. The
  // latter deliberately omit non-treatment charges and cap at outstanding debt.
  uniquePayments.forEach((payment) => {
    if (!payment.date || (from && payment.date < from) || (to && payment.date > to) || !payment.patientId) return;
    const treatmentIds = getPaymentTreatmentIds(payment);
    // Preserve the existing branch/scope guard for explicitly linked receipts.
    if (treatmentIds.some(id => recordsById.get(id)?.patient_id !== payment.patientId)) return;
    const amount = positiveMoney(getPaymentReceivedAmount(payment));
    if (amount <= 0) return;
    const key = `${payment.patientId}|${payment.date}`;
    const current = paymentByPatientDate.get(key) || {
      amount: 0,
      breakdown: emptyBreakdown(),
      paymentIds: [],
      treatmentIds: [],
      payments: []
    };
    current.amount = money(current.amount + amount);
    current.breakdown = sumBreakdowns(current.breakdown, buildReceiptBreakdown(payment, amount));
    current.paymentIds.push(payment.id);
    current.treatmentIds = Array.from(new Set([...current.treatmentIds, ...treatmentIds]));
    current.payments.push(payment);
    paymentByPatientDate.set(key, current);
  });

  const treatmentRowsByPatientDate = new Map<string, MonthlyReportRow[]>();
  treatmentRows.forEach((row) => {
    const key = `${row.patientId}|${row.date}`;
    const rows = treatmentRowsByPatientDate.get(key) || [];
    rows.push(row);
    treatmentRowsByPatientDate.set(key, rows);
  });

  // Keep a collection on only one treatment row per patient/date so the
  // existing same-day grouping does not duplicate it across multiple services.
  const detailRows: MonthlyReportRow[] = treatmentRows.map((row) => ({ ...row, payment: 0 }));
  treatmentRowsByPatientDate.forEach((rows, key) => {
    const collection = paymentByPatientDate.get(key);
    if (!collection) return;
    const firstRow = rows[0];
    const index = treatmentRows.indexOf(firstRow);
    if (index < 0) return;
    detailRows[index] = {
      ...detailRows[index],
      payment: collection.amount,
      paymentBreakdown: collection.breakdown
    };
    paymentByPatientDate.delete(key);
  });

  // Payments made without a same-day treatment (including later balance payments
  // and payment-only patients whose treatments were in an earlier period) appear
  // as zero-production detail rows on the day the receipt was collected.
  paymentByPatientDate.forEach((collection, key) => {
    const [patientId, paymentDate] = key.split('|');
    const isPaymentOnly = !reportPatientIds.has(patientId);
    const patient = allocationRecords.find(record => record.patient_id === patientId);
    const linkedTreatments = collection.treatmentIds
      .map(treatmentId => recordsById.get(treatmentId))
      .filter((record): record is MonthlyReportSourceRecord => Boolean(record));
    const allocatedTreatments = isPaymentOnly && linkedTreatments.length === 0
      ? Array.from(new Set(collection.paymentIds.flatMap(id => allocatedTreatmentIdsByPayment.get(id) || [])))
          .map(treatmentId => recordsById.get(treatmentId))
          .filter((record): record is MonthlyReportSourceRecord => Boolean(record))
      : [];
    const doctorSourceTreatments = linkedTreatments.length > 0 ? linkedTreatments : allocatedTreatments;
    const treatmentLabel = isPaymentOnly
      ? (linkedTreatments.length > 0 || allocatedTreatments.length > 0 || collection.breakdown.treatment > 0
        ? 'Prior balance payment'
        : collection.breakdown.serviceCharges > 0 && collection.breakdown.otherReceipts === 0
          ? 'Service charge payment'
          : 'Payment')
      : (linkedTreatments.length > 0 ? 'Balance payment' : 'Payment');

    detailRows.push({
      treatmentId: `payment-${collection.paymentIds.join('|')}`,
      date: paymentDate,
      patientId,
      patientName: firstTrimmed(
        patient?.patient_name,
        ...collection.payments.map(payment => payment.patient_name),
        ...collection.payments.map(payment => payment.receiptSnapshot?.patient?.name)
      ) || 'Unknown patient',
      age: parseAge(patient?.patient_age, ...collection.payments.map(payment => payment.patient_age)),
      phone: firstTrimmed(
        patient?.patient_phone,
        ...collection.payments.map(payment => payment.patient_phone),
        ...collection.payments.map(payment => payment.receiptSnapshot?.patient?.phone)
      ) || 'Not recorded',
      city: firstTrimmed(
        patient?.patient_city,
        ...collection.payments.map(payment => payment.patient_city)
      ) || 'Not recorded',
      township: firstTrimmed(
        patient?.patient_township,
        ...collection.payments.map(payment => payment.patient_township)
      ) || 'Not recorded',
      patientType: firstTrimmed(
        patient?.patient_type,
        ...collection.payments.map(payment => payment.patient_type)
      ) || 'Not assigned',
      treatment: treatmentLabel,
      doctor: Array.from(new Set(doctorSourceTreatments.map(record => record.doctor_name?.trim()).filter(Boolean))).join('; ') || 'Unassigned',
      cost: 0,
      payment: collection.amount,
      paymentBreakdown: collection.breakdown,
      ...(isPaymentOnly ? { isPaymentOnly: true } : {}),
      balance: 0,
      labCost: 0,
      materialCost: 0,
      specialDoctorCost: 0,
      doctorCost: 0,
      totalCost: 0,
      netProfit: 0,
      netMargin: 0
    });
  });

  return detailRows.sort((a, b) => (
    a.date.localeCompare(b.date) || a.patientName.localeCompare(b.patientName) || a.treatmentId.localeCompare(b.treatmentId)
  ));
};

const summarizeRows = (rows: MonthlyReportRow[]): MonthlyReportSummary => {
  const total = (selector: (row: MonthlyReportRow) => number) => money(rows.reduce((sum, row) => sum + selector(row), 0));
  const production = total(row => row.cost);
  const payment = total(row => row.payment);
  const netProfit = total(row => row.netProfit);
  return {
    treatmentCount: rows.length,
    patientCount: new Set(rows.map(row => row.patientId).filter(Boolean)).size,
    production,
    payment,
    balance: total(row => row.balance),
    labCost: total(row => row.labCost),
    materialCost: total(row => row.materialCost),
    specialDoctorCost: total(row => row.specialDoctorCost),
    doctorCost: total(row => row.doctorCost),
    totalCost: total(row => row.totalCost),
    netProfit,
    netMargin: production > 0 ? netProfit / production : 0,
    collectionRate: production > 0 ? payment / production : 0
  };
};

const groupRows = (rows: MonthlyReportRow[], key: (row: MonthlyReportRow) => string): MonthlyReportGroup[] => {
  const groups = new Map<string, MonthlyReportRow[]>();
  rows.forEach(row => {
    const name = key(row) || 'Not recorded';
    groups.set(name, [...(groups.get(name) || []), row]);
  });
  return Array.from(groups, ([name, group]) => {
    const summary = summarizeRows(group);
    return {
      name,
      treatments: summary.treatmentCount,
      patients: summary.patientCount,
      production: summary.production,
      payment: summary.payment,
      totalCost: summary.totalCost,
      netProfit: summary.netProfit,
      netMargin: summary.netMargin
    };
  }).sort((a, b) => b.production - a.production || a.name.localeCompare(b.name));
};

export const buildMonthlyReport = (data: MonthlyReportData): MonthlyReport => {
  const allocationRecords = data.allocationRecords || data.records;
  const paymentAllocations = buildPaymentAllocations(allocationRecords, data.payments);
  const paymentByTreatment = buildPaymentByTreatment(paymentAllocations);
  const rows = data.records.map((record): MonthlyReportRow => {
    const cost = positiveMoney(record.cost);
    const payment = Math.min(cost, positiveMoney(paymentByTreatment.get(record.id)));
    const costs = data.costSummaries[record.id];
    const labCost = positiveMoney(costs?.labTotal);
    const materialCost = positiveMoney(costs?.materialTotal);
    const specialDoctorCost = positiveMoney(costs?.specialDoctorTotal);
    const doctorCost = positiveMoney(record.doctorEarnings);
    const totalCost = money(labCost + materialCost + specialDoctorCost + doctorCost);
    const netProfit = money(cost - totalCost);
    return {
      treatmentId: record.id,
      date: record.date,
      patientId: record.patient_id,
      patientName: record.patient_name?.trim() || 'Unknown patient',
      age: record.patient_age !== null && record.patient_age !== undefined && Number.isFinite(Number(record.patient_age))
        ? Number(record.patient_age)
        : null,
      phone: record.patient_phone?.trim() || 'Not recorded',
      city: record.patient_city?.trim() || 'Not recorded',
      township: record.patient_township?.trim() || 'Not recorded',
      patientType: record.patient_type?.trim() || 'Not assigned',
      treatment: record.description?.trim() || 'Treatment',
      doctor: record.doctor_name?.trim() || 'Unassigned',
      cost,
      payment,
      balance: money(Math.max(0, cost - payment)),
      labCost,
      materialCost,
      specialDoctorCost,
      doctorCost,
      totalCost,
      netProfit,
      netMargin: cost > 0 ? netProfit / cost : 0
    };
  }).sort((a, b) => a.date.localeCompare(b.date) || a.patientName.localeCompare(b.patientName) || a.treatmentId.localeCompare(b.treatmentId));

  const detailRows = buildDateBasedDetailRows(rows, allocationRecords, data.payments, paymentAllocations, data.dateFrom, data.dateTo);
  const paymentOnlyRows = detailRows.filter(row => row.isPaymentOnly);
  return {
    rows,
    detailRows,
    summary: {
      ...summarizeRows(rows),
      periodCollected: money(detailRows.reduce((sum, row) => sum + row.payment, 0)),
      paymentBreakdown: detailRows.reduce((total, row) => sumBreakdowns(total, row.paymentBreakdown), emptyBreakdown()),
      paymentOnlyPatientCount: new Set(paymentOnlyRows.map(row => row.patientId).filter(Boolean)).size,
      paymentOnlyCollected: money(paymentOnlyRows.reduce((sum, row) => sum + row.payment, 0))
    },
    byTreatment: groupRows(rows, row => row.treatment),
    byDoctor: groupRows(rows, row => row.doctor),
    byPatientType: groupRows(rows, row => row.patientType)
  };
};

export const monthlyReportFilename = (metadata: MonthlyReportMetadata, extension: 'pdf' | 'xlsx'): string => {
  const scope = metadata.locationName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'report';
  return `monthly-report-${metadata.dateFrom}-to-${metadata.dateTo}-${scope}.${extension}`;
};
