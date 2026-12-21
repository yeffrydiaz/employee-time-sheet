import {
  createUserWithEmailAndPassword,
  deleteUser as firebaseDeleteAuthUser,
  EmailAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updatePassword,
  updateProfile,
  verifyBeforeUpdateEmail,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  applyAuthPersistence,
  auth,
  db,
  formatFirestoreError,
  getFriendlyFirebaseError,
  googleProvider,
  isFirebaseConfigured,
  OperationType,
} from '../firebase';
import type {
  AppUser,
  AuditLogEvent,
  CloudAccountStatus,
  Company,
  CompanyInvitation,
  Department,
  MigrationReport,
  NotificationLog,
  NotificationSettings,
  OvertimeRule,
  PtoAccrualRule,
  PtoCarryoverEntry,
  PtoRequest,
  PtoType,
  Role,
  Shift,
  ShiftScheduleEntry,
  SyncStatusState,
  TimeRecord,
  UserPermissions,
  WeeklyShiftPlan,
} from '../types/timeclock';
import {
  clearCloudRuntimeState,
  createDefaultNotificationSettings,
  createDefaultOvertimeRulesForCompany,
  createDefaultPtoTypesForCompany,
  createDefaultShiftsForCompany,
  getAdminPermissions,
  getCloudRuntimeStore,
  getDefaultPermissionsForRole,
  getTodayISO,
  registerCloudMutationObserver,
  setCloudRuntimeSession,
  setCloudRuntimeStore,
  type BackofficeStore,
  type LocalLegacyDataSummary,
} from './dataStore';
import { computeWorkRecordSnapshot, formatDateISO } from './calculations';

// ============================================================================
// TYPES & STATE MANAGEMENT
// ============================================================================

export type CloudAuthPhase =
  | 'initializing'
  | 'signed_out'
  | 'needs_setup'
  | 'pending_invite'
  | 'access_denied'
  | 'ready';

export interface CloudWorkspaceSummary {
  companyId: string;
  companyName: string;
  role: Role;
  status: CloudAccountStatus;
}

export interface CloudAuthState {
  phase: CloudAuthPhase;
  firebaseUser: FirebaseUser | null;
  activeCompanyId: string | null;
  activeCompany: Company | null;
  activeProfile: AppUser | null;
  memberships: CloudWorkspaceSummary[];
  pendingInvites: CompanyInvitation[];
  accessDeniedReason?: string;
  syncStatus: SyncStatusState;
  auditLogs: AuditLogEvent[];
  invitations: CompanyInvitation[];
}

const initialCloudState: CloudAuthState = {
  phase: isFirebaseConfigured ? 'initializing' : 'signed_out',
  firebaseUser: null,
  activeCompanyId: null,
  activeCompany: null,
  activeProfile: null,
  memberships: [],
  pendingInvites: [],
  syncStatus: { state: 'idle' },
  auditLogs: [],
  invitations: [],
};

let currentCloudState: CloudAuthState = { ...initialCloudState };
const stateListeners = new Set<(state: CloudAuthState) => void>();
let activeUnsubs: Unsubscribe[] = [];
let lastFailedSyncOp: (() => Promise<void>) | null = null;
let authListenerInitialized = false;

function emitCloudState(patch: Partial<CloudAuthState>) {
  currentCloudState = { ...currentCloudState, ...patch };
  stateListeners.forEach(fn => {
    try {
      fn(currentCloudState);
    } catch (e) {
      console.error('Cloud state listener error:', e);
    }
  });
}

export function getCloudAuthState(): CloudAuthState {
  return currentCloudState;
}

export function subscribeCloudAuthState(listener: (state: CloudAuthState) => void): () => void {
  stateListeners.add(listener);
  listener(currentCloudState);
  return () => {
    stateListeners.delete(listener);
  };
}

function setSyncStatus(status: SyncStatusState) {
  emitCloudState({ syncStatus: status });
}

export async function retryLastCloudSync(): Promise<void> {
  if (!lastFailedSyncOp) return;
  const op = lastFailedSyncOp;
  lastFailedSyncOp = null;
  await op();
}

// Track browser online/offline transitions
if (typeof window !== 'undefined') {
  window.addEventListener('offline', () => {
    if (currentCloudState.phase === 'ready') {
      setSyncStatus({
        state: 'offline',
        message: 'You are offline. Changes will fail or wait until connection resumes.',
      });
    }
  });
  window.addEventListener('online', () => {
    if (currentCloudState.phase === 'ready' && currentCloudState.syncStatus.state === 'offline') {
      setSyncStatus({
        state: 'saved',
        message: 'Back online',
        lastSyncedAt: new Date().toISOString(),
      });
    }
  });
}

// ============================================================================
// NORMALIZATION HELPERS (Zero Passwords, Deterministic Types)
// ============================================================================

function toIsoString(val: unknown, fallback = ''): string {
  if (!val) return fallback;
  if (typeof val === 'string') return val;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof (val as { toDate?: () => Date }).toDate === 'function') {
    try {
      return (val as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function roleToFirestore(role: Role): 'admin' | 'manager' | 'employee' {
  if (role === 'Admin') return 'admin';
  if (role === 'Manager') return 'manager';
  return 'employee';
}

function roleFromFirestore(role: unknown): Role {
  const s = String(role || '').toLowerCase();
  if (s === 'admin') return 'Admin';
  if (s === 'manager') return 'Manager';
  return 'Employee';
}

function deriveAccountStatus(u: AppUser): CloudAccountStatus {
  if (u.anonymized || u.accountStatus === 'removed') return 'removed';
  if (u.archived || u.accountStatus === 'archived') return 'archived';
  if (u.accountStatus === 'invited') return 'invited';
  if (u.status === 'Inactive' || u.accountStatus === 'disabled') return 'disabled';
  return 'active';
}

function sanitizeForFirestore<T extends Record<string, any>>(obj: T): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (
      k === 'password' ||
      k === 'passwordHash' ||
      k === 'resetToken' ||
      k === 'sessionToken' ||
      v === undefined
    ) {
      continue;
    }
    if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Timestamp) && !('_methodName' in v)) {
      out[k] = sanitizeForFirestore(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function generateSecureId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

function buildDefaultCompanyObject(params: {
  companyId: string;
  companyName: string;
  ownerUid: string;
  ownerEmail: string;
  timezone: string;
}): Company {
  const shortName =
    params.companyName
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 6)
      .toUpperCase() || 'COMP';

  const today = new Date();
  const sunday = new Date(today);
  sunday.setDate(today.getDate() - today.getDay());

  return {
    id: params.companyId,
    name: params.companyName.trim(),
    shortName,
    ownerUid: params.ownerUid,
    ownerEmail: params.ownerEmail.trim().toLowerCase(),
    companyStatus: 'active',
    weekStartDay: 0,
    payPeriodType: 'Bi-Weekly',
    payPeriodStartDate: formatDateISO(sunday),
    defaultTimezone: params.timezone || 'America/New_York',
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
    calculateDailyOvertime: false,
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
}

function companyToFirestoreDoc(company: Company, actorUid: string, isCreate: boolean) {
  const settings = sanitizeForFirestore({
    shortName: company.shortName,
    weekStartDay: company.weekStartDay,
    payPeriodType: company.payPeriodType,
    payPeriodStartDate: company.payPeriodStartDate,
    defaultTimezone: company.defaultTimezone,
    dateFormat: company.dateFormat,
    timeFormat: company.timeFormat,
    timeTotalsFormat: company.timeTotalsFormat,
    currencySymbol: company.currencySymbol,
    roundingInDir: company.roundingInDir,
    roundingInMins: company.roundingInMins,
    roundingOutDir: company.roundingOutDir,
    roundingOutMins: company.roundingOutMins,
    autoLunchMode: company.autoLunchMode,
    autoLunchMinutes: company.autoLunchMinutes,
    autoLunchAfterHours: company.autoLunchAfterHours,
    defaultShiftStart: company.defaultShiftStart,
    defaultShiftEnd: company.defaultShiftEnd,
    minLunchMinutes: company.minLunchMinutes,
    calculateOvertimeWeekly: company.calculateOvertimeWeekly !== false,
    calculateDailyOvertime: Boolean(company.calculateDailyOvertime),
    highlightPublicHolidays: company.highlightPublicHolidays !== false,
    holidayCountry: company.holidayCountry || 'US',
    approvalMode: company.approvalMode,
    blockClockInIfNotScheduled: Boolean(company.blockClockInIfNotScheduled),
    allowSelectShiftOnClockIn: Boolean(company.allowSelectShiftOnClockIn),
    allowRequestPtoMode: 'In All Conditions',
    editLockMode: company.editLockMode || 'Off',
    editLockFixedDate: company.editLockFixedDate || '',
    editLockDynamicDays: company.editLockDynamicDays ?? 90,
    latePenaltyEnabled: Boolean(company.latePenaltyEnabled),
    latePenaltyMinutes: company.latePenaltyMinutes ?? 15,
    minBreakMinutes: company.minBreakMinutes ?? 0,
    clockInOutGapMinutes: company.clockInOutGapMinutes ?? 0,
    forgotClockOutMode: company.forgotClockOutMode || 'Leave open',
    forcedGpsEnabled: Boolean(company.forcedGpsEnabled),
    cameraRequiredEnabled: Boolean(company.cameraRequiredEnabled),
    customFieldLabels: company.customFieldLabels || { A1: '', A2: '', A3: '', A4: '', A5: '' },
    employeeEditNoteEnabled: Boolean(company.employeeEditNoteEnabled),
    employeeEditNoteRetainDays: company.employeeEditNoteRetainDays ?? 45,
    requireNoteOnClockIn: Boolean(company.requireNoteOnClockIn),
  });

  const base: Record<string, any> = {
    id: company.id,
    name: company.name,
    shortName: company.shortName,
    ownerUid: company.ownerUid || actorUid,
    ownerEmail: company.ownerEmail || '',
    timezone: company.defaultTimezone || 'America/New_York',
    status: company.companyStatus || 'active',
    settings,
    updatedAt: serverTimestamp(),
    updatedBy: actorUid,
  };

  if (isCreate) {
    base.createdAt = serverTimestamp();
    base.createdBy = actorUid;
  }
  return base;
}

function companyFromFirestoreDoc(id: string, data: Record<string, any>): Company {
  const s = (data.settings || {}) as Partial<Company>;
  const defaults = buildDefaultCompanyObject({
    companyId: id,
    companyName: data.name || 'Company',
    ownerUid: data.ownerUid || '',
    ownerEmail: data.ownerEmail || '',
    timezone: data.timezone || s.defaultTimezone || 'America/New_York',
  });
  return {
    ...defaults,
    ...s,
    id,
    name: data.name || defaults.name,
    shortName: data.shortName || s.shortName || defaults.shortName,
    ownerUid: data.ownerUid || defaults.ownerUid,
    ownerEmail: data.ownerEmail || defaults.ownerEmail,
    defaultTimezone: data.timezone || s.defaultTimezone || defaults.defaultTimezone,
    companyStatus: data.status === 'pending_deletion' ? 'pending_deletion' : 'active',
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
    createdBy: data.createdBy || '',
    updatedBy: data.updatedBy || '',
  };
}

function userToFirestoreDoc(user: AppUser, actorUid: string, isCreate: boolean) {
  const accountStatus = deriveAccountStatus(user);
  const emailLower = (user.email || '').trim().toLowerCase();
  const payload: Record<string, any> = sanitizeForFirestore({
    uid: user.id,
    id: user.id,
    companyId: user.companyId,
    fullName: user.fullName || `${user.firstName} ${user.lastName}`.trim() || 'User',
    firstName: user.firstName || '',
    lastName: user.lastName || '',
    username: user.username || emailLower.split('@')[0] || user.id.slice(0, 8),
    email: user.email || '',
    emailLower,
    mobilePhone: user.mobilePhone || '',
    employeeNumber: user.employeeNumber || '',
    departmentId: user.departmentId || '',
    role: roleToFirestore(user.role),
    status: accountStatus,
    archived: Boolean(user.archived || accountStatus === 'archived' || accountStatus === 'removed'),
    anonymized: Boolean(user.anonymized),
    inviteId: user.inviteId || '',
    hireDate: user.hireDate || getTodayISO(),
    employmentType: user.employmentType || 'Full Time',
    rateType: user.rateType || 'Hourly',
    payRate: Number(user.payRate) || 0,
    timezone: user.timezone || 'Company default',
    autoLunchMode: user.autoLunchMode || 'Use company setting',
    autoLunchMinutes: Number(user.autoLunchMinutes ?? 30),
    autoLunchAfterHours: Number(user.autoLunchAfterHours ?? 6),
    permissions:
      user.role === 'Admin'
        ? getAdminPermissions()
        : user.permissions || getDefaultPermissionsForRole(user.role),
    overtimeRuleEnabled: user.overtimeRuleEnabled !== false,
    overtimeRuleId: user.overtimeRuleId || '',
    employeeSelfNotifications: user.employeeSelfNotifications !== false,
    customFields: user.customFields || {},
    updatedAt: serverTimestamp(),
    updatedBy: actorUid,
  });

  if (isCreate) {
    payload.createdAt = serverTimestamp();
    payload.createdBy = actorUid;
  } else if (user.createdAt) {
    payload.createdAt = user.createdAt;
  }
  return payload;
}

function userFromFirestoreDoc(id: string, data: Record<string, any>): AppUser {
  const role = roleFromFirestore(data.role);
  const accountStatus = (String(data.status || 'active').toLowerCase() as CloudAccountStatus) || 'active';
  const archived = Boolean(data.archived || accountStatus === 'archived' || accountStatus === 'removed');
  const status = accountStatus === 'active' && !archived ? 'Active' : 'Inactive';
  const fullName =
    data.fullName || `${data.firstName || ''} ${data.lastName || ''}`.trim() || data.email || 'User';
  const nameParts = fullName.split(' ');
  return {
    id: data.uid || id,
    companyId: data.companyId || '',
    firstName: data.firstName || nameParts[0] || '',
    lastName: data.lastName ?? nameParts.slice(1).join(' '),
    fullName,
    username: data.username || (data.email ? String(data.email).split('@')[0] : id.slice(0, 8)),
    employeeNumber: data.employeeNumber || '',
    email: data.email || '',
    mobilePhone: data.mobilePhone || '',
    departmentId: data.departmentId || '',
    role,
    status,
    accountStatus,
    archived,
    anonymized: Boolean(data.anonymized),
    inviteId: data.inviteId || undefined,
    hireDate: data.hireDate || getTodayISO(),
    employmentType: data.employmentType === 'Part Time' ? 'Part Time' : 'Full Time',
    rateType: data.rateType === 'Salary' ? 'Salary' : 'Hourly',
    payRate: Number(data.payRate) || 0,
    timezone: data.timezone || 'Company default',
    autoLunchMode: data.autoLunchMode || 'Use company setting',
    autoLunchMinutes: Number(data.autoLunchMinutes ?? 30),
    autoLunchAfterHours: Number(data.autoLunchAfterHours ?? 6),
    permissions:
      role === 'Admin'
        ? getAdminPermissions()
        : {
            ...getDefaultPermissionsForRole(role),
            ...(data.permissions || {}),
          },
    overtimeRuleEnabled: data.overtimeRuleEnabled !== false,
    overtimeRuleId: data.overtimeRuleId || '',
    employeeSelfNotifications: data.employeeSelfNotifications !== false,
    customFields: data.customFields || {},
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
    createdBy: data.createdBy || '',
    updatedBy: data.updatedBy || '',
    lastLoginAt: toIsoString(data.lastLoginAt),
  };
}

function invitationFromDoc(id: string, data: Record<string, any>): CompanyInvitation {
  const role = roleFromFirestore(data.role);
  return {
    id,
    companyId: data.companyId || '',
    companyName: data.companyName || 'Workspace',
    email: data.email || '',
    emailLower: data.emailLower || (data.email || '').toLowerCase(),
    fullName: data.fullName || '',
    firstName: data.firstName || '',
    lastName: data.lastName || '',
    username: data.username || '',
    employeeNumber: data.employeeNumber || '',
    role,
    departmentId: data.departmentId || '',
    employmentType: data.employmentType === 'Part Time' ? 'Part Time' : 'Full Time',
    rateType: data.rateType === 'Salary' ? 'Salary' : 'Hourly',
    payRate: Number(data.payRate) || 0,
    permissions:
      role === 'Admin'
        ? getAdminPermissions()
        : { ...getDefaultPermissionsForRole(role), ...(data.permissions || {}) },
    status: data.status === 'accepted' || data.status === 'revoked' ? data.status : 'pending',
    invitedBy: data.invitedBy || '',
    acceptedByUid: data.acceptedByUid || undefined,
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

// ============================================================================
// AUDIT LOGGING HELPER
// ============================================================================

export async function appendAuditLog(params: {
  companyId: string;
  actorUid: string;
  actorName: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
}): Promise<void> {
  const eventId = generateSecureId('audit');
  const ref = doc(db, 'companies', params.companyId, 'auditLog', eventId);
  try {
    await setDoc(ref, {
      id: eventId,
      companyId: params.companyId,
      actorUid: params.actorUid,
      actorName: params.actorName || 'User',
      actorEmail: params.actorEmail || '',
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId || '',
      summary: params.summary.slice(0, 500),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Audit log write failed:', formatFirestoreError(err, OperationType.CREATE, ref.path));
  }
}

// ============================================================================
// REALTIME WORKSPACE SUBSCRIPTIONS & DIFF SYNC ENGINE
// ============================================================================

function teardownWorkspaceListeners() {
  activeUnsubs.forEach(unsub => {
    try {
      unsub();
    } catch {}
  });
  activeUnsubs = [];
  registerCloudMutationObserver(null);
}

function buildEmptyCloudStore(company: Company, profile: AppUser): BackofficeStore {
  return {
    companies: [company],
    departments: [],
    users: [profile],
    records: [],
    shifts: createDefaultShiftsForCompany(company.id),
    shiftSchedules: [],
    weeklyShiftPlans: [],
    overtimeRules: createDefaultOvertimeRulesForCompany(company.id, company.calculateOvertimeWeekly !== false),
    ptoTypes: createDefaultPtoTypesForCompany(company.id),
    ptoAccrualRules: [],
    ptoCarryovers: [],
    ptoRequests: [],
    notificationSettings: {
      [company.id]: createDefaultNotificationSettings(company.id),
    },
    notificationLogs: [],
    lastCreatedUserIdByCompany: {},
  };
}

function updateRuntimeSlice(mutator: (draft: BackofficeStore) => BackofficeStore) {
  const current = getCloudRuntimeStore();
  if (!current) return;
  const updated = mutator(current);
  setCloudRuntimeStore(updated);
}

async function persistDiffBatchToFirestore(
  companyId: string,
  actor: AppUser,
  prev: BackofficeStore,
  next: BackofficeStore
): Promise<void> {
  setSyncStatus({ state: 'saving', message: 'Saving to cloud...' });

  const execute = async () => {
    const batch = writeBatch(db);
    let opCount = 0;

    // 1. Company settings change
    const prevComp = prev.companies.find(c => c.id === companyId);
    const nextComp = next.companies.find(c => c.id === companyId);
    if (nextComp && JSON.stringify(prevComp) !== JSON.stringify(nextComp)) {
      if (actor.role === 'Admin') {
        const compRef = doc(db, 'companies', companyId);
        batch.set(compRef, companyToFirestoreDoc(nextComp, actor.id, false), { merge: true });
        opCount++;
        const auditId = generateSecureId('audit');
        batch.set(doc(db, 'companies', companyId, 'auditLog', auditId), {
          id: auditId,
          companyId,
          actorUid: actor.id,
          actorName: actor.fullName,
          actorEmail: actor.email,
          action: 'company_settings_updated',
          targetType: 'company',
          targetId: companyId,
          summary: `Updated company settings for ${nextComp.name}.`,
          createdAt: serverTimestamp(),
        });
        opCount++;
      }
    }

    // 2. Users diff
    const prevUsersMap = new Map(prev.users.filter(u => u.companyId === companyId).map(u => [u.id, u]));
    const nextUsersMap = new Map(next.users.filter(u => u.companyId === companyId).map(u => [u.id, u]));

    for (const [uid, nextU] of nextUsersMap.entries()) {
      const prevU = prevUsersMap.get(uid);
      if (!prevU || JSON.stringify(prevU) !== JSON.stringify(nextU)) {
        const ref = doc(db, 'companies', companyId, 'users', uid);
        batch.set(ref, userToFirestoreDoc(nextU, actor.id, !prevU), { merge: true });
        opCount++;

        if (
          prevU &&
          (prevU.role !== nextU.role ||
            prevU.status !== nextU.status ||
            prevU.archived !== nextU.archived ||
            JSON.stringify(prevU.permissions) !== JSON.stringify(nextU.permissions))
        ) {
          const auditId = generateSecureId('audit');
          batch.set(doc(db, 'companies', companyId, 'auditLog', auditId), {
            id: auditId,
            companyId,
            actorUid: actor.id,
            actorName: actor.fullName,
            actorEmail: actor.email,
            action: 'user_updated',
            targetType: 'user',
            targetId: uid,
            summary: `Updated ${nextU.fullName}: role=${nextU.role}, status=${deriveAccountStatus(nextU)}.`,
            createdAt: serverTimestamp(),
          });
          opCount++;
        }
      }
    }
    for (const [uid] of prevUsersMap.entries()) {
      if (!nextUsersMap.has(uid)) {
        batch.delete(doc(db, 'companies', companyId, 'users', uid));
        opCount++;
      }
    }

    // 3. Departments diff
    const prevDepts = new Map(prev.departments.filter(d => d.companyId === companyId).map(d => [d.id, d]));
    const nextDepts = new Map(next.departments.filter(d => d.companyId === companyId).map(d => [d.id, d]));
    for (const [id, d] of nextDepts.entries()) {
      if (!prevDepts.has(id) || JSON.stringify(prevDepts.get(id)) !== JSON.stringify(d)) {
        batch.set(
          doc(db, 'companies', companyId, 'departments', id),
          sanitizeForFirestore({
            ...d,
            companyId,
            createdAt: prevDepts.has(id) ? (d as any).createdAt || serverTimestamp() : serverTimestamp(),
            createdBy: prevDepts.has(id) ? (d as any).createdBy || actor.id : actor.id,
            updatedAt: serverTimestamp(),
            updatedBy: actor.id,
          }),
          { merge: true }
        );
        opCount++;
      }
    }
    for (const [id] of prevDepts.entries()) {
      if (!nextDepts.has(id)) {
        batch.delete(doc(db, 'companies', companyId, 'departments', id));
        opCount++;
      }
    }

    // 4. Time Entries diff (+ automatic approval records)
    const prevRecs = new Map(prev.records.filter(r => r.companyId === companyId).map(r => [r.id, r]));
    const nextRecs = new Map(next.records.filter(r => r.companyId === companyId).map(r => [r.id, r]));
    for (const [id, r] of nextRecs.entries()) {
      const old = prevRecs.get(id);
      if (!old || JSON.stringify(old) !== JSON.stringify(r)) {
        batch.set(
          doc(db, 'companies', companyId, 'timeEntries', id),
          sanitizeForFirestore({
            ...r,
            companyId,
            createdAt: old?.createdAt || r.createdAt || new Date().toISOString(),
            createdBy: (old as any)?.createdBy || actor.id,
            updatedAt: serverTimestamp(),
            updatedBy: actor.id,
          }),
          { merge: true }
        );
        opCount++;

        // Record immutable approval decision entry when approval flags change
        if (
          old &&
          (old.approvedByManager !== r.approvedByManager ||
            old.approvedByEmployee !== r.approvedByEmployee ||
            old.requestStatus !== r.requestStatus)
        ) {
          const approvalId = generateSecureId('appr');
          let action = 'approval_updated';
          if (old.approvedByManager !== r.approvedByManager) {
            action = r.approvedByManager ? 'manager_approve' : 'manager_unapprove';
          } else if (old.approvedByEmployee !== r.approvedByEmployee) {
            action = r.approvedByEmployee ? 'employee_approve' : 'employee_unapprove';
          } else if (old.requestStatus !== r.requestStatus) {
            action = r.requestStatus === 'Denied' ? 'request_deny' : 'request_approve';
          }
          batch.set(doc(db, 'companies', companyId, 'approvals', approvalId), {
            id: approvalId,
            companyId,
            entryId: r.id,
            userId: r.userId,
            actorUid: actor.id,
            actorRole: roleToFirestore(actor.role),
            action,
            note: r.comment || '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            createdBy: actor.id,
            updatedBy: actor.id,
          });
          opCount++;
        }
      }
    }
    for (const [id] of prevRecs.entries()) {
      if (!nextRecs.has(id)) {
        batch.delete(doc(db, 'companies', companyId, 'timeEntries', id));
        opCount++;
      }
    }

    // 5. Notifications log diff (append new logs)
    const prevNotifIds = new Set(prev.notificationLogs.filter(n => n.companyId === companyId).map(n => n.id));
    for (const n of next.notificationLogs.filter(x => x.companyId === companyId)) {
      if (!prevNotifIds.has(n.id)) {
        batch.set(
          doc(db, 'companies', companyId, 'notifications', n.id),
          sanitizeForFirestore({
            ...n,
            companyId,
            recipients: Array.isArray(n.recipients) ? n.recipients.slice(0, 50) : [],
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
            createdBy: actor.id,
            updatedBy: actor.id,
          })
        );
        opCount++;
      }
    }

    // 6. PTO Requests diff
    const prevPto = new Map(prev.ptoRequests.filter(p => p.companyId === companyId).map(p => [p.id, p]));
    const nextPto = new Map(next.ptoRequests.filter(p => p.companyId === companyId).map(p => [p.id, p]));
    for (const [id, req] of nextPto.entries()) {
      if (!prevPto.has(id) || JSON.stringify(prevPto.get(id)) !== JSON.stringify(req)) {
        batch.set(
          doc(db, 'companies', companyId, 'ptoRequests', id),
          sanitizeForFirestore({
            ...req,
            companyId,
            updatedAt: serverTimestamp(),
            updatedBy: actor.id,
          }),
          { merge: true }
        );
        opCount++;
      }
    }

    // 7. WorkspaceConfig slices (Admin/Manager only)
    if (actor.role === 'Admin' || actor.role === 'Manager') {
      const configSlices: Array<{ id: string; prevVal: unknown; nextVal: unknown }> = [
        {
          id: 'shifts',
          prevVal: prev.shifts.filter(x => x.companyId === companyId),
          nextVal: next.shifts.filter(x => x.companyId === companyId),
        },
        {
          id: 'shiftSchedules',
          prevVal: prev.shiftSchedules.filter(x => x.companyId === companyId),
          nextVal: next.shiftSchedules.filter(x => x.companyId === companyId),
        },
        {
          id: 'weeklyShiftPlans',
          prevVal: prev.weeklyShiftPlans.filter(x => x.companyId === companyId),
          nextVal: next.weeklyShiftPlans.filter(x => x.companyId === companyId),
        },
        {
          id: 'overtimeRules',
          prevVal: prev.overtimeRules.filter(x => x.companyId === companyId),
          nextVal: next.overtimeRules.filter(x => x.companyId === companyId),
        },
        {
          id: 'ptoTypes',
          prevVal: prev.ptoTypes.filter(x => x.companyId === companyId),
          nextVal: next.ptoTypes.filter(x => x.companyId === companyId),
        },
        {
          id: 'ptoAccrualRules',
          prevVal: prev.ptoAccrualRules.filter(x => x.companyId === companyId),
          nextVal: next.ptoAccrualRules.filter(x => x.companyId === companyId),
        },
        {
          id: 'ptoCarryovers',
          prevVal: prev.ptoCarryovers.filter(x => x.companyId === companyId),
          nextVal: next.ptoCarryovers.filter(x => x.companyId === companyId),
        },
        {
          id: 'notificationSettings',
          prevVal: prev.notificationSettings[companyId],
          nextVal: next.notificationSettings[companyId],
        },
      ];

      for (const slice of configSlices) {
        const prevJson = JSON.stringify(slice.prevVal ?? null);
        const nextJson = JSON.stringify(slice.nextVal ?? null);
        if (prevJson !== nextJson && nextJson.length <= 850000) {
          batch.set(doc(db, 'companies', companyId, 'workspaceConfig', slice.id), {
            id: slice.id,
            companyId,
            payload: nextJson,
            updatedAt: serverTimestamp(),
            updatedBy: actor.id,
          });
          opCount++;
        }
      }
    }

    if (opCount === 0) {
      setSyncStatus({ state: 'saved', lastSyncedAt: new Date().toISOString() });
      return;
    }

    try {
      await batch.commit();
      lastFailedSyncOp = null;
      setSyncStatus({
        state: 'saved',
        message: 'Saved to cloud',
        lastSyncedAt: new Date().toISOString(),
      });
    } catch (err) {
      const info = formatFirestoreError(err, OperationType.WRITE, `companies/${companyId}`);
      console.error('Cloud write rejected, rolling back local optimistic state:', JSON.stringify(info));
      // Roll back in-memory state so a failed write is NEVER shown as saved
      setCloudRuntimeStore(prev);
      lastFailedSyncOp = async () => {
        setCloudRuntimeStore(next);
        await persistDiffBatchToFirestore(companyId, actor, prev, next);
      };
      setSyncStatus({
        state: 'error',
        message: getFriendlyFirebaseError(err, 'Failed to save changes to cloud. Please retry.'),
        retryable: true,
      });
    }
  };

  await execute();
}

function startWorkspaceSubscriptions(company: Company, profile: AppUser, fbUser: FirebaseUser) {
  teardownWorkspaceListeners();

  const companyId = company.id;
  const uid = profile.id;
  const isPrivileged = profile.role === 'Admin' || profile.role === 'Manager';

  const initialStore = buildEmptyCloudStore(company, profile);
  setCloudRuntimeStore(initialStore, true);
  setCloudRuntimeSession({ userId: uid, companyId, mode: 'cloud' });

  // Register mutation bridge for existing dataStore operations
  registerCloudMutationObserver((prev, next) => {
    const latestProfile =
      currentCloudState.activeProfile ||
      next.users.find(u => u.id === uid) ||
      profile;
    void persistDiffBatchToFirestore(companyId, latestProfile, prev, next);
  });

  setSyncStatus({ state: 'loading', message: 'Syncing workspace...' });

  const handleListenerError = (path: string) => (err: Error) => {
    const info = formatFirestoreError(err, OperationType.LIST, path);
    console.error('Firestore listener error:', JSON.stringify(info));
    setSyncStatus({
      state: 'error',
      message: getFriendlyFirebaseError(err, 'Sync interrupted by permissions or network error.'),
      retryable: false,
    });
  };

  // 1. Company document listener
  activeUnsubs.push(
    onSnapshot(
      doc(db, 'companies', companyId),
      snap => {
        if (!snap.exists()) {
          // Company was deleted! Immediately revoke session.
          teardownWorkspaceListeners();
          clearCloudRuntimeState();
          emitCloudState({
            phase: 'needs_setup',
            activeCompanyId: null,
            activeCompany: null,
            activeProfile: null,
            syncStatus: { state: 'idle' },
          });
          return;
        }
        const comp = companyFromFirestoreDoc(snap.id, snap.data());
        updateRuntimeSlice(draft => ({ ...draft, companies: [comp] }));
        emitCloudState({ activeCompany: comp });
      },
      handleListenerError(`companies/${companyId}`)
    )
  );

  // 2. Own profile listener (ALWAYS active — enforces instant revocation if disabled/archived/removed)
  activeUnsubs.push(
    onSnapshot(
      doc(db, 'companies', companyId, 'users', uid),
      snap => {
        if (!snap.exists()) {
          teardownWorkspaceListeners();
          clearCloudRuntimeState();
          emitCloudState({
            phase: 'access_denied',
            activeCompany: null,
            activeProfile: null,
            accessDeniedReason:
              'Your account profile has been removed from this workspace. Contact your administrator if you believe this is a mistake.',
          });
          return;
        }
        const freshProfile = userFromFirestoreDoc(snap.id, snap.data());
        const acctStatus = deriveAccountStatus(freshProfile);
        if (acctStatus !== 'active') {
          teardownWorkspaceListeners();
          clearCloudRuntimeState();
          emitCloudState({
            phase: 'access_denied',
            activeProfile: freshProfile,
            accessDeniedReason:
              acctStatus === 'disabled'
                ? 'Your account has been disabled by an administrator.'
                : acctStatus === 'archived'
                ? 'Your account has been archived by an administrator.'
                : 'Your access to this workspace has been revoked.',
          });
          return;
        }

        const roleChanged =
          currentCloudState.activeProfile &&
          currentCloudState.activeProfile.role !== freshProfile.role;

        updateRuntimeSlice(draft => {
          const exists = draft.users.some(u => u.id === freshProfile.id);
          return {
            ...draft,
            users: exists
              ? draft.users.map(u => (u.id === freshProfile.id ? freshProfile : u))
              : [freshProfile, ...draft.users],
          };
        });
        emitCloudState({ activeProfile: freshProfile, phase: 'ready' });

        if (roleChanged) {
          // Re-subscribe collections if role escalated/changed
          startWorkspaceSubscriptions(currentCloudState.activeCompany || company, freshProfile, fbUser);
        }
      },
      handleListenerError(`companies/${companyId}/users/${uid}`)
    )
  );

  // 3. Full users roster (Admin / Manager only — Employees never read peer profiles)
  if (isPrivileged) {
    activeUnsubs.push(
      onSnapshot(
        query(collection(db, 'companies', companyId, 'users'), limit(500)),
        snap => {
          const list = snap.docs
            .map(d => userFromFirestoreDoc(d.id, d.data()))
            .filter(u => u.accountStatus !== 'removed' || u.anonymized);
          updateRuntimeSlice(draft => ({ ...draft, users: list }));
          setSyncStatus({ state: 'saved', lastSyncedAt: new Date().toISOString() });
        },
        handleListenerError(`companies/${companyId}/users`)
      )
    );
  }

  // 4. Departments (non-PII company structure)
  activeUnsubs.push(
    onSnapshot(
      query(collection(db, 'companies', companyId, 'departments'), limit(200)),
      snap => {
        const depts: Department[] = snap.docs.map(d => {
          const data = d.data();
          return {
            id: d.id,
            companyId,
            name: data.name || 'Department',
            code: data.code || '',
            managerIds: Array.isArray(data.managerIds) ? data.managerIds : [],
            trackDepartmentHours: Boolean(data.trackDepartmentHours),
          };
        });
        updateRuntimeSlice(draft => ({ ...draft, departments: depts }));
      },
      handleListenerError(`companies/${companyId}/departments`)
    )
  );

  // 5. Time Entries (Scoped strictly by RBAC: Admin/Manager -> company; Employee -> own userId)
  const entriesQuery = isPrivileged
    ? query(collection(db, 'companies', companyId, 'timeEntries'), limit(1000))
    : query(
        collection(db, 'companies', companyId, 'timeEntries'),
        where('userId', '==', uid),
        limit(500)
      );

  activeUnsubs.push(
    onSnapshot(
      entriesQuery,
      snap => {
        const entries: TimeRecord[] = snap.docs.map(d => {
          const data = d.data();
          return {
            ...(data as TimeRecord),
            id: d.id,
            companyId,
            createdAt: toIsoString(data.createdAt, new Date().toISOString()),
          };
        });
        updateRuntimeSlice(draft => ({ ...draft, records: entries }));
        setSyncStatus({ state: 'saved', lastSyncedAt: new Date().toISOString() });
      },
      handleListenerError(`companies/${companyId}/timeEntries`)
    )
  );

  // 6. Notifications
  const notifQuery = isPrivileged
    ? query(collection(db, 'companies', companyId, 'notifications'), limit(250))
    : query(
        collection(db, 'companies', companyId, 'notifications'),
        where('userId', '==', uid),
        limit(100)
      );

  activeUnsubs.push(
    onSnapshot(
      notifQuery,
      snap => {
        const logs: NotificationLog[] = snap.docs
          .map(d => {
            const data = d.data();
            return {
              id: d.id,
              companyId,
              timestamp: data.timestamp || toIsoString(data.createdAt, new Date().toISOString()),
              event: data.event || '',
              employeeName: data.employeeName || '',
              userId: data.userId || '',
              recipients: Array.isArray(data.recipients) ? data.recipients : [],
              details: data.details || '',
            };
          })
          .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
        updateRuntimeSlice(draft => ({ ...draft, notificationLogs: logs }));
      },
      handleListenerError(`companies/${companyId}/notifications`)
    )
  );

  // 7. PTO Requests
  const ptoQuery = isPrivileged
    ? query(collection(db, 'companies', companyId, 'ptoRequests'), limit(300))
    : query(
        collection(db, 'companies', companyId, 'ptoRequests'),
        where('userId', '==', uid),
        limit(150)
      );

  activeUnsubs.push(
    onSnapshot(
      ptoQuery,
      snap => {
        const reqs: PtoRequest[] = snap.docs.map(d => {
          const data = d.data();
          return {
            ...(data as PtoRequest),
            id: d.id,
            companyId,
            createdAt: toIsoString(data.createdAt, new Date().toISOString()),
          };
        });
        updateRuntimeSlice(draft => ({ ...draft, ptoRequests: reqs }));
      },
      handleListenerError(`companies/${companyId}/ptoRequests`)
    )
  );

  // 8. WorkspaceConfig docs (shifts, overtimeRules, ptoTypes, notificationSettings, etc.)
  activeUnsubs.push(
    onSnapshot(
      collection(db, 'companies', companyId, 'workspaceConfig'),
      snap => {
        updateRuntimeSlice(draft => {
          const next = { ...draft };
          snap.docs.forEach(d => {
            try {
              const payload = d.data().payload ? JSON.parse(d.data().payload) : null;
              if (!payload) return;
              if (d.id === 'shifts' && Array.isArray(payload)) next.shifts = payload as Shift[];
              else if (d.id === 'shiftSchedules' && Array.isArray(payload))
                next.shiftSchedules = payload as ShiftScheduleEntry[];
              else if (d.id === 'weeklyShiftPlans' && Array.isArray(payload))
                next.weeklyShiftPlans = payload as WeeklyShiftPlan[];
              else if (d.id === 'overtimeRules' && Array.isArray(payload) && payload.length > 0)
                next.overtimeRules = payload as OvertimeRule[];
              else if (d.id === 'ptoTypes' && Array.isArray(payload) && payload.length > 0)
                next.ptoTypes = payload as PtoType[];
              else if (d.id === 'ptoAccrualRules' && Array.isArray(payload))
                next.ptoAccrualRules = payload as PtoAccrualRule[];
              else if (d.id === 'ptoCarryovers' && Array.isArray(payload))
                next.ptoCarryovers = payload as PtoCarryoverEntry[];
              else if (d.id === 'notificationSettings' && typeof payload === 'object') {
                next.notificationSettings = {
                  ...next.notificationSettings,
                  [companyId]: payload as NotificationSettings,
                };
              }
            } catch {}
          });
          return next;
        });
      },
      handleListenerError(`companies/${companyId}/workspaceConfig`)
    )
  );

  // 9. Admin/Manager-only: Audit Log & Invitations realtime feeds
  if (isPrivileged) {
    activeUnsubs.push(
      onSnapshot(
        query(
          collection(db, 'companies', companyId, 'auditLog'),
          orderBy('createdAt', 'desc'),
          limit(200)
        ),
        snap => {
          const events: AuditLogEvent[] = snap.docs.map(d => {
            const data = d.data();
            return {
              id: d.id,
              companyId,
              actorUid: data.actorUid || '',
              actorName: data.actorName || 'User',
              actorEmail: data.actorEmail || '',
              action: data.action || '',
              targetType: data.targetType || '',
              targetId: data.targetId || '',
              summary: data.summary || '',
              createdAt: toIsoString(data.createdAt, new Date().toISOString()),
            };
          });
          emitCloudState({ auditLogs: events });
        },
        handleListenerError(`companies/${companyId}/auditLog`)
      )
    );

    activeUnsubs.push(
      onSnapshot(
        query(collection(db, 'companies', companyId, 'invitations'), limit(200)),
        snap => {
          const invites = snap.docs
            .map(d => invitationFromDoc(d.id, d.data()))
            .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
          emitCloudState({ invitations: invites });
        },
        handleListenerError(`companies/${companyId}/invitations`)
      )
    );
  } else {
    emitCloudState({ auditLogs: [], invitations: [] });
  }
}

// ============================================================================
// AUTH BOOTSTRAP & SESSION RESOLUTION
// ============================================================================

export async function lookupPendingInvitesForEmail(email: string): Promise<CompanyInvitation[]> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !isFirebaseConfigured) return [];
  try {
    const q = query(
      collection(db, 'pendingInvites'),
      where('emailLower', '==', cleanEmail),
      where('status', '==', 'pending'),
      limit(20)
    );
    const snap = await getDocs(q);
    return snap.docs.map(d => invitationFromDoc(d.id, d.data()));
  } catch (err) {
    console.warn('Pending invite lookup error:', err);
    return [];
  }
}

export async function getInvitationById(
  companyId: string,
  inviteId: string
): Promise<CompanyInvitation | null> {
  if (!companyId || !inviteId) return null;
  try {
    const snap = await getDoc(doc(db, 'companies', companyId, 'invitations', inviteId));
    if (!snap.exists()) return null;
    return invitationFromDoc(snap.id, snap.data());
  } catch {
    return null;
  }
}

async function resolveAuthenticatedUserWorkspace(
  fbUser: FirebaseUser,
  preferredCompanyId?: string
): Promise<void> {
  emitCloudState({
    firebaseUser: fbUser,
    syncStatus: { state: 'loading', message: 'Loading your account...' },
  });

  try {
    // 1. Load userCompanies/{uid}
    const indexSnap = await getDoc(doc(db, 'userCompanies', fbUser.uid));
    const indexData = indexSnap.exists() ? indexSnap.data() : null;
    const companyIds: string[] = Array.isArray(indexData?.companyIds)
      ? Array.from(new Set(indexData.companyIds.filter((x: unknown) => typeof x === 'string' && x)))
      : [];

    const memberships: CloudWorkspaceSummary[] = [];
    let selectedCompany: Company | null = null;
    let selectedProfile: AppUser | null = null;
    let blockedReason: string | undefined;

    const targetDefaultId = preferredCompanyId || indexData?.defaultCompanyId || companyIds[0] || '';

    for (const cid of companyIds) {
      try {
        const [compSnap, profSnap] = await Promise.all([
          getDoc(doc(db, 'companies', cid)),
          getDoc(doc(db, 'companies', cid, 'users', fbUser.uid)),
        ]);
        if (!compSnap.exists() || !profSnap.exists()) continue;
        const comp = companyFromFirestoreDoc(compSnap.id, compSnap.data());
        const prof = userFromFirestoreDoc(profSnap.id, profSnap.data());
        const acctStatus = deriveAccountStatus(prof);

        memberships.push({
          companyId: comp.id,
          companyName: comp.name,
          role: prof.role,
          status: acctStatus,
        });

        if (acctStatus === 'active') {
          if (!selectedCompany || comp.id === targetDefaultId) {
            selectedCompany = comp;
            selectedProfile = prof;
          }
        } else if (comp.id === targetDefaultId || !blockedReason) {
          blockedReason =
            acctStatus === 'disabled'
              ? `Your account in ${comp.name} has been disabled by an administrator.`
              : acctStatus === 'archived'
              ? `Your account in ${comp.name} has been archived by an administrator.`
              : `Your access to ${comp.name} has been revoked.`;
        }
      } catch (e) {
        console.warn(`Skipping inaccessible company ${cid}:`, e);
      }
    }

    // 2. Active company found -> record lastLoginAt & start realtime listeners
    if (selectedCompany && selectedProfile) {
      try {
        await updateDoc(doc(db, 'companies', selectedCompany.id, 'users', fbUser.uid), {
          lastLoginAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          updatedBy: fbUser.uid,
        });
      } catch {
        // Non-blocking if offline
      }

      emitCloudState({
        phase: 'ready',
        firebaseUser: fbUser,
        activeCompanyId: selectedCompany.id,
        activeCompany: selectedCompany,
        activeProfile: selectedProfile,
        memberships,
        pendingInvites: [],
        accessDeniedReason: undefined,
      });

      startWorkspaceSubscriptions(selectedCompany, selectedProfile, fbUser);
      return;
    }

    // 3. No active company — check pending invitations for this email
    const pendingInvites = fbUser.email
      ? await lookupPendingInvitesForEmail(fbUser.email)
      : [];

    if (pendingInvites.length > 0) {
      teardownWorkspaceListeners();
      clearCloudRuntimeState();
      emitCloudState({
        phase: 'pending_invite',
        firebaseUser: fbUser,
        activeCompanyId: null,
        activeCompany: null,
        activeProfile: null,
        memberships,
        pendingInvites,
        syncStatus: { state: 'idle' },
      });
      return;
    }

    // 4. User had membership(s) but all are disabled/archived/removed
    if (memberships.length > 0 && blockedReason) {
      teardownWorkspaceListeners();
      clearCloudRuntimeState();
      emitCloudState({
        phase: 'access_denied',
        firebaseUser: fbUser,
        activeCompanyId: null,
        activeCompany: null,
        activeProfile: null,
        memberships,
        pendingInvites: [],
        accessDeniedReason: blockedReason,
        syncStatus: { state: 'idle' },
      });
      return;
    }

    // 5. Authenticated user with no company profile yet -> Finish Setup recovery flow
    teardownWorkspaceListeners();
    clearCloudRuntimeState();
    emitCloudState({
      phase: 'needs_setup',
      firebaseUser: fbUser,
      activeCompanyId: null,
      activeCompany: null,
      activeProfile: null,
      memberships: [],
      pendingInvites: [],
      syncStatus: { state: 'idle' },
    });
  } catch (err) {
    console.error('Failed to resolve workspace:', err);
    emitCloudState({
      phase: 'needs_setup',
      firebaseUser: fbUser,
      syncStatus: {
        state: 'error',
        message: getFriendlyFirebaseError(err, 'Could not load your workspace from cloud.'),
        retryable: true,
      },
    });
  }
}

export function initCloudAuthListener(): void {
  if (authListenerInitialized || !isFirebaseConfigured) return;
  authListenerInitialized = true;

  onAuthStateChanged(auth, fbUser => {
    if (!fbUser) {
      teardownWorkspaceListeners();
      clearCloudRuntimeState();
      emitCloudState({
        phase: 'signed_out',
        firebaseUser: null,
        activeCompanyId: null,
        activeCompany: null,
        activeProfile: null,
        memberships: [],
        pendingInvites: [],
        accessDeniedReason: undefined,
        auditLogs: [],
        invitations: [],
        syncStatus: { state: 'idle' },
      });
      return;
    }
    void resolveAuthenticatedUserWorkspace(fbUser);
  });
}

// ============================================================================
// OWNER SIGNUP, LOGIN, GOOGLE SIGN-IN, PASSWORD RESET, LOGOUT
// ============================================================================

export function validatePasswordStrength(password: string): string | null {
  if (!password || password.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Password must include at least one letter and one number.';
  }
  return null;
}

async function createCompanyWorkspaceAtomic(params: {
  fbUser: FirebaseUser;
  companyName: string;
  ownerFullName: string;
  timezone: string;
}): Promise<{ company: Company; profile: AppUser }> {
  const { fbUser, companyName, ownerFullName, timezone } = params;
  const uid = fbUser.uid;
  const email = (fbUser.email || '').trim().toLowerCase();
  const companyId = generateSecureId('comp');
  const deptOfficeId = `dept_office_${companyId}`;
  const deptOpsId = `dept_ops_${companyId}`;

  const company = buildDefaultCompanyObject({
    companyId,
    companyName: companyName.trim(),
    ownerUid: uid,
    ownerEmail: email,
    timezone: timezone || 'America/New_York',
  });

  const nameParts = ownerFullName.trim().split(/\s+/);
  const firstName = nameParts[0] || 'Owner';
  const lastName = nameParts.slice(1).join(' ');
  const username = email.split('@')[0] || `owner_${uid.slice(0, 6)}`;

  const ownerProfile: AppUser = {
    id: uid,
    companyId,
    firstName,
    lastName,
    fullName: ownerFullName.trim() || fbUser.displayName || email,
    username,
    employeeNumber: 'EMP-001',
    email,
    mobilePhone: '',
    departmentId: deptOfficeId,
    role: 'Admin',
    status: 'Active',
    accountStatus: 'active',
    archived: false,
    hireDate: getTodayISO(),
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

  // Load existing userCompanies if user already belongs to another company
  const existingIdxSnap = await getDoc(doc(db, 'userCompanies', uid));
  const existingCompanyIds: string[] = existingIdxSnap.exists()
    ? Array.from(new Set([...(existingIdxSnap.data().companyIds || []), companyId]))
    : [companyId];

  const batch = writeBatch(db);

  // 1. Company doc
  batch.set(doc(db, 'companies', companyId), companyToFirestoreDoc(company, uid, true));

  // 2. Owner active Admin profile
  batch.set(
    doc(db, 'companies', companyId, 'users', uid),
    {
      ...userToFirestoreDoc(ownerProfile, uid, true),
      lastLoginAt: serverTimestamp(),
    }
  );

  // 3. Default clean departments (NO demo users seeded!)
  batch.set(doc(db, 'companies', companyId, 'departments', deptOfficeId), {
    id: deptOfficeId,
    companyId,
    name: 'General',
    code: 'GEN',
    managerIds: [],
    trackDepartmentHours: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: uid,
    updatedBy: uid,
  });
  batch.set(doc(db, 'companies', companyId, 'departments', deptOpsId), {
    id: deptOpsId,
    companyId,
    name: 'Operations',
    code: 'OPS',
    managerIds: [],
    trackDepartmentHours: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: uid,
    updatedBy: uid,
  });

  // 4. Default workspace config (OT rule, PTO types, notification settings)
  const defaultOt = createDefaultOvertimeRulesForCompany(companyId, true);
  const defaultPto = createDefaultPtoTypesForCompany(companyId);
  const defaultNotif = createDefaultNotificationSettings(companyId);

  batch.set(doc(db, 'companies', companyId, 'workspaceConfig', 'overtimeRules'), {
    id: 'overtimeRules',
    companyId,
    payload: JSON.stringify(defaultOt),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });
  batch.set(doc(db, 'companies', companyId, 'workspaceConfig', 'ptoTypes'), {
    id: 'ptoTypes',
    companyId,
    payload: JSON.stringify(defaultPto),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });
  batch.set(doc(db, 'companies', companyId, 'workspaceConfig', 'notificationSettings'), {
    id: 'notificationSettings',
    companyId,
    payload: JSON.stringify(defaultNotif),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });

  // 5. User-to-company index
  batch.set(
    doc(db, 'userCompanies', uid),
    {
      uid,
      companyIds: existingCompanyIds,
      defaultCompanyId: companyId,
      createdAt: existingIdxSnap.exists() ? existingIdxSnap.data().createdAt || serverTimestamp() : serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  // 6. Immutable Audit Log entry
  const auditId = generateSecureId('audit');
  batch.set(doc(db, 'companies', companyId, 'auditLog', auditId), {
    id: auditId,
    companyId,
    actorUid: uid,
    actorName: ownerProfile.fullName,
    actorEmail: email,
    action: 'company_created',
    targetType: 'company',
    targetId: companyId,
    summary: `Created company workspace "${company.name}" with owner ${ownerProfile.fullName}.`,
    createdAt: serverTimestamp(),
  });

  await batch.commit();

  return { company, profile: ownerProfile };
}

export async function signUpBusinessOwner(input: {
  companyName: string;
  ownerFullName: string;
  email: string;
  password: string;
  timezone: string;
}): Promise<{ ok: true; user: AppUser; company: Company } | { ok: false; error: string; emailInUse?: boolean }> {
  const companyName = input.companyName.trim();
  const ownerFullName = input.ownerFullName.trim();
  const email = input.email.trim().toLowerCase();
  const password = input.password;

  if (!companyName) return { ok: false, error: 'Company Name is required.' };
  if (!ownerFullName) return { ok: false, error: 'Your Full Name is required.' };
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  const pwdError = validatePasswordStrength(password);
  if (pwdError) return { ok: false, error: pwdError };

  try {
    await applyAuthPersistence(true);
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    try {
      await updateProfile(cred.user, { displayName: ownerFullName });
    } catch {}

    const { company, profile } = await createCompanyWorkspaceAtomic({
      fbUser: cred.user,
      companyName,
      ownerFullName,
      timezone: input.timezone,
    });

    // Send verification email (non-blocking)
    sendEmailVerification(cred.user).catch(e => console.warn('Email verification send skipped:', e));

    await resolveAuthenticatedUserWorkspace(cred.user, company.id);
    return { ok: true, user: profile, company };
  } catch (err: any) {
    const code = err?.code || '';
    if (code === 'auth/email-already-in-use') {
      return {
        ok: false,
        emailInUse: true,
        error: 'An account with this email already exists. Sign in instead or reset your password.',
      };
    }
    return {
      ok: false,
      error: getFriendlyFirebaseError(err, 'Unable to create business account. Please try again.'),
    };
  }
}

export async function completeOwnerSetup(input: {
  companyName: string;
  ownerFullName: string;
  timezone: string;
}): Promise<{ ok: true; user: AppUser; company: Company } | { ok: false; error: string }> {
  const fbUser = auth.currentUser;
  if (!fbUser) return { ok: false, error: 'You must be signed in to complete workspace setup.' };
  if (!input.companyName.trim()) return { ok: false, error: 'Company Name is required.' };
  if (!input.ownerFullName.trim()) return { ok: false, error: 'Your Full Name is required.' };

  try {
    try {
      await updateProfile(fbUser, { displayName: input.ownerFullName.trim() });
    } catch {}
    const { company, profile } = await createCompanyWorkspaceAtomic({
      fbUser,
      companyName: input.companyName,
      ownerFullName: input.ownerFullName,
      timezone: input.timezone,
    });
    await resolveAuthenticatedUserWorkspace(fbUser, company.id);
    return { ok: true, user: profile, company };
  } catch (err) {
    return {
      ok: false,
      error: getFriendlyFirebaseError(err, 'Failed to finish company setup. Please try again.'),
    };
  }
}

export async function signInWithEmailPassword(input: {
  email: string;
  password: string;
  rememberMe: boolean;
}): Promise<{ ok: true; phase: CloudAuthPhase } | { ok: false; error: string }> {
  const email = input.email.trim().toLowerCase();
  if (!email || !input.password) {
    return { ok: false, error: 'Please enter both your email and password.' };
  }
  try {
    await applyAuthPersistence(input.rememberMe);
    const cred = await signInWithEmailAndPassword(auth, email, input.password);
    await resolveAuthenticatedUserWorkspace(cred.user);
    return { ok: true, phase: currentCloudState.phase };
  } catch (err) {
    return {
      ok: false,
      error: getFriendlyFirebaseError(err, 'Invalid email or password.'),
    };
  }
}

export async function signInWithGoogle(): Promise<
  { ok: true; phase: CloudAuthPhase } | { ok: false; error: string }
> {
  try {
    await applyAuthPersistence(true);
    const cred = await signInWithPopup(auth, googleProvider);
    await resolveAuthenticatedUserWorkspace(cred.user);
    return { ok: true, phase: currentCloudState.phase };
  } catch (err) {
    return {
      ok: false,
      error: getFriendlyFirebaseError(err, 'Google sign-in could not be completed.'),
    };
  }
}

export async function sendPasswordReset(email: string): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  try {
    await sendPasswordResetEmail(auth, cleanEmail);
  } catch (err: any) {
    // Only surface configuration or rate-limit errors; never reveal if email exists
    if (err?.code === 'auth/too-many-requests' || err?.code === 'auth/operation-not-allowed') {
      return { ok: false, error: getFriendlyFirebaseError(err) };
    }
  }
  return {
    ok: true,
    message:
      'If an account exists for that email address, a password reset link has been sent. Please check your inbox and spam folder.',
  };
}

export async function resendVerificationEmail(): Promise<{ ok: true } | { ok: false; error: string }> {
  const fbUser = auth.currentUser;
  if (!fbUser) return { ok: false, error: 'No active session found.' };
  try {
    await sendEmailVerification(fbUser);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: getFriendlyFirebaseError(err, 'Unable to resend verification email right now.') };
  }
}

export async function signOutCloudWorkspace(): Promise<void> {
  teardownWorkspaceListeners();
  clearCloudRuntimeState();
  lastFailedSyncOp = null;
  try {
    await firebaseSignOut(auth);
  } catch {}
  emitCloudState({
    phase: 'signed_out',
    firebaseUser: null,
    activeCompanyId: null,
    activeCompany: null,
    activeProfile: null,
    memberships: [],
    pendingInvites: [],
    accessDeniedReason: undefined,
    auditLogs: [],
    invitations: [],
    syncStatus: { state: 'idle' },
  });
}

// ============================================================================
// INVITATIONS & TEAM MEMBER ACTIVATION (ZERO PLAINTEXT PASSWORDS)
// ============================================================================

export async function inviteCompanyUser(params: {
  company: Company;
  actor: AppUser;
  firstName: string;
  lastName: string;
  email: string;
  username?: string;
  employeeNumber?: string;
  mobilePhone?: string;
  departmentId: string;
  role: Role;
  employmentType: 'Full Time' | 'Part Time';
  rateType: 'Hourly' | 'Salary';
  payRate: number;
  permissions: UserPermissions;
}): Promise<{ ok: true; invite: CompanyInvitation; inviteLink: string } | { ok: false; error: string }> {
  const email = params.email.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: 'A valid email address is required to invite a user.' };
  }
  if (!params.firstName.trim()) {
    return { ok: false, error: 'First Name is required.' };
  }
  if (params.actor.role === 'Manager' && params.role === 'Admin') {
    return { ok: false, error: 'Managers cannot invite or assign Admin roles.' };
  }

  const runtime = getCloudRuntimeStore();
  const existingUsers = (runtime?.users || []).filter(u => u.companyId === params.company.id);
  const dupUser = existingUsers.find(
    u =>
      u.email.trim().toLowerCase() === email &&
      !u.archived &&
      u.accountStatus !== 'removed'
  );
  if (dupUser) {
    return {
      ok: false,
      error: `A user with email ${email} is already active or invited in this company.`,
    };
  }

  const dupPending = currentCloudState.invitations.find(
    i => i.emailLower === email && i.status === 'pending'
  );
  if (dupPending) {
    return {
      ok: false,
      error: `A pending invitation already exists for ${email}. Use "Copy Link" or "Resend" instead.`,
    };
  }

  const inviteId = generateSecureId('inv');
  const pendingProfileId = `invited_${inviteId}`;
  const fullName = `${params.firstName.trim()} ${params.lastName.trim()}`.trim();
  const username = (params.username || email.split('@')[0] || '').trim();
  const effectivePermissions =
    params.role === 'Admin' ? getAdminPermissions() : params.permissions;

  const inviteDoc = sanitizeForFirestore({
    id: inviteId,
    companyId: params.company.id,
    companyName: params.company.name,
    email,
    emailLower: email,
    fullName,
    firstName: params.firstName.trim(),
    lastName: params.lastName.trim(),
    username,
    employeeNumber: params.employeeNumber || '',
    mobilePhone: params.mobilePhone || '',
    role: roleToFirestore(params.role),
    departmentId: params.departmentId || '',
    employmentType: params.employmentType,
    rateType: params.rateType,
    payRate: Number(params.payRate) || 0,
    permissions: effectivePermissions,
    status: 'pending',
    invitedBy: params.actor.id,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: params.actor.id,
    updatedBy: params.actor.id,
  });

  const placeholderProfile: AppUser = {
    id: pendingProfileId,
    companyId: params.company.id,
    firstName: params.firstName.trim(),
    lastName: params.lastName.trim(),
    fullName,
    username,
    employeeNumber: params.employeeNumber || '',
    email,
    mobilePhone: params.mobilePhone || '',
    departmentId: params.departmentId || '',
    role: params.role,
    status: 'Inactive',
    accountStatus: 'invited',
    archived: false,
    inviteId,
    hireDate: getTodayISO(),
    employmentType: params.employmentType,
    rateType: params.rateType,
    payRate: Number(params.payRate) || 0,
    timezone: 'Company default',
    autoLunchMode: 'Use company setting',
    autoLunchMinutes: 30,
    autoLunchAfterHours: 6,
    permissions: effectivePermissions,
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'companies', params.company.id, 'invitations', inviteId), inviteDoc);
    batch.set(doc(db, 'pendingInvites', inviteId), inviteDoc);
    batch.set(
      doc(db, 'companies', params.company.id, 'users', pendingProfileId),
      userToFirestoreDoc(placeholderProfile, params.actor.id, true)
    );
    const auditId = generateSecureId('audit');
    batch.set(doc(db, 'companies', params.company.id, 'auditLog', auditId), {
      id: auditId,
      companyId: params.company.id,
      actorUid: params.actor.id,
      actorName: params.actor.fullName,
      actorEmail: params.actor.email,
      action: 'user_invited',
      targetType: 'invitation',
      targetId: inviteId,
      summary: `Invited ${fullName} (${email}) as ${params.role}.`,
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://clock.webnow.company';
    const inviteLink = `${origin}/auth?invite=${encodeURIComponent(inviteId)}&company=${encodeURIComponent(
      params.company.id
    )}&email=${encodeURIComponent(email)}`;

    const invite: CompanyInvitation = {
      id: inviteId,
      companyId: params.company.id,
      companyName: params.company.name,
      email,
      emailLower: email,
      fullName,
      firstName: params.firstName.trim(),
      lastName: params.lastName.trim(),
      username,
      employeeNumber: params.employeeNumber || '',
      role: params.role,
      departmentId: params.departmentId || '',
      employmentType: params.employmentType,
      rateType: params.rateType,
      payRate: Number(params.payRate) || 0,
      permissions: effectivePermissions,
      status: 'pending',
      invitedBy: params.actor.id,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    return { ok: true, invite, inviteLink };
  } catch (err) {
    return {
      ok: false,
      error: getFriendlyFirebaseError(err, 'Failed to create user invitation.'),
    };
  }
}

export async function revokeCompanyInvite(
  companyId: string,
  actor: AppUser,
  inviteId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'companies', companyId, 'invitations', inviteId), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
      updatedBy: actor.id,
    });
    batch.delete(doc(db, 'pendingInvites', inviteId));
    batch.delete(doc(db, 'companies', companyId, 'users', `invited_${inviteId}`));
    const auditId = generateSecureId('audit');
    batch.set(doc(db, 'companies', companyId, 'auditLog', auditId), {
      id: auditId,
      companyId,
      actorUid: actor.id,
      actorName: actor.fullName,
      actorEmail: actor.email,
      action: 'invite_revoked',
      targetType: 'invitation',
      targetId: inviteId,
      summary: `Revoked pending invitation ${inviteId}.`,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: getFriendlyFirebaseError(err, 'Failed to revoke invitation.') };
  }
}

export async function registerAndAcceptInvitation(params: {
  companyId: string;
  inviteId: string;
  email: string;
  password: string;
  fullName?: string;
}): Promise<{ ok: true; role: Role } | { ok: false; error: string }> {
  const email = params.email.trim().toLowerCase();
  const pwdError = validatePasswordStrength(params.password);
  if (pwdError) return { ok: false, error: pwdError };

  try {
    await applyAuthPersistence(true);
    let fbUser = auth.currentUser;
    if (!fbUser || (fbUser.email || '').toLowerCase() !== email) {
      try {
        const cred = await createUserWithEmailAndPassword(auth, email, params.password);
        fbUser = cred.user;
        sendEmailVerification(fbUser).catch(() => {});
      } catch (err: any) {
        if (err?.code === 'auth/email-already-in-use') {
          const cred = await signInWithEmailAndPassword(auth, email, params.password);
          fbUser = cred.user;
        } else {
          throw err;
        }
      }
    }

    return await acceptCompanyInvitation({
      companyId: params.companyId,
      inviteId: params.inviteId,
      fullName: params.fullName,
    });
  } catch (err) {
    return {
      ok: false,
      error: getFriendlyFirebaseError(err, 'Unable to activate invitation. Check your email and password.'),
    };
  }
}

export async function acceptCompanyInvitation(params: {
  companyId: string;
  inviteId: string;
  fullName?: string;
}): Promise<{ ok: true; role: Role } | { ok: false; error: string }> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.email) {
    return { ok: false, error: 'Please sign in first to accept this invitation.' };
  }

  try {
    const invSnap = await getDoc(doc(db, 'companies', params.companyId, 'invitations', params.inviteId));
    if (!invSnap.exists()) {
      return { ok: false, error: 'Invitation not found or has expired.' };
    }
    const inv = invitationFromDoc(invSnap.id, invSnap.data());
    if (inv.status !== 'pending') {
      return { ok: false, error: `This invitation has already been ${inv.status}.` };
    }
    if (inv.emailLower !== fbUser.email.trim().toLowerCase()) {
      return {
        ok: false,
        error: `This invitation was sent to ${inv.email}. Sign in with that email address to accept it.`,
      };
    }

    const uid = fbUser.uid;
    const resolvedFullName = (params.fullName || inv.fullName || fbUser.displayName || inv.email).trim();
    const parts = resolvedFullName.split(/\s+/);

    try {
      await updateProfile(fbUser, { displayName: resolvedFullName });
    } catch {}

    const activeProfile: AppUser = {
      id: uid,
      companyId: inv.companyId,
      firstName: inv.firstName || parts[0] || '',
      lastName: inv.lastName || parts.slice(1).join(' '),
      fullName: resolvedFullName,
      username: inv.username || inv.emailLower.split('@')[0],
      employeeNumber: inv.employeeNumber || '',
      email: inv.email,
      mobilePhone: '',
      departmentId: inv.departmentId || '',
      role: inv.role,
      status: 'Active',
      accountStatus: 'active',
      archived: false,
      inviteId: inv.id,
      hireDate: getTodayISO(),
      employmentType: inv.employmentType,
      rateType: inv.rateType,
      payRate: inv.payRate,
      timezone: 'Company default',
      autoLunchMode: 'Use company setting',
      autoLunchMinutes: 30,
      autoLunchAfterHours: 6,
      permissions: inv.permissions,
    };

    const existingIdxSnap = await getDoc(doc(db, 'userCompanies', uid));
    const companyIds = existingIdxSnap.exists()
      ? Array.from(new Set([...(existingIdxSnap.data().companyIds || []), inv.companyId]))
      : [inv.companyId];

    const batch = writeBatch(db);
    batch.set(doc(db, 'companies', inv.companyId, 'users', uid), {
      ...userToFirestoreDoc(activeProfile, uid, true),
      lastLoginAt: serverTimestamp(),
    });
    batch.update(doc(db, 'companies', inv.companyId, 'invitations', inv.id), {
      status: 'accepted',
      acceptedByUid: uid,
      updatedAt: serverTimestamp(),
      updatedBy: uid,
    });
    batch.update(doc(db, 'pendingInvites', inv.id), {
      status: 'accepted',
      acceptedByUid: uid,
      updatedAt: serverTimestamp(),
      updatedBy: uid,
    });
    // Clean up temporary invited placeholder profile
    batch.delete(doc(db, 'companies', inv.companyId, 'users', `invited_${inv.id}`));
    batch.set(
      doc(db, 'userCompanies', uid),
      {
        uid,
        companyIds,
        defaultCompanyId: inv.companyId,
        createdAt: existingIdxSnap.exists() ? existingIdxSnap.data().createdAt || serverTimestamp() : serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    const auditId = generateSecureId('audit');
    batch.set(doc(db, 'companies', inv.companyId, 'auditLog', auditId), {
      id: auditId,
      companyId: inv.companyId,
      actorUid: uid,
      actorName: resolvedFullName,
      actorEmail: inv.email,
      action: 'invite_accepted',
      targetType: 'user',
      targetId: uid,
      summary: `${resolvedFullName} accepted invitation and joined as ${inv.role}.`,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    await resolveAuthenticatedUserWorkspace(fbUser, inv.companyId);
    return { ok: true, role: inv.role };
  } catch (err) {
    return {
      ok: false,
      error: getFriendlyFirebaseError(err, 'Failed to accept invitation.'),
    };
  }
}

// ============================================================================
// SELF-SERVICE ACCOUNT & PROFILE UPDATES
// ============================================================================

async function reauthenticateCurrentUser(currentPassword?: string): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser) throw new Error('No active session.');
  const usesPassword = fbUser.providerData.some(p => p.providerId === 'password');
  if (usesPassword) {
    if (!currentPassword) {
      throw new Error('Please enter your current password to verify your identity.');
    }
    const cred = EmailAuthProvider.credential(fbUser.email || '', currentPassword);
    await reauthenticateWithCredential(fbUser, cred);
  } else {
    await reauthenticateWithPopup(fbUser, googleProvider);
  }
}

export async function updateOwnProfile(params: {
  companyId: string;
  fullName: string;
  mobilePhone?: string;
  timezone?: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const fbUser = auth.currentUser;
  if (!fbUser) return { ok: false, error: 'You must be signed in.' };
  const fullName = params.fullName.trim();
  if (!fullName) return { ok: false, error: 'Full Name cannot be empty.' };

  const parts = fullName.split(/\s+/);
  const firstName = parts[0] || fullName;
  const lastName = parts.slice(1).join(' ');

  try {
    await updateProfile(fbUser, { displayName: fullName });
    await updateDoc(doc(db, 'companies', params.companyId, 'users', fbUser.uid), {
      fullName,
      firstName,
      lastName,
      mobilePhone: (params.mobilePhone || '').trim(),
      timezone: params.timezone || 'Company default',
      updatedAt: serverTimestamp(),
      updatedBy: fbUser.uid,
    });
    await appendAuditLog({
      companyId: params.companyId,
      actorUid: fbUser.uid,
      actorName: fullName,
      actorEmail: fbUser.email || '',
      action: 'profile_updated',
      targetType: 'user',
      targetId: fbUser.uid,
      summary: `Updated personal profile (${fullName}).`,
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: getFriendlyFirebaseError(err, 'Failed to update profile.') };
  }
}

export async function updateOwnEmail(params: {
  companyId: string;
  currentPassword?: string;
  newEmail: string;
}): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const fbUser = auth.currentUser;
  if (!fbUser) return { ok: false, error: 'You must be signed in.' };
  const newEmail = params.newEmail.trim().toLowerCase();
  if (!newEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
    return { ok: false, error: 'Please enter a valid new email address.' };
  }
  if (newEmail === (fbUser.email || '').toLowerCase()) {
    return { ok: false, error: 'New email must be different from your current email.' };
  }

  try {
    await reauthenticateCurrentUser(params.currentPassword);
    await verifyBeforeUpdateEmail(fbUser, newEmail);
    await updateDoc(doc(db, 'companies', params.companyId, 'users', fbUser.uid), {
      email: newEmail,
      emailLower: newEmail,
      updatedAt: serverTimestamp(),
      updatedBy: fbUser.uid,
    });
    await appendAuditLog({
      companyId: params.companyId,
      actorUid: fbUser.uid,
      actorName: currentCloudState.activeProfile?.fullName || fbUser.displayName || 'User',
      actorEmail: fbUser.email || '',
      action: 'email_change_requested',
      targetType: 'user',
      targetId: fbUser.uid,
      summary: `Requested email update to ${newEmail} (verification sent).`,
    });
    return {
      ok: true,
      message: `A verification link was sent to ${newEmail}. Click the link to finalize your new login email.`,
    };
  } catch (err) {
    return {
      ok: false,
      error: getFriendlyFirebaseError(err, 'Could not update email address. Please verify your password.'),
    };
  }
}

export async function updateOwnPassword(params: {
  currentPassword: string;
  newPassword: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const fbUser = auth.currentUser;
  if (!fbUser) return { ok: false, error: 'You must be signed in.' };
  const pwdError = validatePasswordStrength(params.newPassword);
  if (pwdError) return { ok: false, error: pwdError };

  try {
    await reauthenticateCurrentUser(params.currentPassword);
    await updatePassword(fbUser, params.newPassword);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: getFriendlyFirebaseError(err, 'Could not change password. Check your current password.'),
    };
  }
}

export async function switchActiveCompany(companyId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const fbUser = auth.currentUser;
  if (!fbUser) return { ok: false, error: 'Not signed in.' };
  try {
    await updateDoc(doc(db, 'userCompanies', fbUser.uid), {
      defaultCompanyId: companyId,
      updatedAt: serverTimestamp(),
    });
    await resolveAuthenticatedUserWorkspace(fbUser, companyId);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: getFriendlyFirebaseError(err, 'Could not switch company workspace.') };
  }
}

// ============================================================================
// ADMIN DISABLE, ARCHIVE, RESTORE, HARD DELETE / ANONYMIZE USER
// ============================================================================

export async function adminHardDeleteOrAnonymizeUser(params: {
  company: Company;
  actor: AppUser;
  targetUser: AppUser;
}): Promise<
  | { ok: true; mode: 'deleted' | 'anonymized'; retainedEntriesCount: number }
  | { ok: false; error: string }
> {
  const { company, actor, targetUser } = params;
  if (actor.role !== 'Admin') {
    return { ok: false, error: 'Only Admins can permanently delete user accounts.' };
  }
  if (company.ownerUid && targetUser.id === company.ownerUid) {
    return {
      ok: false,
      error: 'Cannot delete the primary company owner. Transfer ownership or delete the company instead.',
    };
  }
  if (targetUser.id === actor.id) {
    return {
      ok: false,
      error: 'To delete your own account, use Account Settings → Delete My Account.',
    };
  }

  const runtime = getCloudRuntimeStore();
  const activeAdmins = (runtime?.users || []).filter(
    u => u.companyId === company.id && u.role === 'Admin' && u.status === 'Active' && !u.archived
  );
  if (targetUser.role === 'Admin' && activeAdmins.length <= 1) {
    return { ok: false, error: 'Cannot delete the last active Admin.' };
  }

  try {
    // Check Firestore directly for any retained timeEntries or approvals
    const entriesSnap = await getDocs(
      query(
        collection(db, 'companies', company.id, 'timeEntries'),
        where('userId', '==', targetUser.id),
        limit(50)
      )
    );
    const retainedEntriesCount = entriesSnap.size;
    const batch = writeBatch(db);

    // Revoke any pending invitations for this user's email
    const matchingInvites = currentCloudState.invitations.filter(
      i => i.emailLower === targetUser.email.trim().toLowerCase() && i.status === 'pending'
    );
    for (const inv of matchingInvites) {
      batch.delete(doc(db, 'companies', company.id, 'invitations', inv.id));
      batch.delete(doc(db, 'pendingInvites', inv.id));
    }

    if (retainedEntriesCount > 0) {
      const shortTag = targetUser.id.slice(-5);
      batch.update(doc(db, 'companies', company.id, 'users', targetUser.id), {
        fullName: 'Former Employee (Removed)',
        firstName: 'Former',
        lastName: 'Employee',
        username: `removed_${shortTag}`,
        email: `removed+${shortTag}@anonymized.local`,
        emailLower: `removed+${shortTag}@anonymized.local`,
        mobilePhone: '',
        status: 'removed',
        archived: true,
        anonymized: true,
        updatedAt: serverTimestamp(),
        updatedBy: actor.id,
      });

      const auditId = generateSecureId('audit');
      batch.set(doc(db, 'companies', company.id, 'auditLog', auditId), {
        id: auditId,
        companyId: company.id,
        actorUid: actor.id,
        actorName: actor.fullName,
        actorEmail: actor.email,
        action: 'user_anonymized_removed',
        targetType: 'user',
        targetId: targetUser.id,
        summary: `Removed ${targetUser.fullName} and anonymized profile while retaining ${retainedEntriesCount}+ payroll/time records.`,
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      return { ok: true, mode: 'anonymized', retainedEntriesCount };
    } else {
      batch.delete(doc(db, 'companies', company.id, 'users', targetUser.id));
      const auditId = generateSecureId('audit');
      batch.set(doc(db, 'companies', company.id, 'auditLog', auditId), {
        id: auditId,
        companyId: company.id,
        actorUid: actor.id,
        actorName: actor.fullName,
        actorEmail: actor.email,
        action: 'user_hard_deleted',
        targetType: 'user',
        targetId: targetUser.id,
        summary: `Permanently removed ${targetUser.fullName} (${targetUser.email}) from workspace.`,
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      return { ok: true, mode: 'deleted', retainedEntriesCount: 0 };
    }
  } catch (err) {
    return {
      ok: false,
      error: getFriendlyFirebaseError(err, 'Failed to remove user account.'),
    };
  }
}

// ============================================================================
// DELETE OWN ACCOUNT (NON-OWNER) & DELETE COMPANY (OWNER)
// ============================================================================

export async function deleteOwnCloudAccount(params: {
  company: Company;
  profile: AppUser;
  currentPassword?: string;
}): Promise<{ ok: true; anonymized: boolean } | { ok: false; error: string }> {
  const fbUser = auth.currentUser;
  if (!fbUser) return { ok: false, error: 'You must be signed in.' };

  if (params.company.ownerUid === fbUser.uid || params.profile.role === 'Admin') {
    return {
      ok: false,
      error:
        'Company owners and active Admins cannot delete their own account directly. Transfer ownership or use Delete Company instead.',
    };
  }

  try {
    await reauthenticateCurrentUser(params.currentPassword);

    const entriesSnap = await getDocs(
      query(
        collection(db, 'companies', params.company.id, 'timeEntries'),
        where('userId', '==', fbUser.uid),
        limit(10)
      )
    );
    const hasHistory = entriesSnap.size > 0;

    const batch = writeBatch(db);
    if (hasHistory) {
      const shortTag = fbUser.uid.slice(-5);
      batch.update(doc(db, 'companies', params.company.id, 'users', fbUser.uid), {
        fullName: 'Former Employee (Removed)',
        firstName: 'Former',
        lastName: 'Employee',
        email: `removed+${shortTag}@anonymized.local`,
        emailLower: `removed+${shortTag}@anonymized.local`,
        mobilePhone: '',
        status: 'removed',
        archived: true,
        anonymized: true,
        updatedAt: serverTimestamp(),
        updatedBy: fbUser.uid,
      });
    } else {
      batch.delete(doc(db, 'companies', params.company.id, 'users', fbUser.uid));
    }

    batch.delete(doc(db, 'userCompanies', fbUser.uid));

    const auditId = generateSecureId('audit');
    batch.set(doc(db, 'companies', params.company.id, 'auditLog', auditId), {
      id: auditId,
      companyId: params.company.id,
      actorUid: fbUser.uid,
      actorName: params.profile.fullName,
      actorEmail: params.profile.email,
      action: 'self_account_deleted',
      targetType: 'user',
      targetId: fbUser.uid,
      summary: `${params.profile.fullName} deleted their own account (${hasHistory ? 'anonymized to retain records' : 'profile deleted'}).`,
      createdAt: serverTimestamp(),
    });

    await batch.commit();

    teardownWorkspaceListeners();
    clearCloudRuntimeState();

    // Permanently delete Firebase Auth user
    await firebaseDeleteAuthUser(fbUser);

    return { ok: true, anonymized: hasHistory };
  } catch (err) {
    return {
      ok: false,
      error: getFriendlyFirebaseError(err, 'Could not delete your account. Please verify your password and try again.'),
    };
  }
}

export async function exportCompanyBackupJSON(companyId: string): Promise<string> {
  const [compSnap, usersSnap, deptsSnap, entriesSnap, approvalsSnap, notifsSnap, auditSnap, invitesSnap] =
    await Promise.all([
      getDoc(doc(db, 'companies', companyId)),
      getDocs(collection(db, 'companies', companyId, 'users')),
      getDocs(collection(db, 'companies', companyId, 'departments')),
      getDocs(collection(db, 'companies', companyId, 'timeEntries')),
      getDocs(collection(db, 'companies', companyId, 'approvals')),
      getDocs(collection(db, 'companies', companyId, 'notifications')),
      getDocs(collection(db, 'companies', companyId, 'auditLog')),
      getDocs(collection(db, 'companies', companyId, 'invitations')),
    ]);

  const bundle = {
    exportedAt: new Date().toISOString(),
    company: compSnap.exists() ? compSnap.data() : null,
    users: usersSnap.docs.map(d => ({ id: d.id, ...d.data() })),
    departments: deptsSnap.docs.map(d => ({ id: d.id, ...d.data() })),
    timeEntries: entriesSnap.docs.map(d => ({ id: d.id, ...d.data() })),
    approvals: approvalsSnap.docs.map(d => ({ id: d.id, ...d.data() })),
    notifications: notifsSnap.docs.map(d => ({ id: d.id, ...d.data() })),
    auditLog: auditSnap.docs.map(d => ({ id: d.id, ...d.data() })),
    invitations: invitesSnap.docs.map(d => ({ id: d.id, ...d.data() })),
  };

  return JSON.stringify(bundle, null, 2);
}

async function deleteCollectionChunked(colRef: ReturnType<typeof collection>): Promise<number> {
  let totalDeleted = 0;
  while (true) {
    const snap = await getDocs(query(colRef, limit(200)));
    if (snap.empty) break;
    const batch = writeBatch(db);
    snap.docs.forEach(d => batch.delete(d.ref));
    await batch.commit();
    totalDeleted += snap.size;
    if (snap.size < 200) break;
  }
  return totalDeleted;
}

export async function deleteCompanyWorkspace(params: {
  company: Company;
  currentPassword?: string;
  onProgress?: (step: string) => void;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const fbUser = auth.currentUser;
  if (!fbUser) return { ok: false, error: 'You must be signed in.' };
  if (params.company.ownerUid && params.company.ownerUid !== fbUser.uid) {
    return { ok: false, error: 'Only the primary company owner can delete this company.' };
  }

  const companyId = params.company.id;

  try {
    params.onProgress?.('Verifying owner identity...');
    await reauthenticateCurrentUser(params.currentPassword);

    params.onProgress?.('Marking company pending deletion...');
    await updateDoc(doc(db, 'companies', companyId), {
      status: 'pending_deletion',
      updatedAt: serverTimestamp(),
      updatedBy: fbUser.uid,
    });

    teardownWorkspaceListeners();

    const subcollections = [
      { name: 'timeEntries', label: 'Deleting time entries...' },
      { name: 'approvals', label: 'Deleting approval history...' },
      { name: 'notifications', label: 'Deleting notifications...' },
      { name: 'ptoRequests', label: 'Deleting PTO requests...' },
      { name: 'invitations', label: 'Deleting invitations...' },
      { name: 'departments', label: 'Deleting departments...' },
      { name: 'workspaceConfig', label: 'Deleting workspace configuration...' },
      { name: 'auditLog', label: 'Deleting audit logs...' },
    ];

    for (const sub of subcollections) {
      params.onProgress?.(sub.label);
      await deleteCollectionChunked(collection(db, 'companies', companyId, sub.name));
    }

    // Delete any email-indexed pendingInvites for this company
    params.onProgress?.('Removing pending invite links...');
    const pendingSnap = await getDocs(
      query(collection(db, 'pendingInvites'), where('companyId', '==', companyId), limit(200))
    );
    if (!pendingSnap.empty) {
      const b = writeBatch(db);
      pendingSnap.docs.forEach(d => b.delete(d.ref));
      await b.commit();
    }

    // Delete company user profiles
    params.onProgress?.('Removing member profiles...');
    await deleteCollectionChunked(collection(db, 'companies', companyId, 'users'));

    // Remove company from owner's userCompanies index and delete root company doc
    params.onProgress?.('Removing company workspace...');
    const idxSnap = await getDoc(doc(db, 'userCompanies', fbUser.uid));
    const remainingIds: string[] = idxSnap.exists()
      ? (idxSnap.data().companyIds || []).filter((id: string) => id !== companyId)
      : [];

    const finalBatch = writeBatch(db);
    if (remainingIds.length > 0) {
      finalBatch.set(
        doc(db, 'userCompanies', fbUser.uid),
        {
          uid: fbUser.uid,
          companyIds: remainingIds,
          defaultCompanyId: remainingIds[0],
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } else {
      finalBatch.delete(doc(db, 'userCompanies', fbUser.uid));
    }
    finalBatch.delete(doc(db, 'companies', companyId));
    await finalBatch.commit();

    clearCloudRuntimeState();
    await resolveAuthenticatedUserWorkspace(fbUser);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: getFriendlyFirebaseError(
        err,
        'Company deletion paused before finishing. You can safely retry to complete cleanup.'
      ),
    };
  }
}

// ============================================================================
// ONE-TIME IDEMPOTENT GUEST / LOCAL DATA MIGRATION
// ============================================================================

export async function migrateLocalDataToCloud(params: {
  company: Company;
  profile: AppUser;
  summary: LocalLegacyDataSummary;
  includeGuestSheet: boolean;
  includeLegacyRecords: boolean;
}): Promise<MigrationReport> {
  const { company, profile, summary, includeGuestSheet, includeLegacyRecords } = params;
  const report: MigrationReport = { imported: 0, skipped: 0, failed: 0, errors: [] };

  const itemsToImport: TimeRecord[] = [];

  if (includeGuestSheet) {
    for (const row of summary.guestEntries) {
      if (!row.date || (!row.timeIn && !row.timeOut)) continue;
      const safeDate = row.date.replace(/[^0-9-]/g, '');
      const detId = `mig_guest_${profile.id.slice(0, 10)}_${safeDate}`;
      const snap =
        row.timeIn && row.timeOut
          ? computeWorkRecordSnapshot(
              row.timeIn,
              row.timeOut,
              row.lunchStart,
              row.lunchEnd,
              false,
              company,
              profile
            )
          : null;

      itemsToImport.push({
        id: detId,
        companyId: company.id,
        userId: profile.id,
        date: row.date,
        recordType: 'Work',
        rawTimeIn: row.timeIn || undefined,
        rawTimeOut: row.timeOut || undefined,
        timeIn: snap?.snappedTimeIn || row.timeIn || undefined,
        timeOut: snap?.snappedTimeOut || row.timeOut || undefined,
        lunchStart: row.lunchStart || undefined,
        lunchEnd: row.lunchEnd || undefined,
        workingNow: Boolean(row.timeIn && !row.timeOut),
        savedWorkedHours: snap?.workedHours ?? 0,
        savedLunchDeductedMins: snap?.lunchDeductedMins ?? 0,
        comment: row.notes ? `[Imported from Guest Sheet] ${row.notes}` : '[Imported from Guest Sheet]',
        approvedByManager: false,
        approvedByEmployee: false,
        createdAt: new Date().toISOString(),
      });
    }
  }

  if (includeLegacyRecords) {
    for (const rec of summary.legacyLocalRecords) {
      const detId = `mig_local_${rec.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)}`;
      itemsToImport.push({
        ...rec,
        id: detId,
        companyId: company.id,
        userId: profile.id,
        approvedByManager: false,
      });
    }
  }

  for (const item of itemsToImport) {
    try {
      const ref = doc(db, 'companies', company.id, 'timeEntries', item.id);
      const existing = await getDoc(ref);
      if (existing.exists()) {
        report.skipped += 1;
        continue;
      }
      await setDoc(
        ref,
        sanitizeForFirestore({
          ...item,
          companyId: company.id,
          createdAt: item.createdAt || new Date().toISOString(),
          createdBy: profile.id,
          updatedAt: serverTimestamp(),
          updatedBy: profile.id,
        })
      );
      report.imported += 1;
    } catch (err) {
      report.failed += 1;
      report.errors.push(`${item.date}: ${getFriendlyFirebaseError(err, 'Import failed')}`);
    }
  }

  if (report.imported > 0) {
    await appendAuditLog({
      companyId: company.id,
      actorUid: profile.id,
      actorName: profile.fullName,
      actorEmail: profile.email,
      action: 'local_data_migrated',
      targetType: 'timeEntries',
      targetId: profile.id,
      summary: `Migrated ${report.imported} local time entries (${report.skipped} skipped, ${report.failed} failed).`,
    });
  }

  return report;
}

export function markMigrationPromptSeen(uid: string): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    localStorage.setItem(`tsm_migration_prompted_${uid}`, '1');
  } catch {}
}

export function hasSeenMigrationPrompt(uid: string): boolean {
  if (typeof window === 'undefined' || !uid) return true;
  try {
    return localStorage.getItem(`tsm_migration_prompted_${uid}`) === '1';
  } catch {
    return false;
  }
}
