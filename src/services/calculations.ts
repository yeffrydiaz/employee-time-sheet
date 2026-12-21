import {
  AppUser,
  ApprovalMode,
  Company,
  DateFormatType,
  OvertimeRule,
  PtoAccrualFrequency,
  PtoAccrualRule,
  PtoBalanceSummary,
  PtoCarryoverEntry,
  PtoType,
  RoundingDirection,
  RoundingMinutes,
  Shift,
  TimeFormatType,
  TimeRecord,
  TimeTotalsFormat,
} from '../types/timeclock';

// ============================================================================
// TIME PARSING, ROUNDING & FORMATTING
// ============================================================================

export function parseTimeMinutes(timeStr?: string): number | null {
  if (!timeStr || !timeStr.includes(':')) return null;
  const parts = timeStr.trim().split(':');
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  if (isNaN(h) || isNaN(m)) return null;
  return h * 60 + m;
}

export const parseTimeToMinutes = parseTimeMinutes;

export function minutesToHHMM(totalMinutes: number): string {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function roundTimeMinutes(
  minutes: number,
  direction: RoundingDirection,
  interval: RoundingMinutes
): number {
  if (!interval || interval <= 1) return minutes;
  if (direction === 'UP') {
    return Math.ceil(minutes / interval) * interval;
  }
  if (direction === 'DOWN') {
    return Math.floor(minutes / interval) * interval;
  }
  return Math.round(minutes / interval) * interval;
}

export function roundTimeHHMM(
  hhmm: string | undefined,
  direction: RoundingDirection,
  interval: RoundingMinutes
): string {
  const mins = parseTimeMinutes(hhmm);
  if (mins === null) return hhmm || '';
  return minutesToHHMM(roundTimeMinutes(mins, direction, interval));
}

export function detectShiftFlags(
  timeIn: string | undefined,
  timeOut: string | undefined,
  company: Company,
  shift?: Shift | null
): { lateIn: boolean; earlyOut: boolean } {
  const inMins = parseTimeMinutes(timeIn);
  const outMins = parseTimeMinutes(timeOut);
  const shiftStartMins = parseTimeMinutes(shift?.startTime || company.defaultShiftStart || '09:00');
  const shiftEndMins = parseTimeMinutes(shift?.stopTime || company.defaultShiftEnd || '17:00');

  const lateIn =
    inMins !== null && shiftStartMins !== null ? inMins > shiftStartMins + 5 : false;

  let earlyOut = false;
  if (inMins !== null && outMins !== null && shiftEndMins !== null) {
    const adjustedOut = outMins < inMins ? outMins + 1440 : outMins;
    if (adjustedOut < 1440) {
      earlyOut = adjustedOut < shiftEndMins;
    }
  }
  return { lateIn, earlyOut };
}

export function formatTimeDisplay(hhmm: string | undefined, format: TimeFormatType): string {
  if (!hhmm) return '—';
  const mins = parseTimeMinutes(hhmm);
  if (mins === null) return hhmm;
  const h24 = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  if (format === '24-hour') {
    return `${String(h24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

export function formatDateISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseISODateLocal(iso: string): Date {
  const [y, m, d] = (iso || '').split('-').map(Number);
  if (!y || !m || !d) return new Date();
  return new Date(y, m - 1, d);
}

export function addDaysISO(iso: string, deltaDays: number): string {
  const dt = parseISODateLocal(iso);
  dt.setDate(dt.getDate() + deltaDays);
  return formatDateISO(dt);
}

export function listDatesInRange(fromDate: string, toDate: string): string[] {
  if (!fromDate || !toDate || fromDate > toDate) return [];
  const dates: string[] = [];
  let cur = fromDate;
  let guard = 0;
  while (cur <= toDate && guard < 400) {
    dates.push(cur);
    cur = addDaysISO(cur, 1);
    guard++;
  }
  return dates;
}

export function formatDateDisplay(iso: string, format: DateFormatType): string {
  if (!iso || !iso.includes('-')) return iso || '—';
  const [y, m, d] = iso.split('-');
  if (format === 'Canada') {
    return `${y}-${m}-${d}`;
  }
  if (format === 'UK') {
    return `${d}/${m}/${y}`;
  }
  return `${m}/${d}/${y}`;
}

export function getDayOfWeekShort(iso: string): string {
  const dt = parseISODateLocal(iso);
  return dt.toLocaleDateString('en-US', { weekday: 'short' });
}

export function formatHoursDisplay(hours: number, format: TimeTotalsFormat): string {
  const safe = Number.isFinite(hours) ? hours : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const totalMinutes = Math.round(abs * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;

  if (format === '2:30') {
    return `${sign}${h}:${String(m).padStart(2, '0')}`;
  }
  if (format === '2h 30m') {
    return `${sign}${h}h ${String(m).padStart(2, '0')}m`;
  }
  if (format === '2.500') {
    return `${sign}${abs.toFixed(3)}`;
  }
  return `${sign}${abs.toFixed(2)}`;
}

export const formatHours = formatHoursDisplay;

export function formatCurrency(amount: number, symbol: string): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  return `${sign}${symbol || '$'}${abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

// ============================================================================
// EDIT LOCK ENGINE (PART E)
// ============================================================================

export const EDIT_LOCK_TOOLTIP = 'Locked by Edit Lock — ask an Admin to lift it.';

export function isRecordEditLocked(
  record: Pick<TimeRecord, 'date'>,
  company: Company,
  todayISOOverride?: string
): boolean {
  const mode = company.editLockMode || 'Off';
  if (mode === 'Off') return false;
  if (mode === 'Fixed Date') {
    if (!company.editLockFixedDate) return false;
    return record.date <= company.editLockFixedDate;
  }
  if (mode === 'Dynamic') {
    const days = Math.max(0, Number(company.editLockDynamicDays ?? 90));
    const todayISO = todayISOOverride || formatDateISO(new Date());
    const thresholdDate = addDaysISO(todayISO, -days);
    return record.date < thresholdDate;
  }
  return false;
}

export function describeEditLockStatus(company: Company, todayISOOverride?: string): string {
  const mode = company.editLockMode || 'Off';
  if (mode === 'Off') return 'Edit Lock: Off';
  if (mode === 'Fixed Date') {
    if (!company.editLockFixedDate) return 'Edit Lock: Fixed Date (no date set)';
    return `Edit Lock: Fixed Date (on or before ${formatDateDisplay(company.editLockFixedDate, company.dateFormat)})`;
  }
  const days = Math.max(0, Number(company.editLockDynamicDays ?? 90));
  const todayISO = todayISOOverride || formatDateISO(new Date());
  const thresholdISO = addDaysISO(todayISO, -days);
  return `Edit Lock: Dynamic (${days} days — older than ${formatDateDisplay(thresholdISO, company.dateFormat)})`;
}

// ============================================================================
// PAY PERIOD ENGINE
// ============================================================================

export interface PayPeriodRange {
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  start: string; // alias
  end: string; // alias
  label: string;
}

export function getPayPeriodForDate(company: Company, targetDateISO: string): PayPeriodRange {
  const target = parseISODateLocal(targetDateISO);
  const type = company.payPeriodType;

  if (type === 'Monthly') {
    const start = new Date(target.getFullYear(), target.getMonth(), 1);
    const end = new Date(target.getFullYear(), target.getMonth() + 1, 0);
    const sISO = formatDateISO(start);
    const eISO = formatDateISO(end);
    return {
      startDate: sISO,
      endDate: eISO,
      start: sISO,
      end: eISO,
      label: `${formatDateDisplay(sISO, company.dateFormat)} – ${formatDateDisplay(eISO, company.dateFormat)}`,
    };
  }

  if (type === 'Semi-Monthly') {
    const day = target.getDate();
    const start =
      day <= 15
        ? new Date(target.getFullYear(), target.getMonth(), 1)
        : new Date(target.getFullYear(), target.getMonth(), 16);
    const end =
      day <= 15
        ? new Date(target.getFullYear(), target.getMonth(), 15)
        : new Date(target.getFullYear(), target.getMonth() + 1, 0);
    const sISO = formatDateISO(start);
    const eISO = formatDateISO(end);
    return {
      startDate: sISO,
      endDate: eISO,
      start: sISO,
      end: eISO,
      label: `${formatDateDisplay(sISO, company.dateFormat)} – ${formatDateDisplay(eISO, company.dateFormat)}`,
    };
  }

  const periodDays = type === 'Weekly' ? 7 : 14;
  const anchor = parseISODateLocal(company.payPeriodStartDate || '2026-10-11');
  const utcTarget = Date.UTC(target.getFullYear(), target.getMonth(), target.getDate());
  const utcAnchor = Date.UTC(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
  const diffDays = Math.floor((utcTarget - utcAnchor) / 86400000);
  const cycleIndex = Math.floor(diffDays / periodDays);

  const start = new Date(
    anchor.getFullYear(),
    anchor.getMonth(),
    anchor.getDate() + cycleIndex * periodDays
  );
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + periodDays - 1);

  const sISO = formatDateISO(start);
  const eISO = formatDateISO(end);

  return {
    startDate: sISO,
    endDate: eISO,
    start: sISO,
    end: eISO,
    label: `${formatDateDisplay(sISO, company.dateFormat)} – ${formatDateDisplay(eISO, company.dateFormat)}`,
  };
}

export function stepPayPeriod(
  company: Company,
  currentStartISO: string,
  direction: -1 | 1
): PayPeriodRange {
  const cur = parseISODateLocal(currentStartISO);
  if (company.payPeriodType === 'Monthly') {
    const next = new Date(cur.getFullYear(), cur.getMonth() + direction, 1);
    return getPayPeriodForDate(company, formatDateISO(next));
  }
  if (company.payPeriodType === 'Semi-Monthly') {
    if (direction === 1) {
      const next =
        cur.getDate() <= 15
          ? new Date(cur.getFullYear(), cur.getMonth(), 16)
          : new Date(cur.getFullYear(), cur.getMonth() + 1, 1);
      return getPayPeriodForDate(company, formatDateISO(next));
    } else {
      const prev =
        cur.getDate() > 15
          ? new Date(cur.getFullYear(), cur.getMonth(), 1)
          : new Date(cur.getFullYear(), cur.getMonth() - 1, 16);
      return getPayPeriodForDate(company, formatDateISO(prev));
    }
  }
  const days = company.payPeriodType === 'Weekly' ? 7 : 14;
  const stepped = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + direction * days);
  return getPayPeriodForDate(company, formatDateISO(stepped));
}

export function getPayPeriodRange(
  company: Company,
  referenceDateISO: string,
  offsetPeriods = 0
): PayPeriodRange {
  let range = getPayPeriodForDate(company, referenceDateISO);
  if (offsetPeriods === 0) return range;
  const step: -1 | 1 = offsetPeriods < 0 ? -1 : 1;
  for (let i = 0; i < Math.abs(offsetPeriods); i++) {
    range = stepPayPeriod(company, range.startDate, step);
  }
  return range;
}

export function getCalendarWeekStartISO(dateISO: string, weekStartDay: number): string {
  const dt = parseISODateLocal(dateISO);
  const currentDow = dt.getDay();
  const diff = (currentDow - weekStartDay + 7) % 7;
  const weekStart = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - diff);
  return formatDateISO(weekStart);
}

export const getWeekStartDateStr = getCalendarWeekStartISO;

// ============================================================================
// WORK RECORD SNAPSHOT & ROUNDING / AUTO-LUNCH / SHIFT RULES
// ============================================================================

export function resolveAutoLunchRule(
  company: Company,
  user?: AppUser
): { enabled: boolean; deductMinutes: number; afterHours: number } {
  if (company.autoLunchMode === 'No') {
    return {
      enabled: false,
      deductMinutes: company.autoLunchMinutes,
      afterHours: company.autoLunchAfterHours,
    };
  }
  if (company.autoLunchMode === 'Yes') {
    return {
      enabled: true,
      deductMinutes: company.autoLunchMinutes,
      afterHours: company.autoLunchAfterHours,
    };
  }
  if (!user || user.autoLunchMode === 'Use company setting') {
    return {
      enabled: true,
      deductMinutes: company.autoLunchMinutes,
      afterHours: company.autoLunchAfterHours,
    };
  }
  if (user.autoLunchMode === 'No') {
    return {
      enabled: false,
      deductMinutes: user.autoLunchMinutes,
      afterHours: user.autoLunchAfterHours,
    };
  }
  return {
    enabled: true,
    deductMinutes: user.autoLunchMinutes,
    afterHours: user.autoLunchAfterHours,
  };
}

/**
 * Supports both Phase 1 positional call `(roundedIn, roundedOut, lunchStart, lunchEnd, workingNow, company, user, shift)`
 * AND object call. Applies Shift snap rules, Minimum Break Minutes, and Late Penalty when enabled.
 */
export function computeWorkRecordSnapshot(
  timeInInput: string | undefined,
  timeOutInput: string | undefined,
  lunchStart: string | undefined,
  lunchEnd: string | undefined,
  workingNow: boolean | undefined,
  company: Company,
  user?: AppUser,
  shift?: Shift | null,
  rawTimeInForSnap?: string,
  rawTimeOutForSnap?: string
): {
  workedHours: number;
  lunchDeductedMins: number;
  snappedTimeIn: string;
  snappedTimeOut: string;
} {
  if (!timeInInput) {
    return { workedHours: 0, lunchDeductedMins: 0, snappedTimeIn: '', snappedTimeOut: '' };
  }

  const rawInMins = parseTimeMinutes(rawTimeInForSnap || timeInInput);
  let inMins = parseTimeMinutes(timeInInput);
  if (inMins === null) {
    return { workedHours: 0, lunchDeductedMins: 0, snappedTimeIn: '', snappedTimeOut: '' };
  }

  const shiftStartMins = parseTimeMinutes(shift?.startTime || company.defaultShiftStart || '09:00');
  const shiftEndMins = parseTimeMinutes(shift?.stopTime || company.defaultShiftEnd || '17:00');

  // Phase 2 B1: Shift "If clock in before [time]" snap rule
  if (
    shift &&
    shift.ifClockInBeforeEnabled &&
    shift.ifClockInBeforeAction === 'Snap to shift time' &&
    shiftStartMins !== null &&
    rawInMins !== null
  ) {
    const beforeLimit = parseTimeMinutes(shift.ifClockInBeforeTime);
    if (beforeLimit !== null && rawInMins <= beforeLimit && inMins < shiftStartMins) {
      inMins = shiftStartMins;
    }
  }

  const snappedTimeIn = minutesToHHMM(inMins);

  if (workingNow || !timeOutInput) {
    return {
      workedHours: 0,
      lunchDeductedMins: 0,
      snappedTimeIn,
      snappedTimeOut: '',
    };
  }

  const rawOutMins = parseTimeMinutes(rawTimeOutForSnap || timeOutInput);
  let outMinsRaw = parseTimeMinutes(timeOutInput);
  if (outMinsRaw === null) {
    return {
      workedHours: 0,
      lunchDeductedMins: 0,
      snappedTimeIn,
      snappedTimeOut: '',
    };
  }

  // Phase 2 B1: Shift "If clock out after [time]" snap rule
  if (
    shift &&
    shift.ifClockOutAfterEnabled &&
    shift.ifClockOutAfterAction === 'Snap to shift time' &&
    shiftEndMins !== null &&
    rawOutMins !== null
  ) {
    const afterLimit = parseTimeMinutes(shift.ifClockOutAfterTime);
    if (afterLimit !== null && rawOutMins >= afterLimit && outMinsRaw > shiftEndMins) {
      outMinsRaw = shiftEndMins;
    }
  }

  const snappedTimeOut = minutesToHHMM(outMinsRaw);

  let outMins = outMinsRaw;
  if (outMins < inMins) {
    outMins += 1440; // overnight shift support
  }

  const grossMins = Math.max(0, outMins - inMins);

  let lunchDeductedMins = 0;
  const lsMins = parseTimeMinutes(lunchStart);
  const leMins = parseTimeMinutes(lunchEnd);
  if (lsMins !== null && leMins !== null) {
    let endL = leMins;
    if (endL < lsMins) endL += 1440;
    const explicitBreak = Math.max(0, endL - lsMins);
    const minBreak = Math.max(0, Number(company.minBreakMinutes || 0));
    lunchDeductedMins =
      explicitBreak > 0 && minBreak > 0 ? Math.max(explicitBreak, minBreak) : explicitBreak;
  } else {
    const rule = resolveAutoLunchRule(company, user);
    if (rule.enabled && grossMins > rule.afterHours * 60) {
      const minBreak = Math.max(0, Number(company.minBreakMinutes || 0));
      lunchDeductedMins = Math.max(rule.deductMinutes, minBreak);
    }
  }

  // Phase 2 G2: Late Penalty deduction when enabled and employee clocked in late
  let penaltyMins = 0;
  const lateIn = shiftStartMins !== null ? inMins > shiftStartMins + 5 : false;
  if (lateIn && company.latePenaltyEnabled && (company.latePenaltyMinutes || 0) > 0) {
    penaltyMins = Math.max(0, Number(company.latePenaltyMinutes || 0));
  }

  const netMins = Math.max(0, grossMins - lunchDeductedMins - penaltyMins);
  const workedHours = Math.round((netMins / 60) * 10000) / 10000;

  return {
    workedHours,
    lunchDeductedMins,
    snappedTimeIn,
    snappedTimeOut,
  };
}

// ============================================================================
// APPROVAL STATUS HELPERS
// ============================================================================

export function isRecordFullyApproved(
  r: TimeRecord,
  companyOrMode: Company | ApprovalMode
): boolean {
  if (r.requestStatus === 'Pending' || r.requestStatus === 'Denied') return false;
  const mode: ApprovalMode =
    typeof companyOrMode === 'string' ? companyOrMode : companyOrMode.approvalMode;
  if (mode === 'Off') return true;
  if (mode === 'Manager only') return r.approvedByManager;
  return r.approvedByManager && r.approvedByEmployee;
}

export function isRecordPendingApproval(
  r: TimeRecord,
  companyOrMode: Company | ApprovalMode
): boolean {
  if (r.requestStatus === 'Denied') return false;
  if (r.requestStatus === 'Pending') return true;
  const mode: ApprovalMode =
    typeof companyOrMode === 'string' ? companyOrMode : companyOrMode.approvalMode;
  if (mode === 'Off') return false;
  return !isRecordFullyApproved(r, mode);
}

// ============================================================================
// PHASE 2 — OVERTIME RULE ENGINE & RECORD EVALUATION (PART C)
// ============================================================================

export interface EvaluatedRecord {
  record: TimeRecord;
  workedHours: number;
  lunchDeductedMins: number;
  regHours: number;
  otHours: number;
  dtHours: number;
  otMultiplier: number;
  dtMultiplier: number;
  paidAbsenceHours: number;
  unpaidAbsenceHours: number;
  ptoHours: number; // alias of paidAbsenceHours
  hoursAdjustment: number;
  amountAdjustment: number;
  paidHours: number; // Reg + OT + DT + paidAbsenceHours + hoursAdjustment
  unpaidHours: number; // unpaidAbsenceHours
  totalHours: number; // paidHours + unpaidHours
  weightedPayHours: number; // Reg*1 + OT*otMult + DT*dtMult + paidAbsenceHours + hoursAdjustment
  isEditLocked: boolean;
}

export interface CalculatedSummary {
  regHours: number;
  otHours: number;
  dtHours: number;
  paidAbsenceHours: number;
  unpaidAbsenceHours: number;
  ptoHours: number;
  unpaidHours: number;
  hoursAdjustment: number;
  amountAdjustment: number;
  paidHours: number;
  totalPaidHours: number;
  totalHours: number;
  weightedPayHours: number;
}

export interface OvertimeEvaluationOptions {
  overtimeRules?: OvertimeRule[];
  ptoTypes?: PtoType[];
  ptoAccrualRules?: PtoAccrualRule[];
  todayISOOverride?: string;
}

export function buildFallbackDefaultOvertimeRule(company: Company): OvertimeRule {
  return {
    id: `ot_default_${company.id}`,
    companyId: company.id,
    name: 'Standard Weekly 40h Overtime',
    isDefault: true,
    type: company.calculateOvertimeWeekly === false ? 'Bi-weekly' : 'Weekly',
    thresholdHours: 40,
    otRateMultiplier: 1.5,
    doubleTimeEnabled: true,
    doubleTimeAfterHours: 336,
    doubleTimeMultiplier: 2.0,
    dailyOvertimeEnabled: Boolean(company.calculateDailyOvertime),
    dailyOvertimeThreshold: 8,
    dailyOvertimeMultiplier: 1.5,
    specialWeekDays: [],
    specialCalendarDays: [],
    dailyOtAutoClockOut: false,
    weeklyOtAutoClockOut: false,
  };
}

export function resolveUserOvertimeRule(
  user: AppUser | undefined,
  overtimeRules: OvertimeRule[] | undefined,
  company: Company
): OvertimeRule | null {
  if (user && user.overtimeRuleEnabled === false) {
    return null;
  }
  const rules = overtimeRules && overtimeRules.length > 0 ? overtimeRules : [];
  if (user?.overtimeRuleId) {
    const assigned = rules.find(r => r.id === user.overtimeRuleId);
    if (assigned) return assigned;
  }
  const defaultRule = rules.find(r => r.isDefault) || rules[0];
  if (defaultRule) return defaultRule;
  return buildFallbackDefaultOvertimeRule(company);
}

export function resolvePtoIncludeInOvertime(
  user: AppUser | undefined,
  record: TimeRecord,
  ptoTypes?: PtoType[],
  ptoAccrualRules?: PtoAccrualRule[]
): boolean {
  if (!user || !ptoAccrualRules || ptoAccrualRules.length === 0) return false;
  const matchedType = ptoTypes?.find(
    t =>
      (record.ptoTypeId && t.id === record.ptoTypeId) ||
      (record.absenceType && t.name.toLowerCase() === record.absenceType.toLowerCase())
  );
  if (!matchedType) return false;

  const userRule = ptoAccrualRules.find(
    ar => ar.scopeType === 'User' && ar.userId === user.id && ar.ptoTypeId === matchedType.id
  );
  if (userRule) return Boolean(userRule.includeInOvertimeCalc);

  const deptRule = ptoAccrualRules.find(
    ar =>
      ar.scopeType === 'Department' &&
      ar.departmentId === user.departmentId &&
      ar.ptoTypeId === matchedType.id
  );
  if (deptRule) return Boolean(deptRule.includeInOvertimeCalc);

  return false;
}

function round4(val: number): number {
  return Math.round(val * 10000) / 10000;
}

function overlapSegment(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  const s = Math.max(aStart, bStart);
  const e = Math.min(aEnd, bEnd);
  return Math.max(0, e - s);
}

/**
 * Single shared calculation function driving OT/DT across List View, Day View,
 * Dashboard, Reports, Payroll Summary, My Hours, and Punch Clock (Part C3).
 */
export function evaluateRecordsWithOvertime(
  allCompanyRecords: TimeRecord[],
  company: Company,
  usersById: Record<string, AppUser>,
  periodRangeOverride?: { fromDate?: string; toDate?: string; start?: string; end?: string },
  options?: OvertimeEvaluationOptions
): Map<string, EvaluatedRecord> {
  const result = new Map<string, EvaluatedRecord>();
  const todayISO = options?.todayISOOverride;

  const officialRecords = allCompanyRecords.filter(
    r => r.requestStatus !== 'Pending' && r.requestStatus !== 'Denied'
  );

  const byUserBucket = new Map<string, TimeRecord[]>();

  for (const r of officialRecords) {
    const user = usersById[r.userId];
    const rule = resolveUserOvertimeRule(user, options?.overtimeRules, company);

    let bucketKey: string;
    if (!rule) {
      bucketKey = `${r.userId}__no_ot__${r.date}`;
    } else if (rule.type === 'Day Only') {
      bucketKey = `${r.userId}__day__${r.date}`;
    } else if (rule.type === 'Bi-weekly') {
      const pStart = getPayPeriodForDate(company, r.date).startDate;
      bucketKey = `${r.userId}__biweekly__${pStart}`;
    } else {
      const wStart = getCalendarWeekStartISO(r.date, company.weekStartDay);
      bucketKey = `${r.userId}__weekly__${wStart}`;
    }

    const arr = byUserBucket.get(bucketKey);
    if (arr) {
      arr.push(r);
    } else {
      byUserBucket.set(bucketKey, [r]);
    }
  }

  for (const [, bucketRecs] of byUserBucket.entries()) {
    bucketRecs.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      const aIn = a.timeIn || '00:00';
      const bIn = b.timeIn || '00:00';
      if (aIn !== bIn) return aIn.localeCompare(bIn);
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });

    const sampleUser = usersById[bucketRecs[0].userId];
    const rule = resolveUserOvertimeRule(sampleUser, options?.overtimeRules, company);

    let weeklyPoolAccumulated = 0;
    let totalBucketWorkedAccumulated = 0;
    const dailySpecialPriorByDate: Record<string, number> = {};
    const dailyNormalPriorByDate: Record<string, number> = {};

    for (const rec of bucketRecs) {
      const user = usersById[rec.userId];
      const editLocked = isRecordEditLocked(rec, company, todayISO);
      const fullyApproved = isRecordFullyApproved(rec, company);

      if (rec.recordType === 'Work') {
        let worked = rec.savedWorkedHours;
        let lunchDeductedMins = rec.savedLunchDeductedMins;
        if (
          worked === undefined ||
          worked === null ||
          lunchDeductedMins === undefined ||
          lunchDeductedMins === null
        ) {
          const snap = computeWorkRecordSnapshot(
            rec.timeIn,
            rec.timeOut,
            rec.lunchStart,
            rec.lunchEnd,
            rec.workingNow,
            company,
            user
          );
          if (worked === undefined || worked === null) {
            worked = snap.workedHours;
          }
          if (lunchDeductedMins === undefined || lunchDeductedMins === null) {
            lunchDeductedMins = snap.lunchDeductedMins;
          }
        }
        if (rec.workingNow) {
          worked = 0;
          lunchDeductedMins = 0;
        }

        // Part C3: Approved or Edit-Locked records with saved OT/DT snapshots retain their saved totals
        if ((fullyApproved || editLocked) && rec.lockedRegHours !== undefined) {
          const regHours = round4(rec.lockedRegHours);
          const otHours = round4(rec.lockedOtHours || 0);
          const dtHours = round4(rec.lockedDtHours || 0);
          const otMultiplier = rec.lockedOtMultiplier ?? (rule?.otRateMultiplier || 1.5);
          const dtMultiplier = rec.lockedDtMultiplier ?? (rule?.doubleTimeMultiplier || 2.0);
          const paidHours = round4(regHours + otHours + dtHours);
          const weightedPayHours = round4(
            regHours + otHours * otMultiplier + dtHours * dtMultiplier
          );

          weeklyPoolAccumulated = round4(weeklyPoolAccumulated + regHours + otHours);
          totalBucketWorkedAccumulated = round4(totalBucketWorkedAccumulated + worked);
          dailyNormalPriorByDate[rec.date] = round4(
            (dailyNormalPriorByDate[rec.date] || 0) + worked
          );

          result.set(rec.id, {
            record: rec,
            workedHours: worked,
            lunchDeductedMins: lunchDeductedMins || 0,
            regHours,
            otHours,
            dtHours,
            otMultiplier,
            dtMultiplier,
            paidAbsenceHours: 0,
            unpaidAbsenceHours: 0,
            ptoHours: 0,
            hoursAdjustment: 0,
            amountAdjustment: 0,
            paidHours,
            unpaidHours: 0,
            totalHours: paidHours,
            weightedPayHours,
            isEditLocked: editLocked,
          });
          continue;
        }

        if (!rule || worked <= 0) {
          totalBucketWorkedAccumulated = round4(totalBucketWorkedAccumulated + worked);
          result.set(rec.id, {
            record: rec,
            workedHours: worked,
            lunchDeductedMins: lunchDeductedMins || 0,
            regHours: worked,
            otHours: 0,
            dtHours: 0,
            otMultiplier: rule?.otRateMultiplier ?? 1.5,
            dtMultiplier: rule?.doubleTimeMultiplier ?? 2.0,
            paidAbsenceHours: 0,
            unpaidAbsenceHours: 0,
            ptoHours: 0,
            hoursAdjustment: 0,
            amountAdjustment: 0,
            paidHours: worked,
            unpaidHours: 0,
            totalHours: worked,
            weightedPayHours: worked,
            isEditLocked: editLocked,
          });
          continue;
        }

        let regHours = 0;
        let otHours = 0;
        let dtHours = 0;
        let otWeightedSum = 0;
        let dtWeightedSum = 0;

        // STEP 1: Special Calendar Days & Special Week Days apply BEFORE the weekly rule
        let normalCandidateHours = worked;
        const calMatch = (rule.specialCalendarDays || []).find(sc => sc.date === rec.date);
        const dow = parseISODateLocal(rec.date).getDay();
        const weekDayMatch = !calMatch
          ? (rule.specialWeekDays || []).find(sw => sw.enabled && sw.dayOfWeek === dow)
          : undefined;

        const specialRule = calMatch
          ? {
              thresholdHours: Math.max(0, calMatch.thresholdHours),
              rateMultiplier: calMatch.rateMultiplier,
            }
          : weekDayMatch
          ? {
              thresholdHours: Math.max(0, weekDayMatch.thresholdHours),
              rateMultiplier: weekDayMatch.rateMultiplier,
            }
          : null;

        if (specialRule) {
          const priorSpecial = dailySpecialPriorByDate[rec.date] || 0;
          const afterSpecial = priorSpecial + worked;
          dailySpecialPriorByDate[rec.date] = round4(afterSpecial);

          const withinThreshold = overlapSegment(
            priorSpecial,
            afterSpecial,
            0,
            specialRule.thresholdHours
          );
          const aboveThreshold = overlapSegment(
            priorSpecial,
            afterSpecial,
            specialRule.thresholdHours,
            Infinity
          );

          normalCandidateHours = round4(withinThreshold);
          if (aboveThreshold > 0) {
            if (specialRule.rateMultiplier >= 2.0) {
              dtHours = round4(dtHours + aboveThreshold);
              dtWeightedSum += aboveThreshold * specialRule.rateMultiplier;
            } else {
              otHours = round4(otHours + aboveThreshold);
              otWeightedSum += aboveThreshold * specialRule.rateMultiplier;
            }
            totalBucketWorkedAccumulated = round4(totalBucketWorkedAccumulated + aboveThreshold);
          }
        }

        // STEP 2: Daily Overtime
        let weeklyCandidateHours = normalCandidateHours;
        if (normalCandidateHours > 0 && (rule.dailyOvertimeEnabled || rule.type === 'Day Only')) {
          const priorDayNormal = dailyNormalPriorByDate[rec.date] || 0;
          const afterDayNormal = priorDayNormal + normalCandidateHours;
          dailyNormalPriorByDate[rec.date] = round4(afterDayNormal);

          const dailyThresh = Math.max(0, rule.dailyOvertimeThreshold ?? 8);
          const dailyMult = rule.dailyOvertimeMultiplier ?? rule.otRateMultiplier ?? 1.5;

          const dayRegPart = overlapSegment(priorDayNormal, afterDayNormal, 0, dailyThresh);
          const dayOtPart = overlapSegment(priorDayNormal, afterDayNormal, dailyThresh, Infinity);

          weeklyCandidateHours = round4(dayRegPart);

          if (dayOtPart > 0) {
            const dtThresh = rule.doubleTimeEnabled
              ? Math.max(0, rule.doubleTimeAfterHours ?? 336)
              : Infinity;
            const bStart = totalBucketWorkedAccumulated;
            const bEnd = bStart + dayOtPart;
            const nonDtDaily = overlapSegment(bStart, bEnd, 0, dtThresh);
            const dtDaily = overlapSegment(bStart, bEnd, dtThresh, Infinity);

            if (nonDtDaily > 0) {
              if (dailyMult >= 2.0) {
                dtHours = round4(dtHours + nonDtDaily);
                dtWeightedSum += nonDtDaily * dailyMult;
              } else {
                otHours = round4(otHours + nonDtDaily);
                otWeightedSum += nonDtDaily * dailyMult;
              }
            }
            if (dtDaily > 0) {
              const dtMult = rule.doubleTimeMultiplier ?? 2.0;
              dtHours = round4(dtHours + dtDaily);
              dtWeightedSum += dtDaily * dtMult;
            }
            totalBucketWorkedAccumulated = round4(bEnd);
          }
        } else if (normalCandidateHours > 0) {
          dailyNormalPriorByDate[rec.date] = round4(
            (dailyNormalPriorByDate[rec.date] || 0) + normalCandidateHours
          );
        }

        // STEP 3: Weekly / Bi-weekly Threshold & Double Time
        if (weeklyCandidateHours > 0) {
          if (rule.type === 'Day Only') {
            regHours = round4(regHours + weeklyCandidateHours);
            totalBucketWorkedAccumulated = round4(
              totalBucketWorkedAccumulated + weeklyCandidateHours
            );
          } else {
            const regLimit = Math.max(0, rule.thresholdHours ?? 40);
            const dtLimit = rule.doubleTimeEnabled
              ? Math.max(regLimit, rule.doubleTimeAfterHours ?? 336)
              : Infinity;

            const wStart = weeklyPoolAccumulated;
            const wEnd = wStart + weeklyCandidateHours;

            const regCandidate = overlapSegment(wStart, wEnd, 0, regLimit);
            const overRegCandidate = overlapSegment(wStart, wEnd, regLimit, Infinity);

            const tStart = totalBucketWorkedAccumulated;
            const tMid = tStart + regCandidate;
            const tEnd = tMid + overRegCandidate;

            const actualReg = overlapSegment(tStart, tMid, 0, dtLimit);
            const dtFromReg = overlapSegment(tStart, tMid, dtLimit, Infinity);

            const actualWeeklyOt = overlapSegment(tMid, tEnd, 0, dtLimit);
            const dtFromWeeklyOt = overlapSegment(tMid, tEnd, dtLimit, Infinity);

            const wkOtMult = rule.otRateMultiplier ?? 1.5;
            const wkDtMult = rule.doubleTimeMultiplier ?? 2.0;

            regHours = round4(regHours + actualReg);
            if (actualWeeklyOt > 0) {
              if (wkOtMult >= 2.0) {
                dtHours = round4(dtHours + actualWeeklyOt);
                dtWeightedSum += actualWeeklyOt * wkOtMult;
              } else {
                otHours = round4(otHours + actualWeeklyOt);
                otWeightedSum += actualWeeklyOt * wkOtMult;
              }
            }

            const totalNewDt = dtFromReg + dtFromWeeklyOt;
            if (totalNewDt > 0) {
              dtHours = round4(dtHours + totalNewDt);
              dtWeightedSum += totalNewDt * wkDtMult;
            }

            weeklyPoolAccumulated = round4(wEnd);
            totalBucketWorkedAccumulated = round4(tEnd);
          }
        }

        const sumParts = round4(regHours + otHours + dtHours);
        if (Math.abs(sumParts - worked) > 0.0001) {
          regHours = Math.max(0, round4(worked - otHours - dtHours));
        }

        const effectiveOtMult =
          otHours > 0 ? round4(otWeightedSum / otHours) : (rule.otRateMultiplier ?? 1.5);
        const effectiveDtMult =
          dtHours > 0 ? round4(dtWeightedSum / dtHours) : (rule.doubleTimeMultiplier ?? 2.0);
        const paidHours = round4(regHours + otHours + dtHours);
        const weightedPayHours = round4(regHours + otWeightedSum + dtWeightedSum);

        result.set(rec.id, {
          record: rec,
          workedHours: worked,
          lunchDeductedMins: lunchDeductedMins || 0,
          regHours,
          otHours,
          dtHours,
          otMultiplier: effectiveOtMult,
          dtMultiplier: effectiveDtMult,
          paidAbsenceHours: 0,
          unpaidAbsenceHours: 0,
          ptoHours: 0,
          hoursAdjustment: 0,
          amountAdjustment: 0,
          paidHours,
          unpaidHours: 0,
          totalHours: paidHours,
          weightedPayHours,
          isEditLocked: editLocked,
        });
      } else if (rec.recordType === 'Absence') {
        const hrs = Math.max(0, Number(rec.absenceHours) || 0);
        const isPaid = rec.isPaid !== false;

        if (
          isPaid &&
          hrs > 0 &&
          resolvePtoIncludeInOvertime(user, rec, options?.ptoTypes, options?.ptoAccrualRules)
        ) {
          weeklyPoolAccumulated = round4(weeklyPoolAccumulated + hrs);
        }

        const paidHrs = isPaid ? hrs : 0;
        const unpaidHrs = isPaid ? 0 : hrs;

        result.set(rec.id, {
          record: rec,
          workedHours: 0,
          lunchDeductedMins: 0,
          regHours: 0,
          otHours: 0,
          dtHours: 0,
          otMultiplier: rule?.otRateMultiplier ?? 1.5,
          dtMultiplier: rule?.doubleTimeMultiplier ?? 2.0,
          paidAbsenceHours: paidHrs,
          unpaidAbsenceHours: unpaidHrs,
          ptoHours: paidHrs,
          hoursAdjustment: 0,
          amountAdjustment: 0,
          paidHours: paidHrs,
          unpaidHours: unpaidHrs,
          totalHours: paidHrs + unpaidHrs,
          weightedPayHours: paidHrs,
          isEditLocked: editLocked,
        });
      } else if (rec.recordType === 'Adjustment') {
        const val = Math.max(0, Number(rec.adjustmentValue) || 0);
        const signedVal = rec.adjustmentOp === 'Deduction' ? -val : val;
        const isHours = rec.adjustmentType !== 'Amount';
        const paidHrs = isHours ? signedVal : 0;

        result.set(rec.id, {
          record: rec,
          workedHours: 0,
          lunchDeductedMins: 0,
          regHours: 0,
          otHours: 0,
          dtHours: 0,
          otMultiplier: rule?.otRateMultiplier ?? 1.5,
          dtMultiplier: rule?.doubleTimeMultiplier ?? 2.0,
          paidAbsenceHours: 0,
          unpaidAbsenceHours: 0,
          ptoHours: 0,
          hoursAdjustment: isHours ? signedVal : 0,
          amountAdjustment: isHours ? 0 : signedVal,
          paidHours: paidHrs,
          unpaidHours: 0,
          totalHours: paidHrs,
          weightedPayHours: paidHrs,
          isEditLocked: editLocked,
        });
      }
    }
  }

  for (const r of allCompanyRecords) {
    if (!result.has(r.id)) {
      result.set(r.id, {
        record: r,
        workedHours: 0,
        lunchDeductedMins: 0,
        regHours: 0,
        otHours: 0,
        dtHours: 0,
        otMultiplier: 1.5,
        dtMultiplier: 2.0,
        paidAbsenceHours: 0,
        unpaidAbsenceHours: 0,
        ptoHours: 0,
        hoursAdjustment: 0,
        amountAdjustment: 0,
        paidHours: 0,
        unpaidHours: 0,
        totalHours: 0,
        weightedPayHours: 0,
        isEditLocked: isRecordEditLocked(r, company, todayISO),
      });
    }
  }

  void periodRangeOverride;
  return result;
}

export function summarizeEvaluatedRecords(evals: EvaluatedRecord[]): CalculatedSummary {
  let regHours = 0;
  let otHours = 0;
  let dtHours = 0;
  let paidAbsenceHours = 0;
  let unpaidAbsenceHours = 0;
  let hoursAdjustment = 0;
  let amountAdjustment = 0;
  let weightedPayHours = 0;

  for (const ev of evals) {
    if (ev.record.requestStatus === 'Pending' || ev.record.requestStatus === 'Denied') continue;
    regHours += ev.regHours;
    otHours += ev.otHours;
    dtHours += ev.dtHours;
    paidAbsenceHours += ev.paidAbsenceHours;
    unpaidAbsenceHours += ev.unpaidAbsenceHours;
    hoursAdjustment += ev.hoursAdjustment;
    amountAdjustment += ev.amountAdjustment;
    weightedPayHours += ev.weightedPayHours;
  }

  const paidHours = round4(regHours + otHours + dtHours + paidAbsenceHours + hoursAdjustment);
  const unpaidHours = round4(unpaidAbsenceHours);
  const totalHours = round4(paidHours + unpaidHours);

  return {
    regHours: round4(regHours),
    otHours: round4(otHours),
    dtHours: round4(dtHours),
    paidAbsenceHours: round4(paidAbsenceHours),
    unpaidAbsenceHours: round4(unpaidAbsenceHours),
    ptoHours: round4(paidAbsenceHours),
    unpaidHours,
    hoursAdjustment: round4(hoursAdjustment),
    amountAdjustment: Math.round(amountAdjustment * 100) / 100,
    paidHours,
    totalPaidHours: paidHours,
    totalHours,
    weightedPayHours: round4(weightedPayHours),
  };
}

// ============================================================================
// PHASE 2 — PTO ACCRUALS & BALANCES ENGINE (PART D)
// ============================================================================

export function resolveUserPtoAccrualRule(
  user: AppUser,
  ptoTypeId: string,
  accrualRules: PtoAccrualRule[]
): PtoAccrualRule | null {
  const userRule = accrualRules.find(
    r => r.scopeType === 'User' && r.userId === user.id && r.ptoTypeId === ptoTypeId
  );
  if (userRule) return userRule;
  const deptRule = accrualRules.find(
    r =>
      r.scopeType === 'Department' &&
      r.departmentId === user.departmentId &&
      r.ptoTypeId === ptoTypeId
  );
  return deptRule || null;
}

export function calculateUserPtoBalances(params: {
  user: AppUser;
  ptoTypes: PtoType[];
  accrualRules: PtoAccrualRule[];
  carryovers: PtoCarryoverEntry[];
  allCompanyRecords: TimeRecord[];
  evaluatedMap: Map<string, EvaluatedRecord>;
  asOfDateISO?: string;
}): PtoBalanceSummary[] {
  const {
    user,
    ptoTypes,
    accrualRules,
    carryovers,
    allCompanyRecords,
    evaluatedMap,
    asOfDateISO,
  } = params;

  const todayISO = asOfDateISO || formatDateISO(new Date());
  const todayDate = parseISODateLocal(todayISO);
  const yearStartISO = `${todayDate.getFullYear()}-01-01`;
  const effectiveStartISO =
    user.hireDate && user.hireDate > yearStartISO ? user.hireDate : yearStartISO;
  const startDate = parseISODateLocal(effectiveStartISO);

  const officialUserRecords = allCompanyRecords.filter(
    r =>
      r.userId === user.id &&
      r.requestStatus !== 'Pending' &&
      r.requestStatus !== 'Denied'
  );

  let totalWorkedHours = 0;
  let totalOvertimeHours = 0;
  for (const r of officialUserRecords) {
    if (r.recordType === 'Work') {
      const ev = evaluatedMap.get(r.id);
      if (ev) {
        totalWorkedHours += ev.workedHours;
        totalOvertimeHours += ev.otHours + ev.dtHours;
      }
    }
  }

  const diffDays = Math.floor(
    (Date.UTC(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate()) -
      Date.UTC(startDate.getFullYear(), startDate.getMonth(), startDate.getDate())) /
      86400000
  );

  return ptoTypes.map(ptoType => {
    const rule = resolveUserPtoAccrualRule(user, ptoType.id, accrualRules);
    const carryEntry = carryovers.find(
      c => c.userId === user.id && c.ptoTypeId === ptoType.id
    );
    const carryover = round4(carryEntry?.carryoverHours || 0);
    const frequency: PtoAccrualFrequency = rule?.frequency || 'No Award';
    const award = Math.max(0, Number(rule?.awardAmount || 0));

    let accrued = 0;
    if (frequency === 'No Award') {
      accrued = 0;
    } else if (frequency === 'Yearly Allotment') {
      accrued = !user.hireDate || user.hireDate <= todayISO ? award : 0;
    } else if (frequency === 'Monthly') {
      if (diffDays >= 0) {
        const months =
          (todayDate.getFullYear() - startDate.getFullYear()) * 12 +
          (todayDate.getMonth() - startDate.getMonth()) +
          1;
        accrued = Math.max(0, Math.min(12, months)) * award;
      }
    } else if (frequency === 'Weekly') {
      if (diffDays >= 0) {
        const weeks = Math.floor(diffDays / 7) + 1;
        accrued = weeks * award;
      }
    } else if (frequency === 'Daily') {
      if (diffDays >= 0) {
        accrued = (diffDays + 1) * award;
      }
    } else if (frequency === 'Based On Hours Worked') {
      accrued = totalWorkedHours * award;
    } else if (frequency === 'Based On Overtime Hours') {
      accrued = totalOvertimeHours * award;
    } else if (frequency === 'Manually Entered') {
      accrued =
        carryEntry?.manualAwardHours !== undefined
          ? Number(carryEntry.manualAwardHours)
          : award;
    }

    const used = officialUserRecords
      .filter(
        r =>
          r.recordType === 'Absence' &&
          ((r.ptoTypeId && r.ptoTypeId === ptoType.id) ||
            (r.absenceType || '').toLowerCase() === ptoType.name.toLowerCase())
      )
      .reduce((acc, r) => acc + (Number(r.absenceHours) || 0), 0);

    const roundedAccrued = Math.round(accrued * 100) / 100;
    const roundedUsed = Math.round(used * 100) / 100;
    const balance = Math.round((carryover + roundedAccrued - roundedUsed) * 100) / 100;

    return {
      userId: user.id,
      ptoTypeId: ptoType.id,
      ptoTypeName: ptoType.name,
      color: ptoType.color,
      paidDefault: ptoType.paidDefault,
      frequency,
      carryover,
      accrued: roundedAccrued,
      used: roundedUsed,
      balance,
      includeInOvertimeCalc: Boolean(rule?.includeInOvertimeCalc),
    };
  });
}
