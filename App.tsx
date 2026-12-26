
import React, { useState, useEffect, useLayoutEffect, Suspense, useMemo, useRef, useTransition, useCallback } from 'react';
import { getHistorySyncPercentage, type HistoryReadProgress } from './utils/historySyncProgress';
import ExpensesLoadProgress, { createExpenseLoadStages, type ExpenseLoadStage } from './components/ExpensesLoadProgress';
import { databaseFilteredDirectories } from './utils/directoryFeature';
import { loadMlsDateRange, type MlsDateRange, type MlsLoadProgress } from './services/mlsDateRange';
import { loadMlsDirectoryPage, type MlsDirectoryQuery } from './services/mlsDirectory';
import {
  Home,
  LayoutDashboard,
  Users,
  CreditCard, 
  Activity,
  Loader2,
  Stethoscope,
  ClipboardList,
  Calendar,
  UserCheck,
  Trash2,
  Settings,
  Shield,
  LogOut,
  Package,
  Sparkles,
  MapPin,
  Menu,
  X,
  MessageCircle,
  AlertTriangle,
  DollarSign
} from 'lucide-react';

import { Modal, Input, TimeInput, NavItem, Toast, ConfirmDialog } from './components/Shared';
import { SearchableSelect } from './components/SearchableSelect';
import { 
  Patient, 
  Appointment, 
  AppointmentRescheduleLog,
  TreatmentType, 
  ClinicalRecord,
  PaymentRecord,
  PaymentMethod,
  PaymentAllocation,
  PatientFile,
  Doctor,
  DoctorSpecialFee,
  DoctorInput,
  DoctorTreatmentCommission,
  DoctorCategoryCommission,
  DoctorSchedule,
  DoctorScheduleInput,
  User, 
  Medicine, 
  MedicineSale,
  Location,
  LoyaltyRule, 
  LoyaltyTransaction,
  Expense,
  ScheduledTask,
  ReceiptSize,
  PatientType,
  AppointmentType,
  TreatmentChargeLine,
  PaymentReceiptSnapshot,
  BranchReceiptIdentity
} from './types';
import {
  DEFAULT_PATIENT_TYPE_NAME,
  DEFAULT_PATIENT_TYPE_OPTIONS,
  TREATMENT_CATEGORIES,
  DEFAULT_NORMAL_TAB_PERMISSIONS,
  DOCTOR_DASHBOARD_TABS,
  FLEXIBLE_STAFF_TABS,
  FULL_ACCESS_TAB_PERMISSIONS,
  APP_VERSION,
  type AppTabPermission
} from './constants';
import { api } from './services/api';
import { loadStaffStartup } from './services/staffStartup';
import { formatCurrency, getCurrencySymbol, Currency } from './utils/currency';
import { usesFlatVisitCommission, singleMethodDoctorCommission, singleMethodCommissionRule } from './utils/doctorCommission';
import { buildFinancialReport, renderFinancialReportMarkdown } from './utils/aiReport';
import { auth, isSameAuthSession } from './services/auth';
import { activeStaffPresence } from './services/activeStaffPresence';
import { getMyanmarCities, getTownshipsForCity } from './utils/myanmarCities';
import { supabase } from './services/supabase';
import { canManageMaterialCosts, resolveAllowedTabs } from './utils/permissions';
import { loadEmailSettingsAsync } from './utils/emailSettings';
import { buildAppointmentClinicalFocusNotes, parseAppointmentClinicalFocus } from './utils/appointmentClinicalFocus';
import { dataCache } from './utils/dataCache';
import { mergePatientsById } from './utils/patientMerge';
import type { SelectedMedicineCharge } from './components/MedicineSelectionModal';
import { formatPaymentAllocations, formatPaymentMethod, getPaymentAllocationTotal, getPaymentHeaderMethod, isSelectablePaymentMethod, normalizePaymentAllocations, normalizePaymentMethod, PAYMENT_METHOD_OPTIONS, validatePaymentAllocations } from './utils/paymentMethods';
import { buildLegacyPaymentReceiptSnapshot, buildPaymentReceiptSnapshot, getOutstandingPreviousTreatments, getUncapturedCurrentTreatmentsForPayment, getUncapturedMedicineSalesForReceipt, hydratePaymentReceiptSnapshotTreatments, mergeTreatmentRecordsById, normalizePaymentReceiptSnapshot, paymentReceiptSnapshotNeedsTreatmentHydration, removePatientTreatmentRecords, removeTreatmentRecordById } from './utils/paymentReceipt';
import { buildTreatmentDoctorLookup } from './utils/receiptDoctors';
import { hasRecordedServiceFeeForVisit } from './utils/serviceFee';
import { getPaymentDedupeKey } from './utils/paymentTreatmentAllocation';
import { validateAuthoritativePaymentTreatments } from './utils/paymentTreatmentValidation';
import { calculateCollectionDiscount, type CollectionDiscountType } from './utils/collectionDiscount';
import { toLocalDateInputValue } from './utils/patientCreationDate';
import type { AuditFilter } from './utils/auditLogExport';
import { getAuditDirectoryPage, getAllFilteredAuditRows, type AuditQuery, type AuditDirectoryPage } from './services/auditDirectory';
import { filterAppointmentsForDoctor, resolveAppointmentQueryDoctorIds } from './utils/appointmentQueryScope';

// Lazy Load Views
const DashboardView = React.lazy(() => import('./components/DashboardView'));
const PatientsView = React.lazy(() => import('./components/PatientsView'));
const AppointmentsView = React.lazy(() => import('./components/AppointmentsView'));
const DoctorsView = React.lazy(() => import('./components/DoctorsView'));
const ClinicalView = React.lazy(() => import('./components/ClinicalView'));
const TreatmentConfigView = React.lazy(() => import('./components/TreatmentConfigView'));
const MaterialCostView = React.lazy(() => import('./components/MaterialCostView'));
const RecordsView = React.lazy(() => import('./components/RecordsView'));
const SettingsView = React.lazy(() => import('./components/SettingsView'));
const Receipt = React.lazy(() => import('./components/Receipt'));
const TreatmentSelectionModal = React.lazy(() => import('./components/TreatmentSelectionModal'));
const LoginView = React.lazy(() => import('./components/LoginView'));
const PatientDashboardView = React.lazy(() => import('./components/PatientDashboardView'));
const UsersView = React.lazy(() => import('./components/UsersView'));
const InventoryView = React.lazy(() => import('./components/InventoryView'));
const MedicineSelectionModal = React.lazy(() => import('./components/MedicineSelectionModal'));
const loadAIAssistantView = () => import('./components/AIAssistantView');
const AIAssistantView = React.lazy(loadAIAssistantView);
const MessagingView = React.lazy(() => import('./components/MessagingView'));
const PatientMessagingView = React.lazy(() => import('./components/PatientMessagingView'));
const ExpensesView = React.lazy(() => import('./components/ExpensesView'));
const DoctorProfileView = React.lazy(() => import('./components/DoctorProfileView'));
const DoctorHomeView = React.lazy(() => import('./components/DoctorHomeView'));
const BranchSwitcherView = React.lazy(() => import('./components/BranchSwitcherView'));

const ALL_BRANCHES_VALUE = '__all_branches__';
const PAYMENT_RECORDS_STORAGE_KEY = 'dentalcloud_payment_records_v1';
const THEME_STORAGE_KEY = 'dentalcloud_hover_theme_v1';
const ACTIVE_BRANCH_STORAGE_KEY = 'dentalcloud_active_branch_id_v1';

// Patients: show the newest 100 immediately, then finish loading the rest in the background.
const PATIENTS_INITIAL_LOAD_SIZE = 100;
const SUPABASE_PAGE_SIZE_BATCH = 1000;

type PaymentDraft = {
  discountType?: CollectionDiscountType;
  discountValue?: number;
  treatments: ClinicalRecord[];
  amountTendered: number;
  previousBalance: number;
  currentTreatmentTotal: number;
  serviceFeeAmount: number;
  serviceFeeCategory: 'NEW' | 'RETURNING' | null;
  paymentMethod: PaymentMethod;
  splitPayment: boolean;
  allocations: PaymentAllocation[];
};

type PaymentServiceFeePreview = {
  category: 'NEW' | 'RETURNING';
  feeAmount: number;
} | null;

type AppointmentDraft = Partial<Appointment> & {
  guest_email?: string;
  guest_age?: string;
  guest_address?: string;
  guest_password?: string;
};

type HoverTheme = 'blue' | 'green' | 'yellow' | 'brown' | 'dark';

const THEME_OPTIONS: Array<{ value: HoverTheme; label: string }> = [
  { value: 'blue', label: 'Blue' },
  { value: 'green', label: 'Green' },
  { value: 'yellow', label: 'Yellow' },
  { value: 'brown', label: 'Brown' },
  { value: 'dark', label: 'Dark' }
];

const isHoverTheme = (value: unknown): value is HoverTheme => {
  return value === 'blue' || value === 'green' || value === 'yellow' || value === 'brown' || value === 'dark';
};

const normalizeHexColor = (value: string): string | null => {
  const trimmed = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed;
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    return `#${trimmed.slice(1).split('').map((char) => `${char}${char}`).join('')}`;
  }
  return null;
};

const parseCssColorToRgb = (value: string): { r: number; g: number; b: number } | null => {
  const hex = normalizeHexColor(value);
  if (hex) {
    return {
      r: Number.parseInt(hex.slice(1, 3), 16),
      g: Number.parseInt(hex.slice(3, 5), 16),
      b: Number.parseInt(hex.slice(5, 7), 16)
    };
  }

  const rgbMatch = value.trim().match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (!rgbMatch) return null;

  return {
    r: Number.parseInt(rgbMatch[1], 10),
    g: Number.parseInt(rgbMatch[2], 10),
    b: Number.parseInt(rgbMatch[3], 10)
  };
};

const getContrastAwareTextColor = (backgroundColor: string): string => {
  const rgb = parseCssColorToRgb(backgroundColor);
  if (!rgb) return '#ffffff';

  const toLinear = (channel: number) => {
    const normalized = channel / 255;
    return normalized <= 0.03928
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4;
  };

  const luminance = 0.2126 * toLinear(rgb.r) + 0.7152 * toLinear(rgb.g) + 0.0722 * toLinear(rgb.b);
  return luminance > 0.42 ? '#1f2937' : '#ffffff';
};

const mapLeadSourceToPatientType = (
  source: string | null | undefined,
  patientTypeOptions: string[]
): Patient['patient_type'] => {
  const trimmedSource = (source || '').trim();
  if (!trimmedSource) return DEFAULT_PATIENT_TYPE_NAME;

  const exactPatientType = patientTypeOptions.find(
    (patientType) => patientType.toLowerCase() === trimmedSource.toLowerCase()
  );
  if (exactPatientType) return exactPatientType;

  const normalized = trimmedSource.toLowerCase();
  if (normalized.includes('tiktok') && normalized.includes('hotline')) return 'Tiktok Hotline';
  if (normalized.includes('tiktok')) return 'Tiktok';
  if (normalized.includes('hotline')) return 'Hotline';
  if (normalized.includes('phone') || normalized.includes('call')) return 'Rec-ph call';
  return DEFAULT_PATIENT_TYPE_NAME;
};

const normalizePhoneDigits = (value: string | null | undefined): string => {
  const digits = (value || '').replace(/\D/g, '');
  return digits.length > 0 ? digits : (value || '').trim();
};

const isDuplicatePatientValidationError = (error: unknown): error is {
  status: number;
  code: string;
  message: string;
  details?: Record<string, unknown>;
} => {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { status?: unknown }).status === 422 &&
    (error as { code?: unknown }).code === 'DUPLICATE_PATIENT'
  );
};

const createPaymentSubmissionKey = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  return `payment-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
};

const buildDefaultPatientTypeRecords = (): PatientType[] =>
  DEFAULT_PATIENT_TYPE_OPTIONS.map((name, index) => ({
    id: `default-${index + 1}`,
    name,
    sort_order: index,
    is_active: true
  }));

const toLocalISODate = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const readPaymentRecords = (): PaymentRecord[] => {
  try {
    const raw = localStorage.getItem(PAYMENT_RECORDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item: any) => item && typeof item.amount === 'number' && typeof item.date === 'string')
      .map((item: any) => ({
        ...item,
        paymentMethod: normalizePaymentMethod(item.paymentMethod || item.payment_method),
        balanceBefore: Number(item.balanceBefore ?? item.balance_before ?? (Number(item.remainingBalance || item.remaining_balance || 0) + Number(item.amount || 0))),
        receiptSnapshot: normalizePaymentReceiptSnapshot(item.receiptSnapshot || item.receipt_snapshot)
      }));
  } catch (error) {
    console.warn('Failed to parse local payment records:', error);
    return [];
  }
};

const mergeLegacyPaymentRecords = (records: PaymentRecord[], locationId?: string, patientId?: string): PaymentRecord[] => {
  const knownPaymentKeys = new Set(records.map(getPaymentDedupeKey));
  const legacyRecords = readPaymentRecords().filter(
    (record) => !knownPaymentKeys.has(getPaymentDedupeKey(record))
      && (!locationId || record.location_id === locationId)
      && (!patientId || record.patientId === patientId)
  );
  return [...records, ...legacyRecords].sort((a, b) =>
    (b.createdAt || b.date).localeCompare(a.createdAt || a.date)
  );
};

const getActiveBranchStorageKey = (userId?: string | null): string => {
  return userId ? `${ACTIVE_BRANCH_STORAGE_KEY}:${userId}` : ACTIVE_BRANCH_STORAGE_KEY;
};

const readPersistedBranchId = (userId?: string | null): string => {
  const dashboardLocation = localStorage.getItem('dashboardLocationId') || '';
  return (
    (userId ? localStorage.getItem(getActiveBranchStorageKey(userId)) : '') ||
    localStorage.getItem(ACTIVE_BRANCH_STORAGE_KEY) ||
    localStorage.getItem('currentLocationId') ||
    (dashboardLocation === ALL_BRANCHES_VALUE ? '' : dashboardLocation) ||
    ''
  );
};

const persistActiveBranchId = (branchId: string, userId?: string | null) => {
  localStorage.setItem('currentLocationId', branchId);
  localStorage.setItem(ACTIVE_BRANCH_STORAGE_KEY, branchId);
  if (userId) {
    localStorage.setItem(getActiveBranchStorageKey(userId), branchId);
  }
};

const safeLoad = async <T,>(label: string, loader: Promise<T>, fallback: T): Promise<T> => {
  try {
    return await loader;
  } catch (error) {
    console.warn(`${label} failed. Continuing with a safe empty fallback.`, error);
    return fallback;
  }
};

const isRecoveryFlowActive = (): boolean => {
  if (typeof window === 'undefined') return false;

  const searchParams = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  return searchParams.get('reset') === 'password' || hashParams.get('type') === 'recovery';
};

type ViewState = AppTabPermission;

const getDefaultUserFormData = (): Partial<User> => ({
  username: '',
  password: '',
  role: 'normal',
  location_id: null,
  allowed_tabs: [...DEFAULT_NORMAL_TAB_PERMISSIONS]
});

const getDefaultExpenseFormData = (): Partial<Expense> => ({
  description: '',
  amount: 0,
  category: '',
  date: new Date().toISOString().split('T')[0]
});

const App: React.FC = () => {
  const [currentView, setCurrentView] = useState<ViewState>(() => {
    // Restore last viewed page from localStorage on mount
    const savedView = localStorage.getItem('currentView');
    if (savedView) {
      return savedView as ViewState;
    }
    return 'dashboard';
  });
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isDoctor, setIsDoctor] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [allowedViews, setAllowedViews] = useState<ViewState[]>([]);
  const [currentUser, setCurrentUser] = useState<string>('');
  const [locations, setLocations] = useState<Location[]>([]);
  const [currentLocationId, setCurrentLocationId] = useState<string>(() => readPersistedBranchId());
  const canUseSavedActiveBranch = (session: ReturnType<typeof auth.getSession>): boolean => {
    if (!session || session.role === 'patient' || session.role === 'doctor') return false;
    const sessionTabs = resolveAllowedTabs(session.role, session.allowed_tabs);
    return session.role === 'admin' || sessionTabs.includes('settings') || (
      !session.location_id && sessionTabs.includes('branch-switching')
    );
  };
  const getSessionRestrictedLocationId = (session: ReturnType<typeof auth.getSession>): string => {
    if (!session) return '';
    if (session.role === 'patient' || session.role === 'doctor') return session.location_id || '';
    return canUseSavedActiveBranch(session) ? '' : (session.location_id || '');
  };
  const getPreferredSessionBranchId = (session: ReturnType<typeof auth.getSession>): string => {
    if (!session) return readPersistedBranchId();
    const storedBranchId = canUseSavedActiveBranch(session) ? readPersistedBranchId(session.userId) : '';
    return storedBranchId || session.location_id || '';
  };
  const [hoverTheme, setHoverTheme] = useState<HoverTheme>(() => {
    const savedTheme = localStorage.getItem(THEME_STORAGE_KEY) as HoverTheme | null;
    if (savedTheme && THEME_OPTIONS.some(option => option.value === savedTheme)) {
      return savedTheme;
    }
    return 'blue';
  });
  
  const [isCompactScreen, setIsCompactScreen] = useState(() => (
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false
  ));
  
  useEffect(() => {
    const handleResize = () => {
      setIsCompactScreen(window.innerWidth < 1024);
    };
    
    window.addEventListener('resize', handleResize);
    
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  useLayoutEffect(() => {
    document.documentElement.setAttribute('data-theme', 'blue');
    document.documentElement.setAttribute('data-hover-theme', hoverTheme);
    localStorage.setItem(THEME_STORAGE_KEY, hoverTheme);
  }, [hoverTheme]);
  
  // -- Data State --
  const [patients, setPatients] = useState<Patient[]>([]);
  const [patientsBackgroundLoading, setPatientsBackgroundLoading] = useState(false);
  const [patientSearchResults, setPatientSearchResults] = useState<Patient[] | null>(null);
  const [appointmentPatientSearchResults, setAppointmentPatientSearchResults] = useState<Patient[]>([]);
  const [appointmentPatientSearching, setAppointmentPatientSearching] = useState(false);
  const appointmentPatientSearchRequestRef = useRef(0);
  const appointmentPatientSearchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [patientSearching, setPatientSearching] = useState(false);
  const patientSearchRequestRef = useRef(0);
  const patientSearchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [patientTypes, setPatientTypes] = useState<PatientType[]>(buildDefaultPatientTypeRecords());
  const [appointmentTypes, setAppointmentTypes] = useState<AppointmentType[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [appointmentPageAppointments, setAppointmentPageAppointments] = useState<Appointment[]>([]);
  const [appointmentPageTotal, setAppointmentPageTotal] = useState(0);
  const [appointmentPageLoading, setAppointmentPageLoading] = useState(false);
  const [appointmentPageError, setAppointmentPageError] = useState<string | null>(null);
  const [historyScope, setHistoryScope] = useState('');
  const [directoryHistoryRecords, setDirectoryHistoryRecords] = useState<ClinicalRecord[]>([]);
  const [directoryHistoryAppointments, setDirectoryHistoryAppointments] = useState<Appointment[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyProgress, setHistoryProgress] = useState<number | null>(null);
  const historyInFlightRef = useRef<{ scope: string; startupRequestId: number } | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const historyRequestRef = useRef(0);
  const [startupScope, setStartupScope] = useState('');
  // Capture before authentication effects can persist a temporary fallback view.
  const restoredStartupViewRef = useRef(localStorage.getItem('currentView'));
  const startupNavigationDoneRef = useRef(false);
  const leanStaffStartup = import.meta.env.VITE_LEAN_STAFF_STARTUP !== 'false' && !isDoctor;
  const [loadedLazyView, setLoadedLazyView] = useState('');
  const [expenseLoadStages, setExpenseLoadStages] = useState<ExpenseLoadStage[] | null>(null);
  const expenseProgressRef = useRef<{ key: string; stages: ExpenseLoadStage[]; publish: () => void } | null>(null);
  const [lazyViewError, setLazyViewError] = useState<string | null>(null);
  const [lazyViewRevision, setLazyViewRevision] = useState(0);
  const navigationCacheVersionRef = useRef(0);
  const invalidateNavigationCache = () => {
    navigationCacheVersionRef.current += 1;
    dataCache.invalidatePrefix('navigation:');
    dataCache.invalidatePrefix('appointment-page:');
    dataCache.invalidatePrefix('view-settings:');
    dataCache.invalidatePrefix(`${getClinicCacheKey('audit-range', currentLocationId)}:`);
  };
  const [mlsSyncError, setMlsSyncError] = useState<string | null>(null);
  const mlsInFlightRef = useRef<{ scope: string; startupRequestId: number; cacheVersion: number; key?: string; cancel: () => void } | null>(null);
  const mlsAuthenticatedRef = useRef(isAuthenticated);
  mlsAuthenticatedRef.current = isAuthenticated;
  const [mlsSyncProgress, setMlsSyncProgress] = useState<number | null>(null);
  const [mlsLoadProgress, setMlsLoadProgress] = useState<MlsLoadProgress | null>(null);
  const [mlsFinalizing, setMlsFinalizing] = useState(false);
  const [mlsRecords, setMlsRecords] = useState<ClinicalRecord[]>([]);
  const [mlsPayments, setMlsPayments] = useState<PaymentRecord[]>([]);
  const [mlsAllocationPayments, setMlsAllocationPayments] = useState<PaymentRecord[]>([]);
  const [mlsScope, setMlsScope] = useState('');
  const [mlsTotal, setMlsTotal] = useState(0);
  const [mlsPageLoading, setMlsPageLoading] = useState(true);
  const [mlsQuery, setMlsQuery] = useState<MlsDirectoryQuery>(() => ({
    dateFrom: toLocalISODate(new Date()), dateTo: toLocalISODate(new Date()),
    patientSearch: '', doctorSearch: '', treatmentSearch: '', page: 1, pageSize: 100, showAll: false
  }));
  const handleMlsQueryChange = useCallback((query: MlsDirectoryQuery) => {
    setMlsQuery((previous) => JSON.stringify(previous) === JSON.stringify(query) ? previous : query);
  }, []);
  const [mlsDateRange, setMlsDateRange] = useState<MlsDateRange>(() => ({
    dateFrom: toLocalISODate(new Date()), dateTo: toLocalISODate(new Date())
  }));
  const [mlsLoadedDateKey, setMlsLoadedDateKey] = useState('');
  const handleMlsDateRangeChange = useCallback((range: MlsDateRange) => {
    setMlsDateRange(previous => {
      if ((previous.dateFrom || '') === (range.dateFrom || '') && (previous.dateTo || '') === (range.dateTo || '')) return previous;
      return range;
    });
  }, []);
  const [mlsCacheRevision, setMlsCacheRevision] = useState(0);
  const mlsCacheVersionRef = useRef(0);

  const invalidateMlsMemory = () => {
    invalidateNavigationCache();
    dataCache.invalidatePrefix('mls-page:');
    mlsCacheVersionRef.current += 1;
    mlsInFlightRef.current?.cancel();
    mlsInFlightRef.current = null;
    setMlsScope('');
    setMlsCacheRevision((value) => value + 1);
  };
  const lazyViewRequestRef = useRef(0);
  const [patientAppointments, setPatientAppointments] = useState<Appointment[]>([]);
  const [patientAppointmentsLoading, setPatientAppointmentsLoading] = useState(false);
  const [patientAppointmentsError, setPatientAppointmentsError] = useState<string | null>(null);
  const [patientTreatmentError, setPatientTreatmentError] = useState<string | null>(null);
  const [patientProfileLoading, setPatientProfileLoading] = useState(false);
  const [patientProfileError, setPatientProfileError] = useState<string | null>(null);
  const appointmentPatientSelectionRef = useRef(0);
  const [appointmentPageRefreshKey, setAppointmentPageRefreshKey] = useState(0);
  const appointmentPageRequestRef = useRef(0);
  const [appointmentRescheduleLogs, setAppointmentRescheduleLogs] = useState<AppointmentRescheduleLog[]>([]);
  const [auditRecords, setAuditRecords] = useState<ClinicalRecord[]>([]);
  const [auditAppointments, setAuditAppointments] = useState<Appointment[]>([]);
  const [auditPayments, setAuditPayments] = useState<PaymentRecord[]>([]);
  const [auditRescheduleLogs, setAuditRescheduleLogs] = useState<AppointmentRescheduleLog[]>([]);
  const [auditDisplayRows, setAuditDisplayRows] = useState<AuditDirectoryPage['auditRows']>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditDirectoryMeta, setAuditDirectoryMeta] = useState<Pick<AuditDirectoryPage, 'total' | 'counts'> | null>(null);
  const [auditLoadError, setAuditLoadError] = useState<string | null>(null);
  const [auditRefreshKey, setAuditRefreshKey] = useState(0);
  const auditRequestRef = useRef(0);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [doctorSpecialFees, setDoctorSpecialFees] = useState<DoctorSpecialFee[]>([]);
  const [treatmentHistory, setTreatmentHistory] = useState<ClinicalRecord[]>([]); 
  const [treatmentHistoryLoading, setTreatmentHistoryLoading] = useState(false);
  const [globalRecords, setGlobalRecords] = useState<ClinicalRecord[]>([]); 
  const [paymentRecords, setPaymentRecords] = useState<PaymentRecord[]>(() => readPaymentRecords());
  const [dashboardPatients, setDashboardPatients] = useState<Patient[]>([]);
  const [dashboardAppointments, setDashboardAppointments] = useState<Appointment[]>([]);
  const [dashboardRecords, setDashboardRecords] = useState<ClinicalRecord[]>([]);
  const [dashboardExpenses, setDashboardExpenses] = useState<Expense[]>([]);
  const [dashboardPayments, setDashboardPayments] = useState<PaymentRecord[]>(() => readPaymentRecords());
  const [dashboardLocationId, setDashboardLocationId] = useState<string>(() => {
    return localStorage.getItem('dashboardLocationId') || ALL_BRANCHES_VALUE;
  });
  const [assistantPatients, setAssistantPatients] = useState<Patient[]>([]);
  const [assistantAppointments, setAssistantAppointments] = useState<Appointment[]>([]);
  const [assistantDoctors, setAssistantDoctors] = useState<Doctor[]>([]);
  const [assistantTreatmentTypes, setAssistantTreatmentTypes] = useState<TreatmentType[]>([]);
  const [assistantRecords, setAssistantRecords] = useState<ClinicalRecord[]>([]);
  const [assistantMedicines, setAssistantMedicines] = useState<Medicine[]>([]);
  const [assistantExpenses, setAssistantExpenses] = useState<Expense[]>([]);
  const [assistantMedicineSales, setAssistantMedicineSales] = useState<MedicineSale[]>([]);
  const [assistantPaymentRecords, setAssistantPaymentRecords] = useState<PaymentRecord[]>(() => readPaymentRecords());
  const [treatmentTypes, setTreatmentTypes] = useState<TreatmentType[]>([]);
  const [patientFiles, setPatientFiles] = useState<PatientFile[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [topSellingMedicines, setTopSellingMedicines] = useState<{ medicine_id: string; medicine_name: string; total_quantity: number; total_revenue: number }[]>([]);
  const [loyaltyRules, setLoyaltyRules] = useState<LoyaltyRule[]>([]);
  const [loyaltyTransactions, setLoyaltyTransactions] = useState<LoyaltyTransaction[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [medicineSales, setMedicineSales] = useState<MedicineSale[]>([]);
  const [patientMedicineSales, setPatientMedicineSales] = useState<MedicineSale[]>([]);
  const [patientMedicineHistoryLoading, setPatientMedicineHistoryLoading] = useState(false);
  const [patientMedicineHistoryError, setPatientMedicineHistoryError] = useState<string | null>(null);
  const [patientPaymentRecords, setPatientPaymentRecords] = useState<PaymentRecord[]>([]);
  const [patientPaymentHistoryLoading, setPatientPaymentHistoryLoading] = useState(false);
  const [patientPaymentHistoryError, setPatientPaymentHistoryError] = useState<string | null>(null);
  const scheduledTaskProcessorRef = React.useRef<boolean>(false);
  const [loading, setLoading] = useState(true);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardRange, setDashboardRange] = useState(() => {
    const today = toLocalDateInputValue(new Date());
    return { dateFrom: today, dateTo: today };
  });
  // Startup sync tracking: Service Menu / MLS / Inventory share data that is
  // fetched in the background after the first screen is usable, so each of those
  // tabs needs a progress signal until its own dataset has arrived.
  const [initialSyncActive, setInitialSyncActive] = useState(false);
  const [initialSyncProgress, setInitialSyncProgress] = useState(0);
  const [treatmentTypesReady, setTreatmentTypesReady] = useState(false);
  const [globalRecordsReady, setGlobalRecordsReady] = useState(false);
  const [medicinesReady, setMedicinesReady] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const paymentSubmitInFlightRef = React.useRef(false);
  const paymentSubmissionKeyRef = React.useRef<string | null>(null);
  const dashboardFetchRequestRef = React.useRef(0);
  const initialDataFetchRequestRef = React.useRef(0);
  const treatmentHistoryRequestRef = React.useRef(0);
  const medicineHistoryRequestRef = React.useRef(0);
  const paymentHistoryRequestRef = React.useRef(0);
  const medicinesFetchRequestRef = React.useRef(0);
  const expensesFetchRequestRef = React.useRef(0);
  const medicineSalesFetchRequestRef = React.useRef(0);
  const globalRecordsFetchRequestRef = React.useRef(0);
  const currentLocationIdRef = React.useRef(currentLocationId);
  currentLocationIdRef.current = currentLocationId;
  // The Audit tab is query-driven, so a manual refresh is detected by watching
  // the refresh key instead of threading a force flag through the child view.
  const appliedAuditRefreshKeyRef = React.useRef(auditRefreshKey);
  const [materialCostCacheRevision, setMaterialCostCacheRevision] = useState(0);

  useEffect(() => {
    const session = auth.getSession();
    if (session?.role !== 'doctor' || !session.doctor_id) {
      setDoctorSpecialFees([]);
      return;
    }
    const doctor = doctors.find((candidate) => candidate.id === session.doctor_id);
    const locationIds = doctor
      ? Array.from(new Set([...(doctor.location_ids || []), doctor.location_id].filter(Boolean)))
      : [];
    if (locationIds.length === 0) {
      setDoctorSpecialFees([]);
      return;
    }
    let cancelled = false;
    void api.materialCosts.getSpecialDoctorFeesByDoctorId(session.doctor_id, locationIds)
      .then((fees) => { if (!cancelled) setDoctorSpecialFees(fees); })
      .catch((loadError) => { if (!cancelled) { console.warn('Unable to load special doctor fees for dashboard.', loadError); setDoctorSpecialFees([]); } });
    return () => { cancelled = true; };
  }, [isDoctor, materialCostCacheRevision, doctors]);

  const getClinicCacheScope = (locationId = currentLocationId): string => {
    const session = auth.getSession();
    return `${session?.userId || 'anonymous'}:${session?.doctor_id || 'all'}:${locationId || 'none'}`;
  };

  const getClinicCacheKey = (domain: string, locationId = currentLocationId): string =>
    `clinic:${getClinicCacheScope(locationId)}:${domain}`;

  const invalidateMaterialCostCaches = (locationId = currentLocationId, preserveMls = false) => {
    if (preserveMls) invalidateNavigationCache();
    else invalidateMlsMemory();
    const scope = getClinicCacheScope(locationId);
    dataCache.invalidatePrefix(`mls-treatments:${scope}:`);
    dataCache.invalidate(getClinicCacheKey('expenses', locationId));
    dataCache.invalidate(getClinicCacheKey('audit', locationId));
    dataCache.invalidatePrefix(`${getClinicCacheKey('audit-range', locationId)}:`);
    setMaterialCostCacheRevision((current) => current + 1);
  };
  
  // -- Selection State --
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
  const [patientToEditFromAppointment, setPatientToEditFromAppointment] = useState<Patient | null>(null);
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>('');
  const [selectedTeeth, setSelectedTeeth] = useState<number[]>([]);
  const [useFlatRate, setUseFlatRate] = useState(false);
  const [editingTreatmentType, setEditingTreatmentType] = useState<TreatmentType | null>(null);
  const [editingAppointment, setEditingAppointment] = useState<Appointment | null>(null);
  const [editingDoctor, setEditingDoctor] = useState<Doctor | null>(null);
  const [editingMedicine, setEditingMedicine] = useState<Medicine | null>(null);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  
  // -- Modals State --
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [splitPaymentsAvailable, setSplitPaymentsAvailable] = useState(false);
  const [showPaymentCategoryModal, setShowPaymentCategoryModal] = useState(false);
  const [paymentServiceFeePreview, setPaymentServiceFeePreview] = useState<PaymentServiceFeePreview>(null);
  const [showPatientModal, setShowPatientModal] = useState(false);
  const [showAppointmentModal, setShowAppointmentModal] = useState(false);
  const [showTreatmentTypeModal, setShowTreatmentTypeModal] = useState(false);
  const [showDoctorModal, setShowDoctorModal] = useState(false);
  const [showReceipt, setShowReceipt] = useState(false);
  const [showTreatmentSelection, setShowTreatmentSelection] = useState(false);
  const [showReceiptPrompt, setShowReceiptPrompt] = useState(false);
  const [showUserModal, setShowUserModal] = useState(false);
  const [showMedicineModal, setShowMedicineModal] = useState(false);
  const [showMedicineSelectionModal, setShowMedicineSelectionModal] = useState(false);
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [doctorTransferBlockedOpen, setDoctorTransferBlockedOpen] = useState(false);
  const [doctorTransferBlockedReasons, setDoctorTransferBlockedReasons] = useState<string[]>([]);
  const [patientDuplicateWarning, setPatientDuplicateWarning] = useState<string | null>(null);
  const [appointmentDuplicateWarning, setAppointmentDuplicateWarning] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info'; show: boolean }>({ message: '', type: 'success', show: false });
  const [userFormError, setUserFormError] = useState<string | null>(null);
  const [lastPaymentAmount, setLastPaymentAmount] = useState<number>(0);
  const [lastPaymentRecord, setLastPaymentRecord] = useState<PaymentRecord | null>(null);
  const [receiptViewerPatient, setReceiptViewerPatient] = useState<Patient | null>(null);
  const [activePaymentReceiptSnapshot, setActivePaymentReceiptSnapshot] = useState<PaymentReceiptSnapshot | null>(null);
  const [receiptViewerIdentity, setReceiptViewerIdentity] = useState<BranchReceiptIdentity | null>(null);
  const [settingsReceiptIdentity, setSettingsReceiptIdentity] = useState<BranchReceiptIdentity | null>(null);
  const [settingsReceiptIdentityLocationId, setSettingsReceiptIdentityLocationId] = useState<string>('');
  const [settingsReceiptIdentityLoading, setSettingsReceiptIdentityLoading] = useState(false);
  const receiptIdentityRequestRef = useRef(0);
  const [selectedTreatmentsForReceipt, setSelectedTreatmentsForReceipt] = useState<ClinicalRecord[]>([]);
  // Clinical rows and historical appointments loaded on demand so reprints of
  // pre-doctor snapshots or brought-forward items can still name the treating
  // doctor when no in-memory collection covers them.
  const [receiptDoctorSourceTreatments, setReceiptDoctorSourceTreatments] = useState<ClinicalRecord[]>([]);
  const [receiptDoctorSourceAppointments, setReceiptDoctorSourceAppointments] = useState<Appointment[]>([]);
  const receiptDoctorSourceRequestRef = useRef(0);
  const [selectedMedicineSalesForReceipt, setSelectedMedicineSalesForReceipt] = useState<MedicineSale[]>([]);
  const [currency, setCurrency] = useState<'USD' | 'MMK'>('USD');
  const [loyaltyEnabled, setLoyaltyEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem('loyalty_enabled');
    return saved === null ? true : saved === 'true';
  });
  
  const [messagingEnabled, setMessagingEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem('messaging_enabled');
    return saved === null ? true : saved === 'true';
  });
  const [appName, setAppName] = useState<string>('');
  const [appLogoUrl, setAppLogoUrl] = useState<string>('');
  const [receiptInfo, setReceiptInfo] = useState<{ email: string; phone: string }>({
    email: 'info@dentflowpro.com',
    phone: '(555) 123-4567'
  });
  const [receiptHeaderTitle, setReceiptHeaderTitle] = useState<string>('');
  const [receiptSize, setReceiptSize] = useState<ReceiptSize>('A4');
  const [autoOnpPatientTypeEnabled, setAutoOnpPatientTypeEnabled] = useState(false);
  const [autoOptPatientTypeEnabled, setAutoOptPatientTypeEnabled] = useState(false);

  // Sync browser tab title with app name in real-time
  useEffect(() => {
    document.title = appName;
  }, [appName]);

  useEffect(() => {
    const fallbackLogo = '/assets/WinterArcLogo.png';
    const logoUrl = appLogoUrl || fallbackLogo;
    const absoluteLogoUrl = new URL(logoUrl, window.location.origin).toString();

    const setLinkHref = (selector: string, attrs: Record<string, string>) => {
      let link = document.head.querySelector<HTMLLinkElement>(selector);
      if (!link) {
        link = document.createElement('link');
        document.head.appendChild(link);
      }

      Object.entries(attrs).forEach(([key, value]) => link!.setAttribute(key, value));
    };

    setLinkHref('link[rel="icon"]', {
      rel: 'icon',
      type: 'image/png',
      href: absoluteLogoUrl
    });
    setLinkHref('link[rel="apple-touch-icon"]', {
      rel: 'apple-touch-icon',
      href: absoluteLogoUrl
    });
    setLinkHref('link[rel="manifest"]', {
      rel: 'manifest',
      href: '/manifest.webmanifest'
    });
  }, [appLogoUrl, appName]);
  
  const handleCurrencyChange = async (newCurrency: 'USD' | 'MMK') => {
    const previousCurrency = currency;
    setCurrency(newCurrency);
    try {
      await api.appSettings.saveReceiptPreferences({ currency: newCurrency });
      invalidateNavigationCache();
    } catch (error) {
      setCurrency(previousCurrency);
      throw error;
    }
  };

  const handleToggleLoyalty = (enabled: boolean) => {
    setLoyaltyEnabled(enabled);
    localStorage.setItem('loyalty_enabled', String(enabled));
  };
  
  const handleToggleMessaging = (enabled: boolean) => {
    setMessagingEnabled(enabled);
    localStorage.setItem('messaging_enabled', String(enabled));
    api.messages.toggleMessagingFeature(enabled);
  };

  const handleUpdateLoyaltyRule = async (id: string, data: Partial<LoyaltyRule>) => {
    try {
      const updated = await api.loyalty.updateRule(id, data);
      invalidateNavigationCache();
      setLoyaltyRules(prev => prev.map(rule => rule.id === id ? updated : rule));
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleCreateLoyaltyRule = async (data: Partial<LoyaltyRule>) => {
    try {
      const created = await api.loyalty.createRule({ ...data, location_id: currentLocationId || data.location_id });
      invalidateNavigationCache();
      setLoyaltyRules(prev => [...prev, created]);
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleDeleteLoyaltyRule = async (id: string) => {
    if (!window.confirm('Delete this loyalty rule?')) return;
    try {
      await api.loyalty.deleteRule(id);
      invalidateNavigationCache();
      setLoyaltyRules(prev => prev.filter(rule => rule.id !== id));
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleResetAllLoyaltyPoints = async () => {
    if (!window.confirm('Reset all patient loyalty points? This cannot be undone.')) return;
    try {
      await api.loyalty.resetAllPoints(currentLocationId || undefined);
      invalidateNavigationCache();
      setPatients(prev => prev.map(patient => ({ ...patient, loyalty_points: 0 })));
      setDashboardPatients(prev => prev.map(patient => ({ ...patient, loyalty_points: 0 })));
      setAssistantPatients(prev => prev.map(patient => ({ ...patient, loyalty_points: 0 })));
      if (selectedPatient) setSelectedPatient({ ...selectedPatient, loyalty_points: 0 });
      setLoyaltyTransactions([]);
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleSaveClinicalFeeSettings = async (
    enabled: boolean,
    newPatientAmount: number,
    returningPatientAmount: number
  ) => {
    const normalizedNewPatientAmount = Math.max(0, Number(newPatientAmount || 0));
    const normalizedReturningPatientAmount = Math.max(0, Number(returningPatientAmount || 0));
    await api.appSettings.saveClinicalFeeSettings({
      enabled,
      newPatientAmount: normalizedNewPatientAmount,
      returningPatientAmount: normalizedReturningPatientAmount
    });
    invalidateNavigationCache();
    setClinicalFeeEnabled(enabled);
    setClinicalFeeNewPatientAmount(normalizedNewPatientAmount);
    setClinicalFeeReturningPatientAmount(normalizedReturningPatientAmount);
  };

  const handleUploadAppLogo = async (file: File) => {
    const logo = await api.appSettings.uploadAppLogo(file);
    invalidateNavigationCache();
    setAppLogoUrl(logo.url);
  };

  const handleSaveAppName = async (name: string) => {
    await api.appSettings.saveAppName(name);
    invalidateNavigationCache();
    setAppName(name.trim());
  };

  const handleDeleteAppLogo = async () => {
    await api.appSettings.deleteAppLogo();
    invalidateNavigationCache();
    setAppLogoUrl('');
  };

  const getReceiptIdentityForLocation = async (locationId: string): Promise<BranchReceiptIdentity> => {
    if (!locationId) throw new Error('A branch is required to generate a receipt.');
    return api.branchReceiptIdentity.get(locationId);
  };

  const handleReceiptIdentityBranchChange = async (locationId: string) => {
    const session = auth.getSession();
    if (session?.location_id && session.location_id !== locationId) {
      throw new Error('You can only manage receipt identity for your assigned branch.');
    }
    const requestId = ++receiptIdentityRequestRef.current;
    setSettingsReceiptIdentityLocationId(locationId);
    setSettingsReceiptIdentityLoading(true);
    try {
      const identity = await api.branchReceiptIdentity.getForAdmin(locationId, {
        authToken: session?.staffAuthToken || ''
      });
      if (requestId === receiptIdentityRequestRef.current) setSettingsReceiptIdentity(identity);
    } catch (error) {
      if (requestId === receiptIdentityRequestRef.current) setSettingsReceiptIdentity(null);
      throw error;
    } finally {
      if (requestId === receiptIdentityRequestRef.current) setSettingsReceiptIdentityLoading(false);
    }
  };

  const handleSaveBranchReceiptIdentity = async (identity: { headerTitle: string; email: string; address: string; phone: string }) => {
    const session = auth.getSession();
    const locationId = settingsReceiptIdentityLocationId || settingsReceiptIdentity?.locationId;
    if (session?.role !== 'admin' || !session.staffAuthToken || !locationId) {
      throw new Error('A valid administrator session and receipt branch are required. Sign in again and retry.');
    }
    try {
      const saved = await api.branchReceiptIdentity.save(
        locationId,
        identity,
        {
          userId: session.userId,
          authToken: session.staffAuthToken
        },
        settingsReceiptIdentity?.settingsUpdatedAt || null
      );
      setSettingsReceiptIdentity(saved);
      void fetchInitialData();
    } catch (error: any) {
      const message = String(error?.message || '');
      if (/another administrator/i.test(message)) {
        void handleReceiptIdentityBranchChange(locationId).catch(() => {});
        throw new Error('Another administrator saved this branch recently. The panel has reloaded the latest values. Review them and save again.');
      }
      throw error;
    }
  };

  const handleHoverThemeChange = async (theme: HoverTheme) => {
    setHoverTheme(theme);
    try {
      await api.appSettings.saveHoverTheme(theme);
      invalidateNavigationCache();
    } catch (error) {
      console.warn('Failed to persist hover theme:', error);
    }
  };

  const handleReceiptSizeChange = async (size: ReceiptSize) => {
    const previousSize = receiptSize;
    setReceiptSize(size);
    try {
      await api.appSettings.saveReceiptPreferences({ receiptSize: size });
      invalidateNavigationCache();
    } catch (error) {
      setReceiptSize(previousSize);
      throw error;
    }
  };

  const handleAutoOptPatientTypeChange = async (enabled: boolean) => {
    await api.appSettings.saveAutoOptPatientTypeEnabled(enabled);
    setAutoOptPatientTypeEnabled(enabled);
  };

  const handleAutoOnpPatientTypeChange = async (enabled: boolean) => {
    await api.appSettings.saveAutoOnpPatientTypeEnabled(enabled);
    setAutoOnpPatientTypeEnabled(enabled);
    invalidateNavigationCache();
    try {
      if (enabled) {
        await fetchInitialData(currentLocationId || undefined);
      }
    } catch (error) {
      // Persistence already succeeded; a refresh failure must not undo the saved
      // UI state or report that the preference failed to save.
      console.warn('Auto ONP setting saved, but patient refresh failed:', error);
    }
  };
  
  const handleRemoveAllMessages = async () => {
    if (window.confirm('Are you sure you want to remove ALL messages and conversations? This action cannot be undone.')) {
      try {
        await api.messages.removeAllMessages();
        invalidateNavigationCache();
        alert('All messages and conversations have been removed successfully.');
        // Refresh the page or trigger a state update to reflect changes
        window.location.reload();
      } catch (error) {
        console.error('Error removing all messages:', error);
        alert('Failed to remove all messages. Please try again.');
      }
    }
  };
  const [sidebarWidth, setSidebarWidth] = useState(190);
  const [isResizing, setIsResizing] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isTabPending, startTabTransition] = useTransition();
  const [doctorActiveTab, setDoctorActiveTab] = useState<ViewState>('dashboard');
  const [recordsInitialFilter, setRecordsInitialFilter] = useState<'all' | 'appointments' | 'treatments'>('all');
  const [appointmentsInitialDateQuickFilter, setAppointmentsInitialDateQuickFilter] = useState<'all' | 'tomorrow' | 'today'>('today');
  
  // -- Form State --
  const [paymentDraft, setPaymentDraft] = useState<PaymentDraft>({
    treatments: [],
    amountTendered: 0,
    previousBalance: 0,
    currentTreatmentTotal: 0,
    serviceFeeAmount: 0,
    serviceFeeCategory: null,
    paymentMethod: 'UNKNOWN',
    splitPayment: false,
    allocations: []
  });
  useEffect(() => {
    let active = true;
    api.finance.supportsSplitPayments()
      .then((supported) => { if (active) setSplitPaymentsAvailable(supported); })
      .catch(() => { if (active) setSplitPaymentsAvailable(false); });
    return () => { active = false; };
  }, []);
  const [latestTreatmentBatch, setLatestTreatmentBatch] = useState<ClinicalRecord[]>([]);
  const [newPatientData, setNewPatientData] = useState<Partial<Patient> & { password?: string }>({
      name: '',
      email: '',
      phone: '',
      medicalHistory: '',
      password: '',
      age: undefined,
      address: '',
      city: '',
      township: '',
      patient_type: DEFAULT_PATIENT_TYPE_NAME,
      location_id: ''
    });
  const [showPatientCreationDate, setShowPatientCreationDate] = useState(false);
  const [patientCreationDate, setPatientCreationDate] = useState(() => toLocalDateInputValue());
  const [clinicalFeeEnabled, setClinicalFeeEnabled] = useState(false);
  const [clinicalFeeNewPatientAmount, setClinicalFeeNewPatientAmount] = useState(0);
  const [clinicalFeeReturningPatientAmount, setClinicalFeeReturningPatientAmount] = useState(0);
  const [newAppointmentData, setNewAppointmentData] = useState<AppointmentDraft>({ date: '', time: '', type: '', status: 'Scheduled', patient_id: '', doctor_id: '', location_id: currentLocationId || '' });
  const [appointmentPatientMode, setAppointmentPatientMode] = useState<'registered' | 'lead'>('registered');
  const [convertingLeadAppointment, setConvertingLeadAppointment] = useState<Appointment | null>(null);
  const [appointmentClinicalFocus, setAppointmentClinicalFocus] = useState('');
  const [appointmentGeneralNotes, setAppointmentGeneralNotes] = useState('');
  const [appointmentRescheduleReasonPreset, setAppointmentRescheduleReasonPreset] = useState('Patient did not arrive');
  const [appointmentRescheduleReasonCustom, setAppointmentRescheduleReasonCustom] = useState('');
  const [doctorSearchQuery, setDoctorSearchQuery] = useState('');
  const [showDoctorDropdown, setShowDoctorDropdown] = useState(false);
  const doctorDropdownRef = useRef<HTMLDivElement>(null);
  
  // Service deletion confirmation state
  const [deleteServiceConfirmOpen, setDeleteServiceConfirmOpen] = useState(false);
  const [serviceToDelete, setServiceToDelete] = useState<{id: string, name: string} | null>(null);

  const selectedPaymentTreatments = useMemo(() => paymentDraft.treatments, [paymentDraft.treatments]);
  const paymentServiceFeeAmount = Math.max(0, Number(paymentDraft.serviceFeeAmount || 0));
  const paymentOriginalAmount = Math.max(0, Number(selectedPatient?.balance || 0)) + paymentServiceFeeAmount;
  const paymentPreviousBalance = Math.max(0, Number(paymentDraft.previousBalance || 0));
  const paymentCurrentTreatmentTotal = Math.max(0, Number(paymentDraft.currentTreatmentTotal || 0));
  const paymentDiscount = calculateCollectionDiscount(paymentOriginalAmount, paymentCurrentTreatmentTotal, paymentServiceFeeAmount, paymentDraft.discountType || 'AMOUNT', paymentDraft.discountValue ?? 0);
  const paymentDiscountAmount = paymentDiscount.discountAmount;
  const paymentNetDue = paymentDiscount.netDue;
  const paymentAmountTendered = Math.min(paymentNetDue, Math.max(0, Number(paymentDraft.amountTendered || 0)));
  const isDiscountOnlySettlement = paymentDiscountAmount > 0 && paymentAmountTendered === 0 && paymentNetDue === 0;
  const paymentClearedAmount = Math.min(paymentOriginalAmount, paymentAmountTendered);
  const effectivePaymentAllocations = paymentDraft.splitPayment
    ? paymentDraft.allocations
    : normalizePaymentAllocations(null, paymentDraft.paymentMethod, paymentAmountTendered);
  const paymentAllocationError = isDiscountOnlySettlement ? null : validatePaymentAllocations(effectivePaymentAllocations, paymentAmountTendered);
  const paymentAllocatedTotal = getPaymentAllocationTotal(paymentDraft.allocations);
  const paymentServiceFeeLabel = paymentDraft.serviceFeeCategory === 'NEW'
    ? 'New patient service fee'
    : paymentDraft.serviceFeeCategory === 'RETURNING'
      ? 'Old patient service fee'
      : 'Service fee';
  const paymentPreviewServiceFeeLabel = paymentServiceFeePreview?.category === 'NEW'
    ? 'New patient service fee'
    : paymentServiceFeePreview?.category === 'RETURNING'
      ? 'Old patient service fee'
      : 'Service fee';
  const [paymentThemeColors, setPaymentThemeColors] = useState(() => ({
    primary: '#4f46e5',
    primaryHover: '#4338ca',
    onPrimary: '#ffffff'
  }));

  useLayoutEffect(() => {
    const rootStyles = window.getComputedStyle(document.documentElement);
    const primary = rootStyles.getPropertyValue('--hover-600').trim() || '#4f46e5';
    const primaryHover = rootStyles.getPropertyValue('--hover-700').trim() || primary;
    const onPrimary = getContrastAwareTextColor(primary);

    setPaymentThemeColors({
      primary,
      primaryHover,
      onPrimary
    });
  }, [hoverTheme]);

  // Filter doctors based on search query
  const filteredDoctors = doctors.filter(doctor => {
    if (!doctorSearchQuery.trim()) return true;
    const query = doctorSearchQuery.toLowerCase();
    const name = doctor.name.toLowerCase();
    const spec = doctor.specialization?.toLowerCase() || '';
    return name.startsWith(query) || spec.startsWith(query);
  });
  const [newTreatmentTypeData, setNewTreatmentTypeData] = useState<Partial<TreatmentType>>({ name: '', cost: 0, category: '' });
  const [newDoctorData, setNewDoctorData] = useState<Partial<DoctorInput>>({ name: '', email: '', phone: '', specialization: 'General', commission_type: 'percentage', password: '', commission_percentage: 0, commission_per_visit: 0, schedules: [], location_id: currentLocationId || '', location_ids: currentLocationId ? [currentLocationId] : [] });
  const [doctorCommissionRows, setDoctorCommissionRows] = useState<DoctorTreatmentCommission[]>([]);
  const [doctorCategoryRows, setDoctorCategoryRows] = useState<DoctorCategoryCommission[]>([]);
  const [doctorServiceCategories, setDoctorServiceCategories] = useState<{ id: string; category: string; name: string }[]>([]);
  const [doctorCategoriesLoading, setDoctorCategoriesLoading] = useState(false);
  const [doctorCommissionAdvancedOpen, setDoctorCommissionAdvancedOpen] = useState(false);
  const [doctorCommissionLoading, setDoctorCommissionLoading] = useState(false);
  const [doctorCommissionLoadError, setDoctorCommissionLoadError] = useState('');
  const [doctorCategoryLoadError, setDoctorCategoryLoadError] = useState('');
  const [pendingDoctorCommissionType, setPendingDoctorCommissionType] = useState<'percentage' | 'flat_visit' | null>(null);
  const [newUserData, setNewUserData] = useState<Partial<User>>(getDefaultUserFormData());
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [newMedicineData, setNewMedicineData] = useState<Partial<Medicine>>({
    name: '',
    description: '',
    unit: 'pack',
    item_type: 'Medicine',
    price: 0,
    stock: 0,
    min_stock: 0,
    quantity_step: 1,
    category: ''
  });
  const [newExpenseData, setNewExpenseData] = useState<Partial<Expense>>(getDefaultExpenseFormData());
  const cityOptions = useMemo(
    () => getMyanmarCities().map((city) => ({ value: city, label: city })),
    []
  );
  const appointmentTypeOptions = useMemo(() => {
    const activeNames = appointmentTypes
      .filter((type) => type.is_active)
      .map((type) => (type.name || '').trim())
      .filter(Boolean);

    if (activeNames.length > 0) {
      return activeNames;
    }

    const treatmentFallback = [...new Set(treatmentTypes.map((type) => (type.name || '').trim()).filter(Boolean))];
    return treatmentFallback.sort((a, b) => a.localeCompare(b));
  }, [appointmentTypes, treatmentTypes]);
  const appointmentTypeOptionsForModal = useMemo(() => {
    const currentType = (newAppointmentData.type || '').trim();
    if (!currentType || appointmentTypeOptions.includes(currentType)) {
      return appointmentTypeOptions;
    }
    return [...appointmentTypeOptions, currentType];
  }, [appointmentTypeOptions, newAppointmentData.type]);
  const treatmentCategorySuggestions = useMemo(() => {
    const existing = treatmentTypes.map((type) => (type.category || '').trim()).filter(Boolean);
    return [...new Set([...TREATMENT_CATEGORIES, ...existing])].sort((a, b) => a.localeCompare(b));
  }, [treatmentTypes]);
  const availableDoctorCategoryNames = useMemo(() => [...new Set([
    ...doctorServiceCategories.map(type => type.category?.trim()).filter(Boolean),
    ...doctorCategoryRows.map(row => row.category.trim()).filter(Boolean)
  ])].sort((a, b) => a.localeCompare(b)), [doctorServiceCategories, doctorCategoryRows]);
  const activePatientTypeOptions = useMemo(() => {
    const activeNames = patientTypes
      .filter((type) => type.is_active)
      .map((type) => (type.name || '').trim())
      .filter(Boolean);
    return activeNames.length > 0 ? activeNames : [...DEFAULT_PATIENT_TYPE_OPTIONS];
  }, [patientTypes]);
  const patientTypeOptionsForNewPatient = useMemo(() => {
    const currentType = (newPatientData.patient_type || '').trim();
    if (!currentType || activePatientTypeOptions.includes(currentType)) {
      return activePatientTypeOptions;
    }
    return [...activePatientTypeOptions, currentType];
  }, [activePatientTypeOptions, newPatientData.patient_type]);
  const leadSourceOptionsForAppointment = useMemo(() => {
    const currentSource = (newAppointmentData.guest_source || '').trim();
    if (!currentSource || activePatientTypeOptions.includes(currentSource)) {
      return activePatientTypeOptions;
    }
    return [...activePatientTypeOptions, currentSource];
  }, [activePatientTypeOptions, newAppointmentData.guest_source]);
  const isNewPatientAgeMissing = newPatientData.age === undefined || newPatientData.age === null;
  const townshipOptionsForNewPatient = useMemo(
    () => getTownshipsForCity(newPatientData.city || '').map((township) => ({ value: township, label: township })),
    [newPatientData.city]
  );
  const appointmentPatientOptions = useMemo(() => {
    const selectedId = newAppointmentData.patient_id;
    const available = [...patients, ...appointmentPatientSearchResults];
    if (selectedId && !available.some((patient) => patient.id === selectedId)) {
      const appointmentPatient = appointments.find((appointment) => appointment.patient_id === selectedId);
      if (appointmentPatient) available.push({ id: selectedId, name: 'Selected patient', location_id: appointmentPatient.location_id } as Patient);
    }
    const unique = [...new Map(available.map((patient) => [patient.id, patient])).values()];
    return unique.sort((a, b) => (a.name || '').localeCompare(b.name || '')).map((patient) => {
      const branchName = locations.find((location) => location.id === patient.location_id)?.name;
      return {
        value: patient.id,
        label: `${patient.name}${patient.phone?.trim() ? ` - ${patient.phone.trim()}` : ''}${branchName ? ` (${branchName})` : ''}`
      };
    });
  }, [patients, appointmentPatientSearchResults, newAppointmentData.patient_id, appointments, locations]);
  const recentDoctorByPatientId = useMemo(() => {
    const latestCompletedByPatient = new Map<string, { doctorId: string; score: number }>();
    const latestAnyByPatient = new Map<string, { doctorId: string; score: number }>();

    const getAppointmentScore = (appointment: Appointment) => {
      const dateTime = new Date(`${appointment.date}T${appointment.time || '00:00'}`).getTime();
      if (Number.isFinite(dateTime)) return dateTime;
      if (appointment.created_at) {
        const createdAtTime = new Date(appointment.created_at).getTime();
        if (Number.isFinite(createdAtTime)) return createdAtTime;
      }
      return 0;
    };

    appointments.forEach((appointment) => {
      const patientId = (appointment.patient_id || '').trim();
      const doctorId = (appointment.doctor_id || '').trim();
      if (!patientId || !doctorId || appointment.status === 'Cancelled') return;

      const score = getAppointmentScore(appointment);
      const currentAny = latestAnyByPatient.get(patientId);
      if (!currentAny || score > currentAny.score) {
        latestAnyByPatient.set(patientId, { doctorId, score });
      }

      if (appointment.status === 'Completed') {
        const currentCompleted = latestCompletedByPatient.get(patientId);
        if (!currentCompleted || score > currentCompleted.score) {
          latestCompletedByPatient.set(patientId, { doctorId, score });
        }
      }
    });

    const result = new Map<string, string>();
    latestAnyByPatient.forEach((entry, patientId) => {
      result.set(patientId, entry.doctorId);
    });
    latestCompletedByPatient.forEach((entry, patientId) => {
      result.set(patientId, entry.doctorId);
    });
    return result;
  }, [appointments]);
  // Receipts only. Payment snapshots saved before receipts captured the treating
  // doctor carry no name, so reprints resolve it from the clinical row and, when
  // that is absent, from the visit the treatment came from. Gated on the receipt
  // being open so the scan stays off the hot path.
  const receiptDoctorLookupPatientId = showReceipt ? (receiptViewerPatient?.id || '') : '';
  const receiptTreatmentDoctorLookup = useMemo((): Record<string, string> => {
    if (!showReceipt || !receiptDoctorLookupPatientId) return {};

    const snapshotTreatments = [
      ...(activePaymentReceiptSnapshot?.treatments || []),
      ...(activePaymentReceiptSnapshot?.previousTreatments || [])
    ].map((line) => ({
      id: line.id,
      patient_id: receiptDoctorLookupPatientId,
      date: line.date,
      doctor_id: line.doctorId || undefined,
      doctor_name: line.doctorName || undefined
    }));

    const patientTreatments = [
      ...treatmentHistory,
      ...globalRecords,
      ...dashboardRecords,
      ...assistantRecords,
      ...auditRecords,
      ...latestTreatmentBatch,
      ...selectedTreatmentsForReceipt,
      ...receiptDoctorSourceTreatments,
      ...snapshotTreatments
    ].filter((treatment) => treatment?.patient_id === receiptDoctorLookupPatientId);

    const patientAppointments = [
      ...appointments,
      ...appointmentPageAppointments,
      ...dashboardAppointments,
      ...assistantAppointments,
      ...auditAppointments,
      ...receiptDoctorSourceAppointments
    ].filter((appointment) => appointment?.patient_id === receiptDoctorLookupPatientId);

    return buildTreatmentDoctorLookup(patientTreatments, patientAppointments, doctors);
  }, [
    showReceipt,
    receiptDoctorLookupPatientId,
    activePaymentReceiptSnapshot,
    doctors,
    treatmentHistory,
    globalRecords,
    dashboardRecords,
    assistantRecords,
    auditRecords,
    latestTreatmentBatch,
    selectedTreatmentsForReceipt,
    receiptDoctorSourceTreatments,
    receiptDoctorSourceAppointments,
    appointments,
    appointmentPageAppointments,
    dashboardAppointments,
    assistantAppointments,
    auditAppointments
  ]);

  const applySessionState = (session: ReturnType<typeof auth.getSession>) => {
    if (!session) {
      return;
    }

    setIsAuthenticated(true);
    setIsAdmin(session.role === 'admin');
    setIsDoctor(session.role === 'doctor');
    setCurrentUser(session.username);

    if (session.role === 'patient') {
      setAllowedViews([]);
      return;
    }
    if (session.role === 'doctor') {
      const nextAllowedViews = [...DOCTOR_DASHBOARD_TABS] as ViewState[];
      setAllowedViews((previous) => previous.length === nextAllowedViews.length && previous.every((view, index) => view === nextAllowedViews[index]) ? previous : nextAllowedViews);
      return;
    }

    const nextAllowedViews = resolveAllowedTabs(session.role, session.allowed_tabs).filter((tab) => (
      tab !== 'branch-switching' || !session.location_id
    )) as ViewState[];
    setAllowedViews((previous) => previous.length === nextAllowedViews.length && previous.every((view, index) => view === nextAllowedViews[index]) ? previous : nextAllowedViews);
  };

  const resetStaffSession = () => {
    handleClosePatient();
    startupNavigationDoneRef.current = false;
    restoredStartupViewRef.current = null;
    setShowPaymentModal(false);
    setShowTreatmentSelection(false);
    setShowReceipt(false);
    setShowReceiptPrompt(false);
    setReceiptViewerPatient(null);
    setActivePaymentReceiptSnapshot(null);
    setSelectedTreatmentsForReceipt([]);
    setSelectedMedicineSalesForReceipt([]);
    setLastPaymentAmount(0);
    setLastPaymentRecord(null);
    initialDataFetchRequestRef.current += 1;
    historyRequestRef.current += 1;
    lazyViewRequestRef.current += 1;
    appointmentPageRequestRef.current += 1;
    treatmentHistoryRequestRef.current += 1;
    medicineHistoryRequestRef.current += 1;
    paymentHistoryRequestRef.current += 1;
    setStartupScope('');
    setHistoryScope('');
    setLoadedLazyView('');
    invalidateMlsMemory();
    setMlsSyncError(null);
    setMlsSyncProgress(null);
    setMlsRecords([]);
    setMlsPayments([]);
    setMlsAllocationPayments([]);
    setMlsTotal(0);
    setMlsPageLoading(true);
    setIsAuthenticated(false);
    setIsAdmin(false);
    setIsDoctor(false);
    setAllowedViews([]);
    setCurrentUser('');
    receiptIdentityRequestRef.current += 1;
    setSettingsReceiptIdentity(null);
    setSettingsReceiptIdentityLocationId('');
    setSettingsReceiptIdentityLoading(false);
    setReceiptViewerIdentity(null);
  };

  const canAccessView = (view: ViewState): boolean => {
    return allowedViews.includes(view);
  };

  useEffect(() => {
    if (!isDoctor) return;

    if (currentView === 'finance') return;

    if (!canAccessView(currentView)) {
      setCurrentView('dashboard');
    }
  }, [isDoctor, currentView, allowedViews]);

  useEffect(() => {
    if (!isDoctor) return;

    // Preload core doctor tabs to make first navigation feel instant on mobile.
    void import('./components/DoctorHomeView');
    void import('./components/AppointmentsView');
    void import('./components/DoctorProfileView');
  }, [isDoctor]);

  useEffect(() => {
    if (!isDoctor) return;
    setDoctorActiveTab(currentView === 'finance' ? 'appointments' : currentView);
  }, [isDoctor, currentView]);

  const handleDoctorTabChange = (nextView: ViewState) => {
    if (!isDoctor) {
      setCurrentView(nextView);
      return;
    }

    setDoctorActiveTab(nextView);
    startTabTransition(() => {
      setCurrentView(nextView);
    });
  };

  const handleOpenDoctorAppointmentsForDate = (filter: 'today' | 'tomorrow') => {
    setAppointmentsInitialDateQuickFilter(filter);
    setDoctorActiveTab('appointments');
    startTabTransition(() => {
      setCurrentView('appointments');
    });
  };

  const toggleUserTabAccess = (tab: ViewState) => {
    setUserFormError(null);
    setNewUserData(prev => {
      const currentTabs = resolveAllowedTabs('normal', prev.allowed_tabs) as ViewState[];
      const nextTabs = currentTabs.includes(tab)
        ? currentTabs.filter(currentTab => currentTab !== tab)
        : [...currentTabs, tab];

      return {
        ...prev,
        allowed_tabs: nextTabs
      };
    });
  };

  const handleUserRoleChange = (role: User['role']) => {
    setUserFormError(null);
    setNewUserData(prev => ({
      ...prev,
      role,
      allowed_tabs: role === 'admin'
        ? [...FULL_ACCESS_TAB_PERMISSIONS]
        : resolveAllowedTabs('normal', prev.allowed_tabs)
    }));
  };

  const syncCurrentSessionUser = async (updatedUser: User) => {
    const session = auth.getSession();
    if (!session || session.role === 'patient' || session.userId !== updatedUser.id) {
      return;
    }

    const updatedSession = {
      ...session,
      username: updatedUser.username,
      role: updatedUser.role,
      allowed_tabs: resolveAllowedTabs(updatedUser.role, updatedUser.allowed_tabs),
      location_id: updatedUser.location_id || null
    };

    auth.setSession(updatedSession);
    applySessionState(updatedSession);

    if (updatedSession.location_id) {
      setCurrentLocationId(updatedSession.location_id);
      persistActiveBranchId(updatedSession.location_id, updatedSession.userId);
      setDashboardLocationId(updatedSession.location_id);
      localStorage.setItem('dashboardLocationId', updatedSession.location_id);
      await fetchInitialData(updatedSession.location_id);
      return;
    }

    const unrestrictedDashboardScope = updatedSession.role === 'admin'
      ? ALL_BRANCHES_VALUE
      : currentLocationId || dashboardLocationId || locations[0]?.id || '';

    if (unrestrictedDashboardScope) {
      setDashboardLocationId(unrestrictedDashboardScope);
      localStorage.setItem('dashboardLocationId', unrestrictedDashboardScope);
    }

    await fetchInitialData(currentLocationId || undefined);
  };

  // Check authentication on mount
  useEffect(() => {
    let cancelled = false;
    const bootstrapSession = auth.getSession();
    const checkAuth = async () => {
      let session = bootstrapSession;
      if (session) {
        if (session.role === 'patient') session = await auth.validatePatientSession();
        if (cancelled) return;
        if (!session) { if (!auth.getSession()) resetStaffSession(); return; }
        if (session.role !== 'patient') {
          try {
            session = await auth.refreshStaffSession();
          } catch (refreshError) {
            console.warn('Unable to refresh staff permissions. Using the cached session for now.', refreshError);
          }
        }

        if (cancelled) return;
        const latestSession = auth.getSession();
        // Concurrent bootstrap refreshes (including StrictMode) may supersede
        // one another. Publish the latest snapshot of this login, not stale tabs.
        if (latestSession && isSameAuthSession(bootstrapSession, latestSession)) session = latestSession;
        if (!session) {
          if (!auth.getSession()) resetStaffSession();
          return;
        }
        if (!isSameAuthSession(session, auth.getSession())) return;

        applySessionState(session);
        const preferredBranchId = getPreferredSessionBranchId(session);
        // Initialize default admin and fetch data
        await auth.initializeDefaultAdmin();
        if (cancelled || !isSameAuthSession(session, auth.getSession())) return;
        fetchInitialData(preferredBranchId || undefined);
        fetchUsers();
        return;
      }

      const restoredSession = await auth.restoreSupabaseSession();
      if (cancelled) return;
      // Do not reset a login that completed while bootstrap was awaiting work.
      if (!restoredSession && auth.getSession()) return;
      if (restoredSession) {
        applySessionState(restoredSession);
        const preferredBranchId = getPreferredSessionBranchId(restoredSession);

        if (restoredSession.role !== 'patient') {
          fetchInitialData(preferredBranchId || undefined);
          fetchUsers();
        }
        return;
      }

      resetStaffSession();
      // Still initialize default admin for first-time setup
      auth.initializeDefaultAdmin();
    };
    
    checkAuth().catch(err => {
      if (cancelled) return;
      console.warn('Authentication bootstrap failed:', err);
      if (!auth.getSession() || isSameAuthSession(bootstrapSession, auth.getSession())) resetStaffSession();
    });

    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!isAuthenticated || auth.isPatient()) return;

    let syncInProgress = false;
    let cancelled = false;
    const refreshPermissions = async () => {
      if (cancelled || syncInProgress) return;
      syncInProgress = true;
      const previousSession = auth.getSession();

      try {
        let refreshedSession = await auth.refreshStaffSession();
        if (cancelled) return;
        if (!refreshedSession) {
          // A superseded refresh must not reset a newer active login.
          if (auth.getSession()) return;
          resetStaffSession();
          setCurrentView('dashboard');
          return;
        }
        if (!isSameAuthSession(refreshedSession, auth.getSession())) return;
        refreshedSession = auth.getSession()!;

        applySessionState(refreshedSession);
        if (previousSession?.location_id !== refreshedSession.location_id) {
          const preferredBranchId = getPreferredSessionBranchId(refreshedSession);
          await fetchInitialData(preferredBranchId || undefined);
        }
      } catch (refreshError) {
        console.warn('Unable to refresh staff permissions. The current session remains active.', refreshError);
      } finally {
        syncInProgress = false;
      }
    };

    const interval = window.setInterval(() => {
      void refreshPermissions();
    }, 60_000);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [isAuthenticated]);

  useEffect(() => {
    let mounted = true;
    api.appSettings.getClinicalFeeSettings()
      .then((settings) => {
        if (!mounted) return;
        setClinicalFeeEnabled(settings.enabled);
        setClinicalFeeNewPatientAmount(settings.newPatientAmount);
        setClinicalFeeReturningPatientAmount(settings.returningPatientAmount);
      })
      .catch((err) => {
        console.warn('Failed to load clinical fee settings:', err);
      });

    api.appSettings.getAppName()
      .then((name) => {
        if (!mounted) return;
        setAppName(name);
      })
      .catch((err) => {
        console.warn('Failed to load app name:', err);
      });

    api.appSettings.getReceiptInfo()
      .then((info) => {
        if (!mounted) return;
        setReceiptInfo(info);
      })
      .catch((err) => {
        console.warn('Failed to load receipt info:', err);
      });

    api.appSettings.getReceiptPreferences()
      .then((preferences) => {
        if (!mounted || !preferences) return;
        setReceiptHeaderTitle(preferences.headerTitle);
        setCurrency(preferences.currency);
        setReceiptSize(preferences.receiptSize);
      })
      .catch((err) => {
        console.warn('Failed to load shared receipt preferences:', err);
      });

    api.appSettings.getAppLogo()
      .then((logo) => {
        if (!mounted) return;
        setAppLogoUrl(logo?.url || '');
      })
      .catch((err) => {
        console.warn('Failed to load app logo:', err);
      });

    api.appSettings.getAutoOnpPatientTypeEnabled()
      .then((enabled) => {
        if (!mounted) return;
        setAutoOnpPatientTypeEnabled(enabled);
      })
      .catch((err) => {
        console.warn('Failed to load auto ONP patient type setting:', err);
      });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return;

    let mounted = true;

    let sharedSettingsRefreshInFlight = false;
    const refreshSharedAppSettings = async () => {
      if (sharedSettingsRefreshInFlight || document.visibilityState === 'hidden') return;
      sharedSettingsRefreshInFlight = true;
      try {
        const [theme, preferences, clinicalFeeSettings, automationSettings] = await Promise.all([
          api.appSettings.getHoverTheme(),
          api.appSettings.getReceiptPreferences(),
          api.appSettings.getClinicalFeeSettings(),
          api.appSettings.getPatientTypeAutomationSettings()
        ]);
        if (mounted && theme) setHoverTheme(theme);
        if (mounted && preferences) {
          setReceiptHeaderTitle(preferences.headerTitle);
          setCurrency(preferences.currency);
          setReceiptSize(preferences.receiptSize);
        }
        if (mounted) {
          setClinicalFeeEnabled(clinicalFeeSettings.enabled);
          setClinicalFeeNewPatientAmount(clinicalFeeSettings.newPatientAmount);
          setClinicalFeeReturningPatientAmount(clinicalFeeSettings.returningPatientAmount);
          setAutoOnpPatientTypeEnabled(automationSettings.autoOnpEnabled);
          setAutoOptPatientTypeEnabled(automationSettings.autoOptEnabled);
        }
      } catch (error) {
        console.warn('Failed to refresh shared app settings:', error);
      } finally {
        sharedSettingsRefreshInFlight = false;
      }
    };

    refreshSharedAppSettings();

    const fallbackPoll = window.setInterval(refreshSharedAppSettings, 10000);

    return () => {
      mounted = false;
      window.clearInterval(fallbackPoll);
    };
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated || !isAdmin || currentView !== 'settings' || locations.length === 0) return;
    const session = auth.getSession();
    const locationId = session?.location_id || currentLocationId || locations[0]?.id || '';
    if (!locationId || settingsReceiptIdentityLocationId) return;
    void handleReceiptIdentityBranchChange(locationId).catch((error) => {
      console.warn('Failed to load branch receipt identity for Settings:', error);
    });
  }, [isAuthenticated, isAdmin, currentView, currentLocationId, locations, settingsReceiptIdentityLocationId]);

  const handleLoginSuccess = () => {
    const session = auth.getSession();
    if (session) {
      applySessionState(session);

      const canSeeAllBranches = session.role === 'admin' && !session.location_id;
      const preferredBranchId = getPreferredSessionBranchId(session);
      const initialDashboardScope = canSeeAllBranches
        ? ALL_BRANCHES_VALUE
        : (preferredBranchId || currentLocationId || '');
      setDashboardLocationId(initialDashboardScope);
      localStorage.setItem('dashboardLocationId', initialDashboardScope);
      
      // If user is restricted to a location, set it
      if (session.location_id) {
        setCurrentLocationId(session.location_id);
        persistActiveBranchId(session.location_id, session.userId);
      }
      
      // For patients, don't fetch admin data
      if (session.role !== 'patient') {
        fetchInitialData(getPreferredSessionBranchId(session) || undefined);
        fetchUsers();
      }
    }
  };

  const handleLogout = () => {
    if (isLoggingOut) return;

    setIsLoggingOut(true);
    void auth.logout().catch((error: any) => {
      console.warn('Unable to complete server logout cleanup:', error);
    });

    // Local session detachment happens synchronously; do not keep protected UI
    // and receipt state visible while best-effort server cleanup is running.
    if (auth.getSession()) return;
    treatmentHistoryRequestRef.current += 1;
    medicineHistoryRequestRef.current += 1;
    paymentHistoryRequestRef.current += 1;
    resetStaffSession();
    dataCache.clear();
    setCurrentView('dashboard');
    localStorage.removeItem('currentView');
    // Reset all data state
    setPatients([]);
    setPatientsBackgroundLoading(false);
    setPatientSearchResults(null);
    setPatientSearching(false);
    if (patientSearchDebounceRef.current) clearTimeout(patientSearchDebounceRef.current);
    patientSearchRequestRef.current += 1;
    setAppointments([]);
    setAppointmentRescheduleLogs([]);
    setDoctors([]);
    setTreatmentHistory([]);
    setTreatmentHistoryLoading(false);
    setGlobalRecords([]);
    setPaymentRecords([]);
    setTreatmentTypes([]);
    setPatientFiles([]);
    setUsers([]);
    setMedicines([]);
    setLoyaltyRules([]);
    setLoyaltyTransactions([]);
    setExpenses([]);
    setMedicineSales([]);
    setPatientMedicineSales([]);
    setPatientMedicineHistoryLoading(false);
    setPatientMedicineHistoryError(null);
    setPatientPaymentRecords([]);
    setPatientPaymentHistoryLoading(false);
    setPatientPaymentHistoryError(null);
    setDashboardPatients([]);
    setDashboardAppointments([]);
    setDashboardRecords([]);
    setDashboardLocationId(ALL_BRANCHES_VALUE);
    setDashboardPayments([]);
    setAssistantPatients([]);
    setAssistantAppointments([]);
    setAssistantDoctors([]);
    setAssistantTreatmentTypes([]);
    setAssistantRecords([]);
    setAssistantMedicines([]);
    setAssistantExpenses([]);
    setAssistantMedicineSales([]);
    setAssistantPaymentRecords([]);
    localStorage.removeItem('dashboardLocationId');
    setIsLoggingOut(false);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    setIsResizing(true);
    e.preventDefault();
  };

  const handleMouseMove = React.useCallback((e: MouseEvent) => {
    if (!isResizing) return;
    const newWidth = e.clientX;
    if (newWidth >= 190 && newWidth <= 400) {
      setSidebarWidth(newWidth);
    }
  }, [isResizing]);

  const handleMouseUp = React.useCallback(() => {
    setIsResizing(false);
  }, []);

  useEffect(() => {
    if (isResizing) {
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
      return () => {
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
      };
    }
  }, [isResizing, handleMouseMove, handleMouseUp]);

  const fetchUsers = async () => {
    if (!isAdmin) return;
    try {
      const usersData = await api.users.getAll(currentLocationId || undefined);
      setUsers(usersData);
    } catch (err: any) {
      console.warn('Error fetching users:', err);
    }
  };

  const fetchDashboardData = async (
    scopeLocationId?: string,
    knownLocations?: Location[],
    // Legacy startup callers may still pass their clinical datasets; reporting
    // needs its own complete date/payment-date union, not a first patient page.
    preloaded?: { patients?: Patient[]; appointments?: Appointment[] | Promise<Appointment[]>; records?: ClinicalRecord[]; expenses?: Expense[] },
    range = dashboardRange
  ) => {
    const requestId = ++dashboardFetchRequestRef.current;
    const startupRequestId = initialDataFetchRequestRef.current;
    setDashboardLoading(true);
    setLazyViewError(null);
    try {
      const session = auth.getSession();
      const restrictedLocationId = getSessionRestrictedLocationId(session);
      const availableLocations = knownLocations || locations;
      const canUseAllBranchesScope = !restrictedLocationId && scopeLocationId === ALL_BRANCHES_VALUE;
      const requestedScope = canUseAllBranchesScope
        ? ALL_BRANCHES_VALUE
        : restrictedLocationId || scopeLocationId || currentLocationId || availableLocations[0]?.id || '';
      const hasMatchingLocation = availableLocations.some(loc => loc.id === requestedScope);
      const sanitizedScope = canUseAllBranchesScope
        ? ALL_BRANCHES_VALUE
        : restrictedLocationId || (hasMatchingLocation ? requestedScope : (availableLocations[0]?.id || requestedScope));
      const queryLocationId = sanitizedScope === ALL_BRANCHES_VALUE ? undefined : (sanitizedScope || undefined);
      // Independent, date-scoped reads; never cap a selected reporting range.
      const [patData, aptData, recordsData, expenseData, scopedPayments] = await Promise.all([
        api.patients.getCreatedInRange(queryLocationId, range.dateFrom, range.dateTo),
        api.appointments.getAll(queryLocationId, { ...range, throwOnError: true }),
        api.treatments.getOverviewRecords(queryLocationId, range),
        api.expenses.getAll(queryLocationId, { ...range, throwOnError: true }),
        api.finance.getPayments(queryLocationId, { ...range, includeCorrections: false, includeEnrichment: false })
      ]);

      if (requestId !== dashboardFetchRequestRef.current || startupRequestId !== initialDataFetchRequestRef.current) {
        return;
      }

      setDashboardPatients(patData);
      setDashboardAppointments(aptData);
      setDashboardRecords(recordsData);
      setDashboardExpenses(expenseData);
      setDashboardPayments(mergeLegacyPaymentRecords(scopedPayments, queryLocationId));
      setDashboardLocationId(sanitizedScope);
      localStorage.setItem('dashboardLocationId', sanitizedScope);
    } catch (err: any) {
      if (requestId === dashboardFetchRequestRef.current && startupRequestId === initialDataFetchRequestRef.current) {
        setLazyViewError(err?.message || 'Could not load the overview. Please retry.');
      }
    } finally {
      if (requestId === dashboardFetchRequestRef.current && startupRequestId === initialDataFetchRequestRef.current) setDashboardLoading(false);
    }
  };

  const fetchAssistantData = async () => {
    const startupRequestId = initialDataFetchRequestRef.current;
    const session = auth.getSession();
    const restrictedLocationId = getSessionRestrictedLocationId(session);
    const queryLocationId = restrictedLocationId || currentLocationId || undefined;
    const assistantLocationId = queryLocationId;

    const [patData, aptData, docData, typeData, recordsData, medData, expenseData, salesData, paymentData] = await Promise.all([
      api.patients.getAll(undefined, { throwOnError: true }),
      api.appointments.getAll(assistantLocationId, { throwOnError: true }),
      api.doctors.getAll(assistantLocationId, { throwOnError: true }),
      api.treatments.getTypes(assistantLocationId, { throwOnError: true }),
      api.treatments.getAllRecords(assistantLocationId, { limit: null, throwOnError: true }),
      api.medicines.getAll(assistantLocationId, { throwOnError: true }),
      api.expenses.getAll(assistantLocationId, { throwOnError: true }),
      api.medicines.getSales(assistantLocationId, undefined, { throwOnError: true }),
      api.finance.getPayments(assistantLocationId)
    ]);

    if (startupRequestId !== initialDataFetchRequestRef.current) return;
    setAssistantPatients(patData);
    setAssistantAppointments(aptData);
    setAssistantDoctors(docData);
    setAssistantTreatmentTypes(typeData);
    setAssistantRecords(recordsData);
    setAssistantMedicines(medData);
    setAssistantExpenses(expenseData);
    setAssistantMedicineSales(salesData);
    setAssistantPaymentRecords(mergeLegacyPaymentRecords(paymentData, assistantLocationId));
  };

  const loadAppointmentPage = useCallback(async (query: {
    dateQuickFilter: 'all' | 'tomorrow' | 'today' | 'custom';
    date: string;
    search: string;
    doctor: string;
    treatment: string;
    page: number;
  }) => {
    const locationId = currentLocationId || undefined;
    if (!locationId) return;
    const session = auth.getSession();
    const requestId = ++appointmentPageRequestRef.current;
    setAppointmentPageError(null);

    const now = new Date();
    const toLocalISODate = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const date = query.dateQuickFilter === 'today'
      ? toLocalISODate(now)
      : query.dateQuickFilter === 'tomorrow'
        ? toLocalISODate(tomorrow)
        : query.dateQuickFilter === 'custom'
          ? query.date
          : undefined;
    const doctorTerm = query.doctor.trim().toLowerCase();
    const requestedDoctorIds = doctorTerm
      ? doctors.filter((doctor) => doctor.id === query.doctor || doctor.name.toLowerCase().includes(doctorTerm)).map((doctor) => doctor.id)
      : undefined;
    const doctorIds = resolveAppointmentQueryDoctorIds({
      role: session?.role,
      doctorId: session?.doctor_id,
      requestedDoctorIds
    });
    if ((session?.role === 'doctor' && !doctorIds?.length) || (doctorTerm && !requestedDoctorIds?.length)) {
      setAppointmentPageAppointments([]);
      setAppointmentPageTotal(0);
      setAppointmentPageLoading(false);
      return;
    }
    setAppointmentPageLoading(true);
    try {
      const cacheVersion = navigationCacheVersionRef.current;
      const startupRequestId = initialDataFetchRequestRef.current;
      const pageKey = `appointment-page:${getClinicCacheScope(locationId)}:${startupRequestId}:${cacheVersion}:${appointmentPageRefreshKey}:${JSON.stringify([date, query.page, query.search, doctorIds, query.treatment, session?.role, session?.doctor_id])}`;
      const result = await dataCache.getOrLoad(pageKey, () => api.appointments.list(locationId, {
        date,
        page: query.page,
        pageSize: 100,
        search: query.search,
        doctorIds,
        treatment: query.treatment
      }), Infinity);
      if (requestId !== appointmentPageRequestRef.current || startupRequestId !== initialDataFetchRequestRef.current || cacheVersion !== navigationCacheVersionRef.current || currentLocationIdRef.current !== locationId) return;
      setAppointmentPageAppointments(filterAppointmentsForDoctor(result.appointments, session?.role, session?.doctor_id));
      setAppointmentPageTotal(result.total);
    } catch (err) {
      if (requestId !== appointmentPageRequestRef.current) return;
      console.warn('Error fetching appointment page:', err);
      setAppointmentPageError('Could not load appointments. Please check your connection and retry.');
    } finally {
      if (requestId === appointmentPageRequestRef.current) setAppointmentPageLoading(false);
    }
  }, [currentLocationId, doctors, appointmentPageRefreshKey]);

  const loadAuditLog = useCallback(async (query: {
    dateFrom: string;
    dateTo: string;
    auditFilter: AuditFilter;
  }) => {
    const locationId = currentLocationId || undefined;
    const requestId = ++auditRequestRef.current;
    if (!locationId) {
      setAuditRecords([]);
      setAuditAppointments([]);
      setAuditPayments([]);
      setAuditRescheduleLogs([]);
      setAuditLoadError(null);
      setAuditLoading(false);
      return;
    }

    const session = auth.getSession();
    const doctorId = session?.role === 'doctor' ? session.doctor_id || undefined : undefined;
    const includeTreatments = query.auditFilter === 'all' || query.auditFilter === 'treatments';
    const includeAppointments = query.auditFilter === 'all' || query.auditFilter === 'appointments';
    const includePayments = !doctorId && (query.auditFilter === 'all' || query.auditFilter === 'payments');
    const includeReschedules = !doctorId && (query.auditFilter === 'all' || query.auditFilter === 'reschedules');

    const force = appliedAuditRefreshKeyRef.current !== auditRefreshKey;
    appliedAuditRefreshKeyRef.current = auditRefreshKey;
    const auditKey = `${getClinicCacheKey('audit-range', locationId)}:${query.auditFilter}:${query.dateFrom}:${query.dateTo}`;
    if (force) dataCache.invalidate(auditKey);

    const applyAuditBundle = (bundle: {
      records: ClinicalRecord[];
      appointments: Appointment[];
      payments: PaymentRecord[];
      rescheduleLogs: AppointmentRescheduleLog[];
    }) => {
      setAuditRecords(bundle.records);
      setAuditAppointments(bundle.appointments);
      setAuditPayments(bundle.payments);
      setAuditRescheduleLogs(bundle.rescheduleLogs);
      setAuditLoadError(null);
      setAuditLoading(false);
    };

    // Re-entering the tab with the same range/filter reuses the previous rows
    // instead of re-querying treatments, appointments, payments and reschedules.
    const cachedBundle = dataCache.get<{
      records: ClinicalRecord[];
      appointments: Appointment[];
      payments: PaymentRecord[];
      rescheduleLogs: AppointmentRescheduleLog[];
    }>(auditKey);
    if (cachedBundle) {
      if (requestId !== auditRequestRef.current) return;
      applyAuditBundle(cachedBundle);
      return;
    }

    setAuditLoading(true);
    setAuditLoadError(null);
    try {
      const bundle = await dataCache.getOrLoad(auditKey, async () => {
        const [records, scopedAppointments, payments, rescheduleLogs] = await Promise.all([
          includeTreatments
            ? api.treatments.getAllRecords(locationId, {
                limit: null,
                dateFrom: query.dateFrom,
                dateTo: query.dateTo,
                doctorId,
                includeCommissionEntries: false,
                throwOnError: true
              })
            : Promise.resolve([]),
          includeAppointments
            ? api.appointments.getAll(locationId, {
                dateFrom: query.dateFrom,
                dateTo: query.dateTo,
                doctorId,
                throwOnError: true
              })
            : Promise.resolve([]),
          includePayments
            ? api.finance.getPayments(locationId, { dateFrom: query.dateFrom, dateTo: query.dateTo })
            : Promise.resolve([]),
          includeReschedules
            ? api.appointmentRescheduleLogs.getAll(locationId, {
                dateFrom: query.dateFrom,
                dateTo: query.dateTo,
                throwOnError: true
              })
            : Promise.resolve([])
        ]);

        const scopedPayments = mergeLegacyPaymentRecords(payments, locationId).filter((payment) => {
          const paymentDate = payment.date || payment.createdAt?.slice(0, 10) || '';
          return paymentDate >= query.dateFrom && paymentDate <= query.dateTo;
        });

        return {
          records: records as ClinicalRecord[],
          appointments: scopedAppointments as Appointment[],
          payments: scopedPayments,
          rescheduleLogs: rescheduleLogs as AppointmentRescheduleLog[]
        };
      }, Infinity);
      if (requestId !== auditRequestRef.current) return;

      applyAuditBundle(bundle);
    } catch (err: any) {
      if (requestId !== auditRequestRef.current) return;
      console.warn('Error fetching audit log range:', err);
      setAuditRecords([]);
      setAuditAppointments([]);
      setAuditPayments([]);
      setAuditRescheduleLogs([]);
      setAuditLoadError(err?.message || 'Audit log data could not be loaded. Please retry.');
    } finally {
      if (requestId === auditRequestRef.current) setAuditLoading(false);
    }
  }, [currentLocationId, auditRefreshKey]);

  const loadDatabaseAuditLog = useCallback(async (query: AuditQuery) => {
    const locationId = currentLocationId || undefined;
    const requestId = ++auditRequestRef.current;
    const clearRows = () => {
      setAuditRecords([]); setAuditAppointments([]); setAuditPayments([]); setAuditRescheduleLogs([]);
      setAuditDirectoryMeta(null); setAuditDisplayRows([]);
    };
    if (!locationId) { clearRows(); setAuditLoading(false); return; }
    const session = auth.getSession();
    if (session?.role === 'doctor' && !session.doctor_id) {
      clearRows(); setAuditLoadError('Doctor account is not linked to a doctor.'); setAuditLoading(false); return;
    }
    const doctorId = session?.role === 'doctor' ? session.doctor_id || undefined : undefined;
    const force = appliedAuditRefreshKeyRef.current !== auditRefreshKey;
    appliedAuditRefreshKeyRef.current = auditRefreshKey;
    const auditKey = `${getClinicCacheKey('audit-range', locationId)}:${auditRefreshKey}:${JSON.stringify(query)}`;
    if (force) dataCache.invalidate(auditKey);
    setAuditLoading(true);
    setAuditLoadError(null);
    clearRows();
    try {
      const bundle = await dataCache.getOrLoad(auditKey, () => {
        return query.showAll ? getAllFilteredAuditRows(locationId, query, doctorId)
          : getAuditDirectoryPage(locationId, query, doctorId);
      }, Infinity);
      if (requestId !== auditRequestRef.current) return;
      setAuditRecords(bundle.records); setAuditAppointments(bundle.appointments);
      setAuditPayments(bundle.payments); setAuditRescheduleLogs(bundle.rescheduleLogs);
      setAuditDirectoryMeta({ total: bundle.total, counts: bundle.counts }); setAuditDisplayRows(bundle.auditRows);
    } catch (err: any) {
      if (requestId !== auditRequestRef.current) return;
      clearRows();
      setAuditLoadError(err?.message || 'Audit log data could not be loaded. Please retry.');
    } finally {
      if (requestId === auditRequestRef.current) setAuditLoading(false);
    }
  }, [currentLocationId, auditRefreshKey]);

  const exportAuditLog = useCallback(async (query: AuditQuery) => {
    const session = auth.getSession();
    if (!currentLocationId || (session?.role === 'doctor' && !session.doctor_id)) throw new Error('No audit scope available.');
    const locationId = currentLocationId;
    const startupRef = initialDataFetchRequestRef.current;
    const scope = getClinicCacheScope(locationId);
    const bundle = await getAllFilteredAuditRows(locationId, query, session?.role === 'doctor' ? session.doctor_id || undefined : undefined);
    if (currentLocationIdRef.current !== locationId
      || initialDataFetchRequestRef.current !== startupRef
      || !isSameAuthSession(session, auth.getSession())
      || scope !== getClinicCacheScope(locationId)) throw new Error('Branch or account changed during export. Please retry.');
    return bundle;
  }, [currentLocationId]);
  const fetchInitialData = async (
    overrideLocationId?: string,
    options: { deferBranchCommit?: boolean; throwOnError?: boolean } = {}
  ) => {
    const requestId = ++initialDataFetchRequestRef.current;
    appointmentPatientSelectionRef.current += 1;
    const advanceInitialSync = (points: number) => {
      if (requestId !== initialDataFetchRequestRef.current) return;
      setInitialSyncProgress((current) => Math.min(96, Math.round(current + points)));
    };
    try {
      setLoading(true);
      setError(null);
      setInitialSyncActive(true);
      setInitialSyncProgress(0);
      setTreatmentTypesReady(false);
      setGlobalRecordsReady(false);
      setMedicinesReady(false);
      setStartupScope('');
      setLoadedLazyView('');
      invalidateMlsMemory();
      setMlsSyncError(null);
      setMlsSyncProgress(null);
      setMlsRecords([]);
      setMlsPayments([]);
      setMlsAllocationPayments([]);
      setMlsTotal(0);
      setMlsPageLoading(true);
      lazyViewRequestRef.current += 1;
      globalRecordsFetchRequestRef.current += 1;
      medicinesFetchRequestRef.current += 1;
      expensesFetchRequestRef.current += 1;
      medicineSalesFetchRequestRef.current += 1;
      treatmentHistoryRequestRef.current += 1;
      medicineHistoryRequestRef.current += 1;
      paymentHistoryRequestRef.current += 1;
      setHistoryScope('');
      setHistoryError(null);
      setHistoryLoading(false);
      setHistoryProgress(null);
      historyRequestRef.current += 1;
      appointmentPageRequestRef.current += 1;
      setAppointmentPageAppointments([]);
      setAppointmentPageTotal(0);
      setAppointmentPageError(null);
      
      const [locData, patientTypeData, appointmentTypeData] = await Promise.all([
        api.locations.getAll(),
        safeLoad('Patient type options', api.patientTypes.getAll(), []),
        safeLoad('Appointment type options', api.appointmentTypes.getAll(), [])
      ]);
      if (requestId !== initialDataFetchRequestRef.current) return;

      advanceInitialSync(10);

      setLocations(locData);
      setPatientTypes(patientTypeData);
      setAppointmentTypes(appointmentTypeData);
      const session = auth.getSession();
      const restrictedLocationId = getSessionRestrictedLocationId(session);
      const storedLocationId = canUseSavedActiveBranch(session) ? readPersistedBranchId(session?.userId) : '';

      if (!options.deferBranchCommit && restrictedLocationId && currentLocationId !== restrictedLocationId) {
        setCurrentLocationId(restrictedLocationId);
        persistActiveBranchId(restrictedLocationId, session?.userId);
      }
      
      // Resolve branch in stable order: locked session branch > explicit override > persisted storage > current state.
      let locId = restrictedLocationId || overrideLocationId || storedLocationId || currentLocationId;
      if (!restrictedLocationId && locId && !locData.some((loc) => loc.id === locId)) {
        locId = '';
      }

      // If no location selected but locations exist, select first one
      if (!locId && locData.length > 0) {
        locId = locData[0].id;
        if (!options.deferBranchCommit) {
          setCurrentLocationId(locId);
          persistActiveBranchId(locId, session?.userId);
        }
      }
      
      // If still no location, try to create a default one
      if (!locId) {
        try {
          const defaultLocation = await api.locations.create({
            name: 'Main Clinic',
            address: 'Default Address',
            phone: '000-000-0000'
          });
          locId = defaultLocation.id;
          if (!options.deferBranchCommit) {
            setCurrentLocationId(locId);
            persistActiveBranchId(locId, session?.userId);
          }
          setLocations([defaultLocation]);
        } catch (createError) {
          console.error('Failed to create default location:', createError);
        }
      }

      // Keep branch selection sticky across refreshes:
      // whenever a location is resolved (stored/override/restricted/default), sync state + storage.
      if (!options.deferBranchCommit && locId && currentLocationId !== locId) {
        setCurrentLocationId(locId);
        persistActiveBranchId(locId, session?.userId);
      }
      
      // Only fetch data if we have a valid location
      if (locId) {
        // Doctor visibility depends on full ownership records. Preserve that path.
        if (import.meta.env.VITE_LEAN_STAFF_STARTUP !== 'false' && session?.role !== 'doctor') {
          if (!startupNavigationDoneRef.current && session) {
            startupNavigationDoneRef.current = true;
            const tabs = resolveAllowedTabs(session.role, session.allowed_tabs);
            const restoredView = restoredStartupViewRef.current;
            if (restoredView && restoredView !== 'branch-switching' && tabs.includes(restoredView as ViewState)) setCurrentView(restoredView as ViewState);
            else if (tabs.includes('patients')) setCurrentView('patients');
            else if (tabs.includes('appointments')) setCurrentView('appointments');
          }
          const startup = await loadStaffStartup(api, locId);
          if (requestId !== initialDataFetchRequestRef.current) return;
          setPatients(startup.patients);
          setAppointments(startup.appointments);
          setDoctors(startup.doctors);
          setTreatmentTypes(startup.treatmentTypes);
          setTreatmentTypesReady(true);
          setLoyaltyRules(startup.loyaltyRules);
          setGlobalRecords([]);
          setPaymentRecords([]);
          setAppointmentRescheduleLogs([]);
          setMedicines([]);
          setExpenses([]);
          setMedicineSales([]);
          setStartupScope(locId);
          advanceInitialSync(86);
          // Keep the existing complete patient directory/appointment selector.
          // Heavy clinical and financial histories are NOT downloaded here.
          setPatientsBackgroundLoading(startup.patients.length === PATIENTS_INITIAL_LOAD_SIZE);
          if (startup.patients.length === PATIENTS_INITIAL_LOAD_SIZE) {
            void (async () => {
              try {
                for (let offset = PATIENTS_INITIAL_LOAD_SIZE; ; offset += SUPABASE_PAGE_SIZE_BATCH) {
                  if (requestId !== initialDataFetchRequestRef.current) return;
                  const batch = await api.patients.getPage(undefined, offset, SUPABASE_PAGE_SIZE_BATCH);
                  if (requestId !== initialDataFetchRequestRef.current) return;
                  setPatients((previous) => mergePatientsById(previous, batch));
                  if (batch.length < SUPABASE_PAGE_SIZE_BATCH) break;
                }
              } catch (err) {
                if (requestId === initialDataFetchRequestRef.current) {
                  setError('Some older patients could not load. Search still checks Supabase; use Refresh to retry.');
                }
              } finally {
                if (requestId === initialDataFetchRequestRef.current) setPatientsBackgroundLoading(false);
              }
            })();
          }
          return;
        }
        // � Critical data: what the main views need immediately �
        const sessionDoctorId = session?.role === 'doctor' ? session.doctor_id : null;
        const allDoctorsForSession = sessionDoctorId ? await safeLoad('Doctor session branch lookup', api.doctors.getAll(), []) : [];
        const activeSessionDoctor = sessionDoctorId
          ? allDoctorsForSession.find((doctor) => doctor.id === sessionDoctorId) || null
          : null;
        const doctorLocationIds = activeSessionDoctor
          ? Array.from(new Set([...(activeSessionDoctor.location_ids || []), activeSessionDoctor.location_id].filter(Boolean)))
          : [];
        const doctorQueryLocationIds = sessionDoctorId && doctorLocationIds.length > 0 ? doctorLocationIds : [locId];
        const isDoctorMultiBranchSession = !!sessionDoctorId && doctorQueryLocationIds.length > 1;
        const appointmentsPromise = isDoctorMultiBranchSession
          ? Promise.all(doctorQueryLocationIds.map((locationId) => api.appointments.getAll(locationId, { doctorId: sessionDoctorId || undefined, throwOnError: true }))).then((groups) => groups.flat())
          : api.appointments.getAll(doctorQueryLocationIds[0], { doctorId: sessionDoctorId || undefined, throwOnError: true });
        const isDoctorSession = session?.role === 'doctor' && !!session?.doctor_id;
        const patientInitialPromise = api.patients.getAll(undefined, { throwOnError: true });
        const supportingTasks = [
          { points: 5, promise: activeSessionDoctor ? Promise.resolve([activeSessionDoctor]) : safeLoad('Doctors', api.doctors.getAll(locId), []) },
          { points: 8, promise: safeLoad('Treatment types', api.treatments.getTypes(locId), []) },
          { points: 26, promise: isDoctorMultiBranchSession
            ? Promise.all(doctorQueryLocationIds.map((locationId) => api.treatments.getAllRecords(locationId, { limit: null, doctorId: sessionDoctorId || undefined, throwOnError: true, commissionRequestConcurrency: 3 }))).then((groups) => groups.flat())
            : api.treatments.getAllRecords(doctorQueryLocationIds[0], { limit: null, doctorId: sessionDoctorId || undefined, throwOnError: true, commissionRequestConcurrency: 3 }) },
          { points: 10, promise: safeLoad('Medicines', api.medicines.getAll(locId), []) },
          { points: 8, promise: isDoctorSession ? Promise.resolve([]) : safeLoad('Payments', api.finance.getPayments(locId), []) },
          { points: 4, promise: isDoctorSession ? Promise.resolve([]) : safeLoad('Appointment reschedule logs', api.appointmentRescheduleLogs.getAll(locId), []) }
        ];
        // Each supporting dataset advances the startup progress bar as soon as it
        // individually resolves, so tab visitors can watch data arrive.
        const supportingDataPromise = Promise.all(supportingTasks.map((task) => (
          task.promise.then(
            (result) => { advanceInitialSync(task.points); return result; },
            (error) => { advanceInitialSync(task.points); throw error; }
          )
        )));

        // Staff/admin sessions can use the first patient page immediately. Do not
        // hold the directory behind treatments, payments, medicines, or other
        // independent startup data. Doctor sessions retain the existing full-load
        // path because their patient visibility depends on ownership records.
        // Observe early failures without blocking the first staff patient page.
        // The original promises are still awaited below so errors remain visible.
        void supportingDataPromise.catch(() => {});
        void appointmentsPromise.catch(() => {});
        const patData = await patientInitialPromise;
        if (requestId !== initialDataFetchRequestRef.current) return;

        advanceInitialSync(8);
        if (!isDoctorSession) {
          setPatients(patData);
          setDashboardPatients(patData);
          setLoading(false);
          setPatientsBackgroundLoading(true);
          void (async () => {
            try {
              for (let offset = PATIENTS_INITIAL_LOAD_SIZE; ; offset += SUPABASE_PAGE_SIZE_BATCH) {
                if (requestId !== initialDataFetchRequestRef.current) return;
                const batch = await api.patients.getPage(undefined, offset, SUPABASE_PAGE_SIZE_BATCH);
                if (requestId !== initialDataFetchRequestRef.current) return;
                const done = batch.length < SUPABASE_PAGE_SIZE_BATCH;
                setPatients((previous) => mergePatientsById(previous, batch));
                setDashboardPatients((previous) => mergePatientsById(previous, batch));
                if (done) break;
              }
            } catch (backgroundErr) {
              console.warn('Background patient loading failed:', backgroundErr);
            } finally {
              if (requestId === initialDataFetchRequestRef.current) {
                setPatientsBackgroundLoading(false);
              }
            }
          })();
        }

        const [supportingData, startupAppointments] = await Promise.all([supportingDataPromise, appointmentsPromise]);
        const [docData, typeData, recordsData, medData, paymentsData, rescheduleLogsData] = supportingData;
        if (requestId !== initialDataFetchRequestRef.current) return;

        const doctorAppointmentsPromise = Promise.resolve(isDoctorSession
          ? startupAppointments.filter((appointment) => appointment.doctor_id === session.doctor_id)
          : startupAppointments);
        const doctorRecords = isDoctorSession
          ? recordsData.filter((record) => record.doctor_id === session.doctor_id)
          : recordsData;
        const doctorPatientIds = new Set<string>([
          ...doctorRecords.map((record) => record.patient_id)
        ]);
        const scopedPatients = isDoctorSession
          ? patData.filter((patient) => doctorPatientIds.has(patient.id))
          : patData;

        const scopedDoctors = isDoctorSession
          ? docData.filter((doctor) => doctor.id === session?.doctor_id)
          : docData;

        if (isDoctorSession) {
          setPatients(scopedPatients);
        }
        setAppointments([]);
        setDoctors(scopedDoctors);
        setTreatmentTypes(typeData);
        setGlobalRecords(doctorRecords);
        setPaymentRecords(isDoctorSession ? [] : mergeLegacyPaymentRecords(paymentsData, locId));
        setAppointmentRescheduleLogs(isDoctorSession ? [] : rescheduleLogsData);
        setMedicines(medData);
        setLoyaltyRules([]);
        setExpenses([]);
            setMedicineSales([]);
        // Seed the shared cache with the startup datasets so the first visit to
        // Inventory / Expenses / MLS does not immediately repeat these queries.
        dataCache.set(getClinicCacheKey('audit', locId), {
          records: doctorRecords,
          payments: isDoctorSession ? [] : paymentsData,
          rescheduleLogs: isDoctorSession ? [] : rescheduleLogsData
        }, 30_000);
        dataCache.set(getClinicCacheKey('inventory', locId), medData, 60_000);
        setTreatmentTypesReady(true);
        setGlobalRecordsReady(true);
        setMedicinesReady(true);

        // Doctors still need the ownership-scoped data before their directory can render.
        if (isDoctorSession && requestId === initialDataFetchRequestRef.current) {
          setLoading(false);
        }

        void doctorAppointmentsPromise.then((doctorAppointments) => {
          if (requestId !== initialDataFetchRequestRef.current) return;
          setAppointments(doctorAppointments);
          if (isDoctorSession) {
            const appointmentPatientIds = new Set(doctorAppointments.map((appointment) => appointment.patient_id).filter((patientId): patientId is string => !!patientId));
            setPatients(patData.filter((patient) => doctorPatientIds.has(patient.id) || appointmentPatientIds.has(patient.id)));
          }
        });

        // � Deferred data: load in background so the UI is interactive faster �
        if (!isDoctorSession) void (async () => {
          try {
            const [loyaltyData, expenseData, salesData] = await Promise.all([
              safeLoad('Deferred loyalty rules', api.loyalty.getRules(locId), []),
              safeLoad('Deferred expenses', api.expenses.getAll(locId), []),
              safeLoad('Deferred medicine sales', api.medicines.getSales(locId), []),
            ]);
            if (requestId !== initialDataFetchRequestRef.current) return;

            setLoyaltyRules(loyaltyData);
            setExpenses(expenseData);
            setMedicineSales(salesData);
            dataCache.set(getClinicCacheKey('expenses', locId), expenseData, 60_000);
            dataCache.set(getClinicCacheKey('medicine-sales', locId), salesData, 60_000);
            advanceInitialSync(6);
          } catch (deferredErr) {
            console.warn('Deferred data fetch failed:', deferredErr);
          }
        })();

        if (!isDoctorSession && requestId === initialDataFetchRequestRef.current) {
          await fetchDashboardData(locId, locData, {
            patients: scopedPatients,
            appointments: doctorAppointmentsPromise,
            records: doctorRecords,
          });
          advanceInitialSync(9);
        }
      }

      if (requestId !== initialDataFetchRequestRef.current) return;
    } catch (err: any) {
      if (requestId !== initialDataFetchRequestRef.current) return;
      console.error('Error fetching initial data:', err);
      if (options.throwOnError) {
        throw err;
      }
      setError(err.message || "Failed to connect to database. Please check your network.");
    } finally {
      if (requestId === initialDataFetchRequestRef.current) {
        setLoading(false);
        setInitialSyncActive(false);
        setInitialSyncProgress(100);
      }
    }
  };

  const handleLocationChange = async (locId: string) => {
    const session = auth.getSession();
    treatmentHistoryRequestRef.current += 1;
    medicineHistoryRequestRef.current += 1;
    paymentHistoryRequestRef.current += 1;
    setLatestTreatmentBatch([]);
    setPaymentDraft({ treatments: [], amountTendered: 0, previousBalance: 0, currentTreatmentTotal: 0, serviceFeeAmount: 0, serviceFeeCategory: null, paymentMethod: 'UNKNOWN', splitPayment: false, allocations: [] });
    setSelectedPatient(null);
    setTreatmentHistoryLoading(false);
    setPatientMedicineSales([]);
    setPatientMedicineHistoryLoading(false);
    setPatientMedicineHistoryError(null);
    setPatientPaymentRecords([]);
    setPatientPaymentHistoryLoading(false);
    setPatientPaymentHistoryError(null);
    setShowPatientModal(false);
    setShowAppointmentModal(false);
    setShowPaymentModal(false);
    setShowReceipt(false);
    setReceiptViewerIdentity(null);
    setShowTreatmentSelection(false);
    setShowReceiptPrompt(false);
    setShowTreatmentTypeModal(false);
    setShowDoctorModal(false);
    setShowUserModal(false);
    setShowMedicineModal(false);
    setShowMedicineSelectionModal(false);
    setShowExpenseModal(false);
    setEditingAppointment(null);
    setEditingDoctor(null);
    setEditingMedicine(null);
    setEditingExpense(null);
    setEditingTreatmentType(null);
    setConvertingLeadAppointment(null);
    dataCache.clear(); // Fresh branch = fresh data
    await fetchInitialData(locId, { deferBranchCommit: true, throwOnError: true });

    setCurrentLocationId(locId);
    persistActiveBranchId(locId, session?.userId);
    setDashboardLocationId(locId);
    localStorage.setItem('dashboardLocationId', locId);

    if (session) {
      try {
        await activeStaffPresence.markActive(session, locId);
      } catch (presenceError) {
        console.warn('Branch changed, but active staff presence could not be refreshed.', presenceError);
      }
    }
  };

  const handleDashboardLocationChange = async (locId: string) => {
    if (leanStaffStartup) {
      setDashboardLoading(true);
      setLazyViewError(null);
      setDashboardLocationId(locId);
      localStorage.setItem('dashboardLocationId', locId);
      return; // The scoped lazy loader is the single owner of this read.
    }
    try {
      setLoading(true);
      setError(null);
      setDashboardLocationId(locId);
      localStorage.setItem('dashboardLocationId', locId);
      setDashboardPatients([]);
      setDashboardAppointments([]);
      setDashboardRecords([]);
      setDashboardExpenses([]);
      await fetchDashboardData(locId);
    } catch (err: any) {
      console.error('Error fetching dashboard data:', err);
      setError(err.message || 'Failed to update dashboard reporting.');
    } finally {
      setLoading(false);
    }
  };

  const refreshAssistantData = async () => {
    await fetchInitialData(currentLocationId || undefined);
    await fetchAssistantData();
    if (isAdmin) {
      await fetchUsers();
    }
  };

  const handlePatientSearch = useCallback((term: string) => {
    if (patientSearchDebounceRef.current) clearTimeout(patientSearchDebounceRef.current);
    const requestId = ++patientSearchRequestRef.current;
    setPatientSearching(true);
    patientSearchDebounceRef.current = setTimeout(() => {
      if (!term.trim()) {
        setPatientSearchResults(null);
        setPatientSearching(false);
        return;
      }

      api.patients.search(term)
        .then((matches) => {
          if (requestId !== patientSearchRequestRef.current) return;
          setPatientSearchResults(matches);
          if (matches.length > 0) {
            setPatients((previous) => {
              const freshById = new Map(matches.map((patient) => [patient.id, patient]));
              return mergePatientsById(previous.map((patient) => freshById.get(patient.id) || patient), matches);
            });
          }
        })
        .catch((err: any) => {
          if (requestId !== patientSearchRequestRef.current) return;
          console.warn('Patient search failed:', err);
          setPatientSearchResults(null);
          setError('Patient search could not finish. Please check your connection and search again.');
        })
        .finally(() => {
          if (requestId === patientSearchRequestRef.current) {
            setPatientSearching(false);
          }
        });
    }, 300);
  }, []);

  const handleAppointmentPatientSearch = useCallback((term: string) => {
    if (appointmentPatientSearchDebounceRef.current) clearTimeout(appointmentPatientSearchDebounceRef.current);
    const requestId = ++appointmentPatientSearchRequestRef.current;
    if (!term.trim()) {
      setAppointmentPatientSearchResults([]);
      setAppointmentPatientSearching(false);
      return;
    }
    setAppointmentPatientSearching(true);
    appointmentPatientSearchDebounceRef.current = setTimeout(() => {
      api.patients.search(term)
        .then((matches) => {
          if (requestId !== appointmentPatientSearchRequestRef.current) return;
          setAppointmentPatientSearchResults(matches);
          setPatients((previous) => mergePatientsById(previous, matches));
        })
        .catch((err: any) => {
          if (requestId !== appointmentPatientSearchRequestRef.current) return;
          setAppointmentPatientSearchResults([]);
          setToast({ message: err?.message || 'Patient search failed. Please try again.', type: 'error', show: true });
        })
        .finally(() => {
          if (requestId === appointmentPatientSearchRequestRef.current) setAppointmentPatientSearching(false);
        });
    }, 250);
  }, []);

  useEffect(() => {
    appointmentPatientSearchRequestRef.current += 1;
    if (appointmentPatientSearchDebounceRef.current) clearTimeout(appointmentPatientSearchDebounceRef.current);
    setAppointmentPatientSearchResults([]);
    setAppointmentPatientSearching(false);
  }, [showAppointmentModal, appointmentPatientMode]);

  const buildDailyReportEmailBody = async (task: ScheduledTask) => {
    const locationId = task.location_id || currentLocationId || undefined;
    const [reportTreatments, reportExpenses, reportMedicines, reportMedicineSales, scopedPayments] = await Promise.all([
      safeLoad('Daily report treatment records', api.treatments.getAllRecords(locationId), []),
      safeLoad('Daily report expenses', api.expenses.getAll(locationId), []),
      safeLoad('Daily report medicines', api.medicines.getAll(locationId), []),
      safeLoad('Daily report medicine sales', api.medicines.getSales(locationId), []),
      safeLoad('Daily report payments', api.finance.getPayments(locationId), [])
    ]);

    const taskCurrency = (task.payload?.currency === 'MMK' || task.payload?.currency === 'USD')
      ? task.payload.currency
      : currency;

    const report = buildFinancialReport(
      reportTreatments,
      reportExpenses,
      reportMedicines,
      taskCurrency,
      undefined,
      reportMedicineSales,
      mergeLegacyPaymentRecords(scopedPayments, locationId)
    );
    const reportMarkdown = renderFinancialReportMarkdown(report, taskCurrency);
    const clinicLabel = locations.find(loc => loc.id === locationId)?.name || 'Dental Clinic';

    return `Daily clinic report for ${clinicLabel}\n\n${reportMarkdown}`;
  };

  const processScheduledTask = async (task: ScheduledTask) => {
    const payload = task.payload || {};
    const to = payload.to;
    const subject = payload.subject || (task.task_type === 'DAILY_REPORT_EMAIL' ? 'Daily Clinic Report' : 'Scheduled Email');
    const body = task.task_type === 'DAILY_REPORT_EMAIL'
      ? await buildDailyReportEmailBody(task)
      : (payload.body || '');

    if (!to) {
      throw new Error('Scheduled task is missing recipient email.');
    }

    await api.email.sendManagerEmail({
      to,
      subject,
      body,
      fromName: payload.fromName,
      fromEmail: payload.fromEmail,
      replyTo: payload.replyTo
    });
  };

  const processDueScheduledTasks = async () => {
    if (!isAuthenticated || !currentLocationId || scheduledTaskProcessorRef.current) return;

    scheduledTaskProcessorRef.current = true;
    try {
      const dueTasks = await api.scheduledTasks.getDue(new Date().toISOString(), currentLocationId);
      for (const task of dueTasks) {
        try {
          await api.scheduledTasks.markProcessing(task.id);
          invalidateNavigationCache();
          await processScheduledTask(task);
          await api.scheduledTasks.markCompleted(task.id);
          invalidateNavigationCache();
        } catch (error: any) {
          console.error('Scheduled task processing failed:', error);
          await api.scheduledTasks.markFailed(task.id, error?.message || 'Failed to process scheduled task.');
          invalidateNavigationCache();
        }
      }
    } finally {
      scheduledTaskProcessorRef.current = false;
    }
  };

  useEffect(() => {
    if (leanStaffStartup) return; // Staff datasets have an explicit, error-aware loader below.
    if (currentView === 'users' && canAccessView('users')) {
      fetchUsers();
    }
    if (currentView === 'inventory' && canAccessView('inventory')) {
      void fetchMedicines();
    }
    if (currentView === 'expenses' && canAccessView('expenses')) {
      void fetchExpenses();
      void fetchMedicineSales();
    }
    if (currentView === 'ai-assistant' && canAccessView('ai-assistant')) {
      fetchAssistantData().catch(err => {
        console.warn('Error fetching AI assistant data:', err);
      });
    }
  }, [currentView, currentLocationId, allowedViews, leanStaffStartup]);

  // Date-scoped MLS: only an explicit All selection requests branch history.
  useEffect(() => {
    if (databaseFilteredDirectories || !isAuthenticated || !currentLocationId
      || (leanStaffStartup && (startupScope !== currentLocationId || initialSyncActive))
      || currentView !== 'material-cost' || !canAccessView('material-cost')) return;
    const scope = currentLocationId;
    const startupRequestId = initialDataFetchRequestRef.current;
    const cacheVersion = mlsCacheVersionRef.current;
    const session = auth.getSession();
    const clinicScope = getClinicCacheScope(scope);
    const key = 'mls-page:date:' + clinicScope + ':' + startupRequestId + ':' + cacheVersion + ':' + JSON.stringify(mlsDateRange);
    const previous = mlsInFlightRef.current;
    if (previous?.key === key) return;
    if (previous) {
      previous.cancel();
      if (previous.key) dataCache.invalidate(previous.key);
    }
    const controller = new AbortController();
    const flight = { scope, startupRequestId, cacheVersion, key, cancel: () => controller.abort() };
    mlsInFlightRef.current = flight;
    const isCurrent = () => mlsInFlightRef.current === flight
      && mlsAuthenticatedRef.current && currentLocationIdRef.current === scope
      && initialDataFetchRequestRef.current === startupRequestId
      && mlsCacheVersionRef.current === cacheVersion
      && isSameAuthSession(session, auth.getSession());
    let timeout: ReturnType<typeof setTimeout>;
    const touch = () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => controller.abort(new Error('MLS loading timed out. Please retry.')), 120_000);
    };
    touch();
    setMlsPageLoading(true);
    setMlsSyncError(null);
    setMlsSyncProgress(null);
    setMlsFinalizing(false);
    setMlsLoadProgress(null);
    void dataCache.getOrLoad(key, () => loadMlsDateRange(scope, mlsDateRange, {
      signal: controller.signal, legacyPayments: readPaymentRecords(), onProgress: touch,
      onLoadProgress: progress => {
        if (!isCurrent() || controller.signal.aborted) return;
        setMlsLoadProgress(progress);
      }
    }), Infinity).then(bundle => {
      if (!isCurrent()) return;
      setMlsRecords(bundle.records);
      setMlsPayments(bundle.payments);
      setMlsAllocationPayments(bundle.allocationPayments);
      setMlsScope(scope);
      setMlsLoadedDateKey(JSON.stringify(mlsDateRange));
    }).catch(error => {
      if (isCurrent()) setMlsSyncError(error instanceof Error ? error.message : 'Could not load MLS. Please retry.');
    }).finally(() => {
      clearTimeout(timeout);
      if (isCurrent()) setMlsPageLoading(false);
      if (mlsInFlightRef.current === flight) mlsInFlightRef.current = null;
    });
    // Keep this range download alive during navigation; guards reject stale reads.
  }, [currentView, currentLocationId, startupScope, initialSyncActive, isAuthenticated,
    leanStaffStartup, allowedViews, mlsCacheRevision, mlsDateRange]);

  // MLS reads are owned by the branch/session and the active database query.
  useEffect(() => {
    if (!databaseFilteredDirectories || !isAuthenticated || !currentLocationId
      || (leanStaffStartup && (startupScope !== currentLocationId || initialSyncActive))
      || currentView !== 'material-cost' || !canAccessView('material-cost')) return;
    const scope = currentLocationId;
    const startupRequestId = initialDataFetchRequestRef.current;
    const cacheVersion = mlsCacheVersionRef.current;
    const session = auth.getSession();
    const clinicScope = getClinicCacheScope(scope);
    const permissions = JSON.stringify([session?.role, [...allowedViews].sort()]);
    const key = `mls-page:${clinicScope}:${startupRequestId}:${cacheVersion}:${permissions}:${JSON.stringify(mlsQuery)}`;
    const controller = new AbortController();
    const flight = { scope, startupRequestId, cacheVersion, cancel: () => controller.abort() };
    mlsInFlightRef.current = flight;
    const isCurrent = () => mlsInFlightRef.current === flight
      && mlsAuthenticatedRef.current && currentLocationIdRef.current === scope
      && initialDataFetchRequestRef.current === startupRequestId
      && mlsCacheVersionRef.current === cacheVersion
      && getClinicCacheScope(scope) === clinicScope
      && isSameAuthSession(session, auth.getSession());
    setMlsPageLoading(true);
    setMlsSyncError(null);
    setMlsSyncProgress(null);
    setMlsFinalizing(false);
    void dataCache.getOrLoad(key, () => loadMlsDirectoryPage(scope, mlsQuery, controller.signal), Infinity)
      .then((bundle) => {
        if (!isCurrent()) return;
        setMlsRecords(bundle.records);
        setMlsPayments(bundle.payments);
        setMlsAllocationPayments(bundle.allocationPayments);
        setMlsTotal(bundle.total);
        setMlsScope(scope);
      }).catch((error) => {
        if (isCurrent()) setMlsSyncError(error instanceof Error ? error.message : 'Could not load MLS. Please retry.');
      }).finally(() => {
        if (isCurrent()) setMlsPageLoading(false);
        if (mlsInFlightRef.current === flight) mlsInFlightRef.current = null;
      });
    // Navigation can reuse a completed page; scope/version checks reject stale publication.
  }, [currentView, currentLocationId, startupScope, initialSyncActive, isAuthenticated,
    leanStaffStartup, allowedViews, mlsCacheRevision, mlsQuery]);

  // Fetch only the selected screen's complete datasets. Financial screens wait
  // for the bundle; the Assistant can show its workspace early but cannot send
  // messages or actions until the complete bundle is published.
  useEffect(() => {
    // Start the workspace download alongside its data, rather than after all
    // historical reads finish. A preload failure is handled by React.lazy.
    if (isAuthenticated && currentView === 'ai-assistant' && canAccessView('ai-assistant')) {
      void loadAIAssistantView().catch(() => {});
    }
    if (!leanStaffStartup || !isAuthenticated || !currentLocationId || startupScope !== currentLocationId || initialSyncActive) return;
    if (!canAccessView(currentView) && currentView !== 'finance') return;
    const scope = currentLocationId;
    const view = currentView;
    const key = `${scope}:${view}`;
    // MLS has its own branch/session loader; navigation must not cancel its reads.
    if (view === 'material-cost') {
      setLoadedLazyView(key);
      return;
    }
    const requestId = ++lazyViewRequestRef.current;
    const startupRequestId = initialDataFetchRequestRef.current;
    const cacheVersion = navigationCacheVersionRef.current;
    const session = auth.getSession();
    const permissionKey = JSON.stringify([session?.role, session?.doctor_id,
      session?.location_id, [...allowedViews].sort()]);
    const clinicScope = getClinicCacheScope(scope);
    const restrictedScope = getSessionRestrictedLocationId(session);
    const requestedDashboardScope = dashboardLocationId || scope;
    const effectiveDashboardScope = !restrictedScope && requestedDashboardScope === ALL_BRANCHES_VALUE
      ? ALL_BRANCHES_VALUE
      : restrictedScope || (locations.some((location) => location.id === requestedDashboardScope)
        ? requestedDashboardScope : locations[0]?.id || requestedDashboardScope);
    const cacheKey = `navigation:${clinicScope}:${startupRequestId}:${cacheVersion}:${view}:${JSON.stringify([
      view === 'dashboard' ? dashboardLocationId : '',
      view === 'dashboard' ? effectiveDashboardScope : restrictedScope || scope,
      permissionKey, lazyViewRevision,
      view === 'dashboard' ? dashboardRange : null
    ])}`;
    let cancelled = false;
    const isCurrent = () => !cancelled && requestId === lazyViewRequestRef.current
      && startupRequestId === initialDataFetchRequestRef.current
      && cacheVersion === navigationCacheVersionRef.current
      && currentLocationIdRef.current === scope && getClinicCacheScope(scope) === clinicScope
      && JSON.stringify([auth.getSession()?.role, auth.getSession()?.doctor_id,
        auth.getSession()?.location_id, [...allowedViews].sort()]) === permissionKey;
    const cached = <T,>(loader: () => Promise<T>) => dataCache.getOrLoad(cacheKey, loader, Infinity);
    setLazyViewError(null);
    setLoadedLazyView('');
    const load = async () => {
      if (view === 'expenses') {
        // ExpensesView only shows treatment/medicine revenue for the current
        // month and charts expenses over six months. Load exactly that window,
        // not the clinic's complete history.
        const expenseRangeStart = new Date();
        expenseRangeStart.setDate(1);
        expenseRangeStart.setMonth(expenseRangeStart.getMonth() - 5);
        const expenseDateFrom = [
          expenseRangeStart.getFullYear(),
          String(expenseRangeStart.getMonth() + 1).padStart(2, '0'),
          String(expenseRangeStart.getDate()).padStart(2, '0')
        ].join('-');
        // The shared cache owns the flight, while the latest mounted effect owns publication.
        // Re-entry observes the same stages without allowing old branches/sessions to publish.
        if (expenseProgressRef.current?.key !== cacheKey) {
          expenseProgressRef.current = { key: cacheKey, stages: createExpenseLoadStages(), publish: () => {} };
        }
        const progress = expenseProgressRef.current;
        progress.publish = () => {
          if (isCurrent()) setExpenseLoadStages(progress.stages.map(stage => ({ ...stage })));
        };
        progress.publish();
        const [expenseData, sales, records] = await cached(() => {
          const stages = createExpenseLoadStages();
          progress.stages = stages;
          progress.publish();
          const track = async <T,>(index: number, read: Promise<T[]>): Promise<T[]> => {
            const rows = await read;
            stages[index].count = rows.length;
            if (progress.stages === stages) progress.publish();
            return rows;
          };
          return Promise.all([
            track(0, api.expenses.getAll(scope, { throwOnError: true })),
            track(1, api.medicines.getSales(scope, undefined, { throwOnError: true, dateFrom: expenseDateFrom })),
            track(2, api.treatments.getAllRecords(scope, { limit: null, dateFrom: expenseDateFrom, throwOnError: true }))
          ]);
        });
        if (!isCurrent()) return;
        setExpenses(expenseData);
        setMedicineSales(sales);
        setGlobalRecords(records);
        setGlobalRecordsReady(true);
      } else if (view === 'inventory' || view === 'finance') {
        if (view === 'finance' && selectedPatient) {
          handlePatientSelect(selectedPatient, { preserveDraft: true });
        }
        const [medicineData, topSelling] = await cached(() => Promise.all([
          api.medicines.getAll(scope, { throwOnError: true }),
          view === 'inventory' ? api.medicines.getTopSelling(scope, 10) : Promise.resolve([])
        ]));
        if (!isCurrent()) return;
        setMedicines(medicineData);
        if (view === 'inventory') setTopSellingMedicines(topSelling);
        setMedicinesReady(true);
      } else if (view === 'dashboard') {
        // Cache data, not a helper completion flag: filters can replace these arrays.
        const queryScope = effectiveDashboardScope === ALL_BRANCHES_VALUE ? undefined : effectiveDashboardScope;
        const dashboardRequestId = ++dashboardFetchRequestRef.current;
        setDashboardLoading(true);
        const [patients, appointments, records, expenses, payments] = await cached(() => Promise.all([
          api.patients.getCreatedInRange(queryScope, dashboardRange.dateFrom, dashboardRange.dateTo),
          api.appointments.getAll(queryScope, { ...dashboardRange, throwOnError: true }),
          api.treatments.getOverviewRecords(queryScope, dashboardRange),
          api.expenses.getAll(queryScope, { ...dashboardRange, throwOnError: true }),
          api.finance.getPayments(queryScope, { ...dashboardRange, includeCorrections: false, includeEnrichment: false })
        ]));
        if (!isCurrent() || dashboardRequestId !== dashboardFetchRequestRef.current) return;
        setDashboardPatients(patients);
        setDashboardAppointments(appointments);
        setDashboardRecords(records);
        setDashboardExpenses(expenses);
        setDashboardPayments(mergeLegacyPaymentRecords(payments, queryScope));
        setDashboardLocationId(effectiveDashboardScope);
        localStorage.setItem('dashboardLocationId', effectiveDashboardScope);
        setDashboardLoading(false);
      } else if (view === 'ai-assistant') {
        const queryScope = restrictedScope || scope;
        const [patients, appointments, doctors, types, records, medicines, expenses, sales, payments] = await cached(() => Promise.all([
          api.patients.getAll(undefined, { throwOnError: true }),
          api.appointments.getAll(queryScope, { throwOnError: true }),
          api.doctors.getAll(queryScope, { throwOnError: true }),
          api.treatments.getTypes(queryScope, { throwOnError: true }),
          api.treatments.getAllRecords(queryScope, { limit: null, throwOnError: true, commissionRequestConcurrency: 3 }),
          api.medicines.getAll(queryScope, { throwOnError: true }),
          api.expenses.getAll(queryScope, { throwOnError: true }),
          api.medicines.getSales(queryScope, undefined, { throwOnError: true }),
          api.finance.getPayments(queryScope, { commissionRequestConcurrency: 3 })
        ]));
        if (!isCurrent()) return;
        setAssistantPatients(patients);
        setAssistantAppointments(appointments);
        setAssistantDoctors(doctors);
        setAssistantTreatmentTypes(types);
        setAssistantRecords(records);
        setAssistantMedicines(medicines);
        setAssistantExpenses(expenses);
        setAssistantMedicineSales(sales);
        setAssistantPaymentRecords(mergeLegacyPaymentRecords(payments, queryScope));
      } else if (view === 'users') {
        if (!isAdmin || session?.role !== 'admin') return;
        const rows = await cached(() => api.users.getAll(scope));
        if (!isCurrent() || !auth.isAdmin()) return;
        setUsers(rows);
      } else if (view === 'patients') {
        const reusedPage = dataCache.get<Patient[]>(cacheKey) !== null;
        const page = await cached(() => api.patients.getPage(undefined, 0, PATIENTS_INITIAL_LOAD_SIZE));
        if (!isCurrent()) return;
        // Existing rows may include local edits or subsequent pages; do not overwrite them on re-entry.
        setPatients((previous) => isCurrent() ? (reusedPage
          ? mergePatientsById(previous, page)
          : mergePatientsById(page, previous)) : previous);
        // Refreshing the first patient page must not invalidate full history.
      } else if (view === 'doctors') {
        const rows = await cached(() => api.doctors.getAll(scope, { throwOnError: true }));
        if (!isCurrent()) return;
        setDoctors(rows);
      }
      if (cancelled || requestId !== lazyViewRequestRef.current) return;
      if (!cancelled && requestId === lazyViewRequestRef.current && isCurrent()) setLoadedLazyView(key);
    };
    void load().catch((err: any) => {
      if (!cancelled && requestId === lazyViewRequestRef.current && isCurrent()) {
        setLazyViewError(err?.message || 'Could not load this screen. Please retry.');
      }
    }).finally(() => {
      if (view === 'dashboard' && isCurrent()) setDashboardLoading(false);
    });
    // Cancel publication only: getOrLoad keeps the bundle flight available across tab switches.
    return () => { cancelled = true; };
  }, [currentView, currentLocationId, startupScope, initialSyncActive, isAuthenticated, leanStaffStartup,
    lazyViewRevision, allowedViews, dashboardLocationId, dashboardRange, isAdmin]);

  useEffect(() => {
    if (!leanStaffStartup || !isAuthenticated) return;
    const refreshVisibleReads = () => {
      if (document.visibilityState === 'hidden' || initialSyncActive) return;
      if (currentView === 'appointments' && appointmentPageError) setAppointmentPageRefreshKey((key) => key + 1);
      else if (currentView === 'patients' || currentView === 'doctors' || currentView === 'material-cost') {
        if (currentView === 'patients') setHistoryError(null);
        // MLS retry is explicit: focus/network flapping must not repeatedly
        // restart complete history downloads after a timeout or read failure.
        if (currentView === 'material-cost') {
          return;
        }
        if (lazyViewError) setLazyViewRevision((key) => key + 1);
      }
    };
    document.addEventListener('visibilitychange', refreshVisibleReads);
    window.addEventListener('online', refreshVisibleReads);
    return () => {
      document.removeEventListener('visibilitychange', refreshVisibleReads);
      window.removeEventListener('online', refreshVisibleReads);
    };
  }, [leanStaffStartup, isAuthenticated, currentView, initialSyncActive, mlsSyncError, lazyViewError, appointmentPageError]);

  const loadDirectoryHistory = async () => {
    const scope = currentLocationId;
    const startupRequestId = initialDataFetchRequestRef.current;
    if (!scope || !isAuthenticated || !leanStaffStartup || startupScope !== scope || initialSyncActive) return;
    if (historyInFlightRef.current?.scope === scope && historyInFlightRef.current.startupRequestId === startupRequestId) return;
    const requestId = ++historyRequestRef.current;
    const flight = { scope, startupRequestId };
    historyInFlightRef.current = flight;
    const isCurrent = () => requestId === historyRequestRef.current
      && startupRequestId === initialDataFetchRequestRef.current && currentLocationIdRef.current === scope;
    const reads: HistoryReadProgress[] = [
      { loaded: 0, total: null, done: false }, { loaded: 0, total: null, done: false }
    ];
    const report = (index: number, loaded: number, total: number | null) => {
      if (!isCurrent()) return;
      reads[index] = { loaded, total, done: false };
      setHistoryProgress(getHistorySyncPercentage(reads));
    };
    const finished = <T,>(index: number, value: T): T => {
      reads[index].done = true;
      const percentage = getHistorySyncPercentage(reads);
      if (isCurrent()) setHistoryProgress(percentage === null ? null : Math.min(99, percentage));
      return value;
    };
    setHistoryLoading(true);
    setHistoryError(null);
    setHistoryProgress(null);
    try {
      const results = await Promise.allSettled([
        api.treatments.getAllRecords(scope, { limit: null, throwOnError: true,
          includeCommissionEntries: false, onProgress: (loaded, total) => report(0, loaded, total)
        }).then((rows) => finished(0, rows)),
        api.appointments.getAll(scope, { throwOnError: true,
          onProgress: (loaded, total) => report(1, loaded, total)
        }).then((rows) => finished(1, rows))
      ]);
      if (!isCurrent()) return;
      const [records, allAppointments] = results;
      if (records.status === 'rejected') throw records.reason;
      if (allAppointments.status === 'rejected') throw allAppointments.reason;
      setDirectoryHistoryRecords(records.value);
      setDirectoryHistoryAppointments(allAppointments.value);
      setHistoryScope(scope);
      setHistoryProgress(100);
    } catch (err: any) {
      if (isCurrent()) {
        historyRequestRef.current += 1; // Ignore the other parallel read after a failure.
        setHistoryError(err?.message || 'Could not sync history. Please retry.');
        setHistoryLoading(false);
      }
    } finally {
      if (historyInFlightRef.current === flight) historyInFlightRef.current = null;
      if (isCurrent()) setHistoryLoading(false);
    }
  };

  // Advanced directory filters are an explicit opt-in. The visible patient page
  // uses bounded summaries, so startup and slow networks never wait for branch history.

  useEffect(() => {
    if (currentView !== 'finance') {
      treatmentHistoryRequestRef.current += 1;
      medicineHistoryRequestRef.current += 1;
      paymentHistoryRequestRef.current += 1;
    }
  }, [currentView]);

  useEffect(() => {
    if (!isAuthenticated || auth.isPatient() || allowedViews.length === 0) {
      return;
    }

    // Doctor can temporarily access Clinical Focus when opening a patient chart from appointments.
    if (isDoctor && currentView === 'finance') {
      return;
    }

    if (!canAccessView(currentView)) {
      const fallbackView = allowedViews.includes('dashboard' as ViewState) ? 'dashboard' as ViewState : allowedViews[0];
      setCurrentView(fallbackView);
    } else {
      // Persist the current view to localStorage
      localStorage.setItem('currentView', currentView);
    }
  }, [allowedViews, currentView, isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated || !currentLocationId) return;

    void processDueScheduledTasks();
    const interval = window.setInterval(() => {
      void processDueScheduledTasks();
    }, 30000);

    return () => window.clearInterval(interval);
  }, [isAuthenticated, currentLocationId, currency, locations]);

  const fetchMedicines = async (force = false) => {
    const requestId = ++medicinesFetchRequestRef.current;
    try {
      const locationId = currentLocationId;
      if (!locationId) {
        setMedicines([]);
        setTopSellingMedicines([]);
        return;
      }
      const inventoryKey = getClinicCacheKey('inventory', locationId);
      const topSellingKey = getClinicCacheKey('top-selling', locationId);
      if (force) {
        invalidateNavigationCache();
        dataCache.invalidate(inventoryKey);
        dataCache.invalidate(topSellingKey);
      }
      const [medData, topSellingData] = await Promise.all([
        dataCache.getOrLoad(inventoryKey, () => api.medicines.getAll(locationId, { throwOnError: leanStaffStartup }), 60_000),
        dataCache.getOrLoad(topSellingKey, () => api.medicines.getTopSelling(locationId, 10), 180_000)
      ]);
      if (requestId !== medicinesFetchRequestRef.current || currentLocationIdRef.current !== locationId) return;
      setMedicines(medData);
      setTopSellingMedicines(topSellingData);
    } catch (err: any) {
      console.warn('Error fetching medicines:', err);
      if (leanStaffStartup && requestId === medicinesFetchRequestRef.current) setLazyViewError(err?.message || 'Could not refresh medicines. Retry.');
    }
  };

  const fetchExpenses = async (force = false) => {
    const requestId = ++expensesFetchRequestRef.current;
    try {
      const locationId = currentLocationId;
      if (!locationId) {
        setExpenses([]);
        return;
      }
      const key = getClinicCacheKey('expenses', locationId);
      if (force) { invalidateNavigationCache(); dataCache.invalidate(key); }
      const expenseData = await dataCache.getOrLoad(key, () => api.expenses.getAll(locationId, { throwOnError: leanStaffStartup }), 60_000);
      if (requestId !== expensesFetchRequestRef.current || currentLocationIdRef.current !== locationId) return;
      setExpenses(expenseData);
    } catch (err: any) {
      console.warn('Error fetching expenses:', err);
      if (leanStaffStartup && requestId === expensesFetchRequestRef.current) setLazyViewError(err?.message || 'Could not refresh expenses. Retry.');
    }
  };

  const fetchMedicineSales = async (force = false) => {
    const requestId = ++medicineSalesFetchRequestRef.current;
    try {
      const locationId = currentLocationId;
      if (!locationId) {
        setMedicineSales([]);
        return;
      }
      const key = getClinicCacheKey('medicine-sales', locationId);
      if (force) { invalidateNavigationCache(); dataCache.invalidate(key); }
      const salesData = await dataCache.getOrLoad(key, () => api.medicines.getSales(locationId, undefined, { throwOnError: leanStaffStartup }), 60_000);
      if (requestId !== medicineSalesFetchRequestRef.current || currentLocationIdRef.current !== locationId) return;
      setMedicineSales(salesData);
    } catch (err: any) {
      console.warn('Error fetching medicine sales:', err);
      if (leanStaffStartup && requestId === medicineSalesFetchRequestRef.current) setLazyViewError(err?.message || 'Could not refresh medicine sales. Retry.');
    }
  };

  const handlePatientSelect = (patient: Patient, options: { preserveDraft?: boolean } = {}) => {
    appointmentPatientSelectionRef.current += 1;
    const requestId = ++treatmentHistoryRequestRef.current;
    const medicineRequestId = ++medicineHistoryRequestRef.current;
    const paymentRequestId = ++paymentHistoryRequestRef.current;
    const canViewPayments = auth.getSession()?.role !== 'doctor';
    setSelectedPatient(patient);
    if (!options.preserveDraft) {
      setLatestTreatmentBatch([]);
      setPaymentDraft({ treatments: [], amountTendered: 0, previousBalance: 0, currentTreatmentTotal: 0, serviceFeeAmount: 0, serviceFeeCategory: null, paymentMethod: 'UNKNOWN', splitPayment: false, allocations: [] });
      setSelectedDoctorId('');
      setSelectedTeeth([]);
    }
    setCurrentView('finance');
    setTreatmentHistory([]);
    setPatientTreatmentError(null);
    setPatientAppointments([]);
    setPatientAppointmentsLoading(leanStaffStartup);
    setPatientAppointmentsError(null);
    setPatientProfileLoading(leanStaffStartup);
    setPatientProfileError(null);
    setTreatmentHistoryLoading(true);
    setLoyaltyTransactions([]);
    setPatientFiles([]);
    setPatientMedicineSales([]);
    setPatientMedicineHistoryLoading(true);
    setPatientMedicineHistoryError(null);
    setPatientPaymentRecords([]);
    setPatientPaymentHistoryLoading(canViewPayments);
    setPatientPaymentHistoryError(null);

    const locationId = patient.location_id || currentLocationId;
    if (leanStaffStartup) {
      void api.patients.getById(patient.id)
        .then((freshPatient) => {
          if (requestId !== treatmentHistoryRequestRef.current) return;
          if (!freshPatient) throw new Error('Patient is no longer available.');
          const updated = { ...patient, ...freshPatient };
          setSelectedPatient(updated);
          setPatients((previous) => mergePatientsById(previous.map((row) => row.id === updated.id ? updated : row), [updated]));
          setPatientProfileLoading(false);
        })
        .catch((err: any) => {
          if (requestId !== treatmentHistoryRequestRef.current) return;
          setPatientProfileError(err?.message || 'Could not refresh patient details.');
          setPatientProfileLoading(false);
        });
    }
    // Clinical Focus does not render commission-ledger breakdowns. Skipping that
    // optional enrichment removes an extra database request from chart startup.
    void api.treatments.getHistory(patient.id, { includeCommissionEntries: false })
      .then((history) => {
        if (requestId !== treatmentHistoryRequestRef.current) return;
        setTreatmentHistory(history);
        setTreatmentHistoryLoading(false);
      })
      .catch((err: any) => {
        if (requestId !== treatmentHistoryRequestRef.current) return;
        console.warn('Error fetching treatment history:', err);
        setTreatmentHistory([]);
        setPatientTreatmentError(err?.message || 'Could not load treatment history. Reopen this patient to retry.');
        setTreatmentHistoryLoading(false);
      });

    void api.appointments.getAll(undefined, { patientId: patient.id, throwOnError: true })
      .then((rows) => {
        if (requestId !== treatmentHistoryRequestRef.current) return;
        setPatientAppointments(rows);
        setPatientAppointmentsLoading(false);
      })
      .catch((err: any) => {
        if (requestId !== treatmentHistoryRequestRef.current) return;
        setPatientAppointmentsError(err?.message || 'Could not load patient appointments. Reopen this patient to retry.');
        setPatientAppointmentsLoading(false);
      });

    void api.medicines.getSales(undefined, patient.id, { throwOnError: true })
      .then((patientSales) => {
        if (medicineRequestId !== medicineHistoryRequestRef.current) return;
        setPatientMedicineSales(patientSales);
        setPatientMedicineHistoryLoading(false);
      })
      .catch((err: any) => {
        if (medicineRequestId !== medicineHistoryRequestRef.current) return;
        console.warn('Error fetching patient medicine history:', err);
        setPatientMedicineHistoryLoading(false);
        setPatientMedicineHistoryError(err?.message || 'Check the connection and reopen this patient to try again.');
      });

    if (canViewPayments) {
      void api.finance.getPayments(undefined, { patientId: patient.id })
        .then((payments) => {
          if (paymentRequestId !== paymentHistoryRequestRef.current) return;
          setPatientPaymentRecords(leanStaffStartup ? mergeLegacyPaymentRecords(payments, locationId, patient.id) : payments);
          setPatientPaymentHistoryLoading(false);
        })
        .catch((err: any) => {
          if (paymentRequestId !== paymentHistoryRequestRef.current) return;
          console.warn('Error fetching patient payment history:', err);
          setPatientPaymentRecords([]);
          setPatientPaymentHistoryLoading(false);
          setPatientPaymentHistoryError(err?.message || 'Check the connection and reopen this patient to try again.');
        });
    }

    void api.loyalty.getTransactions(patient.id)
      .then((transactions) => {
        if (requestId !== treatmentHistoryRequestRef.current) return;
        setLoyaltyTransactions(transactions);
      })
      .catch((err: any) => {
        if (requestId !== treatmentHistoryRequestRef.current) return;
        console.warn('Error fetching loyalty transactions:', err);
        setLoyaltyTransactions([]);
      });

    void api.files.list(patient.id)
      .then((files) => {
        if (requestId !== treatmentHistoryRequestRef.current) return;
        setPatientFiles(files);
      })
      .catch((err: any) => {
        if (requestId !== treatmentHistoryRequestRef.current) return;
        console.warn('Error fetching patient files:', err);
        setPatientFiles([]);
      });
  };

  const fetchGlobalRecords = async (force = false) => {
    if (force) invalidateMlsMemory();
    const locationId = currentLocationId;
    const requestId = ++globalRecordsFetchRequestRef.current;
    const key = getClinicCacheKey('audit', locationId);
    if (force) dataCache.invalidate(key);
    try {
      const { records, payments, rescheduleLogs } = await dataCache.getOrLoad(key, async () => {
        const [nextRecords, nextPayments, nextRescheduleLogs] = await Promise.all([
          api.treatments.getAllRecords(locationId || undefined, { limit: null, throwOnError: true }),
          api.finance.getPayments(locationId || undefined),
          api.appointmentRescheduleLogs.getAll(locationId || undefined, { throwOnError: true })
        ]);
        return { records: nextRecords, payments: nextPayments, rescheduleLogs: nextRescheduleLogs };
      }, 30_000);
      if (requestId !== globalRecordsFetchRequestRef.current || currentLocationIdRef.current !== locationId) return;
      const session = auth.getSession();
      if (session?.role === 'doctor' && session.doctor_id) {
        setGlobalRecords(records.filter((record) => record.doctor_id === session.doctor_id));
        setPaymentRecords([]);
        setAppointmentRescheduleLogs([]);
      } else {
        setGlobalRecords(records);
        setPaymentRecords(mergeLegacyPaymentRecords(payments, locationId || undefined));
        setAppointmentRescheduleLogs(rescheduleLogs);
      }
    } catch (err: any) {
      console.error(err);
      if (leanStaffStartup && requestId === globalRecordsFetchRequestRef.current) setLazyViewError(err?.message || 'Could not refresh records. Retry.');
    }
  };

  // MLS saves mutate the selected payment and its related commission ledger.
  // Refresh both treatment and payment rows for that patient so the MLS table
  // receives the new typed totals immediately without a clinic-wide reload.
  const refreshGlobalRecordsForPatient = async (patientId?: string | null) => {
    invalidateMlsMemory();
    if (!patientId) {
      await fetchGlobalRecords(true);
      return;
    }
    const locationId = currentLocationId;
    try {
      const [records, payments] = await Promise.all([
        api.treatments.getAllRecords(locationId || undefined, {
          limit: null,
          patientId
        }),
        api.finance.getPayments(locationId || undefined, { patientId })
      ]);
      const session = auth.getSession();
      const scopedRecords = session?.role === 'doctor' && session.doctor_id
        ? records.filter((record) => record.doctor_id === session.doctor_id)
        : records;
      if (currentLocationIdRef.current !== locationId) return;
      setGlobalRecords((prev) => [...prev.filter((record) => record.patient_id !== patientId), ...scopedRecords].sort((a, b) => (
        String(b.date || '').localeCompare(String(a.date || '')) || String(a.id || '').localeCompare(String(b.id || ''))
      )));
      if (session?.role !== 'doctor') {
        const refreshedPayments = mergeLegacyPaymentRecords(payments, locationId || undefined, patientId);
        setPaymentRecords((prev) => [
          ...prev.filter((payment) => payment.patientId !== patientId),
          ...refreshedPayments
        ].sort((a, b) => (b.createdAt || b.date).localeCompare(a.createdAt || a.date)));
      }
    } catch (err) {
      console.error('Patient-scoped record refresh failed; falling back to a full reload.', err);
      await fetchGlobalRecords(true);
    }
  };

  const refreshMlsAfterCostSave = async (_patientId?: string | null) => {
    // Reload only the selected range and its patient allocation context.
    invalidateMaterialCostCaches(currentLocationId);
  };

  const refreshDatabaseMlsAfterCostSave = async (_patientId?: string | null) => {
    // Re-query only the current filtered page, including updated commission/cost
    // enrichment. Never turn a cost save into a branch-wide history download.
    invalidateMaterialCostCaches(currentLocationId);
  };

  const handlePaymentCorrected = async (updatedPayment: PaymentRecord) => {
    const updatedPatientBalance = updatedPayment.patientCurrentBalance ?? updatedPayment.remainingBalance;
    const applyPaymentUpdate = (items: PaymentRecord[]) => {
      const nextItems = items.some((item) => item.id === updatedPayment.id)
        ? items.map((item) => (item.id === updatedPayment.id ? updatedPayment : item))
        : [updatedPayment, ...items];

      return nextItems.sort((a, b) => (b.createdAt || b.date).localeCompare(a.createdAt || a.date));
    };

    setPaymentRecords((prev) => applyPaymentUpdate(prev));
    setPatientPaymentRecords((prev) => applyPaymentUpdate(prev));
    setAuditPayments((prev) => applyPaymentUpdate(prev));
    setDashboardPayments((prev) => applyPaymentUpdate(prev));
    setAssistantPaymentRecords((prev) => applyPaymentUpdate(prev));
    setPatients((prev) => prev.map((patient) => (
      patient.id === updatedPayment.patientId
        ? { ...patient, balance: updatedPatientBalance }
        : patient
    )));
    setDashboardPatients((prev) => prev.map((patient) => (
      patient.id === updatedPayment.patientId
        ? { ...patient, balance: updatedPatientBalance }
        : patient
    )));

    if (selectedPatient?.id === updatedPayment.patientId) {
      setSelectedPatient({ ...selectedPatient, balance: updatedPatientBalance });
    }

    invalidateMaterialCostCaches();
    setAuditRefreshKey((key) => key + 1);
    await fetchGlobalRecords(true);
  };

  const handlePaymentVoided = async ({ paymentId, patientId, newBalance }: { paymentId: string; patientId: string; newBalance: number }) => {
    const removePayment = (items: PaymentRecord[]) => items.filter((payment) => payment.id !== paymentId);
    setPaymentRecords(removePayment);
    setPatientPaymentRecords(removePayment);
    setAuditPayments(removePayment);
    setDashboardPayments(removePayment);
    setAssistantPaymentRecords(removePayment);
    setPatients((prev) => prev.map((patient) => patient.id === patientId ? { ...patient, balance: newBalance } : patient));
    setDashboardPatients((prev) => prev.map((patient) => patient.id === patientId ? { ...patient, balance: newBalance } : patient));
    setSelectedPatient((prev) => prev?.id === patientId ? { ...prev, balance: newBalance } : prev);
    invalidateMaterialCostCaches();
    setAuditRefreshKey((key) => key + 1);
    await fetchGlobalRecords(true);
  };

  const checkDuplicatePatientDraft = async (params: {
    phone?: string | null;
    age?: number | string | null;
    name?: string | null;
  }) => {
    const phoneDigits = normalizePhoneDigits(params.phone);
    const parsedAge = typeof params.age === 'number'
      ? params.age
      : Number.parseInt(String(params.age || ''), 10);

    if (!phoneDigits || !Number.isFinite(parsedAge)) {
      return null;
    }

    const result = await api.patients.checkDuplicate({
      name: params.name || undefined,
      phone: params.phone || undefined,
      age: parsedAge
    });

    return result.isDuplicate ? result.match : null;
  };

  const validateNewPatientDuplicate = async () => {
    try {
      const match = await checkDuplicatePatientDraft({
        name: newPatientData.name,
        phone: newPatientData.phone,
        age: newPatientData.age
      });
      setPatientDuplicateWarning(
        match
          ? `Duplicate patient found: ${match.name} (${match.phone || 'no phone'}, age ${match.age ?? '-'})`
          : null
      );
      return match;
    } catch (error) {
      console.warn('Patient duplicate pre-check failed:', error);
      return null;
    }
  };

  const validateAppointmentLeadDuplicate = async () => {
    try {
      const match = await checkDuplicatePatientDraft({
        name: newAppointmentData.guest_name,
        phone: newAppointmentData.guest_phone,
        age: newAppointmentData.guest_age
      });
      setAppointmentDuplicateWarning(
        match
          ? `Existing patient found: ${match.name} (${match.phone || 'no phone'}, age ${match.age ?? '-'})`
          : null
      );
      return match;
    } catch (error) {
      console.warn('Appointment duplicate pre-check failed:', error);
      return null;
    }
  };

  const handleCreatePatient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    // Validate branch selection
    if (!newPatientData.location_id) {
      alert('Please select a branch/location for this patient.');
      return;
    }

    setIsSubmitting(true);
    try {
      console.log('Creating patient with location_id:', newPatientData.location_id);
      const duplicateMatch = await checkDuplicatePatientDraft({
        name: newPatientData.name,
        phone: newPatientData.phone,
        age: newPatientData.age
      });
      if (duplicateMatch) {
        const duplicateMessage = `Duplicate patient found: ${duplicateMatch.name} (${duplicateMatch.phone || 'no phone'}, age ${duplicateMatch.age ?? '-'})`;
        setPatientDuplicateWarning(duplicateMessage);
        throw new Error(duplicateMessage);
      }
      const patientInput = {
        ...newPatientData,
        location_id: newPatientData.location_id,
        balance: 0,
        ...(showPatientCreationDate ? { created_at: patientCreationDate } : {})
      } as Parameters<typeof api.patients.create>[0];
      const createdPatient = await api.patients.create(patientInput);
      if (convertingLeadAppointment) {
        await api.appointments.update(convertingLeadAppointment.id, {
          patient_id: createdPatient.id,
          converted_patient_id: createdPatient.id
        });
      }
      setShowPatientModal(false);
      await fetchInitialData(currentLocationId || undefined);
      setNewPatientData({
        name: '',
        email: '',
        phone: '',
        medicalHistory: '',
        password: '',
        age: undefined,
        address: '',
        city: '',
        township: '',
        patient_type: activePatientTypeOptions[0] || DEFAULT_PATIENT_TYPE_NAME,
        location_id: ''
      });
      setPatientDuplicateWarning(null);
      setShowPatientCreationDate(false);
      setPatientCreationDate(toLocalDateInputValue());
      setConvertingLeadAppointment(null);
      const createdBranch = locations.find((loc) => loc.id === createdPatient.location_id);
      const viewingDifferentBranch = !!createdPatient.location_id && !!currentLocationId && createdPatient.location_id !== currentLocationId;
      const baseSuccessMessage = 'Patient registered successfully. Service fees will be handled during payment collection based on the fee settings.';
      const branchHint = viewingDifferentBranch
        ? ` Saved to ${createdBranch?.name || 'another branch'}. Switch branch in Settings to view it.`
        : '';
      setToast({
        message: `${baseSuccessMessage}${branchHint}`,
        type: 'success',
        show: true
      });
    } catch (err: any) {
      console.error('Patient creation error:', err);
      const message = isDuplicatePatientValidationError(err)
        ? err.message
        : err.message;
      alert(`Error creating patient: ${message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeletePatient = async (id: string) => {
    try {
      await api.patients.delete(id);
      if (selectedPatient?.id === id) {
        handleClosePatient();
      }
      await fetchInitialData();
    } catch (err: any) {
      throw err;
    }
  };

  const closeReceiptViewer = () => {
    receiptDoctorSourceRequestRef.current += 1;
    setShowReceipt(false);
    setReceiptViewerPatient(null);
    setActivePaymentReceiptSnapshot(null);
    setReceiptViewerIdentity(null);
    setSelectedTreatmentsForReceipt([]);
    setSelectedMedicineSalesForReceipt([]);
    setReceiptDoctorSourceTreatments([]);
    setReceiptDoctorSourceAppointments([]);
  };

  const buildReceiptClinicContext = (identity: BranchReceiptIdentity) => ({
    appName,
    receiptHeaderTitle: identity.headerTitle,
    receiptInfo: { email: identity.email, phone: identity.phone },
    locationId: identity.locationId,
    branchName: identity.branchName,
    address: identity.address,
    currency
  });

  const resolvePaymentReceiptSnapshotForViewer = async (
    payment: PaymentRecord
  ): Promise<{
    snapshot: PaymentReceiptSnapshot;
    sourceTreatments: ClinicalRecord[];
    sourceAppointments: Appointment[];
  }> => {
    const baseSnapshot = payment.receiptSnapshot
      ? payment.receiptSnapshot
      : buildLegacyPaymentReceiptSnapshot(
          payment,
          buildReceiptClinicContext(await getReceiptIdentityForLocation(payment.location_id || ''))
        );

    const needsHydration = paymentReceiptSnapshotNeedsTreatmentHydration(baseSnapshot);
    const getSnapshotLines = (snapshot: PaymentReceiptSnapshot) => [
      ...(snapshot.treatments || []),
      ...(snapshot.previousTreatments || [])
    ];
    const hasMissingSnapshotDoctor = (snapshot: PaymentReceiptSnapshot) =>
      getSnapshotLines(snapshot).some((treatment) => !treatment.doctorName);

    const useLoadedSelectedPatientTreatments =
      selectedPatient?.id === payment.patientId && !treatmentHistoryLoading && !patientTreatmentError;
    const useLoadedSelectedPatientPayments =
      selectedPatient?.id === payment.patientId && !patientPaymentHistoryLoading && !patientPaymentHistoryError;

    let resolvedTreatments: ClinicalRecord[] = [];
    let resolvedSnapshot = baseSnapshot;

    if (needsHydration) {
      const [loadedTreatments, resolvedPayments] = await Promise.all([
        useLoadedSelectedPatientTreatments
          ? Promise.resolve(treatmentHistory)
          : api.treatments.getHistory(payment.patientId, { includeCommissionEntries: false })
              .catch((error) => {
                console.warn('Treatment history could not be loaded for receipt reprint:', error);
                return [] as ClinicalRecord[];
              }),
        useLoadedSelectedPatientPayments
          ? Promise.resolve(patientPaymentRecords)
          : api.finance.getPayments(undefined, { patientId: payment.patientId, includeCorrections: false, includeEnrichment: false })
              .catch((error) => {
                console.warn('Payment history could not be loaded for receipt reprint:', error);
                return [] as PaymentRecord[];
              })
      ]);
      resolvedTreatments = loadedTreatments;
      resolvedSnapshot = hydratePaymentReceiptSnapshotTreatments({
        snapshot: baseSnapshot,
        payment,
        treatments: resolvedTreatments,
        payments: resolvedPayments
      });
    } else if (hasMissingSnapshotDoctor(baseSnapshot)) {
      resolvedTreatments = useLoadedSelectedPatientTreatments
        ? treatmentHistory
        : await api.treatments.getHistory(payment.patientId, { includeCommissionEntries: false })
            .catch((error) => {
              console.warn('Receipt treating doctor could not be resolved:', error);
              return [] as ClinicalRecord[];
            });
    }

    let sourceAppointments: Appointment[] = [];
    if (hasMissingSnapshotDoctor(resolvedSnapshot)) {
      const lookupAfterTreatments = buildTreatmentDoctorLookup(
        [
          ...resolvedTreatments,
          ...getSnapshotLines(resolvedSnapshot).map((line) => ({
            id: line.id,
            patient_id: payment.patientId,
            date: line.date,
            doctor_id: line.doctorId || undefined,
            doctor_name: line.doctorName || undefined
          }))
        ],
        [
          ...appointments,
          ...appointmentPageAppointments,
          ...dashboardAppointments,
          ...assistantAppointments,
          ...auditAppointments
        ].filter((appointment) => appointment?.patient_id === payment.patientId),
        doctors
      );
      const stillMissingDoctor = getSnapshotLines(resolvedSnapshot).some(
        (line) => !line.doctorName && !lookupAfterTreatments[String(line.id)]
      );
      if (stillMissingDoctor) {
        sourceAppointments = await api.appointments
          .getAll(undefined, { patientId: payment.patientId })
          .catch((error) => {
            console.warn('Patient appointments could not be loaded for receipt reprint:', error);
            return [] as Appointment[];
          });
      }
    }

    return {
      snapshot: resolvedSnapshot,
      sourceTreatments: resolvedTreatments,
      sourceAppointments
    };
  };

  const handleOpenStoredPaymentReceipt = async (payment: PaymentRecord) => {
    const doctorRequestId = receiptDoctorSourceRequestRef.current + 1;
    receiptDoctorSourceRequestRef.current = doctorRequestId;

    let snapshot: PaymentReceiptSnapshot;
    let sourceTreatments: ClinicalRecord[] = [];
    let sourceAppointments: Appointment[] = [];
    try {
      const resolved = await resolvePaymentReceiptSnapshotForViewer(payment);
      snapshot = resolved.snapshot;
      sourceTreatments = resolved.sourceTreatments;
      sourceAppointments = resolved.sourceAppointments;
    } catch (error: any) {
      setToast({ message: error?.message || 'Receipt identity could not be loaded.', type: 'error', show: true });
      return;
    }
    if (receiptDoctorSourceRequestRef.current !== doctorRequestId) return;

    const matchedPatient = patients.find((patient) => patient.id === payment.patientId);

    setReceiptViewerPatient(
      matchedPatient || {
        id: payment.patientId,
        patient_unique_id: snapshot.patient.patientUniqueId || '',
        location_id: payment.location_id || '',
        name: snapshot.patient.name || payment.patient_name || 'Unknown Patient',
        email: snapshot.patient.email || '',
        phone: snapshot.patient.phone || '',
        balance: payment.remainingBalance,
        loyalty_points: 0
      }
    );
    setActivePaymentReceiptSnapshot(snapshot);
    setReceiptViewerIdentity(null);
    setSelectedTreatmentsForReceipt([]);
    setSelectedMedicineSalesForReceipt([]);
    setLastPaymentAmount(payment.amount);
    setLastPaymentRecord(payment);
    setReceiptDoctorSourceTreatments(sourceTreatments);
    setReceiptDoctorSourceAppointments(sourceAppointments);
    setShowReceipt(true);
  };

  const openPaymentModalWithCategory = (category: 'NEW' | 'RETURNING' | null, explicitServiceFeeAmount?: number) => {
    const today = toLocalISODate(new Date());
    const currentBatchForPatient = selectedPatient
      ? getUncapturedCurrentTreatmentsForPayment({
          patientId: selectedPatient.id,
          paymentDate: today,
          patientBalance: Number(selectedPatient.balance || 0),
          locationId: currentLocationId,
          latestTreatmentBatch,
          treatments: treatmentHistory,
          payments: leanStaffStartup ? patientPaymentRecords : paymentRecords
        })
      : [];
    const currentTreatmentTotal = currentBatchForPatient.reduce(
      (sum, record) => sum + Math.max(0, Number(record.cost || 0)),
      0
    );
    const serviceFeeAmount = explicitServiceFeeAmount !== undefined
      ? Math.max(0, explicitServiceFeeAmount)
      : category === 'NEW'
        ? Math.max(0, clinicalFeeNewPatientAmount)
        : category === 'RETURNING'
          ? Math.max(0, clinicalFeeReturningPatientAmount)
          : 0;
    const previousBalance = Math.max(
      0,
      Math.max(0, Number(selectedPatient?.balance || 0)) - currentTreatmentTotal
    );

    setPaymentDraft({
      treatments: currentBatchForPatient,
      amountTendered: Math.max(0, Number(selectedPatient?.balance || 0)) + serviceFeeAmount,
      previousBalance,
      currentTreatmentTotal,
      serviceFeeAmount,
      serviceFeeCategory: category,
      paymentMethod: 'UNKNOWN',
      splitPayment: false,
      allocations: []
    });
    paymentSubmitInFlightRef.current = false;
    paymentSubmissionKeyRef.current = createPaymentSubmissionKey();
    setShowPaymentModal(true);
  };

  const resolvePaymentServiceFeePreview = (): PaymentServiceFeePreview => {
    const shouldApplyServiceFee = clinicalFeeEnabled
      && (clinicalFeeNewPatientAmount > 0 || clinicalFeeReturningPatientAmount > 0);

    if (!shouldApplyServiceFee || !selectedPatient?.id) {
      return null;
    }

    const today = toLocalISODate(new Date());
    if (hasRecordedServiceFeeForVisit(leanStaffStartup ? patientPaymentRecords : paymentRecords, selectedPatient.id, today)) {
      return null;
    }

    const hasPreviousCompletedAppointment = (leanStaffStartup ? patientAppointments : appointments).some((appointment) => {
      const patientId = (appointment.patient_id || '').trim();
      return (
        patientId === selectedPatient.id &&
        appointment.status === 'Completed' &&
        typeof appointment.date === 'string' &&
        appointment.date < today
      );
    });
    const hasPreviousTreatment = (leanStaffStartup ? treatmentHistory : [...treatmentHistory, ...globalRecords]).some((record) => {
      return (
        record.patient_id === selectedPatient.id &&
        typeof record.date === 'string' &&
        record.date < today
      );
    });
    const category: 'NEW' | 'RETURNING' = hasPreviousCompletedAppointment || hasPreviousTreatment ? 'RETURNING' : 'NEW';
    const feeAmount = category === 'RETURNING'
      ? Math.max(0, clinicalFeeReturningPatientAmount)
      : Math.max(0, clinicalFeeNewPatientAmount);

    if (feeAmount <= 0) {
      return null;
    }

    return { category, feeAmount };
  };

  const patientPaymentNotReady = () => leanStaffStartup && (
    patientProfileLoading || patientProfileError || treatmentHistoryLoading || patientPaymentHistoryLoading ||
    patientMedicineHistoryLoading || patientAppointmentsLoading || patientTreatmentError ||
    patientPaymentHistoryError || patientMedicineHistoryError || patientAppointmentsError
  );

  const handleOpenPaymentModal = (_treatments: ClinicalRecord[]) => {
    if (patientPaymentNotReady()) {
      setToast({ message: 'Please wait for patient history to load. If loading failed, reopen the patient to retry before taking payment.', type: 'error', show: true });
      return;
    }
    const preview = resolvePaymentServiceFeePreview();

    if (preview) {
      setPaymentServiceFeePreview(preview);
      setShowPaymentCategoryModal(true);
      return;
    }

    openPaymentModalWithCategory(null);
  };

  const handleOpenServiceFeePayment = () => {
    if (!selectedPatient) return;
    if (patientPaymentNotReady()) {
      setToast({ message: 'Patient history must finish loading before payment. Reopen the patient if loading failed.', type: 'error', show: true });
      return;
    }

    if (Math.max(0, Number(selectedPatient.balance || 0)) > 0) {
      handleOpenPaymentModal(treatmentHistory);
      return;
    }

    const preview = resolvePaymentServiceFeePreview();
    if (!preview) {
      alert('Patient service fee is not enabled or the configured fee amount is 0. Please update the Patient Service Fee settings first.');
      return;
    }

    setPaymentServiceFeePreview(preview);
    setShowPaymentCategoryModal(true);
  };

  const resetAppointmentForm = () => {
    appointmentPatientSelectionRef.current += 1;
    setAppointmentPatientMode('registered');
    setNewAppointmentData({
      date: '',
      time: '',
      type: appointmentTypeOptions[0] || '',
      status: 'Scheduled',
      patient_id: '',
      doctor_id: '',
      guest_name: '',
      guest_phone: '',
      guest_email: '',
      guest_age: '',
      guest_address: '',
      guest_password: '',
      guest_source: '',
      guest_notes: '',
      location_id: currentLocationId || ''
    });
    setDoctorSearchQuery('');
    setShowDoctorDropdown(false);
    setAppointmentClinicalFocus('');
    setAppointmentGeneralNotes('');
    setAppointmentRescheduleReasonPreset('Patient did not arrive');
    setAppointmentRescheduleReasonCustom('');
    setAppointmentDuplicateWarning(null);
  };

  const createEmptyDoctorCommissionRow = (): DoctorTreatmentCommission => ({
    treatment_id: '',
    commission_rate: 0,
    fixed_amount: null
  });

  const resetDoctorCommissionEditor = () => {
    setPendingDoctorCommissionType(null);
    setDoctorCommissionRows([]);
    setDoctorCategoryRows([]);
    setDoctorServiceCategories([]);
    setDoctorCategoriesLoading(false);
    setDoctorCommissionAdvancedOpen(false);
    setDoctorCommissionLoading(false);
    setDoctorCommissionLoadError('');
    setDoctorCategoryLoadError('');
    setIsLoggingOut(false);
  };

  useEffect(() => {
    if (!showDoctorModal) {
      resetDoctorCommissionEditor();
      return;
    }

    if (!editingDoctor?.id) {
      setDoctorCommissionRows([]);
      setDoctorCategoryRows([]);
      setDoctorCommissionLoading(false);
      setDoctorCommissionLoadError('');
      return;
    }

    let cancelled = false;

    const loadDoctorCommissions = async () => {
      setDoctorCommissionLoading(true);
      setDoctorCommissionLoadError('');
      try {
        const [rows, categories] = await Promise.all([
          api.doctorTreatmentCommissions.getByDoctor(editingDoctor.id),
          api.doctorCategoryCommissions.getByDoctor(editingDoctor.id)
        ]);
        if (!cancelled) {
          setDoctorCommissionRows(rows);
          setDoctorCategoryRows(categories);
          setDoctorCommissionAdvancedOpen(rows.length > 0 || categories.length > 0);
        }
      } catch (err: any) {
        if (!cancelled) {
          const message = err.message || 'Failed to load doctor treatment commissions.';
          setDoctorCommissionLoadError(message);
          alert(message);
        }
      } finally {
        if (!cancelled) {
          setDoctorCommissionLoading(false);
        }
      }
    };

    void loadDoctorCommissions();

    return () => {
      cancelled = true;
    };
  }, [showDoctorModal, editingDoctor?.id]);

  useEffect(() => {
    if (!showDoctorModal) return;
    const assignedLocations = (newDoctorData.location_ids || [newDoctorData.location_id].filter(Boolean)).filter(Boolean);
    if (!assignedLocations.length) {
      setDoctorServiceCategories([]);
      setDoctorCategoriesLoading(false);
      return;
    }
    let cancelled = false;
    setDoctorCategoriesLoading(true);
    api.treatments.getCategoryServicesForLocations(assignedLocations)
      .then(rows => { if (!cancelled) {
        setDoctorServiceCategories(rows);
        setDoctorCategoryLoadError('');
      } })
      .catch(error => { if (!cancelled) setDoctorCategoryLoadError(error.message || 'Unable to load specialty categories.'); })
      .finally(() => { if (!cancelled) setDoctorCategoriesLoading(false); });
    return () => { cancelled = true; };
  }, [showDoctorModal, (newDoctorData.location_ids || []).join(','), newDoctorData.location_id]);

  const handleCreateAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    const targetLocationId = (newAppointmentData.location_id || '').trim() || currentLocationId;
    if (!targetLocationId) {
      alert('Please select a branch/location for this appointment.');
      return;
    }
    setIsSubmitting(true);
    try {
      const compiledNotes = buildAppointmentClinicalFocusNotes({
        clinicalFocus: appointmentClinicalFocus,
        notes: appointmentGeneralNotes
      });
      let resolvedPatientId = appointmentPatientMode === 'registered' ? (newAppointmentData.patient_id || '').trim() : '';
      let guestName = appointmentPatientMode === 'lead' ? (newAppointmentData.guest_name || '').trim() : '';
      let guestPhone = appointmentPatientMode === 'lead' ? (newAppointmentData.guest_phone || '').trim() : '';
      const guestEmail = appointmentPatientMode === 'lead' ? (newAppointmentData.guest_email || '').trim() : '';
      const guestAge = appointmentPatientMode === 'lead' ? (newAppointmentData.guest_age || '').trim() : '';
      const guestAddress = appointmentPatientMode === 'lead' ? (newAppointmentData.guest_address || '').trim() : '';
      const guestPassword = appointmentPatientMode === 'lead' ? (newAppointmentData.guest_password || '').trim() : '';
      const guestSource = appointmentPatientMode === 'lead' ? (newAppointmentData.guest_source || '').trim() : '';
      const guestNotes = appointmentPatientMode === 'lead' ? (newAppointmentData.guest_notes || '').trim() : '';

      if (!editingAppointment && appointmentPatientMode === 'lead') {
        if (!guestName || !guestPhone) {
          throw new Error('Please enter the new patient name and phone number.');
        }
        const duplicateMatch = await checkDuplicatePatientDraft({
          name: guestName,
          phone: guestPhone,
          age: guestAge
        });
        if (duplicateMatch) {
          const duplicateMessage = `Duplicate patient found: ${duplicateMatch.name} (${duplicateMatch.phone || 'no phone'}, age ${duplicateMatch.age ?? '-'})`;
          setAppointmentDuplicateWarning(duplicateMessage);
          throw new Error(`${duplicateMessage}. Please choose the registered patient instead.`);
        }

        const createdPatient = await api.patients.create({
          name: guestName,
          email: guestEmail || undefined,
          phone: guestPhone,
          password: guestPassword || undefined,
          age: guestAge ? parseInt(guestAge, 10) : undefined,
          address: guestAddress || undefined,
          medicalHistory: guestNotes || undefined,
          patient_type: mapLeadSourceToPatientType(guestSource, activePatientTypeOptions),
          location_id: targetLocationId,
          balance: 0
        });
        resolvedPatientId = createdPatient.id;

        guestName = '';
        guestPhone = '';
      }

      const payload: Partial<Appointment> = {
        date: newAppointmentData.date,
        time: newAppointmentData.time,
        type: newAppointmentData.type,
        status: newAppointmentData.status,
        patient_id: resolvedPatientId || null,
        guest_name: appointmentPatientMode === 'lead' && !resolvedPatientId ? guestName : null,
        guest_phone: appointmentPatientMode === 'lead' && !resolvedPatientId ? guestPhone : null,
        guest_source: appointmentPatientMode === 'lead' && !resolvedPatientId ? guestSource : null,
        guest_notes: appointmentPatientMode === 'lead' && !resolvedPatientId ? guestNotes : null,
        doctor_id: (newAppointmentData.doctor_id || '').trim() || undefined,
        location_id: targetLocationId,
        notes: compiledNotes,
        converted_patient_id: newAppointmentData.converted_patient_id || null
      };
      if (editingAppointment) {
        const isDateRescheduled = editingAppointment.date !== payload.date;
        const rescheduleReason = getAppointmentRescheduleReason();
        if (isDateRescheduled && !rescheduleReason) {
          throw new Error('Please provide a reschedule reason before updating the appointment date.');
        }

        await api.appointments.update(
          editingAppointment.id,
          payload,
          isDateRescheduled
            ? {
                rescheduleAudit: {
                  reason: rescheduleReason,
                  adminUserId: auth.getSession()?.userId || null,
                  adminName: currentUser || auth.getSession()?.username || null
                }
              }
            : undefined
        );
      } else {
        payload.created_by_user_id = auth.getSession()?.userId || null;
        payload.created_by_user_name = currentUser || auth.getSession()?.username || null;
        await api.appointments.create(payload);
      }
      setShowAppointmentModal(false);
      await fetchInitialData(currentLocationId || undefined);
      setAppointmentPageRefreshKey((key) => key + 1);
      const targetBranch = locations.find((loc) => loc.id === targetLocationId);
      const viewingDifferentBranch = !!currentLocationId && targetLocationId !== currentLocationId;
      const branchHint = viewingDifferentBranch
        ? ` Saved to ${targetBranch?.name || 'another branch'}. Switch branch in Settings to view it.`
        : '';
      setToast({
        message: editingAppointment ? `Appointment updated successfully.${branchHint}` : `Appointment created successfully.${branchHint}`,
        type: 'success',
        show: true
      });
      setEditingAppointment(null);
      resetAppointmentForm();
    } catch (err: any) {
      alert(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCreateAppointmentFromClinical = async (data: Partial<Appointment>) => {
    if (!data?.patient_id) {
      throw new Error('Please select a patient before scheduling an appointment.');
    }
    if (!data?.date || !data?.time) {
      throw new Error('Appointment date and time are required.');
    }
    if (!data?.type) {
      throw new Error('Please select a treatment type.');
    }
    if (!currentLocationId) {
      throw new Error('Select a branch before creating appointments.');
    }

    await api.appointments.create({
      ...data,
      location_id: currentLocationId,
      status: 'Scheduled',
      created_by_user_id: auth.getSession()?.userId || null,
      created_by_user_name: currentUser || auth.getSession()?.username || null
    });

    await fetchInitialData();
  };

  const handleDoctorChange = (doctorId: string) => {
    appointmentPatientSelectionRef.current += 1;
    const selectedDoctor = doctors.find((doctor) => doctor.id === doctorId);
    setNewAppointmentData({ ...newAppointmentData, doctor_id: doctorId || undefined });
    setDoctorSearchQuery(selectedDoctor ? selectedDoctor.name : '');
  };

  const handleAppointmentPatientChange = (patientId: string) => {
    const selectionId = ++appointmentPatientSelectionRef.current;
    const trimmedPatientId = patientId.trim();
    const preferredDoctorId = trimmedPatientId ? recentDoctorByPatientId.get(trimmedPatientId) || '' : '';
    const selectedDoctor = doctors.find((doctor) => doctor.id === preferredDoctorId);

    setNewAppointmentData({
      ...newAppointmentData,
      patient_id: trimmedPatientId,
      doctor_id: preferredDoctorId || undefined
    });
    setDoctorSearchQuery(selectedDoctor ? selectedDoctor.name : '');
    if (leanStaffStartup && trimmedPatientId) {
      const scope = currentLocationId;
      void api.appointments.getAll(scope, { patientId: trimmedPatientId, throwOnError: true })
        .then((rows) => {
          if (selectionId !== appointmentPatientSelectionRef.current || scope !== currentLocationIdRef.current) return;
          const ordered = rows.filter((row) => row.status !== 'Cancelled' && row.doctor_id)
            .sort((a, b) => `${b.date}T${b.time || '00:00'}`.localeCompare(`${a.date}T${a.time || '00:00'}`));
          const preferred = ordered.find((row) => row.status === 'Completed') || ordered[0];
          const doctor = doctors.find((row) => row.id === preferred?.doctor_id);
          setNewAppointmentData((previous) => previous.patient_id === trimmedPatientId ? { ...previous, doctor_id: doctor?.id } : previous);
          setDoctorSearchQuery(doctor?.name || '');
        }).catch(() => {
          if (selectionId === appointmentPatientSelectionRef.current) setToast({ message: 'Could not look up the previous doctor. Please select the doctor yourself.', type: 'error', show: true });
        });
    }
  };

  const handleDateChange = (date: string) => {
    setNewAppointmentData({ ...newAppointmentData, date });
  };

  const getAppointmentRescheduleReason = () => {
    const preset = appointmentRescheduleReasonPreset.trim();
    if (preset === 'Other') {
      return appointmentRescheduleReasonCustom.trim();
    }
    return preset;
  };

  const handleCreateDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || doctorCommissionLoading || doctorCategoriesLoading || doctorCommissionLoadError || doctorCategoryLoadError) return;
    setIsSubmitting(true);

    const isDoctorTransferValidationError = (error: unknown) =>
      error instanceof Error && error.message.includes('Cannot transfer doctor: Doctor has existing appointments or treatment history in this branch.');

    const getDoctorTransferBlockedReasons = (recordState: { hasAppointments: boolean; hasTreatments: boolean; hasAny: boolean }) => {
      const reasons: string[] = [];
      if (recordState.hasAppointments) reasons.push('Appointments');
      if (recordState.hasTreatments) reasons.push('Treatment Records');
      return reasons;
    };

    const trimmedDoctorPassword = (newDoctorData.password || '').trim();
    if (!editingDoctor && !trimmedDoctorPassword) {
      alert('Password is required for a new doctor account.');
      setIsSubmitting(false);
      return;
    }
    if (trimmedDoctorPassword && !(newDoctorData.email || '').trim()) {
      alert('Doctor email is required when setting a doctor password.');
      setIsSubmitting(false);
      return;
    }
    const targetDoctorLocationIds = Array.from(new Set([
      ...((newDoctorData.location_ids || []).map((id) => id.trim()).filter(Boolean)),
      (newDoctorData.location_id || '').trim()
    ].filter(Boolean)));
    if (targetDoctorLocationIds.length === 0) {
      alert('Please select at least one branch/location for this doctor.');
      setIsSubmitting(false);
      return;
    }
    
    // Validate schedules before submitting
    const schedules = (newDoctorData.schedules || []).filter(sched => {
      // Filter out schedules with missing or invalid times
      if (!sched.start_time || !sched.end_time) return false;
      
      // Validate that end_time > start_time
      const start = new Date(`2000-01-01T${sched.start_time}`);
      const end = new Date(`2000-01-01T${sched.end_time}`);
      if (end <= start) {
        alert(`Invalid schedule: End time must be after start time for ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][sched.day_of_week]}`);
        return false;
      }
      return true;
    }).map(sched => ({
      // Remove id if present (will be auto-generated) and ensure proper structure
      day_of_week: sched.day_of_week,
      start_time: sched.start_time,
      end_time: sched.end_time
    }));

    // Check for duplicate day_of_week entries
    const daySet = new Set(schedules.map(s => s.day_of_week));
    if (daySet.size !== schedules.length) {
      alert('Error: You cannot have multiple schedules for the same day. Please combine them into one schedule with a longer time range.');
      setIsSubmitting(false);
      return;
    }

    const useFlatVisitCommission = usesFlatVisitCommission({
      commissionType: newDoctorData.commission_type,
      specialization: newDoctorData.specialization
    });
    const savedPercentage = Number(newDoctorData.commission_percentage ?? 0);
    const savedPerVisit = Number(newDoctorData.commission_per_visit ?? 0);
    if (useFlatVisitCommission
      ? !Number.isFinite(savedPerVisit) || savedPerVisit < 0
      : !Number.isFinite(savedPercentage) || savedPercentage < 0 || savedPercentage > 100) {
      alert(useFlatVisitCommission ? 'Enter a non-negative fixed amount.' : 'Enter a percentage between 0 and 100.');
      setIsSubmitting(false);
      return;
    }

    const normalizedCommissionRows = doctorCommissionRows
      .filter((row) => row.treatment_id)
      .map((row) => ({
        treatment_id: row.treatment_id,
        ...singleMethodCommissionRule(newDoctorData.commission_type === 'flat_visit' ? 'flat_visit' : 'percentage', Number(row.commission_rate), row.fixed_amount),
        is_enabled: row.is_enabled !== false
      }));
    if (doctorCategoryRows.some(row => !row.category.trim())) {
      alert('Select a specialty category or remove the empty category row.');
      setIsSubmitting(false);
      return;
    }
    const normalizedCategoryRows = doctorCategoryRows.map(row => ({
      category: row.category.trim(),
      ...singleMethodCommissionRule(newDoctorData.commission_type === 'flat_visit' ? 'flat_visit' : 'percentage', Number(row.commission_rate), row.fixed_amount)
    }));
    if (new Set(normalizedCategoryRows.map(row => row.category.toLocaleLowerCase())).size !== normalizedCategoryRows.length) {
      alert('Each specialty category can have only one commission rule.');
      setIsSubmitting(false);
      return;
    }
    if (normalizedCategoryRows.some(row => !availableDoctorCategoryNames.some(name => name.toLowerCase() === row.category.toLowerCase()))) {
      alert('Choose a specialty category from the assigned branches’ Service Menu.');
      setIsSubmitting(false);
      return;
    }
    if (normalizedCategoryRows.some(row =>
      !Number.isFinite(row.commission_rate) || row.commission_rate < 0 || row.commission_rate > 100
      || (row.fixed_amount != null && (!Number.isFinite(Number(row.fixed_amount)) || Number(row.fixed_amount) < 0))
    )) {
      alert('Enter valid percentages (0–100) and non-negative fixed amounts for specialty categories.');
      setIsSubmitting(false);
      return;
    }

    const uniqueTreatmentIds = new Set(normalizedCommissionRows.map((row) => row.treatment_id));
    if (uniqueTreatmentIds.size !== normalizedCommissionRows.length) {
      alert('Each treatment can only have one custom commission rate.');
      setIsSubmitting(false);
      return;
    }

    const invalidCommissionRate = normalizedCommissionRows.find((row) =>
      !Number.isFinite(row.commission_rate) || row.commission_rate < 0 || row.commission_rate > 100
      || (row.fixed_amount != null && (!Number.isFinite(Number(row.fixed_amount)) || Number(row.fixed_amount) < 0))
    );
    if (invalidCommissionRate) {
      alert('Enter valid percentages (0–100) and non-negative fixed amounts for treatment rules.');
      setIsSubmitting(false);
      return;
    }

    try {
      const doctorDataToSave = {
        ...newDoctorData,
        ...singleMethodDoctorCommission(useFlatVisitCommission ? 'flat_visit' : 'percentage', savedPercentage, savedPerVisit),
        specialization: newDoctorData.specialization?.trim() || 'General',
        location_id: targetDoctorLocationIds[0],
        location_ids: targetDoctorLocationIds,
        password: trimmedDoctorPassword || undefined,
        schedules: schedules
      };

      let savedDoctor: Doctor;
      if (editingDoctor) {
        savedDoctor = await api.doctors.update(editingDoctor.id, doctorDataToSave);
      } else {
        savedDoctor = await api.doctors.create(doctorDataToSave);
      }

      try {
        await api.doctorTreatmentCommissions.replaceForDoctor(savedDoctor.id, normalizedCommissionRows);
        await api.doctorCategoryCommissions.replaceForDoctor(savedDoctor.id, normalizedCategoryRows);
      } catch (commissionErr: any) {
        if (!editingDoctor) {
          await api.doctors.delete(savedDoctor.id);
        }
        throw new Error(commissionErr.message || 'Failed to save custom treatment commission rates.');
      }
      setShowDoctorModal(false);
      fetchInitialData();
      setEditingDoctor(null);
      setNewDoctorData({ name: '', email: '', phone: '', specialization: 'General', commission_type: 'percentage', password: '', commission_percentage: 0, commission_per_visit: 0, schedules: [], location_id: currentLocationId || '', location_ids: currentLocationId ? [currentLocationId] : [] });
      resetDoctorCommissionEditor();
    } catch (err: any) {
      if (isDoctorTransferValidationError(err) && editingDoctor) {
        try {
          const recordState = await api.doctors.checkDoctorRecords(editingDoctor.id, editingDoctor.location_id || undefined);
          setDoctorTransferBlockedReasons(getDoctorTransferBlockedReasons(recordState));
        } catch (recordError) {
          console.warn('Doctor transfer validation details lookup failed:', recordError);
          setDoctorTransferBlockedReasons(['Appointments or Treatment Records']);
        }
        setDoctorTransferBlockedOpen(true);
        return;
      }
      alert(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteDoctor = async (id: string) => {
    try {
      await api.doctors.delete(id);
      fetchInitialData();
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleUpdateDoctorProfile = async (data: Partial<Doctor>) => {
    const session = auth.getSession();
    if (!session?.doctor_id) {
      throw new Error('Doctor session is invalid. Please sign in again.');
    }

    await api.doctors.update(session.doctor_id, {
      ...data,
      location_id: currentLocationId
    });
    await fetchInitialData(currentLocationId || undefined);
    setToast({
      message: 'Doctor profile updated successfully.',
      type: 'success',
      show: true
    });
  };

  const handleDeleteAllRecords = async () => {
    try {
      await api.treatments.deleteAllRecords(currentLocationId || undefined);
      invalidateMaterialCostCaches();
      await fetchGlobalRecords(true);
      setAuditRefreshKey((key) => key + 1);
      alert('All audit log records for the current branch have been deleted successfully.');
    } catch (err: any) {
      alert(err.message || 'Failed to delete records');
    }
  };

  const handleDeleteAppointment = async (id: string) => {
    try {
      await api.appointments.delete(id);
      fetchInitialData();
      setAppointmentPageRefreshKey((key) => key + 1);
    } catch (err: any) {
      alert(err.message);
    }
  };

  const buildUserPayload = (userData: Partial<User>): Partial<User> => {
    const nextRole = userData.role || 'normal';
    const nextAllowedTabs = nextRole === 'admin'
      ? FULL_ACCESS_TAB_PERMISSIONS
      : resolveAllowedTabs('normal', userData.allowed_tabs).filter((tab) => (
          tab !== 'branch-switching' || !userData.location_id
        ));

    return {
      ...userData,
      location_id: userData.location_id || null,
      role: nextRole,
      allowed_tabs: nextAllowedTabs
    };
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setUserFormError(null);
    setIsSubmitting(true);
    try {
      const payload = buildUserPayload(newUserData);
      if (payload.role === 'normal' && (!payload.allowed_tabs || payload.allowed_tabs.length === 0)) {
        setUserFormError('Select at least one tab for this normal account.');
        setIsSubmitting(false);
        return;
      }

      if (editingUser) {
        const updatedUser = await api.users.update(editingUser.id, payload);
        invalidateNavigationCache();
        await syncCurrentSessionUser(updatedUser);
      } else {
        if (!newUserData.password || newUserData.password === '') {
          setUserFormError('Password is required for a new user account.');
          setIsSubmitting(false);
          return;
        }
        await api.users.create(payload);
        invalidateNavigationCache();
      }
      setShowUserModal(false);
      setEditingUser(null);
      setUserFormError(null);
      setNewUserData(getDefaultUserFormData());
      if (auth.getSession()?.role === 'admin') {
        fetchUsers();
      } else {
        setUsers([]);
      }
      setToast({
        message: editingUser ? 'User account updated successfully.' : 'User account created successfully.',
        type: 'success',
        show: true
      });
    } catch (err: any) {
      setUserFormError(err.message || 'Unable to save this user right now.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteUser = async (id: string) => {
    try {
      await api.users.delete(id);
      invalidateNavigationCache();
      fetchUsers();
      setToast({
        message: 'User account deleted successfully.',
        type: 'success',
        show: true
      });
    } catch (err: any) {
      setToast({
        message: err.message || 'Failed to delete this user account.',
        type: 'error',
        show: true
      });
    }
  };

  const handleCreateMedicine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      if (editingMedicine) {
        await api.medicines.update(editingMedicine.id, newMedicineData);
      } else {
        await api.medicines.create({ ...newMedicineData, location_id: currentLocationId });
      }
      setShowMedicineModal(false);
      setEditingMedicine(null);
      setNewMedicineData({ name: '', description: '', unit: 'pack', item_type: 'Medicine', price: 0, stock: 0, min_stock: 0, quantity_step: 1, category: '' });
      await fetchMedicines(true);
    } catch (err: any) {
      alert(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteMedicine = async (id: string) => {
    try {
      await api.medicines.delete(id);
      await fetchMedicines(true);
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      if (!currentLocationId) {
        throw new Error('Please select a clinic location before logging expenses.');
      }
      if (editingExpense) {
        await api.expenses.update(editingExpense.id, newExpenseData);
      } else {
        await api.expenses.create({ ...newExpenseData, location_id: currentLocationId });
      }
      setShowExpenseModal(false);
      setEditingExpense(null);
      setNewExpenseData(getDefaultExpenseFormData());
      dataCache.invalidate(getClinicCacheKey('expenses'));
      await fetchExpenses(true);
    } catch (err: any) {
      alert(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteExpense = async (id: string) => {
    try {
      await api.expenses.delete(id);
      invalidateMaterialCostCaches();
      await fetchExpenses(true);
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleUpdateAppointmentStatus = async (
    id: string,
    status: 'Scheduled' | 'Completed' | 'Cancelled',
    options?: { skipClinicalFee?: boolean }
  ) => {
    try {
      const result = await api.appointments.updateStatus(id, status, options);
      await fetchInitialData(currentLocationId || undefined);
      setAppointmentPageRefreshKey((key) => key + 1);
      if (status === 'Completed' && result) {
        setToast({ message: 'Appointment completed successfully.', type: 'success', show: true });
      }
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleUpdateCancellationOutcome = async (
    id: string,
    outcome: import('./types').CancellationOutcome | null,
    completedLaterAppointmentId?: string | null
  ) => {
    await api.appointments.updateCancellationOutcome(id, outcome, completedLaterAppointmentId);
    invalidateNavigationCache();
    if (leanStaffStartup) setLazyViewRevision(value => value + 1);
    else await fetchDashboardData(dashboardLocationId, locations);
  };

  const handleCreateLocation = async (locData: Partial<Location>) => {
    try {
      await api.locations.create(locData);
      fetchInitialData();
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleUpdateLocation = async (id: string, locData: Partial<Location>) => {
    try {
      await api.locations.update(id, locData);
      fetchInitialData();
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleDeleteLocation = async (id: string) => {
    try {
      await api.locations.delete(id);
      fetchInitialData();
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleCreateTreatmentType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      if (editingTreatmentType) {
        await api.treatments.updateType(editingTreatmentType.id, newTreatmentTypeData);
        invalidateNavigationCache();
      } else {
        await api.treatments.createType({ ...newTreatmentTypeData, location_id: currentLocationId });
        invalidateNavigationCache();
      }
      const updatedTypes = await api.treatments.getTypes(currentLocationId);
      setTreatmentTypes(updatedTypes);
      setShowTreatmentTypeModal(false);
      setEditingTreatmentType(null);
      setNewTreatmentTypeData({ name: '', cost: 0, category: '' });
    } catch (err: any) {
      alert(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteTreatmentType = async (id: string) => {
    try {
      await api.treatments.deleteType(id);
      invalidateNavigationCache();
      setTreatmentTypes(treatmentTypes.filter(t => t.id !== id));
      setServiceToDelete(null);
      setDeleteServiceConfirmOpen(false);
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleRedeemPoints = async (points: number, amount: number, patientOverride?: Patient) => {
    const patient = patientOverride || selectedPatient;
    if (!patient) return;
    try {
      const result = await api.loyalty.redeemPoints(patient.id, currentLocationId || patient.location_id, points, amount);
      invalidateNavigationCache();
      const updatedPatient = {
        ...patient,
        balance: result.new_balance,
        loyalty_points: result.new_points
      };
      setPatients(prev => prev.map(p => p.id === patient.id ? updatedPatient : p));
      setDashboardPatients(prev => prev.map(p => p.id === patient.id ? updatedPatient : p));
      setAssistantPatients(prev => prev.map(p => p.id === patient.id ? updatedPatient : p));
      if (selectedPatient?.id === patient.id) setSelectedPatient(updatedPatient);
      setToast({ message: `Redeemed ${points} points.`, type: 'success', show: true });
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleTreatmentSubmit = async (treatment: TreatmentType, chargeLines?: TreatmentChargeLine[]) => {
    if (!selectedPatient) return;
    if (patientPaymentNotReady()) {
      alert('Please wait for patient history to load. Reopen the patient if loading failed.');
      return;
    }
    if (!useFlatRate && selectedTeeth.length === 0) {
      alert('Please select at least one tooth, or enable ALL TEETH before recording this treatment.');
      return;
    }
    
    const defaultChargeLines: TreatmentChargeLine[] = chargeLines?.length
      ? chargeLines
      : [{
          teeth: selectedTeeth,
          cost: useFlatRate ? treatment.cost : (treatment.cost * selectedTeeth.length),
          standardCost: useFlatRate ? treatment.cost : (treatment.cost * selectedTeeth.length)
        }];
    
    try {
      const recordedResponses = [];
      for (const line of defaultChargeLines) {
        const lineCost = Math.max(0, Number(line.cost || 0));
        const standardCost = Math.max(0, Number(line.standardCost || lineCost));
        const treatmentDiscountAmount = Math.max(0, standardCost - lineCost);
        const pricingNote = treatmentDiscountAmount > 0
          ? (lineCost === 0 ? 'FOC' : 'DISCOUNT')
          : null;

        const res = await api.treatments.record({
          location_id: currentLocationId,
          patient_id: selectedPatient.id,
          doctor_id: selectedDoctorId || undefined,
          treatment_type_id: treatment.id,
          teeth: line.teeth,
          description: treatment.name,
          cost: lineCost,
          standardCost,
          discountAmount: treatmentDiscountAmount,
          pricingNote
        });
        invalidateNavigationCache();
        recordedResponses.push(res);
        invalidateMlsMemory(); // Includes partial-success treatment batches.
      }

      const latestResponse = recordedResponses[recordedResponses.length - 1];
      const newRecords = recordedResponses.map((response) => response.record);
      setLatestTreatmentBatch((previous) => mergeTreatmentRecordsById(previous, newRecords));
      treatmentHistoryRequestRef.current += 1;
      
      setSelectedPatient(previous => previous?.id === selectedPatient.id
        ? { ...previous, balance: latestResponse?.new_balance ?? previous.balance } : previous);
      // Classification may have changed inside the visit transaction. Do not turn
      // a failed refresh into a failed treatment, or overwrite a newer selection.
      void api.patients.getById(selectedPatient.id).then(patient => {
        if (!patient) return;
        setSelectedPatient(previous => previous?.id === patient.id ? { ...previous, patient_type: patient.patient_type } : previous);
        setPatients(previous => previous.map(row => row.id === patient.id ? { ...row, patient_type: patient.patient_type } : row));
      }).catch(error => console.warn('Failed to refresh visit patient type:', error));
      setTreatmentHistory((prev) => [...newRecords, ...prev]);

      const completedAppointmentIds = new Set(
        recordedResponses.flatMap((response) => response.completed_appointment_ids || [])
      );
      if (completedAppointmentIds.size > 0) {
        const completedDoctorName = newRecords.find((record) => record.doctor_name?.trim())?.doctor_name?.trim() || undefined;
        setAppointments(prev => prev.map(appointment =>
          completedAppointmentIds.has(appointment.id)
            ? { ...appointment, status: 'Completed', doctor_name: completedDoctorName || appointment.doctor_name }
            : appointment
        ));
        setPatientAppointments(prev => prev.map(appointment => completedAppointmentIds.has(appointment.id)
          ? { ...appointment, status: 'Completed', doctor_name: completedDoctorName || appointment.doctor_name }
          : appointment));
        setDashboardAppointments(prev => prev.map(appointment =>
          completedAppointmentIds.has(appointment.id)
            ? { ...appointment, status: 'Completed', doctor_name: completedDoctorName || appointment.doctor_name }
            : appointment
        ));
        setAssistantAppointments(prev => prev.map(appointment =>
          completedAppointmentIds.has(appointment.id)
            ? { ...appointment, status: 'Completed', doctor_name: completedDoctorName || appointment.doctor_name }
            : appointment
        ));
        setToast({
          message: `${newRecords.length} treatment ${newRecords.length === 1 ? 'record' : 'records'} saved and the linked appointment was marked completed.`,
          type: 'success',
          show: true
        });
      } else {
        setToast({
          message: `${newRecords.length} treatment ${newRecords.length === 1 ? 'record' : 'records'} saved.`,
          type: 'success',
          show: true
        });
      }
      setSelectedTeeth([]);
      setUseFlatRate(false); // Reset flat rate after treatment
    } catch (err: any) {
      alert(err.message);
      throw err;
    }
  };

  const handleUndoTreatment = async (record: ClinicalRecord) => {
    if (!selectedPatient) return;
    
    try {
      const res = await api.treatments.undoRecord(record.id);
      invalidateMlsMemory();
      invalidateNavigationCache();
      
      setSelectedPatient({
        ...selectedPatient,
        balance: Number(res.new_balance),
        loyalty_points: Number(res.new_points)
      });
      setTreatmentHistory((current) => removeTreatmentRecordById(current, record.id));
      setLatestTreatmentBatch((current) => removeTreatmentRecordById(current, record.id));
      setPaymentDraft((current) => ({
        ...current,
        treatments: current.treatments.filter((treatment) => treatment.id !== record.id)
      }));
      setSelectedTreatmentsForReceipt((current) => removeTreatmentRecordById(current, record.id));

      const reversedSaleIds = new Set<string>(res.reversed_medicine_sale_ids || []);
      if (reversedSaleIds.size > 0) {
        dataCache.invalidate(getClinicCacheKey('medicine-sales'));
        setMedicineSales(prev => prev.filter(sale => !reversedSaleIds.has(sale.id)));
        setPatientMedicineSales(prev => prev.filter(sale => !reversedSaleIds.has(sale.id)));
        setAssistantMedicineSales(prev => prev.filter(sale => !reversedSaleIds.has(sale.id)));
      }

      const stockByMedicineId = new Map<string, number>(
        (res.restocked_medicines || []).map((item: any) => [item.medicine_id, Number(item.new_stock)])
      );
      if (stockByMedicineId.size > 0) {
        const applyRestockedQuantities = (rows: Medicine[]) => rows.map(medicine => (
          stockByMedicineId.has(medicine.id)
            ? { ...medicine, stock: stockByMedicineId.get(medicine.id)! }
            : medicine
        ));
        setMedicines(applyRestockedQuantities);
        setAssistantMedicines(applyRestockedQuantities);
        dataCache.invalidate(getClinicCacheKey('inventory'));
      }

      if (res.loyalty_reversal) {
        setLoyaltyTransactions(prev => [res.loyalty_reversal, ...prev]);
      }
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleUndoMedicineSale = async (sale: MedicineSale) => {
    if (!selectedPatient || sale.patient_id !== selectedPatient.id) {
      throw new Error('The selected patient changed. Reopen the medicine record and try again.');
    }

    try {
      const result = await api.medicines.undoSale(sale.id);
      invalidateNavigationCache();
      const updatePatient = (patient: Patient) => patient.id === result.patient_id ? { ...patient, balance: result.new_balance, loyalty_points: result.new_points } : patient;
      const removeSale = (candidate: MedicineSale) => candidate.id !== result.medicine_sale_id;
      const updateStock = (medicine: Medicine) => medicine.id === result.medicine_id ? { ...medicine, stock: result.new_stock } : medicine;

      setSelectedPatient((previous) => previous?.id === result.patient_id ? updatePatient(previous) : previous);
      setPatients((previous) => previous.map(updatePatient));
      setDashboardPatients((previous) => previous.map(updatePatient));
      setAssistantPatients((previous) => previous.map(updatePatient));
      setMedicineSales((previous) => previous.filter(removeSale));
      setPatientMedicineSales((previous) => previous.filter(removeSale));
      setAssistantMedicineSales((previous) => previous.filter(removeSale));
      setMedicines((previous) => previous.map(updateStock));
      setAssistantMedicines((previous) => previous.map(updateStock));
      dataCache.invalidate(getClinicCacheKey('inventory'));
      dataCache.invalidate(getClinicCacheKey('medicine-sales'));
      if (result.loyalty_reversal) {
        setLoyaltyTransactions((previous) => [result.loyalty_reversal!, ...previous]);
      }
      dataCache.invalidate(getClinicCacheKey('top-selling', sale.location_id || currentLocationId));
      api.medicines.getTopSelling(currentLocationId || sale.location_id, 10)
        .then(setTopSellingMedicines)
        .catch((refreshError) => console.warn('Medicine record was undone, but top-selling inventory could not be refreshed:', refreshError));
      setToast({
        message: `${sale.medicine_name || 'Medicine record'} deleted. Stock and patient balance were restored.`,
        type: 'success',
        show: true
      });
    } catch (err: any) {
      alert(err?.message || 'Medicine record could not be deleted.');
      throw err;
    }
  };

  const handleAddMedicines = () => {
    if (!selectedPatient) return;
    if (patientPaymentNotReady()) {
      alert('Please wait for patient history to load. Reopen the patient if loading failed.');
      return;
    }
    setShowMedicineSelectionModal(true);
  };

  const handleMedicineSelectionConfirm = async (selectedMedicines: SelectedMedicineCharge[]) => {
    if (!selectedPatient) return;
    const salePatient = selectedPatient;
    const salePatientRequestId = medicineHistoryRequestRef.current;
    const saleLocationId = currentLocationId || salePatient.location_id;
    let successfulSaleCount = 0;
    
    if (selectedMedicines.length === 0) {
      setShowMedicineSelectionModal(false);
      return;
    }
    
    setShowMedicineSelectionModal(false);
    
    const medicineCost = selectedMedicines.reduce((sum, item) => sum + item.finalTotal, 0);
    
    try {
      // Record medicine sales
      for (const item of selectedMedicines) {
        await api.medicines.sell(
          salePatient.id,
          item.medicine.id,
          item.quantity,
          saleLocationId,
          undefined,
          item.finalTotal
        );
        successfulSaleCount += 1;
      }

      // Update patient balance (medicines already updated it in the sell function)
      const { data: patient } = await supabase
        .from('patients')
        .select('balance')
        .eq('id', salePatient.id)
        .single();

      if (patient && salePatientRequestId === medicineHistoryRequestRef.current) {
        setSelectedPatient({ ...salePatient, balance: patient.balance });
      }
      
      // Refresh medicines to update stock
      await Promise.all([
        safeLoad('Refresh medicines after inventory sale', fetchMedicines(true), undefined),
        safeLoad('Refresh medicine sales after inventory sale', fetchMedicineSales(true), undefined)
      ]);

      if (salePatientRequestId === medicineHistoryRequestRef.current) {
        const medicineRequestId = ++medicineHistoryRequestRef.current;
        setPatientMedicineHistoryLoading(true);
        setPatientMedicineHistoryError(null);
        try {
          const refreshedPatientSales = await api.medicines.getSales(
            undefined,
            salePatient.id,
            { throwOnError: true }
          );
          if (medicineRequestId === medicineHistoryRequestRef.current) {
            setPatientMedicineSales(refreshedPatientSales);
            setPatientMedicineHistoryLoading(false);
          }
        } catch (historyError: any) {
          if (medicineRequestId === medicineHistoryRequestRef.current) {
            setPatientMedicineHistoryLoading(false);
            setPatientMedicineHistoryError(historyError?.message || 'The sale was saved, but medicine history could not be refreshed.');
          }
        }
      }
      
      // Show success message
      setToast({
        message: `Successfully added ${selectedMedicines.length} inventory item(s) to patient's bill. Total: ${formatCurrency(medicineCost, currency)}`,
        type: 'success',
        show: true
      });
    } catch (err: any) {
      if (successfulSaleCount > 0) {
        await Promise.all([
          safeLoad('Reconcile medicines after partial inventory sale', fetchMedicines(true), undefined),
          safeLoad('Reconcile medicine sales after partial inventory sale', fetchMedicineSales(true), undefined)
        ]);

        if (salePatientRequestId === medicineHistoryRequestRef.current) {
          try {
            const [refreshedPatientSales, balanceResult] = await Promise.all([
              api.medicines.getSales(undefined, salePatient.id, { throwOnError: true }),
              supabase.from('patients').select('balance').eq('id', salePatient.id).single()
            ]);
            if (salePatientRequestId === medicineHistoryRequestRef.current) {
              setPatientMedicineSales(refreshedPatientSales);
              setPatientMedicineHistoryLoading(false);
              if (balanceResult.data) {
                setSelectedPatient({ ...salePatient, balance: balanceResult.data.balance });
              }
            }
          } catch (refreshError: any) {
            if (salePatientRequestId === medicineHistoryRequestRef.current) {
              setPatientMedicineHistoryLoading(false);
              setPatientMedicineHistoryError(refreshError?.message || 'Some items were saved, but medicine history could not be refreshed.');
            }
          }
        }
      }
      alert(err.message);
    }
  };

  const handlePaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (paymentSubmitInFlightRef.current || isSubmitting) return;
    if (!selectedPatient) return;
    if (patientPaymentNotReady()) {
      alert('Patient history is not ready. Reopen the patient and retry before taking payment.');
      return;
    }
    if (paymentOriginalAmount <= 0) {
      alert('This patient does not have an outstanding balance to collect.');
      return;
    }
    if (paymentDiscount.error) {
      alert(paymentDiscount.error);
      return;
    }
    if (paymentAmountTendered <= 0 && !isDiscountOnlySettlement) {
      alert('Amount tendered must be greater than 0.');
      return;
    }
    if (paymentAllocationError) {
      alert(paymentAllocationError);
      return;
    }
    paymentSubmitInFlightRef.current = true;
    setIsSubmitting(true);
    try {
      const session = auth.getSession();
      const collectionLocationId = currentLocationId;
      if (!collectionLocationId) throw new Error('Select the branch collecting this payment.');
      const paymentDate = toLocalISODate(new Date());
      const submissionKey = paymentSubmissionKeyRef.current || createPaymentSubmissionKey();
      paymentSubmissionKeyRef.current = submissionKey;
      const matchedMedicineSales = getUncapturedMedicineSalesForReceipt(
        leanStaffStartup ? patientMedicineSales : medicineSales,
        leanStaffStartup ? patientPaymentRecords : paymentRecords,
        selectedPatient.id,
        selectedPaymentTreatments,
        paymentDate
      );
      // These reads are independent prerequisites for the payment snapshot.
      // Starting them together removes one network round trip from the critical
      // path without changing the atomic payment RPC or its validation.
      const hasPreviousBalance = paymentDraft.previousBalance > 0;
      const [authoritativeTreatmentHistory, paymentReceiptIdentity, previousPayments] = await Promise.all([
        selectedPaymentTreatments.length > 0 || hasPreviousBalance
          ? api.treatments.getHistory(selectedPatient.id, { includeCommissionEntries: false })
            .catch((error) => {
              if (selectedPaymentTreatments.length > 0) throw error;
              console.warn('Previous treatment references could not be loaded:', error);
              return [] as ClinicalRecord[];
            })
          : Promise.resolve([] as ClinicalRecord[]),
        getReceiptIdentityForLocation(collectionLocationId),
        hasPreviousBalance
          ? api.finance.getPayments(undefined, { patientId: selectedPatient.id, includeCorrections: false, includeEnrichment: false })
            .catch((error) => {
              console.warn('Previous payment history could not be loaded for receipt references:', error);
              return null;
            })
          : Promise.resolve(null)
      ]);
      const authoritativePaymentTreatments = validateAuthoritativePaymentTreatments(
        selectedPaymentTreatments,
        authoritativeTreatmentHistory,
        selectedPatient.id
      );
      const previousTreatments = hasPreviousBalance && previousPayments
        ? getOutstandingPreviousTreatments({
            patientId: selectedPatient.id,
            receiptDate: paymentDate,
            treatments: authoritativeTreatmentHistory,
            payments: previousPayments,
            currentTreatmentIds: authoritativePaymentTreatments.map((treatment) => treatment.id)
          })
        : [];
      const provisionalReceiptSnapshot = buildPaymentReceiptSnapshot({
        patient: selectedPatient,
        amountPaid: paymentAmountTendered,
        paymentMethod: getPaymentHeaderMethod(effectivePaymentAllocations),
        allocations: effectivePaymentAllocations,
        paymentDate,
        receiptNumber: 'PENDING',
        balanceBefore: paymentNetDue,
        balanceAfter: Math.max(0, paymentNetDue - paymentAmountTendered),
        paymentStatus: paymentAmountTendered >= paymentNetDue ? 'FULL' : 'PARTIAL',
        recordedByUserName: currentUser || session?.username || null,
        serviceFeeAmount: paymentServiceFeeAmount,
        serviceFeeCategory: paymentDraft.serviceFeeCategory,
        treatments: authoritativePaymentTreatments,
        previousTreatments,
        medicines: matchedMedicineSales,
        clinic: buildReceiptClinicContext(paymentReceiptIdentity)
      });
      const res = await api.finance.processPayment({
        discountType: paymentDraft.discountType || 'AMOUNT',
        discountValue: paymentDraft.discountValue ?? 0,
        discountAmount: paymentDiscountAmount,
        patientId: selectedPatient.id,
        locationId: collectionLocationId,
        amount: paymentAmountTendered,
        paymentMethod: getPaymentHeaderMethod(effectivePaymentAllocations),
        allocations: effectivePaymentAllocations,
        treatmentIds: authoritativePaymentTreatments.map((treatment) => treatment.id),
        paymentDate,
        submissionKey,
        receiptSnapshot: provisionalReceiptSnapshot,
        createdByUserId: null,
        createdByUserName: currentUser || session?.username || null
      });
      if (leanStaffStartup) invalidateNavigationCache();
      invalidateMlsMemory();
      let paymentRecord: PaymentRecord = {
        ...res.payment,
        patient_name: res.payment.patient_name || selectedPatient.name
      };
      // Discounted lines must come from the atomic server result, not the stale
      // pre-discount clinical rows. This also keeps reprints identical on retry.
      const paymentSnapshot = (paymentDiscountAmount > 0 ? paymentRecord.receiptSnapshot : null) || buildPaymentReceiptSnapshot({
        patient: selectedPatient,
        amountPaid: paymentRecord.amount,
        paymentMethod: paymentRecord.paymentMethod || getPaymentHeaderMethod(effectivePaymentAllocations),
        allocations: paymentRecord.allocations || effectivePaymentAllocations,
        paymentDate: paymentRecord.date || paymentDate,
        receiptNumber: paymentRecord.receiptNumber || '',
        balanceBefore: paymentRecord.balanceBefore ?? paymentOriginalAmount,
        balanceAfter: paymentRecord.remainingBalance,
        paymentStatus: paymentRecord.type,
        createdAt: paymentRecord.createdAt || null,
        recordedByUserName: paymentRecord.createdByUserName || currentUser || session?.username || null,
        serviceFeeAmount: paymentServiceFeeAmount,
        serviceFeeCategory: paymentDraft.serviceFeeCategory,
        treatments: authoritativePaymentTreatments,
        previousTreatments,
        medicines: matchedMedicineSales,
        clinic: buildReceiptClinicContext(paymentReceiptIdentity)
      });

      try {
        const savedSnapshot = await api.finance.saveReceiptSnapshot(paymentRecord.id, paymentSnapshot);
        invalidateNavigationCache();
        paymentRecord = {
          ...paymentRecord,
          receiptSnapshot: savedSnapshot
        };
      } catch (snapshotError) {
        console.warn('Failed to persist payment receipt snapshot:', snapshotError);
        paymentRecord = {
          ...paymentRecord,
          receiptSnapshot: paymentSnapshot
        };
      }

      const shouldIncludeInCurrentScope =
        dashboardLocationId === ALL_BRANCHES_VALUE || dashboardLocationId === collectionLocationId;
      if (shouldIncludeInCurrentScope) {
        setDashboardPayments((prev) => [paymentRecord, ...prev]);
      }
      setPaymentRecords((prev) => [paymentRecord, ...prev]);
      setPatientPaymentRecords((prev) => [paymentRecord, ...prev]);
      setAssistantPaymentRecords((prev) => [paymentRecord, ...prev]);

      const applyPaymentBalance = (patient: Patient): Patient => (
        patient.id === selectedPatient.id
          ? { ...patient, balance: res.new_balance }
          : patient
      );
      setSelectedPatient(applyPaymentBalance(selectedPatient));
      setPatients((previous) => previous.map(applyPaymentBalance));
      setDashboardPatients((previous) => previous.map(applyPaymentBalance));
      setAssistantPatients((previous) => previous.map(applyPaymentBalance));
      setLatestTreatmentBatch((records) => removePatientTreatmentRecords(records, selectedPatient.id));
      setLastPaymentAmount(paymentAmountTendered);
      setLastPaymentRecord(paymentRecord);
      setReceiptViewerPatient(null);
      setActivePaymentReceiptSnapshot(null);
      setSelectedTreatmentsForReceipt([]);
      setSelectedMedicineSalesForReceipt([]);
      setShowPaymentModal(false);
      paymentSubmitInFlightRef.current = false;
      paymentSubmissionKeyRef.current = null;
      setPaymentDraft({ treatments: [], amountTendered: 0, previousBalance: 0, currentTreatmentTotal: 0, serviceFeeAmount: 0, serviceFeeCategory: null, paymentMethod: 'UNKNOWN', splitPayment: false, allocations: [] });
      // Ask whether to generate a receipt after posting payment.
      setShowReceiptPrompt(true);
      // Keep the existing non-blocking authoritative refresh so commission-
      // enriched reports converge with server state. It is intentionally not
      // awaited and therefore is outside the payment button's critical path.
      if (leanStaffStartup) handlePatientSelect({ ...selectedPatient, balance: res.new_balance });
      else void fetchInitialData();
    } catch (err: any) {
      paymentSubmitInFlightRef.current = false;
      alert(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReceiptPromptYes = () => {
    if (!lastPaymentRecord) return;
    void resolvePaymentReceiptSnapshotForViewer(lastPaymentRecord).then(({ snapshot, sourceTreatments, sourceAppointments }) => {
      setShowReceiptPrompt(false);
      setReceiptViewerPatient(
        selectedPatient || {
          id: lastPaymentRecord.patientId,
          patient_unique_id: snapshot.patient.patientUniqueId || '',
          location_id: lastPaymentRecord.location_id || '',
          name: snapshot.patient.name || lastPaymentRecord.patient_name || 'Unknown Patient',
          email: snapshot.patient.email || '',
          phone: snapshot.patient.phone || '',
          balance: lastPaymentRecord.remainingBalance,
          loyalty_points: 0
        }
      );
      setActivePaymentReceiptSnapshot(snapshot);
      setReceiptViewerIdentity(null);
      setSelectedTreatmentsForReceipt([]);
      setSelectedMedicineSalesForReceipt([]);
      setReceiptDoctorSourceTreatments(sourceTreatments);
      setReceiptDoctorSourceAppointments(sourceAppointments);
      setShowReceipt(true);
    }).catch((error: any) => {
      setToast({ message: error?.message || 'Receipt identity could not be loaded.', type: 'error', show: true });
    });
  };

  const handleReceiptPromptNo = () => {
    setShowReceiptPrompt(false);
    setReceiptViewerPatient(null);
    setActivePaymentReceiptSnapshot(null);
    setSelectedTreatmentsForReceipt([]);
    setSelectedMedicineSalesForReceipt([]);
    setLastPaymentAmount(0);
    setLastPaymentRecord(null);
  };

  const handleGenerateReceipt = () => {
    setLastPaymentAmount(0);
    setLastPaymentRecord(null);
    setReceiptViewerPatient(null);
    setActivePaymentReceiptSnapshot(null);
    setSelectedTreatmentsForReceipt([]);
    setSelectedMedicineSalesForReceipt([]);
    setShowTreatmentSelection(true);
  };

  const resolveAppointmentPatient = async (appointment: Appointment) => {
    const cached = patients.find((item) => item.id === appointment.patient_id);
    if (cached || !appointment.patient_id) return cached;
    const patient = await api.patients.getById(appointment.patient_id);
    if (patient) setPatients((previous) => mergePatientsById(previous, [patient]));
    return patient;
  };

  const handleViewAppointmentChart = async (appointment: Appointment) => {
    const selectionId = ++appointmentPatientSelectionRef.current;
    let patient: Patient | null | undefined;
    try { patient = await resolveAppointmentPatient(appointment); }
    catch {
      if (selectionId === appointmentPatientSelectionRef.current) setToast({ message: 'Could not load patient. Check your connection and retry.', type: 'error', show: true });
      return;
    }
    if (selectionId !== appointmentPatientSelectionRef.current) return;
    if (!patient) {
      setToast({
        message: 'Patient chart is not available for this appointment.',
        type: 'error',
        show: true
      });
      return;
    }

    handlePatientSelect(patient);
  };

  const handleEditAppointmentPatientInfo = async (appointment: Appointment) => {
    const selectionId = ++appointmentPatientSelectionRef.current;
    let patient: Patient | null | undefined;
    try { patient = await resolveAppointmentPatient(appointment); }
    catch {
      if (selectionId === appointmentPatientSelectionRef.current) setToast({ message: 'Could not load patient. Check your connection and retry.', type: 'error', show: true });
      return;
    }
    if (selectionId !== appointmentPatientSelectionRef.current) return;
    if (!patient) {
      setToast({
        message: 'Patient profile is not available for this appointment.',
        type: 'error',
        show: true
      });
      return;
    }

    if (!canAccessView('patients')) {
      setToast({
        message: 'You do not have permission to edit patient profiles.',
        type: 'error',
        show: true
      });
      return;
    }

    setPatientToEditFromAppointment(patient);
    setCurrentView('patients');
    setIsMobileMenuOpen(false);
  };

  const handleConvertLeadAppointment = (appointment: Appointment) => {
    setConvertingLeadAppointment(appointment);
    setShowPatientCreationDate(false);
    setPatientCreationDate(toLocalDateInputValue());
    setNewPatientData({
      name: appointment.guest_name || appointment.patient_name || '',
      email: '',
      phone: appointment.guest_phone || '',
      medicalHistory: appointment.guest_notes || '',
      password: '',
      age: undefined,
      address: '',
      city: '',
      township: '',
      patient_type: mapLeadSourceToPatientType(appointment.guest_source, activePatientTypeOptions),
      location_id: currentLocationId || ''
    });
    setShowAppointmentModal(false);
    setEditingAppointment(null);
    setShowPatientModal(true);
  };

  const handleTreatmentSelectionConfirm = async (selectedTreatments: ClinicalRecord[], selectedMedicines: MedicineSale[]) => {
    if (!selectedPatient) return;
    try {
      const identity = await getReceiptIdentityForLocation(currentLocationId || selectedPatient.location_id);
      setSelectedTreatmentsForReceipt(selectedTreatments);
      setSelectedMedicineSalesForReceipt(selectedMedicines);
      setReceiptViewerPatient(selectedPatient);
      setActivePaymentReceiptSnapshot(null);
      setReceiptViewerIdentity(identity);
      setShowTreatmentSelection(false);
      setShowReceipt(true);
    } catch (error: any) {
      setToast({ message: error?.message || 'Receipt identity could not be loaded.', type: 'error', show: true });
    }
  };

  const handleUploadFiles = async (files: FileList | File[]) => {
    if (!selectedPatient) return;
    const uploadList = Array.from(files);
    if (uploadList.length === 0) return;
    setUploading(true);
    try {
      const uploaded = await Promise.all(uploadList.map(f => api.files.upload(selectedPatient.id, f)));
      invalidateNavigationCache();
      setPatientFiles(prev => [...uploaded, ...prev]);
    } catch (err: any) {
      alert(err.message || 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleUploadFilesWithProgress = async (
    files: File[],
    onProgress: (progress: { fileName: string; bytesUploaded: number; bytesTotal: number; percentage: number }) => void
  ): Promise<void> => {
    if (!selectedPatient) return;
    if (files.length === 0) return;

    setUploading(true);
    try {
      // Log smart upload configuration
      console.log(`[Upload Handler] Uploading ${files.length} file(s) with smart chunking`);
      
      // Upload files sequentially to show proper progress for each
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const fileSizeMB = (file.size / 1024 / 1024).toFixed(2);
        const chunkSizeMB = (api.files.calculateOptimalChunkSize(file.size) / 1024 / 1024).toFixed(2);
        
        console.log(`[Upload Handler] File ${i + 1}/${files.length}: ${file.name} (${fileSizeMB}MB, chunks: ${chunkSizeMB}MB)`);
        
        await api.files.uploadWithTus(
          selectedPatient.id,
          file,
          (bytesUploaded, bytesTotal) => {
            const percentage = Math.round((bytesUploaded / bytesTotal) * 100);
            onProgress({
              fileName: file.name,
              bytesUploaded,
              bytesTotal,
              percentage
            });
          },
          (chunkSize, bytesAccepted, bytesTotal) => {
            // Log chunk completion for debugging
            console.log(`[Upload Handler] Chunk uploaded: ${(chunkSize / 1024 / 1024).toFixed(2)}MB`);
          }
        );
        
        invalidateNavigationCache();
        console.log(`[Upload Handler] Completed file ${i + 1}/${files.length}: ${file.name}`);
      }

      // Refresh the file list after upload
      const updatedFiles = await api.files.list(selectedPatient.id);
      setPatientFiles(updatedFiles);
      
      console.log(`[Upload Handler] All ${files.length} file(s) uploaded successfully`);
    } catch (err: any) {
      console.error('[Upload Handler] Upload failed:', err);
      alert(err.message || 'Upload failed');
      throw err;
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteFile = async (path: string) => {
    if (!selectedPatient) return;
    try {
      await api.files.remove(path);
      invalidateNavigationCache();
      setPatientFiles(prev => prev.filter(f => f.path !== path));
    } catch (err: any) {
      alert(err.message || 'Failed to delete file');
    }
  };

  const handleClosePatient = () => {
    appointmentPatientSelectionRef.current += 1;
    treatmentHistoryRequestRef.current += 1;
    medicineHistoryRequestRef.current += 1;
    paymentHistoryRequestRef.current += 1;
    setLatestTreatmentBatch([]);
    setPaymentDraft({ treatments: [], amountTendered: 0, previousBalance: 0, currentTreatmentTotal: 0, serviceFeeAmount: 0, serviceFeeCategory: null, paymentMethod: 'UNKNOWN', splitPayment: false, allocations: [] });
    setSelectedPatient(null);
    setPatientToEditFromAppointment(null);
    setPatientAppointments([]);
    setPatientAppointmentsLoading(false);
    setPatientAppointmentsError(null);
    setPatientProfileLoading(false);
    setPatientProfileError(null);
    setPatientTreatmentError(null);
    setPatientMedicineSales([]);
    setPatientMedicineHistoryLoading(false);
    setPatientMedicineHistoryError(null);
    setTreatmentHistoryLoading(false);
    setPatientPaymentRecords([]);
    setPatientPaymentHistoryLoading(false);
    setPatientPaymentHistoryError(null);
    setSelectedDoctorId('');
    setSelectedTeeth([]);
    setTreatmentHistory([]);
    setPatientFiles([]);
    setUseFlatRate(false); // Reset flat rate when closing patient
  };

  const renderAppBrand = (variant: 'mobile' | 'sidebar') => {
    if (appLogoUrl) {
      return (
        <img
          src={appLogoUrl}
          alt="Clinic logo"
          className={variant === 'mobile'
            ? 'max-h-12 max-w-[200px] object-contain'
            : 'max-h-[6.25rem] max-w-full object-contain'
          }
        />
      );
    }

    if (!appName) {
      return null;
    }

    return (
      <span className={`${variant === 'mobile' ? 'text-lg' : 'text-xl text-center'} font-black tracking-tight bg-gradient-to-r from-indigo-300 via-purple-300 to-pink-300 bg-clip-text text-transparent`}>
        {appName}
      </span>
    );
  };

  // Password recovery must stay on the login/reset screen even if this device
  // still has an older local auth session saved.
  if (isRecoveryFlowActive()) {
    return (
      <Suspense fallback={
        <div className="min-h-screen flex items-center justify-center bg-gray-50">
          <Loader2 className="animate-spin text-indigo-600 w-10 h-10" />
        </div>
      }>
        <LoginView onLoginSuccess={handleLoginSuccess} appName={appName} appLogoUrl={appLogoUrl} />
      </Suspense>
    );
  }

  // Show patient dashboard if patient is logged in
  if (isAuthenticated && auth.isPatient()) {
    return (
      <Suspense fallback={
        <div className="min-h-screen flex items-center justify-center bg-gray-50">
          <Loader2 className="animate-spin text-indigo-600 w-10 h-10" />
        </div>
      }>
        <PatientDashboardView onLogout={handleLogout} messagingEnabled={messagingEnabled} hoverTheme={hoverTheme} />
      </Suspense>
    );
  }

  // Show login if not authenticated
  if (!isAuthenticated) {
    return (
      <Suspense fallback={
        <div className="min-h-screen flex items-center justify-center bg-gray-50">
          <Loader2 className="animate-spin text-indigo-600 w-10 h-10" />
        </div>
      }>
        <LoginView onLoginSuccess={handleLoginSuccess} appName={appName} appLogoUrl={appLogoUrl} />
      </Suspense>
    );
  }

  if (error && !leanStaffStartup) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
        <div className="max-w-md w-full bg-white p-8 rounded-2xl shadow-xl text-center border border-red-100">
          <Activity className="w-16 h-16 text-red-500 mx-auto mb-4" />
          <h2 className="text-2xl font-bold text-gray-900 mb-2">Connection Error</h2>
          <p className="text-gray-600 mb-6">{error}</p>
          <button onClick={() => fetchInitialData()} className="w-full bg-indigo-600 text-white py-2 rounded-lg font-medium hover:bg-indigo-700">
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  const session = auth.getSession();
  const canAdminViewAllBranches = !!(session?.role === 'admin' && !session?.location_id);
  const currentDoctor = isDoctor && session?.doctor_id
    ? doctors.find((doctor) => doctor.id === session.doctor_id) || null
    : null;
  const currentDoctorLocationIds = currentDoctor
    ? Array.from(new Set([...(currentDoctor.location_ids || []), currentDoctor.location_id].filter(Boolean)))
    : [];
  const restrictedAppointmentLocationId = isDoctor ? '' : getSessionRestrictedLocationId(session);
  const appointmentLocationOptions = isDoctor
    ? locations.filter((location) => currentDoctorLocationIds.includes(location.id))
    : restrictedAppointmentLocationId
      ? locations.filter((location) => location.id === restrictedAppointmentLocationId)
      : locations;
  const shouldShowAdminBadge = isAdmin && currentUser.trim().toLowerCase() !== 'admin';
  const isWorkspaceView = currentView === 'ai-assistant' || currentView === 'messaging' || currentView === 'patients' || currentView === 'appointments';
  const assistantDataReady = !leanStaffStartup || (startupScope === currentLocationId
    && !initialSyncActive && !lazyViewError && loadedLazyView === `${currentLocationId}:ai-assistant`);
  const editableAllowedTabs = resolveAllowedTabs('normal', newUserData.allowed_tabs).filter((tab) => (
    tab !== 'branch-switching' || !newUserData.location_id
  )) as ViewState[];
  const doctorMobileTabs: { key: ViewState; label: string; icon: React.ReactNode; isActive: boolean }[] = [
    {
      key: 'dashboard',
      label: 'Home',
      icon: <Home size={18} />,
      isActive: doctorActiveTab === 'dashboard'
    },
    {
      key: 'appointments',
      label: 'Appointments',
      icon: <Calendar size={18} />,
      isActive: doctorActiveTab === 'appointments'
    },
    {
      key: 'records',
      label: 'Records',
      icon: <ClipboardList size={18} />,
      isActive: doctorActiveTab === 'records'
    },
    {
      key: 'settings',
      label: 'Profile',
      icon: <Settings size={18} />,
      isActive: doctorActiveTab === 'settings'
    }
  ];
  const doctorViewTitle = 'Doctor Dashboard';
  return (
    <div className={isDoctor ? "min-h-screen bg-gray-50 flex flex-col" : "min-h-screen flex bg-gray-50 flex-col lg:flex-row"}>
      {/* Toast Notification */}
      {toast.show && (
        <Toast
          message={toast.message}
          type={toast.type}
          onClose={() => setToast({ ...toast, show: false })}
        />
      )}

      {isDoctor && (
        <header className="bg-white shadow-sm border-b border-gray-200 px-4 pt-6 pb-3 sticky top-0 z-40">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-base font-semibold text-gray-900 truncate">{doctorViewTitle}</h1>
              <p className="text-xs text-gray-500 truncate">{currentUser}</p>
            </div>
            <div className="flex items-center gap-2">
              {currentView === 'finance' && (
                <button
                  onClick={() => setCurrentView('appointments')}
                  className="px-3 py-2 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-semibold hover:bg-indigo-100 transition-colors"
                >
                  Back
                </button>
              )}
              <button
                onClick={() => { void handleLogout(); }}
                disabled={isLoggingOut}
                className="p-2 rounded-full bg-red-100 hover:bg-red-200 transition-colors disabled:opacity-60"
                aria-label="Logout"
              >
                {isLoggingOut ? <Loader2 className="w-4 h-4 text-red-600 animate-spin" /> : <LogOut className="w-4 h-4 text-red-600" />}
              </button>
            </div>
          </div>
        </header>
      )}
      
      {/* Mobile Header */}
      {!isDoctor && (
      <header data-mobile-app-header className="lg:hidden theme-nav-bg theme-nav-text p-4 flex items-center justify-between sticky top-0 z-50">
        {renderAppBrand('mobile')}
        <button 
          onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
          className="p-2 theme-nav-soft rounded-lg transition-colors"
        >
          {isMobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
        </button>
      </header>
      )}

      {/* Mobile Overlay */}
      {!isDoctor && isMobileMenuOpen && (
        <div 
          className="fixed inset-0 bg-black/50 z-40 lg:hidden transition-opacity"
          onClick={() => setIsMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar Navigation */}
      {!isDoctor && (
      <aside 
        style={{ width: isCompactScreen ? 'min(82vw, 320px)' : `${sidebarWidth}px` }}
        className={`theme-nav-bg fixed lg:sticky top-0 h-screen z-50 lg:z-40 border-r theme-nav-border flex flex-col overflow-hidden transition-transform duration-300 lg:translate-x-0 ${isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <div className="p-8 flex items-center justify-center flex-shrink-0">
          {renderAppBrand('sidebar')}
        </div>
        
        <nav className="sidebar-scrollbar mt-2 px-6 space-y-2 flex-1 min-h-0 overflow-y-auto overscroll-contain pb-4">
          {canAccessView('dashboard') && <NavItem icon={<LayoutDashboard size={18} />} label="Overview" active={currentView === 'dashboard'} onClick={() => { setCurrentView('dashboard'); setIsMobileMenuOpen(false); }} />}
          {canAccessView('patients') && <NavItem icon={<Users size={18} />} label="Patients" active={currentView === 'patients'} onClick={() => { setCurrentView('patients'); setIsMobileMenuOpen(false); }} />}
          {canAccessView('appointments') && <NavItem icon={<Calendar size={18} />} label="Appointments" active={currentView === 'appointments'} onClick={() => { setCurrentView('appointments'); setIsMobileMenuOpen(false); }} />}
          {canAccessView('doctors') && <NavItem icon={<UserCheck size={18} />} label="Doctors" active={currentView === 'doctors'} onClick={() => { setCurrentView('doctors'); setIsMobileMenuOpen(false); }} />}
          
          <div className="pt-8 pb-2">
             <p className="px-3 text-[10px] font-black theme-nav-muted uppercase tracking-[0.2em] mb-4">Operations</p>
             {canAccessView('treatments') && (
               <NavItem icon={<Stethoscope size={18} />} label="Service Menu" active={currentView === 'treatments'} onClick={() => { setCurrentView('treatments'); setIsMobileMenuOpen(false); }} />
             )}
             {canAccessView('material-cost') && (
                <NavItem icon={<Package size={18} />} label="MLS" active={currentView === 'material-cost'} onClick={() => { setCurrentView('material-cost'); setIsMobileMenuOpen(false); }} />
             )}
             {canAccessView('records') && (
               <NavItem icon={<ClipboardList size={18} />} label={isDoctor ? 'Patient Records' : 'Audit Log'} active={currentView === 'records'} onClick={() => { setRecordsInitialFilter('all'); setCurrentView('records'); setIsMobileMenuOpen(false); }} />
             )}
             {canAccessView('finance') && <NavItem icon={<CreditCard size={18} />} label="Clinical Focus" active={currentView === 'finance'} onClick={() => { setCurrentView('finance'); setIsMobileMenuOpen(false); }} />}
             {canAccessView('expenses') && (
               <NavItem icon={<DollarSign size={18} />} label="Expenses" active={currentView === 'expenses'} onClick={() => { setCurrentView('expenses'); setIsMobileMenuOpen(false); }} />
             )}
             {canAccessView('inventory') && (
               <NavItem icon={<Package size={18} />} label="Inventory" active={currentView === 'inventory'} onClick={() => { setCurrentView('inventory'); setIsMobileMenuOpen(false); }} />
             )}
             {canAccessView('messaging') && (
               <NavItem icon={<MessageCircle size={18} />} label={isDoctor ? 'Admin Chat' : 'Messaging'} active={currentView === 'messaging'} onClick={() => { setCurrentView('messaging'); setIsMobileMenuOpen(false); }} />
             )}
             {canAccessView('ai-assistant') && <NavItem icon={<Sparkles size={18} />} label="AI Assistant" active={currentView === 'ai-assistant'} onClick={() => { setCurrentView('ai-assistant'); setIsMobileMenuOpen(false); }} />}
          </div>
          
          <div className="pt-8 pb-2">
             <p className="px-3 text-[10px] font-black theme-nav-muted uppercase tracking-[0.2em] mb-4">System</p>
             {canAccessView('users') && (
               <NavItem icon={<Shield size={18} />} label="Users" active={currentView === 'users'} onClick={() => { setCurrentView('users'); setIsMobileMenuOpen(false); }} />
             )}
             {canAccessView('settings') && (
               <NavItem icon={<Settings size={18} />} label={isDoctor ? 'Profile' : 'Settings'} active={currentView === 'settings'} onClick={() => { setCurrentView('settings'); setIsMobileMenuOpen(false); }} />
             )}
             {!isAdmin && !isDoctor && canAccessView('branch-switching') && (
               <NavItem icon={<MapPin size={18} />} label="Change Branch" active={currentView === 'branch-switching'} onClick={() => { setCurrentView('branch-switching'); setIsMobileMenuOpen(false); }} />
             )}
          </div>
        </nav>

        <div className="p-8 pt-4 flex-shrink-0 border-t theme-nav-border">
           <div className="p-4 theme-nav-soft rounded-2xl border theme-nav-border">
              <p className="text-[10px] theme-nav-muted font-bold uppercase tracking-wider mb-2">Logged in as</p>
              <div className="flex items-center justify-between">
                 <span className="text-xs theme-nav-text font-medium">{currentUser}</span>
                 {shouldShowAdminBadge && (
                   <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/20 text-purple-300 uppercase">Admin</span>
                 )}
              </div>
              <button
                onClick={() => { void handleLogout(); }}
                disabled={isLoggingOut}
                className="mt-3 w-full flex items-center justify-center gap-2 px-3 py-2 theme-nav-bg hover:opacity-90 theme-nav-text rounded-lg text-xs font-medium transition-colors disabled:opacity-60"
              >
                {isLoggingOut ? <Loader2 size={14} className="animate-spin" /> : <LogOut size={14} />}
                {isLoggingOut ? 'Logging out...' : 'Logout'}
              </button>
              <p className="mt-3 text-center text-[10px] theme-nav-muted">Version {APP_VERSION}</p>
           </div>
        </div>
        
        {/* Resize Handle */}
        <div
          onMouseDown={handleMouseDown}
          className="absolute top-0 right-0 hidden h-full w-1 cursor-col-resize transition-colors hover:bg-indigo-500 lg:block z-30"
          style={{ 
            backgroundColor: isResizing ? '#6366f1' : 'transparent'
          }}
        />
      </aside>
      )}

      <main className={isDoctor ? "flex min-w-0 flex-1 flex-col p-0 pb-32" : isWorkspaceView ? "flex min-w-0 flex-1 flex-col p-0 lg:h-screen overflow-hidden" : "flex-1 min-w-0 p-3 md:p-5"}>
        <div className={isDoctor || isWorkspaceView ? "flex min-h-0 flex-1 flex-col" : "w-full"}>
          <Suspense fallback={<div className="flex justify-center p-20"><Loader2 className="animate-spin text-indigo-600 w-10 h-10" /></div>}>
            {leanStaffStartup && (startupScope !== currentLocationId || initialSyncActive || (currentView !== 'material-cost' && currentView !== 'ai-assistant' && currentView !== 'dashboard' && (lazyViewError || loadedLazyView !== `${currentLocationId}:${currentView}`))) ? (
              <div className="flex flex-col items-center gap-3 p-12" role={lazyViewError || error ? 'alert' : 'status'}>
                {lazyViewError || error ? <>
                  <p className="text-red-700">{lazyViewError || error}</p>
                  <button type="button" className="rounded-lg bg-indigo-600 px-4 py-2 text-white" onClick={() => {
                    if (startupScope !== currentLocationId) void fetchInitialData(currentLocationId || undefined);
                    else setLazyViewRevision((value) => value + 1);
                  }}>Retry</button>
                </> : currentView === 'expenses' ? <ExpensesLoadProgress stages={startupScope === currentLocationId && !initialSyncActive ? expenseLoadStages : null} /> : <><Loader2 className="animate-spin text-indigo-600" /><p>Loading {currentView === 'finance' ? 'patient chart' : currentView}...</p></>}
              </div>
            ) : <>
            {leanStaffStartup && error && <div role="alert" className="m-3 rounded-lg bg-amber-50 p-3 text-amber-900">{error}<button type="button" className="ml-3 underline" onClick={() => void fetchInitialData(currentLocationId || undefined)}>Refresh</button></div>}
            {leanStaffStartup && currentView === 'finance' && (patientProfileError || patientAppointmentsError) && <div role="alert" className="m-3 rounded-lg bg-red-50 p-3 text-red-700">{patientProfileError || patientAppointmentsError}<button type="button" className="ml-3 underline" onClick={() => selectedPatient && handlePatientSelect(selectedPatient, { preserveDraft: true })}>Retry patient details</button></div>}
            {currentView === 'dashboard' && canAccessView('dashboard') && (
              isDoctor ? (
                <DoctorHomeView
                  appointments={appointments}
                  treatmentRecords={globalRecords}
                  patients={patients}
                  locations={locations}
                  activeLocationIds={currentDoctorLocationIds}
                  specialDoctorFees={doctorSpecialFees}
                  onSelectPatient={handlePatientSelect}
                  onOpenAppointmentsForDate={handleOpenDoctorAppointmentsForDate}
                />
              ) : (
                <DashboardView
                  patients={dashboardPatients}
                  appointments={dashboardAppointments}
                  treatmentRecords={dashboardRecords}
                  expenses={dashboardExpenses}
                  paymentRecords={dashboardPayments}
                  currency={currency}
                  locations={locations}
                  selectedLocationId={dashboardLocationId}
                  allBranchesValue={ALL_BRANCHES_VALUE}
                  canViewAllBranches={canAdminViewAllBranches}
                  onLocationChange={handleDashboardLocationChange}
                  reportRange={dashboardRange}
                  onRangeChange={(dateFrom, dateTo) => {
                    const range = { dateFrom, dateTo };
                    setDashboardLoading(true);
                    setLazyViewError(null);
                    setDashboardRange(range);
                    if (!leanStaffStartup) void fetchDashboardData(dashboardLocationId, undefined, undefined, range);
                  }}
                  onLoadRecalls={async () => {
                    const restrictedScope = getSessionRestrictedLocationId(auth.getSession());
                    const queryScope = restrictedScope || (dashboardLocationId === ALL_BRANCHES_VALUE ? undefined : dashboardLocationId);
                    const key = `navigation:${getClinicCacheScope()}:recalls:${queryScope || 'all'}`;
                    return dataCache.getOrLoad(key, async () => {
                      const [patients, appointments] = await Promise.all([
                        api.patients.getAll(undefined, { throwOnError: true }),
                        api.appointments.getAll(queryScope, { throwOnError: true })
                      ]);
                      return { patients, appointments };
                    }, 30_000);
                  }}
                  loadError={lazyViewError || undefined}
                  onRetry={() => {
                    if (leanStaffStartup) setLazyViewRevision(value => value + 1);
                    else {
                      setLazyViewError(null);
                      void fetchDashboardData(dashboardLocationId);
                    }
                  }}
                  onUpdateCancellationOutcome={handleUpdateCancellationOutcome}
                  onLoadTreatmentAnalysis={async (dateFrom, dateTo) => {
                    const session = auth.getSession();
                    const restrictedLocationId = getSessionRestrictedLocationId(session);
                    const queryLocationId = restrictedLocationId || (dashboardLocationId === ALL_BRANCHES_VALUE ? undefined : dashboardLocationId);
                    return api.treatments.getAnalysisRecords({ locationId: queryLocationId, dateFrom, dateTo });
                  }}
                  onLoadMonthlyReport={async (dateFrom, dateTo, onProgress) => {
                    const session = auth.getSession();
                    const restrictedLocationId = getSessionRestrictedLocationId(session);
                    const queryLocationId = restrictedLocationId || (dashboardLocationId === ALL_BRANCHES_VALUE ? undefined : dashboardLocationId);
                    onProgress({ percent: 8, label: 'Loading treatments & period payments…' });
                    const periodPayments = await api.finance.getMonthlyReportPeriodPayments({
                      locationId: queryLocationId,
                      dateFrom,
                      dateTo
                    });
                    const periodPaymentPatientIds = Array.from(new Set(periodPayments.map(payment => payment.patientId).filter(Boolean)));
                    const { records, allocationRecords } = await api.treatments.getMonthlyReportRecords({
                      locationId: queryLocationId,
                      dateFrom,
                      dateTo,
                      extraPatientIds: periodPaymentPatientIds,
                      onProgress: (completed, total) => onProgress({
                        percent: 14 + Math.round((completed / Math.max(total, 1)) * 31),
                        label: `Loading treatment history ${completed}/${total}…`
                      })
                    });
                    onProgress({ percent: 45, label: 'Treatment history loaded' });
                    const patientIds = Array.from(new Set([
                      ...records.map(record => record.patient_id).filter(Boolean),
                      ...periodPaymentPatientIds
                    ]));
                    const [historyPayments, costSummaries] = await Promise.all([
                      api.finance.getMonthlyReportPayments({
                        locationId: queryLocationId,
                        dateTo,
                        patientIds,
                        onProgress: (completed, total) => onProgress({
                          percent: 45 + Math.round((completed / Math.max(total, 1)) * 20),
                          label: `Loading payments ${completed}/${total}…`
                        })
                      }),
                      api.materialCosts.getTotalsByTreatmentIds(records.map(record => record.id), {
                        requireCostTables: true,
                        onProgress: (completed, total) => onProgress({
                          percent: 45 + Math.round((completed / Math.max(total, 1)) * 38),
                          label: `Loading treatment costs ${completed}/${total}…`
                        })
                      })
                    ]);
                    const payments = [...periodPayments, ...historyPayments];
                    onProgress({ percent: 86, label: 'Calculating balances and profit…' });
                    const { buildMonthlyReport } = await import('./utils/monthlyReport');
                    const report = buildMonthlyReport({ records, allocationRecords, payments, costSummaries, dateFrom, dateTo });
                    onProgress({ percent: 92, label: 'Report calculations complete' });
                    return report;
                  }}
                  onSelectPatient={handlePatientSelect}
                  loading={loading || initialSyncActive || dashboardLoading || (leanStaffStartup && !lazyViewError && loadedLazyView !== `${currentLocationId}:dashboard`)}
                  syncProgress={initialSyncActive ? initialSyncProgress : null}
                />
              )
            )}
            {currentView === 'patients' && canAccessView('patients') && <PatientsView 
                activeLocationId={currentLocationId || undefined}
                patients={patients} 
                patientTypes={patientTypes}
                locations={locations}
                appointments={leanStaffStartup ? directoryHistoryAppointments : appointments}
                loading={loading} 
                backgroundLoading={patientsBackgroundLoading}
                searchResults={patientSearchResults}
                searching={patientSearching}
                onSearchChange={handlePatientSearch}
                currency={currency} 
                onRefresh={async () => { await fetchInitialData(currentLocationId || undefined); }}
                loyaltyEnabled={loyaltyEnabled} 
                loyaltyRules={loyaltyRules}
                doctors={doctors}
                treatmentTypes={treatmentTypes}
                treatmentRecords={leanStaffStartup ? directoryHistoryRecords : globalRecords}
                historyReady={!leanStaffStartup || historyScope === currentLocationId}
                historyLoading={historyLoading}
                historyProgress={historyProgress}
                historyError={historyError}
                onLoadHistory={loadDirectoryHistory}
                onSelectPatient={handlePatientSelect} 
                onAddPatient={() => {
                  setNewPatientData({
                    name: '',
                    email: '',
                    phone: '',
                    medicalHistory: '',
                    password: '',
                    age: undefined,
                    address: '',
                    city: '',
                    township: '',
                    patient_type: activePatientTypeOptions[0] || DEFAULT_PATIENT_TYPE_NAME,
                    location_id: currentLocationId || ''
                  });
                  setShowPatientCreationDate(false);
                  setPatientCreationDate(toLocalDateInputValue());
                  setShowPatientModal(true);
                }}
                onExportPDF={async () => {
                   const [freshPatients, freshTreatmentRecords] = await Promise.all([
                     api.patients.getAll(undefined),
                     api.treatments.getAllRecords(currentLocationId || undefined)
                   ]);
                   const { exportPatientsToPDF } = await import('./utils/pdfExport');
                    exportPatientsToPDF(freshPatients, currency, freshTreatmentRecords);
                }}
                onExportExcel={async () => {
                   const [freshPatients, freshTreatmentRecords] = await Promise.all([
                     api.patients.getAll(undefined),
                     api.treatments.getAllRecords(currentLocationId || undefined)
                   ]);
                   const { exportPatientsToExcel } = await import('./utils/excelExport');
                    await exportPatientsToExcel(freshPatients, currency, freshTreatmentRecords);
                }}
                onUpdatePatient={async (id, data) => {
                  try {
                    const updatedPatient = await api.patients.update(id, data);
                    setPatients((previous) => mergePatientsById(previous, [updatedPatient]));
                    setSelectedPatient((previous) => previous?.id === id ? { ...previous, ...updatedPatient } : previous);
                    alert('Patient profile updated successfully!');
                  } catch (err: any) {
                    if (err?.message?.includes('Cannot transfer branch: Patient has existing records')) {
                      throw err;
                    }
                    alert('Error: ' + err.message);
                    throw err;
                  }
                }}
                onDeletePatient={handleDeletePatient}
                onRedeemPoints={(patient, points, amount) => handleRedeemPoints(points, amount, patient)}
                onUpdatePatientAuth={async (patient, password) => {
                  try {
                    await api.patients.updateAccount(patient.id, patient.email || null, password, patient.phone || null);
                    alert('Patient portal account updated successfully!');
                    fetchInitialData(); // Refresh to update has_account status
                  } catch (err: any) {
                    alert('Error: ' + err.message);
                  }
                }}
                patientToEdit={patientToEditFromAppointment}
                onPatientEditHandled={() => setPatientToEditFromAppointment(null)}
            />}
            {currentView === 'appointments' && canAccessView('appointments') && <AppointmentsView
                appointments={appointmentPageAppointments}
                patients={patients}
                activeLocationId={currentLocationId || undefined}
                doctors={doctors}
                treatmentTypes={treatmentTypes}
                loading={appointmentPageLoading}
                loadError={appointmentPageError}
                totalAppointments={appointmentPageTotal}
                onQueryChange={loadAppointmentPage}
                onRefresh={() => setAppointmentPageRefreshKey((key) => key + 1)}
                canCorrectDoctor={isAdmin}
                onPreviewDoctorCorrection={async (appointmentId) => {
                  const session = auth.getSession();
                  if (session?.role !== 'admin' || !session.staffAuthToken) {
                    throw new Error('A valid administrator session is required. Sign in again and retry.');
                  }
                  return api.appointments.getDoctorCorrectionPreview(appointmentId, {
                    userId: session.userId,
                    authToken: session.staffAuthToken
                  });
                }}
                onCorrectDoctor={async (input) => {
                  const session = auth.getSession();
                  if (session?.role !== 'admin' || !session.staffAuthToken) {
                    throw new Error('A valid administrator session is required. Sign in again and retry.');
                  }
                  const result = await api.appointments.correctDoctor({
                    ...input,
                    actor: { userId: session.userId, authToken: session.staffAuthToken }
                  });
                  setAppointmentPageRefreshKey((key) => key + 1);
                  setToast({
                    message: `Doctor corrected successfully. ${result.updated_treatment_count} treatment record${result.updated_treatment_count === 1 ? '' : 's'} updated.`,
                    type: 'success',
                    show: true
                  });
                  void fetchInitialData(currentLocationId || undefined).catch((refreshError) => {
                    console.warn('Doctor correction succeeded, but background data refresh failed:', refreshError);
                  });
                  return result;
                }}
                onAddAppointment={() => {setEditingAppointment(null); resetAppointmentForm(); setShowAppointmentModal(true)}} 
                onEditAppointment={(apt) => {
                  const clinicalPlan = parseAppointmentClinicalFocus(apt.notes);
                  setEditingAppointment(apt);
                  setAppointmentPatientMode(apt.patient_id ? 'registered' : 'lead');
                  setNewAppointmentData({
                    date: apt.date,
                    time: apt.time,
                    type: apt.type || '',
                    status: apt.status,
                    patient_id: apt.patient_id || '',
                    doctor_id: apt.doctor_id,
                    location_id: apt.location_id || currentLocationId || '',
                    notes: apt.notes,
                    guest_name: apt.guest_name || '',
                    guest_phone: apt.guest_phone || '',
                    guest_email: '',
                    guest_age: '',
                    guest_address: '',
                    guest_password: '',
                    guest_source: apt.guest_source || '',
                    guest_notes: apt.guest_notes || ''
                  });
                  setDoctorSearchQuery(apt.doctor_name || '');
                  setShowDoctorDropdown(false);
                  setAppointmentClinicalFocus(clinicalPlan.clinicalFocus || apt.type || '');
                  setAppointmentGeneralNotes(clinicalPlan.notes || '');
                  setAppointmentRescheduleReasonPreset('Patient did not arrive');
                  setAppointmentRescheduleReasonCustom('');
                  setShowAppointmentModal(true);
                }} 
                onDeleteAppointment={handleDeleteAppointment} 
                onUpdateStatus={handleUpdateAppointmentStatus} 
                currency={currency}
                onViewChart={handleViewAppointmentChart}
                onSelectPatient={handlePatientSelect}
                onEditPatientInfo={handleEditAppointmentPatientInfo}
                onConvertLead={handleConvertLeadAppointment}
                onOpenAppointmentLog={canAccessView('records') && !isDoctor ? () => {
                  setRecordsInitialFilter('appointments');
                  setCurrentView('records');
                } : undefined}
                canCreate={!isDoctor}
                canEdit={!isDoctor}
                canDelete={!isDoctor}
                canViewChart={true}
                canExport={!isDoctor}
                uiStyle={isDoctor || isCompactScreen ? 'cards' : 'table'}
                initialDateQuickFilter={appointmentsInitialDateQuickFilter}
                onExportPDF={async () => {
                   const freshAppointments = await api.appointments.getAll(currentLocationId || undefined);
                   const { exportAppointmentsToPDF } = await import('./utils/pdfExport');
                   exportAppointmentsToPDF(freshAppointments);
                }}
                onExportExcel={async () => {
                   const freshAppointments = await api.appointments.getAll(currentLocationId || undefined);
                   const { exportAppointmentsToExcel } = await import('./utils/excelExport');
                   await exportAppointmentsToExcel(freshAppointments);
                }}
            />}
            {currentView === 'doctors' && canAccessView('doctors') && <DoctorsView doctors={doctors} loading={loading || initialSyncActive} syncProgress={initialSyncActive ? initialSyncProgress : null} currency={currency} onRefresh={async () => { await fetchInitialData(currentLocationId || undefined); }} onAdd={() => {setEditingDoctor(null); setNewDoctorData({ name: '', email: '', phone: '', specialization: 'General', commission_type: 'percentage', password: '', commission_percentage: 0, commission_per_visit: 0, schedules: [], location_id: currentLocationId || '', location_ids: currentLocationId ? [currentLocationId] : [] }); resetDoctorCommissionEditor(); setShowDoctorModal(true)}} onEdit={(doc) => {setEditingDoctor(doc); setNewDoctorData({ ...doc, location_ids: doc.location_ids || [doc.location_id].filter(Boolean), specialization: doc.specialization || 'General', password: '' }); resetDoctorCommissionEditor(); setShowDoctorModal(true)}} onDelete={handleDeleteDoctor} />}
            {currentView === 'treatments' && canAccessView('treatments') && <TreatmentConfigView treatmentTypes={treatmentTypes} currency={currency} loading={loading} syncProgress={(!treatmentTypesReady && initialSyncActive) ? initialSyncProgress : null} onRefresh={async () => { await fetchInitialData(currentLocationId || undefined); }} onAdd={() => {setEditingTreatmentType(null); setNewTreatmentTypeData({ name: '', cost: 0, category: '' }); setShowTreatmentTypeModal(true)}} onEdit={(t) => {setEditingTreatmentType(t); setNewTreatmentTypeData(t); setShowTreatmentTypeModal(true)}} onDelete={(id) => { const treatment = treatmentTypes.find(t => t.id === id); if (treatment) { setServiceToDelete({ id: treatment.id, name: treatment.name }); setDeleteServiceConfirmOpen(true); } }} />}
            {currentView === 'material-cost' && canAccessView('material-cost') && (databaseFilteredDirectories ? <MaterialCostView
              key={currentLocationId}
              records={mlsRecords}
              doctors={doctors}
              paymentRecords={mlsPayments}
              allocationPayments={mlsAllocationPayments}
              loading={loading || mlsPageLoading || (mlsScope !== currentLocationId && !mlsSyncError)}
              loadError={mlsSyncError}
              totalItems={mlsTotal}
              onQueryChange={handleMlsQueryChange}
              initialQuery={mlsQuery}
              currency={currency}
              canManageMaterials={canManageMaterialCosts(session?.role, session?.allowed_tabs)}
              onRefresh={async () => {
                invalidateMaterialCostCaches();
                setMlsSyncError(null);
              }}
              onCostsSaved={refreshDatabaseMlsAfterCostSave}
            /> : <MaterialCostView
              key={currentLocationId}
              records={mlsRecords}
              doctors={doctors}
              paymentRecords={mlsPayments}
              allocationPayments={mlsAllocationPayments}
              initialDateRange={mlsDateRange}
              onDateRangeChange={handleMlsDateRangeChange}
              loadProgress={mlsLoadProgress}
              loading={loading || mlsPageLoading || (!mlsSyncError && (mlsScope !== currentLocationId || mlsLoadedDateKey !== JSON.stringify(mlsDateRange)))}
              loadError={mlsSyncError}
              currency={currency}
              canManageMaterials={canManageMaterialCosts(session?.role, session?.allowed_tabs)}
              onRefresh={async () => { invalidateMaterialCostCaches(); setMlsSyncError(null); }}
              onCostsSaved={refreshMlsAfterCostSave}
            />)}
            {currentView === 'records' && canAccessView('records') && <RecordsView records={auditRecords} appointments={auditAppointments} rescheduleLogs={auditRescheduleLogs} payments={auditPayments} loading={auditLoading} loadError={auditLoadError} onQueryChange={databaseFilteredDirectories ? loadDatabaseAuditLog : loadAuditLog} legacyPaymentsNotice={databaseFilteredDirectories && !isDoctor && readPaymentRecords().some((payment) => payment.location_id === currentLocationId)} directoryMeta={databaseFilteredDirectories ? auditDirectoryMeta : undefined} displayRows={databaseFilteredDirectories ? auditDisplayRows : undefined} onExportAll={databaseFilteredDirectories ? exportAuditLog : undefined} onRefresh={() => setAuditRefreshKey((key) => key + 1)} onDeleteAll={isDoctor ? () => alert('Doctor accounts cannot delete patient records.') : handleDeleteAllRecords} currency={currency} isDoctor={isDoctor} initialFilter={recordsInitialFilter} onOpenPaymentReceipt={handleOpenStoredPaymentReceipt} canEditPayments={isAdmin && !isDoctor} onPaymentCorrected={handlePaymentCorrected} onPaymentVoided={handlePaymentVoided} cacheScope={getClinicCacheScope()} cacheRevision={materialCostCacheRevision} />}
            {currentView === 'inventory' && canAccessView('inventory') && <InventoryView medicines={medicines} topSelling={topSellingMedicines} loading={loading} syncProgress={(!medicinesReady && initialSyncActive) ? initialSyncProgress : null} currency={currency} onRefresh={() => fetchMedicines(true)} onAdd={() => {setEditingMedicine(null); setNewMedicineData({ name: '', description: '', unit: 'pack', item_type: 'Medicine', price: 0, stock: 0, min_stock: 0, quantity_step: 1, category: '' }); setShowMedicineModal(true)}} onEdit={(med) => {setEditingMedicine(med); setNewMedicineData(med); setShowMedicineModal(true)}} onDelete={handleDeleteMedicine} />}
            {currentView === 'expenses' && canAccessView('expenses') && (
              <ExpensesView
                expenses={expenses}
                treatmentRecords={globalRecords}
                medicineSales={medicineSales}
                locations={locations}
                currentLocationId={currentLocationId}
                loading={loading}
                currency={currency}
                onRefresh={async () => {
                  if (leanStaffStartup) {
                    invalidateNavigationCache();
                    setLoadedLazyView('');
                    setExpenseLoadStages(null);
                    setLazyViewRevision(value => value + 1);
                  } else await Promise.all([fetchExpenses(true), fetchMedicineSales(true)]);
                }}
                onAdd={() => {setEditingExpense(null); setNewExpenseData(getDefaultExpenseFormData()); setShowExpenseModal(true);}}
                onEdit={(expense) => {setEditingExpense(expense); setNewExpenseData({ description: expense.description, amount: expense.amount, category: expense.category, date: expense.date }); setShowExpenseModal(true);}}
                onDelete={handleDeleteExpense}
              />
            )}
            {currentView === 'users' && canAccessView('users') && <UsersView users={users} loading={loading} isAdmin={isAdmin} onRefresh={async () => { await fetchUsers(); }} onAdd={() => {setEditingUser(null); setUserFormError(null); setNewUserData(getDefaultUserFormData()); setShowUserModal(true)}} onEdit={(user) => {setEditingUser(user); setUserFormError(null); setNewUserData({ username: user.username, password: '', role: user.role, location_id: user.location_id, allowed_tabs: resolveAllowedTabs(user.role, user.allowed_tabs) }); setShowUserModal(true)}} onDelete={handleDeleteUser} />}
            {currentView === 'settings' && canAccessView('settings') && (
              isDoctor ? (
                <DoctorProfileView
                  doctor={currentDoctor}
                  loading={loading}
                  onSave={handleUpdateDoctorProfile}
                  hoverTheme={hoverTheme}
                />
              ) : (
                <SettingsView
                    currency={currency}
                    onCurrencyChange={handleCurrencyChange}
                    locations={auth.getSession()?.location_id
                      ? locations.filter((location) => location.id === auth.getSession()?.location_id)
                      : locations}
                    currentLocationId={currentLocationId}
                    onLocationChange={handleLocationChange}
                    onAddLocation={handleCreateLocation}
                    onUpdateLocation={handleUpdateLocation}
                    onDeleteLocation={handleDeleteLocation}
                    loyaltyRules={loyaltyRules}
                    onUpdateLoyaltyRule={handleUpdateLoyaltyRule}
                    onCreateLoyaltyRule={handleCreateLoyaltyRule}
                    onDeleteLoyaltyRule={handleDeleteLoyaltyRule}
                    onResetAllLoyaltyPoints={handleResetAllLoyaltyPoints}
                    loyaltyEnabled={loyaltyEnabled}
                    onToggleLoyalty={handleToggleLoyalty}
                    messagingEnabled={messagingEnabled}
                    onToggleMessaging={handleToggleMessaging}
                    onRemoveAllMessages={handleRemoveAllMessages}
                    clinicalFeeEnabled={clinicalFeeEnabled}
                    clinicalFeeNewPatientAmount={clinicalFeeNewPatientAmount}
                    clinicalFeeReturningPatientAmount={clinicalFeeReturningPatientAmount}
                    onSaveClinicalFeeSettings={handleSaveClinicalFeeSettings}
                    autoOnpPatientTypeEnabled={autoOnpPatientTypeEnabled}
                    onAutoOnpPatientTypeChange={handleAutoOnpPatientTypeChange}
                    autoOptPatientTypeEnabled={autoOptPatientTypeEnabled}
                    onAutoOptPatientTypeChange={handleAutoOptPatientTypeChange}
                    patientTypes={patientTypes}
                    appointmentTypes={appointmentTypes}
                    onCreatePatientType={async (data) => {
                      await api.patientTypes.create(data);
                      invalidateNavigationCache();
                      setPatientTypes(await api.patientTypes.getAll());
                    }}
                    onUpdatePatientType={async (id, data) => {
                      await api.patientTypes.update(id, data);
                      setPatientTypes(await api.patientTypes.getAll());
                      await fetchInitialData(currentLocationId || undefined);
                    }}
                    onDeletePatientType={async (id) => {
                      await api.patientTypes.delete(id);
                      invalidateNavigationCache();
                      setPatientTypes(await api.patientTypes.getAll());
                    }}
                    onCreateAppointmentType={async (data) => {
                      await api.appointmentTypes.create(data);
                      invalidateNavigationCache();
                      setAppointmentTypes(await api.appointmentTypes.getAll());
                    }}
                    onUpdateAppointmentType={async (id, data) => {
                      await api.appointmentTypes.update(id, data);
                      invalidateNavigationCache();
                      setAppointmentTypes(await api.appointmentTypes.getAll());
                    }}
                    onDeleteAppointmentType={async (id) => {
                      await api.appointmentTypes.delete(id);
                      invalidateNavigationCache();
                      setAppointmentTypes(await api.appointmentTypes.getAll());
                    }}
                    isAdmin={isAdmin}
                    appName={appName}
                    appLogoUrl={appLogoUrl}
                    onSaveAppName={handleSaveAppName}
                    onUploadAppLogo={handleUploadAppLogo}
                    onDeleteAppLogo={handleDeleteAppLogo}
                    branchReceiptIdentity={settingsReceiptIdentity}
                    branchReceiptIdentityLoading={settingsReceiptIdentityLoading}
                    onReceiptIdentityBranchChange={handleReceiptIdentityBranchChange}
                    onSaveBranchReceiptIdentity={handleSaveBranchReceiptIdentity}
                    receiptSize={receiptSize}
                    onReceiptSizeChange={handleReceiptSizeChange}
                    hoverTheme={hoverTheme}
                    onHoverThemeChange={handleHoverThemeChange}
                />
              )
            )}
            {currentView === 'branch-switching' && !isAdmin && !isDoctor && canAccessView('branch-switching') && (
              <BranchSwitcherView
                locations={locations}
                currentLocationId={currentLocationId}
                onLocationChange={handleLocationChange}
              />
            )}
            {currentView === 'ai-assistant' && canAccessView('ai-assistant') && <AIAssistantView 
                key={`${getClinicCacheScope(currentLocationId)}:${initialDataFetchRequestRef.current}`}
                dataReady={assistantDataReady}
                dataError={lazyViewError}
                onRetryData={() => setLazyViewRevision((value) => value + 1)}
                patients={assistantDataReady ? assistantPatients : []}
                treatmentRecords={assistantDataReady ? assistantRecords : []}
                appointments={assistantDataReady ? assistantAppointments : []}
                doctors={assistantDataReady ? assistantDoctors : []}
                treatmentTypes={assistantDataReady ? assistantTreatmentTypes : []}
                users={users}
                medicines={assistantDataReady ? assistantMedicines : []}
                expenses={assistantDataReady ? assistantExpenses : []}
                medicineSales={assistantDataReady ? assistantMedicineSales : []}
                paymentRecords={assistantDataReady ? assistantPaymentRecords : []}
                locations={locations}
                currentLocationId={currentLocationId}
                canAccessAllLocations={false}
                currentAdminId={auth.getCurrentUser()?.userId}
                currency={currency}
                onDataRefresh={refreshAssistantData}
              />}
            {currentView === 'messaging' && canAccessView('messaging') && <MessagingView 
              patients={patients} 
              messagingEnabled={messagingEnabled}
              locationId={currentLocationId || undefined}
            />}
            {currentView === 'finance' && <ClinicalView 
                selectedPatient={selectedPatient} 
                patients={patients}
                locations={locations}
                doctors={doctors}
                selectedDoctorId={selectedDoctorId}
                selectedTeeth={selectedTeeth} 
                treatmentTypes={treatmentTypes} 
                treatmentHistory={treatmentHistory}
                treatmentHistoryLoading={treatmentHistoryLoading}
                treatmentHistoryError={patientTreatmentError}
                patientDetailsLoading={leanStaffStartup && (patientProfileLoading || patientAppointmentsLoading)}
                patientDetailsError={leanStaffStartup ? patientProfileError || patientAppointmentsError : null}
                medicineSales={patientMedicineSales}
                medicineHistoryLoading={patientMedicineHistoryLoading}
                medicineHistoryError={patientMedicineHistoryError}
                paymentRecords={patientPaymentRecords}
                paymentHistoryLoading={patientPaymentHistoryLoading}
                paymentHistoryError={patientPaymentHistoryError}
                paymentsAvailable={auth.getSession()?.role !== 'doctor'}
                patientFiles={patientFiles}
                uploadingFiles={uploading}
                useFlatRate={useFlatRate}
                currency={currency}
                onUploadFiles={handleUploadFiles}
                onUploadFilesWithProgress={handleUploadFilesWithProgress}
                onDeleteFile={handleDeleteFile}
                onToggleTooth={(id) => setSelectedTeeth(prev => prev.includes(id) ? prev.filter(t => t !== id) : [...prev, id])}
                onSelectTeeth={setSelectedTeeth}
                onDoctorChange={setSelectedDoctorId}
                onDeselectAll={() => setSelectedTeeth([])}
                onTreatmentSubmit={handleTreatmentSubmit}
                onPaymentRequest={handleOpenPaymentModal}
                onOpenPaymentReceipt={auth.getSession()?.role !== 'doctor' ? handleOpenStoredPaymentReceipt : undefined}
                onServiceFeeRequest={handleOpenServiceFeePayment}
                onClosePatient={handleClosePatient}
                onSelectPatient={handlePatientSelect}
                onOpenDirectory={() => setCurrentView('patients')}
                onGenerateReceipt={handleGenerateReceipt}
                onAddMedicines={handleAddMedicines}
                onToggleFlatRate={setUseFlatRate}
                onUndoTreatment={handleUndoTreatment}
                onUndoMedicineSale={handleUndoMedicineSale}
                onRedeemPoints={handleRedeemPoints}
                onUpdatePatient={async (id, data) => {
                  try {
                    const updatedPatient = await api.patients.update(id, data);
                    setPatients((previous) => mergePatientsById(previous, [updatedPatient]));
                    setSelectedPatient((previous) => previous?.id === id ? { ...previous, ...updatedPatient } : previous);
                  } catch (err: any) {
                    alert('Error: ' + err.message);
                  }
                }}
                onUpdateAccount={async (patient, password) => {
                  try {
                    await api.patients.updateAccount(patient.id, patient.email || null, password, patient.phone || null);
                    alert('Patient account updated successfully!');
                    fetchInitialData();
                  } catch (err: any) {
                    alert('Error: ' + err.message);
                  }
                }}
                onCreateAppointment={handleCreateAppointmentFromClinical}
                appointmentTypes={appointmentTypes}
                appointments={leanStaffStartup ? patientAppointments : appointments}
                loyaltyEnabled={loyaltyEnabled}
                compactToothSelector={true}
                doctorMobileView={isDoctor}
                loyaltyRules={loyaltyRules}
                loyaltyTransactions={loyaltyTransactions}
            />}
            </>}
          </Suspense>
        </div>
      </main>

      {isDoctor && (
        <nav
          className="fixed bottom-0 left-0 right-0 z-50 border-t border-gray-200 bg-white px-2 pt-2 pb-5"
        >
          {isTabPending && <div className="h-0.5 w-full bg-indigo-100"><div className="h-full w-1/3 bg-indigo-500 animate-pulse" /></div>}
          <div className="mx-auto flex max-w-md justify-around">
            {doctorMobileTabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => handleDoctorTabChange(tab.key)}
                className={`flex max-w-[80px] flex-1 flex-col items-center rounded-xl px-2 py-2 text-[10px] transition-colors ${
                  tab.isActive ? 'bg-indigo-50 text-indigo-600' : 'text-gray-500 hover:text-gray-700'
                }`}
                aria-label={tab.label}
              >
                <span className="mb-1 flex h-6 w-6 items-center justify-center">{tab.icon}</span>
                <span>{tab.label}</span>
              </button>
            ))}
          </div>
        </nav>
      )}

      {/* Modals */}
      {showPatientModal && (
        <Modal title={convertingLeadAppointment ? "Register New Patient" : "Register Clinical Patient"} onClose={() => { setShowPatientModal(false); setConvertingLeadAppointment(null); setPatientDuplicateWarning(null); setShowPatientCreationDate(false); setPatientCreationDate(toLocalDateInputValue()); }}>
          <form onSubmit={handleCreatePatient} className="space-y-6">
            {convertingLeadAppointment && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
                <p className="text-[10px] font-black uppercase tracking-widest text-amber-700">Linked Appointment</p>
                <p className="mt-1 text-sm font-bold text-amber-900">
                  {convertingLeadAppointment.date} at {convertingLeadAppointment.time}
                </p>
                <p className="mt-1 text-xs text-amber-700">
                  This patient profile will be linked back to the existing new patient appointment.
                </p>
              </div>
            )}

            <div className="rounded-2xl border border-indigo-100 bg-indigo-50/30 p-5">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-indigo-900">Account creation date</h3>
                  <p className="mt-1 text-xs text-indigo-600">
                    Defaults to today. Use a past date when entering an existing patient record.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowPatientCreationDate(current => !current);
                    setPatientCreationDate(current => current || toLocalDateInputValue());
                  }}
                  className="flex-none rounded-xl border border-indigo-200 bg-white px-3 py-2 text-xs font-bold text-indigo-700 transition-colors hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                  aria-expanded={showPatientCreationDate}
                  aria-controls="patient-creation-date-field"
                >
                  {showPatientCreationDate ? 'Use today' : 'Advanced'}
                </button>
              </div>
              {showPatientCreationDate && (
                <div id="patient-creation-date-field" className="mt-4">
                  <label htmlFor="patient-creation-date" className="block text-[10px] font-black uppercase tracking-wider text-indigo-700">
                    Creation date
                  </label>
                  <input
                    id="patient-creation-date"
                    type="date"
                    required
                    min="1900-01-01"
                    max={toLocalDateInputValue()}
                    value={patientCreationDate}
                    onChange={(event) => setPatientCreationDate(event.target.value)}
                    className="mt-1.5 w-full rounded-2xl border border-indigo-200 bg-white p-3 text-sm text-gray-900 transition-all focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/30"
                  />
                  <p className="mt-2 text-[11px] text-indigo-500">Future dates are not allowed.</p>
                </div>
              )}
            </div>

            {/* ═══ PERSONAL INFORMATION ═══ */}
            <div className="rounded-2xl border border-gray-100 bg-gray-50/50 p-5 space-y-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-700">
                <span className="w-1 h-5 bg-indigo-500 rounded-full"></span>
                Personal Information
              </h3>
              <Input label="Full Patient Name" required value={newPatientData.name} onChange={(e: any) => { setNewPatientData({...newPatientData, name: e.target.value}); setPatientDuplicateWarning(null); }} />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Age</label>
                  <input
                    type="number"
                    min="0"
                    max="150"
                    required
                    className="w-full border-gray-200 border rounded-2xl p-3 text-sm focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400 transition-all"
                    value={newPatientData.age ?? ''}
                    onChange={(e) => { setNewPatientData({...newPatientData, age: e.target.value ? parseInt(e.target.value, 10) : undefined}); setPatientDuplicateWarning(null); }}
                    onBlur={() => { void validateNewPatientDuplicate(); }}
                    placeholder="Enter age"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Patient Type</label>
                  <select
                    className="w-full border-gray-200 border rounded-2xl p-3 text-sm focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400 transition-all bg-white"
                    value={newPatientData.patient_type || activePatientTypeOptions[0] || DEFAULT_PATIENT_TYPE_NAME}
                    onChange={(e) => setNewPatientData({...newPatientData, patient_type: e.target.value})}
                  >
                    {patientTypeOptionsForNewPatient.map((patientType) => (
                      <option key={patientType} value={patientType}>{patientType}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* ═══ CONTACT DETAILS ═══ */}
            <div className="rounded-2xl border border-gray-100 bg-gray-50/50 p-5 space-y-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-700">
                <span className="w-1 h-5 bg-indigo-500 rounded-full"></span>
                Contact Details
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input label="Primary Email" type="email" value={newPatientData.email} onChange={(e: any) => setNewPatientData({...newPatientData, email: e.target.value})} />
                <Input label="Mobile Contact" required value={newPatientData.phone} onChange={(e: any) => { setNewPatientData({...newPatientData, phone: e.target.value}); setPatientDuplicateWarning(null); }} onBlur={() => { void validateNewPatientDuplicate(); }} />
              </div>
            </div>

            {isNewPatientAgeMissing && (
              <div role="alert" className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-800">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                <span>Please add the patient's age before finalizing registration.</span>
              </div>
            )}
            {patientDuplicateWarning && (
              <div role="alert" className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-800">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                <span>{patientDuplicateWarning}</span>
              </div>
            )}

            {/* ═══ LOCATION ═══ */}
            <div className="rounded-2xl border border-gray-100 bg-gray-50/50 p-5 space-y-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-700">
                <span className="w-1 h-5 bg-indigo-500 rounded-full"></span>
                Location
              </h3>
              <div>
                <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Branch / Location</label>
                <select
                  className="w-full border-gray-200 border rounded-2xl p-3 text-sm focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400 transition-all bg-white"
                  value={newPatientData.location_id || ''}
                  onChange={(e) => setNewPatientData({...newPatientData, location_id: e.target.value})}
                >
                  <option value="">Select a branch...</option>
                  {locations.map((loc) => (
                    <option key={loc.id} value={loc.id}>{loc.name}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">City</label>
                  <SearchableSelect
                    value={newPatientData.city || ''}
                    onChange={(selectedCity) => {
                      const allowedTownships = getTownshipsForCity(selectedCity);
                      const nextTownship = allowedTownships.includes(newPatientData.township || '') ? newPatientData.township : '';
                      setNewPatientData({ ...newPatientData, city: selectedCity, township: nextTownship });
                    }}
                    options={cityOptions}
                    placeholder="Select City"
                    emptyMessage="No city found"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Township</label>
                  <SearchableSelect
                    value={newPatientData.township || ''}
                    onChange={(selectedTownship) => setNewPatientData({ ...newPatientData, township: selectedTownship })}
                    options={townshipOptionsForNewPatient}
                    placeholder={newPatientData.city ? 'Select Township' : 'Select City first'}
                    emptyMessage={newPatientData.city ? 'No township found for this city' : 'Choose city first'}
                  />
                </div>
              </div>
            </div>

            {/* ═══ CLINICAL FEE INFO ═══ */}
            <div className="rounded-2xl border border-indigo-100 bg-indigo-50/50 p-5">
              <p className="text-[10px] font-black uppercase tracking-wide text-indigo-700 mb-2">Patient Service Fee</p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium text-gray-700">
                  The fee is shown during payment collection based on whether this patient is new or returning.
                </p>
                <span className="text-xs font-semibold text-indigo-700">
                  New patient: {formatCurrency(clinicalFeeNewPatientAmount, currency)}
                </span>
              </div>
              <p className={`mt-2 text-xs ${clinicalFeeEnabled ? 'text-indigo-700' : 'text-amber-700'}`}>
                {clinicalFeeEnabled
                  ? 'During payment collection, staff can continue with the suggested service fee or continue without it.'
                  : 'Patient service fees are currently disabled in Settings.'}
              </p>
            </div>

            {/* ═══ ADDRESS ═══ */}
            <div className="rounded-2xl border border-gray-100 bg-gray-50/50 p-5 space-y-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-700">
                <span className="w-1 h-5 bg-indigo-500 rounded-full"></span>
                Address
              </h3>
              <Input label="Street Address" placeholder="Street address" value={newPatientData.address || ''} onChange={(e: any) => setNewPatientData({...newPatientData, address: e.target.value})} />
            </div>

            {/* ═══ PATIENT PORTAL ACCOUNT ═══ */}
            <div className="rounded-2xl border border-indigo-100 bg-indigo-50/30 p-5 space-y-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-indigo-700">
                <span className="w-1 h-5 bg-indigo-500 rounded-full"></span>
                Patient Portal Account (Optional)
              </h3>
              <Input 
                label="Set Password" 
                type="password" 
                placeholder="Leave blank to create without account"
                value={newPatientData.password} 
                onChange={(e: any) => setNewPatientData({...newPatientData, password: e.target.value})} 
              />
              <p className="text-[11px] text-indigo-400">If set, patient can log in using their Name/Phone and this password.</p>
            </div>

            {/* ═══ MEDICAL HISTORY ═══ */}
            <div className="rounded-2xl border border-gray-100 bg-gray-50/50 p-5 space-y-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-700">
                <span className="w-1 h-5 bg-indigo-500 rounded-full"></span>
                Medical History
              </h3>
              <textarea className="w-full border-gray-200 border rounded-2xl p-4 text-sm focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400 transition-all min-h-[100px]" rows={4}
                value={newPatientData.medicalHistory} onChange={e => setNewPatientData({...newPatientData, medicalHistory: e.target.value})} />
            </div>
            <button 
              type="submit" 
              disabled={isSubmitting}
              className="w-full bg-indigo-600 hover:bg-indigo-700 text-white py-3.5 rounded-2xl font-semibold text-sm shadow-lg shadow-indigo-600/20 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
            >
              {isSubmitting ? 'Registering...' : 'Register Patient'}
            </button>
          </form>
        </Modal>
      )}

      {showAppointmentModal && (
        <Modal
          title={editingAppointment ? "Edit Appointment" : "New Appointment"}
          onClose={() => {setShowAppointmentModal(false); setEditingAppointment(null); resetAppointmentForm();}}
          maxWidthClassName="max-w-xl"
        >
          <form onSubmit={handleCreateAppointment} className="space-y-5">
            <div>
              <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Appointment For</label>
              <div className="grid grid-cols-2 gap-2 rounded-xl bg-gray-100 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setAppointmentPatientMode('registered');
                    setAppointmentDuplicateWarning(null);
                    setNewAppointmentData({
                      ...newAppointmentData,
                      guest_name: '',
                      guest_phone: '',
                      guest_email: '',
                      guest_age: '',
                      guest_address: '',
                      guest_password: '',
                      guest_source: '',
                      guest_notes: ''
                    });
                  }}
                  className={`rounded-lg px-3 py-2 text-xs font-bold transition-colors ${appointmentPatientMode === 'registered' ? 'bg-white text-indigo-700 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}
                >
                  Registered Patient
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAppointmentPatientMode('lead');
                    setAppointmentDuplicateWarning(null);
                    setNewAppointmentData({ ...newAppointmentData, patient_id: '' });
                  }}
                  className={`rounded-lg px-3 py-2 text-xs font-bold transition-colors ${appointmentPatientMode === 'lead' ? 'bg-white text-indigo-700 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}
                >
                  New Patient
                </button>
              </div>
            </div>

            {appointmentPatientMode === 'registered' ? (
              <div>
                <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Patient</label>
                <SearchableSelect
                  value={newAppointmentData.patient_id || ''}
                  onChange={handleAppointmentPatientChange}
                  options={appointmentPatientOptions}
                  onSearchChange={handleAppointmentPatientSearch}
                  loading={appointmentPatientSearching}
                  placeholder="Search all clinic patients by name or phone"
                  emptyMessage="No matching clinic patients"
                />
              </div>
            ) : (
              <div className="space-y-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Input
                    label="New Patient Name"
                    required
                    value={newAppointmentData.guest_name || ''}
                    onChange={(e: any) => { setNewAppointmentData({...newAppointmentData, guest_name: e.target.value}); setAppointmentDuplicateWarning(null); }}
                    placeholder="Name for follow-up"
                  />
                  <Input
                    label="New Patient Phone"
                    required
                    value={newAppointmentData.guest_phone || ''}
                    onChange={(e: any) => { setNewAppointmentData({...newAppointmentData, guest_phone: e.target.value}); setAppointmentDuplicateWarning(null); }}
                    onBlur={() => { void validateAppointmentLeadDuplicate(); }}
                    placeholder="09..."
                  />
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Input
                    label="New Patient Age"
                    type="number"
                    min="0"
                    value={newAppointmentData.guest_age || ''}
                    onChange={(e: any) => { setNewAppointmentData({...newAppointmentData, guest_age: e.target.value}); setAppointmentDuplicateWarning(null); }}
                    onBlur={() => { void validateAppointmentLeadDuplicate(); }}
                    placeholder="25"
                  />
                  <div>
                    <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">New Patient Source</label>
                    <select
                      className="w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500 bg-white"
                      value={newAppointmentData.guest_source || ''}
                      onChange={(e: any) => setNewAppointmentData({...newAppointmentData, guest_source: e.target.value})}
                    >
                      <option value="">Select source</option>
                      {leadSourceOptionsForAppointment.map(source => (
                        <option key={source} value={source}>{source}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Input
                    label="New Patient Email"
                    type="email"
                    value={newAppointmentData.guest_email || ''}
                    onChange={(e: any) => setNewAppointmentData({...newAppointmentData, guest_email: e.target.value})}
                    placeholder="Optional email for portal login"
                  />
                  <Input
                    label="Portal Password"
                    type="password"
                    minLength={4}
                    value={newAppointmentData.guest_password || ''}
                    onChange={(e: any) => setNewAppointmentData({...newAppointmentData, guest_password: e.target.value})}
                    placeholder="Optional password for patient portal"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">New Patient Address</label>
                  <textarea
                    className="w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent bg-white"
                    rows={2}
                    value={newAppointmentData.guest_address || ''}
                    onChange={(e: any) => setNewAppointmentData({...newAppointmentData, guest_address: e.target.value})}
                    placeholder="Patient address for registration"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">New Patient Follow-up Notes</label>
                  <textarea
                    className="w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent bg-white"
                    rows={2}
                    value={newAppointmentData.guest_notes || ''}
                    onChange={(e: any) => setNewAppointmentData({...newAppointmentData, guest_notes: e.target.value})}
                    placeholder="Marketing context, caller request, preferred contact time..."
                  />
                </div>
                {appointmentDuplicateWarning && (
                  <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-800">
                    <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                    <span>{appointmentDuplicateWarning}</span>
                  </div>
                )}
              </div>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Doctor (Optional)</label>
                <div className="relative" ref={doctorDropdownRef}>
                  <div className="relative">
                    <input
                      type="text"
                      className="w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500 pr-10"
                      placeholder="Search doctor..."
                      value={doctorSearchQuery}
                      onChange={(e) => {
                        setDoctorSearchQuery(e.target.value);
                        setShowDoctorDropdown(true);
                      }}
                      onFocus={() => setShowDoctorDropdown(true)}
                      onBlur={() => {
                        setTimeout(() => setShowDoctorDropdown(false), 200);
                      }}
                    />
                    {newAppointmentData.doctor_id && (
                      <button
                        type="button"
                        onClick={() => {
                          handleDoctorChange('');
                          setDoctorSearchQuery('');
                        }}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                      >
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    )}
                  </div>

                  {showDoctorDropdown && (
                    <div className="absolute z-50 w-full mt-1 bg-white border border-gray-200 rounded-xl shadow-xl max-h-60 overflow-y-auto">
                      <button
                        type="button"
                        className="w-full px-4 py-2.5 text-sm text-left hover:bg-gray-50 border-b border-gray-100"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          handleDoctorChange('');
                          setShowDoctorDropdown(false);
                        }}
                      >
                        <span className="text-gray-500">No specific doctor</span>
                      </button>
                      {filteredDoctors.length === 0 ? (
                        <div className="px-4 py-3 text-sm text-gray-500 text-center">No doctors found</div>
                      ) : (
                        filteredDoctors.map(doctor => (
                          <button
                            type="button"
                            key={doctor.id}
                            className={`w-full px-4 py-2.5 text-sm text-left hover:bg-indigo-50 ${
                              newAppointmentData.doctor_id === doctor.id ? 'bg-indigo-50 text-indigo-700' : 'text-gray-700'
                            }`}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleDoctorChange(doctor.id);
                              setShowDoctorDropdown(false);
                            }}
                          >
                            <div className="font-medium">{doctor.name}</div>
                            {doctor.specialization && (
                              <div className="text-xs text-gray-500">{doctor.specialization}</div>
                            )}
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </div>
              <div>
                <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Type</label>
                <SearchableSelect
                  value={newAppointmentData.type || ''}
                  onChange={(selectedType) => {
                    setNewAppointmentData({ ...newAppointmentData, type: selectedType });
                    if (!appointmentClinicalFocus.trim()) {
                      setAppointmentClinicalFocus(selectedType);
                    }
                  }}
                  options={appointmentTypeOptionsForModal.map((typeName) => ({ value: typeName, label: typeName }))}
                  placeholder="Select appointment type"
                  emptyMessage="No appointment type found"
                />
                {appointmentTypeOptions.length === 0 && (
                  <p className="text-xs text-amber-600 mt-1">No appointment types configured yet. Add appointment types in Settings first.</p>
                )}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Input 
                  label="Date" 
                  type="date" 
                  required 
                  value={newAppointmentData.date} 
                  onChange={(e: any) => handleDateChange(e.target.value)} 
                />
              </div>
              <div>
                <TimeInput
                  label="Time"
                  required 
                  value={newAppointmentData.time} 
                  onChange={(time) => setNewAppointmentData({...newAppointmentData, time})}
                />
              </div>
            </div>
            {editingAppointment && editingAppointment.date !== newAppointmentData.date && (
              <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-amber-700">Reschedule Reason</p>
                  <p className="mt-1 text-xs text-amber-700">
                    This date change will be recorded in the Audit Log as a rescheduled appointment.
                  </p>
                </div>
                <div>
                  <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Reason</label>
                  <select
                    className="w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500 bg-white"
                    value={appointmentRescheduleReasonPreset}
                    onChange={(e: any) => setAppointmentRescheduleReasonPreset(e.target.value)}
                  >
                    <option value="Patient did not arrive">Patient did not arrive</option>
                    <option value="Patient requested a different date">Patient requested a different date</option>
                    <option value="Doctor unavailable">Doctor unavailable</option>
                    <option value="Clinic scheduling conflict">Clinic scheduling conflict</option>
                    <option value="Treatment not ready">Treatment not ready</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                {appointmentRescheduleReasonPreset === 'Other' && (
                  <div>
                    <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Custom Reason</label>
                    <textarea
                      className="w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent bg-white"
                      rows={2}
                      value={appointmentRescheduleReasonCustom}
                      onChange={(e: any) => setAppointmentRescheduleReasonCustom(e.target.value)}
                      placeholder="Type the reschedule reason"
                    />
                  </div>
                )}
              </div>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Branch / Location</label>
                <select
                  className="w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent bg-white"
                  value={newAppointmentData.location_id || ''}
                  onChange={(e: any) => setNewAppointmentData({ ...newAppointmentData, location_id: e.target.value })}
                >
                  <option value="">Select a branch...</option>
                  {appointmentLocationOptions.map((loc) => (
                    <option key={loc.id} value={loc.id}>{loc.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Status</label>
                <select 
                  className="w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500"
                  value={newAppointmentData.status} 
                  onChange={(e: any) => setNewAppointmentData({...newAppointmentData, status: e.target.value})}
                >
                  <option value="Scheduled">Scheduled</option>
                  <option value="Completed">Completed</option>
                  <option value="Cancelled">Cancelled</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Clinical Focus</label>
              <input
                className="w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                value={appointmentClinicalFocus}
                onChange={(e) => setAppointmentClinicalFocus(e.target.value)}
                placeholder="e.g., Filling, extraction, consultation"
              />
            </div>
            <div className="grid grid-cols-1 gap-4">
              <div>
                <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Extra Notes</label>
                <textarea
                  className="w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                  rows={3}
                  value={appointmentGeneralNotes}
                  onChange={(e: any) => setAppointmentGeneralNotes(e.target.value)}
                  placeholder="Optional additional instructions..."
                />
              </div>
            </div>
            <button type="submit" className="w-full bg-indigo-600 text-white py-3 rounded-xl font-bold shadow-lg shadow-indigo-600/20">
              {editingAppointment ? 'Update Appointment' : 'Create Appointment'}
            </button>
          </form>
        </Modal>
      )}

      {showDoctorModal && (
        <Modal
          title={editingDoctor ? "Edit Doctor" : "New Doctor"}
          onClose={() => {setShowDoctorModal(false); setEditingDoctor(null); resetDoctorCommissionEditor();}}
          maxWidthClassName="max-w-3xl"
        >
          <form onSubmit={handleCreateDoctor} className="space-y-5">
            <Input label="Doctor Name" required value={newDoctorData.name} onChange={(e: any) => setNewDoctorData({...newDoctorData, name: e.target.value})} />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input label="Email" type="email" value={newDoctorData.email} onChange={(e: any) => setNewDoctorData({...newDoctorData, email: e.target.value})} />
              <Input label="Phone" value={newDoctorData.phone} onChange={(e: any) => setNewDoctorData({...newDoctorData, phone: e.target.value})} />
            </div>
            <div>
              <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Branches / Locations</label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {locations.map((loc) => (
                  <label key={loc.id} className="flex items-center gap-2 rounded-xl border border-gray-200 p-3 text-sm">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                      checked={(newDoctorData.location_ids || [newDoctorData.location_id].filter(Boolean)).includes(loc.id)}
                      onChange={(e: any) => {
                        const selected = new Set(newDoctorData.location_ids || [newDoctorData.location_id].filter(Boolean));
                        e.target.checked ? selected.add(loc.id) : selected.delete(loc.id);
                        const location_ids = Array.from(selected);
                        setNewDoctorData({ ...newDoctorData, location_ids, location_id: location_ids[0] || '' });
                      }}
                    />
                    {loc.name}
                  </label>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="doctor-specialization" className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Specialization</label>
                <input
                  id="doctor-specialization"
                  type="text"
                  maxLength={255}
                  className="w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                  value={newDoctorData.specialization ?? ''}
                  onChange={(e: any) => setNewDoctorData({ ...newDoctorData, specialization: e.target.value })}
                  placeholder="e.g., Orthodontics"
                />
              </div>
              <div>
                <label htmlFor="doctor-commission-type" className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">
                  Commission Method
                </label>
                <select
                  id="doctor-commission-type"
                  disabled={doctorCommissionLoading || doctorCategoriesLoading || isSubmitting || Boolean(doctorCommissionLoadError || doctorCategoryLoadError)}
                  className="w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent bg-white disabled:cursor-not-allowed disabled:opacity-50"
                  value={newDoctorData.commission_type || 'percentage'}
                  onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                    const nextType = e.target.value as 'percentage' | 'flat_visit';
                    if (nextType === newDoctorData.commission_type) return;
                    setPendingDoctorCommissionType(nextType);
                  }}
                >
                  <option value="percentage">Percentage (%)</option>
                  <option value="flat_visit">Fixed amount per visit ({getCurrencySymbol(currency)})</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <div>
                  {newDoctorData.commission_type !== 'flat_visit' ? (
                  <label htmlFor="doctor-commission-percentage" className="block text-xs font-bold text-gray-600">
                    Default Commission Percentage (%)
                    <input id="doctor-commission-percentage" type="number" min="0" max="100" step="0.01"
                      value={newDoctorData.commission_percentage ?? 0}
                      onChange={e => setNewDoctorData(prev => ({ ...prev, commission_percentage: Number(e.target.value) }))}
                      className="mt-1 w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500" />
                  </label>
                  ) : (
                  <label htmlFor="doctor-commission-per-visit" className="block text-xs font-bold text-gray-600">
                    Default Fixed Per Visit ({getCurrencySymbol(currency)})
                    <input id="doctor-commission-per-visit" type="number" min="0" step="0.01"
                      value={newDoctorData.commission_per_visit ?? 0}
                      onChange={e => setNewDoctorData(prev => ({ ...prev, commission_per_visit: Number(e.target.value) }))}
                      className="mt-1 w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500" />
                  </label>
                  )}
                </div>
                <p className="mt-1 text-xs text-gray-600">Choose one method only. Percentage is based on collected treatment fees after costs; fixed is paid once per patient visit. Saving clears values from the other method.</p>
                <button
                  type="button"
                  onClick={() => {
                    setDoctorCommissionAdvancedOpen((prev) => {
                      const next = !prev;
                      return next;
                    });
                  }}
                  className="mt-2 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                >
              {doctorCommissionAdvancedOpen ? 'Hide advanced commission setup' : 'Advanced: Set commissions per treatment or specialty category'}
                </button>
              </div>
            </div>
            {doctorCommissionAdvancedOpen && (
              <div>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div>
                    <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Custom Treatment Commissions</label>
                    <p className="text-xs text-gray-500">Override the doctor default for specific treatments using the selected method only. With fixed-per-visit, the highest applicable treatment amount is paid once per visit.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDoctorCommissionRows((prev) => [...prev, createEmptyDoctorCommissionRow()])}
                    className="rounded-lg border border-indigo-200 px-3 py-2 text-xs font-bold text-indigo-600 hover:bg-indigo-50"
                  >
                    {usesFlatVisitCommission({ commissionType: newDoctorData.commission_type, specialization: newDoctorData.specialization }) ? '+ Add Treatment Amount' : '+ Add Treatment Rate'}
                  </button>
                </div>
                <div className="space-y-3 rounded-xl border border-gray-200 bg-gray-50 p-4">
                  {doctorCommissionLoading ? (
                    <div className="rounded-lg bg-white px-4 py-6 text-center text-sm text-gray-500">
                      Loading custom commission rates...
                    </div>
                  ) : doctorCommissionRows.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-gray-300 bg-white px-4 py-6 text-center text-sm text-gray-500">
                      No custom treatment {usesFlatVisitCommission({ commissionType: newDoctorData.commission_type, specialization: newDoctorData.specialization }) ? 'amounts' : 'rates'} yet.
                    </div>
                  ) : (
                    doctorCommissionRows.map((row, index) => (
                      <div key={row.id || `doctor-commission-${index}`} className="grid grid-cols-1 gap-3 rounded-lg border border-gray-200 bg-white p-3 sm:grid-cols-[1fr_130px_auto_auto] sm:items-end">
                        <div>
                          <label className="block text-xs text-gray-600 mb-1">Treatment</label>
                          <select
                            className="w-full border-gray-200 border rounded-lg p-2 text-sm bg-white"
                            value={row.treatment_id}
                            onChange={(e: any) => {
                              const updated = [...doctorCommissionRows];
                              updated[index] = { ...updated[index], treatment_id: e.target.value };
                              setDoctorCommissionRows(updated);
                            }}
                          >
                            <option value="">Select treatment</option>
                            {doctorServiceCategories.map((treatment) => (
                              <option key={treatment.id} value={treatment.id}>{treatment.name}</option>
                            ))}
                          </select>
                        </div>
                        {newDoctorData.commission_type !== 'flat_visit' && <div>
                          <label className="block text-xs text-gray-600 mb-1">Commission %</label>
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="0.01"
                            className="w-full border-gray-200 border rounded-lg p-2 text-sm"
                            value={row.commission_rate}
                            onChange={(e: any) => {
                              const updated = [...doctorCommissionRows];
                              updated[index] = { ...updated[index], commission_rate: parseFloat(e.target.value) || 0 };
                              setDoctorCommissionRows(updated);
                            }}
                          />
                        </div>}
                        {newDoctorData.commission_type === 'flat_visit' && <div>
                          <label className="block text-xs text-gray-600 mb-1">Fixed / Visit ({getCurrencySymbol(currency)})</label>
                          <input type="number" min="0" step="0.01" value={row.fixed_amount ?? ''}
                            onChange={e => setDoctorCommissionRows(prev => prev.map((item, i) => i === index ? { ...item, fixed_amount: e.target.value === '' ? null : Number(e.target.value) } : item))}
                            className="w-full border-gray-200 border rounded-lg p-2 text-sm" placeholder="Not set" />
                        </div>}
                        <button type="button" aria-pressed={row.is_enabled !== false}
                          onClick={() => setDoctorCommissionRows(prev => prev.map((item, i) => i === index ? { ...item, is_enabled: item.is_enabled === false } : item))}
                          className={`rounded-lg border px-3 py-2 text-xs font-bold ${row.is_enabled === false ? 'border-amber-300 text-amber-800' : 'border-indigo-200 text-indigo-700'}`}>
                          {row.is_enabled === false ? 'Enable rule' : 'Disable rule'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const updated = [...doctorCommissionRows];
                            updated.splice(index, 1);
                            setDoctorCommissionRows(updated);
                          }}
                          className="p-2 text-red-600 hover:bg-red-50 rounded-lg"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
            {doctorCommissionAdvancedOpen && (
              <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-bold text-gray-800">Specialty Category Commissions</h4>
                    <p className="text-xs text-gray-600">Choose a Service Menu category. Enabled per-treatment rules win; then this category rule; then the doctor default. Only the selected commission method can be entered. Disabling a treatment rule preserves it for later.</p>
                  </div>
                  <button type="button" onClick={() => setDoctorCategoryRows(prev => [...prev, { category: '', commission_rate: 0, fixed_amount: null }])}
                    className="rounded-lg border border-indigo-200 px-3 py-2 text-xs font-bold text-indigo-700">+ Add Category</button>
                </div>
                {doctorCommissionLoading && <p className="text-sm text-gray-500">Loading specialty category commission rates...</p>}
                {doctorCategoryRows.map((row, index) => {
                  const overlaps = row.category.trim() ? doctorCommissionRows.filter(rule => rule.is_enabled !== false && doctorServiceCategories.some(t =>
                    t.id === rule.treatment_id && t.category?.trim().toLowerCase() === row.category.trim().toLowerCase())) : [];
                  return <div key={row.id || `category-rule-${index}`} className="rounded-lg border border-gray-200 bg-white p-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_130px_auto] sm:items-end">
                      <div>
                        <label className="block text-xs text-gray-600 mb-1">Specialty Category</label>
                        <SearchableSelect
                          value={row.category}
                          onChange={category => setDoctorCategoryRows(prev => prev.map((item, i) => i === index ? { ...item, category } : item))}
                          options={availableDoctorCategoryNames.map(category => ({ value: category, label: category }))}
                          placeholder="Search and select category"
                          emptyMessage="No specialty categories match your search"
                          className="[&>div:first-child]:rounded-lg [&>div:first-child]:border-gray-200 [&>div:first-child]:p-2"
                        />
                      </div>
                      {newDoctorData.commission_type !== 'flat_visit' ? <label className="text-xs text-gray-600">Commission %
                        <input type="number" min="0" max="100" step="0.01"
                          value={row.commission_rate}
                          onChange={e => setDoctorCategoryRows(prev => prev.map((item, i) => i === index ? { ...item, commission_rate: Number(e.target.value) } : item))}
                          className="mt-1 w-full rounded-lg border border-gray-200 p-2 text-sm" />
                      </label> : <label className="text-xs text-gray-600">Fixed / Visit ({getCurrencySymbol(currency)})
                        <input type="number" min="0" step="0.01" value={row.fixed_amount ?? ''}
                          onChange={e => setDoctorCategoryRows(prev => prev.map((item, i) => i === index ? { ...item, fixed_amount: e.target.value === '' ? null : Number(e.target.value) } : item))}
                          placeholder="Not set"
                          className="mt-1 w-full rounded-lg border border-gray-200 p-2 text-sm" />
                      </label>}
                      <button type="button" aria-label={`Remove category rule ${index + 1}`} onClick={() => setDoctorCategoryRows(prev => prev.filter((_, i) => i !== index))}
                        className="rounded-lg p-2 text-red-600 hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>
                    </div>
                    {overlaps.length > 0 && <p role="alert" className="mt-2 text-xs font-semibold text-amber-800">
                      {overlaps.length} enabled per-treatment rule{overlaps.length === 1 ? '' : 's'} in this category will win instead. Use “Disable rule” above to apply the category rate to those treatments.
                    </p>}
                  </div>;
                })}
              </div>
            )}
            <div>
              <Input
                label={editingDoctor ? 'Doctor Login Password (optional)' : 'Doctor Login Password'}
                type="password"
                required={!editingDoctor}
                value={newDoctorData.password || ''}
                onChange={(e: any) => setNewDoctorData({ ...newDoctorData, password: e.target.value })}
                placeholder={editingDoctor ? 'Leave blank to keep current password' : 'Set initial login password'}
              />
              <p className="mt-2 text-xs text-gray-500">
                Doctor will sign in from Staff Login using their email as username.
              </p>
            </div>
            
            <div>
              <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Working Schedule</label>
              <div className="space-y-3 border border-gray-200 rounded-xl p-4 bg-gray-50">
                {(newDoctorData.schedules || []).map((schedule, index) => (
                  <div key={index} className="grid grid-cols-1 gap-3 bg-white p-3 rounded-lg border border-gray-200 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
                    <div className="flex-1">
                      <label className="block text-xs text-gray-600 mb-1">Day</label>
                      <select
                        className="w-full border-gray-200 border rounded-lg p-2 text-sm"
                        value={schedule.day_of_week}
                        onChange={(e: any) => {
                          const updated = [...(newDoctorData.schedules || [])];
                          updated[index].day_of_week = parseInt(e.target.value);
                          setNewDoctorData({...newDoctorData, schedules: updated});
                        }}
                      >
                        <option value={0}>Sunday</option>
                        <option value={1}>Monday</option>
                        <option value={2}>Tuesday</option>
                        <option value={3}>Wednesday</option>
                        <option value={4}>Thursday</option>
                        <option value={5}>Friday</option>
                        <option value={6}>Saturday</option>
                      </select>
                    </div>
                    <div className="flex-1">
                      <label className="block text-xs text-gray-600 mb-1">Start Time</label>
                      <input
                        type="time"
                        className="w-full border-gray-200 border rounded-lg p-2 text-sm"
                        value={schedule.start_time}
                        onChange={(e: any) => {
                          const updated = [...(newDoctorData.schedules || [])];
                          updated[index].start_time = e.target.value;
                          setNewDoctorData({...newDoctorData, schedules: updated});
                        }}
                      />
                    </div>
                    <div className="flex-1">
                      <label className="block text-xs text-gray-600 mb-1">End Time</label>
                      <input
                        type="time"
                        className="w-full border-gray-200 border rounded-lg p-2 text-sm"
                        value={schedule.end_time}
                        onChange={(e: any) => {
                          const updated = [...(newDoctorData.schedules || [])];
                          updated[index].end_time = e.target.value;
                          setNewDoctorData({...newDoctorData, schedules: updated});
                        }}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const updated = [...(newDoctorData.schedules || [])];
                        updated.splice(index, 1);
                        setNewDoctorData({...newDoctorData, schedules: updated});
                      }}
                      className="p-2 text-red-600 hover:bg-red-50 rounded-lg"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setNewDoctorData({
                      ...newDoctorData,
                      schedules: [...(newDoctorData.schedules || []), { id: '', day_of_week: 1, start_time: '09:00', end_time: '17:00' }]
                    });
                  }}
                  className="w-full py-2 border-2 border-dashed border-gray-300 rounded-lg text-sm text-gray-600 hover:border-indigo-400 hover:text-indigo-600 transition-colors"
                >
                  + Add Schedule
                </button>
              </div>
            </div>
            {(doctorCommissionLoadError || doctorCategoryLoadError) && (
              <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {doctorCommissionLoadError || doctorCategoryLoadError} Close and reopen this form before saving.
              </p>
            )}
            <button
              type="submit"
              disabled={isSubmitting || doctorCommissionLoading || doctorCategoriesLoading || Boolean(doctorCommissionLoadError || doctorCategoryLoadError)}
              className="w-full bg-indigo-600 text-white py-3 rounded-xl font-bold shadow-lg shadow-indigo-600/20 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSubmitting ? (editingDoctor ? 'Updating...' : 'Creating...') : (editingDoctor ? 'Update Doctor' : 'Create Doctor')}
            </button>
          </form>
        </Modal>
      )}

      {doctorTransferBlockedOpen && (
        <Modal
          title="Doctor Transfer Blocked"
          onClose={() => {
            setDoctorTransferBlockedOpen(false);
            setDoctorTransferBlockedReasons([]);
          }}
          maxWidthClassName="max-w-md"
        >
          <div className="space-y-5">
            <div className="rounded-3xl border border-amber-100 bg-gradient-to-br from-amber-50 via-white to-orange-50 p-4 shadow-sm">
              <div className="flex items-start gap-4">
                <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
                  <AlertTriangle size={22} />
                </div>
                <div>
                  <p className="text-base font-black tracking-tight text-gray-900">
                    This doctor cannot be transferred to another branch.
                  </p>
                  <p className="mt-2 text-sm leading-6 text-gray-600">
                    Existing branch-linked activity was found for this doctor.
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-gray-100 bg-gray-50 px-4 py-3">
              <p className="text-[10px] font-black uppercase tracking-widest text-gray-500">
                Why This Is Blocked
              </p>
              <p className="mt-2 text-sm leading-6 text-gray-700">
                This doctor has existing records in the current branch:
              </p>
              <ul className="mt-3 space-y-2">
                {doctorTransferBlockedReasons.map((item) => (
                  <li key={item} className="flex items-center gap-2 text-sm font-medium text-gray-700">
                    <span className="h-2 w-2 rounded-full bg-amber-500" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm leading-6 text-gray-700">
                Resolve or move these records first before transferring the doctor to another branch.
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setDoctorTransferBlockedOpen(false);
                setDoctorTransferBlockedReasons([]);
              }}
              className="w-full rounded-2xl bg-amber-600 px-5 py-3.5 text-sm font-black text-white shadow-lg shadow-amber-600/20 transition-all hover:bg-amber-700 hover:shadow-amber-700/25"
            >
              Understood
            </button>
          </div>
        </Modal>
      )}

      {showTreatmentTypeModal && (
        <Modal title={editingTreatmentType ? "Update Service Definition" : "New Service Definition"} onClose={() => setShowTreatmentTypeModal(false)}>
          <form onSubmit={handleCreateTreatmentType} className="space-y-5">
            <Input label="Service Description" required value={newTreatmentTypeData.name} onChange={(e: any) => setNewTreatmentTypeData({...newTreatmentTypeData, name: e.target.value})} />
            <div>
              <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Specialty Department</label>
              <input
                list="treatment-category-suggestions"
                className="w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                required
                value={newTreatmentTypeData.category || ''}
                onChange={(e) => setNewTreatmentTypeData({ ...newTreatmentTypeData, category: e.target.value })}
                placeholder="Type or pick a specialty category"
              />
              <datalist id="treatment-category-suggestions">
                {treatmentCategorySuggestions.map((category) => (
                  <option key={category} value={category} />
                ))}
              </datalist>
            </div>
            <Input label={`Standard Fee (${getCurrencySymbol(currency)})`} type="number" required min="0" value={newTreatmentTypeData.cost} onChange={(e: any) => setNewTreatmentTypeData({...newTreatmentTypeData, cost: parseFloat(e.target.value)})} />
            <button type="submit" className="w-full bg-indigo-600 text-white py-3 rounded-xl font-bold shadow-lg">Save Configuration</button>
          </form>
        </Modal>
      )}

      {showUserModal && isAdmin && (
        <Modal title={editingUser ? "Edit User" : "New User"} onClose={() => {setShowUserModal(false); setEditingUser(null); setUserFormError(null); setNewUserData(getDefaultUserFormData());}}>
          <form onSubmit={handleCreateUser} className="space-y-5">
            <Input 
              label="Username" 
              required 
              value={newUserData.username} 
              onChange={(e: any) => {setUserFormError(null); setNewUserData({...newUserData, username: e.target.value});}} 
              placeholder="Enter username"
            />
            <Input 
              label={editingUser ? "New Password (leave blank to keep current)" : "Password"} 
              type="password"
              required={!editingUser}
              value={newUserData.password || ''} 
              onChange={(e: any) => {setUserFormError(null); setNewUserData({...newUserData, password: e.target.value});}} 
              placeholder="Enter password"
            />
            <div>
              <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Assign Location</label>
              <select 
                className="w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500"
                value={newUserData.location_id || ''} 
                onChange={(e: any) => {
                  setUserFormError(null);
                  const locationId = e.target.value || null;
                  setNewUserData({
                    ...newUserData,
                    location_id: locationId,
                    allowed_tabs: locationId
                      ? resolveAllowedTabs('normal', newUserData.allowed_tabs).filter((tab) => tab !== 'branch-switching')
                      : newUserData.allowed_tabs
                  });
                }}
              >
                <option value="">{newUserData.role === 'admin' ? 'All Locations (Global Manager)' : 'All Assigned Locations'}</option>
                {locations.map(loc => (
                  <option key={loc.id} value={loc.id}>{loc.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Role</label>
              <select 
                className="w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500"
                value={newUserData.role} 
                onChange={(e: any) => handleUserRoleChange(e.target.value)}
              >
                <option value="normal">Normal Staff</option>
                <option value="admin">Manager</option>
              </select>
            </div>
            {newUserData.role === 'admin' ? (
              <div className="rounded-2xl border border-indigo-100 bg-indigo-50 px-4 py-3">
                <p className="text-sm font-semibold text-indigo-900">Manager accounts always get full system access.</p>
                <p className="mt-1 text-xs text-indigo-700">Users and Settings remain manager-only. Staff permissions below are only for normal accounts.</p>
              </div>
            ) : (
              <div>
                <div className="flex items-center justify-between gap-3 mb-3">
                  <div>
                    <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Tab Access</label>
                    <p className="text-sm text-gray-500">Choose which tabs this normal account can open.</p>
                  </div>
                  <span className="rounded-full bg-gray-100 px-3 py-1 text-xs font-bold text-gray-600">
                    {editableAllowedTabs.length} tab{editableAllowedTabs.length === 1 ? '' : 's'} selected
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {FLEXIBLE_STAFF_TABS.map(tab => {
                    const requiresAllLocations = tab.key === 'branch-switching';
                    const disabled = requiresAllLocations && !!newUserData.location_id;
                    const checked = editableAllowedTabs.includes(tab.key) && !disabled;
                    return (
                      <label
                        key={tab.key}
                        className={`flex gap-3 rounded-2xl border p-4 transition ${disabled ? 'cursor-not-allowed opacity-55' : 'cursor-pointer'} ${
                          checked ? 'border-indigo-300 bg-indigo-50' : 'border-gray-200 bg-white hover:border-gray-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleUserTabAccess(tab.key)}
                          disabled={disabled}
                          className="mt-1 h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        <div>
                          <p className="text-sm font-semibold text-gray-900">{tab.label}</p>
                          <p className="mt-1 text-xs text-gray-500">{tab.description}</p>
                          {requiresAllLocations && (
                            <p className="mt-2 text-[11px] font-semibold text-indigo-700">Requires All Assigned Locations.</p>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
                {editableAllowedTabs.length === 0 && (
                  <p className="mt-3 text-xs font-medium text-red-600">Select at least one tab for this account.</p>
                )}
              </div>
            )}
            {userFormError && (
              <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3">
                <p className="text-sm font-semibold text-red-900">Couldn&apos;t save this user yet</p>
                <p className="mt-1 text-xs text-red-700">{userFormError}</p>
              </div>
            )}
            <button type="submit" className="w-full bg-indigo-600 text-white py-3 rounded-xl font-bold shadow-lg shadow-indigo-600/20">
              {editingUser ? 'Update User' : 'Create User'}
            </button>
          </form>
        </Modal>
      )}

      {showMedicineModal && (
        <Modal title={editingMedicine ? "Edit Inventory Item" : "New Inventory Item"} onClose={() => {setShowMedicineModal(false); setEditingMedicine(null); setNewMedicineData({ name: '', description: '', unit: 'pack', item_type: 'Medicine', price: 0, stock: 0, min_stock: 0, quantity_step: 1, category: '' });}}>
          <form onSubmit={handleCreateMedicine} className="space-y-5">
            <Input 
              label="Item Name" 
              required 
              value={newMedicineData.name} 
              onChange={(e: any) => setNewMedicineData({...newMedicineData, name: e.target.value})} 
              placeholder="e.g., Amoxicillin, Toothbrush, Mouthwash"
            />
            <Input 
              label="Description" 
              value={newMedicineData.description || ''} 
              onChange={(e: any) => setNewMedicineData({...newMedicineData, description: e.target.value})} 
              placeholder="Optional description"
            />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Item Type</label>
                <select 
                  className="w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500"
                  value={newMedicineData.item_type || 'Medicine'} 
                  onChange={(e: any) => setNewMedicineData({...newMedicineData, item_type: e.target.value as Medicine['item_type']})}
                >
                  <option value="Medicine">Medicine</option>
                  <option value="Retail">Retail Item</option>
                  <option value="Supply">Supply</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-black text-gray-500 uppercase mb-1.5">Unit</label>
                <select 
                  className="w-full border-gray-200 border rounded-xl p-3 text-sm focus:ring-2 focus:ring-indigo-500"
                  value={newMedicineData.unit} 
                  onChange={(e: any) => setNewMedicineData({...newMedicineData, unit: e.target.value})}
                >
                  <option value="pack">Pack</option>
                  <option value="bottle">Bottle</option>
                  <option value="box">Box</option>
                  <option value="card">Card</option>
                  <option value="strip">Strip</option>
                  <option value="tube">Tube</option>
                  <option value="piece">Piece</option>
                  <option value="unit">Unit</option>
                  <option value="tablet">Tablet</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input 
                label="Category" 
                value={newMedicineData.category || ''} 
                onChange={(e: any) => setNewMedicineData({...newMedicineData, category: e.target.value})} 
                placeholder="e.g., Antibiotics, Oral Care"
              />
              <Input
                label="Dispense Step"
                type="number"
                min="0.01"
                step="0.01"
                value={newMedicineData.quantity_step || 1}
                onChange={(e: any) => setNewMedicineData({...newMedicineData, quantity_step: Math.max(0.01, parseFloat(e.target.value) || 1)})}
              />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Input 
                label={`Price (${getCurrencySymbol(currency)})`} 
                type="number" 
                required 
                min="0" 
                step="0.01"
                value={newMedicineData.price || 0} 
                onChange={(e: any) => setNewMedicineData({...newMedicineData, price: parseFloat(e.target.value) || 0})} 
              />
              <Input 
                label="Stock" 
                type="number" 
                required 
                min="0"
                step="0.01"
                value={newMedicineData.stock || 0} 
                onChange={(e: any) => setNewMedicineData({...newMedicineData, stock: parseFloat(e.target.value) || 0})} 
              />
              <Input 
                label="Min Stock" 
                type="number" 
                min="0"
                step="0.01"
                value={newMedicineData.min_stock || 0} 
                onChange={(e: any) => setNewMedicineData({...newMedicineData, min_stock: parseFloat(e.target.value) || 0})} 
              />
            </div>
            <button type="submit" className="w-full bg-indigo-600 text-white py-3 rounded-xl font-bold shadow-lg shadow-indigo-600/20">
              {editingMedicine ? 'Update Item' : 'Create Item'}
            </button>
          </form>
        </Modal>
      )}

      {showExpenseModal && (
        <Modal title={editingExpense ? "Edit Expense" : "New Expense"} onClose={() => {setShowExpenseModal(false); setEditingExpense(null); setNewExpenseData(getDefaultExpenseFormData());}}>
          <form onSubmit={handleCreateExpense} className="space-y-5">
            <Input
              label="Description"
              required
              value={newExpenseData.description || ''}
              onChange={(e: any) => setNewExpenseData({ ...newExpenseData, description: e.target.value })}
              placeholder="e.g., Supplies, Utilities, Rent"
            />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                label="Category"
                required
                value={newExpenseData.category || ''}
                onChange={(e: any) => setNewExpenseData({ ...newExpenseData, category: e.target.value })}
                placeholder="e.g., Operations"
              />
              <Input
                label={`Amount (${getCurrencySymbol(currency)})`}
                type="number"
                required
                min="0"
                step="0.01"
                value={newExpenseData.amount || 0}
                onChange={(e: any) => setNewExpenseData({ ...newExpenseData, amount: parseFloat(e.target.value) || 0 })}
              />
            </div>
            <Input
              label="Date"
              type="date"
              required
              value={newExpenseData.date || ''}
              onChange={(e: any) => setNewExpenseData({ ...newExpenseData, date: e.target.value })}
            />
            <button type="submit" className="w-full bg-indigo-600 text-white py-3 rounded-xl font-bold shadow-lg shadow-indigo-600/20">
              {editingExpense ? 'Update Expense' : 'Create Expense'}
            </button>
          </form>
        </Modal>
      )}

      {showMedicineSelectionModal && (
        <Suspense fallback={<div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center"><Loader2 className="animate-spin text-white w-10 h-10" /></div>}>
          <MedicineSelectionModal
            medicines={medicines}
            currency={currency}
            onConfirm={handleMedicineSelectionConfirm}
            onClose={() => {
              setShowMedicineSelectionModal(false);
            }}
          />
        </Suspense>
      )}

      {showPaymentCategoryModal && (
        <div className="fixed inset-0 bg-gray-900/70 backdrop-blur-xl z-50 flex items-center justify-center p-6 animate-fade-in">
          <div className="bg-white rounded-3xl shadow-2xl max-w-2xl w-full relative animate-scale-up overflow-hidden">
            <div className="h-2 w-full bg-gradient-to-r from-emerald-400 via-green-500 to-teal-500" />
            <button
              type="button"
              onClick={() => {
                setShowPaymentCategoryModal(false);
                setPaymentServiceFeePreview(null);
              }}
              className="absolute right-6 top-6 text-gray-300 transition-colors hover:text-gray-900"
            >
              <X size={24} />
            </button>

            <div className="px-8 pt-8 pb-4 text-center">
              <div className="mx-auto mb-4 w-20 h-20 rounded-full bg-gradient-to-br from-emerald-100 to-green-200 flex items-center justify-center shadow-lg shadow-emerald-200">
                <div className="w-16 h-16 rounded-full bg-gradient-to-br from-emerald-500 to-green-600 flex items-center justify-center">
                  <UserCheck className="w-8 h-8 text-white" />
                </div>
              </div>
              <div className="absolute top-24 left-11 w-2 h-2 rounded-full bg-emerald-300" />
              <div className="absolute top-20 right-14 w-1.5 h-1.5 rounded-full bg-emerald-300" />
              <div className="absolute top-28 right-8 w-1 h-1 rounded-full bg-emerald-400" />

              <h3 className="text-2xl font-black text-gray-900 mb-2">Select Patient Type</h3>
              <p className="text-sm text-emerald-700 font-semibold bg-emerald-50 rounded-full px-4 py-1.5 inline-block">
                Patient type detected automatically before payment collection
              </p>
            </div>

            <div className="mx-8 border-t border-gray-100" />

            <div className="px-8 py-5 space-y-5">
              <div className="bg-gradient-to-r from-emerald-50 to-teal-50 rounded-2xl p-5 border border-emerald-100">
                <p className="text-sm text-gray-600 leading-relaxed">
                  The system checked this patient's previous completed visits and treatment history to decide whether this is a new or old patient.
                </p>
              </div>

              <div className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-teal-50 p-5 text-left shadow-sm">
                <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-700">
                  {paymentServiceFeePreview?.category === 'RETURNING' ? 'Old Patient' : 'New Patient'}
                </p>
                <p className="mt-2 text-3xl font-black text-slate-950">
                  {formatCurrency(paymentServiceFeePreview?.feeAmount || 0, currency)}
                </p>
                <p className="mt-2 text-sm text-slate-600">
                  {paymentServiceFeePreview?.category === 'RETURNING'
                    ? 'A previous completed visit or treatment was found, so the old-patient service fee will be added.'
                    : 'No previous completed visit or treatment was found, so the new-patient service fee will be added.'}
                </p>
              </div>
            </div>

            <div className="px-8 pb-8 space-y-3">
              {paymentServiceFeePreview?.category === 'RETURNING' ? (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {Math.max(0, clinicalFeeNewPatientAmount) > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setShowPaymentCategoryModal(false);
                          setPaymentServiceFeePreview(null);
                          openPaymentModalWithCategory('RETURNING', Math.max(0, clinicalFeeNewPatientAmount));
                        }}
                        className="w-full px-4 py-3.5 rounded-xl font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-lg shadow-emerald-600/25 transition-all active:scale-[0.98]"
                      >
                        Use Patient Fee {formatCurrency(Math.max(0, clinicalFeeNewPatientAmount), currency)}
                      </button>
                    ) : null}
                    {Math.max(0, clinicalFeeReturningPatientAmount) > 0 && Math.max(0, clinicalFeeReturningPatientAmount) !== Math.max(0, clinicalFeeNewPatientAmount) ? (
                      <button
                        type="button"
                        onClick={() => {
                          setShowPaymentCategoryModal(false);
                          setPaymentServiceFeePreview(null);
                          openPaymentModalWithCategory('RETURNING', Math.max(0, clinicalFeeReturningPatientAmount));
                        }}
                        className="w-full px-4 py-3.5 rounded-xl font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 transition-all active:scale-[0.98]"
                      >
                        Use Old Patient Fee {formatCurrency(Math.max(0, clinicalFeeReturningPatientAmount), currency)}
                      </button>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowPaymentCategoryModal(false);
                      setPaymentServiceFeePreview(null);
                      openPaymentModalWithCategory(null, 0);
                    }}
                    className="w-full px-6 py-3.5 rounded-xl font-bold text-gray-500 bg-gray-100 hover:bg-gray-200 hover:text-gray-700 transition-all active:scale-[0.98]"
                  >
                    Continue Without Service Fee
                  </button>
                </>
              ) : (
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setShowPaymentCategoryModal(false);
                      setPaymentServiceFeePreview(null);
                      openPaymentModalWithCategory(null, 0);
                    }}
                    className="flex-1 px-6 py-3.5 rounded-xl font-bold text-gray-500 bg-gray-100 hover:bg-gray-200 hover:text-gray-700 transition-all active:scale-[0.98]"
                  >
                    Continue Without Service Fee
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const preview = paymentServiceFeePreview;
                      setShowPaymentCategoryModal(false);
                      setPaymentServiceFeePreview(null);
                      openPaymentModalWithCategory(preview?.category || null, preview?.feeAmount || 0);
                    }}
                    className="flex-1 px-6 py-3.5 rounded-xl font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-lg shadow-emerald-600/25 transition-all active:scale-[0.98]"
                  >
                    Continue With Service Fee
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showPaymentModal && (
        <Modal
          title="Collect Payment"
          maxWidthClassName="max-w-4xl"
          onClose={() => {
            // Keep the submission key stable until the in-flight payment returns.
            // The RPC can commit even if the modal is dismissed locally; allowing
            // a reopen here would create a new key and permit a duplicate payment.
            if (paymentSubmitInFlightRef.current || isSubmitting) return;
            setShowPaymentModal(false);
            paymentSubmitInFlightRef.current = false;
            paymentSubmissionKeyRef.current = null;
            setPaymentDraft({ treatments: [], amountTendered: 0, previousBalance: 0, currentTreatmentTotal: 0, serviceFeeAmount: 0, serviceFeeCategory: null, paymentMethod: 'UNKNOWN', splitPayment: false, allocations: [] });
          }}
        >
          <form onSubmit={handlePaymentSubmit} className="grid gap-6 lg:grid-cols-[0.9fr_1.1fr]">
            <div className="space-y-4 rounded-3xl border border-slate-200 bg-slate-50 p-6">
              <div>
                <p className="text-sm font-semibold text-slate-500">Patient</p>
                <h4 className="mt-1 text-2xl font-black tracking-tight text-slate-950">
                  {selectedPatient?.name || 'Unknown Patient'}
                </h4>
                <p className="mt-1 text-sm font-medium text-slate-500">ID: {(() => {
                  const pid = selectedPatient?.patient_unique_id || selectedPatient?.id;
                  if (!pid) return '-';
                  if (pid.length <= 5) return pid;
                  return <>{pid.substring(0, 5)}... <span className="text-indigo-400 hover:underline cursor-pointer" onClick={() => alert(pid)}>see more</span></>;
                })()}</p>
              </div>

              <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
                <p className="text-sm font-semibold text-slate-500">Current total due</p>
                <p className="mt-2 text-4xl font-black tracking-tight text-slate-950">
                  {formatCurrency(paymentOriginalAmount, currency)}
                </p>
                {paymentServiceFeeAmount > 0 ? (
                  <p className="mt-2 text-xs font-semibold text-emerald-700">
                    Includes {paymentServiceFeeLabel} {formatCurrency(paymentServiceFeeAmount, currency)}
                  </p>
                ) : null}
              </div>

              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
                  <p className="font-semibold text-slate-500">Previous balance</p>
                  <p className="mt-1 text-base font-black leading-tight text-slate-900 sm:text-lg">
                    {formatCurrency(paymentPreviousBalance, currency)}
                  </p>
                </div>
                <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
                  <p className="font-semibold text-slate-500">Current treatment</p>
                  <p className="mt-1 text-base font-black leading-tight text-slate-900 sm:text-lg">
                    {formatCurrency(paymentCurrentTreatmentTotal, currency)}
                  </p>
                </div>
                <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
                  <p className="font-semibold text-slate-500">Service fee</p>
                  <p className="mt-1 text-base font-black leading-tight text-slate-900 sm:text-lg">
                    {formatCurrency(paymentServiceFeeAmount, currency)}
                  </p>
                </div>
                <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
                  <p className="font-semibold text-slate-500">Applied to balance</p>
                  <p className="mt-1 text-base font-black leading-tight text-slate-900 sm:text-lg">
                    {formatCurrency(paymentClearedAmount, currency)}
                  </p>
                </div>
                <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
                  <p className="font-semibold text-slate-500">New balance</p>
                  <p className="mt-1 text-base font-black leading-tight text-slate-900 sm:text-lg">
                    {formatCurrency(Math.max(0, paymentNetDue - paymentClearedAmount), currency)}
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-5">
              <fieldset disabled={isSubmitting} className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                <legend className="px-1 text-sm font-black text-amber-950">Dynamic Discount</legend>
                <p className="text-xs text-amber-800">Applies to current treatments only, when payment is confirmed. Previous balances, medicines and service fees are unchanged.</p>
                <label className="block text-sm font-bold text-slate-700">
                  Discount type
                  <select value={paymentDraft.discountType || 'AMOUNT'} onChange={(event) => setPaymentDraft((prev) => ({ ...prev, discountType: event.target.value as CollectionDiscountType, discountValue: 0 }))} className="mt-1 w-full rounded-xl border border-amber-200 bg-white p-3">
                    <option value="AMOUNT">Fixed amount ({getCurrencySymbol(currency)})</option>
                    <option value="PERCENT">Percentage (%)</option>
                  </select>
                </label>
                <Input label={paymentDraft.discountType === 'PERCENT' ? 'Discount (%)' : `Discount (${getCurrencySymbol(currency)})`} type="number" min="0" step="0.01" max={paymentDraft.discountType === 'PERCENT' ? 100 : Math.min(paymentCurrentTreatmentTotal, Math.max(0, paymentOriginalAmount - paymentServiceFeeAmount))} value={paymentDraft.discountValue ?? 0} onChange={(event: any) => setPaymentDraft((prev) => ({ ...prev, discountValue: event.target.value === '' ? 0 : Number(event.target.value) }))} />
                {paymentDiscount.error ? <p role="alert" className="text-sm font-bold text-rose-700">{paymentDiscount.error}</p> : null}
                <div className="flex justify-between text-sm font-bold text-amber-900"><span>Discount</span><span>-{formatCurrency(paymentDiscountAmount, currency)}</span></div>
                <div className="flex justify-between border-t border-amber-200 pt-3 font-black"><span>Due after discount</span><span>{formatCurrency(paymentNetDue, currency)}</span></div>
              </fieldset>
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-700">
                  Amount received ({getCurrencySymbol(currency)})
                </span>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  max={paymentNetDue}
                  autoFocus
                  disabled={isSubmitting}
                  value={paymentAmountTendered}
                  onChange={(e: any) => {
                    const rawValue = Number.parseFloat(e.target.value);
                    const normalizedValue = Number.isFinite(rawValue) ? rawValue : 0;
                    setPaymentDraft((prev) => ({
                      ...prev,
                      amountTendered: Math.max(0, Math.min(paymentNetDue, normalizedValue)),
                      allocations: prev.splitPayment && prev.allocations.length === 2
                        ? [prev.allocations[0], { ...prev.allocations[1], amount: Math.max(0, Math.min(paymentNetDue, normalizedValue) - Number(prev.allocations[0].amount || 0)) }]
                        : prev.allocations
                    }));
                  }}
                  className="payment-flat-number-input w-full rounded-2xl border border-slate-300 bg-white px-5 py-5 text-4xl font-black tracking-tight text-slate-950 outline-none transition focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100"
                />
              </label>

              <fieldset disabled={isDiscountOnlySettlement}>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <legend className="block text-sm font-bold text-slate-700">Payment type</legend>
                  {splitPaymentsAvailable ? (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => setPaymentDraft((prev) => ({
                      ...prev,
                      splitPayment: !prev.splitPayment,
                      paymentMethod: !prev.splitPayment ? 'MIXED' : 'UNKNOWN',
                      allocations: !prev.splitPayment
                        ? [{ method: 'CASH', amount: Math.round(paymentAmountTendered / 2 * 100) / 100 }, { method: 'KPAY', amount: Math.round(paymentAmountTendered * 100) / 100 - Math.round(paymentAmountTendered / 2 * 100) / 100 }]
                        : []
                    }))}
                    className="text-sm font-bold text-emerald-700 hover:text-emerald-800 disabled:opacity-50"
                  >
                    {paymentDraft.splitPayment ? 'Use single payment' : '+ Split payment'}
                  </button>
                  ) : null}
                </div>
                {!paymentDraft.splitPayment ? (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {PAYMENT_METHOD_OPTIONS.map((method) => {
                    const isSelected = paymentDraft.paymentMethod === method.value;
                    return (
                      <button
                        key={method.value}
                        type="button"
                        aria-pressed={isSelected}
                        disabled={isSubmitting}
                        onClick={() => setPaymentDraft((prev) => ({ ...prev, paymentMethod: method.value }))}
                        className={`min-h-12 rounded-xl border px-3 py-2 text-sm font-bold transition ${
                          isSelected
                            ? 'border-emerald-500 bg-emerald-50 text-emerald-800 ring-2 ring-emerald-100'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                        } disabled:cursor-not-allowed disabled:opacity-50`}
                      >
                        {method.label}
                      </button>
                    );
                  })}
                </div>
                ) : (
                  <div className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4">
                    {paymentDraft.allocations.map((allocation, index) => (
                      <div key={index} className="grid grid-cols-[1fr_1fr_auto] gap-2">
                        <select
                          aria-label={`Payment method ${index + 1}`}
                          value={allocation.method}
                          disabled={isSubmitting}
                          onChange={(event) => setPaymentDraft((prev) => ({
                            ...prev,
                            allocations: prev.allocations.map((item, itemIndex) => itemIndex === index ? { ...item, method: event.target.value as PaymentMethod } : item)
                          }))}
                          className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold"
                        >
                          {PAYMENT_METHOD_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                        <input
                          aria-label={`Payment amount ${index + 1}`}
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={allocation.amount || ''}
                          disabled={isSubmitting}
                          onChange={(event) => {
                            const amount = Math.max(0, Number(event.target.value || 0));
                            setPaymentDraft((prev) => ({
                              ...prev,
                              allocations: prev.allocations.map((item, itemIndex) => {
                                if (itemIndex === index) return { ...item, amount };
                                if (itemIndex === prev.allocations.length - 1 && index !== prev.allocations.length - 1) {
                                  const otherTotal = prev.allocations.reduce((sum, candidate, candidateIndex) => candidateIndex === index || candidateIndex === itemIndex ? sum : sum + Number(candidate.amount || 0), 0);
                                  return { ...item, amount: Math.max(0, Math.round((paymentAmountTendered - otherTotal - amount) * 100) / 100) };
                                }
                                return item;
                              })
                            }));
                          }}
                          className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-right font-bold"
                        />
                        <button
                          type="button"
                          aria-label={`Remove payment allocation ${index + 1}`}
                          disabled={isSubmitting || paymentDraft.allocations.length <= 2}
                          onClick={() => setPaymentDraft((prev) => ({ ...prev, allocations: prev.allocations.filter((_, itemIndex) => itemIndex !== index) }))}
                          className="rounded-xl px-3 text-lg font-bold text-rose-600 disabled:opacity-30"
                        >×</button>
                      </div>
                    ))}
                    {paymentDraft.allocations.length < PAYMENT_METHOD_OPTIONS.length && (
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => setPaymentDraft((prev) => {
                          const nextMethod = PAYMENT_METHOD_OPTIONS.find((option) => !prev.allocations.some((allocation) => allocation.method === option.value))?.value;
                          return nextMethod ? { ...prev, allocations: [...prev.allocations, { method: nextMethod, amount: 0 }] } : prev;
                        })}
                        className="text-sm font-bold text-emerald-700"
                      >+ Add another method</button>
                    )}
                    <div className={`flex justify-between border-t pt-3 text-sm font-bold ${paymentAllocationError ? 'text-rose-700' : 'text-emerald-700'}`}>
                      <span>Allocated {formatCurrency(paymentAllocatedTotal, currency)}</span>
                      <span>{paymentAllocationError ? `Remaining ${formatCurrency(Math.abs(paymentAmountTendered - paymentAllocatedTotal), currency)}` : 'Ready'}</span>
                    </div>
                  </div>
                )}
              </fieldset>

              <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <p className="text-sm font-bold text-emerald-700">Patient pays now</p>
                    <p className="mt-1 text-4xl font-black tracking-tight text-emerald-950">
                      {formatCurrency(paymentAmountTendered, currency)}
                    </p>
                  </div>
                  <p className="text-sm font-semibold text-emerald-700">
                    {isDiscountOnlySettlement ? 'Fully discounted · No money received · ' : !paymentAllocationError
                      ? `${paymentDraft.splitPayment ? formatPaymentAllocations(effectivePaymentAllocations) : formatPaymentMethod(paymentDraft.paymentMethod)} · `
                      : 'Select a payment type · '}
                    Balance reduces by {formatCurrency(paymentClearedAmount + paymentDiscountAmount, currency)}
                  </p>
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting || !!paymentDiscount.error || (!isDiscountOnlySettlement && (paymentAmountTendered <= 0 || paymentClearedAmount <= 0)) || !!paymentAllocationError}
                className="w-full rounded-2xl py-5 text-lg font-black shadow-lg transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
                style={{
                  backgroundColor: paymentThemeColors.primary,
                  color: paymentThemeColors.onPrimary,
                  boxShadow: `0 18px 36px -18px ${paymentThemeColors.primaryHover}`
                }}
              >
                {isSubmitting ? 'Processing Payment...' : 'Confirm Payment'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {showTreatmentSelection && selectedPatient && (
        <Suspense fallback={<div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center"><Loader2 className="animate-spin text-white w-10 h-10" /></div>}>
          <TreatmentSelectionModal
            treatments={treatmentHistory}
            medicines={selectedPatient ? (leanStaffStartup ? patientMedicineSales : medicineSales).filter((sale) => sale.patient_id === selectedPatient.id) : []}
            currency={currency}
            onConfirm={handleTreatmentSelectionConfirm}
            onClose={() => setShowTreatmentSelection(false)}
          />
        </Suspense>
      )}

      {showReceipt && receiptViewerPatient && (
        <Suspense fallback={<div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center"><Loader2 className="animate-spin text-white w-10 h-10" /></div>}>
          <Receipt
            patient={receiptViewerPatient}
            treatments={selectedTreatmentsForReceipt}
            medicines={selectedMedicineSalesForReceipt}
            paymentAmount={lastPaymentAmount}
            paymentMethod={lastPaymentRecord?.paymentMethod}
            paymentAllocations={lastPaymentRecord?.allocations}
            receiptNumber={lastPaymentRecord?.receiptNumber}
            paymentReceiptSnapshot={activePaymentReceiptSnapshot}
            treatmentDoctorLookup={receiptTreatmentDoctorLookup}
            treatmentTypes={treatmentTypes}
            currency={currency}
            appName={appName}
            receiptHeaderTitle={receiptHeaderTitle}
            receiptInfo={receiptInfo}
            receiptIdentity={receiptViewerIdentity}
            receiptSize={receiptSize}
            onClose={closeReceiptViewer}
          />
        </Suspense>
      )}

      {/* Enhanced Receipt Prompt Dialog - visual upgrade with payment success feedback */}

      {showReceiptPrompt && (
        <div className="fixed inset-0 bg-gray-900/70 backdrop-blur-xl z-50 flex items-center justify-center p-6 animate-fade-in">
          <div className="bg-white rounded-3xl shadow-2xl max-w-lg w-full relative animate-scale-up overflow-hidden">
            {/* Top accent bar */}
            <div className="h-2 w-full bg-gradient-to-r from-emerald-400 via-green-500 to-teal-500" />

            {/* Success header section */}
            <div className="px-8 pt-8 pb-4 text-center">
              {/* Animated success icon */}
              <div className="mx-auto mb-4 w-20 h-20 rounded-full bg-gradient-to-br from-emerald-100 to-green-200 flex items-center justify-center shadow-lg shadow-emerald-200">
                <div className="w-16 h-16 rounded-full bg-gradient-to-br from-emerald-500 to-green-600 flex items-center justify-center">
                  <svg className="w-8 h-8 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                  </svg>
                </div>
              </div>

              {/* Decorative sparkle dots */}
              <div className="absolute top-24 left-11 w-2 h-2 rounded-full bg-emerald-300" />
              <div className="absolute top-20 right-14 w-1.5 h-1.5 rounded-full bg-emerald-300" />
              <div className="absolute top-28 right-8 w-1 h-1 rounded-full bg-emerald-400" />

              <h3 className="text-2xl font-black text-gray-900 mb-2">Payment Collected!</h3>
              <p className="text-sm text-emerald-700 font-semibold bg-emerald-50 rounded-full px-4 py-1.5 inline-block">
                {formatCurrency(lastPaymentAmount, currency)} received via {lastPaymentRecord?.allocations?.length ? formatPaymentAllocations(lastPaymentRecord.allocations) : formatPaymentMethod(lastPaymentRecord?.paymentMethod)}
              </p>
            </div>

            {/* Divider */}
            <div className="mx-8 border-t border-gray-100" />

            {/* Message section */}
            <div className="px-8 py-5">
              <div className="bg-gradient-to-r from-indigo-50 to-blue-50 rounded-2xl p-5 border border-indigo-100">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center flex-shrink-0">
                    <svg className="w-5 h-5 text-indigo-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                  </div>
                  <div className="flex-1">
                    <p className="text-base font-bold text-gray-900 mb-1">Open Payment Receipt</p>
                    <p className="text-sm text-gray-600 leading-relaxed">
                      Would you like to print or save the payment receipt now? This uses the saved payment snapshot, so future reprints stay accurate.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Action buttons */}
            <div className="px-8 pb-8 flex gap-3">
              <button
                onClick={handleReceiptPromptNo}
                className="flex-1 px-6 py-3.5 rounded-xl font-bold text-gray-500 bg-gray-100 hover:bg-gray-200 hover:text-gray-700 transition-all active:scale-[0.98] flex items-center justify-center gap-2"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
                Skip
              </button>
              <button
                onClick={handleReceiptPromptYes}
                className="flex-1 px-6 py-3.5 rounded-xl font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-lg shadow-indigo-600/25 transition-all active:scale-[0.98] flex items-center justify-center gap-2"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                Open Receipt
              </button>
            </div>
          </div>
        </div>
      )}


      <ConfirmDialog
        isOpen={showDoctorModal && pendingDoctorCommissionType !== null}
        title="Change Commission Method?"
        message="Changing the method resets the doctor default and all treatment and category commission amounts in this form. If you save, the old method’s values will be cleared. Existing treatment records and payouts will not change."
        confirmText="Change Method"
        cancelText="Keep Current Method"
        type="warning"
        aboveModal
        onConfirm={() => {
          if (!pendingDoctorCommissionType || !showDoctorModal || doctorCommissionLoading || doctorCategoriesLoading || isSubmitting || doctorCommissionLoadError || doctorCategoryLoadError) {
            setPendingDoctorCommissionType(null);
            return;
          }
          setNewDoctorData(prev => ({ ...prev, commission_type: pendingDoctorCommissionType, commission_percentage: 0, commission_per_visit: 0 }));
          setDoctorCommissionRows(prev => prev.map(row => ({ ...row, commission_rate: 0, fixed_amount: null })));
          setDoctorCategoryRows(prev => prev.map(row => ({ ...row, commission_rate: 0, fixed_amount: null })));
          setPendingDoctorCommissionType(null);
        }}
        onCancel={() => setPendingDoctorCommissionType(null)}
      />

      <ConfirmDialog
        isOpen={deleteServiceConfirmOpen}
        title="Delete Service"
        message={`Are you sure you want to delete "${serviceToDelete?.name}"? Treatment history will be preserved, but this service will no longer be available for new appointments.`}
        confirmText="Delete Service"
        cancelText="Cancel"
        type="danger"
        onConfirm={() => {
          if (serviceToDelete) {
            handleDeleteTreatmentType(serviceToDelete.id);
          }
        }}
        onCancel={() => {
          setServiceToDelete(null);
          setDeleteServiceConfirmOpen(false);
        }}
      />
    </div>
  );
};

export default App;


