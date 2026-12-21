import {
  AbsenceType,
  AdjustmentOperation,
  AdjustmentType,
  AppUser,
  Company,
  Department,
  NotificationEventRule,
  NotificationEventType,
  NotificationLog,
  NotificationSettings,
  OvertimeRule,
  PtoAccrualRule,
  PtoBalanceSummary,
  PtoCarryoverEntry,
  PtoRequest,
  PtoType,
  Role,
  Shift,
  ShiftScheduleEntry,
  TimeRecord,
  UserPermissions,
  UserStatus,
  WeeklyShiftPlan,
} from '../types/timeclock';
import {
  addDaysISO,
  calculateUserPtoBalances,
  computeWorkRecordSnapshot,
  detectShiftFlags,
  EDIT_LOCK_TOOLTIP,
  evaluateRecordsWithOvertime,
  formatDateDisplay,
  formatDateISO,
  formatTimeDisplay,
  getWeekStartDateStr,
  isRecordEditLocked,
  isRecordFullyApproved,
  listDatesInRange,
  minutesToHHMM,
  parseTimeToMinutes,
  resolveUserOvertimeRule,
  roundTimeHHMM,
} from './calculations';

const STORE_KEY = 'tsm_phase1_backoffice_store_v1';
const DEMO_SESSION_KEY = 'tsm_demo_session_mode_v1';
const FAVORITE_REPORTS_KEY = 'tsm_phase1_favorite_reports_v1';

// Isolated in-memory demo credentials (NEVER persisted to Firestore or localStorage)
const ISOLATED_DEMO_CREDENTIALS: Record<string, string> = {
  admin1: 'demo1234',
  manager1: 'demo1234',
  emp1: 'demo1234',
  emp2: 'demo1234',
  emp3: 'demo1234',
  'alex@royal-trans.com': 'demo1234',
  'maria@royal-trans.com': 'demo1234',
  'emily@royal-trans.com': 'demo1234',
  'david@royal-trans.com': 'demo1234',
  'ian@royal-trans.com': 'demo1234',
};

export interface BackofficeStore {
  companies: Company[];
  departments: Department[];
  users: AppUser[];
  records: TimeRecord[];
  shifts: Shift[];
  shiftSchedules: ShiftScheduleEntry[];
  weeklyShiftPlans: WeeklyShiftPlan[];
  overtimeRules: OvertimeRule[];
  ptoTypes: PtoType[];
  ptoAccrualRules: PtoAccrualRule[];
  ptoCarryovers: PtoCarryoverEntry[];
  ptoRequests: PtoRequest[];
  notificationSettings: Record<string, NotificationSettings>;
  notificationLogs: NotificationLog[];
  lastCreatedUserIdByCompany: Record<string, string>;
}

// ============================================================================
// CLOUD RUNTIME BRIDGE (In-Memory Mirror of Firestore Realtime Subscriptions)
// ============================================================================

export interface CloudRuntimeSession {
  userId: string;
  companyId: string;
  mode: 'cloud';
}

let cloudRuntimeStore: BackofficeStore | null = null;
let cloudRuntimeSession: CloudRuntimeSession | null = null;
let cloudMutationObserver:
  | ((prev: BackofficeStore, next: BackofficeStore) => void)
  | null = null;

export function isCloudRuntimeActive(): boolean {
  return Boolean(cloudRuntimeStore && cloudRuntimeSession);
}

export function getCloudRuntimeStore(): BackofficeStore | null {
  return cloudRuntimeStore;
}

export function setCloudRuntimeStore(
  next: BackofficeStore | null,
  silent = false
): void {
  cloudRuntimeStore = next;
  if (!silent && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('tsm-store-updated'));
  }
}

export function setCloudRuntimeSession(session: CloudRuntimeSession | null): void {
  cloudRuntimeSession = session;
  if (session && typeof window !== 'undefined') {
    // Clear any demo session when entering real cloud session
    try {
      sessionStorage.removeItem(DEMO_SESSION_KEY);
      localStorage.removeItem('tsm_phase1_current_session_v1');
      sessionStorage.removeItem('tsm_phase1_current_session_v1');
    } catch {}
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('tsm-store-updated'));
  }
}

export function getCloudRuntimeSession(): CloudRuntimeSession | null {
  return cloudRuntimeSession;
}

export function clearCloudRuntimeState(): void {
  cloudRuntimeStore = null;
  cloudRuntimeSession = null;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('tsm-store-updated'));
  }
}

export function registerCloudMutationObserver(
  observer: ((prev: BackofficeStore, next: BackofficeStore) => void) | null
): void {
  cloudMutationObserver = observer;
}

function stripPasswordsFromStore(store: BackofficeStore): BackofficeStore {
  return {
    ...store,
    users: (store.users || []).map(u => {
      const copy = { ...u };
      delete copy.password;
      return copy;
    }),
  };
}

export const ALL_NOTIFICATION_EVENTS: NotificationEventType[] = [
  'Clock IN',
  'Clock OUT',
  'Late IN',
  'Early OUT',
  'Forgot Clock In',
  'Forgot Clock Out',
  'Single Shift Clock IN',
  'Single Shift Clock OUT',
  'Before Overtime',
  'After Overtime',
  'Manager Approve Timecard',
  'Employee Approve Timecard',
  'Daily Total',
  'Weekly Total',
];

export function getAdminPermissions(): UserPermissions {
  return {
    allowEditOwnTime: true,
    allowComments: true,
    allowApproveRecords: true,
    allowViewReports: true,
    viewOwnPayRate: true,
    allowAddEntryRequest: true,
    allowAddAbsenceRequest: true,
    allowSeeWhoIsIn: true,
    accessCompanySettings: true,
    accessUsers: true,
    accessNotifications: true,
  };
}

export function getDefaultPermissionsForRole(role: Role): UserPermissions {
  if (role === 'Admin') {
    return getAdminPermissions();
  }
  if (role === 'Manager') {
    return {
      allowEditOwnTime: true,
      allowComments: true,
      allowApproveRecords: true,
      allowViewReports: true,
      viewOwnPayRate: true,
      allowAddEntryRequest: true,
      allowAddAbsenceRequest: true,
      allowSeeWhoIsIn: true,
      accessCompanySettings: false,
      accessUsers: true,
      accessNotifications: false,
    };
  }
  return {
    allowEditOwnTime: true,
    allowComments: true,
    allowApproveRecords: false,
    allowViewReports: false,
    viewOwnPayRate: true,
    allowAddEntryRequest: true,
    allowAddAbsenceRequest: true,
    allowSeeWhoIsIn: false,
    accessCompanySettings: false,
    accessUsers: false,
    accessNotifications: false,
  };
}

export function createDefaultNotificationSettings(companyId: string): NotificationSettings {
  return {
    companyId,
    masterEnabled: true,
    extraEmails: '',
    events: {
      'Clock IN': { enabled: true, toEmployee: false, toManagers: true, toAdmins: true, personEmails: '' },
      'Clock OUT': { enabled: true, toEmployee: false, toManagers: false, toAdmins: true, personEmails: '' },
      'Late IN': { enabled: true, toEmployee: true, toManagers: true, toAdmins: true, personEmails: '' },
      'Early OUT': { enabled: true, toEmployee: true, toManagers: true, toAdmins: true, personEmails: '' },
      'Forgot Clock In': { enabled: true, toEmployee: true, toManagers: true, toAdmins: true, personEmails: '' },
      'Forgot Clock Out': { enabled: false, toEmployee: true, toManagers: true, toAdmins: true, personEmails: '' },
      'Single Shift Clock IN': { enabled: false, toEmployee: false, toManagers: true, toAdmins: false, personEmails: '' },
      'Single Shift Clock OUT': { enabled: false, toEmployee: false, toManagers: true, toAdmins: false, personEmails: '' },
      'Before Overtime': { enabled: false, toEmployee: true, toManagers: true, toAdmins: true, personEmails: '' },
      'After Overtime': { enabled: false, toEmployee: true, toManagers: true, toAdmins: true, personEmails: '' },
      'Manager Approve Timecard': { enabled: true, toEmployee: true, toManagers: false, toAdmins: true, personEmails: '' },
      'Employee Approve Timecard': { enabled: true, toEmployee: false, toManagers: true, toAdmins: true, personEmails: '' },
      'Daily Total': { enabled: false, toEmployee: true, toManagers: false, toAdmins: false, personEmails: '' },
      'Weekly Total': { enabled: false, toEmployee: true, toManagers: true, toAdmins: true, personEmails: '' },
    },
  };
}

export function createDefaultShiftsForCompany(companyId: string): Shift[] {
  return [
    {
      id: `shift_day_${companyId}`,
      companyId,
      name: 'Day Shift',
      startTime: '09:00',
      stopTime: '17:00',
      archived: false,
      autoClockOutEnabled: false,
      autoClockOutTime: '17:30',
      ifClockInBeforeEnabled: false,
      ifClockInBeforeTime: '08:45',
      ifClockInBeforeAction: 'Allow',
      notAllowClockInBeforeEnabled: false,
      notAllowClockInBeforeTime: '08:30',
      notAllowClockInAfterEnabled: false,
      notAllowClockInAfterTime: '10:00',
      ifClockOutAfterEnabled: false,
      ifClockOutAfterTime: '17:15',
      ifClockOutAfterAction: 'Allow',
      notAllowClockOutBeforeEnabled: false,
      notAllowClockOutBeforeTime: '16:30',
      notAllowClockOutAfterEnabled: false,
      notAllowClockOutAfterTime: '18:30',
    },
    {
      id: `shift_morning_route_${companyId}`,
      companyId,
      name: 'Morning Route',
      startTime: '08:30',
      stopTime: '17:00',
      archived: false,
      autoClockOutEnabled: false,
      autoClockOutTime: '17:30',
      ifClockInBeforeEnabled: false,
      ifClockInBeforeTime: '08:15',
      ifClockInBeforeAction: 'Allow',
      notAllowClockInBeforeEnabled: false,
      notAllowClockInBeforeTime: '08:00',
      notAllowClockInAfterEnabled: false,
      notAllowClockInAfterTime: '09:30',
      ifClockOutAfterEnabled: false,
      ifClockOutAfterTime: '17:15',
      ifClockOutAfterAction: 'Allow',
      notAllowClockOutBeforeEnabled: false,
      notAllowClockOutBeforeTime: '16:00',
      notAllowClockOutAfterEnabled: false,
      notAllowClockOutAfterTime: '18:30',
    },
  ];
}

export function createDefaultOvertimeRulesForCompany(companyId: string, weekly = true): OvertimeRule[] {
  return [
    {
      id: `ot_default_${companyId}`,
      companyId,
      name: 'Standard Weekly 40h',
      isDefault: true,
      type: weekly ? 'Weekly' : 'Bi-weekly',
      thresholdHours: 40,
      otRateMultiplier: 1.5,
      doubleTimeEnabled: true,
      doubleTimeAfterHours: 336,
      doubleTimeMultiplier: 2.0,
      dailyOvertimeEnabled: false,
      dailyOvertimeThreshold: 8,
      dailyOvertimeMultiplier: 1.5,
      specialWeekDays: [0, 1, 2, 3, 4, 5, 6].map(d => ({
        dayOfWeek: d,
        enabled: false,
        thresholdHours: 0,
        rateMultiplier: 1.5,
      })),
      specialCalendarDays: [],
      dailyOtAutoClockOut: false,
      weeklyOtAutoClockOut: false,
    },
    {
      id: `ot_daily_holiday_${companyId}`,
      companyId,
      name: 'Daily >8h + Holiday 2.0x',
      isDefault: false,
      type: 'Weekly',
      thresholdHours: 40,
      otRateMultiplier: 1.5,
      doubleTimeEnabled: true,
      doubleTimeAfterHours: 336,
      doubleTimeMultiplier: 2.0,
      dailyOvertimeEnabled: true,
      dailyOvertimeThreshold: 8,
      dailyOvertimeMultiplier: 1.5,
      specialWeekDays: [0, 1, 2, 3, 4, 5, 6].map(d => ({
        dayOfWeek: d,
        enabled: d === 0, // Sunday 1.5x example
        thresholdHours: 0,
        rateMultiplier: 1.5,
      })),
      specialCalendarDays: [
        {
          id: `scd_thanksgiving_${companyId}`,
          date: '2026-11-26',
          name: 'Thanksgiving Day',
          thresholdHours: 0,
          rateMultiplier: 2.0,
        },
      ],
      dailyOtAutoClockOut: false,
      weeklyOtAutoClockOut: false,
    },
  ];
}

export function createDefaultPtoTypesForCompany(companyId: string): PtoType[] {
  // Exact 5 seeded PTO Names per Part D1: Comp Time, Holiday, Personal, Sick, Vacation
  return [
    { id: `pto_comp_${companyId}`, companyId, name: 'Comp Time', paidDefault: true, color: '#8B5CF6' },
    { id: `pto_holiday_${companyId}`, companyId, name: 'Holiday', paidDefault: true, color: '#F59E0B' },
    { id: `pto_personal_${companyId}`, companyId, name: 'Personal', paidDefault: true, color: '#0EA5E9' },
    { id: `pto_sick_${companyId}`, companyId, name: 'Sick', paidDefault: true, color: '#10B981' },
    { id: `pto_vacation_${companyId}`, companyId, name: 'Vacation', paidDefault: true, color: '#4F46E5' },
  ];
}

function createDefaultPtoAccrualsForCompany(
  companyId: string,
  departments: Department[],
  ptoTypes: PtoType[]
): PtoAccrualRule[] {
  const sick = ptoTypes.find(t => t.name === 'Sick');
  const vacation = ptoTypes.find(t => t.name === 'Vacation');
  const personal = ptoTypes.find(t => t.name === 'Personal');
  const rules: PtoAccrualRule[] = [];

  for (const dept of departments.filter(d => d.companyId === companyId)) {
    if (sick) {
      rules.push({
        id: `pto_acc_sick_${dept.id}`,
        companyId,
        ptoTypeId: sick.id,
        scopeType: 'Department',
        departmentId: dept.id,
        frequency: 'Yearly Allotment',
        awardAmount: 40, // 40 hrs/yr sick allotment
        includeInOvertimeCalc: false,
      });
    }
    if (vacation) {
      rules.push({
        id: `pto_acc_vac_${dept.id}`,
        companyId,
        ptoTypeId: vacation.id,
        scopeType: 'Department',
        departmentId: dept.id,
        frequency: 'Based On Hours Worked',
        awardAmount: 0.05, // 0.05 hrs per hour worked (2 hrs per 40h week)
        includeInOvertimeCalc: false,
      });
    }
    if (personal) {
      rules.push({
        id: `pto_acc_pers_${dept.id}`,
        companyId,
        ptoTypeId: personal.id,
        scopeType: 'Department',
        departmentId: dept.id,
        frequency: 'Monthly',
        awardAmount: 2, // 2 hrs/month
        includeInOvertimeCalc: false,
      });
    }
  }
  return rules;
}

function createDefaultPtoCarryoversForCompany(
  companyId: string,
  users: AppUser[],
  ptoTypes: PtoType[]
): PtoCarryoverEntry[] {
  const vacation = ptoTypes.find(t => t.name === 'Vacation');
  const compTime = ptoTypes.find(t => t.name === 'Comp Time');
  const entries: PtoCarryoverEntry[] = [];
  for (const u of users.filter(x => x.companyId === companyId && !x.archived)) {
    if (vacation) {
      entries.push({
        id: `pto_carry_vac_${u.id}`,
        companyId,
        userId: u.id,
        ptoTypeId: vacation.id,
        carryoverHours: 16,
      });
    }
    if (compTime) {
      entries.push({
        id: `pto_carry_comp_${u.id}`,
        companyId,
        userId: u.id,
        ptoTypeId: compTime.id,
        carryoverHours: 8,
      });
    }
  }
  return entries;
}

const COMPANY_IDB_NAME = 'TimesheetManagerDB';
const COMPANY_IDB_STORE = 'app_settings';
const COMPANY_IDB_KEY = 'default_company_name';
const LAST_COMPANY_STORAGE_KEY = 'last_active_company';
export const DEFAULT_COMPANY_FALLBACK = 'Company Name';

export function formatCompanyCodeToName(rawCode: string): string {
  const cleaned = rawCode.trim();
  if (!cleaned) return '';
  const normalizedKey = cleaned.toLowerCase().replace(/[\s_-]+/g, '_');
  if (normalizedKey === 'roya_transportation' || normalizedKey === 'royal_transportation') {
    return 'Royal Transportation';
  }
  return cleaned
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map(word => (word ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : ''))
    .join(' ');
}

export function saveCompanyToIndexedDB(companyName: string): void {
  if (typeof window === 'undefined' || !('indexedDB' in window) || !companyName) return;
  try {
    const req = window.indexedDB.open(COMPANY_IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(COMPANY_IDB_STORE)) {
        db.createObjectStore(COMPANY_IDB_STORE);
      }
    };
    req.onsuccess = () => {
      try {
        const db = req.result;
        const tx = db.transaction(COMPANY_IDB_STORE, 'readwrite');
        tx.objectStore(COMPANY_IDB_STORE).put(companyName, COMPANY_IDB_KEY);
        tx.oncomplete = () => db.close();
      } catch {}
    };
  } catch {}
}

export function loadCompanyFromIndexedDB(): Promise<string | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise(resolve => {
    try {
      const req = window.indexedDB.open(COMPANY_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(COMPANY_IDB_STORE)) {
          db.createObjectStore(COMPANY_IDB_STORE);
        }
      };
      req.onsuccess = () => {
        try {
          const db = req.result;
          const tx = db.transaction(COMPANY_IDB_STORE, 'readonly');
          const getReq = tx.objectStore(COMPANY_IDB_STORE).get(COMPANY_IDB_KEY);
          getReq.onsuccess = () => {
            const val =
              typeof getReq.result === 'string' && getReq.result.trim()
                ? getReq.result.trim()
                : null;
            db.close();
            resolve(val);
          };
          getReq.onerror = () => {
            db.close();
            resolve(null);
          };
        } catch {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function persistActiveCompany(companyName: string): void {
  if (typeof window === 'undefined' || !companyName) return;
  try {
    localStorage.setItem(LAST_COMPANY_STORAGE_KEY, companyName);
    const rawList = localStorage.getItem('companies_list');
    let list: string[] = [];
    if (rawList) {
      try {
        list = JSON.parse(rawList);
      } catch {
        list = [];
      }
    }
    if (!Array.isArray(list)) list = [];
    if (!list.includes(companyName)) {
      list.push(companyName);
      localStorage.setItem('companies_list', JSON.stringify(list));
    }
  } catch {}
  saveCompanyToIndexedDB(companyName);
}

export function resolveActiveCompanyNameFromUrlOrStorage(): string {
  if (typeof window !== 'undefined') {
    try {
      const params = new URLSearchParams(window.location.search);
      const codeParam = params.get('code');
      if (codeParam && codeParam.trim()) {
        const resolved = formatCompanyCodeToName(codeParam);
        if (resolved) {
          persistActiveCompany(resolved);
          return resolved;
        }
      }
    } catch {}

    try {
      const saved = localStorage.getItem(LAST_COMPANY_STORAGE_KEY);
      if (saved && saved.trim()) {
        return saved.trim();
      }
    } catch {}
  }
  return DEFAULT_COMPANY_FALLBACK;
}

function buildInitialSeedStore(): BackofficeStore {
  const companyId = 'comp_royal';
  const resolvedCompanyName = resolveActiveCompanyNameFromUrlOrStorage();
  const shortCode =
    resolvedCompanyName
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 6)
      .toUpperCase() || 'COMP';

  const royalCompany: Company = {
    id: companyId,
    name: resolvedCompanyName,
    shortName: shortCode,
    ownerEmail: 'alex@company.com',
    weekStartDay: 0, // Sunday
    payPeriodType: 'Bi-Weekly',
    payPeriodStartDate: '2026-10-11',
    defaultTimezone: 'America/New_York',
    dateFormat: 'US',
    timeFormat: '12-hour',
    timeTotalsFormat: '2.50',
    currencySymbol: '$',
    roundingInDir: 'NEAREST',
    roundingInMins: 1,
    roundingOutDir: 'NEAREST',
    roundingOutMins: 1,
    autoLunchMode: 'Yes',
    autoLunchMinutes: 30,
    autoLunchAfterHours: 6,
    defaultShiftStart: '09:00',
    defaultShiftEnd: '17:00',
    minLunchMinutes: 30,
    calculateOvertimeWeekly: true,
    highlightPublicHolidays: true,
    holidayCountry: 'US',
    approvalMode: 'Employee and Manager',
    // Phase 2 defaults — ALL OFF / Phase 1 behavior (Part G3 & I10)
    blockClockInIfNotScheduled: false,
    allowSelectShiftOnClockIn: false,
    allowRequestPtoMode: 'In All Conditions',
    editLockMode: 'Off',
    editLockFixedDate: '',
    editLockDynamicDays: 90,
    latePenaltyEnabled: false,
    latePenaltyMinutes: 15,
    minBreakMinutes: 0,
    clockInOutGapMinutes: 0,
    forgotClockOutMode: 'Leave open',
    forcedGpsEnabled: false,
    cameraRequiredEnabled: false,
    customFieldLabels: { A1: '', A2: '', A3: '', A4: '', A5: '' },
    employeeEditNoteEnabled: false,
    employeeEditNoteRetainDays: 45,
    requireNoteOnClockIn: false,
  };

  const departments: Department[] = [
    {
      id: 'dept_office',
      companyId,
      name: 'Office',
      code: 'OFF',
      managerIds: [],
      trackDepartmentHours: false,
    },
    {
      id: 'dept_dispatch',
      companyId,
      name: 'Dispatch',
      code: 'DSP',
      managerIds: ['user_manager1'],
      trackDepartmentHours: false,
    },
    {
      id: 'dept_drivers',
      companyId,
      name: 'Drivers',
      code: 'DRV',
      managerIds: ['user_manager1'],
      trackDepartmentHours: false,
    },
  ];

  const users: AppUser[] = [
    {
      id: 'user_admin1',
      companyId,
      firstName: 'Alex',
      lastName: 'Owner',
      fullName: 'Alex Owner',
      username: 'admin1',
      employeeNumber: 'EMP-001',
      email: 'alex@royal-trans.com',
      mobilePhone: '555-0101',
      departmentId: 'dept_office',
      role: 'Admin',
      status: 'Active',
      archived: false,
      hireDate: '2024-01-15',
      employmentType: 'Full Time',
      rateType: 'Salary',
      payRate: 2500.0,
      timezone: 'Company default',
      autoLunchMode: 'Use company setting',
      autoLunchMinutes: 30,
      autoLunchAfterHours: 6,
      permissions: getAdminPermissions(),
      overtimeRuleEnabled: true,
      overtimeRuleId: '',
      employeeSelfNotifications: true,
      customFields: {},
    },
    {
      id: 'user_manager1',
      companyId,
      firstName: 'Maria',
      lastName: 'Manager',
      fullName: 'Maria Manager',
      username: 'manager1',
      employeeNumber: 'EMP-002',
      email: 'maria@royal-trans.com',
      mobilePhone: '555-0102',
      departmentId: 'dept_dispatch',
      role: 'Manager',
      status: 'Active',
      archived: false,
      hireDate: '2024-03-01',
      employmentType: 'Full Time',
      rateType: 'Hourly',
      payRate: 32.0,
      timezone: 'Company default',
      autoLunchMode: 'Use company setting',
      autoLunchMinutes: 30,
      autoLunchAfterHours: 6,
      permissions: {
        allowEditOwnTime: true,
        allowComments: true,
        allowApproveRecords: true,
        allowViewReports: true,
        viewOwnPayRate: true,
        allowAddEntryRequest: true,
        allowAddAbsenceRequest: true,
        allowSeeWhoIsIn: true,
        accessCompanySettings: false,
        accessUsers: true,
        accessNotifications: false,
      },
      overtimeRuleEnabled: true,
      overtimeRuleId: '',
      employeeSelfNotifications: true,
      customFields: {},
    },
    {
      id: 'user_emp1',
      companyId,
      firstName: 'Emily',
      lastName: 'Employee',
      fullName: 'Emily Employee',
      username: 'emp1',
      employeeNumber: 'EMP-003',
      email: 'emily@royal-trans.com',
      mobilePhone: '555-0103',
      departmentId: 'dept_office',
      role: 'Employee',
      status: 'Active',
      archived: false,
      hireDate: '2025-02-10',
      employmentType: 'Full Time',
      rateType: 'Hourly',
      payRate: 24.0,
      timezone: 'Company default',
      autoLunchMode: 'Use company setting',
      autoLunchMinutes: 30,
      autoLunchAfterHours: 6,
      permissions: {
        allowEditOwnTime: true,
        allowComments: true,
        allowApproveRecords: false,
        allowViewReports: false,
        viewOwnPayRate: true,
        allowAddEntryRequest: true,
        allowAddAbsenceRequest: true,
        allowSeeWhoIsIn: false,
        accessCompanySettings: false,
        accessUsers: false,
        accessNotifications: false,
      },
      overtimeRuleEnabled: true,
      overtimeRuleId: '',
      employeeSelfNotifications: true,
      customFields: {},
    },
    {
      id: 'user_emp2',
      companyId,
      firstName: 'David',
      lastName: 'Driver',
      fullName: 'David Driver',
      username: 'emp2',
      employeeNumber: 'EMP-004',
      email: 'david@royal-trans.com',
      mobilePhone: '555-0104',
      departmentId: 'dept_drivers',
      role: 'Employee',
      status: 'Active',
      archived: false,
      hireDate: '2025-05-12',
      employmentType: 'Full Time',
      rateType: 'Hourly',
      payRate: 28.0,
      timezone: 'Company default',
      autoLunchMode: 'Use company setting',
      autoLunchMinutes: 30,
      autoLunchAfterHours: 6,
      permissions: {
        allowEditOwnTime: false,
        allowComments: true,
        allowApproveRecords: false,
        allowViewReports: false,
        viewOwnPayRate: true,
        allowAddEntryRequest: true,
        allowAddAbsenceRequest: true,
        allowSeeWhoIsIn: false,
        accessCompanySettings: false,
        accessUsers: false,
        accessNotifications: false,
      },
      overtimeRuleEnabled: true,
      overtimeRuleId: '',
      employeeSelfNotifications: true,
      customFields: {},
    },
    {
      id: 'user_emp3',
      companyId,
      firstName: 'Ian',
      lastName: 'Inactive',
      fullName: 'Ian Inactive',
      username: 'emp3',
      employeeNumber: 'EMP-005',
      email: 'ian@royal-trans.com',
      mobilePhone: '555-0105',
      departmentId: 'dept_drivers',
      role: 'Employee',
      status: 'Inactive',
      archived: false,
      hireDate: '2024-08-20',
      employmentType: 'Part Time',
      rateType: 'Hourly',
      payRate: 22.0,
      timezone: 'Company default',
      autoLunchMode: 'Use company setting',
      autoLunchMinutes: 30,
      autoLunchAfterHours: 6,
      permissions: {
        allowEditOwnTime: false,
        allowComments: false,
        allowApproveRecords: false,
        allowViewReports: false,
        viewOwnPayRate: true,
        allowAddEntryRequest: false,
        allowAddAbsenceRequest: false,
        allowSeeWhoIsIn: false,
        accessCompanySettings: false,
        accessUsers: false,
        accessNotifications: false,
      },
      overtimeRuleEnabled: true,
      overtimeRuleId: '',
      employeeSelfNotifications: true,
      customFields: {},
    },
  ];

  const ptoTypes = createDefaultPtoTypesForCompany(companyId);
  const sickType = ptoTypes.find(t => t.name === 'Sick');

  // Locked Phase 1 demo records (10/11–10/24: 95.25 hrs, $2,446 Hourly + $2,500 Salary = $4,946)
  // PLUS the 7 unapproved 0.00-hr Emily test records preserved per Part A4 & I12.
  const records: TimeRecord[] = [
    {
      id: 'rec_seed_1',
      companyId,
      userId: 'user_emp1',
      date: '2026-10-12',
      recordType: 'Work',
      rawTimeIn: '09:00',
      rawTimeOut: '17:30',
      timeIn: '09:00',
      timeOut: '17:30',
      workingNow: false,
      savedWorkedHours: 8.0,
      savedLunchDeductedMins: 30,
      lateIn: false,
      earlyOut: false,
      comment: 'Regular Monday shift',
      approvedByManager: true,
      approvedByEmployee: true,
      lockedRegHours: 8.0,
      lockedOtHours: 0,
      lockedDtHours: 0,
      createdAt: '2026-10-12T17:30:00Z',
    },
    {
      id: 'rec_seed_2',
      companyId,
      userId: 'user_emp1',
      date: '2026-10-13',
      recordType: 'Work',
      rawTimeIn: '09:15',
      rawTimeOut: '17:30',
      timeIn: '09:15',
      timeOut: '17:30',
      workingNow: false,
      savedWorkedHours: 7.75,
      savedLunchDeductedMins: 30,
      lateIn: true,
      earlyOut: false,
      comment: 'Traffic delay on I-95',
      approvedByManager: true,
      approvedByEmployee: true,
      lockedRegHours: 7.75,
      lockedOtHours: 0,
      lockedDtHours: 0,
      createdAt: '2026-10-13T17:30:00Z',
    },
    {
      id: 'rec_seed_3',
      companyId,
      userId: 'user_emp1',
      date: '2026-10-14',
      recordType: 'Work',
      rawTimeIn: '09:00',
      rawTimeOut: '17:30',
      timeIn: '09:00',
      timeOut: '17:30',
      workingNow: false,
      savedWorkedHours: 8.0,
      savedLunchDeductedMins: 30,
      lateIn: false,
      earlyOut: false,
      comment: '',
      approvedByManager: true,
      approvedByEmployee: true,
      lockedRegHours: 8.0,
      lockedOtHours: 0,
      lockedDtHours: 0,
      createdAt: '2026-10-14T17:30:00Z',
    },
    {
      id: 'rec_seed_4',
      companyId,
      userId: 'user_emp1',
      date: '2026-10-15',
      recordType: 'Absence',
      absenceType: 'Sick',
      ptoTypeId: sickType?.id,
      absenceHours: 8.0,
      isPaid: true,
      comment: 'Medical appointment / Sick day',
      approvedByManager: true,
      approvedByEmployee: true,
      createdAt: '2026-10-15T09:00:00Z',
    },
    {
      id: 'rec_seed_5',
      companyId,
      userId: 'user_emp1',
      date: '2026-10-16',
      recordType: 'Work',
      rawTimeIn: '09:00',
      rawTimeOut: '16:30',
      timeIn: '09:00',
      timeOut: '16:30',
      workingNow: false,
      savedWorkedHours: 7.0,
      savedLunchDeductedMins: 30,
      lateIn: false,
      earlyOut: true,
      comment: 'Left 30m early with notice',
      approvedByManager: true,
      approvedByEmployee: true,
      lockedRegHours: 7.0,
      lockedOtHours: 0,
      lockedDtHours: 0,
      createdAt: '2026-10-16T16:30:00Z',
    },
    {
      id: 'rec_seed_6',
      companyId,
      userId: 'user_emp1',
      date: '2026-10-19',
      recordType: 'Work',
      rawTimeIn: '09:00',
      rawTimeOut: '17:30',
      timeIn: '09:00',
      timeOut: '17:30',
      workingNow: false,
      savedWorkedHours: 8.0,
      savedLunchDeductedMins: 30,
      lateIn: false,
      earlyOut: false,
      comment: '',
      approvedByManager: true,
      approvedByEmployee: true,
      lockedRegHours: 8.0,
      lockedOtHours: 0,
      lockedDtHours: 0,
      createdAt: '2026-10-19T17:30:00Z',
    },
    {
      id: 'rec_seed_7',
      companyId,
      userId: 'user_emp1',
      date: '2026-10-20',
      recordType: 'Work',
      rawTimeIn: '09:00',
      rawTimeOut: '17:30',
      timeIn: '09:00',
      timeOut: '17:30',
      workingNow: false,
      savedWorkedHours: 8.0,
      savedLunchDeductedMins: 30,
      lateIn: false,
      earlyOut: false,
      comment: 'Pending manager review',
      approvedByManager: false,
      approvedByEmployee: true,
      createdAt: '2026-10-20T17:30:00Z',
    },
    {
      id: 'rec_seed_8',
      companyId,
      userId: 'user_emp1',
      date: '2026-10-21',
      recordType: 'Adjustment',
      adjustmentType: 'Hours',
      adjustmentOp: 'Addition',
      adjustmentValue: 0.5,
      comment: 'Safety training completion credit',
      approvedByManager: true,
      approvedByEmployee: true,
      createdAt: '2026-10-21T12:00:00Z',
    },
    // David Driver (emp2)
    {
      id: 'rec_seed_9',
      companyId,
      userId: 'user_emp2',
      date: '2026-10-12',
      recordType: 'Work',
      rawTimeIn: '08:30',
      rawTimeOut: '17:00',
      timeIn: '08:30',
      timeOut: '17:00',
      workingNow: false,
      savedWorkedHours: 8.0,
      savedLunchDeductedMins: 30,
      lateIn: false,
      earlyOut: false,
      comment: 'Route A-101',
      approvedByManager: true,
      approvedByEmployee: true,
      lockedRegHours: 8.0,
      lockedOtHours: 0,
      lockedDtHours: 0,
      createdAt: '2026-10-12T17:00:00Z',
    },
    {
      id: 'rec_seed_10',
      companyId,
      userId: 'user_emp2',
      date: '2026-10-13',
      recordType: 'Work',
      rawTimeIn: '08:30',
      rawTimeOut: '17:00',
      timeIn: '08:30',
      timeOut: '17:00',
      workingNow: false,
      savedWorkedHours: 8.0,
      savedLunchDeductedMins: 30,
      lateIn: false,
      earlyOut: false,
      comment: 'Route A-102',
      approvedByManager: true,
      approvedByEmployee: true,
      lockedRegHours: 8.0,
      lockedOtHours: 0,
      lockedDtHours: 0,
      createdAt: '2026-10-13T17:00:00Z',
    },
    {
      id: 'rec_seed_11',
      companyId,
      userId: 'user_emp2',
      date: '2026-10-14',
      recordType: 'Work',
      rawTimeIn: '08:30',
      rawTimeOut: '17:00',
      timeIn: '08:30',
      timeOut: '17:00',
      workingNow: false,
      savedWorkedHours: 8.0,
      savedLunchDeductedMins: 30,
      lateIn: false,
      earlyOut: false,
      comment: 'Route A-103',
      approvedByManager: true,
      approvedByEmployee: true,
      lockedRegHours: 8.0,
      lockedOtHours: 0,
      lockedDtHours: 0,
      createdAt: '2026-10-14T17:00:00Z',
    },
    {
      id: 'rec_seed_12',
      companyId,
      userId: 'user_emp2',
      date: '2026-10-19',
      recordType: 'Work',
      rawTimeIn: '08:30',
      rawTimeOut: '17:00',
      timeIn: '08:30',
      timeOut: '17:00',
      workingNow: false,
      savedWorkedHours: 8.0,
      savedLunchDeductedMins: 30,
      lateIn: false,
      earlyOut: false,
      comment: 'North corridor shuttle',
      approvedByManager: true,
      approvedByEmployee: true,
      lockedRegHours: 8.0,
      lockedOtHours: 0,
      lockedDtHours: 0,
      createdAt: '2026-10-19T17:00:00Z',
    },
    {
      id: 'rec_seed_13',
      companyId,
      userId: 'user_emp2',
      date: '2026-10-20',
      recordType: 'Work',
      rawTimeIn: '08:30',
      rawTimeOut: '17:00',
      timeIn: '08:30',
      timeOut: '17:00',
      workingNow: false,
      savedWorkedHours: 8.0,
      savedLunchDeductedMins: 30,
      lateIn: false,
      earlyOut: false,
      comment: 'Airport charter run',
      approvedByManager: false,
      approvedByEmployee: false,
      createdAt: '2026-10-20T17:00:00Z',
    },
    // Seven 0.00-hr Emily test records from Phase 1 demo state (all unapproved — Part A4 & I12)
    {
      id: 'rec_test_emp1_1',
      companyId,
      userId: 'user_emp1',
      date: '2026-10-24',
      recordType: 'Work',
      rawTimeIn: '14:10',
      rawTimeOut: '14:10',
      timeIn: '14:10',
      timeOut: '14:10',
      workingNow: false,
      savedWorkedHours: 0,
      savedLunchDeductedMins: 0,
      lateIn: true,
      earlyOut: true,
      comment: '',
      approvedByManager: false,
      approvedByEmployee: false,
      createdAt: '2026-10-24T14:10:00Z',
    },
    {
      id: 'rec_test_emp1_2',
      companyId,
      userId: 'user_emp1',
      date: '2026-10-24',
      recordType: 'Work',
      rawTimeIn: '16:05',
      rawTimeOut: '16:05',
      timeIn: '16:05',
      timeOut: '16:05',
      workingNow: false,
      savedWorkedHours: 0,
      savedLunchDeductedMins: 0,
      lateIn: true,
      earlyOut: true,
      comment: '',
      approvedByManager: false,
      approvedByEmployee: false,
      createdAt: '2026-10-24T16:05:00Z',
    },
    {
      id: 'rec_test_emp1_3',
      companyId,
      userId: 'user_emp1',
      date: '2026-10-25',
      recordType: 'Work',
      rawTimeIn: '10:32',
      rawTimeOut: '10:32',
      timeIn: '10:32',
      timeOut: '10:32',
      workingNow: false,
      savedWorkedHours: 0,
      savedLunchDeductedMins: 0,
      lateIn: true,
      earlyOut: true,
      comment: '',
      approvedByManager: false,
      approvedByEmployee: false,
      createdAt: '2026-10-25T10:32:00Z',
    },
    {
      id: 'rec_test_emp1_4',
      companyId,
      userId: 'user_emp1',
      date: '2026-10-25',
      recordType: 'Work',
      rawTimeIn: '22:10',
      rawTimeOut: '22:10',
      timeIn: '22:10',
      timeOut: '22:10',
      workingNow: false,
      savedWorkedHours: 0,
      savedLunchDeductedMins: 0,
      lateIn: true,
      earlyOut: false,
      comment: '',
      approvedByManager: false,
      approvedByEmployee: false,
      createdAt: '2026-10-25T22:10:00Z',
    },
    {
      id: 'rec_test_emp1_5',
      companyId,
      userId: 'user_emp1',
      date: '2026-10-25',
      recordType: 'Work',
      rawTimeIn: '22:11',
      rawTimeOut: '22:11',
      timeIn: '22:11',
      timeOut: '22:11',
      workingNow: false,
      savedWorkedHours: 0,
      savedLunchDeductedMins: 0,
      lateIn: true,
      earlyOut: false,
      comment: '',
      approvedByManager: false,
      approvedByEmployee: false,
      createdAt: '2026-10-25T22:11:00Z',
    },
    {
      id: 'rec_test_emp1_6',
      companyId,
      userId: 'user_emp1',
      date: '2026-10-26',
      recordType: 'Work',
      rawTimeIn: '07:25',
      rawTimeOut: '07:25',
      timeIn: '07:25',
      timeOut: '07:25',
      workingNow: false,
      savedWorkedHours: 0,
      savedLunchDeductedMins: 0,
      lateIn: false,
      earlyOut: true,
      comment: '',
      approvedByManager: false,
      approvedByEmployee: false,
      createdAt: '2026-10-26T07:25:00Z',
    },
    {
      id: 'rec_test_emp1_7',
      companyId,
      userId: 'user_emp1',
      date: '2026-10-26',
      recordType: 'Work',
      rawTimeIn: '07:26',
      rawTimeOut: '07:26',
      timeIn: '07:26',
      timeOut: '07:26',
      workingNow: false,
      savedWorkedHours: 0,
      savedLunchDeductedMins: 0,
      lateIn: false,
      earlyOut: true,
      comment: '',
      approvedByManager: false,
      approvedByEmployee: false,
      createdAt: '2026-10-26T07:26:00Z',
    },
  ];

  const notificationLogs: NotificationLog[] = [
    {
      id: 'notif_seed_1',
      companyId,
      timestamp: '2026-10-13T09:15:00Z',
      event: 'Late IN',
      employeeName: 'Emily Employee',
      userId: 'user_emp1',
      recipients: ['emily@royal-trans.com', 'alex@royal-trans.com'],
      details: 'Clocked in at 9:15 AM (Shift start: 9:00 AM)',
    },
    {
      id: 'notif_seed_2',
      companyId,
      timestamp: '2026-10-16T16:30:00Z',
      event: 'Early OUT',
      employeeName: 'Emily Employee',
      userId: 'user_emp1',
      recipients: ['emily@royal-trans.com', 'alex@royal-trans.com'],
      details: 'Clocked out at 4:30 PM (Shift end: 5:00 PM)',
    },
  ];

  const shifts = createDefaultShiftsForCompany(companyId);
  const overtimeRules = createDefaultOvertimeRulesForCompany(companyId, true);
  const ptoAccrualRules = createDefaultPtoAccrualsForCompany(companyId, departments, ptoTypes);
  const ptoCarryovers = createDefaultPtoCarryoversForCompany(companyId, users, ptoTypes);

  return {
    companies: [royalCompany],
    departments,
    users,
    records,
    shifts,
    shiftSchedules: [],
    weeklyShiftPlans: [],
    overtimeRules,
    ptoTypes,
    ptoAccrualRules,
    ptoCarryovers,
    ptoRequests: [],
    notificationSettings: {
      [companyId]: createDefaultNotificationSettings(companyId),
    },
    notificationLogs,
    lastCreatedUserIdByCompany: {
      [companyId]: 'user_emp2',
    },
  };
}

function hydrateExistingStore(parsed: BackofficeStore, activeCompanyName: string): BackofficeStore {
  let hasUrlCodeOverride = false;
  if (typeof window !== 'undefined') {
    try {
      hasUrlCodeOverride = Boolean(new URLSearchParams(window.location.search).get('code')?.trim());
    } catch {}
  }

  parsed.companies = parsed.companies.map((c: Company, idx: number) => ({
    ...c,
    name:
      idx === 0 &&
      (hasUrlCodeOverride ||
        (c.id === 'comp_royal' && activeCompanyName !== DEFAULT_COMPANY_FALLBACK))
        ? activeCompanyName
        : c.name,
    calculateOvertimeWeekly: c.calculateOvertimeWeekly !== false,
    calculateDailyOvertime: Boolean(c.calculateDailyOvertime),
    highlightPublicHolidays: c.highlightPublicHolidays !== false,
    holidayCountry: c.holidayCountry || 'US',
    blockClockInIfNotScheduled: Boolean(c.blockClockInIfNotScheduled),
    allowSelectShiftOnClockIn: Boolean(c.allowSelectShiftOnClockIn),
    allowRequestPtoMode: 'In All Conditions',
    editLockMode: c.editLockMode || 'Off',
    editLockFixedDate: c.editLockFixedDate || '',
    editLockDynamicDays: c.editLockDynamicDays ?? 90,
    latePenaltyEnabled: Boolean(c.latePenaltyEnabled),
    latePenaltyMinutes: c.latePenaltyMinutes ?? 15,
    minBreakMinutes: c.minBreakMinutes ?? 0,
    clockInOutGapMinutes: c.clockInOutGapMinutes ?? 0,
    forgotClockOutMode: c.forgotClockOutMode || 'Leave open',
    forcedGpsEnabled: Boolean(c.forcedGpsEnabled),
    cameraRequiredEnabled: Boolean(c.cameraRequiredEnabled),
    customFieldLabels: c.customFieldLabels || { A1: '', A2: '', A3: '', A4: '', A5: '' },
    employeeEditNoteEnabled: Boolean(c.employeeEditNoteEnabled),
    employeeEditNoteRetainDays: c.employeeEditNoteRetainDays ?? 45,
    requireNoteOnClockIn: Boolean(c.requireNoteOnClockIn),
  }));

  parsed.departments = (parsed.departments || []).map(d => ({
    ...d,
    managerIds: Array.isArray(d.managerIds) ? d.managerIds : [],
    trackDepartmentHours: Boolean(d.trackDepartmentHours),
  }));

  parsed.users = (parsed.users || []).map(u => ({
    ...u,
    overtimeRuleEnabled: u.overtimeRuleEnabled !== false,
    overtimeRuleId: u.overtimeRuleId || '',
    employeeSelfNotifications: u.employeeSelfNotifications !== false,
    customFields: u.customFields || {},
  }));

  if (!Array.isArray(parsed.shifts)) {
    parsed.shifts = parsed.companies.flatMap(c => createDefaultShiftsForCompany(c.id));
  }
  if (!Array.isArray(parsed.shiftSchedules)) parsed.shiftSchedules = [];
  if (!Array.isArray(parsed.weeklyShiftPlans)) parsed.weeklyShiftPlans = [];

  if (!Array.isArray(parsed.overtimeRules) || parsed.overtimeRules.length === 0) {
    parsed.overtimeRules = parsed.companies.flatMap(c =>
      createDefaultOvertimeRulesForCompany(c.id, c.calculateOvertimeWeekly !== false)
    );
  } else {
    // Ensure every company has at least one default rule
    for (const c of parsed.companies) {
      const compRules = parsed.overtimeRules.filter(r => r.companyId === c.id);
      if (compRules.length === 0) {
        parsed.overtimeRules.push(
          ...createDefaultOvertimeRulesForCompany(c.id, c.calculateOvertimeWeekly !== false)
        );
      }
    }
  }

  if (!Array.isArray(parsed.ptoTypes) || parsed.ptoTypes.length === 0) {
    parsed.ptoTypes = parsed.companies.flatMap(c => createDefaultPtoTypesForCompany(c.id));
  }
  if (!Array.isArray(parsed.ptoAccrualRules)) {
    parsed.ptoAccrualRules = parsed.companies.flatMap(c =>
      createDefaultPtoAccrualsForCompany(c.id, parsed.departments, parsed.ptoTypes)
    );
  }
  if (!Array.isArray(parsed.ptoCarryovers)) {
    parsed.ptoCarryovers = parsed.companies.flatMap(c =>
      createDefaultPtoCarryoversForCompany(c.id, parsed.users, parsed.ptoTypes)
    );
  }
  if (!Array.isArray(parsed.ptoRequests)) parsed.ptoRequests = [];
  if (!parsed.notificationSettings) parsed.notificationSettings = {};
  if (!Array.isArray(parsed.notificationLogs)) parsed.notificationLogs = [];
  if (!parsed.lastCreatedUserIdByCompany) parsed.lastCreatedUserIdByCompany = {};

  // Hydrate all 14 notification event keys per company without overwriting saved toggles
  for (const c of parsed.companies) {
    const def = createDefaultNotificationSettings(c.id);
    const cur = parsed.notificationSettings[c.id];
    if (!cur) {
      parsed.notificationSettings[c.id] = def;
    } else {
      const mergedEvents = { ...def.events } as Record<NotificationEventType, NotificationEventRule>;
      for (const evKey of ALL_NOTIFICATION_EVENTS) {
        if (cur.events && cur.events[evKey]) {
          mergedEvents[evKey] = {
            ...def.events[evKey],
            ...cur.events[evKey],
            personEmails: cur.events[evKey].personEmails || '',
          };
        }
      }
      parsed.notificationSettings[c.id] = {
        ...def,
        ...cur,
        events: mergedEvents,
      };
    }

    // Prune expired Employee Edit Notes older than retention window (default 45 days)
    const retainDays = Math.max(1, Number(c.employeeEditNoteRetainDays ?? 45));
    const cutoffMs = Date.now() - retainDays * 86400000;
    for (const r of parsed.records || []) {
      if (r.companyId === c.id && r.employeeEditNoteAt) {
        const ts = Date.parse(r.employeeEditNoteAt);
        if (!isNaN(ts) && ts < cutoffMs) {
          delete r.employeeEditNote;
          delete r.employeeEditNoteAt;
        }
      }
    }
  }

  return parsed;
}

function cloneStoreSnapshot(store: BackofficeStore): BackofficeStore {
  return JSON.parse(JSON.stringify(store));
}

function loadStore(): BackofficeStore {
  if (cloudRuntimeStore && cloudRuntimeSession) {
    return cloneStoreSnapshot(cloudRuntimeStore);
  }
  const activeCompanyName = resolveActiveCompanyNameFromUrlOrStorage();
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.companies) && parsed.companies.length > 0) {
        const hydrated = hydrateExistingStore(parsed, activeCompanyName);
        return stripPasswordsFromStore(hydrated);
      }
    }
  } catch (e) {
    console.error('Failed to read backoffice store, initializing seed data:', e);
  }
  const seeded = stripPasswordsFromStore(buildInitialSeedStore());
  saveStore(seeded);
  return seeded;
}

function saveStore(store: BackofficeStore): void {
  const sanitized = stripPasswordsFromStore(store);

  // In real Cloud mode, NEVER persist private company records to localStorage.
  // Update in-memory mirror and dispatch atomic Firestore sync via cloudMutationObserver.
  if (cloudRuntimeStore && cloudRuntimeSession) {
    const prev = cloudRuntimeStore;
    cloudRuntimeStore = sanitized;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('tsm-store-updated'));
    }
    if (cloudMutationObserver) {
      cloudMutationObserver(prev, sanitized);
    }
    return;
  }

  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(sanitized));
    window.dispatchEvent(new CustomEvent('tsm-store-updated'));
  } catch (e) {
    console.error('Failed to save backoffice store:', e);
  }
}

export interface LocalLegacyDataSummary {
  guestSheetsCount: number;
  guestWorkedRowsCount: number;
  guestEntries: Array<{
    companyName: string;
    periodStart: string;
    employeeName: string;
    date: string;
    timeIn: string;
    timeOut: string;
    lunchStart: string;
    lunchEnd: string;
    notes: string;
  }>;
  legacyLocalRecordsCount: number;
  legacyLocalRecords: TimeRecord[];
}

export function getLocalLegacyDataSummary(): LocalLegacyDataSummary {
  const guestEntries: LocalLegacyDataSummary['guestEntries'] = [];
  let guestSheetsCount = 0;
  const legacyLocalRecords: TimeRecord[] = [];

  if (typeof window === 'undefined') {
    return {
      guestSheetsCount: 0,
      guestWorkedRowsCount: 0,
      guestEntries: [],
      legacyLocalRecordsCount: 0,
      legacyLocalRecords: [],
    };
  }

  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (key.startsWith('employee_timesheet_data_')) {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const rows = Array.isArray(parsed?.records) ? parsed.records : [];
        const filled = rows.filter((r: any) => r?.date && (r?.timeIn || r?.timeOut));
        if (filled.length > 0) {
          guestSheetsCount += 1;
          for (const r of filled) {
            guestEntries.push({
              companyName: parsed.companyName || 'Standalone Sheet',
              periodStart: parsed.periodStart || parsed.weekOf || '',
              employeeName: parsed.name || '',
              date: r.date,
              timeIn: r.timeIn || '',
              timeOut: r.timeOut || '',
              lunchStart: r.lunchStart || '',
              lunchEnd: r.lunchEnd || '',
              notes: r.notes || '',
            });
          }
        }
      }
    }
  } catch {}

  try {
    const rawStore = localStorage.getItem(STORE_KEY);
    if (rawStore) {
      const parsed = JSON.parse(rawStore);
      if (Array.isArray(parsed?.records)) {
        // Include only user-created (non-seed) local records from pre-cloud localStorage
        for (const r of parsed.records as TimeRecord[]) {
          if (r && r.id && !r.id.startsWith('rec_seed_') && !r.id.startsWith('rec_test_emp1_')) {
            legacyLocalRecords.push(r);
          }
        }
      }
    }
  } catch {}

  return {
    guestSheetsCount,
    guestWorkedRowsCount: guestEntries.length,
    guestEntries,
    legacyLocalRecordsCount: legacyLocalRecords.length,
    legacyLocalRecords,
  };
}

export function getTodayISO(): string {
  return formatDateISO(new Date());
}

/**
 * Snapshots current OT/DT distribution onto records that are Fully Approved or Edit-Locked
 * so subsequent OT rule edits do NOT alter already-approved or edit-locked records (Part C3).
 */
function snapshotLockedRecordsInternal(store: BackofficeStore, companyId: string): void {
  const company = store.companies.find(c => c.id === companyId);
  if (!company) return;
  const compUsers: Record<string, AppUser> = {};
  store.users
    .filter(u => u.companyId === companyId)
    .forEach(u => {
      compUsers[u.id] = u;
    });
  const compRecords = store.records.filter(r => r.companyId === companyId);
  const overtimeRules = store.overtimeRules.filter(r => r.companyId === companyId);
  const ptoTypes = store.ptoTypes.filter(t => t.companyId === companyId);
  const ptoAccrualRules = store.ptoAccrualRules.filter(a => a.companyId === companyId);

  const evalMap = evaluateRecordsWithOvertime(compRecords, company, compUsers, undefined, {
    overtimeRules,
    ptoTypes,
    ptoAccrualRules,
  });

  for (const r of compRecords) {
    if (r.recordType !== 'Work' || r.workingNow) continue;
    const locked = isRecordFullyApproved(r, company) || isRecordEditLocked(r, company);
    if (locked && r.lockedRegHours === undefined) {
      const ev = evalMap.get(r.id);
      if (ev) {
        r.lockedRegHours = ev.regHours;
        r.lockedOtHours = ev.otHours;
        r.lockedDtHours = ev.dtHours;
        r.lockedOtMultiplier = ev.otMultiplier;
        r.lockedDtMultiplier = ev.dtMultiplier;
      }
    } else if (!locked && r.lockedRegHours !== undefined) {
      delete r.lockedRegHours;
      delete r.lockedOtHours;
      delete r.lockedDtHours;
      delete r.lockedOtMultiplier;
      delete r.lockedDtMultiplier;
    }
  }
}

// ============================================================================
// SESSION & AUTHENTICATION
// ============================================================================

export interface ActiveSession {
  userId: string;
  companyId: string;
  rememberMe: boolean;
  isDemo?: boolean;
}

export function getCurrentSessionUser(): { user: AppUser; company: Company; isDemo?: boolean } | null {
  try {
    // 1. Prefer real Cloud Firebase session if active
    if (cloudRuntimeSession && cloudRuntimeStore) {
      const user = cloudRuntimeStore.users.find(
        u => u.id === cloudRuntimeSession!.userId && u.companyId === cloudRuntimeSession!.companyId
      );
      const company = cloudRuntimeStore.companies.find(
        c => c.id === cloudRuntimeSession!.companyId
      );
      if (
        !user ||
        !company ||
        user.status === 'Inactive' ||
        user.archived ||
        user.accountStatus === 'disabled' ||
        user.accountStatus === 'archived' ||
        user.accountStatus === 'removed'
      ) {
        return null;
      }
      const resolvedUser = user.role === 'Admin' ? { ...user, permissions: getAdminPermissions() } : user;
      return { user: resolvedUser, company, isDemo: false };
    }

    // 2. Isolated Demo Mode session (sessionStorage only — never persists real session tokens)
    const raw = sessionStorage.getItem(DEMO_SESSION_KEY);
    if (!raw) return null;
    const session: ActiveSession = JSON.parse(raw);
    if (!session.isDemo) return null;

    const store = loadStore();
    const user = store.users.find(
      u => u.id === session.userId && u.companyId === session.companyId
    );
    const company = store.companies.find(c => c.id === session.companyId);
    if (!user || !company || user.status === 'Inactive' || user.archived) {
      return null;
    }
    if (user.role === 'Admin') {
      user.permissions = getAdminPermissions();
    }
    return { user, company, isDemo: true };
  } catch {
    return null;
  }
}

export function signInUser(
  usernameOrEmail: string,
  password: string,
  rememberMe: boolean
): { ok: true; user: AppUser; company: Company } | { ok: false; error: string } {
  const cleanIdentifier = usernameOrEmail.trim().toLowerCase();
  if (!cleanIdentifier || !password) {
    return { ok: false, error: 'Please enter both your username/email and password.' };
  }

  // Only allow isolated demo accounts through local signInUser; real accounts use Firebase Auth
  const expectedDemoPwd = ISOLATED_DEMO_CREDENTIALS[cleanIdentifier];
  if (!expectedDemoPwd || expectedDemoPwd !== password) {
    return { ok: false, error: 'Invalid demo username or password.' };
  }

  // Clear cloud mirror if switching to isolated demo mode
  cloudRuntimeStore = null;
  cloudRuntimeSession = null;

  const store = loadStore();
  const matched = store.users.find(
    u =>
      u.companyId === 'comp_royal' &&
      (u.username.toLowerCase() === cleanIdentifier ||
        (u.email && u.email.toLowerCase() === cleanIdentifier))
  );

  if (!matched) {
    return { ok: false, error: 'Demo account not found.' };
  }

  if (matched.status === 'Inactive' || matched.archived) {
    return {
      ok: false,
      error: 'This account is inactive and cannot sign in. Please contact your administrator.',
    };
  }

  const company = store.companies.find(c => c.id === matched.companyId);
  if (!company) {
    return { ok: false, error: 'Company account not found.' };
  }

  const session: ActiveSession = {
    userId: matched.id,
    companyId: company.id,
    rememberMe,
    isDemo: true,
  };

  sessionStorage.setItem(DEMO_SESSION_KEY, JSON.stringify(session));
  window.dispatchEvent(new CustomEvent('tsm-store-updated'));

  return { ok: true, user: matched, company };
}

export function signOutSession(): void {
  try {
    sessionStorage.removeItem(DEMO_SESSION_KEY);
    localStorage.removeItem('tsm_phase1_current_session_v1');
    sessionStorage.removeItem('tsm_phase1_current_session_v1');
  } catch {}
  clearCloudRuntimeState();
}

export function createBusinessAccount(input: {
  companyName: string;
  ownerFullName: string;
  ownerEmail: string;
  password: string;
  timezone: string;
}): { ok: true; user: AppUser; company: Company } | { ok: false; error: string } {
  const companyName = input.companyName.trim();
  const fullName = input.ownerFullName.trim();
  const email = input.ownerEmail.trim().toLowerCase();
  const password = input.password;
  const timezone = input.timezone || 'America/New_York';

  if (!companyName || !fullName || !email || !password) {
    return { ok: false, error: 'Please fill in all required fields.' };
  }

  const store = loadStore();
  const duplicateOwner =
    store.companies.some(c => c.ownerEmail.toLowerCase() === email) ||
    store.users.some(u => u.email && u.email.toLowerCase() === email);

  if (duplicateOwner) {
    return { ok: false, error: 'An account with that email address already exists.' };
  }

  const companyId = `comp_${Date.now()}`;
  const shortName =
    companyName
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 6)
      .toUpperCase() || 'COMP';

  const today = new Date();
  const sunday = new Date(today);
  sunday.setDate(today.getDate() - today.getDay());

  const newCompany: Company = {
    id: companyId,
    name: companyName,
    shortName,
    ownerEmail: email,
    weekStartDay: 0,
    payPeriodType: 'Bi-Weekly',
    payPeriodStartDate: formatDateISO(sunday),
    defaultTimezone: timezone,
    dateFormat: 'US',
    timeFormat: '12-hour',
    timeTotalsFormat: '2.50',
    currencySymbol: '$',
    roundingInDir: 'NEAREST',
    roundingInMins: 1,
    roundingOutDir: 'NEAREST',
    roundingOutMins: 1,
    autoLunchMode: 'No',
    autoLunchMinutes: 30,
    autoLunchAfterHours: 6,
    defaultShiftStart: '09:00',
    defaultShiftEnd: '17:00',
    minLunchMinutes: 30,
    calculateOvertimeWeekly: true,
    highlightPublicHolidays: true,
    holidayCountry: 'US',
    approvalMode: 'Employee and Manager',
    blockClockInIfNotScheduled: false,
    allowSelectShiftOnClockIn: false,
    allowRequestPtoMode: 'In All Conditions',
    editLockMode: 'Off',
    editLockFixedDate: '',
    editLockDynamicDays: 90,
    latePenaltyEnabled: false,
    latePenaltyMinutes: 15,
    minBreakMinutes: 0,
    clockInOutGapMinutes: 0,
    forgotClockOutMode: 'Leave open',
    forcedGpsEnabled: false,
    cameraRequiredEnabled: false,
    customFieldLabels: { A1: '', A2: '', A3: '', A4: '', A5: '' },
    employeeEditNoteEnabled: false,
    employeeEditNoteRetainDays: 45,
    requireNoteOnClockIn: false,
  };

  const defaultDeptId = `dept_${Date.now()}`;
  const defaultDept: Department = {
    id: defaultDeptId,
    companyId,
    name: 'General',
    code: 'GEN',
    managerIds: [],
    trackDepartmentHours: false,
  };

  const nameParts = fullName.split(/\s+/);
  const firstName = nameParts[0] || fullName;
  const lastName = nameParts.slice(1).join(' ') || '';

  const baseUsername = email.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '') || 'owner';
  const adminUser: AppUser = {
    id: `user_${Date.now()}`,
    companyId,
    firstName,
    lastName,
    fullName,
    username: baseUsername,
    password,
    employeeNumber: 'EMP-001',
    email,
    mobilePhone: '',
    departmentId: defaultDeptId,
    role: 'Admin',
    status: 'Active',
    archived: false,
    hireDate: formatDateISO(today),
    employmentType: 'Full Time',
    rateType: 'Salary',
    payRate: 0,
    timezone: 'Company default',
    autoLunchMode: 'Use company setting',
    autoLunchMinutes: 30,
    autoLunchAfterHours: 6,
    permissions: getAdminPermissions(),
    overtimeRuleEnabled: true,
    overtimeRuleId: '',
    employeeSelfNotifications: true,
    customFields: {},
  };

  const ptoTypes = createDefaultPtoTypesForCompany(companyId);

  store.companies.push(newCompany);
  store.departments.push(defaultDept);
  store.users.push(adminUser);
  store.shifts.push(...createDefaultShiftsForCompany(companyId));
  store.overtimeRules.push(...createDefaultOvertimeRulesForCompany(companyId, true));
  store.ptoTypes.push(...ptoTypes);
  store.ptoAccrualRules.push(
    ...createDefaultPtoAccrualsForCompany(companyId, [defaultDept], ptoTypes)
  );
  store.notificationSettings[companyId] = createDefaultNotificationSettings(companyId);
  store.lastCreatedUserIdByCompany[companyId] = adminUser.id;
  saveStore(store);

  const session: ActiveSession = {
    userId: adminUser.id,
    companyId,
    rememberMe: true,
    isDemo: true,
  };
  sessionStorage.setItem(DEMO_SESSION_KEY, JSON.stringify(session));

  return { ok: true, user: adminUser, company: newCompany };
}

// ============================================================================
// COMPANIES
// ============================================================================

export function getCompanyById(companyId: string): Company | null {
  const store = loadStore();
  return store.companies.find(c => c.id === companyId) || null;
}

export function updateCompanySettings(
  companyId: string,
  updates: Partial<Company>
): { ok: true; company: Company } | { ok: false; error: string } {
  const store = loadStore();
  const idx = store.companies.findIndex(c => c.id === companyId);
  if (idx === -1) return { ok: false, error: 'Company not found.' };

  // Before applying new Edit Lock or OT changes, snapshot currently approved/locked records
  snapshotLockedRecordsInternal(store, companyId);

  const updated: Company = {
    ...store.companies[idx],
    ...updates,
    id: companyId,
  };
  store.companies[idx] = updated;

  // Also sync default overtime rule type if calculateOvertimeWeekly changed
  if (updates.calculateOvertimeWeekly !== undefined) {
    const defRule = store.overtimeRules.find(r => r.companyId === companyId && r.isDefault);
    if (defRule && defRule.type !== 'Day Only') {
      defRule.type = updates.calculateOvertimeWeekly ? 'Weekly' : 'Bi-weekly';
    }
  }

  // Snapshot any records newly covered by Edit Lock, and clear snapshots on newly unlocked + unapproved records
  snapshotLockedRecordsInternal(store, companyId);

  saveStore(store);
  return { ok: true, company: updated };
}

export function syncOvertimeCalculationMode(calculateOvertimeWeekly: boolean): void {
  const store = loadStore();
  store.companies = store.companies.map(c => ({
    ...c,
    calculateOvertimeWeekly,
  }));
  for (const c of store.companies) {
    const defRule = store.overtimeRules.find(r => r.companyId === c.id && r.isDefault);
    if (defRule && defRule.type !== 'Day Only') {
      defRule.type = calculateOvertimeWeekly ? 'Weekly' : 'Bi-weekly';
    }
  }
  saveStore(store);
}

export function syncPublicHolidaySettings(
  highlightPublicHolidays: boolean,
  holidayCountry: 'US' | 'CA' | 'GB' | 'AU' | 'MX' | 'PR' | 'DO'
): void {
  const store = loadStore();
  store.companies = store.companies.map(c => ({
    ...c,
    highlightPublicHolidays,
    holidayCountry,
  }));
  saveStore(store);
}

// ============================================================================
// USERS
// ============================================================================

export function getUsers(
  companyId: string,
  options?: { includeArchived?: boolean }
): AppUser[] {
  const store = loadStore();
  return store.users
    .filter(u => u.companyId === companyId && (options?.includeArchived ? true : !u.archived))
    .map(u => (u.role === 'Admin' ? { ...u, permissions: getAdminPermissions() } : u));
}

export function getLastCreatedOrEditedUser(companyId: string): AppUser | null {
  const store = loadStore();
  const lastId = store.lastCreatedUserIdByCompany[companyId];
  if (lastId) {
    const found = store.users.find(u => u.id === lastId && u.companyId === companyId);
    if (found) return found;
  }
  const companyUsers = store.users.filter(u => u.companyId === companyId);
  return companyUsers[companyUsers.length - 1] || null;
}

export function saveUser(
  companyId: string,
  userInput: Partial<AppUser> & { firstName: string; username: string },
  existingUserId?: string
): { ok: true; user: AppUser } | { ok: false; error: string } {
  const firstName = (userInput.firstName || '').trim();
  const lastName = (userInput.lastName || '').trim();
  const username = (userInput.username || '').trim();

  if (!firstName) {
    return { ok: false, error: 'First Name is required.' };
  }
  if (!username) {
    return { ok: false, error: 'Username is required.' };
  }

  const store = loadStore();
  const duplicateUsername = store.users.some(
    u =>
      u.companyId === companyId &&
      u.id !== existingUserId &&
      u.username.toLowerCase() === username.toLowerCase()
  );

  if (duplicateUsername) {
    return { ok: false, error: 'That username is taken' };
  }

  const role: Role = userInput.role || 'Employee';
  const permissions: UserPermissions =
    role === 'Admin'
      ? getAdminPermissions()
      : userInput.permissions || getDefaultPermissionsForRole(role);

  const fullName = `${firstName}${lastName ? ` ${lastName}` : ''}`;

  if (existingUserId) {
    snapshotLockedRecordsInternal(store, companyId);
    const idx = store.users.findIndex(u => u.id === existingUserId && u.companyId === companyId);
    if (idx === -1) return { ok: false, error: 'User not found.' };
    const existing = store.users[idx];
    const company = store.companies.find(c => c.id === companyId);

    // Protect last active Admin / Owner from being demoted or disabled
    const activeAdmins = store.users.filter(
      u => u.companyId === companyId && u.role === 'Admin' && u.status === 'Active' && !u.archived
    );
    const nextStatus = userInput.status || existing.status;
    const isRemovingAdminPrivileges =
      existing.role === 'Admin' && (role !== 'Admin' || nextStatus !== 'Active');
    if (isRemovingAdminPrivileges && activeAdmins.length <= 1 && activeAdmins[0]?.id === existing.id) {
      return {
        ok: false,
        error: 'Cannot demote or disable the last active Admin. Promote another Admin first.',
      };
    }
    if (company?.ownerUid && existing.id === company.ownerUid && isRemovingAdminPrivileges) {
      return {
        ok: false,
        error: 'The primary company owner must remain an active Admin.',
      };
    }

    const updated: AppUser = {
      ...existing,
      ...userInput,
      firstName,
      lastName,
      fullName,
      username,
      role,
      permissions,
      status: nextStatus,
      accountStatus:
        existing.archived
          ? 'archived'
          : nextStatus === 'Inactive'
          ? 'disabled'
          : existing.accountStatus === 'invited'
          ? 'invited'
          : 'active',
      overtimeRuleEnabled:
        userInput.overtimeRuleEnabled !== undefined
          ? userInput.overtimeRuleEnabled
          : existing.overtimeRuleEnabled !== false,
      overtimeRuleId:
        userInput.overtimeRuleId !== undefined
          ? userInput.overtimeRuleId
          : existing.overtimeRuleId || '',
      employeeSelfNotifications:
        userInput.employeeSelfNotifications !== undefined
          ? userInput.employeeSelfNotifications
          : existing.employeeSelfNotifications !== false,
      customFields: userInput.customFields ?? existing.customFields ?? {},
      id: existing.id,
      companyId,
    };
    delete updated.password;
    store.users[idx] = updated;
    store.lastCreatedUserIdByCompany[companyId] = updated.id;
    saveStore(store);
    return { ok: true, user: updated };
  } else {
    const newUser: AppUser = {
      id: `user_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      companyId,
      firstName,
      lastName,
      fullName,
      username,
      employeeNumber: userInput.employeeNumber || '',
      email: userInput.email || '',
      mobilePhone: userInput.mobilePhone || '',
      departmentId:
        userInput.departmentId ||
        store.departments.find(d => d.companyId === companyId)?.id ||
        '',
      role,
      status: userInput.status || 'Active',
      accountStatus: userInput.accountStatus || 'active',
      archived: false,
      hireDate: userInput.hireDate || getTodayISO(),
      employmentType: userInput.employmentType || 'Full Time',
      rateType: userInput.rateType || 'Hourly',
      payRate: Number(userInput.payRate) || 0,
      timezone: userInput.timezone || 'Company default',
      autoLunchMode: userInput.autoLunchMode || 'Use company setting',
      autoLunchMinutes: Number(userInput.autoLunchMinutes ?? 30),
      autoLunchAfterHours: Number(userInput.autoLunchAfterHours ?? 6),
      permissions,
      overtimeRuleEnabled: userInput.overtimeRuleEnabled !== false,
      overtimeRuleId: userInput.overtimeRuleId || '',
      employeeSelfNotifications: userInput.employeeSelfNotifications !== false,
      customFields: userInput.customFields || {},
    };
    store.users.push(newUser);
    store.lastCreatedUserIdByCompany[companyId] = newUser.id;
    saveStore(store);
    return { ok: true, user: newUser };
  }
}

export function bulkUpdateUsers(
  companyId: string,
  userIds: string[],
  updates: { departmentId?: string; role?: Role; status?: UserStatus }
): void {
  const store = loadStore();
  const company = store.companies.find(c => c.id === companyId);
  const activeAdmins = store.users.filter(
    u => u.companyId === companyId && u.role === 'Admin' && u.status === 'Active' && !u.archived
  );
  let remainingAdmins = activeAdmins.length;

  for (const u of store.users) {
    if (u.companyId === companyId && userIds.includes(u.id)) {
      if (updates.departmentId !== undefined && updates.departmentId !== '') {
        u.departmentId = updates.departmentId;
      }
      const wouldRemoveAdmin =
        u.role === 'Admin' &&
        u.status === 'Active' &&
        !u.archived &&
        ((updates.role !== undefined && updates.role !== 'Admin') ||
          (updates.status !== undefined && updates.status !== 'Active'));

      if (wouldRemoveAdmin && (remainingAdmins <= 1 || (company?.ownerUid && u.id === company.ownerUid))) {
        continue;
      }

      if (updates.role !== undefined) {
        if (u.role === 'Admin' && updates.role !== 'Admin') remainingAdmins -= 1;
        u.role = updates.role;
        if (u.role === 'Admin') {
          u.permissions = getAdminPermissions();
        }
      }
      if (updates.status !== undefined) {
        if (u.role === 'Admin' && u.status === 'Active' && updates.status !== 'Active') {
          remainingAdmins -= 1;
        }
        u.status = updates.status;
        u.accountStatus = u.archived
          ? 'archived'
          : updates.status === 'Inactive'
          ? 'disabled'
          : 'active';
      }
    }
  }
  saveStore(store);
}

export function setUsersArchived(companyId: string, userIds: string[], archived: boolean): void {
  const store = loadStore();
  const company = store.companies.find(c => c.id === companyId);
  const activeAdmins = store.users.filter(
    u => u.companyId === companyId && u.role === 'Admin' && u.status === 'Active' && !u.archived
  );
  let remainingAdmins = activeAdmins.length;

  for (const u of store.users) {
    if (u.companyId === companyId && userIds.includes(u.id)) {
      if (archived) {
        if (company?.ownerUid && u.id === company.ownerUid) continue;
        if (u.role === 'Admin' && !u.archived && u.status === 'Active') {
          if (remainingAdmins <= 1) continue;
          remainingAdmins -= 1;
        }
      }
      u.archived = archived;
      u.status = archived ? 'Inactive' : 'Active';
      u.accountStatus = archived ? 'archived' : 'active';
    }
  }
  saveStore(store);
}

export function deleteUser(
  companyId: string,
  userId: string
): { ok: true } | { ok: false; error: string } {
  const store = loadStore();
  const company = store.companies.find(c => c.id === companyId);
  const user = store.users.find(u => u.id === userId && u.companyId === companyId);
  if (!user) return { ok: false, error: 'User not found.' };

  if (company?.ownerUid && user.id === company.ownerUid) {
    return {
      ok: false,
      error: 'Cannot delete the primary company owner. Transfer ownership or delete the company instead.',
    };
  }

  const activeAdmins = store.users.filter(
    u => u.companyId === companyId && u.role === 'Admin' && u.status === 'Active' && !u.archived
  );
  if (user.role === 'Admin' && activeAdmins.length <= 1 && activeAdmins[0]?.id === user.id) {
    return {
      ok: false,
      error: 'Cannot delete the last active Admin.',
    };
  }

  const hasRecords = store.records.some(r => r.companyId === companyId && r.userId === userId);
  if (hasRecords) {
    return {
      ok: false,
      error: `Cannot delete ${user.fullName} because they have time records on file. Please archive or anonymize this user instead so their historical records remain intact.`,
    };
  }

  store.users = store.users.filter(u => !(u.id === userId && u.companyId === companyId));
  saveStore(store);
  return { ok: true };
}

// ============================================================================
// DEPARTMENTS (PART G1)
// ============================================================================

export function getDepartments(companyId: string): Department[] {
  const store = loadStore();
  return store.departments.filter(d => d.companyId === companyId);
}

export function saveDepartment(
  companyId: string,
  input: { name: string; code?: string; managerIds?: string[]; trackDepartmentHours?: boolean },
  existingDeptId?: string
): { ok: true; department: Department } | { ok: false; error: string } {
  const name = (input.name || '').trim();
  const code = (input.code || '').trim();
  if (!name) return { ok: false, error: 'Department Name is required.' };

  const store = loadStore();
  const duplicate = store.departments.some(
    d =>
      d.companyId === companyId &&
      d.id !== existingDeptId &&
      d.name.toLowerCase() === name.toLowerCase()
  );
  if (duplicate) {
    return { ok: false, error: 'A department with that name already exists.' };
  }

  if (existingDeptId) {
    const idx = store.departments.findIndex(
      d => d.id === existingDeptId && d.companyId === companyId
    );
    if (idx === -1) return { ok: false, error: 'Department not found.' };
    store.departments[idx] = {
      ...store.departments[idx],
      name,
      code,
      managerIds: input.managerIds ?? store.departments[idx].managerIds,
      trackDepartmentHours:
        input.trackDepartmentHours ?? Boolean(store.departments[idx].trackDepartmentHours),
    };
    saveStore(store);
    return { ok: true, department: store.departments[idx] };
  } else {
    const dept: Department = {
      id: `dept_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      companyId,
      name,
      code,
      managerIds: input.managerIds || [],
      trackDepartmentHours: Boolean(input.trackDepartmentHours),
    };
    store.departments.push(dept);
    saveStore(store);
    return { ok: true, department: dept };
  }
}

export function setDepartmentTrackHours(
  companyId: string,
  departmentId: string,
  trackDepartmentHours: boolean
): void {
  const store = loadStore();
  const dept = store.departments.find(d => d.companyId === companyId && d.id === departmentId);
  if (dept) {
    dept.trackDepartmentHours = trackDepartmentHours;
    saveStore(store);
  }
}

export function deleteDepartment(
  companyId: string,
  departmentId: string
): { ok: true } | { ok: false; error: string } {
  const store = loadStore();
  const assignedUsers = store.users.filter(
    u => u.companyId === companyId && u.departmentId === departmentId && !u.archived
  );
  if (assignedUsers.length > 0) {
    return {
      ok: false,
      error: `Cannot delete this department while ${assignedUsers.length} user(s) are assigned to it. Please reassign those users first.`,
    };
  }
  store.departments = store.departments.filter(
    d => !(d.companyId === companyId && d.id === departmentId)
  );
  saveStore(store);
  return { ok: true };
}

export function assignUsersToDepartment(
  companyId: string,
  departmentId: string,
  userIdsToAssign: string[]
): void {
  const store = loadStore();
  for (const u of store.users) {
    if (u.companyId === companyId && userIdsToAssign.includes(u.id)) {
      u.departmentId = departmentId;
    }
  }
  saveStore(store);
}

export function removeUserFromDepartment(
  companyId: string,
  departmentId: string,
  userId: string
): void {
  const store = loadStore();
  const user = store.users.find(
    u => u.companyId === companyId && u.id === userId && u.departmentId === departmentId
  );
  if (user) {
    user.departmentId = '';
    saveStore(store);
  }
}

export function setDepartmentManagers(
  companyId: string,
  departmentId: string,
  managerIds: string[]
): void {
  const store = loadStore();
  const dept = store.departments.find(d => d.companyId === companyId && d.id === departmentId);
  if (dept) {
    dept.managerIds = managerIds;
    saveStore(store);
  }
}

export function importDepartmentsFromRows(
  companyId: string,
  rows: Array<{ name?: string; code?: string }>
): { imported: number; errors: string[] } {
  let imported = 0;
  const errors: string[] = [];
  rows.forEach((row, idx) => {
    const name = (row.name || '').trim();
    const code = (row.code || '').trim();
    if (!name) {
      errors.push(`Row ${idx + 1}: Missing Department Name.`);
      return;
    }
    const res = saveDepartment(companyId, { name, code });
    if ('error' in res) {
      errors.push(`Row ${idx + 1} (${name}): ${res.error}`);
    } else {
      imported++;
    }
  });
  return { imported, errors };
}

// ============================================================================
// PHASE 2 — SHIFTS & SCHEDULING (PART B)
// ============================================================================

export function getShifts(
  companyId: string,
  options?: { includeArchived?: boolean }
): Shift[] {
  const store = loadStore();
  return store.shifts.filter(
    s => s.companyId === companyId && (options?.includeArchived ? true : !s.archived)
  );
}

export function saveShift(
  companyId: string,
  input: Omit<Shift, 'id' | 'companyId'>,
  existingShiftId?: string
): { ok: true; shift: Shift } | { ok: false; error: string } {
  const name = (input.name || '').trim();
  if (!name) return { ok: false, error: 'Shift Name is required.' };
  if (!input.startTime || !input.stopTime) {
    return { ok: false, error: 'Start time and Stop time are required.' };
  }

  const store = loadStore();
  const duplicate = store.shifts.some(
    s =>
      s.companyId === companyId &&
      s.id !== existingShiftId &&
      s.name.toLowerCase() === name.toLowerCase()
  );
  if (duplicate) {
    return { ok: false, error: 'A shift with that name already exists.' };
  }

  if (existingShiftId) {
    const idx = store.shifts.findIndex(
      s => s.id === existingShiftId && s.companyId === companyId
    );
    if (idx === -1) return { ok: false, error: 'Shift not found.' };
    store.shifts[idx] = {
      ...input,
      name,
      id: existingShiftId,
      companyId,
    };
    saveStore(store);
    return { ok: true, shift: store.shifts[idx] };
  }

  const created: Shift = {
    ...input,
    name,
    id: `shift_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    companyId,
  };
  store.shifts.push(created);
  saveStore(store);
  return { ok: true, shift: created };
}

export function setShiftArchived(
  companyId: string,
  shiftId: string,
  archived: boolean
): void {
  const store = loadStore();
  const shift = store.shifts.find(s => s.companyId === companyId && s.id === shiftId);
  if (shift) {
    shift.archived = archived;
    saveStore(store);
  }
}

export function getShiftSchedules(
  companyId: string,
  fromDate?: string,
  toDate?: string
): ShiftScheduleEntry[] {
  const store = loadStore();
  return store.shiftSchedules.filter(e => {
    if (e.companyId !== companyId) return false;
    if (fromDate && e.date < fromDate) return false;
    if (toDate && e.date > toDate) return false;
    return true;
  });
}

export function getScheduledShiftsForUserOnDate(
  companyId: string,
  userId: string,
  dateISO: string
): Shift[] {
  const store = loadStore();
  const shiftIds = store.shiftSchedules
    .filter(e => e.companyId === companyId && e.userId === userId && e.date === dateISO)
    .map(e => e.shiftId);
  return store.shifts.filter(s => s.companyId === companyId && shiftIds.includes(s.id));
}

export function getNextScheduledShiftForUser(
  companyId: string,
  userId: string,
  fromDateISO: string
): { entry: ShiftScheduleEntry; shift: Shift } | null {
  const store = loadStore();
  const upcoming = store.shiftSchedules
    .filter(e => e.companyId === companyId && e.userId === userId && e.date >= fromDateISO)
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const entry of upcoming) {
    const shift = store.shifts.find(s => s.companyId === companyId && s.id === entry.shiftId);
    if (shift && !shift.archived) {
      return { entry, shift };
    }
  }
  return null;
}

export function assignShiftSchedule(
  companyId: string,
  input: {
    userId: string;
    date: string;
    shiftId: string; // '' clears date if !appendMultiple
    note?: string;
    appendMultiple?: boolean;
  }
): { ok: true } | { ok: false; error: string } {
  if (!input.userId || !input.date) {
    return { ok: false, error: 'Employee and date are required.' };
  }
  const store = loadStore();

  if (!input.shiftId) {
    store.shiftSchedules = store.shiftSchedules.filter(
      e => !(e.companyId === companyId && e.userId === input.userId && e.date === input.date)
    );
    saveStore(store);
    return { ok: true };
  }

  if (!input.appendMultiple) {
    store.shiftSchedules = store.shiftSchedules.filter(
      e => !(e.companyId === companyId && e.userId === input.userId && e.date === input.date)
    );
  } else {
    const existsSame = store.shiftSchedules.some(
      e =>
        e.companyId === companyId &&
        e.userId === input.userId &&
        e.date === input.date &&
        e.shiftId === input.shiftId
    );
    if (existsSame) return { ok: true };
  }

  store.shiftSchedules.push({
    id: `sched_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    companyId,
    userId: input.userId,
    date: input.date,
    shiftId: input.shiftId,
    note: input.note || '',
  });
  saveStore(store);
  return { ok: true };
}

export function deleteShiftScheduleEntry(companyId: string, entryId: string): void {
  const store = loadStore();
  store.shiftSchedules = store.shiftSchedules.filter(
    e => !(e.companyId === companyId && e.id === entryId)
  );
  saveStore(store);
}

export function bulkAssignShifts(
  companyId: string,
  input: {
    userIds: string[];
    fromDate: string;
    toDate: string;
    shiftId: string;
    daysOfWeek?: number[]; // optional filter 0..6
    appendMultiple?: boolean;
  }
): { ok: true; assignedCount: number } | { ok: false; error: string } {
  if (!input.userIds.length) return { ok: false, error: 'Select at least one employee.' };
  if (!input.shiftId) return { ok: false, error: 'Select a shift to assign.' };
  if (!input.fromDate || !input.toDate || input.fromDate > input.toDate) {
    return { ok: false, error: 'Select a valid date range.' };
  }

  const dates = listDatesInRange(input.fromDate, input.toDate);
  const store = loadStore();
  let assignedCount = 0;

  for (const d of dates) {
    if (input.daysOfWeek && input.daysOfWeek.length > 0) {
      const [y, m, day] = d.split('-').map(Number);
      const dow = new Date(y, m - 1, day).getDay();
      if (!input.daysOfWeek.includes(dow)) continue;
    }

    for (const uid of input.userIds) {
      if (!input.appendMultiple) {
        store.shiftSchedules = store.shiftSchedules.filter(
          e => !(e.companyId === companyId && e.userId === uid && e.date === d)
        );
      } else {
        const dup = store.shiftSchedules.some(
          e =>
            e.companyId === companyId &&
            e.userId === uid &&
            e.date === d &&
            e.shiftId === input.shiftId
        );
        if (dup) continue;
      }

      store.shiftSchedules.push({
        id: `sched_${Date.now()}_${assignedCount}_${Math.random().toString(36).slice(2, 6)}`,
        companyId,
        userId: uid,
        date: d,
        shiftId: input.shiftId,
      });
      assignedCount++;
    }
  }

  saveStore(store);
  return { ok: true, assignedCount };
}

export function switchEmployeeShifts(
  companyId: string,
  input: { date: string; userAId: string; userBId: string }
): { ok: true; message: string } | { ok: false; error: string } {
  if (!input.date) return { ok: false, error: 'Please select a date.' };
  if (!input.userAId || !input.userBId || input.userAId === input.userBId) {
    return { ok: false, error: 'Please select two different employees to swap shifts.' };
  }

  const store = loadStore();
  const company = store.companies.find(c => c.id === companyId);
  const userA = store.users.find(u => u.companyId === companyId && u.id === input.userAId);
  const userB = store.users.find(u => u.companyId === companyId && u.id === input.userBId);
  if (!company || !userA || !userB) {
    return { ok: false, error: 'Selected employees were not found.' };
  }

  const entriesA = store.shiftSchedules.filter(
    e => e.companyId === companyId && e.userId === userA.id && e.date === input.date
  );
  const entriesB = store.shiftSchedules.filter(
    e => e.companyId === companyId && e.userId === userB.id && e.date === input.date
  );

  if (entriesA.length === 0 && entriesB.length === 0) {
    return {
      ok: false,
      error: `Neither ${userA.fullName} nor ${userB.fullName} has a scheduled shift on ${formatDateDisplay(input.date, company.dateFormat)}.`,
    };
  }

  const shiftNamesFor = (entries: ShiftScheduleEntry[]) => {
    if (entries.length === 0) return 'Off (no shift)';
    return entries
      .map(
        e => store.shifts.find(s => s.id === e.shiftId)?.name || 'Shift'
      )
      .join(', ');
  };

  const prevALabel = shiftNamesFor(entriesA);
  const prevBLabel = shiftNamesFor(entriesB);

  for (const e of entriesA) {
    e.userId = userB.id;
  }
  for (const e of entriesB) {
    e.userId = userA.id;
  }

  saveStore(store);

  const dateFormatted = formatDateDisplay(input.date, company.dateFormat);
  return {
    ok: true,
    message: `Switched shifts on ${dateFormatted}: ${userA.fullName} now has ${prevBLabel}, and ${userB.fullName} now has ${prevALabel}.`,
  };
}

export function emailShiftSchedule(
  companyId: string,
  input: { fromDate: string; toDate: string; userIds?: string[] }
): { ok: true; recipients: string[]; message: string } | { ok: false; error: string } {
  const store = loadStore();
  const company = store.companies.find(c => c.id === companyId);
  if (!company) return { ok: false, error: 'Company not found.' };

  const entries = store.shiftSchedules.filter(
    e =>
      e.companyId === companyId &&
      e.date >= input.fromDate &&
      e.date <= input.toDate &&
      (!input.userIds || input.userIds.length === 0 || input.userIds.includes(e.userId))
  );

  const targetUserIds = Array.from(new Set(entries.map(e => e.userId)));
  if (targetUserIds.length === 0) {
    return {
      ok: false,
      error: 'No scheduled shifts found in the selected date range to email.',
    };
  }

  const recipients: string[] = [];
  for (const uid of targetUserIds) {
    const u = store.users.find(x => x.companyId === companyId && x.id === uid);
    if (u) {
      recipients.push(u.email || `${u.username}@company.local`);
    }
  }

  store.notificationLogs.unshift({
    id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    companyId,
    timestamp: new Date().toISOString(),
    event: 'Email Schedule',
    employeeName: `${targetUserIds.length} Scheduled Employee(s)`,
    userId: targetUserIds[0],
    recipients,
    details: `Emailed shift schedule (${entries.length} shift assignment(s)) for ${formatDateDisplay(input.fromDate, company.dateFormat)} – ${formatDateDisplay(input.toDate, company.dateFormat)}`,
  });

  saveStore(store);
  return {
    ok: true,
    recipients,
    message: `Emailed shift schedule (${entries.length} shift(s)) to ${recipients.length} employee(s): ${recipients.join(', ')}.`,
  };
}

export function getWeeklyShiftPlans(companyId: string): WeeklyShiftPlan[] {
  const store = loadStore();
  return store.weeklyShiftPlans.filter(p => p.companyId === companyId);
}

export function saveWeeklyShiftPlan(
  companyId: string,
  weekStartDate: string,
  assignments: Record<string, Record<string, string>>,
  syncToLiveSchedule = true
): WeeklyShiftPlan {
  const store = loadStore();
  const existingIdx = store.weeklyShiftPlans.findIndex(
    p => p.companyId === companyId && p.weekStartDate === weekStartDate
  );

  const plan: WeeklyShiftPlan = {
    id:
      existingIdx >= 0
        ? store.weeklyShiftPlans[existingIdx].id
        : `wkplan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    companyId,
    weekStartDate,
    assignments,
    savedAt: new Date().toISOString(),
  };

  if (existingIdx >= 0) {
    store.weeklyShiftPlans[existingIdx] = plan;
  } else {
    store.weeklyShiftPlans.push(plan);
  }

  if (syncToLiveSchedule) {
    for (let offset = 0; offset < 7; offset++) {
      const d = addDaysISO(weekStartDate, offset);
      for (const [userId, userDays] of Object.entries(assignments)) {
        const shiftId = userDays[String(offset)] || '';
        store.shiftSchedules = store.shiftSchedules.filter(
          e => !(e.companyId === companyId && e.userId === userId && e.date === d)
        );
        if (shiftId) {
          store.shiftSchedules.push({
            id: `sched_${Date.now()}_${offset}_${userId.slice(-4)}_${Math.random().toString(36).slice(2, 5)}`,
            companyId,
            userId,
            date: d,
            shiftId,
          });
        }
      }
    }
  }

  saveStore(store);
  return plan;
}

export function copyWeeklyShiftPlanToNextWeek(
  companyId: string,
  sourceWeekStartDate: string,
  assignmentsOverride?: Record<string, Record<string, string>>
): { ok: true; nextWeekStartDate: string; plan: WeeklyShiftPlan } | { ok: false; error: string } {
  const store = loadStore();
  const sourcePlan = store.weeklyShiftPlans.find(
    p => p.companyId === companyId && p.weekStartDate === sourceWeekStartDate
  );
  const assignments = assignmentsOverride || sourcePlan?.assignments;
  if (!assignments || Object.keys(assignments).length === 0) {
    return {
      ok: false,
      error: 'Save or assign at least one shift in this week before copying forward.',
    };
  }
  const nextWeekStartDate = addDaysISO(sourceWeekStartDate, 7);
  const copiedCopy: Record<string, Record<string, string>> = {};
  for (const [uid, dayMap] of Object.entries(assignments)) {
    copiedCopy[uid] = { ...dayMap };
  }
  const plan = saveWeeklyShiftPlan(companyId, nextWeekStartDate, copiedCopy, true);
  return { ok: true, nextWeekStartDate, plan };
}

// ============================================================================
// PHASE 2 — OVERTIME RULES ENGINE CRUD (PART C)
// ============================================================================

export function getOvertimeRules(companyId: string): OvertimeRule[] {
  const store = loadStore();
  return store.overtimeRules.filter(r => r.companyId === companyId);
}

export function getOvertimeEvaluationOptions(companyId: string): {
  overtimeRules: OvertimeRule[];
  ptoTypes: PtoType[];
  ptoAccrualRules: PtoAccrualRule[];
} {
  const store = loadStore();
  return {
    overtimeRules: store.overtimeRules.filter(r => r.companyId === companyId),
    ptoTypes: store.ptoTypes.filter(t => t.companyId === companyId),
    ptoAccrualRules: store.ptoAccrualRules.filter(a => a.companyId === companyId),
  };
}

export function saveOvertimeRule(
  companyId: string,
  input: Omit<OvertimeRule, 'id' | 'companyId'>,
  existingRuleId?: string
): { ok: true; rule: OvertimeRule } | { ok: false; error: string } {
  const name = (input.name || '').trim();
  if (!name) return { ok: false, error: 'Overtime Rule Name is required.' };
  if (input.thresholdHours < 0) {
    return { ok: false, error: 'Threshold hours must be 0 or greater.' };
  }
  if (input.otRateMultiplier <= 0) {
    return { ok: false, error: 'Overtime rate multiplier must be greater than 0.' };
  }

  const store = loadStore();
  // Part C3: Snapshot approved/locked records BEFORE changing overtime rules
  snapshotLockedRecordsInternal(store, companyId);

  if (input.isDefault) {
    for (const r of store.overtimeRules) {
      if (r.companyId === companyId) {
        r.isDefault = false;
      }
    }
  }

  if (existingRuleId) {
    const idx = store.overtimeRules.findIndex(
      r => r.id === existingRuleId && r.companyId === companyId
    );
    if (idx === -1) return { ok: false, error: 'Overtime rule not found.' };
    store.overtimeRules[idx] = {
      ...input,
      name,
      id: existingRuleId,
      companyId,
    };
    const compRules = store.overtimeRules.filter(r => r.companyId === companyId);
    if (!compRules.some(r => r.isDefault) && compRules.length > 0) {
      compRules[0].isDefault = true;
    }
    saveStore(store);
    return { ok: true, rule: store.overtimeRules[idx] };
  }

  const created: OvertimeRule = {
    ...input,
    name,
    id: `ot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    companyId,
  };
  store.overtimeRules.push(created);

  const compRules = store.overtimeRules.filter(r => r.companyId === companyId);
  if (!compRules.some(r => r.isDefault)) {
    created.isDefault = true;
  }

  saveStore(store);
  return { ok: true, rule: created };
}

export function deleteOvertimeRule(
  companyId: string,
  ruleId: string
): { ok: true } | { ok: false; error: string } {
  const store = loadStore();
  const compRules = store.overtimeRules.filter(r => r.companyId === companyId);
  const target = compRules.find(r => r.id === ruleId);
  if (!target) return { ok: false, error: 'Overtime rule not found.' };
  if (compRules.length <= 1) {
    return { ok: false, error: 'Cannot delete the only overtime rule for the company.' };
  }

  snapshotLockedRecordsInternal(store, companyId);
  store.overtimeRules = store.overtimeRules.filter(
    r => !(r.companyId === companyId && r.id === ruleId)
  );

  if (target.isDefault) {
    const remaining = store.overtimeRules.find(r => r.companyId === companyId);
    if (remaining) remaining.isDefault = true;
  }

  for (const u of store.users) {
    if (u.companyId === companyId && u.overtimeRuleId === ruleId) {
      u.overtimeRuleId = '';
    }
  }

  saveStore(store);
  return { ok: true };
}

export function assignOvertimeRuleToUsers(
  companyId: string,
  userIds: string[],
  overtimeRuleId: string, // '' = company default
  overtimeRuleEnabled = true
): void {
  const store = loadStore();
  snapshotLockedRecordsInternal(store, companyId);
  for (const u of store.users) {
    if (u.companyId === companyId && userIds.includes(u.id)) {
      u.overtimeRuleId = overtimeRuleId;
      u.overtimeRuleEnabled = overtimeRuleEnabled;
    }
  }
  saveStore(store);
}

// ============================================================================
// PHASE 2 — PTO NAMES, ACCRUALS, BALANCES & REQUESTS (PART D)
// ============================================================================

export function getPtoTypes(companyId: string): PtoType[] {
  const store = loadStore();
  return store.ptoTypes.filter(t => t.companyId === companyId);
}

export function savePtoType(
  companyId: string,
  input: { name: string; paidDefault: boolean; color: string },
  existingId?: string
): { ok: true; ptoType: PtoType } | { ok: false; error: string } {
  const name = (input.name || '').trim();
  if (!name) return { ok: false, error: 'PTO Name is required.' };

  const store = loadStore();
  const dup = store.ptoTypes.some(
    t =>
      t.companyId === companyId &&
      t.id !== existingId &&
      t.name.toLowerCase() === name.toLowerCase()
  );
  if (dup) return { ok: false, error: 'A PTO type with that name already exists.' };

  if (existingId) {
    const idx = store.ptoTypes.findIndex(t => t.companyId === companyId && t.id === existingId);
    if (idx === -1) return { ok: false, error: 'PTO type not found.' };
    const oldName = store.ptoTypes[idx].name;
    store.ptoTypes[idx] = {
      ...store.ptoTypes[idx],
      name,
      paidDefault: input.paidDefault,
      color: input.color || '#4F46E5',
    };
    // Keep Absence records synced if PTO type was renamed
    for (const r of store.records) {
      if (
        r.companyId === companyId &&
        r.recordType === 'Absence' &&
        (r.ptoTypeId === existingId || r.absenceType === oldName)
      ) {
        r.ptoTypeId = existingId;
        r.absenceType = name;
      }
    }
    saveStore(store);
    return { ok: true, ptoType: store.ptoTypes[idx] };
  }

  const created: PtoType = {
    id: `pto_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    companyId,
    name,
    paidDefault: input.paidDefault,
    color: input.color || '#4F46E5',
  };
  store.ptoTypes.push(created);
  saveStore(store);
  return { ok: true, ptoType: created };
}

export function deletePtoType(
  companyId: string,
  ptoTypeId: string
): { ok: true } | { ok: false; error: string } {
  const store = loadStore();
  const target = store.ptoTypes.find(t => t.companyId === companyId && t.id === ptoTypeId);
  if (!target) return { ok: false, error: 'PTO type not found.' };

  const inUse = store.records.some(
    r =>
      r.companyId === companyId &&
      r.recordType === 'Absence' &&
      (r.ptoTypeId === ptoTypeId || (r.absenceType || '').toLowerCase() === target.name.toLowerCase())
  );
  if (inUse) {
    return {
      ok: false,
      error: `Cannot delete "${target.name}" because absence records already use it.`,
    };
  }

  store.ptoTypes = store.ptoTypes.filter(t => !(t.companyId === companyId && t.id === ptoTypeId));
  store.ptoAccrualRules = store.ptoAccrualRules.filter(
    a => !(a.companyId === companyId && a.ptoTypeId === ptoTypeId)
  );
  store.ptoCarryovers = store.ptoCarryovers.filter(
    c => !(c.companyId === companyId && c.ptoTypeId === ptoTypeId)
  );
  saveStore(store);
  return { ok: true };
}

export function getPtoAccrualRules(companyId: string): PtoAccrualRule[] {
  const store = loadStore();
  return store.ptoAccrualRules.filter(a => a.companyId === companyId);
}

export function savePtoAccrualRule(
  companyId: string,
  input: Omit<PtoAccrualRule, 'id' | 'companyId'>,
  existingId?: string
): { ok: true; rule: PtoAccrualRule } | { ok: false; error: string } {
  if (!input.ptoTypeId) return { ok: false, error: 'Select a PTO type.' };
  if (input.scopeType === 'User' && !input.userId) {
    return { ok: false, error: 'Select a user for this accrual rule.' };
  }
  if (input.scopeType === 'Department' && !input.departmentId) {
    return { ok: false, error: 'Select a department for this accrual rule.' };
  }

  const store = loadStore();
  snapshotLockedRecordsInternal(store, companyId);

  // Upsert matching (ptoTypeId + scopeType + targetId) if no existingId passed
  const matchIdx = store.ptoAccrualRules.findIndex(a => {
    if (a.companyId !== companyId) return false;
    if (existingId) return a.id === existingId;
    if (a.ptoTypeId !== input.ptoTypeId || a.scopeType !== input.scopeType) return false;
    return input.scopeType === 'User'
      ? a.userId === input.userId
      : a.departmentId === input.departmentId;
  });

  if (matchIdx >= 0) {
    store.ptoAccrualRules[matchIdx] = {
      ...input,
      id: store.ptoAccrualRules[matchIdx].id,
      companyId,
    };
    saveStore(store);
    return { ok: true, rule: store.ptoAccrualRules[matchIdx] };
  }

  const created: PtoAccrualRule = {
    ...input,
    id: `pto_acc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    companyId,
  };
  store.ptoAccrualRules.push(created);
  saveStore(store);
  return { ok: true, rule: created };
}

export function deletePtoAccrualRule(companyId: string, ruleId: string): void {
  const store = loadStore();
  snapshotLockedRecordsInternal(store, companyId);
  store.ptoAccrualRules = store.ptoAccrualRules.filter(
    a => !(a.companyId === companyId && a.id === ruleId)
  );
  saveStore(store);
}

export function getPtoCarryovers(companyId: string): PtoCarryoverEntry[] {
  const store = loadStore();
  return store.ptoCarryovers.filter(c => c.companyId === companyId);
}

export function savePtoCarryover(
  companyId: string,
  input: {
    userId: string;
    ptoTypeId: string;
    carryoverHours: number;
    manualAwardHours?: number;
  }
): void {
  const store = loadStore();
  const idx = store.ptoCarryovers.findIndex(
    c =>
      c.companyId === companyId &&
      c.userId === input.userId &&
      c.ptoTypeId === input.ptoTypeId
  );
  if (idx >= 0) {
    store.ptoCarryovers[idx] = {
      ...store.ptoCarryovers[idx],
      carryoverHours: Number(input.carryoverHours) || 0,
      manualAwardHours:
        input.manualAwardHours !== undefined
          ? Number(input.manualAwardHours)
          : store.ptoCarryovers[idx].manualAwardHours,
    };
  } else {
    store.ptoCarryovers.push({
      id: `pto_carry_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      companyId,
      userId: input.userId,
      ptoTypeId: input.ptoTypeId,
      carryoverHours: Number(input.carryoverHours) || 0,
      manualAwardHours: input.manualAwardHours,
    });
  }
  saveStore(store);
}

function computeUserPtoBalancesInternal(
  store: BackofficeStore,
  companyId: string,
  userId: string,
  asOfDateISO?: string
): PtoBalanceSummary[] {
  const company = store.companies.find(c => c.id === companyId);
  const user = store.users.find(u => u.companyId === companyId && u.id === userId);
  if (!company || !user) return [];

  const usersById: Record<string, AppUser> = {};
  store.users
    .filter(u => u.companyId === companyId)
    .forEach(u => {
      usersById[u.id] = u;
    });
  const compRecords = store.records.filter(r => r.companyId === companyId);
  const overtimeRules = store.overtimeRules.filter(r => r.companyId === companyId);
  const ptoTypes = store.ptoTypes.filter(t => t.companyId === companyId);
  const accrualRules = store.ptoAccrualRules.filter(a => a.companyId === companyId);
  const carryovers = store.ptoCarryovers.filter(c => c.companyId === companyId);

  const evalMap = evaluateRecordsWithOvertime(compRecords, company, usersById, undefined, {
    overtimeRules,
    ptoTypes,
    ptoAccrualRules: accrualRules,
  });

  return calculateUserPtoBalances({
    user,
    ptoTypes,
    accrualRules,
    carryovers,
    allCompanyRecords: compRecords,
    evaluatedMap: evalMap,
    asOfDateISO,
  });
}

export function getUserPtoBalances(
  companyId: string,
  userId: string,
  asOfDateISO?: string
): PtoBalanceSummary[] {
  const store = loadStore();
  return computeUserPtoBalancesInternal(store, companyId, userId, asOfDateISO);
}

export function getCompanyPtoBalances(
  companyId: string,
  asOfDateISO?: string
): Record<string, PtoBalanceSummary[]> {
  const store = loadStore();
  const company = store.companies.find(c => c.id === companyId);
  if (!company) return {};

  const compUsers = store.users.filter(u => u.companyId === companyId && !u.archived);
  const usersById: Record<string, AppUser> = {};
  compUsers.forEach(u => {
    usersById[u.id] = u;
  });
  const compRecords = store.records.filter(r => r.companyId === companyId);
  const overtimeRules = store.overtimeRules.filter(r => r.companyId === companyId);
  const ptoTypes = store.ptoTypes.filter(t => t.companyId === companyId);
  const accrualRules = store.ptoAccrualRules.filter(a => a.companyId === companyId);
  const carryovers = store.ptoCarryovers.filter(c => c.companyId === companyId);

  const evalMap = evaluateRecordsWithOvertime(compRecords, company, usersById, undefined, {
    overtimeRules,
    ptoTypes,
    ptoAccrualRules: accrualRules,
  });

  const out: Record<string, PtoBalanceSummary[]> = {};
  for (const user of compUsers) {
    out[user.id] = calculateUserPtoBalances({
      user,
      ptoTypes,
      accrualRules,
      carryovers,
      allCompanyRecords: compRecords,
      evaluatedMap: evalMap,
      asOfDateISO,
    });
  }
  return out;
}

export function getPtoRequests(companyId: string): PtoRequest[] {
  const store = loadStore();
  return store.ptoRequests
    .filter(r => r.companyId === companyId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function submitPtoRequest(
  companyId: string,
  input: {
    userId: string;
    ptoTypeId: string;
    startDate: string;
    endDate: string;
    hoursPerDay: number;
    note?: string;
  }
): { ok: true; request: PtoRequest } | { ok: false; error: string } {
  if (!input.userId || !input.ptoTypeId) {
    return { ok: false, error: 'Please select a PTO type.' };
  }
  if (!input.startDate || !input.endDate || input.startDate > input.endDate) {
    return { ok: false, error: 'Please select a valid start and end date.' };
  }
  const hrsPerDay = Number(input.hoursPerDay);
  if (isNaN(hrsPerDay) || hrsPerDay <= 0) {
    return { ok: false, error: 'Hours per day must be greater than 0.' };
  }

  const store = loadStore();
  const ptoType = store.ptoTypes.find(
    t => t.companyId === companyId && t.id === input.ptoTypeId
  );
  if (!ptoType) return { ok: false, error: 'Selected PTO type was not found.' };

  const dates = listDatesInRange(input.startDate, input.endDate);
  if (dates.length === 0) return { ok: false, error: 'Invalid date range.' };

  const totalHours = Math.round(dates.length * hrsPerDay * 100) / 100;

  const req: PtoRequest = {
    id: `ptoreq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    companyId,
    userId: input.userId,
    ptoTypeId: ptoType.id,
    ptoTypeName: ptoType.name,
    isPaid: ptoType.paidDefault,
    startDate: input.startDate,
    endDate: input.endDate,
    hoursPerDay: hrsPerDay,
    totalHours,
    note: (input.note || '').trim(),
    status: 'Pending',
    createdAt: new Date().toISOString(),
  };

  store.ptoRequests.unshift(req);
  saveStore(store);
  return { ok: true, request: req };
}

export function decidePtoRequest(
  companyId: string,
  requestId: string,
  decision: 'Approve' | 'Deny',
  decidedBy: AppUser,
  options?: { decisionNote?: string; adminNegativeOverride?: boolean }
):
  | { ok: true; request: PtoRequest }
  | { ok: false; error: string; requiresAdminOverride?: boolean } {
  const store = loadStore();
  const company = store.companies.find(c => c.id === companyId);
  const idx = store.ptoRequests.findIndex(
    r => r.companyId === companyId && r.id === requestId
  );
  if (!company || idx === -1) return { ok: false, error: 'PTO request not found.' };

  const req = store.ptoRequests[idx];
  if (req.status !== 'Pending') {
    return { ok: false, error: 'This PTO request has already been decided.' };
  }

  const user = store.users.find(u => u.companyId === companyId && u.id === req.userId);
  if (!user) return { ok: false, error: 'Employee not found.' };

  if (decision === 'Deny') {
    req.status = 'Denied';
    req.decidedByUserId = decidedBy.id;
    req.decidedByName = decidedBy.fullName;
    req.decidedAt = new Date().toISOString();
    req.decisionNote = options?.decisionNote?.trim() || '';
    saveStore(store);
    return { ok: true, request: req };
  }

  // Check Edit Lock on requested dates
  const dates = listDatesInRange(req.startDate, req.endDate);
  for (const d of dates) {
    if (isRecordEditLocked({ date: d }, company)) {
      return { ok: false, error: EDIT_LOCK_TOOLTIP };
    }
  }

  // Check PTO Balance (Part D3: NEVER go negative without explicit Admin override recorded on record)
  const balances = computeUserPtoBalancesInternal(store, companyId, user.id);
  const typeBal = balances.find(b => b.ptoTypeId === req.ptoTypeId);
  const available = typeBal ? typeBal.balance : 0;
  const projected = Math.round((available - req.totalHours) * 100) / 100;

  if (projected < 0) {
    if (decidedBy.role !== 'Admin') {
      return {
        ok: false,
        requiresAdminOverride: false,
        error: `Insufficient ${req.ptoTypeName} balance (${available.toFixed(2)} hrs available, ${req.totalHours.toFixed(2)} hrs requested). Balances cannot go negative without an Admin override.`,
      };
    }
    if (!options?.adminNegativeOverride) {
      return {
        ok: false,
        requiresAdminOverride: true,
        error: `Approving ${req.totalHours.toFixed(2)} hrs of ${req.ptoTypeName} will put ${user.fullName}'s balance at ${projected.toFixed(2)} hrs. Enable "Admin Override: Allow negative PTO balance" to record and approve.`,
      };
    }
  }

  const createdIds: string[] = [];
  for (const d of dates) {
    const recId = `rec_${Date.now()}_${d}_${Math.random().toString(36).slice(2, 6)}`;
    store.records.push({
      id: recId,
      companyId,
      userId: user.id,
      date: d,
      recordType: 'Absence',
      absenceType: req.ptoTypeName,
      ptoTypeId: req.ptoTypeId,
      absenceHours: req.hoursPerDay,
      isPaid: req.isPaid,
      ptoNegativeOverride: projected < 0 ? true : undefined,
      ptoOverrideBy: projected < 0 ? decidedBy.fullName : undefined,
      comment: req.note
        ? `${req.note}${projected < 0 ? ` [Admin negative-balance override by ${decidedBy.fullName}]` : ''}`
        : projected < 0
        ? `[Admin negative-balance override by ${decidedBy.fullName}]`
        : 'Approved PTO request',
      approvedByManager: true,
      approvedByEmployee: false,
      requestStatus: 'Approved',
      createdAt: new Date().toISOString(),
    });
    createdIds.push(recId);
  }

  req.status = 'Approved';
  req.decidedByUserId = decidedBy.id;
  req.decidedByName = decidedBy.fullName;
  req.decidedAt = new Date().toISOString();
  req.decisionNote = options?.decisionNote?.trim() || '';
  req.adminNegativeOverride = projected < 0 ? true : false;
  req.createdRecordIds = createdIds;

  dispatchNotificationInternal(
    store,
    companyId,
    'Manager Approve Timecard',
    user,
    `${decidedBy.fullName} approved ${req.totalHours.toFixed(2)} hrs of ${req.ptoTypeName} (${req.startDate} to ${req.endDate})`
  );

  saveStore(store);
  return { ok: true, request: req };
}

// ============================================================================
// PHASE 2 — 14-EVENT NOTIFICATIONS & ROUTING (PART F)
// ============================================================================

export function getNotificationSettings(companyId: string): NotificationSettings {
  const store = loadStore();
  if (!store.notificationSettings[companyId]) {
    store.notificationSettings[companyId] = createDefaultNotificationSettings(companyId);
    saveStore(store);
  }
  return store.notificationSettings[companyId];
}

export function saveNotificationSettings(
  companyId: string,
  settings: NotificationSettings
): NotificationSettings {
  const store = loadStore();
  store.notificationSettings[companyId] = { ...settings, companyId };
  saveStore(store);
  return store.notificationSettings[companyId];
}

export function getNotificationLogs(companyId: string): NotificationLog[] {
  const store = loadStore();
  return store.notificationLogs
    .filter(l => l.companyId === companyId)
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

function dispatchNotificationInternal(
  store: BackofficeStore,
  companyId: string,
  event: NotificationEventType,
  user: AppUser,
  details: string
): void {
  const settings =
    store.notificationSettings[companyId] || createDefaultNotificationSettings(companyId);
  if (!settings.masterEnabled) return;

  const rule = settings.events[event];
  if (!rule || !rule.enabled) return;

  const recipients = new Set<string>();

  // Part F2: Employee Self Notifications toggle per user
  if (rule.toEmployee && user.employeeSelfNotifications !== false) {
    recipients.add(user.email || `${user.username}@company.local`);
  }

  // Part F2: Route to employee's DIRECT department manager(s)
  if (rule.toManagers) {
    const userDept = store.departments.find(
      d => d.companyId === companyId && d.id === user.departmentId
    );
    const directMgrIds = userDept?.managerIds || [];
    if (directMgrIds.length > 0) {
      const directManagers = store.users.filter(
        u =>
          u.companyId === companyId &&
          directMgrIds.includes(u.id) &&
          u.status === 'Active' &&
          !u.archived
      );
      directManagers.forEach(m => recipients.add(m.email || `${m.username}@company.local`));
    }
  }

  if (rule.toAdmins) {
    const admins = store.users.filter(
      u =>
        u.companyId === companyId &&
        u.role === 'Admin' &&
        u.status === 'Active' &&
        !u.archived
    );
    admins.forEach(a => recipients.add(a.email || `${a.username}@company.local`));
  }

  // Per-event listed set of persons (Part F2)
  if (rule.personEmails) {
    rule.personEmails
      .split(/[;,]/)
      .map(s => s.trim())
      .filter(Boolean)
      .forEach(e => recipients.add(e));
  }

  // Global extra emails
  if (settings.extraEmails) {
    settings.extraEmails
      .split(/[;,]/)
      .map(s => s.trim())
      .filter(Boolean)
      .forEach(e => recipients.add(e));
  }

  const recipientList = Array.from(recipients);
  if (recipientList.length === 0) {
    return; // No active recipient selected for this event
  }

  store.notificationLogs.unshift({
    id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    companyId,
    timestamp: new Date().toISOString(),
    event,
    employeeName: user.fullName,
    userId: user.id,
    recipients: recipientList,
    details,
  });
}

/**
 * Explicit manual check for missed clock-ins / missed clock-outs (NEVER called on page load — Part F3).
 */
export function runAttendanceCheckNow(companyId: string): {
  forgotClockInCount: number;
  forgotClockOutCount: number;
} {
  const store = loadStore();
  const company = store.companies.find(c => c.id === companyId);
  if (!company) return { forgotClockInCount: 0, forgotClockOutCount: 0 };

  const now = new Date();
  const todayStr = formatDateISO(now);
  const currentMins = now.getHours() * 60 + now.getMinutes();

  let forgotClockInCount = 0;
  let forgotClockOutCount = 0;

  const activeUsers = store.users.filter(
    u => u.companyId === companyId && u.status === 'Active' && !u.archived
  );

  for (const emp of activeUsers) {
    // Check scheduled shifts today for Forgot Clock In
    const todaySchedules = store.shiftSchedules.filter(
      s => s.companyId === companyId && s.userId === emp.id && s.date === todayStr
    );
    for (const sched of todaySchedules) {
      const shift = store.shifts.find(sh => sh.id === sched.shiftId);
      if (!shift) continue;
      const startM = parseTimeToMinutes(shift.startTime);
      if (startM !== null && currentMins >= startM + 15) {
        const hasPunchToday = store.records.some(
          r => r.companyId === companyId && r.userId === emp.id && r.date === todayStr
        );
        if (!hasPunchToday) {
          const already = store.notificationLogs.some(
            l =>
              l.companyId === companyId &&
              l.userId === emp.id &&
              l.event === 'Forgot Clock In' &&
              l.timestamp.startsWith(todayStr)
          );
          if (!already) {
            dispatchNotificationInternal(
              store,
              companyId,
              'Forgot Clock In',
              emp,
              `No clock-in recorded for scheduled ${shift.name} (${formatTimeDisplay(shift.startTime, company.timeFormat)}) on ${todayStr}`
            );
            forgotClockInCount++;
          }
        }
      }
    }

    // Check open punches past shift stop time for Forgot Clock Out
    const openPunches = store.records.filter(
      r =>
        r.companyId === companyId &&
        r.userId === emp.id &&
        r.recordType === 'Work' &&
        (r.workingNow || !r.timeOut) &&
        r.requestStatus !== 'Pending'
    );
    for (const op of openPunches) {
      const shift = op.shiftId ? store.shifts.find(s => s.id === op.shiftId) : null;
      const stopStr = shift?.stopTime || company.defaultShiftEnd || '17:00';
      const stopM = parseTimeToMinutes(stopStr) ?? 1020;
      const isPast = op.date < todayStr || (op.date === todayStr && currentMins > stopM + 30);
      if (isPast) {
        const already = store.notificationLogs.some(
          l =>
            l.companyId === companyId &&
            l.userId === emp.id &&
            l.event === 'Forgot Clock Out' &&
            l.details.includes(op.date)
        );
        if (!already) {
          dispatchNotificationInternal(
            store,
            companyId,
            'Forgot Clock Out',
            emp,
            `Open clock-in from ${op.date} (${formatTimeDisplay(op.timeIn, company.timeFormat)}) has no clock-out past ${formatTimeDisplay(stopStr, company.timeFormat)}`
          );
          forgotClockOutCount++;
        }
      }
    }
  }

  if (forgotClockInCount > 0 || forgotClockOutCount > 0) {
    saveStore(store);
  }
  return { forgotClockInCount, forgotClockOutCount };
}

/**
 * Kept as a no-op stub only if imported by legacy callers; Phase 2 NEVER triggers notifications on page load (Part F3).
 */
export function evaluateForgotClockInNotifications(_companyId: string): void {
  void _companyId;
}

// ============================================================================
// TIME RECORDS & PUNCH CLOCK (PARTS B, C, D, E, F, G)
// ============================================================================

export function getTimeRecords(companyId: string): TimeRecord[] {
  const store = loadStore();
  return store.records.filter(r => r.companyId === companyId);
}

export function createWorkEntries(
  companyId: string,
  input: {
    userIds: string[];
    date: string;
    timeIn: string;
    timeOut?: string;
    lunchStart?: string;
    lunchEnd?: string;
    workingNow?: boolean;
    comment?: string;
    shiftId?: string;
    requestStatus?: 'Approved' | 'Pending';
  }
): { ok: true; created: TimeRecord[] } | { ok: false; error: string } {
  if (!input.userIds || input.userIds.length === 0) {
    return { ok: false, error: 'Please select at least one employee.' };
  }
  if (!input.date) {
    return { ok: false, error: 'Please select a date.' };
  }
  if (!input.timeIn) {
    return { ok: false, error: 'Please enter a Clock In time.' };
  }
  if (!input.workingNow && !input.timeOut) {
    return { ok: false, error: 'Please enter a Clock Out time or check "Working Now".' };
  }

  const store = loadStore();
  const company = store.companies.find(c => c.id === companyId);
  if (!company) return { ok: false, error: 'Company not found.' };

  if (isRecordEditLocked({ date: input.date }, company)) {
    return { ok: false, error: EDIT_LOCK_TOOLTIP };
  }

  const created: TimeRecord[] = [];

  for (const userId of input.userIds) {
    const user = store.users.find(u => u.id === userId && u.companyId === companyId);
    if (!user) continue;

    const shift = input.shiftId
      ? store.shifts.find(s => s.companyId === companyId && s.id === input.shiftId) || null
      : null;

    const roundedIn = roundTimeHHMM(input.timeIn, company.roundingInDir, company.roundingInMins);
    const roundedOut = input.workingNow
      ? ''
      : roundTimeHHMM(input.timeOut, company.roundingOutDir, company.roundingOutMins);

    const snap = computeWorkRecordSnapshot(
      roundedIn,
      roundedOut,
      input.lunchStart,
      input.lunchEnd,
      input.workingNow,
      company,
      user,
      shift,
      input.timeIn,
      input.timeOut
    );

    const finalIn = snap.snappedTimeIn || roundedIn;
    const finalOut = input.workingNow ? '' : snap.snappedTimeOut || roundedOut;

    const { lateIn, earlyOut } = detectShiftFlags(
      finalIn,
      input.workingNow ? undefined : finalOut,
      company,
      shift
    );

    const rec: TimeRecord = {
      id: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      companyId,
      userId,
      date: input.date,
      recordType: 'Work',
      rawTimeIn: input.timeIn,
      rawTimeOut: input.workingNow ? '' : input.timeOut,
      timeIn: finalIn,
      timeOut: finalOut,
      lunchStart: input.lunchStart || '',
      lunchEnd: input.lunchEnd || '',
      workingNow: Boolean(input.workingNow),
      savedWorkedHours: snap.workedHours,
      savedLunchDeductedMins: snap.lunchDeductedMins,
      lateIn,
      earlyOut,
      shiftId: shift?.id,
      comment: input.comment || '',
      approvedByManager: false,
      approvedByEmployee: false,
      requestStatus: input.requestStatus || 'Approved',
      createdAt: new Date().toISOString(),
    };

    store.records.push(rec);
    created.push(rec);
  }

  saveStore(store);
  return { ok: true, created };
}

export function createAbsenceEntries(
  companyId: string,
  input: {
    userIds: string[];
    date: string;
    absenceType: AbsenceType;
    ptoTypeId?: string;
    hours: number;
    isPaid: boolean;
    comment?: string;
    requestStatus?: 'Approved' | 'Pending';
    actorRole?: Role;
    actorName?: string;
    adminNegativeOverride?: boolean;
  }
):
  | { ok: true; created: TimeRecord[] }
  | { ok: false; error: string; requiresAdminOverride?: boolean } {
  if (!input.userIds || input.userIds.length === 0) {
    return { ok: false, error: 'Please select at least one employee.' };
  }
  if (!input.date) {
    return { ok: false, error: 'Please select a date.' };
  }
  const hours = Number(input.hours);
  if (isNaN(hours) || hours <= 0) {
    return { ok: false, error: 'Please enter valid absence hours greater than 0.' };
  }

  const store = loadStore();
  const company = store.companies.find(c => c.id === companyId);
  if (!company) return { ok: false, error: 'Company not found.' };

  if (isRecordEditLocked({ date: input.date }, company)) {
    return { ok: false, error: EDIT_LOCK_TOOLTIP };
  }

  const matchedPtoType = store.ptoTypes.find(
    t =>
      t.companyId === companyId &&
      ((input.ptoTypeId && t.id === input.ptoTypeId) ||
        t.name.toLowerCase() === (input.absenceType || '').toLowerCase())
  );

  // Part D5: If absence draws from PTO Names and is official (not Pending), enforce non-negative balance!
  const effectiveStatus = input.requestStatus || 'Approved';
  const negativeUserIds = new Set<string>();

  if (matchedPtoType && effectiveStatus !== 'Pending') {
    for (const userId of input.userIds) {
      const user = store.users.find(u => u.companyId === companyId && u.id === userId);
      if (!user) continue;
      const balances = computeUserPtoBalancesInternal(store, companyId, userId);
      const bal = balances.find(b => b.ptoTypeId === matchedPtoType.id);
      const available = bal ? bal.balance : 0;
      const projected = Math.round((available - hours) * 100) / 100;

      if (projected < 0) {
        negativeUserIds.add(userId);
        const isAdminActor = input.actorRole === 'Admin';
        if (!isAdminActor) {
          return {
            ok: false,
            requiresAdminOverride: false,
            error: `Insufficient ${matchedPtoType.name} balance for ${user.fullName} (${available.toFixed(2)} hrs available, ${hours.toFixed(2)} hrs entered). Balances cannot go negative without an Admin override.`,
          };
        }
        if (!input.adminNegativeOverride) {
          return {
            ok: false,
            requiresAdminOverride: true,
            error: `Recording ${hours.toFixed(2)} hrs of ${matchedPtoType.name} for ${user.fullName} results in a negative balance (${projected.toFixed(2)} hrs). Check "Admin Override: Allow negative PTO balance" to proceed.`,
          };
        }
      }
    }
  }

  const created: TimeRecord[] = [];
  for (const userId of input.userIds) {
    const usedOverride = negativeUserIds.has(userId) && Boolean(input.adminNegativeOverride);
    const overrideTag = usedOverride
      ? `[Admin negative-balance override${input.actorName ? ` by ${input.actorName}` : ''}]`
      : '';
    const finalComment = [input.comment?.trim(), overrideTag].filter(Boolean).join(' ');

    const rec: TimeRecord = {
      id: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      companyId,
      userId,
      date: input.date,
      recordType: 'Absence',
      absenceType: matchedPtoType ? matchedPtoType.name : input.absenceType,
      ptoTypeId: matchedPtoType?.id,
      absenceHours: hours,
      isPaid: input.isPaid,
      ptoNegativeOverride: usedOverride ? true : undefined,
      ptoOverrideBy: usedOverride ? input.actorName || 'Admin' : undefined,
      comment: finalComment,
      approvedByManager: false,
      approvedByEmployee: false,
      requestStatus: effectiveStatus,
      createdAt: new Date().toISOString(),
    };
    store.records.push(rec);
    created.push(rec);
  }

  saveStore(store);
  return { ok: true, created };
}

export function createAdjustmentEntry(
  companyId: string,
  input: {
    userId: string;
    date: string;
    adjustmentType: AdjustmentType;
    adjustmentOp: AdjustmentOperation;
    value: number;
    comment?: string;
  }
): { ok: true; record: TimeRecord } | { ok: false; error: string } {
  if (!input.userId) return { ok: false, error: 'Please select an employee.' };
  if (!input.date) return { ok: false, error: 'Please select a date.' };
  const val = Number(input.value);
  if (isNaN(val) || val <= 0) {
    return { ok: false, error: 'Please enter a valid positive adjustment value.' };
  }

  const store = loadStore();
  const company = store.companies.find(c => c.id === companyId);
  if (!company) return { ok: false, error: 'Company not found.' };

  if (isRecordEditLocked({ date: input.date }, company)) {
    return { ok: false, error: EDIT_LOCK_TOOLTIP };
  }

  const rec: TimeRecord = {
    id: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    companyId,
    userId: input.userId,
    date: input.date,
    recordType: 'Adjustment',
    adjustmentType: input.adjustmentType,
    adjustmentOp: input.adjustmentOp,
    adjustmentValue: val,
    comment: input.comment || '',
    approvedByManager: false,
    approvedByEmployee: false,
    requestStatus: 'Approved',
    createdAt: new Date().toISOString(),
  };

  store.records.push(rec);
  saveStore(store);
  return { ok: true, record: rec };
}

export function updateTimeRecord(
  companyId: string,
  recordId: string,
  updates: Partial<TimeRecord>,
  options?: { editedByEmployee?: boolean; employeeEditNote?: string }
): { ok: true; record: TimeRecord } | { ok: false; error: string } {
  const store = loadStore();
  const company = store.companies.find(c => c.id === companyId);
  if (!company) return { ok: false, error: 'Company not found.' };

  const idx = store.records.findIndex(r => r.id === recordId && r.companyId === companyId);
  if (idx === -1) return { ok: false, error: 'Time record not found.' };

  const existing = store.records[idx];

  // Part E2: Check Edit Lock & Fully Approved (whichever applies)
  if (isRecordEditLocked(existing, company) || (updates.date && isRecordEditLocked({ date: updates.date }, company))) {
    return {
      ok: false,
      error: EDIT_LOCK_TOOLTIP,
    };
  }
  if (isRecordFullyApproved(existing, company)) {
    return {
      ok: false,
      error: 'Fully approved records are locked — unapprove to edit.',
    };
  }

  if (
    options?.editedByEmployee &&
    company.employeeEditNoteEnabled &&
    !(options.employeeEditNote || updates.employeeEditNote || '').trim()
  ) {
    return {
      ok: false,
      error: 'An edit note is required when editing your time entry.',
    };
  }

  const user = store.users.find(u => u.id === existing.userId && u.companyId === companyId);
  const next: TimeRecord = {
    ...existing,
    ...updates,
  };

  // Explicit re-save after unapproving/unlocking clears any stale OT/DT lock snapshot (Part C3)
  delete next.lockedRegHours;
  delete next.lockedOtHours;
  delete next.lockedDtHours;
  delete next.lockedOtMultiplier;
  delete next.lockedDtMultiplier;

  if (options?.editedByEmployee) {
    next.approvedByManager = false;
    const editNote = (options.employeeEditNote || updates.employeeEditNote || '').trim();
    if (editNote) {
      next.employeeEditNote = editNote;
      next.employeeEditNoteAt = new Date().toISOString();
    }
  }

  if (next.recordType === 'Work') {
    const rawIn = updates.timeIn !== undefined ? updates.timeIn : next.timeIn;
    const rawOut = updates.timeOut !== undefined ? updates.timeOut : next.timeOut;
    const shift = next.shiftId
      ? store.shifts.find(s => s.companyId === companyId && s.id === next.shiftId) || null
      : null;

    const roundedIn = rawIn
      ? roundTimeHHMM(rawIn, company.roundingInDir, company.roundingInMins)
      : '';
    const roundedOut =
      next.workingNow || !rawOut
        ? ''
        : roundTimeHHMM(rawOut, company.roundingOutDir, company.roundingOutMins);

    const snap = computeWorkRecordSnapshot(
      roundedIn,
      roundedOut,
      next.lunchStart,
      next.lunchEnd,
      next.workingNow,
      company,
      user,
      shift,
      rawIn,
      rawOut
    );

    next.timeIn = snap.snappedTimeIn || roundedIn;
    next.timeOut = next.workingNow ? '' : snap.snappedTimeOut || roundedOut;
    next.savedWorkedHours = snap.workedHours;
    next.savedLunchDeductedMins = snap.lunchDeductedMins;

    const flags = detectShiftFlags(
      next.timeIn,
      next.workingNow ? undefined : next.timeOut,
      company,
      shift
    );
    next.lateIn = flags.lateIn;
    next.earlyOut = flags.earlyOut;
  }

  store.records[idx] = next;
  saveStore(store);
  return { ok: true, record: next };
}

export function deleteTimeRecords(
  companyId: string,
  recordIds: string[]
): { ok: true; deletedCount: number } | { ok: false; error: string } {
  const store = loadStore();
  const company = store.companies.find(c => c.id === companyId);
  if (!company) return { ok: false, error: 'Company not found.' };

  const toDelete = store.records.filter(
    r => r.companyId === companyId && recordIds.includes(r.id)
  );
  const editLocked = toDelete.find(r => isRecordEditLocked(r, company));
  if (editLocked) {
    return {
      ok: false,
      error: EDIT_LOCK_TOOLTIP,
    };
  }

  const approvedLocked = toDelete.find(r => isRecordFullyApproved(r, company));
  if (approvedLocked) {
    return {
      ok: false,
      error: 'Fully approved records are locked — unapprove to edit or delete.',
    };
  }

  const before = store.records.length;
  store.records = store.records.filter(
    r => !(r.companyId === companyId && recordIds.includes(r.id))
  );
  const deletedCount = before - store.records.length;
  saveStore(store);
  return { ok: true, deletedCount };
}

export function setRecordsApproval(
  companyId: string,
  recordIds: string[],
  changes: { approvedByManager?: boolean; approvedByEmployee?: boolean }
): { ok: true; updatedCount: number } | { ok: false; error: string } {
  const store = loadStore();
  const company = store.companies.find(c => c.id === companyId);
  if (!company) return { ok: false, error: 'Company not found.' };

  // Part E2: Locked records cannot be re-approved or unapproved while Edit Lock covers them
  const targetRecs = store.records.filter(
    r => r.companyId === companyId && recordIds.includes(r.id)
  );
  const editLocked = targetRecs.find(r => isRecordEditLocked(r, company));
  if (editLocked) {
    return { ok: false, error: EDIT_LOCK_TOOLTIP };
  }

  const countByUser = new Map<string, number>();
  let updatedCount = 0;

  for (const r of targetRecs) {
    if (r.requestStatus === 'Pending' && changes.approvedByManager === true) {
      r.requestStatus = 'Approved';
    }
    if (changes.approvedByManager !== undefined) {
      r.approvedByManager = changes.approvedByManager;
    }
    if (changes.approvedByEmployee !== undefined) {
      r.approvedByEmployee = changes.approvedByEmployee;
    }
    countByUser.set(r.userId, (countByUser.get(r.userId) || 0) + 1);
    updatedCount++;
  }

  // Update locked OT/DT snapshots for newly Fully Approved or newly Unapproved records (Part C3)
  snapshotLockedRecordsInternal(store, companyId);

  for (const [userId, userRecCount] of countByUser.entries()) {
    const user = store.users.find(u => u.id === userId && u.companyId === companyId);
    if (!user) continue;
    if (changes.approvedByManager === true) {
      dispatchNotificationInternal(
        store,
        companyId,
        'Manager Approve Timecard',
        user,
        `Manager approved ${userRecCount} time record(s) for ${user.fullName}`
      );
    } else if (changes.approvedByManager === false) {
      dispatchNotificationInternal(
        store,
        companyId,
        'Manager Approve Timecard',
        user,
        `Manager unapproved ${userRecCount} time record(s) for ${user.fullName}`
      );
    }
    if (changes.approvedByEmployee === true) {
      dispatchNotificationInternal(
        store,
        companyId,
        'Employee Approve Timecard',
        user,
        `Employee approved their timecard (${userRecCount} record(s))`
      );
    } else if (changes.approvedByEmployee === false) {
      dispatchNotificationInternal(
        store,
        companyId,
        'Employee Approve Timecard',
        user,
        `Employee unapproved their timecard (${userRecCount} record(s))`
      );
    }
  }

  saveStore(store);
  return { ok: true, updatedCount };
}

export function resolveEmployeeRequest(
  companyId: string,
  recordId: string,
  decision: 'Approve' | 'Deny'
): void {
  const store = loadStore();
  const company = store.companies.find(c => c.id === companyId);
  const idx = store.records.findIndex(r => r.id === recordId && r.companyId === companyId);
  if (!company || idx === -1) return;

  const rec = store.records[idx];
  if (isRecordEditLocked(rec, company)) return;

  const user = store.users.find(u => u.id === rec.userId && u.companyId === companyId);

  if (decision === 'Approve') {
    rec.requestStatus = 'Approved';
    rec.approvedByManager = true;
    snapshotLockedRecordsInternal(store, companyId);
    if (user) {
      dispatchNotificationInternal(
        store,
        companyId,
        'Manager Approve Timecard',
        user,
        `Manager approved requested ${rec.recordType.toLowerCase()} on ${rec.date}`
      );
    }
  } else {
    store.records.splice(idx, 1);
  }

  saveStore(store);
}

/**
 * Day-scoped active open record for TODAY only (Part A3 P2: never carries yesterday's status into a new day).
 */
export function getActiveOpenRecordForUser(
  companyId: string,
  userId: string
): TimeRecord | null {
  const store = loadStore();
  const todayStr = formatDateISO(new Date());
  return (
    store.records.find(
      r =>
        r.companyId === companyId &&
        r.userId === userId &&
        r.date === todayStr &&
        r.recordType === 'Work' &&
        (r.workingNow || !r.timeOut) &&
        r.requestStatus !== 'Pending' &&
        r.requestStatus !== 'Denied'
    ) || null
  );
}

function autoCloseStalePunchesForUserInternal(
  store: BackofficeStore,
  company: Company,
  user: AppUser,
  todayStr: string,
  nowMins: number
): void {
  for (const r of store.records) {
    if (
      r.companyId !== company.id ||
      r.userId !== user.id ||
      r.recordType !== 'Work' ||
      !(r.workingNow || !r.timeOut) ||
      r.requestStatus === 'Pending'
    ) {
      continue;
    }

    const shift = r.shiftId
      ? store.shifts.find(s => s.companyId === company.id && s.id === r.shiftId) || null
      : null;

    // 1) Shift-specific Auto Clock-Out (Part B1)
    if (shift && shift.autoClockOutEnabled && shift.autoClockOutTime) {
      const autoOutMins = parseTimeToMinutes(shift.autoClockOutTime);
      const shouldAutoClose =
        r.date < todayStr || (r.date === todayStr && autoOutMins !== null && nowMins >= autoOutMins);
      if (shouldAutoClose) {
        const roundedOut = roundTimeHHMM(
          shift.autoClockOutTime,
          company.roundingOutDir,
          company.roundingOutMins
        );
        const snap = computeWorkRecordSnapshot(
          r.timeIn,
          roundedOut,
          r.lunchStart,
          r.lunchEnd,
          false,
          company,
          user,
          shift
        );
        r.rawTimeOut = shift.autoClockOutTime;
        r.timeOut = snap.snappedTimeOut || roundedOut;
        r.workingNow = false;
        r.savedWorkedHours = snap.workedHours;
        r.savedLunchDeductedMins = snap.lunchDeductedMins;
        r.comment = [r.comment, `Auto clocked out at ${shift.autoClockOutTime}`]
          .filter(Boolean)
          .join(' • ');
        dispatchNotificationInternal(
          store,
          company.id,
          'Forgot Clock Out',
          user,
          `Auto clocked out ${user.fullName} at ${formatTimeDisplay(r.timeOut, company.timeFormat)} on ${r.date}`
        );
        continue;
      }
    }

    // 2) Company Forgot Clock-Out Handling: Auto clock-out at shift end for prior-day open punches (Part G2)
    if (r.date < todayStr && company.forgotClockOutMode === 'Auto clock-out at shift end') {
      const endTime = shift?.stopTime || company.defaultShiftEnd || '17:00';
      const roundedOut = roundTimeHHMM(endTime, company.roundingOutDir, company.roundingOutMins);
      const snap = computeWorkRecordSnapshot(
        r.timeIn,
        roundedOut,
        r.lunchStart,
        r.lunchEnd,
        false,
        company,
        user,
        shift
      );
      r.rawTimeOut = endTime;
      r.timeOut = snap.snappedTimeOut || roundedOut;
      r.workingNow = false;
      r.savedWorkedHours = snap.workedHours;
      r.savedLunchDeductedMins = snap.lunchDeductedMins;
      r.comment = [r.comment, `Auto clocked out at shift end (${endTime})`]
        .filter(Boolean)
        .join(' • ');
      dispatchNotificationInternal(
        store,
        company.id,
        'Forgot Clock Out',
        user,
        `Auto clocked out open punch from ${r.date} at shift end ${formatTimeDisplay(r.timeOut, company.timeFormat)}`
      );
    }
  }
}

export function punchClockIn(
  companyId: string,
  userId: string,
  comment?: string,
  selectedShiftId?: string
): { ok: true; record: TimeRecord } | { ok: false; error: string } {
  const store = loadStore();
  const company = store.companies.find(c => c.id === companyId);
  const user = store.users.find(u => u.id === userId && u.companyId === companyId);
  if (!company || !user) return { ok: false, error: 'User or company not found.' };
  if (user.status === 'Inactive' || user.archived) {
    return { ok: false, error: 'Inactive users cannot clock in.' };
  }

  const now = new Date();
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const rawHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const dateStr = formatDateISO(now);

  if (isRecordEditLocked({ date: dateStr }, company)) {
    return { ok: false, error: EDIT_LOCK_TOOLTIP };
  }

  autoCloseStalePunchesForUserInternal(store, company, user, dateStr, nowMins);

  const existingOpenToday = store.records.find(
    r =>
      r.companyId === companyId &&
      r.userId === userId &&
      r.date === dateStr &&
      r.recordType === 'Work' &&
      (r.workingNow || !r.timeOut) &&
      r.requestStatus !== 'Pending'
  );
  if (existingOpenToday) {
    return { ok: false, error: 'You are already clocked in today.' };
  }

  // Part G2: Enter Note When Clock In
  if (company.requireNoteOnClockIn && !(comment || '').trim()) {
    return {
      ok: false,
      error: 'A short note is required when clocking in. Please enter a note before pressing CLOCK IN.',
    };
  }

  // Part G2: Clock In/Out Gap
  const minGap = Math.max(0, Number(company.clockInOutGapMinutes || 0));
  if (minGap > 0) {
    const todayClosed = store.records.filter(
      r =>
        r.companyId === companyId &&
        r.userId === userId &&
        r.date === dateStr &&
        r.recordType === 'Work' &&
        Boolean(r.rawTimeOut || r.timeOut)
    );
    for (const prev of todayClosed) {
      const prevOutM = parseTimeToMinutes(prev.rawTimeOut || prev.timeOut);
      if (prevOutM !== null && Math.abs(nowMins - prevOutM) < minGap) {
        return {
          ok: false,
          error: `Please wait at least ${minGap} minute(s) after clocking out before clocking in again.`,
        };
      }
    }
  }

  // Part B4: Check scheduled shifts today
  const todaySchedules = store.shiftSchedules.filter(
    e => e.companyId === companyId && e.userId === userId && e.date === dateStr
  );
  const scheduledShiftsToday = todaySchedules
    .map(e => store.shifts.find(s => s.companyId === companyId && s.id === e.shiftId && !s.archived))
    .filter((s): s is Shift => Boolean(s));

  if (company.blockClockInIfNotScheduled && scheduledShiftsToday.length === 0) {
    const nextSched = getNextScheduledShiftForUser(companyId, userId, addDaysISO(dateStr, 1));
    if (nextSched) {
      return {
        ok: false,
        error: `Clock-in blocked: You are not scheduled today. Your next scheduled shift is "${nextSched.shift.name}" (${formatTimeDisplay(nextSched.shift.startTime, company.timeFormat)} – ${formatTimeDisplay(nextSched.shift.stopTime, company.timeFormat)}) on ${formatDateDisplay(nextSched.entry.date, company.dateFormat)}.`,
      };
    }
    return {
      ok: false,
      error: 'Clock-in blocked: You are not scheduled to work today and have no upcoming shift scheduled.',
    };
  }

  let activeShift: Shift | null = null;
  if (company.allowSelectShiftOnClockIn && scheduledShiftsToday.length > 0) {
    if (selectedShiftId) {
      activeShift = scheduledShiftsToday.find(s => s.id === selectedShiftId) || scheduledShiftsToday[0];
    } else {
      activeShift = scheduledShiftsToday[0];
    }
  } else if (scheduledShiftsToday.length > 0) {
    activeShift = scheduledShiftsToday[0];
  }

  // Part B1: Enforce Shift clock-in window restrictions if configured on activeShift
  if (activeShift) {
    if (activeShift.notAllowClockInBeforeEnabled && activeShift.notAllowClockInBeforeTime) {
      const minIn = parseTimeToMinutes(activeShift.notAllowClockInBeforeTime);
      if (minIn !== null && nowMins < minIn) {
        return {
          ok: false,
          error: `Clock-in for "${activeShift.name}" is not allowed before ${formatTimeDisplay(activeShift.notAllowClockInBeforeTime, company.timeFormat)}.`,
        };
      }
    }
    if (activeShift.notAllowClockInAfterEnabled && activeShift.notAllowClockInAfterTime) {
      const maxIn = parseTimeToMinutes(activeShift.notAllowClockInAfterTime);
      if (maxIn !== null && nowMins > maxIn) {
        return {
          ok: false,
          error: `Clock-in for "${activeShift.name}" is not allowed after ${formatTimeDisplay(activeShift.notAllowClockInAfterTime, company.timeFormat)}.`,
        };
      }
    }
  }

  const roundedIn = roundTimeHHMM(rawHHMM, company.roundingInDir, company.roundingInMins);
  const snap = computeWorkRecordSnapshot(
    roundedIn,
    '',
    '',
    '',
    true,
    company,
    user,
    activeShift,
    rawHHMM,
    ''
  );
  const finalTimeIn = snap.snappedTimeIn || roundedIn;
  const { lateIn } = detectShiftFlags(finalTimeIn, undefined, company, activeShift);

  const allowNote = user.permissions.allowComments || Boolean(company.requireNoteOnClockIn);

  const newRecord: TimeRecord = {
    id: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    companyId,
    userId,
    date: dateStr,
    recordType: 'Work',
    rawTimeIn: rawHHMM,
    rawTimeOut: '',
    timeIn: finalTimeIn,
    timeOut: '',
    workingNow: true,
    savedWorkedHours: 0,
    savedLunchDeductedMins: 0,
    lateIn,
    earlyOut: false,
    shiftId: activeShift?.id,
    comment: allowNote && comment ? comment.trim() : '',
    approvedByManager: false,
    approvedByEmployee: false,
    requestStatus: 'Approved',
    createdAt: now.toISOString(),
  };

  store.records.push(newRecord);

  dispatchNotificationInternal(
    store,
    companyId,
    'Clock IN',
    user,
    `Clocked in at ${formatTimeDisplay(finalTimeIn, company.timeFormat)} on ${dateStr}${activeShift ? ` (${activeShift.name})` : ''}`
  );

  if (activeShift) {
    dispatchNotificationInternal(
      store,
      companyId,
      'Single Shift Clock IN',
      user,
      `Clocked in for scheduled shift "${activeShift.name}" at ${formatTimeDisplay(finalTimeIn, company.timeFormat)}`
    );
  }

  if (lateIn) {
    const refStart = activeShift?.startTime || company.defaultShiftStart;
    dispatchNotificationInternal(
      store,
      companyId,
      'Late IN',
      user,
      `Late clock-in at ${formatTimeDisplay(finalTimeIn, company.timeFormat)} (Shift start: ${formatTimeDisplay(refStart, company.timeFormat)})`
    );
  }

  saveStore(store);
  return { ok: true, record: newRecord };
}

export function punchClockOut(
  companyId: string,
  userId: string,
  comment?: string
): { ok: true; record: TimeRecord } | { ok: false; error: string } {
  const store = loadStore();
  const company = store.companies.find(c => c.id === companyId);
  const user = store.users.find(u => u.id === userId && u.companyId === companyId);
  if (!company || !user) return { ok: false, error: 'User or company not found.' };

  const now = new Date();
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const todayStr = formatDateISO(now);
  const rawHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const idx = store.records.findIndex(
    r =>
      r.companyId === companyId &&
      r.userId === userId &&
      r.date === todayStr &&
      r.recordType === 'Work' &&
      (r.workingNow || !r.timeOut) &&
      r.requestStatus !== 'Pending'
  );
  if (idx === -1) {
    return { ok: false, error: 'No active clock-in record found for today.' };
  }

  const openRec = store.records[idx];
  const activeShift = openRec.shiftId
    ? store.shifts.find(s => s.companyId === companyId && s.id === openRec.shiftId) || null
    : null;

  // Part G2: Minimum Clock In/Out Gap
  const minGap = Math.max(0, Number(company.clockInOutGapMinutes || 0));
  if (minGap > 0) {
    const rawInM = parseTimeToMinutes(openRec.rawTimeIn || openRec.timeIn);
    if (rawInM !== null && nowMins >= rawInM && nowMins - rawInM < minGap) {
      return {
        ok: false,
        error: `Please wait at least ${minGap} minute(s) after clocking in before clocking out.`,
      };
    }
  }

  // Part B1: Shift clock-out restrictions
  if (activeShift) {
    if (activeShift.notAllowClockOutBeforeEnabled && activeShift.notAllowClockOutBeforeTime) {
      const minOut = parseTimeToMinutes(activeShift.notAllowClockOutBeforeTime);
      if (minOut !== null && nowMins < minOut) {
        return {
          ok: false,
          error: `Clock-out for "${activeShift.name}" is not allowed before ${formatTimeDisplay(activeShift.notAllowClockOutBeforeTime, company.timeFormat)}.`,
        };
      }
    }
    if (activeShift.notAllowClockOutAfterEnabled && activeShift.notAllowClockOutAfterTime) {
      const maxOut = parseTimeToMinutes(activeShift.notAllowClockOutAfterTime);
      if (maxOut !== null && nowMins > maxOut) {
        return {
          ok: false,
          error: `Clock-out for "${activeShift.name}" is not allowed after ${formatTimeDisplay(activeShift.notAllowClockOutAfterTime, company.timeFormat)}.`,
        };
      }
    }
  }

  const roundedOut = roundTimeHHMM(rawHHMM, company.roundingOutDir, company.roundingOutMins);
  const snap = computeWorkRecordSnapshot(
    openRec.timeIn,
    roundedOut,
    openRec.lunchStart,
    openRec.lunchEnd,
    false,
    company,
    user,
    activeShift,
    openRec.rawTimeIn || openRec.timeIn,
    rawHHMM
  );

  let finalTimeOut = snap.snappedTimeOut || roundedOut;
  let finalWorkedHours = snap.workedHours;
  let autoOtNote = '';

  // Part C1: Daily / Weekly OT Auto Clock Out enforcement
  const otRules = store.overtimeRules.filter(r => r.companyId === companyId);
  const userOtRule = resolveUserOvertimeRule(user, otRules, company);
  if (userOtRule) {
    if (userOtRule.dailyOtAutoClockOut && (userOtRule.dailyOvertimeEnabled || userOtRule.type === 'Day Only')) {
      const priorDayHours = store.records
        .filter(
          r =>
            r.companyId === companyId &&
            r.userId === userId &&
            r.date === todayStr &&
            r.id !== openRec.id &&
            r.recordType === 'Work' &&
            !r.workingNow
        )
        .reduce((acc, r) => acc + (r.savedWorkedHours || 0), 0);
      const maxAllowedToday = Math.max(0, userOtRule.dailyOvertimeThreshold - priorDayHours);
      if (finalWorkedHours > maxAllowedToday) {
        finalWorkedHours = maxAllowedToday;
        const inM = parseTimeToMinutes(openRec.timeIn) ?? 540;
        finalTimeOut = minutesToHHMM(inM + Math.round(maxAllowedToday * 60) + snap.lunchDeductedMins);
        autoOtNote = 'Auto-capped by Daily OT Auto Clock Out';
      }
    }
    if (userOtRule.weeklyOtAutoClockOut && userOtRule.type !== 'Day Only') {
      const wkStart = getWeekStartDateStr(todayStr, company.weekStartDay);
      const wkEnd = addDaysISO(wkStart, 6);
      const priorWeekHours = store.records
        .filter(
          r =>
            r.companyId === companyId &&
            r.userId === userId &&
            r.date >= wkStart &&
            r.date <= wkEnd &&
            r.id !== openRec.id &&
            r.recordType === 'Work' &&
            !r.workingNow
        )
        .reduce((acc, r) => acc + (r.savedWorkedHours || 0), 0);
      const maxAllowedWeek = Math.max(0, userOtRule.thresholdHours - priorWeekHours);
      if (finalWorkedHours > maxAllowedWeek) {
        finalWorkedHours = maxAllowedWeek;
        const inM = parseTimeToMinutes(openRec.timeIn) ?? 540;
        finalTimeOut = minutesToHHMM(inM + Math.round(maxAllowedWeek * 60) + snap.lunchDeductedMins);
        autoOtNote = 'Auto-capped by Weekly OT Auto Clock Out';
      }
    }
  }

  const { lateIn, earlyOut } = detectShiftFlags(openRec.timeIn, finalTimeOut, company, activeShift);

  const combinedComment = [
    openRec.comment,
    user.permissions.allowComments && comment && comment.trim() ? comment.trim() : '',
    autoOtNote,
  ]
    .filter(Boolean)
    .join(' • ');

  const updated: TimeRecord = {
    ...openRec,
    rawTimeOut: rawHHMM,
    timeOut: finalTimeOut,
    workingNow: false,
    savedWorkedHours: finalWorkedHours,
    savedLunchDeductedMins: snap.lunchDeductedMins,
    lateIn: openRec.lateIn || lateIn,
    earlyOut,
    comment: combinedComment,
  };

  store.records[idx] = updated;

  // Evaluate OT notifications (Before Overtime / After Overtime / Daily Total / Weekly Total)
  const usersById: Record<string, AppUser> = {};
  store.users
    .filter(u => u.companyId === companyId)
    .forEach(u => {
      usersById[u.id] = u;
    });
  const evalMap = evaluateRecordsWithOvertime(
    store.records.filter(r => r.companyId === companyId),
    company,
    usersById,
    undefined,
    {
      overtimeRules: otRules,
      ptoTypes: store.ptoTypes.filter(t => t.companyId === companyId),
      ptoAccrualRules: store.ptoAccrualRules.filter(a => a.companyId === companyId),
    }
  );
  const thisEval = evalMap.get(updated.id);

  dispatchNotificationInternal(
    store,
    companyId,
    'Clock OUT',
    user,
    `Clocked out at ${formatTimeDisplay(finalTimeOut, company.timeFormat)} (${finalWorkedHours.toFixed(2)} hrs)`
  );

  if (activeShift) {
    dispatchNotificationInternal(
      store,
      companyId,
      'Single Shift Clock OUT',
      user,
      `Clocked out of shift "${activeShift.name}" at ${formatTimeDisplay(finalTimeOut, company.timeFormat)} (${finalWorkedHours.toFixed(2)} hrs)`
    );
  }

  if (earlyOut) {
    const refEnd = activeShift?.stopTime || company.defaultShiftEnd;
    dispatchNotificationInternal(
      store,
      companyId,
      'Early OUT',
      user,
      `Early clock-out at ${formatTimeDisplay(finalTimeOut, company.timeFormat)} (Shift end: ${formatTimeDisplay(refEnd, company.timeFormat)})`
    );
  }

  // Daily Total & Weekly Total notifications
  const dayTotal = store.records
    .filter(
      r =>
        r.companyId === companyId &&
        r.userId === userId &&
        r.date === todayStr &&
        r.recordType === 'Work' &&
        !r.workingNow
    )
    .reduce((acc, r) => acc + (r.savedWorkedHours || 0), 0);

  dispatchNotificationInternal(
    store,
    companyId,
    'Daily Total',
    user,
    `Daily total on ${todayStr}: ${dayTotal.toFixed(2)} hrs`
  );

  const wkStart = getWeekStartDateStr(todayStr, company.weekStartDay);
  const wkEnd = addDaysISO(wkStart, 6);
  const weekTotal = store.records
    .filter(
      r =>
        r.companyId === companyId &&
        r.userId === userId &&
        r.date >= wkStart &&
        r.date <= wkEnd &&
        r.recordType === 'Work' &&
        !r.workingNow
    )
    .reduce((acc, r) => acc + (r.savedWorkedHours || 0), 0);

  dispatchNotificationInternal(
    store,
    companyId,
    'Weekly Total',
    user,
    `Weekly total (${wkStart} to ${wkEnd}): ${weekTotal.toFixed(2)} hrs`
  );

  if (userOtRule) {
    if (thisEval && (thisEval.otHours > 0 || thisEval.dtHours > 0)) {
      dispatchNotificationInternal(
        store,
        companyId,
        'After Overtime',
        user,
        `${user.fullName} accrued ${(thisEval.otHours + thisEval.dtHours).toFixed(2)} OT/DT hrs on ${todayStr} (Rule: ${userOtRule.name})`
      );
    } else if (
      userOtRule.type !== 'Day Only' &&
      weekTotal >= Math.max(0, userOtRule.thresholdHours - 2) &&
      weekTotal < userOtRule.thresholdHours
    ) {
      dispatchNotificationInternal(
        store,
        companyId,
        'Before Overtime',
        user,
        `${user.fullName} is at ${weekTotal.toFixed(2)} / ${userOtRule.thresholdHours} hrs (${(userOtRule.thresholdHours - weekTotal).toFixed(2)} hrs from Overtime)`
      );
    }
  }

  saveStore(store);
  return { ok: true, record: updated };
}

export function importWorkEntriesFromRows(
  companyId: string,
  rows: Array<{ name?: string; date?: string; in?: string; out?: string }>
): { importedCount: number; failedRows: Array<{ rowNumber: number; reason: string }> } {
  const store = loadStore();
  const company = store.companies.find(c => c.id === companyId);
  if (!company) {
    return { importedCount: 0, failedRows: [{ rowNumber: 1, reason: 'Company not found.' }] };
  }

  const activeUsers = store.users.filter(u => u.companyId === companyId && !u.archived);
  let importedCount = 0;
  const failedRows: Array<{ rowNumber: number; reason: string }> = [];

  const normalizeDate = (raw?: string): string | null => {
    if (!raw) return null;
    const s = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      const [y, m, d] = s.split('-').map(Number);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 2000) return s;
      return null;
    }
    const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (slash) {
      const mm = String(slash[1]).padStart(2, '0');
      const dd = String(slash[2]).padStart(2, '0');
      const yyyy = slash[3];
      return `${yyyy}-${mm}-${dd}`;
    }
    return null;
  };

  const normalizeTime = (raw?: string): string | null => {
    if (!raw) return null;
    const s = String(raw).trim();
    const ampmMatch = s.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (ampmMatch) {
      let h = parseInt(ampmMatch[1], 10);
      const m = parseInt(ampmMatch[2], 10);
      const mer = ampmMatch[3].toUpperCase();
      if (h < 1 || h > 12 || m < 0 || m > 59) return null;
      if (mer === 'PM' && h < 12) h += 12;
      if (mer === 'AM' && h === 12) h = 0;
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
    const match24 = s.match(/^(\d{1,2}):(\d{2})$/);
    if (match24) {
      const h = parseInt(match24[1], 10);
      const m = parseInt(match24[2], 10);
      if (h < 0 || h > 23 || m < 0 || m > 59) return null;
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
    return null;
  };

  rows.forEach((row, index) => {
    const rowNumber = index + 2;
    const empName = (row.name || '').trim();
    if (!empName) {
      failedRows.push({ rowNumber, reason: 'Missing employee Name.' });
      return;
    }

    const matchedUser = activeUsers.find(
      u =>
        u.fullName.toLowerCase() === empName.toLowerCase() ||
        u.username.toLowerCase() === empName.toLowerCase() ||
        u.firstName.toLowerCase() === empName.toLowerCase()
    );

    if (!matchedUser) {
      failedRows.push({
        rowNumber,
        reason: `Employee "${empName}" was not found in the active roster.`,
      });
      return;
    }

    if (matchedUser.status === 'Inactive') {
      failedRows.push({
        rowNumber,
        reason: `Employee "${empName}" is marked Inactive and cannot receive new work entries.`,
      });
      return;
    }

    const dateISO = normalizeDate(row.date);
    if (!dateISO) {
      failedRows.push({
        rowNumber,
        reason: `Invalid Date "${row.date || ''}". Expected YYYY-MM-DD or MM/DD/YYYY.`,
      });
      return;
    }

    if (isRecordEditLocked({ date: dateISO }, company)) {
      failedRows.push({
        rowNumber,
        reason: EDIT_LOCK_TOOLTIP,
      });
      return;
    }

    const timeIn = normalizeTime(row.in);
    if (!timeIn) {
      failedRows.push({
        rowNumber,
        reason: `Invalid Clock In time "${row.in || ''}". Expected HH:MM (e.g. 09:00 or 9:00 AM).`,
      });
      return;
    }

    const timeOut = normalizeTime(row.out);
    if (!timeOut) {
      failedRows.push({
        rowNumber,
        reason: `Invalid Clock Out time "${row.out || ''}". Expected HH:MM (e.g. 17:00 or 5:00 PM).`,
      });
      return;
    }

    const roundedIn = roundTimeHHMM(timeIn, company.roundingInDir, company.roundingInMins);
    const roundedOut = roundTimeHHMM(timeOut, company.roundingOutDir, company.roundingOutMins);
    const snap = computeWorkRecordSnapshot(
      roundedIn,
      roundedOut,
      '',
      '',
      false,
      company,
      matchedUser
    );
    const flags = detectShiftFlags(roundedIn, roundedOut, company);

    store.records.push({
      id: `rec_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 6)}`,
      companyId,
      userId: matchedUser.id,
      date: dateISO,
      recordType: 'Work',
      rawTimeIn: timeIn,
      rawTimeOut: timeOut,
      timeIn: roundedIn,
      timeOut: roundedOut,
      workingNow: false,
      savedWorkedHours: snap.workedHours,
      savedLunchDeductedMins: snap.lunchDeductedMins,
      lateIn: flags.lateIn,
      earlyOut: flags.earlyOut,
      comment: 'Imported via Excel/CSV',
      approvedByManager: false,
      approvedByEmployee: false,
      requestStatus: 'Approved',
      createdAt: new Date().toISOString(),
    });
    importedCount++;
  });

  if (importedCount > 0) {
    saveStore(store);
  }

  return { importedCount, failedRows };
}

// ============================================================================
// FAVORITE REPORTS
// ============================================================================

export function getFavoriteReports(companyId: string): string[] {
  try {
    const raw = localStorage.getItem(`${FAVORITE_REPORTS_KEY}_${companyId}`);
    return raw ? JSON.parse(raw) : ['Timecard Detail'];
  } catch {
    return ['Timecard Detail'];
  }
}

export function toggleFavoriteReport(companyId: string, reportId: string): string[] {
  const current = getFavoriteReports(companyId);
  const next = current.includes(reportId)
    ? current.filter(id => id !== reportId)
    : [...current, reportId];
  localStorage.setItem(`${FAVORITE_REPORTS_KEY}_${companyId}`, JSON.stringify(next));
  return next;
}
