export type Role = 'Admin' | 'Manager' | 'Employee';
export type UserStatus = 'Active' | 'Inactive';
export type PayPeriodType = 'Weekly' | 'Bi-Weekly' | 'Semi-Monthly' | 'Monthly';
export type DateFormatType = 'US' | 'Canada' | 'UK';
export type TimeFormatType = '12-hour' | '24-hour';
export type TimeTotalsFormat = '2:30' | '2h 30m' | '2.50' | '2.500';
export type RoundingDirection = 'NEAREST' | 'UP' | 'DOWN';
export type RoundingMinutes = 1 | 5 | 6 | 7 | 10 | 15 | 30;
export type AutoLunchMode = 'No' | 'Yes' | 'Per user';
export type UserAutoLunchMode = 'Use company setting' | 'No' | 'Yes';
export type ApprovalMode = 'Off' | 'Manager only' | 'Employee and Manager';

export type RecordType = 'Work' | 'Absence' | 'Adjustment';
export type AbsenceType =
  | 'Vacation'
  | 'Sick'
  | 'Personal'
  | 'Holiday'
  | 'Comp Time'
  | 'Unpaid Leave'
  | (string & {});

export type AdjustmentType = 'Hours' | 'Amount';
export type AdjustmentOperation = 'Addition' | 'Deduction';

// ============================================================================
// PHASE 2 — SHIFTS & SCHEDULING (PART B)
// ============================================================================

export type EarlyLateSnapAction = 'Allow' | 'Snap to shift time';

export interface Shift {
  id: string;
  companyId: string;
  name: string;
  startTime: string; // HH:mm
  stopTime: string; // HH:mm
  archived: boolean;
  autoClockOutEnabled: boolean;
  autoClockOutTime: string; // HH:mm
  // Clock-in restrictions
  ifClockInBeforeEnabled: boolean;
  ifClockInBeforeTime: string; // HH:mm
  ifClockInBeforeAction: EarlyLateSnapAction;
  notAllowClockInBeforeEnabled: boolean;
  notAllowClockInBeforeTime: string; // HH:mm
  notAllowClockInAfterEnabled: boolean;
  notAllowClockInAfterTime: string; // HH:mm
  // Clock-out restrictions
  ifClockOutAfterEnabled: boolean;
  ifClockOutAfterTime: string; // HH:mm
  ifClockOutAfterAction: EarlyLateSnapAction;
  notAllowClockOutBeforeEnabled: boolean;
  notAllowClockOutBeforeTime: string; // HH:mm
  notAllowClockOutAfterEnabled: boolean;
  notAllowClockOutAfterTime: string; // HH:mm
}

export interface ShiftScheduleEntry {
  id: string;
  companyId: string;
  userId: string;
  date: string; // YYYY-MM-DD
  shiftId: string;
  note?: string;
}

export interface WeeklyShiftPlan {
  id: string;
  companyId: string;
  weekStartDate: string; // YYYY-MM-DD (aligned to company.weekStartDay)
  // userId -> dayOffset ('0'..'6') -> shiftId (or '' for Off)
  assignments: Record<string, Record<string, string>>;
  savedAt: string;
}

// ============================================================================
// PHASE 2 — OVERTIME RULE ENGINE (PART C)
// ============================================================================

export type OvertimeRuleType = 'Weekly' | 'Bi-weekly' | 'Day Only';

export interface SpecialWeekDayRule {
  dayOfWeek: number; // 0 = Sunday .. 6 = Saturday
  enabled: boolean;
  thresholdHours: number; // hours on that weekday before special rate kicks in (0 = all hours)
  rateMultiplier: number; // e.g. 1.50 or 2.00
}

export interface SpecialCalendarDayRule {
  id: string;
  date: string; // YYYY-MM-DD
  name: string;
  thresholdHours: number; // 0 = all hours on that calendar day get rateMultiplier
  rateMultiplier: number; // e.g. 1.50 or 2.00
}

export interface OvertimeRule {
  id: string;
  companyId: string;
  name: string;
  isDefault: boolean;
  type: OvertimeRuleType; // 'Weekly' | 'Bi-weekly' | 'Day Only'
  thresholdHours: number; // default 40
  otRateMultiplier: number; // default 1.50
  doubleTimeEnabled: boolean;
  doubleTimeAfterHours: number; // default 336
  doubleTimeMultiplier: number; // default 2.00
  dailyOvertimeEnabled: boolean;
  dailyOvertimeThreshold: number; // default 8
  dailyOvertimeMultiplier: number; // default 1.50
  specialWeekDays: SpecialWeekDayRule[];
  specialCalendarDays: SpecialCalendarDayRule[];
  dailyOtAutoClockOut: boolean;
  weeklyOtAutoClockOut: boolean;
}

// ============================================================================
// PHASE 2 — PTO (PART D)
// ============================================================================

export type PtoAccrualFrequency =
  | 'No Award'
  | 'Daily'
  | 'Weekly'
  | 'Monthly'
  | 'Yearly Allotment'
  | 'Based On Hours Worked'
  | 'Based On Overtime Hours'
  | 'Manually Entered';

export interface PtoType {
  id: string;
  companyId: string;
  name: string;
  paidDefault: boolean;
  color: string; // hex e.g. '#0EA5E9'
}

export interface PtoAccrualRule {
  id: string;
  companyId: string;
  ptoTypeId: string;
  scopeType: 'User' | 'Department';
  userId?: string;
  departmentId?: string;
  frequency: PtoAccrualFrequency;
  awardAmount: number;
  includeInOvertimeCalc: boolean;
}

export interface PtoCarryoverEntry {
  id: string;
  companyId: string;
  userId: string;
  ptoTypeId: string;
  carryoverHours: number;
  manualAwardHours?: number; // used when frequency === 'Manually Entered'
}

export interface PtoBalanceSummary {
  userId: string;
  ptoTypeId: string;
  ptoTypeName: string;
  color: string;
  paidDefault: boolean;
  frequency: PtoAccrualFrequency;
  carryover: number;
  accrued: number;
  used: number;
  balance: number; // carryover + accrued - used
  includeInOvertimeCalc: boolean;
}

export interface PtoRequest {
  id: string;
  companyId: string;
  userId: string;
  ptoTypeId: string;
  ptoTypeName: string;
  isPaid: boolean;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  hoursPerDay: number;
  totalHours: number;
  note: string;
  status: 'Pending' | 'Approved' | 'Denied';
  decidedByUserId?: string;
  decidedByName?: string;
  decidedAt?: string;
  decisionNote?: string;
  adminNegativeOverride?: boolean;
  createdRecordIds?: string[];
  createdAt: string;
}

// ============================================================================
// PHASE 2 — EDIT LOCK & COMPANY SETTINGS (PARTS E, G)
// ============================================================================

export type EditLockMode = 'Off' | 'Fixed Date' | 'Dynamic';
export type ForgotClockOutMode = 'Leave open' | 'Auto clock-out at shift end';

export interface CustomFieldLabels {
  A1: string;
  A2: string;
  A3: string;
  A4: string;
  A5: string;
}

export interface UserCustomFields {
  A1?: string;
  A2?: string;
  A3?: string;
  A4?: string;
  A5?: string;
}

export interface Company {
  id: string;
  name: string;
  shortName: string;
  ownerEmail: string;
  weekStartDay: number; // 0 = Sunday .. 6 = Saturday
  payPeriodType: PayPeriodType;
  payPeriodStartDate: string; // YYYY-MM-DD
  defaultTimezone: string;
  dateFormat: DateFormatType;
  timeFormat: TimeFormatType;
  timeTotalsFormat: TimeTotalsFormat;
  currencySymbol: string;
  // Time Rules
  roundingInDir: RoundingDirection;
  roundingInMins: RoundingMinutes;
  roundingOutDir: RoundingDirection;
  roundingOutMins: RoundingMinutes;
  autoLunchMode: AutoLunchMode;
  autoLunchMinutes: number;
  autoLunchAfterHours: number;
  defaultShiftStart: string; // HH:mm
  defaultShiftEnd: string; // HH:mm
  minLunchMinutes: number;
  calculateOvertimeWeekly?: boolean; // default true (Weekly >40h/wk vs Per-period >40h/period)
  calculateDailyOvertime?: boolean; // optional daily >8h overtime rule
  highlightPublicHolidays?: boolean; // default true
  holidayCountry?: 'US' | 'CA' | 'GB' | 'AU' | 'MX' | 'PR' | 'DO'; // default 'US'
  // Approvals
  approvalMode: ApprovalMode;

  // Phase 2 — Shifts enforcement (Part B4, default OFF)
  blockClockInIfNotScheduled?: boolean;
  allowSelectShiftOnClockIn?: boolean;

  // Phase 2 — PTO settings (Part D4)
  allowRequestPtoMode?: 'In All Conditions';

  // Phase 2 — Edit Lock (Part E1, default 'Off')
  editLockMode?: EditLockMode;
  editLockFixedDate?: string; // YYYY-MM-DD
  editLockDynamicDays?: number; // default 90

  // Phase 2 — Extra Company Settings (Part G2, all default OFF / Phase 1 behavior)
  latePenaltyEnabled?: boolean;
  latePenaltyMinutes?: number; // deducted when lateIn is true and latePenaltyEnabled is true
  minBreakMinutes?: number; // minimum break/lunch minutes (0 = off)
  clockInOutGapMinutes?: number; // minimum gap between punches in minutes (0 = off)
  forgotClockOutMode?: ForgotClockOutMode; // default 'Leave open'
  forcedGpsEnabled?: boolean; // Phase 3 — not enforced yet
  cameraRequiredEnabled?: boolean; // Phase 3 — not enforced yet
  customFieldLabels?: CustomFieldLabels; // A1-A5 free-text labels shown on User form
  employeeEditNoteEnabled?: boolean; // retain 45 days
  employeeEditNoteRetainDays?: number; // default 45
  requireNoteOnClockIn?: boolean; // Enter Note When Clock In

  // Cloud persistence & multi-tenant ownership metadata
  ownerUid?: string;
  companyStatus?: 'active' | 'pending_deletion';
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string;
  updatedBy?: string;
}

export interface UserPermissions {
  allowEditOwnTime: boolean;
  allowComments: boolean;
  allowApproveRecords: boolean;
  allowViewReports: boolean;
  viewOwnPayRate: boolean;
  allowAddEntryRequest: boolean;
  allowAddAbsenceRequest: boolean;
  allowSeeWhoIsIn: boolean;
  accessCompanySettings: boolean;
  accessUsers: boolean;
  accessNotifications: boolean;
}

export type CloudAccountStatus = 'active' | 'invited' | 'disabled' | 'archived' | 'removed';

export interface AppUser {
  id: string;
  companyId: string;
  firstName: string;
  lastName: string;
  fullName: string;
  username: string;
  /** Never stored in Firestore or localStorage; used only transiently in isolated demo mode. */
  password?: string;
  employeeNumber: string;
  email: string;
  mobilePhone: string;
  departmentId: string;
  role: Role;
  status: UserStatus;
  accountStatus?: CloudAccountStatus;
  archived: boolean;
  anonymized?: boolean;
  inviteId?: string;
  hireDate: string;
  employmentType: 'Full Time' | 'Part Time';
  rateType: 'Hourly' | 'Salary';
  payRate: number;
  timezone: string; // 'Company default' or IANA timezone
  autoLunchMode: UserAutoLunchMode;
  autoLunchMinutes: number;
  autoLunchAfterHours: number;
  permissions: UserPermissions;

  // Phase 2 — Per-user Overtime, Self Notifications & Custom Fields
  overtimeRuleEnabled?: boolean; // default true
  overtimeRuleId?: string; // empty/undefined = company default rule
  employeeSelfNotifications?: boolean; // default true (Part F2)
  customFields?: UserCustomFields; // A1-A5 values (Part G2)

  // Cloud persistence metadata
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string;
  updatedBy?: string;
  lastLoginAt?: string;
}

export interface AuditLogEvent {
  id: string;
  companyId: string;
  actorUid: string;
  actorName: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  createdAt: string;
}

export interface CompanyInvitation {
  id: string;
  companyId: string;
  companyName: string;
  email: string;
  emailLower: string;
  fullName: string;
  firstName: string;
  lastName: string;
  username: string;
  employeeNumber: string;
  role: Role;
  departmentId: string;
  employmentType: 'Full Time' | 'Part Time';
  rateType: 'Hourly' | 'Salary';
  payRate: number;
  permissions: UserPermissions;
  status: 'pending' | 'accepted' | 'revoked';
  invitedBy: string;
  acceptedByUid?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalHistoryEntry {
  id: string;
  companyId: string;
  entryId: string;
  userId: string;
  actorUid: string;
  actorRole: string;
  action: string;
  note?: string;
  createdAt: string;
}

export interface SyncStatusState {
  state: 'idle' | 'loading' | 'saving' | 'saved' | 'offline' | 'error';
  message?: string;
  lastSyncedAt?: string;
  retryable?: boolean;
}

export interface MigrationReport {
  imported: number;
  skipped: number;
  failed: number;
  errors: string[];
}

export interface Department {
  id: string;
  companyId: string;
  name: string;
  code: string;
  managerIds: string[];
  // Phase 2 — Track Department Hours (Part G1, default false)
  trackDepartmentHours?: boolean;
}

export interface TimeRecord {
  id: string;
  companyId: string;
  userId: string;
  date: string; // YYYY-MM-DD
  recordType: RecordType;
  // Work fields
  rawTimeIn?: string;
  rawTimeOut?: string;
  timeIn?: string; // HH:mm (rounded)
  timeOut?: string; // HH:mm (rounded)
  lunchStart?: string; // HH:mm (explicit from sheet)
  lunchEnd?: string; // HH:mm (explicit from sheet)
  workingNow?: boolean;
  savedWorkedHours?: number; // locked-in net hours at save time per D6
  savedLunchDeductedMins?: number;
  lateIn?: boolean;
  earlyOut?: boolean;
  shiftId?: string; // Phase 2 — linked shift if scheduled or selected
  // Absence fields
  absenceType?: AbsenceType;
  absenceHours?: number;
  isPaid?: boolean;
  ptoTypeId?: string;
  ptoNegativeOverride?: boolean;
  ptoOverrideBy?: string;
  // Adjustment fields
  adjustmentType?: AdjustmentType;
  adjustmentOp?: AdjustmentOperation;
  adjustmentValue?: number;
  // Shared
  comment?: string;
  employeeEditNote?: string;
  employeeEditNoteAt?: string;
  approvedByManager: boolean;
  approvedByEmployee: boolean;
  requestStatus?: 'Approved' | 'Pending' | 'Denied';
  // Phase 2 — Locked OT/DT snapshot for Fully Approved or Edit-Locked records (Part C3)
  lockedRegHours?: number;
  lockedOtHours?: number;
  lockedDtHours?: number;
  lockedOtMultiplier?: number;
  lockedDtMultiplier?: number;
  createdAt: string;
}

// ============================================================================
// PHASE 2 — 14-EVENT NOTIFICATIONS (PART F)
// ============================================================================

export type NotificationEventType =
  | 'Clock IN'
  | 'Clock OUT'
  | 'Late IN'
  | 'Early OUT'
  | 'Forgot Clock In'
  | 'Forgot Clock Out'
  | 'Single Shift Clock IN'
  | 'Single Shift Clock OUT'
  | 'Before Overtime'
  | 'After Overtime'
  | 'Manager Approve Timecard'
  | 'Employee Approve Timecard'
  | 'Daily Total'
  | 'Weekly Total';

export interface NotificationEventRule {
  enabled: boolean;
  toEmployee: boolean;
  toManagers: boolean; // routes to employee's direct department manager(s)
  toAdmins: boolean;
  personEmails?: string; // listed set of persons (comma-separated emails)
}

export interface NotificationSettings {
  companyId: string;
  masterEnabled: boolean;
  extraEmails: string;
  events: Record<NotificationEventType, NotificationEventRule>;
}

export interface NotificationLog {
  id: string;
  companyId: string;
  timestamp: string;
  event: string;
  employeeName: string;
  userId: string;
  recipients: string[];
  details: string;
}
