import React, { useState, useEffect, useMemo } from 'react';
import {
  Clock,
  LogOut,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  LogIn,
  Calendar,
  CalendarClock,
  ChevronRight,
  MessageSquare,
} from 'lucide-react';
import { AppUser, Company } from '../types/timeclock';
import {
  getActiveOpenRecordForUser,
  getCompanyById,
  getDepartments,
  getNextScheduledShiftForUser,
  getScheduledShiftsForUserOnDate,
  getShifts,
  getTimeRecords,
  getTodayISO,
  getUsers,
  punchClockIn,
  punchClockOut,
  signOutSession,
} from '../services/dataStore';
import { signOutCloudWorkspace } from '../services/cloudStore';
import { SyncStatusBanner } from './SyncStatusBanner';
import {
  addDaysISO,
  formatDateDisplay,
  formatHours,
  formatTimeDisplay,
  parseTimeToMinutes,
} from '../services/calculations';

interface PunchClockScreenProps {
  user: AppUser;
  company: Company;
  onNavigate: (path: string) => void;
  onSignOut: () => void;
}

export default function PunchClockScreen({
  user: initialUser,
  company: initialCompany,
  onNavigate,
  onSignOut,
}: PunchClockScreenProps) {
  const [now, setNow] = useState(() => new Date());
  const [comment, setComment] = useState('');
  const [selectedShiftId, setSelectedShiftId] = useState('');
  const [confirmationMsg, setConfirmationMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    const onStoreUpdated = () => setRefreshTick(t => t + 1);
    window.addEventListener('tsm-store-updated', onStoreUpdated);
    return () => {
      clearInterval(timer);
      window.removeEventListener('tsm-store-updated', onStoreUpdated);
    };
  }, []);

  const company = useMemo(
    () => getCompanyById(initialCompany.id) || initialCompany,
    [initialCompany, refreshTick]
  );

  const user = useMemo(() => {
    const all = getUsers(company.id, { includeArchived: true });
    return all.find(u => u.id === initialUser.id) || initialUser;
  }, [company.id, initialUser, refreshTick]);

  const effectiveTimezone =
    user.timezone && user.timezone !== 'Company default'
      ? user.timezone
      : company.defaultTimezone || 'America/New_York';

  const departmentName = useMemo(() => {
    const depts = getDepartments(company.id);
    return depts.find(d => d.id === user.departmentId)?.name || 'Unassigned';
  }, [company.id, user.departmentId, refreshTick]);

  const todayISO = getTodayISO();

  const allShiftsById = useMemo(() => {
    const map: Record<string, string> = {};
    getShifts(company.id, { includeArchived: true }).forEach(s => {
      map[s.id] = `${s.name} (${formatTimeDisplay(s.startTime, company.timeFormat)} – ${formatTimeDisplay(s.stopTime, company.timeFormat)})`;
    });
    return map;
  }, [company.id, company.timeFormat, refreshTick]);

  const todayScheduledShifts = useMemo(
    () =>
      getScheduledShiftsForUserOnDate(company.id, user.id, todayISO).filter(
        s => !s.archived
      ),
    [company.id, user.id, todayISO, refreshTick]
  );

  const nextScheduledShift = useMemo(
    () => getNextScheduledShiftForUser(company.id, user.id, addDaysISO(todayISO, 1)),
    [company.id, user.id, todayISO, refreshTick]
  );

  useEffect(() => {
    if (todayScheduledShifts.length === 0) {
      setSelectedShiftId('');
    } else if (!todayScheduledShifts.some(s => s.id === selectedShiftId)) {
      setSelectedShiftId(todayScheduledShifts[0].id);
    }
  }, [todayScheduledShifts, selectedShiftId]);

  const openRecord = useMemo(
    () => getActiveOpenRecordForUser(company.id, user.id),
    [company.id, user.id, refreshTick]
  );

  const todayRecords = useMemo(() => {
    return getTimeRecords(company.id).filter(
      r =>
        r.userId === user.id &&
        r.date === todayISO &&
        r.recordType === 'Work' &&
        r.requestStatus !== 'Pending' &&
        r.requestStatus !== 'Denied'
    );
  }, [company.id, user.id, todayISO, refreshTick]);

  // Format live time in company timezone
  const liveTimeDisplay = useMemo(() => {
    try {
      return now.toLocaleTimeString('en-US', {
        timeZone: effectiveTimezone,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: company.timeFormat !== '24-hour',
      });
    } catch {
      return now.toLocaleTimeString();
    }
  }, [now, effectiveTimezone, company.timeFormat]);

  const liveDateDisplay = useMemo(() => {
    try {
      return now.toLocaleDateString('en-US', {
        timeZone: effectiveTimezone,
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      });
    } catch {
      return now.toDateString();
    }
  }, [now, effectiveTimezone]);

  // Compute elapsed time if currently clocked in
  const elapsedMinutes = useMemo(() => {
    if (!openRecord || !openRecord.timeIn) return 0;
    const inMins = parseTimeToMinutes(openRecord.timeIn);
    if (inMins === null) return 0;
    const nowMins = now.getHours() * 60 + now.getMinutes();
    return Math.max(0, nowMins - inMins);
  }, [openRecord, now]);

  const elapsedSoFarLabel = useMemo(() => {
    if (!openRecord || !openRecord.timeIn) return '';
    const h = Math.floor(elapsedMinutes / 60);
    const m = elapsedMinutes % 60;
    return `${h}h ${String(m).padStart(2, '0')}m elapsed`;
  }, [openRecord, elapsedMinutes]);

  const totalClosedHoursToday = useMemo(() => {
    return todayRecords.reduce((sum, r) => {
      if (r.workingNow || !r.timeOut) return sum;
      return sum + (r.savedWorkedHours || 0);
    }, 0);
  }, [todayRecords]);

  const totalLiveHoursToday = useMemo(() => {
    return totalClosedHoursToday + elapsedMinutes / 60;
  }, [totalClosedHoursToday, elapsedMinutes]);

  const dailyProgressPercent = useMemo(() => {
    return Math.min(100, Math.max(0, (totalLiveHoursToday / 8) * 100));
  }, [totalLiveHoursToday]);

  const handlePunch = () => {
    setErrorMsg('');

    if (!openRecord) {
      const res = punchClockIn(
        company.id,
        user.id,
        comment,
        company.allowSelectShiftOnClockIn && selectedShiftId ? selectedShiftId : undefined
      );
      if ('error' in res) {
        setConfirmationMsg('');
        setErrorMsg(res.error);
        return;
      }
      setComment('');
      setConfirmationMsg(
        `Clocked in at ${formatTimeDisplay(res.record.timeIn, company.timeFormat)}`
      );
      setRefreshTick(t => t + 1);
    } else {
      const res = punchClockOut(company.id, user.id, comment);
      if ('error' in res) {
        setConfirmationMsg('');
        setErrorMsg(res.error);
        return;
      }
      setComment('');
      setConfirmationMsg(
        `Clocked out at ${formatTimeDisplay(res.record.timeOut, company.timeFormat)}`
      );
      setRefreshTick(t => t + 1);
    }
  };

  const isClockedIn = Boolean(openRecord);
  const isNoteRequiredNow = !isClockedIn && Boolean(company.requireNoteOnClockIn);
  const showNoteField = Boolean(user.permissions.allowComments) || isNoteRequiredNow;

  const latestClosedPunchToday = useMemo(() => {
    const closed = todayRecords.filter(r => !r.workingNow && Boolean(r.timeOut));
    if (closed.length === 0) return null;
    return closed.reduce((latest, curr) => {
      const latestOut = parseTimeToMinutes(latest.timeOut) ?? -1;
      const currOut = parseTimeToMinutes(curr.timeOut) ?? -1;
      if (currOut > latestOut) return curr;
      if (currOut === latestOut) {
        return (curr.createdAt || '') >= (latest.createdAt || '') ? curr : latest;
      }
      return latest;
    }, closed[0]);
  }, [todayRecords]);

  return (
    <div className="min-h-screen app-canvas-bg text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Clean 3-Zone Top Bar */}
      <header className="bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 lg:px-8 py-3 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-4 sm:gap-8">
          {/* Zone 1: Brand Wordmark */}
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <Clock className="w-5 h-5" />
            </div>
            <span className="text-sm sm:text-base font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap truncate max-w-[160px] sm:max-w-none">
              {company.name}
            </span>
          </div>

          {/* Zone 2: Concise Single-Line Navigation Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-semibold text-slate-600 dark:text-slate-300">
            <button
              type="button"
              onClick={() => onNavigate('/my-hours')}
              className="hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors whitespace-nowrap shrink-0"
            >
              My Hours
            </button>
            {(user.role === 'Admin' || user.role === 'Manager') && (
              <button
                type="button"
                onClick={() => onNavigate('/admin')}
                className="hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors whitespace-nowrap shrink-0"
              >
                Admin Console
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('/account')}
              className="hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors whitespace-nowrap shrink-0"
            >
              Account
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Timesheet</span>
            </button>
          </nav>

          {/* Zone 3: Primary Account Action */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('/my-hours')}
              className="md:hidden min-h-[40px] px-3 py-1.5 text-xs font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 rounded-xl whitespace-nowrap"
            >
              My Hours
            </button>
            <button
              type="button"
              onClick={async () => {
                await signOutCloudWorkspace();
                signOutSession();
                onSignOut();
              }}
              className="min-h-[40px] px-3.5 py-2 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Responsive Terminal Grid */}
      <main className="flex-1 flex flex-col justify-center px-4 sm:px-6 lg:px-8 py-6 sm:py-10 pb-24 md:pb-10">
        <div className="max-w-5xl mx-auto w-full">
          <SyncStatusBanner />
        </div>
        <div className="max-w-5xl mx-auto w-full grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Primary Column: Digital Timepiece & Tactile Punch Control */}
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-3xl p-6 sm:p-8 lg:p-10 shadow-sm flex flex-col justify-between space-y-6">
            {/* Identity & Shift State Header */}
            <div className="flex items-start justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                  {user.fullName}
                </h1>
                <div className="flex items-center gap-2 flex-wrap text-xs font-medium text-slate-500 dark:text-slate-400 mt-1">
                  <span>{departmentName}</span>
                  <span aria-hidden="true">·</span>
                  <span>{user.role}</span>
                  <span aria-hidden="true">·</span>
                  <span>{effectiveTimezone}</span>
                </div>
              </div>

              <div className="text-right shrink-0">
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-bold ${
                    isClockedIn
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {isClockedIn ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>On Shift</span>
                    </>
                  ) : latestClosedPunchToday ? (
                    <>
                      <Clock className="w-4 h-4 shrink-0" />
                      <span>Clocked out today</span>
                    </>
                  ) : (
                    <>
                      <Clock className="w-4 h-4 shrink-0" />
                      <span>Not clocked in today</span>
                    </>
                  )}
                </span>
              </div>
            </div>

            {/* Precision Digital Timepiece */}
            <div className="py-4 text-center space-y-2">
              <div className="text-4xl sm:text-6xl font-extrabold font-mono tabular-nums tracking-tight text-slate-900 dark:text-white">
                {liveTimeDisplay}
              </div>
              <div className="text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <span>{liveDateDisplay}</span>
              </div>
            </div>

            {/* Alerts */}
            {confirmationMsg && (
              <div
                role="status"
                className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/80 text-emerald-800 dark:text-emerald-300 text-sm font-semibold flex items-center justify-center gap-2 animate-fadeIn"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>{confirmationMsg}</span>
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/80 text-red-700 dark:text-red-300 text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 animate-fadeIn"
              >
                <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Scheduled Shift Selector / Schedule Status (Phase 2 Part B4) */}
            {!isClockedIn && todayScheduledShifts.length > 0 && company.allowSelectShiftOnClockIn && (
              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300">
                  <CalendarClock className="w-3.5 h-3.5 text-indigo-500" />
                  <span>Select Scheduled Shift</span>
                </label>
                <select
                  value={selectedShiftId}
                  onChange={e => setSelectedShiftId(e.target.value)}
                  className="w-full min-h-[46px] px-3.5 py-2.5 text-sm font-semibold border border-slate-300 dark:border-slate-700 rounded-xl bg-slate-50/70 dark:bg-slate-950 text-slate-900 dark:text-white focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-colors"
                >
                  {todayScheduledShifts.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({formatTimeDisplay(s.startTime, company.timeFormat)} –{' '}
                      {formatTimeDisplay(s.stopTime, company.timeFormat)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!isClockedIn && todayScheduledShifts.length > 0 && !company.allowSelectShiftOnClockIn && (
              <div className="px-3.5 py-2.5 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200/80 dark:border-indigo-800/70 text-xs font-semibold text-indigo-800 dark:text-indigo-200 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <CalendarClock className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span>Scheduled Today: {todayScheduledShifts[0].name}</span>
                </span>
                <span className="font-mono tabular-nums">
                  {formatTimeDisplay(todayScheduledShifts[0].startTime, company.timeFormat)} –{' '}
                  {formatTimeDisplay(todayScheduledShifts[0].stopTime, company.timeFormat)}
                </span>
              </div>
            )}

            {!isClockedIn && company.blockClockInIfNotScheduled && todayScheduledShifts.length === 0 && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/80 text-xs font-semibold text-amber-800 dark:text-amber-200 flex items-start gap-2">
                <CalendarClock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>
                  {nextScheduledShift
                    ? `No shift scheduled today. Next scheduled shift: "${nextScheduledShift.shift.name}" (${formatTimeDisplay(nextScheduledShift.shift.startTime, company.timeFormat)} – ${formatTimeDisplay(nextScheduledShift.shift.stopTime, company.timeFormat)}) on ${formatDateDisplay(nextScheduledShift.entry.date, company.dateFormat)}.`
                    : 'No shift scheduled today and no upcoming shift is currently assigned.'}
                </span>
              </div>
            )}

            {/* Shift Note Input (Optional or Required on Clock-In per Company Settings) */}
            {showNoteField && (
              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300">
                  <MessageSquare className="w-3.5 h-3.5 text-slate-400" />
                  <span>
                    {isNoteRequiredNow ? 'Shift Note (required to clock in)' : 'Shift Note (optional)'}
                  </span>
                </label>
                <input
                  type="text"
                  value={comment}
                  onChange={e => setComment(e.target.value)}
                  placeholder={
                    isNoteRequiredNow
                      ? 'Required: Enter shift or route note before clocking in...'
                      : 'Add route, project, or shift note before punching...'
                  }
                  className={`w-full min-h-[46px] px-3.5 py-2.5 text-sm border rounded-xl bg-slate-50/70 dark:bg-slate-950 text-slate-900 dark:text-white placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-colors ${
                    isNoteRequiredNow && !comment.trim()
                      ? 'border-amber-400 dark:border-amber-600'
                      : 'border-slate-300 dark:border-slate-700'
                  }`}
                />
              </div>
            )}

            {/* Dominant Primary Punch Action */}
            <div className="space-y-3 pt-1">
              <button
                type="button"
                onClick={handlePunch}
                className={`w-full min-h-[68px] py-4 px-6 rounded-2xl text-lg sm:text-xl font-extrabold tracking-tight text-white shadow-md transition-all active:scale-[0.98] flex items-center justify-center gap-3 ${
                  isClockedIn
                    ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-600/20'
                    : 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20'
                }`}
              >
                {isClockedIn ? (
                  <>
                    <LogOut className="w-6 h-6 shrink-0" />
                    <span>CLOCK OUT</span>
                  </>
                ) : (
                  <>
                    <LogIn className="w-6 h-6 shrink-0" />
                    <span>CLOCK IN</span>
                  </>
                )}
              </button>

              <div className="text-center text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300">
                {isClockedIn && openRecord ? (
                  <span>
                    Started at{' '}
                    <strong className="font-mono tabular-nums text-slate-900 dark:text-white">
                      {formatTimeDisplay(openRecord.timeIn, company.timeFormat)}
                    </strong>{' '}
                    · <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">{elapsedSoFarLabel}</span>
                  </span>
                ) : latestClosedPunchToday ? (
                  <span>
                    Last punch out today at{' '}
                    <strong className="font-mono tabular-nums text-slate-900 dark:text-white">
                      {formatTimeDisplay(latestClosedPunchToday.timeOut, company.timeFormat)}
                    </strong>
                  </span>
                ) : (
                  <span className="text-slate-500 dark:text-slate-400">
                    Tap CLOCK IN above when starting your shift
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Secondary Column: Today's Shift Progress & Chronological Ledger */}
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-3xl p-6 sm:p-8 shadow-sm flex flex-col justify-between space-y-6">
            <div className="space-y-5">
              <div>
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Today&apos;s Shift Activity
                  </h2>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {formatDateDisplay(todayISO, company.dateFormat)}
                  </span>
                </div>

                {/* Daily Progress Strip */}
                <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Hours Logged Today
                    </span>
                    <span className="text-xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
                      {formatHours(totalLiveHoursToday, company.timeTotalsFormat)}{' '}
                      <span className="text-xs font-semibold text-slate-400">/ 8.00 hrs</span>
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        isClockedIn ? 'bg-emerald-500' : 'bg-indigo-600'
                      }`}
                      style={{ width: `${dailyProgressPercent}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* Chronological Punch List */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <span>Recorded Punches</span>
                  <span className="font-mono tabular-nums">{todayRecords.length} total</span>
                </div>

                {todayRecords.length === 0 ? (
                  <div className="py-10 px-4 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl space-y-1.5">
                    <Clock className="w-6 h-6 text-slate-400 mx-auto" />
                    <p className="text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-300">
                      No punches recorded today yet
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Tap CLOCK IN on the terminal to log your first shift entry today.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border-y border-slate-100 dark:border-slate-800">
                    {todayRecords.map(rec => {
                      const active = rec.workingNow || !rec.timeOut;
                      return (
                        <div
                          key={rec.id}
                          className="py-3 flex items-center justify-between gap-3 text-xs sm:text-sm"
                        >
                          <div className="min-w-0">
                            <div className="font-mono tabular-nums flex items-center gap-2">
                              <span className="font-bold text-slate-900 dark:text-white">
                                {formatTimeDisplay(rec.timeIn, company.timeFormat)}
                              </span>
                              <span className="text-slate-400">→</span>
                              <span
                                className={
                                  active
                                    ? 'font-bold text-emerald-600 dark:text-emerald-400'
                                    : 'font-bold text-slate-900 dark:text-white'
                                }
                              >
                                {active
                                  ? 'Active Shift'
                                  : formatTimeDisplay(rec.timeOut, company.timeFormat)}
                              </span>
                            </div>
                            {rec.shiftId && allShiftsById[rec.shiftId] && (
                              <p className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 truncate mt-0.5">
                                {allShiftsById[rec.shiftId]}
                              </p>
                            )}
                            {rec.comment && (
                              <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                {rec.comment}
                              </p>
                            )}
                          </div>

                          <div className="font-mono tabular-nums font-bold text-slate-900 dark:text-white shrink-0">
                            {active
                              ? elapsedSoFarLabel.replace(' elapsed', '')
                              : `${formatHours(rec.savedWorkedHours || 0, company.timeTotalsFormat)} hrs`}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Quick Workspace Links Footer */}
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={() => onNavigate('/my-hours')}
                className="flex-1 min-h-[44px] px-4 py-2.5 text-xs font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors flex items-center justify-between whitespace-nowrap"
              >
                <span>View Full Timecard</span>
                <ChevronRight className="w-4 h-4 text-slate-400" />
              </button>
              {(user.role === 'Admin' || user.role === 'Manager') && (
                <button
                  type="button"
                  onClick={() => onNavigate('/admin')}
                  className="flex-1 min-h-[44px] px-4 py-2.5 text-xs font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 rounded-xl transition-colors flex items-center justify-between whitespace-nowrap"
                >
                  <span>Admin Console</span>
                  <ChevronRight className="w-4 h-4 text-indigo-500" />
                </button>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Mobile Fixed Bottom Navigation Bar (<= 60px, well within 15% cap) */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-[env(safe-area-inset-bottom,0px)]">
        <div
          className={`grid ${
            user.role === 'Admin' || user.role === 'Manager' ? 'grid-cols-4' : 'grid-cols-3'
          } items-center h-14 px-2`}
        >
          <button
            type="button"
            onClick={() => onNavigate('/clock')}
            className="h-full flex flex-col items-center justify-center text-indigo-600 dark:text-indigo-400"
          >
            <Clock className="w-5 h-5" />
            <span className="text-[10px] font-bold mt-0.5 whitespace-nowrap">Punch Clock</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/my-hours')}
            className="h-full flex flex-col items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          >
            <Calendar className="w-5 h-5" />
            <span className="text-[10px] font-medium mt-0.5 whitespace-nowrap">My Hours</span>
          </button>
          {(user.role === 'Admin' || user.role === 'Manager') && (
            <button
              type="button"
              onClick={() => onNavigate('/admin')}
              className="h-full flex flex-col items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            >
              <CheckCircle2 className="w-5 h-5" />
              <span className="text-[10px] font-medium mt-0.5 whitespace-nowrap">Admin</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="h-full flex flex-col items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          >
            <ArrowLeft className="w-5 h-5" />
            <span className="text-[10px] font-medium mt-0.5 whitespace-nowrap">Timesheet</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
