import React, { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import {
  Printer,
  Loader2,
  Clock,
  CheckCircle2,
  Utensils,
  Undo2,
  Redo2,
  PenTool,
  Type,
  LogIn,
  LogOut,
  Plus,
  Lock,
  X,
  AlertTriangle,
  Download,
  FileText,
  HelpCircle,
  Settings,
  DollarSign,
  Calendar,
  ChevronDown,
  ChevronUp,
  Sun,
  Moon,
  ShieldCheck,
  Palmtree,
  CalendarClock,
} from 'lucide-react';
import SignatureCanvas from 'react-signature-canvas';
import { AppUser, Company, Shift, TimeRecord } from '../types/timeclock';
import { generateVectorTimesheetPDF, triggerPrintAndDownloadPDF } from '../services/pdfExport';
import {
  createAbsenceEntries,
  createWorkEntries,
  getCompanyById,
  getOvertimeEvaluationOptions,
  getPtoRequests,
  getPtoTypes,
  getShiftSchedules,
  getShifts,
  getTimeRecords,
  getTodayISO,
  getUserPtoBalances,
  getUsers,
  setRecordsApproval,
  signOutSession,
  submitPtoRequest,
  updateTimeRecord,
} from '../services/dataStore';
import { signOutCloudWorkspace } from '../services/cloudStore';
import { SyncStatusBanner } from './SyncStatusBanner';
import {
  addDaysISO,
  describeEditLockStatus,
  EDIT_LOCK_TOOLTIP,
  evaluateRecordsWithOvertime,
  formatDateDisplay,
  formatHours,
  formatTimeDisplay,
  getPayPeriodRange,
  isRecordEditLocked,
  isRecordFullyApproved,
  listDatesInRange,
  summarizeEvaluatedRecords,
} from '../services/calculations';
import {
  buildHolidayMapForDates,
  fetchPublicHolidaysFromAPI,
  getCustomHolidays,
} from '../services/holidays';

interface MyHoursScreenProps {
  user: AppUser;
  company: Company;
  onNavigate: (path: string) => void;
  onSignOut: () => void;
}

const UNPAID_LEAVE_OPTION = '__UNPAID_LEAVE__';

export default function MyHoursScreen({
  user: initialUser,
  company: initialCompany,
  onNavigate,
  onSignOut,
}: MyHoursScreenProps) {
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    const onStoreUpdated = () => setRefreshTick(t => t + 1);
    window.addEventListener('tsm-store-updated', onStoreUpdated);
    return () => window.removeEventListener('tsm-store-updated', onStoreUpdated);
  }, []);

  const company = useMemo(
    () => getCompanyById(initialCompany.id) || initialCompany,
    [initialCompany, refreshTick]
  );

  const user = useMemo(() => {
    const all = getUsers(company.id, { includeArchived: true });
    return all.find(u => u.id === initialUser.id) || initialUser;
  }, [company.id, initialUser, refreshTick]);

  const todayISO = getTodayISO();
  const initialPeriod = useMemo(
    () => getPayPeriodRange(company, todayISO, 0),
    [company, todayISO]
  );

  const [periodStart, setPeriodStart] = useState(initialPeriod.startDate);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [employeeEditNoteDraft, setEmployeeEditNoteDraft] = useState('');
  const [showPtoPanel, setShowPtoPanel] = useState(false);
  const editNoteInputRef = useRef<HTMLInputElement | null>(null);

  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      document.documentElement.classList.contains('dark') ||
      localStorage.getItem('theme') === 'dark'
    );
  });

  const toggleTheme = () => {
    const next = !isDark;
    setIsDark(next);
    document.documentElement.classList.toggle('dark', next);
    localStorage.setItem('theme', next ? 'dark' : 'light');
  };

  // Request modals
  const [showEntryRequestModal, setShowEntryRequestModal] = useState(false);
  const [reqDate, setReqDate] = useState(todayISO);
  const [reqTimeIn, setReqTimeIn] = useState('09:00');
  const [reqTimeOut, setReqTimeOut] = useState('17:00');
  const [reqComment, setReqComment] = useState('');
  const [reqError, setReqError] = useState('');

  const [showAbsenceRequestModal, setShowAbsenceRequestModal] = useState(false);
  const [absDate, setAbsDate] = useState(todayISO);
  const [absEndDate, setAbsEndDate] = useState(todayISO);
  const [absSelection, setAbsSelection] = useState<string>('');
  const [absHours, setAbsHours] = useState('8.00');
  const [absComment, setAbsComment] = useState('');
  const [absError, setAbsError] = useState('');

  // Signature state
  const [signatureMode, setSignatureMode] = useState<'draw' | 'type'>('draw');
  const [typedName, setTypedName] = useState(user.fullName);
  const [signature, setSignature] = useState('');
  const [sigDate, setSigDate] = useState(todayISO);
  const [canvasHistory, setCanvasHistory] = useState<any[]>([]);
  const [historyPointer, setHistoryPointer] = useState<number>(-1);
  const [isGeneratingPDF, setIsGeneratingPDF] = useState(false);
  const sigCanvas = useRef<SignatureCanvas>(null);

  // Mobile day card accordion state & refs
  const [expandedMobileDays, setExpandedMobileDays] = useState<number[]>([]);
  const mobileDayCardRefs = useRef<Record<number, HTMLDivElement | null>>({});

  const signatureDateWarning = useMemo(() => {
    if (!sigDate || !sigDate.includes('-')) return null;
    const [y, m, d] = sigDate.split('-').map(Number);
    if (!y || !m || !d) return null;
    const selectedMidnight = new Date(y, m - 1, d);
    const now = new Date();
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diffDays = Math.round(
      (selectedMidnight.getTime() - todayMidnight.getTime()) / (1000 * 60 * 60 * 24)
    );
    if (diffDays > 0) {
      return `Signature Date is set to a future date (${diffDays === 1 ? '1 day ahead' : `${diffDays} days ahead`}).`;
    }
    if (diffDays < -7) {
      return `Signature Date is more than 7 days in the past (${Math.abs(diffDays)} days ago).`;
    }
    return null;
  }, [sigDate]);

  const getCalculatedTimeOutInfo = useCallback(
    (record?: Pick<TimeRecord, 'timeIn' | 'lunchStart' | 'lunchEnd' | 'timeOut'> | null) => {
      if (!record?.timeIn || !record.timeIn.includes(':')) return null;
      const [inH, inM] = record.timeIn.split(':').map(Number);
      if (isNaN(inH) || isNaN(inM)) return null;
      const inMins = inH * 60 + inM;

      let lunchMins = company.minLunchMinutes || 30;
      if (record.lunchStart && record.lunchEnd && record.lunchStart.includes(':') && record.lunchEnd.includes(':')) {
        const [lsH, lsM] = record.lunchStart.split(':').map(Number);
        const [leH, leM] = record.lunchEnd.split(':').map(Number);
        if (!isNaN(lsH) && !isNaN(lsM) && !isNaN(leH) && !isNaN(leM)) {
          const diff = leH * 60 + leM - (lsH * 60 + lsM);
          if (diff > 0) {
            lunchMins = diff;
          }
        }
      }

      const targetOutMins = (inMins + 8 * 60 + lunchMins) % (24 * 60);
      const outH24 = Math.floor(targetOutMins / 60);
      const outM = targetOutMins % 60;
      const hhmm24 = `${String(outH24).padStart(2, '0')}:${String(outM).padStart(2, '0')}`;
      const period12 = outH24 >= 12 ? 'PM' : 'AM';
      const outH12 = outH24 % 12 === 0 ? 12 : outH24 % 12;
      const display12 = `${outH12}:${String(outM).padStart(2, '0')} ${period12}`;

      return {
        hhmm24,
        display12,
        lunchMins,
        lunchNote: `8h shift + ${lunchMins}m lunch`,
      };
    },
    [company.minLunchMinutes]
  );

  // Keyboard navigation refs for desktop table time cells
  const TIME_COLUMNS = ['timeIn', 'lunchStart', 'lunchEnd', 'timeOut'] as const;
  type TimeColumnKey = (typeof TIME_COLUMNS)[number];
  const timeCellRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const handleTimeCellKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>, rowIndex: number, colKey: TimeColumnKey, totalRows: number) => {
      const colIndex = TIME_COLUMNS.indexOf(colKey);
      if (colIndex === -1) return;

      let targetRow = rowIndex;
      let targetCol = colIndex;

      if (e.key === 'ArrowUp') {
        targetRow = rowIndex - 1;
      } else if (e.key === 'ArrowDown') {
        targetRow = rowIndex + 1;
      } else if (e.key === 'ArrowLeft' && (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !e.currentTarget.value)) {
        targetCol = colIndex - 1;
        if (targetCol < 0 && rowIndex > 0) {
          targetRow = rowIndex - 1;
          targetCol = TIME_COLUMNS.length - 1;
        }
      } else if (e.key === 'ArrowRight' && (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !e.currentTarget.value)) {
        targetCol = colIndex + 1;
        if (targetCol >= TIME_COLUMNS.length && rowIndex < totalRows - 1) {
          targetRow = rowIndex + 1;
          targetCol = 0;
        }
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        targetCol = e.key === 'ArrowLeft' ? colIndex - 1 : colIndex + 1;
        if (targetCol < 0 && rowIndex > 0) {
          targetRow = rowIndex - 1;
          targetCol = TIME_COLUMNS.length - 1;
        } else if (targetCol >= TIME_COLUMNS.length && rowIndex < totalRows - 1) {
          targetRow = rowIndex + 1;
          targetCol = 0;
        }
      } else {
        return;
      }

      if (targetRow < 0 || targetRow >= totalRows || targetCol < 0 || targetCol >= TIME_COLUMNS.length) {
        return;
      }

      const nextKey = `${targetRow}-${TIME_COLUMNS[targetCol]}`;
      const nextInput = timeCellRefs.current[nextKey];
      if (nextInput && !nextInput.disabled) {
        e.preventDefault();
        nextInput.focus();
        try {
          nextInput.select?.();
        } catch {
          // ignore select error on time inputs
        }
      }
    },
    []
  );

  const getWorkDayValidationWarning = useCallback((rec?: TimeRecord): string | null => {
    if (!rec) return null;
    const toMins = (t?: string) => {
      if (!t || !t.includes(':')) return null;
      const [h, m] = t.split(':').map(Number);
      if (isNaN(h) || isNaN(m)) return null;
      return h * 60 + m;
    };
    const inM = toMins(rec.timeIn);
    const outM = toMins(rec.timeOut);
    const lsM = toMins(rec.lunchStart);
    const leM = toMins(rec.lunchEnd);

    if (inM !== null && outM !== null && outM <= inM) {
      return 'Time Out must be later than Time In';
    }
    if ((lsM !== null && leM === null) || (lsM === null && leM !== null)) {
      return 'Enter both Lunch Start and Lunch End';
    }
    if (lsM !== null && leM !== null) {
      if (leM <= lsM) {
        return 'Lunch End must be later than Lunch Start';
      }
      const gap = leM - lsM;
      if (gap < 30) {
        return `Lunch break is ${gap} min — standard break policy requires at least 30 minutes`;
      }
    }
    return null;
  }, []);

  const numDays = company.payPeriodType === 'Weekly' ? 7 : 14;

  const periodDates = useMemo(() => {
    const list: { date: string; dayName: string }[] = [];
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    for (let i = 0; i < numDays; i++) {
      const dStr = addDaysISO(periodStart, i);
      const [y, m, d] = dStr.split('-').map(Number);
      const dt = new Date(y, m - 1, d);
      list.push({ date: dStr, dayName: days[dt.getDay()] });
    }
    return list;
  }, [periodStart, numDays]);

  const todayRowIndex = useMemo(
    () => periodDates.findIndex(p => p.date === todayISO),
    [periodDates, todayISO]
  );

  // Auto-expand today's card on mobile when period changes
  useEffect(() => {
    if (todayRowIndex >= 0) {
      setExpandedMobileDays([todayRowIndex]);
    } else {
      setExpandedMobileDays([0]);
    }
  }, [todayRowIndex, periodStart]);

  const toggleMobileDay = (idx: number) => {
    setExpandedMobileDays(prev =>
      prev.includes(idx) ? prev.filter(i => i !== idx) : [...prev, idx]
    );
  };

  const jumpToMobileDay = (idx: number) => {
    if (idx < 0 || idx >= periodDates.length) return;
    setExpandedMobileDays(prev => (prev.includes(idx) ? prev : [...prev, idx]));
    setTimeout(() => {
      mobileDayCardRefs.current[idx]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 50);
  };

  const periodRangeLabel = useMemo(() => {
    if (!periodDates.length) return '';
    const first = periodDates[0].date;
    const last = periodDates[periodDates.length - 1].date;
    const [sy, sm, sd] = first.split('-').map(Number);
    const [ey, em, ed] = last.split('-').map(Number);
    const sDt = new Date(sy, sm - 1, sd);
    const eDt = new Date(ey, em - 1, ed);
    const sMonth = sDt.toLocaleDateString('en-US', { month: 'short' });
    const eMonth = eDt.toLocaleDateString('en-US', { month: 'short' });
    if (sMonth === eMonth) {
      return `${sMonth} ${sDt.getDate()} – ${eDt.getDate()}, ${eDt.getFullYear()}`;
    }
    return `${sMonth} ${sDt.getDate()} – ${eMonth} ${eDt.getDate()}, ${eDt.getFullYear()}`;
  }, [periodDates]);

  const allCompanyRecords = useMemo(
    () => getTimeRecords(company.id),
    [company.id, refreshTick]
  );

  const [holidaySyncTick, setHolidaySyncTick] = useState(0);
  const highlightHolidays = company.highlightPublicHolidays !== false;
  const holidayCountry = company.holidayCountry || 'US';

  useEffect(() => {
    if (!highlightHolidays || !periodDates.length) return;
    const years = Array.from(
      new Set(periodDates.map(p => parseInt(p.date.slice(0, 4), 10)).filter(Boolean))
    );
    Promise.all(years.map(y => fetchPublicHolidaysFromAPI(y, holidayCountry))).then(() => {
      setHolidaySyncTick(t => t + 1);
    });
  }, [highlightHolidays, holidayCountry, periodDates]);

  const holidayMap = useMemo(() => {
    if (!highlightHolidays) return {};
    return buildHolidayMapForDates(
      periodDates.map(p => p.date),
      holidayCountry,
      getCustomHolidays()
    );
  }, [highlightHolidays, holidayCountry, periodDates, holidaySyncTick, refreshTick]);

  const otEvalOptions = useMemo(
    () => getOvertimeEvaluationOptions(company.id),
    [company.id, refreshTick]
  );

  const ptoTypes = useMemo(() => getPtoTypes(company.id), [company.id, refreshTick]);

  useEffect(() => {
    if (!absSelection && ptoTypes.length > 0) {
      const sick = ptoTypes.find(t => t.name === 'Sick') || ptoTypes[0];
      setAbsSelection(sick.id);
    }
  }, [absSelection, ptoTypes]);

  const ptoBalances = useMemo(
    () => getUserPtoBalances(company.id, user.id),
    [company.id, user.id, refreshTick]
  );

  const myPtoRequests = useMemo(
    () => getPtoRequests(company.id).filter(r => r.userId === user.id),
    [company.id, user.id, refreshTick]
  );

  const periodScheduledShiftsByDate = useMemo(() => {
    const start = periodDates[0]?.date || '';
    const end = periodDates[periodDates.length - 1]?.date || '';
    if (!start || !end) return {} as Record<string, Shift[]>;
    const shiftsMap: Record<string, Shift> = {};
    getShifts(company.id).forEach(s => {
      if (!s.archived) shiftsMap[s.id] = s;
    });
    const entries = getShiftSchedules(company.id, start, end).filter(
      e => e.userId === user.id
    );
    const byDate: Record<string, Shift[]> = {};
    entries.forEach(e => {
      const s = shiftsMap[e.shiftId];
      if (!s) return;
      if (!byDate[e.date]) byDate[e.date] = [];
      if (!byDate[e.date].some(existing => existing.id === s.id)) {
        byDate[e.date].push(s);
      }
    });
    return byDate;
  }, [company.id, user.id, periodDates, refreshTick]);

  const evaluatedMap = useMemo(
    () =>
      evaluateRecordsWithOvertime(
        allCompanyRecords,
        company,
        { [user.id]: user },
        undefined,
        otEvalOptions
      ),
    [allCompanyRecords, company, user, otEvalOptions]
  );

  const userPeriodRecords = useMemo(() => {
    const start = periodDates[0]?.date || '';
    const end = periodDates[periodDates.length - 1]?.date || '';
    return allCompanyRecords.filter(
      r => r.userId === user.id && r.date >= start && r.date <= end
    );
  }, [allCompanyRecords, user.id, periodDates]);

  const periodSummary = useMemo(() => {
    const evals = userPeriodRecords
      .map(r => evaluatedMap.get(r.id))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    return summarizeEvaluatedRecords(evals);
  }, [userPeriodRecords, evaluatedMap]);

  const over40PeriodHours = useMemo(
    () => Math.max(0, periodSummary.totalHours - 40),
    [periodSummary.totalHours]
  );
  const overtimeDisplayHours = useMemo(() => {
    if (user.overtimeRuleEnabled === false) return 0;
    return company.calculateOvertimeWeekly !== false
      ? periodSummary.otHours
      : over40PeriodHours;
  }, [
    user.overtimeRuleEnabled,
    company.calculateOvertimeWeekly,
    over40PeriodHours,
    periodSummary.otHours,
  ]);
  const doubleTimeDisplayHours = periodSummary.dtHours || 0;
  const isOvertimeStatus = overtimeDisplayHours > 0 || doubleTimeDisplayHours > 0;

  const canEditOwnTime = Boolean(user.permissions.allowEditOwnTime);
  const canRequestPtoOrAbsence =
    Boolean(user.permissions.allowAddAbsenceRequest) ||
    company.allowRequestPtoMode === 'In All Conditions';
  const showEmployeeApprove = company.approvalMode === 'Employee and Manager';
  const isAllowedBusinessPayUser =
    user.role === 'Admin' || user.role === 'Manager' || Boolean(user.permissions?.viewOwnPayRate);

  const editLockBanner = useMemo(
    () =>
      company.editLockMode && company.editLockMode !== 'Off'
        ? describeEditLockStatus(company, todayISO)
        : null,
    [company, todayISO]
  );

  const approvableRecordsInPeriod = useMemo(
    () =>
      userPeriodRecords.filter(
        r => r.requestStatus !== 'Pending' && r.requestStatus !== 'Denied'
      ),
    [userPeriodRecords]
  );

  const allApprovableEditLocked = useMemo(
    () =>
      approvableRecordsInPeriod.length > 0 &&
      approvableRecordsInPeriod.every(r => isRecordEditLocked(r, company, todayISO)),
    [approvableRecordsInPeriod, company, todayISO]
  );

  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [optionalHourlyWage, setOptionalHourlyWage] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(`tsm_optional_hourly_wage_${user.id}`);
      if (saved !== null) return saved;
    } catch {}
    return user.rateType === 'Hourly' && user.payRate > 0 ? String(user.payRate) : '';
  });

  useEffect(() => {
    try {
      const saved = localStorage.getItem(`tsm_optional_hourly_wage_${user.id}`);
      if (saved !== null) {
        setOptionalHourlyWage(saved);
      } else {
        setOptionalHourlyWage(
          user.rateType === 'Hourly' && user.payRate > 0 ? String(user.payRate) : ''
        );
      }
    } catch {}
  }, [user.id, user.payRate, user.rateType]);

  const handleHourlyWageChange = (val: string) => {
    setOptionalHourlyWage(val);
    try {
      localStorage.setItem(`tsm_optional_hourly_wage_${user.id}`, val);
    } catch {}
  };

  const parsedHourlyWage = useMemo(() => {
    if (!isAllowedBusinessPayUser) return 0;
    const num = parseFloat(optionalHourlyWage);
    return !isNaN(num) && num > 0 ? num : 0;
  }, [isAllowedBusinessPayUser, optionalHourlyWage]);

  const grossPayTotal = useMemo(() => {
    if (!isAllowedBusinessPayUser || parsedHourlyWage <= 0) return 0;
    return periodSummary.totalHours * parsedHourlyWage;
  }, [isAllowedBusinessPayUser, parsedHourlyWage, periodSummary.totalHours]);

  const handleWorkFieldEdit = (
    dateStr: string,
    existingRecord: TimeRecord | undefined,
    field: 'timeIn' | 'lunchStart' | 'lunchEnd' | 'timeOut' | 'comment',
    value: string
  ) => {
    if (!canEditOwnTime) return;
    setErrorMessage('');

    if (isRecordEditLocked(existingRecord ?? { date: dateStr }, company, todayISO)) {
      setErrorMessage(EDIT_LOCK_TOOLTIP);
      return;
    }

    if (existingRecord) {
      if (isRecordFullyApproved(existingRecord, company)) return;

      const resolvedEditNote =
        employeeEditNoteDraft.trim() || existingRecord.employeeEditNote || '';
      if (company.employeeEditNoteEnabled && !resolvedEditNote) {
        setErrorMessage(
          'An edit note is required when editing your time entry. Please enter your edit reason above first.'
        );
        editNoteInputRef.current?.focus();
        return;
      }

      const res = updateTimeRecord(
        company.id,
        existingRecord.id,
        { [field]: value },
        {
          editedByEmployee: true,
          employeeEditNote: resolvedEditNote || undefined,
        }
      );
      if ('error' in res) {
        setErrorMessage(res.error);
        return;
      }
      setRefreshTick(t => t + 1);
      setStatusMessage('Record updated (manager approval reset).');
    } else {
      const timeIn = field === 'timeIn' ? value : '09:00';
      const timeOut = field === 'timeOut' ? value : '17:00';
      const res = createWorkEntries(company.id, {
        userIds: [user.id],
        date: dateStr,
        timeIn,
        timeOut,
        lunchStart: field === 'lunchStart' ? value : '',
        lunchEnd: field === 'lunchEnd' ? value : '',
        comment: field === 'comment' ? value : '',
      });
      if ('error' in res) {
        setErrorMessage(res.error);
        return;
      }
      setRefreshTick(t => t + 1);
    }
  };

  const handleApproveMyTimecard = () => {
    setErrorMessage('');
    if (approvableRecordsInPeriod.length === 0) {
      setStatusMessage('No records in this period to approve.');
      return;
    }
    if (allApprovableEditLocked) {
      setErrorMessage(EDIT_LOCK_TOOLTIP);
      return;
    }
    const unlockedIds = approvableRecordsInPeriod
      .filter(r => !isRecordEditLocked(r, company, todayISO))
      .map(r => r.id);
    const res = setRecordsApproval(company.id, unlockedIds, { approvedByEmployee: true });
    if ('error' in res) {
      setErrorMessage(res.error);
      return;
    }
    setRefreshTick(t => t + 1);
    setStatusMessage('Your timecard for this period has been approved.');
  };

  const handleSubmitEntryRequest = (e: React.FormEvent) => {
    e.preventDefault();
    setReqError('');
    if (!user.permissions.allowAddEntryRequest) {
      setReqError('You do not have permission to request time entries.');
      return;
    }
    const res = createWorkEntries(company.id, {
      userIds: [user.id],
      date: reqDate,
      timeIn: reqTimeIn,
      timeOut: reqTimeOut,
      comment: reqComment,
      requestStatus: 'Pending',
    });
    if ('error' in res) {
      setReqError(res.error);
      return;
    }
    setShowEntryRequestModal(false);
    setReqComment('');
    setRefreshTick(t => t + 1);
    setStatusMessage('Entry request submitted (Pending manager approval).');
  };

  const selectedPtoTypeForModal = useMemo(
    () =>
      absSelection !== UNPAID_LEAVE_OPTION
        ? ptoTypes.find(t => t.id === absSelection) || null
        : null,
    [absSelection, ptoTypes]
  );

  const selectedPtoBalanceForModal = useMemo(
    () =>
      selectedPtoTypeForModal
        ? ptoBalances.find(b => b.ptoTypeId === selectedPtoTypeForModal.id) || null
        : null,
    [selectedPtoTypeForModal, ptoBalances]
  );

  const handleSubmitAbsenceRequest = (e: React.FormEvent) => {
    e.preventDefault();
    setAbsError('');
    if (!canRequestPtoOrAbsence) {
      setAbsError('You do not have permission to request absences.');
      return;
    }
    const hrs = parseFloat(absHours);
    if (isNaN(hrs) || hrs <= 0) {
      setAbsError('Hours per day must be greater than 0.');
      return;
    }
    const endD = absEndDate && absEndDate >= absDate ? absEndDate : absDate;

    if (absSelection === UNPAID_LEAVE_OPTION) {
      const dates = listDatesInRange(absDate, endD);
      if (dates.length === 0) {
        setAbsError('Please select a valid date range.');
        return;
      }
      for (const d of dates) {
        const res = createAbsenceEntries(company.id, {
          userIds: [user.id],
          date: d,
          absenceType: 'Unpaid Leave',
          hours: hrs,
          isPaid: false,
          comment: absComment,
          requestStatus: 'Pending',
          actorRole: user.role,
          actorName: user.fullName,
        });
        if ('error' in res) {
          setAbsError(res.error);
          return;
        }
      }
      setShowAbsenceRequestModal(false);
      setAbsComment('');
      setRefreshTick(t => t + 1);
      setStatusMessage('Unpaid Leave request submitted (Pending manager approval).');
      return;
    }

    const res = submitPtoRequest(company.id, {
      userId: user.id,
      ptoTypeId: absSelection,
      startDate: absDate,
      endDate: endD,
      hoursPerDay: hrs,
      note: absComment,
    });
    if ('error' in res) {
      setAbsError(res.error);
      return;
    }
    setShowAbsenceRequestModal(false);
    setAbsComment('');
    setShowPtoPanel(true);
    setRefreshTick(t => t + 1);
    setStatusMessage(
      `PTO request for ${res.request.totalHours.toFixed(2)} hrs of ${res.request.ptoTypeName} submitted (Pending approval).`
    );
  };

  // Signature helpers
  const handleCanvasEnd = () => {
    if (!sigCanvas.current) return;
    const data = sigCanvas.current.toData();
    const nextHist = canvasHistory.slice(0, historyPointer + 1);
    nextHist.push(data);
    setCanvasHistory(nextHist);
    setHistoryPointer(nextHist.length - 1);
    setSignature(sigCanvas.current.toDataURL());
  };

  const handleUndo = () => {
    if (!sigCanvas.current || historyPointer <= 0) {
      if (historyPointer === 0) {
        sigCanvas.current?.clear();
        setHistoryPointer(-1);
        setSignature('');
      }
      return;
    }
    const nextPtr = historyPointer - 1;
    setHistoryPointer(nextPtr);
    sigCanvas.current.clear();
    sigCanvas.current.fromData(canvasHistory[nextPtr]);
    setSignature(sigCanvas.current.toDataURL());
  };

  const handleRedo = () => {
    if (!sigCanvas.current || historyPointer >= canvasHistory.length - 1) return;
    const nextPtr = historyPointer + 1;
    setHistoryPointer(nextPtr);
    sigCanvas.current.clear();
    sigCanvas.current.fromData(canvasHistory[nextPtr]);
    setSignature(sigCanvas.current.toDataURL());
  };

  const handleClearSignature = () => {
    sigCanvas.current?.clear();
    setCanvasHistory([]);
    setHistoryPointer(-1);
    setSignature('');
  };

  const buildMyHoursPdf = () => {
    const rows = periodDates.map(({ date: dStr, dayName }) => {
      const dayRecords = userPeriodRecords.filter(r => r.date === dStr);
      const workRec = dayRecords.find(r => r.recordType === 'Work');
      const otherRecs = dayRecords.filter(r => r.recordType !== 'Work');

      const evalWork = workRec ? evaluatedMap.get(workRec.id) : undefined;
      const otherHours = otherRecs.reduce((acc, r) => {
        const ev = evaluatedMap.get(r.id);
        return acc + (ev ? ev.totalHours : 0);
      }, 0);
      const totalDayHours = (evalWork ? evalWork.totalHours : 0) + otherHours;

      const noteParts: string[] = [];
      if (workRec?.comment) noteParts.push(workRec.comment);
      otherRecs.forEach(r => {
        if (r.recordType === 'Absence') {
          noteParts.push(`${r.absenceType || 'Absence'} (${(r.absenceHours || 0).toFixed(2)}h)`);
        } else {
          noteParts.push(
            `${r.adjustmentOp || 'Adjustment'} (${(r.adjustmentValue || 0).toFixed(2)})`
          );
        }
      });

      return {
        day: dayName,
        date: dStr,
        timeIn: workRec?.timeIn || '',
        lunchStart: workRec?.lunchStart || '',
        lunchEnd: workRec?.lunchEnd || '',
        timeOut: workRec?.timeOut || '',
        totalHours: formatHours(totalDayHours, company.timeTotalsFormat),
        notes: noteParts.join('; '),
      };
    });

    let sigImg = signature;
    if (signatureMode === 'draw' && sigCanvas.current && !sigCanvas.current.isEmpty()) {
      sigImg = sigCanvas.current.toDataURL('image/png');
    }

    return generateVectorTimesheetPDF({
      companyName: company.name,
      periodType: company.payPeriodType,
      periodRangeLabel: periodRangeLabel || periodStart,
      periodStart,
      employeeName: user.fullName,
      employeeEmail: user.email,
      rows,
      totalPeriodHours: periodSummary.totalHours,
      regularPeriodHours: periodSummary.regHours,
      overtimePeriodHours: overtimeDisplayHours,
      signatureDataUrl: sigImg,
      typedSignature: signatureMode === 'type' ? (typedName || user.fullName) : '',
      signatureDate: sigDate || todayISO,
    });
  };

  const handleExportPDF = async () => {
    setIsGeneratingPDF(true);
    try {
      const pdf = buildMyHoursPdf();
      const filename = `Timesheet_${user.fullName.replace(/\s+/g, '_')}_${periodStart}.pdf`;
      pdf.save(filename);
      setStatusMessage(`Exported ${filename}`);
    } catch (e) {
      console.error('Export PDF error:', e);
    } finally {
      setIsGeneratingPDF(false);
    }
  };

  const handlePrint = async () => {
    setIsGeneratingPDF(true);
    try {
      const pdf = buildMyHoursPdf();
      const filename = `Timesheet_${user.fullName.replace(/\s+/g, '_')}_${periodStart}.pdf`;
      triggerPrintAndDownloadPDF(pdf, filename);
      setStatusMessage(`Prepared print view & downloaded ${filename}`);
    } catch (e) {
      console.error('Print error:', e);
    } finally {
      setIsGeneratingPDF(false);
    }
  };

  const formatDateParts = (dStr: string) => {
    if (!dStr || !dStr.includes('-')) return { monthShort: '', dayNum: dStr, yearSuffix: '' };
    const [y, m, d] = dStr.split('-').map(Number);
    const currentYear = new Date().getFullYear();
    const dt = new Date(y, m - 1, d);
    return {
      monthShort: dt.toLocaleDateString('en-US', { month: 'short' }),
      dayNum: String(d),
      yearSuffix: y !== currentYear ? `, ${y}` : '',
    };
  };

  const isAdminOrManager = user.role === 'Admin' || user.role === 'Manager';

  return (
    <main className="app-canvas-bg min-h-screen text-slate-900 dark:text-slate-100 pb-24 md:pb-12 print:bg-white print:p-0">
      {/* Clean 3-Zone Top Navigation Bar */}
      <header className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800 px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8 print:hidden">
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 flex items-center gap-2.5"
        >
          <span className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shadow-xs">
            <Clock className="w-4 h-4" />
          </span>
          <span>Time Sheet Manager</span>
        </button>

        {/* Zone 2: Primary Navigation Links (Desktop) */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-semibold text-slate-600 dark:text-slate-400">
          <button
            type="button"
            onClick={() => onNavigate('/clock')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Punch Clock
          </button>
          <span className="text-indigo-600 dark:text-indigo-400 border-b-2 border-indigo-600 dark:border-indigo-400 py-5 whitespace-nowrap shrink-0">
            My Hours
          </span>
          {isAdminOrManager && (
            <button
              type="button"
              onClick={() => onNavigate('/admin')}
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Admin Console
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('/account')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Account
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Web Sheet
          </button>
        </nav>

        {/* Zone 3: Account Sign Out / Theme */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={async () => {
              await signOutCloudWorkspace();
              signOutSession();
              onSignOut();
            }}
            className="min-h-[40px] px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 rounded-xl transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5 text-rose-500" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      <div id="my-hours-sheet-content" className="max-w-7xl mx-auto px-3 sm:px-5 lg:px-8 py-4 sm:py-6 space-y-4 sm:space-y-6 print:p-0 print:max-w-full">
        <SyncStatusBanner />
        {statusMessage && (
          <div
            role="status"
            className="p-3.5 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/80 rounded-2xl text-xs sm:text-sm font-semibold text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-3 print:hidden"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>{statusMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusMessage('')}
              className="p-1 rounded-lg text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50"
              aria-label="Dismiss status message"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="p-3.5 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800/80 rounded-2xl text-xs sm:text-sm font-semibold text-rose-800 dark:text-rose-200 flex items-center justify-between gap-3 print:hidden"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>{errorMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMessage('')}
              className="p-1 rounded-lg text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50"
              aria-label="Dismiss error message"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Main Sheet Card */}
        <div className="bg-white dark:bg-slate-900 shadow-xs rounded-2xl p-4 sm:p-6 lg:p-8 border border-slate-200/80 dark:border-slate-800 print:shadow-none print:border-none print:p-0">
          {/* Workspace Context & Action Toolbar (Below Header, Hidden on Print) */}
          <div className="mb-6 pb-4 border-b border-slate-100 dark:border-slate-800/80 flex flex-col lg:flex-row lg:items-center justify-between gap-3 print:hidden">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 flex-wrap">
              <span className="font-bold text-slate-900 dark:text-white">{user.fullName}</span>
              <span aria-hidden="true">·</span>
              <span>{user.role}</span>
              <span aria-hidden="true">·</span>
              <span>{company.name}</span>
              {!canEditOwnTime && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-600 dark:text-amber-400 font-semibold">Read-Only Timecard</span>
                </>
              )}
              {editLockBanner && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    title={EDIT_LOCK_TOOLTIP}
                    className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-semibold"
                  >
                    <Lock className="w-3 h-3 shrink-0" />
                    <span>{editLockBanner}</span>
                  </span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('/clock')}
                className="min-h-[40px] px-3.5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Punch Clock</span>
              </button>

              <button
                type="button"
                onClick={() => setShowPtoPanel(v => !v)}
                className={`min-h-[40px] px-3 py-2 text-xs font-semibold rounded-xl transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  showPtoPanel
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                }`}
              >
                <Palmtree className="w-3.5 h-3.5" />
                <span>PTO Balances</span>
              </button>

              {user.permissions.allowAddEntryRequest && (
                <button
                  type="button"
                  onClick={() => setShowEntryRequestModal(true)}
                  className="min-h-[40px] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 rounded-xl transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>Entry Request</span>
                </button>
              )}

              {canRequestPtoOrAbsence && (
                <button
                  type="button"
                  onClick={() => {
                    setAbsEndDate(absDate);
                    setAbsError('');
                    setShowAbsenceRequestModal(true);
                  }}
                  className="min-h-[40px] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 rounded-xl transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>Absence / PTO Request</span>
                </button>
              )}

              {showEmployeeApprove && (
                <button
                  type="button"
                  onClick={handleApproveMyTimecard}
                  disabled={allApprovableEditLocked}
                  title={allApprovableEditLocked ? EDIT_LOCK_TOOLTIP : undefined}
                  className="min-h-[40px] px-3.5 py-2 text-xs font-bold text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 border border-emerald-200 dark:border-emerald-800/80 rounded-xl transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Approve Timecard</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleExportPDF}
                disabled={isGeneratingPDF}
                title="Download formatted A4 PDF timesheet"
                className="hidden sm:flex min-h-[40px] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {isGeneratingPDF ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Export PDF</span>
              </button>

              <button
                type="button"
                onClick={handlePrint}
                disabled={isGeneratingPDF}
                title="Print timesheet and save PDF copy"
                className="hidden sm:flex min-h-[40px] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {isGeneratingPDF ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Printer className="w-3.5 h-3.5" />
                )}
                <span>Print</span>
              </button>

              {isAllowedBusinessPayUser && (
                <button
                  type="button"
                  onClick={() => setShowSettingsModal(true)}
                  title="Compensation & Wage Settings"
                  className="min-h-[40px] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Settings className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>Wage Settings</span>
                </button>
              )}
            </div>
          </div>

          {/* Collapsible Employee PTO Balances & Submitted Requests Panel (Phase 2 Part D) */}
          {showPtoPanel && (
            <div className="mb-6 p-4 rounded-2xl bg-slate-50/90 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80 space-y-4 print:hidden">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <Palmtree className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <h2 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                    My PTO Balances (Carryover + Accrued − Used = Balance)
                  </h2>
                </div>
                <div className="flex items-center gap-2">
                  {canRequestPtoOrAbsence && (
                    <button
                      type="button"
                      onClick={() => {
                        setAbsEndDate(absDate);
                        setAbsError('');
                        setShowAbsenceRequestModal(true);
                      }}
                      className="px-2.5 py-1 rounded-lg text-xs font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200 dark:border-indigo-800"
                    >
                      + Request PTO
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowPtoPanel(false)}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    aria-label="Close PTO panel"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900">
                <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400 font-semibold">
                    <tr>
                      <th className="px-3 py-2 text-left">PTO Type</th>
                      <th className="px-3 py-2 text-right">Carryover</th>
                      <th className="px-3 py-2 text-right">Accrued</th>
                      <th className="px-3 py-2 text-right">Used</th>
                      <th className="px-3 py-2 text-right">Available Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {ptoBalances.map(b => (
                      <tr key={b.ptoTypeId}>
                        <td className="px-3 py-2 font-semibold text-slate-800 dark:text-slate-200">
                          {b.ptoTypeName}{' '}
                          <span className="text-[10px] font-normal text-slate-400">
                            ({b.paidDefault ? 'Paid' : 'Unpaid'})
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          {b.carryover.toFixed(2)}h
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          {b.accrued.toFixed(2)}h
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          {b.used.toFixed(2)}h
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-mono tabular-nums font-bold ${
                            b.balance < 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {b.balance.toFixed(2)}h
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {myPtoRequests.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Recent PTO Requests
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-900 text-xs">
                    {myPtoRequests.slice(0, 6).map(req => (
                      <div
                        key={req.id}
                        className="px-3 py-2 flex items-center justify-between gap-2 flex-wrap"
                      >
                        <div className="text-slate-700 dark:text-slate-300">
                          <strong className="font-bold text-slate-900 dark:text-white">
                            {req.ptoTypeName}
                          </strong>{' '}
                          ·{' '}
                          <span className="font-mono tabular-nums">
                            {formatDateDisplay(req.startDate, company.dateFormat)}
                            {req.endDate !== req.startDate
                              ? ` – ${formatDateDisplay(req.endDate, company.dateFormat)}`
                              : ''}
                          </span>{' '}
                          ·{' '}
                          <span className="font-mono tabular-nums font-semibold">
                            {req.totalHours.toFixed(2)} hrs
                          </span>
                          {req.note ? ` · ${req.note}` : ''}
                        </div>
                        <span
                          className={`font-bold ${
                            req.status === 'Approved'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : req.status === 'Denied'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {req.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Required Employee Edit Note Bar when Company Policy Requires It (Phase 2 Part G2) */}
          {canEditOwnTime && company.employeeEditNoteEnabled && (
            <div className="mb-5 p-3.5 rounded-2xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-800/70 flex flex-col sm:flex-row sm:items-center gap-2.5 print:hidden">
              <div className="text-xs font-semibold text-indigo-900 dark:text-indigo-200 shrink-0">
                Required Edit Note{' '}
                <span className="text-indigo-600 dark:text-indigo-400 font-normal">
                  (retained {company.employeeEditNoteRetainDays ?? 45} days):
                </span>
              </div>
              <input
                ref={editNoteInputRef}
                type="text"
                value={employeeEditNoteDraft}
                onChange={e => setEmployeeEditNoteDraft(e.target.value)}
                placeholder="Enter reason before editing an existing timecard row..."
                className="flex-1 min-h-[38px] px-3 py-1.5 text-xs border border-indigo-200 dark:border-indigo-800 rounded-xl bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          )}

          <div className="text-center mb-6 sm:mb-8">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight text-balance">
              {company.name}
            </h1>
            <p className="text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400 mt-1">
              Employee Timecard · {company.payPeriodType} Period · {periodRangeLabel}
            </p>
          </div>

          {/* Employee Info Header: Fixed Employee Name (read-only), Email, Period Starting */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6 mb-6 sm:mb-8 pb-6 border-b border-slate-200/80 dark:border-slate-800">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                Employee Name
              </label>
              <input
                type="text"
                value={user.fullName}
                readOnly
                disabled
                className="w-full min-h-[44px] px-3.5 py-2 text-base font-bold text-slate-900 dark:text-white bg-slate-100/80 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl cursor-not-allowed"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                Account Email
              </label>
              <input
                type="email"
                value={user.email}
                readOnly
                disabled
                className="w-full min-h-[44px] px-3.5 py-2 text-base font-medium text-slate-900 dark:text-white bg-slate-100/80 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl cursor-not-allowed"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                  Period Starting
                </label>
                <span className="text-xs font-semibold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                  {periodRangeLabel}
                </span>
              </div>
              <input
                type="date"
                value={periodStart}
                onChange={e => setPeriodStart(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white bg-slate-50/60 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          {/* =========================================================================
              MOBILE VIEW (<768px): HORIZONTAL DATE SCROLLER + COLLAPSIBLE DAY CARDS
              ========================================================================= */}
          <div className="md:hidden print:hidden mb-8">
            <div className="mb-3 flex items-center justify-between gap-2 flex-wrap">
              <div className="text-xs font-semibold text-slate-600 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
                <span>
                  Total{' '}
                  <strong
                    className={`font-mono tabular-nums font-extrabold ${
                      isOvertimeStatus
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-indigo-600 dark:text-indigo-400'
                    }`}
                  >
                    {formatHours(periodSummary.totalHours, company.timeTotalsFormat)}h
                  </strong>
                </span>
                {isOvertimeStatus && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-rose-600 dark:text-rose-400 font-mono tabular-nums font-bold">
                      +{formatHours(overtimeDisplayHours, company.timeTotalsFormat)} OT
                    </span>
                  </>
                )}
                {isAllowedBusinessPayUser && parsedHourlyWage > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-700 dark:text-emerald-400 font-mono tabular-nums font-bold">
                      {company.currencySymbol}
                      {grossPayTotal.toLocaleString('en-US', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </span>
                  </>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {todayRowIndex >= 0 && (
                  <button
                    type="button"
                    onClick={() => jumpToMobileDay(todayRowIndex)}
                    className="min-h-[44px] px-3 py-1.5 text-xs font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-900/40 rounded-xl border border-indigo-200/80 dark:border-indigo-800 flex items-center gap-1.5 active:scale-95 whitespace-nowrap shrink-0"
                  >
                    <Calendar className="w-3.5 h-3.5" />
                    <span>Today</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (expandedMobileDays.length === periodDates.length) {
                      setExpandedMobileDays([]);
                    } else {
                      setExpandedMobileDays(periodDates.map((_, idx) => idx));
                    }
                  }}
                  className="min-h-[44px] px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-xl active:scale-95 whitespace-nowrap shrink-0"
                >
                  {expandedMobileDays.length === periodDates.length ? 'Collapse All' : 'Expand All'}
                </button>
              </div>
            </div>

            {/* Horizontal Date Scroller */}
            <div
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-3 mb-2 -mx-1 px-1"
              aria-label="Jump to day in period"
            >
              {periodDates.map(({ date: dStr, dayName }, idx) => {
                const isToday = dStr === todayISO;
                const isOpen = expandedMobileDays.includes(idx);
                const dayRecs = userPeriodRecords.filter(r => r.date === dStr);
                const hasLogged = dayRecs.length > 0;
                const { dayNum } = formatDateParts(dStr);
                return (
                  <button
                    key={`mobile-scroller-${dStr}`}
                    type="button"
                    onClick={() => jumpToMobileDay(idx)}
                    className={`min-w-[50px] min-h-[54px] px-2.5 py-1.5 rounded-xl flex flex-col items-center justify-center shrink-0 transition-all active:scale-95 border ${
                      isToday
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                        : isOpen
                          ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100'
                          : hasLogged
                            ? 'bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70'
                            : 'bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-400 border-slate-200/80 dark:border-slate-700/80'
                    }`}
                  >
                    <span className="text-[10px] font-semibold opacity-80 leading-none">
                      {dayName.slice(0, 3)}
                    </span>
                    <span className="text-sm font-extrabold font-mono tabular-nums mt-1 leading-none">
                      {dayNum}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Mobile Day Accordion Cards */}
            <div className="space-y-3">
              {periodDates.map(({ date: dStr, dayName }, rowIdx) => {
                const isToday = dStr === todayISO;
                const isExpanded = expandedMobileDays.includes(rowIdx);
                const holiday = holidayMap[dStr];
                const dayRecords = userPeriodRecords.filter(r => r.date === dStr);
                const workRec = dayRecords.find(r => r.recordType === 'Work');
                const otherRecs = dayRecords.filter(r => r.recordType !== 'Work');

                const isEditLocked = isRecordEditLocked(
                  workRec ?? { date: dStr },
                  company,
                  todayISO
                );
                const isApprovedLocked = workRec
                  ? isRecordFullyApproved(workRec, company)
                  : false;
                const isLocked = isEditLocked || isApprovedLocked;
                const lockReasonTitle = isEditLocked
                  ? EDIT_LOCK_TOOLTIP
                  : 'Fully approved records are locked — unapprove to edit.';
                const isPendingReq = workRec?.requestStatus === 'Pending';
                const rowEditable = canEditOwnTime && !isLocked && !isPendingReq;
                const dayWarn = getWorkDayValidationWarning(workRec);
                const dayShifts = periodScheduledShiftsByDate[dStr] || [];

                const evalWork = workRec ? evaluatedMap.get(workRec.id) : undefined;
                const otherHours = otherRecs.reduce((acc, r) => {
                  const ev = evaluatedMap.get(r.id);
                  return acc + (ev ? ev.totalHours : 0);
                }, 0);
                const totalDayHours = (evalWork ? evalWork.totalHours : 0) + otherHours;
                const { monthShort, dayNum, yearSuffix } = formatDateParts(dStr);

                return (
                  <div
                    key={`mobile-card-${dStr}`}
                    ref={el => {
                      mobileDayCardRefs.current[rowIdx] = el;
                    }}
                    className={`bg-white dark:bg-slate-800/90 rounded-2xl transition-all ${
                      isToday
                        ? 'border-2 border-indigo-600 dark:border-indigo-500 ring-2 ring-indigo-500/15'
                        : dayWarn
                          ? 'border border-amber-400 dark:border-amber-600/80'
                          : 'border border-slate-200/90 dark:border-slate-700/80'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleMobileDay(rowIdx)}
                      className="w-full min-h-[54px] p-3.5 flex items-center justify-between text-left focus:outline-none"
                    >
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <span className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
                          {dayName}
                        </span>
                        <span className="inline-flex items-baseline gap-1">
                          <span className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                            {monthShort}
                          </span>
                          <span className="text-lg font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
                            {dayNum}
                          </span>
                          {yearSuffix && (
                            <span className="text-xs font-semibold text-slate-400">{yearSuffix}</span>
                          )}
                        </span>
                        {isToday && (
                          <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400">
                            · Today
                          </span>
                        )}
                        {holiday && (
                          <span className="text-xs font-semibold text-violet-600 dark:text-violet-400">
                            · {holiday.name}
                          </span>
                        )}
                        {dayShifts.map(sh => (
                          <span
                            key={sh.id}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400"
                          >
                            <CalendarClock className="w-3 h-3 shrink-0" />
                            <span>{sh.name}</span>
                          </span>
                        ))}
                      </div>

                      <div className="flex items-center gap-2">
                        {isLocked && (
                          <span title={lockReasonTitle} className="inline-flex items-center">
                            <Lock
                              className={`w-3.5 h-3.5 ${
                                isEditLocked
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                            />
                          </span>
                        )}
                        {isPendingReq && (
                          <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                            Pending
                          </span>
                        )}
                        <span
                          className={`text-xs font-extrabold font-mono tabular-nums ${
                            totalDayHours > 0
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {workRec?.workingNow
                            ? 'Active'
                            : `${formatHours(totalDayHours, company.timeTotalsFormat)} hrs`}
                        </span>
                        <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-700/60 flex items-center justify-center text-slate-500 dark:text-slate-300">
                          {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                        </div>
                      </div>
                    </button>

                    {!isExpanded && (workRec?.timeIn || workRec?.timeOut || otherRecs.length > 0) && (
                      <div className="px-3.5 pb-3 pt-2 border-t border-slate-100 dark:border-slate-700/50 text-xs text-slate-600 dark:text-slate-300 flex items-center justify-between flex-wrap gap-2">
                        <div className="flex items-center gap-3 font-mono tabular-nums">
                          {workRec && (
                            <>
                              <span>In: <strong className="text-slate-900 dark:text-white">{workRec.timeIn || '—'}</strong></span>
                              <span>Out: <strong className="text-slate-900 dark:text-white">{workRec.timeOut || '—'}</strong></span>
                            </>
                          )}
                          {otherRecs.map(or => (
                            <span key={or.id} className="text-indigo-600 dark:text-indigo-300 font-sans font-semibold">
                              {or.recordType === 'Absence' ? or.absenceType : 'Adjustment'}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {isExpanded && (
                      <div className="p-3.5 pt-3 border-t border-slate-100 dark:border-slate-700/60 space-y-3">
                        {/* Time In / Time Out (Crisp White) */}
                        <div className="grid grid-cols-2 gap-2.5">
                          <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                            <label className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1 mb-1">
                              <LogIn className="w-3 h-3 shrink-0" />
                              <span>Time In</span>
                            </label>
                            <input
                              type="time"
                              value={workRec?.timeIn || ''}
                              disabled={!rowEditable}
                              readOnly={!rowEditable}
                              title={isLocked ? lockReasonTitle : undefined}
                              onChange={e => handleWorkFieldEdit(dStr, workRec, 'timeIn', e.target.value)}
                              className="mobile-time-input time-input-mono w-full min-h-[40px] text-lg font-black font-mono tabular-nums text-slate-900 dark:text-white bg-transparent border-none p-0 focus:ring-0 disabled:opacity-60"
                            />
                          </div>

                          <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                            <label className="text-[11px] font-bold text-rose-700 dark:text-rose-400 flex items-center gap-1 mb-1">
                              <LogOut className="w-3 h-3 shrink-0" />
                              <span>Time Out</span>
                            </label>
                            <input
                              type="time"
                              value={workRec?.timeOut || ''}
                              disabled={!rowEditable}
                              readOnly={!rowEditable}
                              title={isLocked ? lockReasonTitle : undefined}
                              onChange={e => handleWorkFieldEdit(dStr, workRec, 'timeOut', e.target.value)}
                              className="mobile-time-input time-input-mono w-full min-h-[40px] text-lg font-black font-mono tabular-nums text-slate-900 dark:text-white bg-transparent border-none p-0 focus:ring-0 disabled:opacity-60"
                            />
                          </div>
                        </div>

                        {/* Lunch Start / Lunch End (Strict #FEF9C3 Light Yellow) */}
                        <div className="grid grid-cols-2 gap-2.5">
                          <div className="p-2.5 rounded-xl bg-[#FEF9C3] dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70">
                            <label className="text-[11px] font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1 mb-1">
                              <Utensils className="w-3 h-3 shrink-0" />
                              <span>Lunch Start</span>
                            </label>
                            <input
                              type="time"
                              value={workRec?.lunchStart || ''}
                              disabled={!rowEditable}
                              readOnly={!rowEditable}
                              title={isLocked ? lockReasonTitle : undefined}
                              onChange={e => handleWorkFieldEdit(dStr, workRec, 'lunchStart', e.target.value)}
                              className="mobile-time-input time-input-mono w-full min-h-[38px] text-base font-bold font-mono tabular-nums text-slate-900 dark:text-amber-100 bg-transparent border-none p-0 focus:ring-0 disabled:opacity-60"
                            />
                          </div>

                          <div className="p-2.5 rounded-xl bg-[#FEF9C3] dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70">
                            <label className="text-[11px] font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1 mb-1">
                              <Utensils className="w-3 h-3 shrink-0" />
                              <span>Lunch End</span>
                            </label>
                            <input
                              type="time"
                              value={workRec?.lunchEnd || ''}
                              disabled={!rowEditable}
                              readOnly={!rowEditable}
                              title={isLocked ? lockReasonTitle : undefined}
                              onChange={e => handleWorkFieldEdit(dStr, workRec, 'lunchEnd', e.target.value)}
                              className="mobile-time-input time-input-mono w-full min-h-[38px] text-base font-bold font-mono tabular-nums text-slate-900 dark:text-amber-100 bg-transparent border-none p-0 focus:ring-0 disabled:opacity-60"
                            />
                          </div>
                        </div>

                        {/* Notes & Absences */}
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                            Shift Notes
                          </label>
                          <input
                            type="text"
                            value={workRec?.comment || ''}
                            disabled={!rowEditable}
                            readOnly={!rowEditable}
                            title={isLocked ? lockReasonTitle : undefined}
                            placeholder="Add shift note..."
                            onChange={e => handleWorkFieldEdit(dStr, workRec, 'comment', e.target.value)}
                            className="w-full min-h-[42px] px-3 py-2 text-sm text-slate-900 dark:text-white bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
                          />
                          {workRec?.employeeEditNote && (
                            <p className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 mt-1">
                              Edit note: {workRec.employeeEditNote}
                            </p>
                          )}
                        </div>

                        {otherRecs.length > 0 && (
                          <div className="space-y-1 pt-1">
                            {otherRecs.map(or => (
                              <div
                                key={or.id}
                                className="text-xs font-medium text-indigo-700 dark:text-indigo-300 flex items-center justify-between gap-2"
                              >
                                <span>
                                  {or.recordType === 'Absence'
                                    ? `${or.absenceType}: ${formatHours(or.absenceHours || 0, company.timeTotalsFormat)}h (${or.isPaid ? 'Paid' : 'Unpaid'})`
                                    : `Adjustment: ${or.adjustmentOp === 'Deduction' ? '-' : '+'}${or.adjustmentValue} ${or.adjustmentType}`}
                                  {or.comment ? ` · ${or.comment}` : ''}
                                </span>
                                {or.requestStatus === 'Pending' && (
                                  <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                                    Pending
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {dayWarn && (
                          <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-2">
                            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                            <span>{dayWarn}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* =========================================================================
              DESKTOP & PRINT 8-COLUMN TABLE VIEW (>=768px & Print)
              ========================================================================= */}
          <div className="hidden md:block print:block overflow-x-auto print:overflow-visible mb-8 border border-slate-200 dark:border-slate-800 rounded-2xl print:border-none print:rounded-none bg-white dark:bg-slate-900">
            <table className="w-full table-fixed divide-y divide-slate-200 dark:divide-slate-800 print:divide-gray-800">
              <thead className="bg-slate-50/80 dark:bg-slate-800/60 print:bg-transparent">
                <tr>
                  <th className="px-2.5 lg:px-3 py-3 text-left text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider w-[13%]">
                    Date
                  </th>
                  <th className="px-2.5 lg:px-3 py-3 text-left text-xs font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider w-[14%] bg-white dark:bg-slate-900">
                    <span className="flex items-center gap-1">
                      <LogIn className="w-3.5 h-3.5 text-emerald-600 shrink-0 inline" />
                      <span>Time In</span>
                    </span>
                  </th>
                  <th className="px-2 lg:px-3 py-3 text-left text-xs font-bold text-amber-900 dark:text-amber-200 uppercase tracking-wider w-[12.5%] bg-[#FEF9C3] dark:bg-amber-950/40">
                    <span className="flex items-center gap-1">
                      <Utensils className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300 shrink-0 inline" />
                      <span className="truncate">Lunch Start</span>
                    </span>
                  </th>
                  <th className="px-2 lg:px-3 py-3 text-left text-xs font-bold text-amber-900 dark:text-amber-200 uppercase tracking-wider w-[12.5%] bg-[#FEF9C3] dark:bg-amber-950/40">
                    <span className="flex items-center gap-1">
                      <Utensils className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300 shrink-0 inline" />
                      <span className="truncate">Lunch End</span>
                    </span>
                  </th>
                  <th className="px-2.5 lg:px-3 py-3 text-left text-xs font-bold text-rose-700 dark:text-rose-400 uppercase tracking-wider w-[14%] bg-white dark:bg-slate-900">
                    {(() => {
                      const todayWorkRec = userPeriodRecords.find(
                        r => r.date === todayISO && r.recordType === 'Work'
                      );
                      const todayCalcOut = getCalculatedTimeOutInfo(todayWorkRec);
                      return (
                        <div className="flex flex-col leading-tight">
                          <span className="flex items-center gap-1">
                            <LogOut className="w-3.5 h-3.5 text-rose-600 shrink-0 inline" />
                            <span>Time Out</span>
                          </span>
                          {todayCalcOut && (
                            <span
                              className="text-[10px] font-semibold normal-case tracking-normal text-rose-600/90 dark:text-rose-300/90 mt-0.5 print:hidden"
                              title={`Calculated clock-out time for today (${todayCalcOut.lunchNote})`}
                            >
                              Clock out: {todayCalcOut.display12}
                            </span>
                          )}
                        </div>
                      );
                    })()}
                  </th>
                  <th className="px-2 py-3 text-center text-xs font-extrabold text-slate-900 dark:text-white uppercase tracking-wider w-[9.5%] bg-white dark:bg-slate-900">
                    Total Hrs
                  </th>
                  <th className="px-2 py-3 text-center text-xs font-extrabold text-emerald-800 dark:text-emerald-300 uppercase tracking-wider w-[10.5%] bg-white dark:bg-slate-900">
                    Total Pay
                  </th>
                  <th className="px-2.5 lg:px-3 py-3 text-left text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider w-[14%] bg-white dark:bg-slate-900">
                    Notes
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 print:divide-gray-800">
                {periodDates.map(({ date: dStr, dayName }, rowIdx) => {
                  const isToday = dStr === todayISO;
                  const holiday = holidayMap[dStr];
                  const dayRecords = userPeriodRecords.filter(r => r.date === dStr);
                  const workRec = dayRecords.find(r => r.recordType === 'Work');
                  const otherRecs = dayRecords.filter(r => r.recordType !== 'Work');

                  const isEditLocked = isRecordEditLocked(
                    workRec ?? { date: dStr },
                    company,
                    todayISO
                  );
                  const isApprovedLocked = workRec
                    ? isRecordFullyApproved(workRec, company)
                    : false;
                  const isLocked = isEditLocked || isApprovedLocked;
                  const lockReasonTitle = isEditLocked
                    ? EDIT_LOCK_TOOLTIP
                    : 'Fully approved records are locked — unapprove to edit.';
                  const isPendingReq = workRec?.requestStatus === 'Pending';
                  const rowEditable = canEditOwnTime && !isLocked && !isPendingReq;
                  const trimmedNote = workRec?.comment ? workRec.comment.trim() : '';
                  const hasNote = trimmedNote.length > 0;
                  const dayShifts = periodScheduledShiftsByDate[dStr] || [];

                  const evalWork = workRec ? evaluatedMap.get(workRec.id) : undefined;
                  const otherHours = otherRecs.reduce((acc, r) => {
                    const ev = evaluatedMap.get(r.id);
                    return acc + (ev ? ev.totalHours : 0);
                  }, 0);
                  const totalDayHours = (evalWork ? evalWork.totalHours : 0) + otherHours;

                  return (
                    <tr
                      key={dStr}
                      className={`hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors ${
                        isToday
                          ? 'today-row-glow bg-indigo-50/40 dark:bg-indigo-950/30'
                          : holiday
                            ? 'bg-violet-50/35 dark:bg-violet-950/20'
                            : ''
                      }`}
                    >
                      {/* DATE (Clean cell without thick border-l-4 or animate-pulse) */}
                      <td
                        className={`px-2.5 lg:px-3 py-2.5 align-middle ${
                          isToday
                            ? 'bg-indigo-50/45 dark:bg-indigo-950/35 print:bg-white'
                            : holiday
                              ? 'bg-violet-50/40 dark:bg-violet-950/25 print:bg-white'
                              : 'bg-white dark:bg-slate-900'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-lg lg:text-xl xl:text-[22px] font-black text-slate-900 dark:text-white tracking-tight leading-none">
                            {dayName.slice(0, 3)}
                          </span>
                          {isToday && (
                            <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 print:hidden">
                              · Today
                            </span>
                          )}
                          {hasNote && (
                            <span
                              tabIndex={0}
                              aria-label={`Note for ${dayName} (${dStr}): ${trimmedNote}`}
                              aria-describedby={`myhours-date-note-tooltip-${rowIdx}`}
                              className="group/date-note relative inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800/70 text-[10px] font-bold cursor-help focus:outline-none focus:ring-2 focus:ring-indigo-500 print:hidden"
                            >
                              <FileText className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                              <span
                                id={`myhours-date-note-tooltip-${rowIdx}`}
                                role="tooltip"
                                className={`pointer-events-none absolute left-0 ${
                                  rowIdx === 0 ? 'top-full mt-1.5' : 'bottom-full mb-1.5'
                                } z-40 w-56 max-w-xs p-2.5 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-medium leading-relaxed shadow-xl border border-slate-700 dark:border-slate-600 opacity-0 invisible group-hover/date-note:opacity-100 group-hover/date-note:visible group-focus-within/date-note:opacity-100 group-focus-within/date-note:visible transition-all duration-150 whitespace-normal break-words`}
                              >
                                <span className="block text-[10px] font-extrabold uppercase tracking-wider text-indigo-300 mb-0.5">
                                  {dayName} Note
                                </span>
                                <span>{trimmedNote}</span>
                              </span>
                            </span>
                          )}
                          {holiday && (
                            <span
                              title={`Public Holiday: ${holiday.name}`}
                              className="inline-flex items-center gap-1 text-[10px] font-bold text-violet-700 dark:text-violet-300 max-w-full truncate"
                            >
                              <Calendar className="w-2.5 h-2.5 shrink-0" />
                              <span className="truncate">{holiday.name}</span>
                            </span>
                          )}
                          {dayShifts.map(sh => (
                            <span
                              key={sh.id}
                              title={`Scheduled Shift: ${sh.name} (${formatTimeDisplay(sh.startTime, company.timeFormat)} – ${formatTimeDisplay(sh.stopTime, company.timeFormat)})`}
                              className="inline-flex items-center gap-0.5 text-[10px] font-bold text-indigo-600 dark:text-indigo-400 print:hidden max-w-full truncate"
                            >
                              <CalendarClock className="w-2.5 h-2.5 shrink-0" />
                              <span className="truncate">{sh.name}</span>
                            </span>
                          ))}
                          {isLocked && (
                            <span
                              title={lockReasonTitle}
                              className={`text-[10px] font-semibold flex items-center gap-0.5 print:hidden ${
                                isEditLocked
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              <Lock className="w-3 h-3" />{' '}
                              {isEditLocked ? 'Edit Locked' : 'Locked'}
                            </span>
                          )}
                          {isPendingReq && (
                            <span className="text-[10px] font-bold text-amber-700 dark:text-amber-400">
                              · Pending
                            </span>
                          )}
                        </div>
                        <div className="mt-1 leading-none">
                          {(() => {
                            const { monthShort, dayNum, yearSuffix } = formatDateParts(dStr);
                            return (
                              <span className="inline-flex items-baseline gap-1">
                                <span className="text-base lg:text-lg font-extrabold text-slate-600 dark:text-slate-300">
                                  {monthShort}
                                </span>
                                <span className="text-xl lg:text-2xl xl:text-[25px] font-black font-mono tabular-nums text-slate-900 dark:text-white">
                                  {dayNum}
                                </span>
                                {yearSuffix && (
                                  <span className="text-sm lg:text-base font-bold text-slate-500 dark:text-slate-400">
                                    {yearSuffix}
                                  </span>
                                )}
                              </span>
                            );
                          })()}
                        </div>
                      </td>

                      {/* TIME IN: STRICT PURE WHITE */}
                      <td className="px-2.5 lg:px-3 py-2 align-middle bg-white dark:bg-slate-900">
                        <input
                          ref={el => {
                            timeCellRefs.current[`${rowIdx}-timeIn`] = el;
                          }}
                          type="time"
                          value={workRec?.timeIn || ''}
                          disabled={!rowEditable}
                          readOnly={!rowEditable}
                          title={
                            isLocked
                              ? lockReasonTitle
                              : !canEditOwnTime
                              ? 'Read-only: You do not have permission to edit your time.'
                              : 'Use arrow keys to navigate between cells'
                          }
                          onKeyDownCapture={e =>
                            handleTimeCellKeyDown(e, rowIdx, 'timeIn', periodDates.length)
                          }
                          onChange={e =>
                            handleWorkFieldEdit(dStr, workRec, 'timeIn', e.target.value)
                          }
                          className="time-input-mono w-full text-[19px] lg:text-[22px] xl:text-[24px] font-black font-mono tracking-tight tabular-nums text-slate-900 dark:text-white bg-white dark:bg-slate-900 border-none p-0 focus:ring-2 focus:ring-indigo-500/40 rounded disabled:opacity-75"
                        />
                      </td>

                      {/* LUNCH START: STRICT LIGHT YELLOW #FEF9C3 ONLY */}
                      <td className="px-2 lg:px-2.5 py-2 align-middle bg-[#FEF9C3] dark:bg-amber-950/40">
                        <input
                          ref={el => {
                            timeCellRefs.current[`${rowIdx}-lunchStart`] = el;
                          }}
                          type="time"
                          value={workRec?.lunchStart || ''}
                          disabled={!rowEditable}
                          readOnly={!rowEditable}
                          title={
                            isLocked
                              ? lockReasonTitle
                              : 'Use arrow keys to navigate between cells'
                          }
                          onKeyDownCapture={e =>
                            handleTimeCellKeyDown(e, rowIdx, 'lunchStart', periodDates.length)
                          }
                          onChange={e =>
                            handleWorkFieldEdit(dStr, workRec, 'lunchStart', e.target.value)
                          }
                          className="time-input-mono w-full text-[15px] lg:text-[16px] xl:text-[17px] font-bold font-mono tracking-tight tabular-nums text-slate-900 dark:text-amber-100 bg-transparent border-none p-0 focus:ring-2 focus:ring-amber-500/40 rounded disabled:opacity-75"
                        />
                      </td>

                      {/* LUNCH END: STRICT LIGHT YELLOW #FEF9C3 ONLY */}
                      <td className="px-2 lg:px-2.5 py-2 align-middle bg-[#FEF9C3] dark:bg-amber-950/40">
                        <input
                          ref={el => {
                            timeCellRefs.current[`${rowIdx}-lunchEnd`] = el;
                          }}
                          type="time"
                          value={workRec?.lunchEnd || ''}
                          disabled={!rowEditable}
                          readOnly={!rowEditable}
                          title={
                            isLocked
                              ? lockReasonTitle
                              : 'Use arrow keys to navigate between cells'
                          }
                          onKeyDownCapture={e =>
                            handleTimeCellKeyDown(e, rowIdx, 'lunchEnd', periodDates.length)
                          }
                          onChange={e =>
                            handleWorkFieldEdit(dStr, workRec, 'lunchEnd', e.target.value)
                          }
                          className="time-input-mono w-full text-[15px] lg:text-[16px] xl:text-[17px] font-bold font-mono tracking-tight tabular-nums text-slate-900 dark:text-amber-100 bg-transparent border-none p-0 focus:ring-2 focus:ring-amber-500/40 rounded disabled:opacity-75"
                        />
                      </td>

                      {/* TIME OUT: STRICT PURE WHITE */}
                      <td className="px-2.5 lg:px-3 py-2 align-middle bg-white dark:bg-slate-900">
                        {(() => {
                          const calcOut = isToday ? getCalculatedTimeOutInfo(workRec) : null;
                          return (
                            <div className="flex flex-col gap-0.5">
                              <input
                                ref={el => {
                                  timeCellRefs.current[`${rowIdx}-timeOut`] = el;
                                }}
                                type="time"
                                value={workRec?.timeOut || ''}
                                disabled={!rowEditable}
                                readOnly={!rowEditable}
                                title={
                                  isLocked
                                    ? lockReasonTitle
                                    : 'Use arrow keys to navigate between cells'
                                }
                                onKeyDownCapture={e =>
                                  handleTimeCellKeyDown(e, rowIdx, 'timeOut', periodDates.length)
                                }
                                onChange={e =>
                                  handleWorkFieldEdit(dStr, workRec, 'timeOut', e.target.value)
                                }
                                className="time-input-mono w-full text-[19px] lg:text-[22px] xl:text-[24px] font-black font-mono tracking-tight tabular-nums text-slate-900 dark:text-white bg-white dark:bg-slate-900 border-none p-0 focus:ring-2 focus:ring-indigo-500/40 rounded disabled:opacity-75"
                              />
                              {calcOut && (
                                <span
                                  className="text-[10px] font-semibold text-rose-600 dark:text-rose-400 leading-tight print:hidden"
                                  title={`Calculated clock-out time (${calcOut.lunchNote})`}
                                >
                                  Clock out: {calcOut.display12}
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      </td>

                      {/* TOTAL HRS: WHITE BACKGROUND */}
                      <td className="px-2 py-2 align-middle text-center bg-white dark:bg-slate-900">
                        {(() => {
                          const dayWarn = getWorkDayValidationWarning(workRec);
                          const isAutoLunchApplied =
                            !workRec?.lunchStart &&
                            !workRec?.lunchEnd &&
                            (evalWork?.lunchDeductedMins ?? 0) > 0;
                          return (
                            <div className="flex flex-col items-center justify-center gap-0.5">
                              <span className="text-xl lg:text-2xl font-black font-mono tabular-nums text-slate-900 dark:text-white">
                                {workRec?.workingNow
                                  ? '—'
                                  : formatHours(totalDayHours, company.timeTotalsFormat)}
                              </span>
                              {isAutoLunchApplied && (
                                <span
                                  title="Worked > 6 consecutive hours without logging a lunch break: 30 minutes (0.50 hrs) unpaid lunch break automatically deducted."
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700 text-[10px] font-extrabold leading-tight cursor-help print:hidden"
                                >
                                  <Utensils className="w-2.5 h-2.5 text-amber-600 dark:text-amber-400 shrink-0" />
                                  <span>-30m Auto Lunch</span>
                                </span>
                              )}
                              {dayWarn && (
                                <span
                                  title={dayWarn}
                                  className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 dark:text-amber-300 leading-tight print:hidden"
                                >
                                  <AlertTriangle className="w-2.5 h-2.5 text-amber-600 shrink-0" />
                                  <span>{dayWarn.includes('30 minutes') ? '< 30m break' : 'Check time'}</span>
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      </td>

                      {/* TOTAL PAY */}
                      <td className="px-2 py-2 align-middle text-center bg-white dark:bg-slate-900">
                        {isAllowedBusinessPayUser && parsedHourlyWage > 0 ? (
                          <div
                            className="flex flex-col items-center justify-center"
                            title={`${formatHours(totalDayHours, company.timeTotalsFormat)} hrs × ${company.currencySymbol}${parsedHourlyWage.toFixed(2)}/hr`}
                          >
                            <span
                              className={`text-sm lg:text-base font-black font-mono tabular-nums ${
                                totalDayHours > 0
                                  ? 'text-emerald-700 dark:text-emerald-300'
                                  : 'text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              {company.currencySymbol}
                              {(totalDayHours * parsedHourlyWage).toLocaleString('en-US', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </span>
                            {totalDayHours > 0 && (
                              <span className="text-[10px] text-slate-400 dark:text-slate-500 font-mono leading-tight print:hidden">
                                @{company.currencySymbol}
                                {parsedHourlyWage.toFixed(2)}/h
                              </span>
                            )}
                          </div>
                        ) : (
                          <span
                            className="text-xs font-semibold text-slate-400 dark:text-slate-600 font-mono"
                            title={
                              isAllowedBusinessPayUser
                                ? 'Set optional Hourly Wage in Wage Settings to calculate daily Total Pay'
                                : 'Hourly wage calculation requires an authorized Business Account'
                            }
                          >
                            —
                          </span>
                        )}
                      </td>

                      {/* NOTES & ABSENCES / ADJUSTMENTS */}
                      <td className="px-2.5 lg:px-3 py-2 align-middle bg-white dark:bg-slate-900 space-y-1">
                        <div className="relative group/note flex items-center">
                          <input
                            type="text"
                            value={workRec?.comment || ''}
                            disabled={!rowEditable}
                            readOnly={!rowEditable}
                            title={isLocked ? lockReasonTitle : undefined}
                            onChange={e =>
                              handleWorkFieldEdit(dStr, workRec, 'comment', e.target.value)
                            }
                            placeholder="e.g., Overtime"
                            aria-label={`Notes for ${dayName}, ${dStr}`}
                            aria-describedby={hasNote ? `myhours-note-tooltip-${rowIdx}` : undefined}
                            className={`w-full text-xs lg:text-sm font-medium text-slate-900 dark:text-white bg-white dark:bg-slate-900 border rounded-lg py-1.5 focus:ring-2 focus:ring-indigo-500 disabled:opacity-75 transition-colors print:border-none print:p-0 ${
                              hasNote
                                ? 'pl-2.5 pr-7 border-indigo-300 dark:border-indigo-700/80 bg-indigo-50/15 dark:bg-indigo-950/20'
                                : 'px-2.5 border-slate-200/80 dark:border-slate-700/80'
                            }`}
                          />
                          {hasNote && (
                            <>
                              <span
                                className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-4 h-4 rounded-full bg-indigo-100 dark:bg-indigo-900/70 text-indigo-600 dark:text-indigo-300 pointer-events-none print:hidden"
                                aria-hidden="true"
                              >
                                <FileText className="w-2.5 h-2.5" />
                              </span>
                              <div
                                id={`myhours-note-tooltip-${rowIdx}`}
                                role="tooltip"
                                className={`pointer-events-none absolute right-0 ${
                                  rowIdx === 0 ? 'top-full mt-1.5' : 'bottom-full mb-1.5'
                                } z-40 w-60 max-w-xs p-2.5 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-medium leading-relaxed shadow-xl border border-slate-700 dark:border-slate-600 opacity-0 invisible group-hover/note:opacity-100 group-hover/note:visible group-focus-within/note:opacity-100 group-focus-within/note:visible transition-all duration-150 whitespace-normal break-words print:hidden`}
                              >
                                <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-indigo-300 mb-0.5">
                                  <FileText className="w-3 h-3 shrink-0" aria-hidden="true" />
                                  <span>{dayName} Note</span>
                                </div>
                                <div>{trimmedNote}</div>
                              </div>
                            </>
                          )}
                        </div>
                        {workRec?.employeeEditNote && (
                          <div className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 print:hidden">
                            Edit note: {workRec.employeeEditNote}
                          </div>
                        )}
                        {otherRecs.map(or => (
                          <div
                            key={or.id}
                            className="text-xs font-medium text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5 flex-wrap"
                          >
                            {or.recordType === 'Absence' ? (
                              <span>
                                [{or.absenceType}: {formatHours(or.absenceHours || 0, company.timeTotalsFormat)}h{' '}
                                {or.isPaid ? 'Paid' : 'Unpaid'}] {or.comment}
                              </span>
                            ) : (
                              <span>
                                [Adjustment: {or.adjustmentOp === 'Deduction' ? '-' : '+'}
                                {or.adjustmentValue} {or.adjustmentType}] {or.comment}
                              </span>
                            )}
                            {or.requestStatus === 'Pending' && (
                              <span className="text-[10px] font-bold text-amber-700 dark:text-amber-400">
                                · Pending
                              </span>
                            )}
                          </div>
                        ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Signature Block & Totals Card */}
          <div className="grid grid-cols-1 md:grid-cols-2 print:grid-cols-2 gap-6 print:gap-4 pt-4 print:pt-2.5 border-t border-slate-200/80 dark:border-slate-800 items-start print:break-inside-avoid">
            <div className="space-y-3 print:space-y-1.5 min-w-0">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                    Employee Signature
                  </label>
                  <div className="relative group/sig-help inline-flex items-center print:hidden">
                    <button
                      type="button"
                      aria-label="Draw signature help"
                      aria-describedby="myhours-signature-help-tooltip"
                      className="text-slate-400 hover:text-indigo-600 dark:text-slate-500 dark:hover:text-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 rounded-full p-0.5 transition-colors"
                    >
                      <HelpCircle className="w-3.5 h-3.5" />
                    </button>
                    <div
                      id="myhours-signature-help-tooltip"
                      role="tooltip"
                      className="pointer-events-none invisible opacity-0 group-hover/sig-help:visible group-hover/sig-help:opacity-100 group-focus-within/sig-help:visible group-focus-within/sig-help:opacity-100 transition-all duration-150 absolute bottom-full left-0 mb-2 w-64 p-2.5 bg-slate-900 dark:bg-slate-800 text-white text-[11px] leading-relaxed rounded-xl shadow-xl border border-slate-700/80 z-30"
                    >
                      <p className="font-semibold text-indigo-300 mb-0.5">Draw Signature Help</p>
                      <p className="text-slate-200">
                        Use your <span className="font-semibold text-white">mouse or finger</span> to sign inside the canvas, or switch to <span className="font-semibold text-white">&apos;Type Name&apos;</span> mode if preferred.
                      </p>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl print:hidden">
                  <button
                    type="button"
                    onClick={() => setSignatureMode('draw')}
                    className={`min-h-[36px] px-3 py-1 text-xs font-bold rounded-lg flex items-center gap-1.5 transition-colors ${
                      signatureMode === 'draw'
                        ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <PenTool className="w-3.5 h-3.5" />
                    <span>Draw</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSignatureMode('type')}
                    className={`min-h-[36px] px-3 py-1 text-xs font-bold rounded-lg flex items-center gap-1.5 transition-colors ${
                      signatureMode === 'type'
                        ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <Type className="w-3.5 h-3.5" />
                    <span>Type Name</span>
                  </button>
                </div>
              </div>

              {signatureMode === 'draw' ? (
                <div>
                  <div className="relative border border-slate-300 dark:border-slate-700 rounded-2xl bg-white overflow-hidden">
                    <SignatureCanvas
                      ref={sigCanvas}
                      penColor="#0f172a"
                      clearOnResize={false}
                      canvasProps={{
                        className: 'w-full h-36 sm:h-40 print:h-24 bg-white cursor-crosshair',
                      }}
                      onEnd={handleCanvasEnd}
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none select-none absolute left-5 right-5 bottom-8 border-b border-dashed border-slate-300 flex items-end pb-1 print:hidden"
                    >
                      <span className="text-xs font-mono text-slate-300 leading-none">×</span>
                    </div>
                    <span className="pointer-events-none select-none absolute bottom-2 right-3.5 text-[10px] text-slate-400 print:hidden">
                      Sign above line · or use &apos;Type Name&apos;
                    </span>
                  </div>
                  <div className="flex items-center justify-between mt-2 print:hidden">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleUndo}
                        disabled={historyPointer < 0}
                        className="min-h-[40px] px-3 py-1 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg disabled:opacity-40 flex items-center gap-1 transition-colors"
                      >
                        <Undo2 className="w-3.5 h-3.5" />
                        <span>Undo</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleRedo}
                        disabled={historyPointer >= canvasHistory.length - 1}
                        className="min-h-[40px] px-3 py-1 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg disabled:opacity-40 flex items-center gap-1 transition-colors"
                      >
                        <Redo2 className="w-3.5 h-3.5" />
                        <span>Redo</span>
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleClearSignature}
                      className="min-h-[40px] px-3 py-1 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors"
                    >
                      Clear Signature
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5 print:space-y-1.5">
                  <input
                    type="text"
                    value={typedName}
                    onChange={e => setTypedName(e.target.value)}
                    placeholder="Type your full name as signature"
                    className="w-full min-h-[44px] px-4 py-2 text-base font-semibold bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 rounded-2xl print:hidden"
                  />
                  {typedName && (
                    <div className="p-4 print:p-2.5 border border-indigo-200 dark:border-indigo-900/60 rounded-2xl bg-indigo-50/40 dark:bg-indigo-950/20">
                      <div className="font-signature text-3xl print:text-2xl text-slate-900 dark:text-white italic">
                        {typedName}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                        <span>Digitally verified electronic signature</span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="pt-2 print:pt-1 space-y-1.5">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                  Signature Date
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="date"
                    value={sigDate}
                    onChange={e => setSigDate(e.target.value)}
                    aria-invalid={Boolean(signatureDateWarning)}
                    aria-describedby={signatureDateWarning ? 'myhours-signature-date-warning' : undefined}
                    className={`min-h-[44px] print:min-h-0 px-3 py-1.5 print:p-1 text-sm print:text-xs font-semibold font-mono tabular-nums bg-white dark:bg-slate-800 text-slate-900 dark:text-white border rounded-xl transition-colors ${
                      signatureDateWarning
                        ? 'border-amber-400 dark:border-amber-500 ring-1 ring-amber-400/40'
                        : 'border-slate-300 dark:border-slate-700'
                    }`}
                  />
                  {signatureDateWarning && (
                    <button
                      type="button"
                      onClick={() => setSigDate(todayISO)}
                      className="min-h-[38px] px-2.5 py-1 text-xs font-bold text-amber-800 dark:text-amber-200 bg-amber-100 dark:bg-amber-950/70 hover:bg-amber-200 dark:hover:bg-amber-900/70 border border-amber-300 dark:border-amber-700 rounded-lg transition-colors print:hidden"
                    >
                      Reset to Today
                    </button>
                  )}
                </div>
                {signatureDateWarning && (
                  <div
                    id="myhours-signature-date-warning"
                    role="alert"
                    className="flex items-start gap-1.5 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/80 text-xs font-semibold text-amber-800 dark:text-amber-300 print:hidden"
                  >
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <span>{signatureDateWarning}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Total Period Hours Card */}
            <div
              className={`bg-white dark:bg-slate-800/90 p-6 sm:p-8 print:p-3.5 rounded-2xl border min-w-0 overflow-hidden ${
                isOvertimeStatus
                  ? 'border-rose-300 dark:border-rose-700 ring-1 ring-rose-500/20'
                  : 'border-slate-200 dark:border-slate-700'
              } space-y-4 print:space-y-2`}
            >
              <div className="flex items-center justify-between flex-wrap gap-2">
                <span className="text-xs sm:text-sm print:text-xs font-semibold text-slate-600 dark:text-slate-400">
                  Total Period Hours
                </span>
                <div className="flex items-center gap-2 text-xs">
                  {isOvertimeStatus && (
                    <span className="inline-flex items-center gap-1 font-bold text-rose-600 dark:text-rose-400">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>Overtime (&gt;40h)</span>
                    </span>
                  )}
                  <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                    {company.payPeriodType}
                  </span>
                </div>
              </div>

              <div
                className={`text-4xl sm:text-5xl print:text-2xl font-black font-mono tabular-nums tracking-tight ${
                  isOvertimeStatus
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {formatHours(periodSummary.totalHours, company.timeTotalsFormat)}
                <span
                  className={`text-lg sm:text-xl print:text-sm font-bold ml-2 ${
                    isOvertimeStatus ? 'text-rose-500 dark:text-rose-400' : 'text-slate-400'
                  }`}
                >
                  hrs
                </span>
              </div>

              <div className="text-xs print:text-[10px] text-slate-600 dark:text-slate-300 font-mono tabular-nums flex flex-wrap gap-2.5 print:gap-2 items-center pt-2 border-t border-slate-100 dark:border-slate-700/70">
                <span>Reg: <strong>{formatHours(periodSummary.regHours, company.timeTotalsFormat)}</strong></span>
                <span aria-hidden="true">·</span>
                <span className={overtimeDisplayHours > 0 ? 'font-bold text-rose-600 dark:text-rose-400' : ''}>
                  OT: <strong>{formatHours(overtimeDisplayHours, company.timeTotalsFormat)}</strong>
                </span>
                {doubleTimeDisplayHours > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-bold text-rose-600 dark:text-rose-400">
                      DT: <strong>{formatHours(doubleTimeDisplayHours, company.timeTotalsFormat)}</strong>
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>
                  Absence: <strong>{formatHours(periodSummary.paidAbsenceHours + periodSummary.unpaidAbsenceHours, company.timeTotalsFormat)}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>Paid: <strong>{formatHours(periodSummary.paidHours, company.timeTotalsFormat)}</strong></span>
              </div>

              {isAllowedBusinessPayUser && (
                <div className="pt-3 print:pt-1.5 border-t border-slate-100 dark:border-slate-700/70 space-y-2">
                  {parsedHourlyWage > 0 ? (
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-xs font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1">
                          <DollarSign className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <span>Estimated Gross Pay</span>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                          {formatHours(periodSummary.totalHours, company.timeTotalsFormat)} hrs ×{' '}
                          {company.currencySymbol}
                          {parsedHourlyWage.toFixed(2)}/hr
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-xl sm:text-2xl print:text-base font-black font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
                          {company.currencySymbol}
                          {grossPayTotal.toLocaleString('en-US', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowSettingsModal(true)}
                          className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline print:hidden"
                        >
                          Edit wage
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2 text-xs print:text-[10px] font-semibold text-slate-700 dark:text-slate-300">
                      <span className="font-mono tabular-nums">
                        Account Rate: {company.currencySymbol}
                        {user.payRate.toFixed(2)} ({user.rateType})
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowSettingsModal(true)}
                        className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline print:hidden"
                      >
                        Set Hourly Wage
                      </button>
                    </div>
                  )}
                </div>
              )}

              <p className="text-xs print:text-[10px] text-slate-500 dark:text-slate-400 leading-relaxed print:leading-snug">
                Total hours are automatically calculated from Time In, Time Out, and Lunch break policies.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Mobile Sticky Bottom Action Bar (<= 15% Viewport Height Cap) */}
      <div className="md:hidden print:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 px-3.5 py-2 pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))] shadow-[0_-4px_20px_rgba(15,23,42,0.06)] flex items-center justify-between gap-2.5">
        <div className="flex flex-col min-w-0">
          <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
            Period Total
          </span>
          <span
            className={`text-lg font-black font-mono tabular-nums leading-tight ${
              isOvertimeStatus
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-indigo-600 dark:text-indigo-400'
            }`}
          >
            {formatHours(periodSummary.totalHours, company.timeTotalsFormat)}{' '}
            <span className="text-xs font-semibold text-slate-400">hrs</span>
          </span>
        </div>

        <div className="flex items-center gap-1.5 justify-end">
          <button
            type="button"
            onClick={handleExportPDF}
            disabled={isGeneratingPDF}
            aria-label="Export PDF"
            className="min-h-[44px] min-w-[44px] px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl flex items-center justify-center gap-1.5 active:scale-95"
          >
            {isGeneratingPDF ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={handlePrint}
            disabled={isGeneratingPDF}
            aria-label="Print Timecard"
            className="min-h-[44px] min-w-[44px] px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl flex items-center justify-center gap-1.5 active:scale-95"
          >
            <Printer className="w-4 h-4" />
          </button>
          {showEmployeeApprove ? (
            <button
              type="button"
              onClick={handleApproveMyTimecard}
              disabled={allApprovableEditLocked}
              title={allApprovableEditLocked ? EDIT_LOCK_TOOLTIP : undefined}
              className="min-h-[44px] px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl flex items-center gap-1.5 active:scale-95 whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Approve</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('/clock')}
              className="min-h-[44px] px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl flex items-center gap-1.5 active:scale-95 whitespace-nowrap shrink-0"
            >
              <Clock className="w-4 h-4" />
              <span>Punch Clock</span>
            </button>
          )}
        </div>
      </div>

      {/* Settings Modal (Optional Hourly Wage) */}
      {showSettingsModal && isAllowedBusinessPayUser && (
        <div
          className="fixed inset-0 bg-black/55 dark:bg-slate-950/80 backdrop-blur-xs flex items-end sm:items-center justify-center z-50 p-0 sm:p-4"
          onClick={() => setShowSettingsModal(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-3xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/80 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <DollarSign className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Compensation &amp; Wage Settings
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Authorized for {user.fullName} · {company.name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close wage settings"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Hourly Wage ({company.currencySymbol}/hr) — Optional
                </label>
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-2.5">
                  Enter an hourly wage to preview Gross Pay across your active pay period.
                </p>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-500 dark:text-slate-400">
                    {company.currencySymbol}
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={optionalHourlyWage}
                    onChange={e => handleHourlyWageChange(e.target.value)}
                    placeholder="e.g. 24.00"
                    className="w-full min-h-[44px] pl-8 pr-16 py-2 text-sm font-bold font-mono tabular-nums border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500"
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400">
                    / hr
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {user.rateType === 'Hourly' && user.payRate > 0 && (
                  <button
                    type="button"
                    onClick={() => handleHourlyWageChange(String(user.payRate))}
                    className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    Use Account Rate ({company.currencySymbol}
                    {user.payRate.toFixed(2)}/hr)
                  </button>
                )}
                {optionalHourlyWage && (
                  <button
                    type="button"
                    onClick={() => handleHourlyWageChange('')}
                    className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline ml-auto"
                  >
                    Clear hourly wage
                  </button>
                )}
              </div>

              {parsedHourlyWage > 0 && (
                <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 flex items-center justify-between text-xs">
                  <span className="font-semibold text-emerald-800 dark:text-emerald-300">
                    Gross Pay Preview ({formatHours(periodSummary.totalHours, company.timeTotalsFormat)} hrs):
                  </span>
                  <span className="font-black font-mono tabular-nums text-sm text-emerald-700 dark:text-emerald-300">
                    {company.currencySymbol}
                    {grossPayTotal.toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </span>
                </div>
              )}
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="min-h-[44px] px-5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-colors"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Entry Request Modal (Full Light + Dark Mode Support) */}
      {showEntryRequestModal && (
        <div
          className="fixed inset-0 bg-black/55 dark:bg-slate-950/80 backdrop-blur-xs flex items-end sm:items-center justify-center z-50 p-0 sm:p-4"
          onClick={() => setShowEntryRequestModal(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-3xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Request Time Entry
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Submitted entries are routed for manager review
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowEntryRequestModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close entry request modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {reqError && (
              <div className="p-3 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300 rounded-xl">
                {reqError}
              </div>
            )}
            <form onSubmit={handleSubmitEntryRequest} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Shift Date
                </label>
                <input
                  type="date"
                  required
                  value={reqDate}
                  onChange={e => setReqDate(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Time In
                  </label>
                  <input
                    type="time"
                    required
                    value={reqTimeIn}
                    onChange={e => setReqTimeIn(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Time Out
                  </label>
                  <input
                    type="time"
                    required
                    value={reqTimeOut}
                    onChange={e => setReqTimeOut(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Reason / Comment
                </label>
                <input
                  type="text"
                  value={reqComment}
                  onChange={e => setReqComment(e.target.value)}
                  placeholder="Reason for entry request..."
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowEntryRequestModal(false)}
                  className="min-h-[44px] px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-colors"
                >
                  Submit Request
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Request Time Off / PTO Modal (Full Light + Dark Mode Support, Phase 2 Part D) */}
      {showAbsenceRequestModal && (
        <div
          className="fixed inset-0 bg-black/55 dark:bg-slate-950/80 backdrop-blur-xs flex items-end sm:items-center justify-center z-50 p-0 sm:p-4"
          onClick={() => setShowAbsenceRequestModal(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-3xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Request Time Off / PTO
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Request PTO or unpaid leave ({company.allowRequestPtoMode || 'In All Conditions'})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAbsenceRequestModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close absence request modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {absError && (
              <div className="p-3 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300 rounded-xl">
                {absError}
              </div>
            )}
            <form onSubmit={handleSubmitAbsenceRequest} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Start Date
                  </label>
                  <input
                    type="date"
                    required
                    value={absDate}
                    onChange={e => {
                      const v = e.target.value;
                      setAbsDate(v);
                      if (absEndDate < v) setAbsEndDate(v);
                    }}
                    className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    End Date
                  </label>
                  <input
                    type="date"
                    required
                    min={absDate}
                    value={absEndDate}
                    onChange={e => setAbsEndDate(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    PTO / Absence Type
                  </label>
                  <select
                    value={absSelection}
                    onChange={e => setAbsSelection(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500"
                  >
                    {ptoTypes.map(pt => (
                      <option key={pt.id} value={pt.id}>
                        {pt.name} ({pt.paidDefault ? 'Paid' : 'Unpaid'})
                      </option>
                    ))}
                    <option value={UNPAID_LEAVE_OPTION}>Unpaid Leave</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Hours / Day
                  </label>
                  <input
                    type="number"
                    step="0.25"
                    min="0.25"
                    required
                    value={absHours}
                    onChange={e => setAbsHours(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono tabular-nums border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {selectedPtoBalanceForModal && (
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-300 font-medium">
                    Available {selectedPtoBalanceForModal.ptoTypeName} Balance:
                  </span>
                  <span
                    className={`font-mono tabular-nums font-bold ${
                      selectedPtoBalanceForModal.balance < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {selectedPtoBalanceForModal.balance.toFixed(2)} hrs
                  </span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Comment
                </label>
                <input
                  type="text"
                  value={absComment}
                  onChange={e => setAbsComment(e.target.value)}
                  placeholder="Optional note..."
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAbsenceRequestModal(false)}
                  className="min-h-[44px] px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-colors"
                >
                  Submit Request
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}
