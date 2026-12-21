import React, { useState, useMemo } from 'react';
import {
  Plus,
  Calendar,
  List,
  Mail,
  ArrowLeftRight,
  Users,
  ChevronLeft,
  ChevronRight,
  Archive,
  RotateCcw,
  Edit2,
  X,
  CheckCircle2,
  AlertCircle,
  Copy,
  Save,
  Clock,
} from 'lucide-react';
import {
  AppUser,
  Company,
  Department,
  EarlyLateSnapAction,
  Shift,
} from '../../types/timeclock';
import {
  assignShiftSchedule,
  bulkAssignShifts,
  copyWeeklyShiftPlanToNextWeek,
  emailShiftSchedule,
  getShifts,
  getShiftSchedules,
  getTodayISO,
  getWeeklyShiftPlans,
  saveShift,
  saveWeeklyShiftPlan,
  setShiftArchived,
  switchEmployeeShifts,
} from '../../services/dataStore';
import {
  addDaysISO,
  formatDateDisplay,
  formatHours,
  formatTimeDisplay,
  getDayOfWeekShort,
  getWeekStartDateStr,
  listDatesInRange,
  parseTimeToMinutes,
} from '../../services/calculations';

interface ShiftsViewsProps {
  company: Company;
  currentUser: AppUser;
  users: AppUser[];
  departments: Department[];
  onRefresh: () => void;
  onOpenShiftSettings?: () => void;
}

type ShiftsSubTab = 'Schedule' | 'WeeklyPlan' | 'Shifts';

const inputClass =
  'w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 transition-colors';

function calcShiftDurationHours(shift: Shift): number {
  const s = parseTimeToMinutes(shift.startTime);
  const e = parseTimeToMinutes(shift.stopTime);
  if (s === null || e === null) return 0;
  let end = e;
  if (end <= s) end += 1440;
  return Math.round(((end - s) / 60) * 100) / 100;
}

export default function ShiftsViews({
  company,
  currentUser,
  users,
  departments,
  onRefresh,
  onOpenShiftSettings,
}: ShiftsViewsProps) {
  const todayISO = getTodayISO();
  const initialWeekStart = useMemo(
    () => getWeekStartDateStr(todayISO, company.weekStartDay),
    [todayISO, company.weekStartDay]
  );

  const [subTab, setSubTab] = useState<ShiftsSubTab>('Schedule');
  const [scheduleLayout, setScheduleLayout] = useState<'List' | 'Calendar'>('List');
  const [fromDate, setFromDate] = useState(initialWeekStart);
  const [toDate, setToDate] = useState(() => addDaysISO(initialWeekStart, 6));
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [showArchivedShifts, setShowArchivedShifts] = useState(false);

  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Refresh trigger for local store reads
  const [localVersion, setLocalVersion] = useState(0);
  const bump = () => {
    setLocalVersion(v => v + 1);
    onRefresh();
  };

  const allShifts = useMemo(
    () => getShifts(company.id, { includeArchived: true }),
    [company.id, localVersion]
  );
  const activeShifts = useMemo(
    () => allShifts.filter(s => !s.archived),
    [allShifts]
  );
  const visibleShifts = useMemo(
    () => (showArchivedShifts ? allShifts : activeShifts),
    [showArchivedShifts, allShifts, activeShifts]
  );

  const schedules = useMemo(
    () => getShiftSchedules(company.id, fromDate, toDate),
    [company.id, fromDate, toDate, localVersion]
  );

  const activeEmployees = useMemo(
    () =>
      users
        .filter(u => !u.archived && u.status === 'Active')
        .filter(u => deptFilter === 'ALL' || u.departmentId === deptFilter),
    [users, deptFilter]
  );

  const scheduleDates = useMemo(
    () => listDatesInRange(fromDate, toDate),
    [fromDate, toDate]
  );

  const shiftsById = useMemo(() => {
    const m: Record<string, Shift> = {};
    allShifts.forEach(s => {
      m[s.id] = s;
    });
    return m;
  }, [allShifts]);

  const deptById = useMemo(() => {
    const m: Record<string, Department> = {};
    departments.forEach(d => {
      m[d.id] = d;
    });
    return m;
  }, [departments]);

  // =========================================================================
  // MODAL STATES: Create/Edit Shift, Bulk Shift Assignment, Switch Shift
  // =========================================================================
  const [editingShift, setEditingShift] = useState<Shift | null>(null);
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [shiftForm, setShiftForm] = useState<Omit<Shift, 'id' | 'companyId'>>({
    name: '',
    startTime: '09:00',
    stopTime: '17:00',
    archived: false,
    autoClockOutEnabled: false,
    autoClockOutTime: '17:30',
    ifClockInBeforeEnabled: false,
    ifClockInBeforeTime: '08:45',
    ifClockInBeforeAction: 'Snap to shift time',
    notAllowClockInBeforeEnabled: false,
    notAllowClockInBeforeTime: '08:30',
    notAllowClockInAfterEnabled: false,
    notAllowClockInAfterTime: '10:00',
    ifClockOutAfterEnabled: false,
    ifClockOutAfterTime: '17:15',
    ifClockOutAfterAction: 'Snap to shift time',
    notAllowClockOutBeforeEnabled: false,
    notAllowClockOutBeforeTime: '16:30',
    notAllowClockOutAfterEnabled: false,
    notAllowClockOutAfterTime: '18:30',
  });

  const openNewShiftModal = () => {
    setEditingShift(null);
    setShiftForm({
      name: '',
      startTime: '09:00',
      stopTime: '17:00',
      archived: false,
      autoClockOutEnabled: false,
      autoClockOutTime: '17:30',
      ifClockInBeforeEnabled: false,
      ifClockInBeforeTime: '08:45',
      ifClockInBeforeAction: 'Snap to shift time',
      notAllowClockInBeforeEnabled: false,
      notAllowClockInBeforeTime: '08:30',
      notAllowClockInAfterEnabled: false,
      notAllowClockInAfterTime: '10:00',
      ifClockOutAfterEnabled: false,
      ifClockOutAfterTime: '17:15',
      ifClockOutAfterAction: 'Snap to shift time',
      notAllowClockOutBeforeEnabled: false,
      notAllowClockOutBeforeTime: '16:30',
      notAllowClockOutAfterEnabled: false,
      notAllowClockOutAfterTime: '18:30',
    });
    setShiftModalOpen(true);
  };

  const openEditShiftModal = (s: Shift) => {
    setEditingShift(s);
    const { id: _id, companyId: _cid, ...rest } = s;
    void _id;
    void _cid;
    setShiftForm({ ...rest });
    setShiftModalOpen(true);
  };

  const handleSaveShift = (e: React.FormEvent) => {
    e.preventDefault();
    const res = saveShift(company.id, shiftForm, editingShift?.id);
    if ('error' in res) {
      setBanner({ type: 'err', text: res.error });
      return;
    }
    setShiftModalOpen(false);
    setBanner({
      type: 'ok',
      text: editingShift
        ? `Updated shift "${res.shift.name}".`
        : `Created shift "${res.shift.name}".`,
    });
    bump();
  };

  // Bulk Shift Assignment Modal
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkTargetMode, setBulkTargetMode] = useState<'Department' | 'Users'>('Department');
  const [bulkDeptId, setBulkDeptId] = useState(departments[0]?.id || '');
  const [bulkUserIds, setBulkUserIds] = useState<string[]>([]);
  const [bulkShiftId, setBulkShiftId] = useState(activeShifts[0]?.id || '');
  const [bulkFrom, setBulkFrom] = useState(fromDate);
  const [bulkTo, setBulkTo] = useState(toDate);
  const [bulkWeekdays, setBulkWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [bulkAppendMultiple, setBulkAppendMultiple] = useState(false);

  const openBulkAssignModal = () => {
    setBulkDeptId(departments[0]?.id || '');
    setBulkShiftId(activeShifts[0]?.id || '');
    setBulkFrom(fromDate);
    setBulkTo(toDate);
    setBulkModalOpen(true);
  };

  const handleBulkAssign = (e: React.FormEvent) => {
    e.preventDefault();
    const targetIds =
      bulkTargetMode === 'Department'
        ? users
            .filter(u => !u.archived && u.status === 'Active' && u.departmentId === bulkDeptId)
            .map(u => u.id)
        : bulkUserIds;

    const res = bulkAssignShifts(company.id, {
      userIds: targetIds,
      fromDate: bulkFrom,
      toDate: bulkTo,
      shiftId: bulkShiftId,
      daysOfWeek: bulkWeekdays,
      appendMultiple: bulkAppendMultiple,
    });
    if ('error' in res) {
      setBanner({ type: 'err', text: res.error });
      return;
    }
    setBulkModalOpen(false);
    setBanner({
      type: 'ok',
      text: `Assigned shift across ${res.assignedCount} employee-day slot(s).`,
    });
    bump();
  };

  // Switch Shift Modal
  const [switchModalOpen, setSwitchModalOpen] = useState(false);
  const [switchDate, setSwitchDate] = useState(fromDate);
  const [switchUserA, setSwitchUserA] = useState('');
  const [switchUserB, setSwitchUserB] = useState('');

  const handleSwitchShift = (e: React.FormEvent) => {
    e.preventDefault();
    const res = switchEmployeeShifts(company.id, {
      date: switchDate,
      userAId: switchUserA,
      userBId: switchUserB,
    });
    if ('error' in res) {
      setBanner({ type: 'err', text: res.error });
      return;
    }
    setSwitchModalOpen(false);
    setBanner({ type: 'ok', text: res.message });
    bump();
  };

  const handleEmailSchedule = () => {
    const res = emailShiftSchedule(company.id, {
      fromDate,
      toDate,
      userIds: activeEmployees.map(u => u.id),
    });
    if ('error' in res) {
      setBanner({ type: 'err', text: res.error });
      return;
    }
    setBanner({ type: 'ok', text: res.message });
    bump();
  };

  // =========================================================================
  // WEEKLY SHIFT PLAN STATE (PART B3)
  // =========================================================================
  const [planWeekStart, setPlanWeekStart] = useState(initialWeekStart);
  const planWeekDays = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDaysISO(planWeekStart, i)),
    [planWeekStart]
  );

  const savedPlans = useMemo(
    () => getWeeklyShiftPlans(company.id),
    [company.id, localVersion]
  );

  const currentSavedPlan = useMemo(
    () => savedPlans.find(p => p.weekStartDate === planWeekStart) || null,
    [savedPlans, planWeekStart]
  );

  const liveWeekSchedules = useMemo(
    () => getShiftSchedules(company.id, planWeekStart, addDaysISO(planWeekStart, 6)),
    [company.id, planWeekStart, localVersion]
  );

  // Derive draft grid from saved plan or live schedule for planWeekStart
  const [planDraft, setPlanDraft] = useState<Record<string, Record<string, string>>>({});
  const [planDraftWeekKey, setPlanDraftWeekKey] = useState('');

  const effectivePlanGrid = useMemo(() => {
    if (planDraftWeekKey === planWeekStart && Object.keys(planDraft).length > 0) {
      return planDraft;
    }
    const base: Record<string, Record<string, string>> = {};
    for (const emp of users.filter(u => !u.archived && u.status === 'Active')) {
      base[emp.id] = {};
      for (let i = 0; i < 7; i++) {
        const savedShiftId = currentSavedPlan?.assignments?.[emp.id]?.[String(i)];
        if (savedShiftId !== undefined) {
          base[emp.id][String(i)] = savedShiftId;
        } else {
          const dateISO = addDaysISO(planWeekStart, i);
          const found = liveWeekSchedules.find(
            s => s.userId === emp.id && s.date === dateISO
          );
          base[emp.id][String(i)] = found?.shiftId || '';
        }
      }
    }
    return base;
  }, [planDraft, planDraftWeekKey, planWeekStart, users, currentSavedPlan, liveWeekSchedules]);

  const updatePlanCell = (userId: string, dayOffset: number, shiftId: string) => {
    const next: Record<string, Record<string, string>> = {};
    for (const [uid, row] of Object.entries(effectivePlanGrid)) {
      next[uid] = { ...row };
    }
    if (!next[userId]) next[userId] = {};
    next[userId][String(dayOffset)] = shiftId;
    setPlanDraftWeekKey(planWeekStart);
    setPlanDraft(next);
  };

  const handleSaveWeekPlan = () => {
    saveWeeklyShiftPlan(company.id, planWeekStart, effectivePlanGrid, true);
    setPlanDraft({});
    setPlanDraftWeekKey('');
    setBanner({
      type: 'ok',
      text: `Saved Weekly Shift Plan for week of ${formatDateDisplay(planWeekStart, company.dateFormat)} and synced to Shift Schedule.`,
    });
    bump();
  };

  const handleCopyPlanNextWeek = () => {
    const res = copyWeeklyShiftPlanToNextWeek(
      company.id,
      planWeekStart,
      effectivePlanGrid
    );
    if ('error' in res) {
      setBanner({ type: 'err', text: res.error });
      return;
    }
    setPlanDraft({});
    setPlanDraftWeekKey('');
    setPlanWeekStart(res.nextWeekStartDate);
    setFromDate(res.nextWeekStartDate);
    setToDate(addDaysISO(res.nextWeekStartDate, 6));
    setBanner({
      type: 'ok',
      text: `Copied Weekly Shift Plan forward to week starting ${formatDateDisplay(res.nextWeekStartDate, company.dateFormat)}.`,
    });
    bump();
  };

  const canManage = currentUser.role === 'Admin' || currentUser.role === 'Manager';
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  return (
    <div className="space-y-5">
      {/* Header & Sub-navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">
            Shifts &amp; Scheduling
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Manage shift definitions, daily employee schedules, shift swaps, and weekly shift plans.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900 p-1">
            {(
              [
                { id: 'Schedule', label: 'Shift Schedule' },
                { id: 'WeeklyPlan', label: 'Weekly Shift Plan' },
                { id: 'Shifts', label: `Shifts (${activeShifts.length})` },
              ] as const
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  subTab === tab.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {currentUser.role === 'Admin' && onOpenShiftSettings && (
            <button
              type="button"
              onClick={onOpenShiftSettings}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              Shift Enforcement Settings
            </button>
          )}
        </div>
      </div>

      {/* Enforcement summary bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 text-xs text-slate-600 dark:text-slate-300">
        <div className="flex flex-wrap items-center gap-4">
          <span>
            Block clock-in if not scheduled:{' '}
            <strong className="text-slate-900 dark:text-white">
              {company.blockClockInIfNotScheduled ? 'ON' : 'OFF'}
            </strong>
          </span>
          <span>
            Allow Select Shift (if scheduled):{' '}
            <strong className="text-slate-900 dark:text-white">
              {company.allowSelectShiftOnClockIn ? 'YES' : 'OFF'}
            </strong>
          </span>
        </div>
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          Configured in Company Settings → Shifts
        </span>
      </div>

      {banner && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium ${
            banner.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{banner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: SHIFT SCHEDULE (LIST VIEW + CALENDAR VIEW + ACTIONS)           */}
      {/* ===================================================================== */}
      {subTab === 'Schedule' && (
        <div className="space-y-4">
          {/* Toolbar */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    From Date
                  </label>
                  <input
                    type="date"
                    value={fromDate}
                    onChange={e => setFromDate(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    To Date
                  </label>
                  <input
                    type="date"
                    value={toDate}
                    onChange={e => setToDate(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setFromDate(addDaysISO(fromDate, -7));
                      setToDate(addDaysISO(toDate, -7));
                    }}
                    className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                    title="Previous 7 days"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFromDate(initialWeekStart);
                      setToDate(addDaysISO(initialWeekStart, 6));
                    }}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    This Week
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFromDate(addDaysISO(fromDate, 7));
                      setToDate(addDaysISO(toDate, 7));
                    }}
                    className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                    title="Next 7 days"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    Department
                  </label>
                  <select
                    value={deptFilter}
                    onChange={e => setDeptFilter(e.target.value)}
                    className={inputClass}
                  >
                    <option value="ALL">All Departments</option>
                    {departments.map(d => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950">
                  <button
                    type="button"
                    onClick={() => setScheduleLayout('List')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold ${
                      scheduleLayout === 'List'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                    List View
                  </button>
                  <button
                    type="button"
                    onClick={() => setScheduleLayout('Calendar')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold ${
                      scheduleLayout === 'Calendar'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <Calendar className="w-3.5 h-3.5" />
                    Calendar View
                  </button>
                </div>

                {canManage && (
                  <>
                    <button
                      type="button"
                      onClick={openBulkAssignModal}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors"
                    >
                      <Users className="w-3.5 h-3.5" />
                      Shift Assignment
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSwitchDate(fromDate);
                        setSwitchUserA(activeEmployees[0]?.id || '');
                        setSwitchUserB(activeEmployees[1]?.id || '');
                        setSwitchModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      Switch Shift
                    </button>
                    <button
                      type="button"
                      onClick={handleEmailSchedule}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      Email Schedule
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {scheduleLayout === 'List' ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60">
                      <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300 sticky left-0 bg-slate-50 dark:bg-slate-950 z-10 min-w-[170px]">
                        Employee
                      </th>
                      {scheduleDates.map(d => (
                        <th
                          key={d}
                          className="py-2.5 px-2.5 font-semibold text-slate-600 dark:text-slate-300 min-w-[132px]"
                        >
                          <div>{getDayOfWeekShort(d)}</div>
                          <div className="text-[11px] font-normal text-slate-400 tabular-nums">
                            {formatDateDisplay(d, company.dateFormat)}
                          </div>
                        </th>
                      ))}
                      <th className="py-3 px-4 font-semibold text-right text-slate-700 dark:text-slate-200 min-w-[100px]">
                        Total Hours
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {activeEmployees.map(emp => {
                      let empTotalScheduled = 0;
                      return (
                        <tr
                          key={emp.id}
                          className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30"
                        >
                          <td className="py-3 px-4 sticky left-0 bg-white dark:bg-slate-900 z-10 border-r border-slate-100 dark:border-slate-800">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {emp.fullName}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {deptById[emp.departmentId]?.name || 'Unassigned'}
                            </div>
                          </td>
                          {scheduleDates.map(d => {
                            const cellEntries = schedules.filter(
                              s => s.userId === emp.id && s.date === d
                            );
                            for (const ce of cellEntries) {
                              const sh = shiftsById[ce.shiftId];
                              if (sh) empTotalScheduled += calcShiftDurationHours(sh);
                            }
                            const primaryShiftId = cellEntries[0]?.shiftId || '';

                            return (
                              <td key={d} className="py-2 px-2 align-top">
                                {canManage ? (
                                  <div className="space-y-1">
                                    <select
                                      value={primaryShiftId}
                                      onChange={e => {
                                        assignShiftSchedule(company.id, {
                                          userId: emp.id,
                                          date: d,
                                          shiftId: e.target.value,
                                        });
                                        bump();
                                      }}
                                      className="w-full px-2 py-1.5 text-[11px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100"
                                    >
                                      <option value="">— Off —</option>
                                      {activeShifts.map(sh => (
                                        <option key={sh.id} value={sh.id}>
                                          {sh.name} ({formatTimeDisplay(sh.startTime, company.timeFormat)}–{formatTimeDisplay(sh.stopTime, company.timeFormat)})
                                        </option>
                                      ))}
                                    </select>
                                    {cellEntries.length > 1 && (
                                      <div className="text-[10px] text-indigo-600 dark:text-indigo-400 font-medium">
                                        +{cellEntries.length - 1} more:{' '}
                                        {cellEntries
                                          .slice(1)
                                          .map(ce => shiftsById[ce.shiftId]?.name)
                                          .filter(Boolean)
                                          .join(', ')}
                                      </div>
                                    )}
                                  </div>
                                ) : cellEntries.length > 0 ? (
                                  <div className="space-y-1">
                                    {cellEntries.map(ce => {
                                      const sh = shiftsById[ce.shiftId];
                                      if (!sh) return null;
                                      return (
                                        <div
                                          key={ce.id}
                                          className="px-2 py-1 rounded-md bg-indigo-50 dark:bg-indigo-950/50 text-indigo-900 dark:text-indigo-200 text-[11px]"
                                        >
                                          <div className="font-semibold">{sh.name}</div>
                                          <div className="tabular-nums text-[10px] opacity-80">
                                            {formatTimeDisplay(sh.startTime, company.timeFormat)} –{' '}
                                            {formatTimeDisplay(sh.stopTime, company.timeFormat)}
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                            );
                          })}
                          <td className="py-3 px-4 text-right font-bold tabular-nums text-slate-900 dark:text-white">
                            {formatHours(empTotalScheduled, company.timeTotalsFormat)} hrs
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            /* Calendar View */
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3">
              {scheduleDates.map(d => {
                const dayEntries = schedules.filter(
                  s =>
                    s.date === d &&
                    activeEmployees.some(emp => emp.id === s.userId)
                );
                const dayTotalHrs = dayEntries.reduce((acc, ce) => {
                  const sh = shiftsById[ce.shiftId];
                  return acc + (sh ? calcShiftDurationHours(sh) : 0);
                }, 0);

                return (
                  <div
                    key={d}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 flex flex-col justify-between min-h-[190px]"
                  >
                    <div>
                      <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2 mb-2.5">
                        <div>
                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            {getDayOfWeekShort(d)}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {formatDateDisplay(d, company.dateFormat)}
                          </div>
                        </div>
                        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                          {formatHours(dayTotalHrs, company.timeTotalsFormat)}h
                        </span>
                      </div>

                      {dayEntries.length === 0 ? (
                        <p className="text-[11px] text-slate-400 py-4 text-center">
                          No shifts assigned
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {dayEntries.map(ce => {
                            const emp = users.find(u => u.id === ce.userId);
                            const sh = shiftsById[ce.shiftId];
                            if (!emp || !sh) return null;
                            return (
                              <div
                                key={ce.id}
                                className="p-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-[11px]"
                              >
                                <div className="font-semibold text-slate-900 dark:text-white truncate">
                                  {emp.fullName}
                                </div>
                                <div className="text-indigo-600 dark:text-indigo-400 font-medium">
                                  {sh.name}
                                </div>
                                <div className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                                  {formatTimeDisplay(sh.startTime, company.timeFormat)} –{' '}
                                  {formatTimeDisplay(sh.stopTime, company.timeFormat)}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: WEEKLY SHIFT PLAN (PART B3)                                    */}
      {/* ===================================================================== */}
      {subTab === 'WeeklyPlan' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setPlanDraft({});
                  setPlanWeekStart(addDaysISO(planWeekStart, -7));
                }}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-900 dark:text-white tabular-nums">
                Week of {formatDateDisplay(planWeekStart, company.dateFormat)} –{' '}
                {formatDateDisplay(addDaysISO(planWeekStart, 6), company.dateFormat)}
              </div>
              <button
                type="button"
                onClick={() => {
                  setPlanDraft({});
                  setPlanWeekStart(addDaysISO(planWeekStart, 7));
                }}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              {currentSavedPlan && (
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium ml-2">
                  Saved plan on file
                </span>
              )}
            </div>

            {canManage && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSaveWeekPlan}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors"
                >
                  <Save className="w-3.5 h-3.5" />
                  Save Weekly Plan
                </button>
                <button
                  type="button"
                  onClick={handleCopyPlanNextWeek}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold transition-colors"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy Forward to Next Week
                </button>
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60">
                    <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300 min-w-[170px]">
                      Employee
                    </th>
                    {planWeekDays.map(d => (
                      <th
                        key={d}
                        className="py-2.5 px-2.5 font-semibold text-slate-600 dark:text-slate-300 min-w-[128px]"
                      >
                        <div>{getDayOfWeekShort(d)}</div>
                        <div className="text-[11px] font-normal text-slate-400 tabular-nums">
                          {formatDateDisplay(d, company.dateFormat)}
                        </div>
                      </th>
                    ))}
                    <th className="py-3 px-4 font-semibold text-right text-slate-700 dark:text-slate-200">
                      Planned Hrs
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {activeEmployees.map(emp => {
                    let rowHrs = 0;
                    const empRow = effectivePlanGrid[emp.id] || {};
                    for (let i = 0; i < 7; i++) {
                      const sh = shiftsById[empRow[String(i)] || ''];
                      if (sh) rowHrs += calcShiftDurationHours(sh);
                    }
                    return (
                      <tr key={emp.id}>
                        <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                          <div>{emp.fullName}</div>
                          <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                            {deptById[emp.departmentId]?.name || 'Unassigned'}
                          </div>
                        </td>
                        {planWeekDays.map((d, offset) => {
                          const val = empRow[String(offset)] || '';
                          return (
                            <td key={d} className="py-2 px-2">
                              <select
                                disabled={!canManage}
                                value={val}
                                onChange={e => updatePlanCell(emp.id, offset, e.target.value)}
                                className="w-full px-2 py-1.5 text-[11px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100"
                              >
                                <option value="">— Off —</option>
                                {activeShifts.map(sh => (
                                  <option key={sh.id} value={sh.id}>
                                    {sh.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                          );
                        })}
                        <td className="py-3 px-4 text-right font-bold tabular-nums text-slate-900 dark:text-white">
                          {formatHours(rowHrs, company.timeTotalsFormat)} hrs
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: SHIFTS DEFINITIONS & RESTRICTIONS (PART B1)                    */}
      {/* ===================================================================== */}
      {subTab === 'Shifts' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={showArchivedShifts}
                onChange={e => setShowArchivedShifts(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              Show archived shifts
            </label>
            {canManage && (
              <button
                type="button"
                onClick={openNewShiftModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors"
              >
                <Plus className="w-4 h-4" />
                Add Shift
              </button>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60">
                    <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300">
                      Shift Name
                    </th>
                    <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300">
                      Start – Stop
                    </th>
                    <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300">
                      Auto Clock-Out
                    </th>
                    <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300">
                      Clock-In Restrictions
                    </th>
                    <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300">
                      Clock-Out Restrictions
                    </th>
                    <th className="py-3 px-4 font-semibold text-right text-slate-600 dark:text-slate-300">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {visibleShifts.map(sh => {
                    const inRules: string[] = [];
                    if (sh.ifClockInBeforeEnabled) {
                      inRules.push(
                        `Before ${formatTimeDisplay(sh.ifClockInBeforeTime, company.timeFormat)} → ${sh.ifClockInBeforeAction}`
                      );
                    }
                    if (sh.notAllowClockInBeforeEnabled) {
                      inRules.push(
                        `No IN before ${formatTimeDisplay(sh.notAllowClockInBeforeTime, company.timeFormat)}`
                      );
                    }
                    if (sh.notAllowClockInAfterEnabled) {
                      inRules.push(
                        `No IN after ${formatTimeDisplay(sh.notAllowClockInAfterTime, company.timeFormat)}`
                      );
                    }

                    const outRules: string[] = [];
                    if (sh.ifClockOutAfterEnabled) {
                      outRules.push(
                        `After ${formatTimeDisplay(sh.ifClockOutAfterTime, company.timeFormat)} → ${sh.ifClockOutAfterAction}`
                      );
                    }
                    if (sh.notAllowClockOutBeforeEnabled) {
                      outRules.push(
                        `No OUT before ${formatTimeDisplay(sh.notAllowClockOutBeforeTime, company.timeFormat)}`
                      );
                    }
                    if (sh.notAllowClockOutAfterEnabled) {
                      outRules.push(
                        `No OUT after ${formatTimeDisplay(sh.notAllowClockOutAfterTime, company.timeFormat)}`
                      );
                    }

                    return (
                      <tr
                        key={sh.id}
                        className={sh.archived ? 'opacity-60 bg-slate-50/40 dark:bg-slate-950/40' : ''}
                      >
                        <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                          <div className="flex items-center gap-2">
                            <Clock className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                            <span>{sh.name}</span>
                            {sh.archived && (
                              <span className="text-[10px] uppercase tracking-wider text-slate-400">
                                (Archived)
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 tabular-nums text-slate-700 dark:text-slate-200">
                          {formatTimeDisplay(sh.startTime, company.timeFormat)} –{' '}
                          {formatTimeDisplay(sh.stopTime, company.timeFormat)}{' '}
                          <span className="text-slate-400">
                            ({calcShiftDurationHours(sh).toFixed(2)}h)
                          </span>
                        </td>
                        <td className="py-3 px-4 tabular-nums text-slate-700 dark:text-slate-200">
                          {sh.autoClockOutEnabled
                            ? `ON @ ${formatTimeDisplay(sh.autoClockOutTime, company.timeFormat)}`
                            : 'Off'}
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                          {inRules.length > 0 ? inRules.join(' • ') : 'None (Phase 1 default)'}
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                          {outRules.length > 0 ? outRules.join(' • ') : 'None (Phase 1 default)'}
                        </td>
                        <td className="py-3 px-4 text-right">
                          {canManage && (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditShiftModal(sh)}
                                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                                title="Edit Shift"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setShiftArchived(company.id, sh.id, !sh.archived);
                                  bump();
                                }}
                                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                                title={sh.archived ? 'Restore Shift' : 'Archive Shift'}
                              >
                                {sh.archived ? (
                                  <RotateCcw className="w-3.5 h-3.5" />
                                ) : (
                                  <Archive className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: CREATE / EDIT SHIFT WITH FULL CLOCK-IN/OUT RESTRICTIONS        */}
      {/* ===================================================================== */}
      {shiftModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full p-6 shadow-xl my-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3 mb-4">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editingShift ? `Edit Shift — ${editingShift.name}` : 'Create Shift'}
              </h3>
              <button
                type="button"
                onClick={() => setShiftModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveShift} className="space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-1">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Shift Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={shiftForm.name}
                    onChange={e => setShiftForm(f => ({ ...f, name: e.target.value }))}
                    placeholder="e.g. Morning Dispatch"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Start Time *
                  </label>
                  <input
                    type="time"
                    required
                    value={shiftForm.startTime}
                    onChange={e => setShiftForm(f => ({ ...f, startTime: e.target.value }))}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Stop Time *
                  </label>
                  <input
                    type="time"
                    required
                    value={shiftForm.stopTime}
                    onChange={e => setShiftForm(f => ({ ...f, stopTime: e.target.value }))}
                    className={inputClass}
                  />
                </div>
              </div>

              {/* Auto Clock-Out */}
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-2.5">
                <label className="flex items-center justify-between gap-2 font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                  <span>Auto Clock-Out</span>
                  <input
                    type="checkbox"
                    checked={shiftForm.autoClockOutEnabled}
                    onChange={e =>
                      setShiftForm(f => ({ ...f, autoClockOutEnabled: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-indigo-600"
                  />
                </label>
                {shiftForm.autoClockOutEnabled && (
                  <div className="flex items-center gap-3">
                    <span className="text-slate-600 dark:text-slate-400">
                      Automatically clock out open punches at:
                    </span>
                    <input
                      type="time"
                      value={shiftForm.autoClockOutTime}
                      onChange={e =>
                        setShiftForm(f => ({ ...f, autoClockOutTime: e.target.value }))
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                )}
              </div>

              {/* Clock-In Restrictions */}
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="font-bold text-slate-900 dark:text-white">
                  Clock-In Restrictions
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="checkbox"
                    checked={shiftForm.ifClockInBeforeEnabled}
                    onChange={e =>
                      setShiftForm(f => ({ ...f, ifClockInBeforeEnabled: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span className="text-slate-700 dark:text-slate-300">If clock in before</span>
                  <input
                    type="time"
                    value={shiftForm.ifClockInBeforeTime}
                    onChange={e =>
                      setShiftForm(f => ({ ...f, ifClockInBeforeTime: e.target.value }))
                    }
                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <select
                    value={shiftForm.ifClockInBeforeAction}
                    onChange={e =>
                      setShiftForm(f => ({
                        ...f,
                        ifClockInBeforeAction: e.target.value as EarlyLateSnapAction,
                      }))
                    }
                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="Snap to shift time">Snap to shift start time</option>
                    <option value="Allow">Allow actual punch time</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="checkbox"
                    checked={shiftForm.notAllowClockInBeforeEnabled}
                    onChange={e =>
                      setShiftForm(f => ({
                        ...f,
                        notAllowClockInBeforeEnabled: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span className="text-slate-700 dark:text-slate-300">
                    Not allow to clock in before
                  </span>
                  <input
                    type="time"
                    value={shiftForm.notAllowClockInBeforeTime}
                    onChange={e =>
                      setShiftForm(f => ({
                        ...f,
                        notAllowClockInBeforeTime: e.target.value,
                      }))
                    }
                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="checkbox"
                    checked={shiftForm.notAllowClockInAfterEnabled}
                    onChange={e =>
                      setShiftForm(f => ({
                        ...f,
                        notAllowClockInAfterEnabled: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span className="text-slate-700 dark:text-slate-300">
                    Not allow to clock in after
                  </span>
                  <input
                    type="time"
                    value={shiftForm.notAllowClockInAfterTime}
                    onChange={e =>
                      setShiftForm(f => ({
                        ...f,
                        notAllowClockInAfterTime: e.target.value,
                      }))
                    }
                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              {/* Clock-Out Restrictions */}
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="font-bold text-slate-900 dark:text-white">
                  Clock-Out Restrictions
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="checkbox"
                    checked={shiftForm.ifClockOutAfterEnabled}
                    onChange={e =>
                      setShiftForm(f => ({ ...f, ifClockOutAfterEnabled: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span className="text-slate-700 dark:text-slate-300">If clock out after</span>
                  <input
                    type="time"
                    value={shiftForm.ifClockOutAfterTime}
                    onChange={e =>
                      setShiftForm(f => ({ ...f, ifClockOutAfterTime: e.target.value }))
                    }
                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <select
                    value={shiftForm.ifClockOutAfterAction}
                    onChange={e =>
                      setShiftForm(f => ({
                        ...f,
                        ifClockOutAfterAction: e.target.value as EarlyLateSnapAction,
                      }))
                    }
                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="Snap to shift time">Snap to shift stop time</option>
                    <option value="Allow">Allow actual punch time</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="checkbox"
                    checked={shiftForm.notAllowClockOutBeforeEnabled}
                    onChange={e =>
                      setShiftForm(f => ({
                        ...f,
                        notAllowClockOutBeforeEnabled: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span className="text-slate-700 dark:text-slate-300">
                    Not allow to clock out before
                  </span>
                  <input
                    type="time"
                    value={shiftForm.notAllowClockOutBeforeTime}
                    onChange={e =>
                      setShiftForm(f => ({
                        ...f,
                        notAllowClockOutBeforeTime: e.target.value,
                      }))
                    }
                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="checkbox"
                    checked={shiftForm.notAllowClockOutAfterEnabled}
                    onChange={e =>
                      setShiftForm(f => ({
                        ...f,
                        notAllowClockOutAfterEnabled: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span className="text-slate-700 dark:text-slate-300">
                    Not allow to clock out after
                  </span>
                  <input
                    type="time"
                    value={shiftForm.notAllowClockOutAfterTime}
                    onChange={e =>
                      setShiftForm(f => ({
                        ...f,
                        notAllowClockOutAfterTime: e.target.value,
                      }))
                    }
                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShiftModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
                >
                  {editingShift ? 'Save Shift' : 'Create Shift'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: BULK SHIFT ASSIGNMENT                                          */}
      {/* ===================================================================== */}
      {bulkModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3 mb-4">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Shift Assignment (Bulk)
              </h3>
              <button
                type="button"
                onClick={() => setBulkModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleBulkAssign} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Shift to Assign *
                </label>
                <select
                  required
                  value={bulkShiftId}
                  onChange={e => setBulkShiftId(e.target.value)}
                  className={inputClass}
                >
                  <option value="">Select Shift...</option>
                  {activeShifts.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({formatTimeDisplay(s.startTime, company.timeFormat)} –{' '}
                      {formatTimeDisplay(s.stopTime, company.timeFormat)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-4">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    checked={bulkTargetMode === 'Department'}
                    onChange={() => setBulkTargetMode('Department')}
                  />
                  <span>Assign by Department</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    checked={bulkTargetMode === 'Users'}
                    onChange={() => setBulkTargetMode('Users')}
                  />
                  <span>Checked Set of Users</span>
                </label>
              </div>

              {bulkTargetMode === 'Department' ? (
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Department
                  </label>
                  <select
                    value={bulkDeptId}
                    onChange={e => setBulkDeptId(e.target.value)}
                    className={inputClass}
                  >
                    {departments.map(d => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="max-h-36 overflow-y-auto border border-slate-200 dark:border-slate-700 rounded-xl p-2.5 space-y-1.5">
                  {users
                    .filter(u => !u.archived && u.status === 'Active')
                    .map(u => (
                      <label
                        key={u.id}
                        className="flex items-center gap-2 text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={bulkUserIds.includes(u.id)}
                          onChange={e => {
                            setBulkUserIds(prev =>
                              e.target.checked
                                ? [...prev, u.id]
                                : prev.filter(id => id !== u.id)
                            );
                          }}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        <span>{u.fullName}</span>
                      </label>
                    ))}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    From Date
                  </label>
                  <input
                    type="date"
                    required
                    value={bulkFrom}
                    onChange={e => setBulkFrom(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    To Date
                  </label>
                  <input
                    type="date"
                    required
                    value={bulkTo}
                    onChange={e => setBulkTo(e.target.value)}
                    className={inputClass}
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Days of Week
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {dayNames.map((label, dow) => {
                    const active = bulkWeekdays.includes(dow);
                    return (
                      <button
                        key={dow}
                        type="button"
                        onClick={() =>
                          setBulkWeekdays(prev =>
                            prev.includes(dow)
                              ? prev.filter(x => x !== dow)
                              : [...prev, dow]
                          )
                        }
                        className={`px-2.5 py-1 rounded-lg border text-xs font-semibold ${
                          active
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bulkAppendMultiple}
                  onChange={e => setBulkAppendMultiple(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                <span>Add alongside existing scheduled shift on the same day (multiple shifts)</span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBulkModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
                >
                  Assign Shifts
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: SWITCH SHIFT                                                   */}
      {/* ===================================================================== */}
      {switchModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3 mb-4">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Switch Shift Between Two Employees
              </h3>
              <button
                type="button"
                onClick={() => setSwitchModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSwitchShift} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Date
                </label>
                <input
                  type="date"
                  required
                  value={switchDate}
                  onChange={e => setSwitchDate(e.target.value)}
                  className={inputClass}
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  First Employee
                </label>
                <select
                  required
                  value={switchUserA}
                  onChange={e => setSwitchUserA(e.target.value)}
                  className={inputClass}
                >
                  <option value="">Select Employee...</option>
                  {activeEmployees.map(u => (
                    <option key={u.id} value={u.id}>
                      {u.fullName}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Second Employee
                </label>
                <select
                  required
                  value={switchUserB}
                  onChange={e => setSwitchUserB(e.target.value)}
                  className={inputClass}
                >
                  <option value="">Select Employee...</option>
                  {activeEmployees.map(u => (
                    <option key={u.id} value={u.id}>
                      {u.fullName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSwitchModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
                >
                  Confirm Switch
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
