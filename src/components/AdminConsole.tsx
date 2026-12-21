import React, { useState, useEffect, useMemo } from 'react';
import {
  LayoutDashboard,
  Clock,
  CheckSquare,
  Users,
  Building2,
  FileBarChart,
  Settings,
  Bell,
  Search,
  LogOut,
  Menu,
  X,
  Sun,
  Moon,
  ArrowUpRight,
  CalendarClock,
  Palmtree,
  ShieldCheck,
  UserCog,
} from 'lucide-react';
import { AppUser, Company } from '../types/timeclock';
import {
  getCompanyById,
  getDepartments,
  getOvertimeEvaluationOptions,
  getPtoRequests,
  getTimeRecords,
  getTodayISO,
  getUsers,
  isCloudRuntimeActive,
  signOutSession,
} from '../services/dataStore';
import {
  type CloudAuthState,
  getCloudAuthState,
  signOutCloudWorkspace,
  subscribeCloudAuthState,
} from '../services/cloudStore';
import { SyncStatusBanner } from './SyncStatusBanner';
import {
  EvaluatedRecord,
  evaluateRecordsWithOvertime,
  formatDateDisplay,
  formatHours,
  formatTimeDisplay,
  getPayPeriodRange,
  isRecordPendingApproval,
  parseTimeToMinutes,
  summarizeEvaluatedRecords,
} from '../services/calculations';
import TimeRecordsViews from './admin/TimeRecordsViews';
import { DepartmentsView, UsersView } from './admin/UsersAndDeptsViews';
import {
  ApprovalsView,
  CompanySettingsView,
  NotificationsView,
  ReportsView,
} from './admin/ReportsAndSettingsViews';
import ShiftsViews from './admin/ShiftsViews';
import PtoViews from './admin/PtoViews';

export type AdminViewId =
  | 'Dashboard'
  | 'Time Records'
  | 'Approvals'
  | 'Shifts'
  | 'PTO'
  | 'Users'
  | 'Departments'
  | 'Reports'
  | 'Company Settings'
  | 'Notifications'
  | 'Audit Log';

interface AdminConsoleProps {
  user: AppUser;
  company: Company;
  onNavigate: (path: string) => void;
  onSignOut: () => void;
}

export default function AdminConsole({
  user: initialUser,
  company: initialCompany,
  onNavigate,
  onSignOut,
}: AdminConsoleProps) {
  const [activeView, setActiveView] = useState<AdminViewId>('Dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);
  const [cloudState, setCloudState] = useState<CloudAuthState>(() => getCloudAuthState());
  const [auditSearch, setAuditSearch] = useState('');
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      localStorage.getItem('theme') === 'dark' ||
      document.documentElement.classList.contains('dark')
    );
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'theme') {
        const nextDark = e.newValue === 'dark';
        setIsDark(nextDark);
        document.documentElement.classList.toggle('dark', nextDark);
      }
    };
    const onStoreUpdated = () => setRefreshTick(t => t + 1);
    window.addEventListener('storage', onStorage);
    window.addEventListener('tsm-store-updated', onStoreUpdated);
    const unsubCloud = subscribeCloudAuthState(setCloudState);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('tsm-store-updated', onStoreUpdated);
      unsubCloud();
    };
  }, []);

  const toggleTheme = () => {
    const next = !isDark;
    setIsDark(next);
    localStorage.setItem('theme', next ? 'dark' : 'light');
    document.documentElement.classList.toggle('dark', next);
  };

  const triggerRefresh = () => setRefreshTick(t => t + 1);

  const company = useMemo(
    () => getCompanyById(initialCompany.id) || initialCompany,
    [initialCompany, refreshTick]
  );

  const allUsers = useMemo(
    () => getUsers(company.id, { includeArchived: true }),
    [company.id, refreshTick]
  );

  const currentUser = useMemo(
    () => allUsers.find(u => u.id === initialUser.id) || initialUser,
    [allUsers, initialUser]
  );

  const activeUsers = useMemo(
    () => allUsers.filter(u => !u.archived && u.status === 'Active'),
    [allUsers]
  );

  const departments = useMemo(
    () => getDepartments(company.id),
    [company.id, refreshTick]
  );

  const records = useMemo(
    () => getTimeRecords(company.id),
    [company.id, refreshTick]
  );

  const otEvalOptions = useMemo(
    () => getOvertimeEvaluationOptions(company.id),
    [company.id, refreshTick]
  );

  const pendingPtoRequestsCount = useMemo(
    () => getPtoRequests(company.id).filter(r => r.status === 'Pending').length,
    [company.id, refreshTick]
  );

  const deptMap = useMemo(() => {
    const map: Record<string, string> = {};
    departments.forEach(d => {
      map[d.id] = d.name;
    });
    return map;
  }, [departments]);

  const usersById = useMemo(() => {
    const map: Record<string, AppUser> = {};
    allUsers.forEach(u => {
      map[u.id] = u;
    });
    return map;
  }, [allUsers]);

  // Pending approvals count (live counter)
  const pendingApprovalRecords = useMemo(() => {
    if (company.approvalMode === 'Off') return [];
    return records.filter(r => isRecordPendingApproval(r, company));
  }, [records, company]);

  const pendingCount = pendingApprovalRecords.length;

  // Sidebar items respecting permissions
  const navItems = useMemo(() => {
    const items: Array<{
      id: AdminViewId;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      badge?: number;
      visible: boolean;
    }> = [
      {
        id: 'Dashboard',
        label: 'Dashboard',
        icon: LayoutDashboard,
        visible: true,
      },
      {
        id: 'Time Records',
        label: 'Time Records',
        icon: Clock,
        visible: true,
      },
      {
        id: 'Approvals',
        label: 'Approvals',
        icon: CheckSquare,
        badge: pendingCount,
        visible:
          company.approvalMode !== 'Off' && Boolean(currentUser.permissions.allowApproveRecords),
      },
      {
        id: 'Shifts',
        label: 'Shifts',
        icon: CalendarClock,
        visible: true,
      },
      {
        id: 'PTO',
        label: 'PTO',
        icon: Palmtree,
        badge: pendingPtoRequestsCount > 0 ? pendingPtoRequestsCount : undefined,
        visible: true,
      },
      {
        id: 'Users',
        label: 'Users',
        icon: Users,
        visible: Boolean(currentUser.permissions.accessUsers),
      },
      {
        id: 'Departments',
        label: 'Departments',
        icon: Building2,
        visible: true,
      },
      {
        id: 'Reports',
        label: 'Reports',
        icon: FileBarChart,
        visible: Boolean(currentUser.permissions.allowViewReports),
      },
      {
        id: 'Company Settings',
        label: 'Company Settings',
        icon: Settings,
        visible: Boolean(currentUser.permissions.accessCompanySettings),
      },
      {
        id: 'Notifications',
        label: 'Notifications',
        icon: Bell,
        visible: Boolean(currentUser.permissions.accessNotifications),
      },
      {
        id: 'Audit Log',
        label: 'Audit Log',
        icon: ShieldCheck,
        visible: currentUser.role === 'Admin' || currentUser.role === 'Manager',
      },
    ];
    return items.filter(i => i.visible);
  }, [company.approvalMode, currentUser.permissions, currentUser.role, pendingCount, pendingPtoRequestsCount]);

  // Ensure activeView is permitted
  useEffect(() => {
    if (!navItems.some(i => i.id === activeView)) {
      setActiveView('Dashboard');
    }
  }, [navItems, activeView]);

  // ==========================================================================
  // DASHBOARD METRICS (Part D1)
  // ==========================================================================
  const todayISO = getTodayISO();
  const currentPeriod = useMemo(
    () => getPayPeriodRange(company, todayISO, 0),
    [company, todayISO]
  );

  const evaluatedMap = useMemo(
    () => evaluateRecordsWithOvertime(records, company, usersById, undefined, otEvalOptions),
    [records, company, usersById, otEvalOptions]
  );

  const dashboardStats = useMemo(() => {
    const todayWorkRecords = records.filter(
      r =>
        r.date === todayISO &&
        r.recordType === 'Work' &&
        r.requestStatus !== 'Pending' &&
        r.requestStatus !== 'Denied'
    );

    const openRecordsNow = records.filter(
      r =>
        r.recordType === 'Work' &&
        (r.workingNow || !r.timeOut) &&
        r.requestStatus !== 'Pending' &&
        r.requestStatus !== 'Denied'
    );

    const clockedInUserIds = new Set(openRecordsNow.map(r => r.userId));
    const clockedOutTodayUserIds = new Set(
      todayWorkRecords
        .filter(r => !r.workingNow && Boolean(r.timeOut) && !clockedInUserIds.has(r.userId))
        .map(r => r.userId)
    );

    const activeEmpList = activeUsers;
    const noEntryTodayCount = activeEmpList.filter(
      u => !records.some(r => r.userId === u.id && r.date === todayISO)
    ).length;

    // Current Pay Period records
    const periodRecs = records.filter(
      r =>
        r.requestStatus !== 'Pending' &&
        r.requestStatus !== 'Denied' &&
        r.date >= currentPeriod.startDate &&
        r.date <= currentPeriod.endDate
    );

    const periodEvals = periodRecs
      .map(r => evaluatedMap.get(r.id))
      .filter((x): x is EvaluatedRecord => Boolean(x));
    const periodSummary = summarizeEvaluatedRecords(periodEvals);

    const usersWithNoEntryInPeriod = activeEmpList.filter(
      u => !periodRecs.some(r => r.userId === u.id)
    );

    const now = new Date();
    const nowMins = now.getHours() * 60 + now.getMinutes();

    const whoIsInRows = openRecordsNow.map(rec => {
      const emp = usersById[rec.userId];
      const inMins = parseTimeToMinutes(rec.timeIn) ?? nowMins;
      let diffMins = nowMins - inMins;
      if (diffMins < 0) diffMins = 0;
      const hoursSoFar = diffMins / 60;
      return {
        record: rec,
        employeeName: emp?.fullName || 'Unknown',
        departmentName: deptMap[emp?.departmentId || ''] || 'Unassigned',
        clockedInAt: formatTimeDisplay(rec.timeIn, company.timeFormat),
        hoursSoFar: formatHours(hoursSoFar, company.timeTotalsFormat),
      };
    });

    return {
      clockedInNowCount: clockedInUserIds.size,
      clockedOutTodayCount: clockedOutTodayUserIds.size,
      noEntryTodayCount,
      periodPaidHours: periodSummary.paidHours,
      periodTotalRecords: periodRecs.length,
      usersWithNoEntryInPeriod,
      whoIsInRows,
    };
  }, [
    records,
    todayISO,
    activeUsers,
    currentPeriod,
    evaluatedMap,
    usersById,
    deptMap,
    company.timeFormat,
    company.timeTotalsFormat,
  ]);

  const handleGlobalSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (globalSearch.trim()) {
      setActiveView('Time Records');
      setMobileMenuOpen(false);
    }
  };

  const canGoApprovals =
    company.approvalMode !== 'Off' && Boolean(currentUser.permissions.allowApproveRecords);
  const canGoReports = Boolean(currentUser.permissions.allowViewReports);

  return (
    <div className="min-h-screen app-canvas-bg text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Top Bar — 3-Zone SaaS Console Contract */}
      <header className="bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 h-14 flex items-center justify-between gap-4 sm:gap-8 sticky top-0 z-30 print:hidden">
        {/* Zone 1: Mobile Trigger + Single-line Breadcrumb Wordmark */}
        <div className="flex items-center gap-2 min-w-0 shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="md:hidden min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            aria-label="Toggle Menu"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          <button
            type="button"
            onClick={() => setActiveView('Dashboard')}
            className="text-base font-extrabold tracking-tight text-slate-900 dark:text-white truncate max-w-[200px] sm:max-w-[280px] text-left"
          >
            {company.name}
          </button>
        </div>

        {/* Zone 2: Clean Single-Line Workspace Links */}
        <nav className="hidden lg:flex items-center gap-6 text-xs font-semibold text-slate-600 dark:text-slate-400">
          <button
            type="button"
            onClick={() => onNavigate('/clock')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Punch Clock
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/my-hours')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            My Hours
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Web Sheet
          </button>
        </nav>

        {/* Zone 3: Primary Session Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('/account')}
            title="Account & Security"
            className="min-h-[40px] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <UserCog className="w-4 h-4" />
            <span className="hidden sm:inline">Account</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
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
            className="min-h-[40px] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400 rounded-xl transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      <div className="flex-1 flex relative">
        {/* Mobile Backdrop Scrim */}
        {mobileMenuOpen && (
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-xs z-40 md:hidden print:hidden"
            onClick={() => setMobileMenuOpen(false)}
          />
        )}

        {/* Left Sidebar Navigation (240px–256px desktop, full touch drawer on mobile) */}
        <aside
          className={`${
            mobileMenuOpen
              ? 'flex fixed inset-y-0 left-0 z-50 w-72 shadow-2xl'
              : 'hidden md:flex'
          } flex-col md:w-60 lg:w-64 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 shrink-0 justify-between print:hidden`}
        >
          <div className="p-3.5 space-y-4 overflow-y-auto flex-1">
            {/* Mobile Drawer Header */}
            <div className="flex items-center justify-between md:hidden pb-2 border-b border-slate-100 dark:border-slate-800">
              <span className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
                {company.name}
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close navigation menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Global Employee Search Box */}
            <form onSubmit={handleGlobalSearchSubmit}>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={globalSearch}
                  onChange={e => setGlobalSearch(e.target.value)}
                  placeholder="Search employee records..."
                  className="w-full min-h-[40px] pl-9 pr-3 py-1.5 text-xs border border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 transition-colors"
                />
              </div>
            </form>

            {/* Primary Console Sections */}
            <div className="space-y-1">
              {navItems.map(item => {
                const Icon = item.icon;
                const isActive = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveView(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full min-h-[44px] md:min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 font-bold shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {item.badge !== undefined && (
                      <span
                        className={`font-mono tabular-nums text-[11px] font-bold ${
                          isActive
                            ? 'text-white/90 dark:text-slate-900'
                            : item.badge > 0
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Mobile-Only Quick Workspace Links */}
            <div className="lg:hidden pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1">
              <div className="px-3 py-1 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                Switch Workspace
              </div>
              <button
                type="button"
                onClick={() => onNavigate('/clock')}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold text-left text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                Punch Clock Terminal
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/my-hours')}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold text-left text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                My Hours Portal
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/')}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold text-left text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                Exit to Timesheet
              </button>
            </div>
          </div>

          {/* Sidebar Account Context Footer */}
          <div className="p-4 border-t border-slate-200 dark:border-slate-800 text-xs">
            <div className="font-bold text-slate-900 dark:text-white truncate">
              {currentUser.fullName}
            </div>
            <div className="text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5 truncate">
              <span>{currentUser.role}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{currentUser.username}</span>
            </div>
          </div>
        </aside>

        {/* Main Content Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 overflow-x-hidden">
          <div className="max-w-6xl mx-auto space-y-6">
            <SyncStatusBanner />

            {/* Contextual Page Header */}
            <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 pb-4 border-b border-slate-200/80 dark:border-slate-800">
              <div>
                <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                  {activeView}
                </h1>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>Pay Period</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-300">
                  {formatDateDisplay(currentPeriod.startDate, company.dateFormat)} –{' '}
                  {formatDateDisplay(currentPeriod.endDate, company.dateFormat)}
                </span>
                <span aria-hidden="true">·</span>
                <span>Approval: {company.approvalMode}</span>
              </div>
            </div>

            {/* ===============================================================
                VIEW 1: DASHBOARD (Part D1)
               =============================================================== */}
            {activeView === 'Dashboard' && (
              <div className="space-y-7">
                {/* Stat Cards for TODAY */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
                      Today ·{' '}
                      <span className="font-mono tabular-nums font-semibold text-slate-500 dark:text-slate-400">
                        {formatDateDisplay(todayISO, company.dateFormat)}
                      </span>
                    </h2>
                  </div>

                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                    <button
                      type="button"
                      onClick={() => setActiveView('Time Records')}
                      className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-2xl p-4 sm:p-5 transition-colors group"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                        <span>Employees clocked in now</span>
                        <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                      </div>
                      <div className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-2">
                        {dashboardStats.clockedInNowCount}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveView('Time Records')}
                      className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-2xl p-4 sm:p-5 transition-colors group"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                        <span>Employees clocked out</span>
                        <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                      </div>
                      <div className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-2">
                        {dashboardStats.clockedOutTodayCount}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveView(canGoReports ? 'Reports' : 'Time Records')}
                      className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-2xl p-4 sm:p-5 transition-colors group"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                        <span>No entry yet</span>
                        <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                      </div>
                      <div className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-2">
                        {dashboardStats.noEntryTodayCount}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setActiveView(canGoApprovals ? 'Approvals' : 'Time Records')
                      }
                      className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-2xl p-4 sm:p-5 transition-colors group"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                        <span>Pending approvals</span>
                        <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                      </div>
                      <div
                        className={`text-2xl sm:text-3xl font-extrabold font-mono tabular-nums mt-2 ${
                          pendingCount > 0
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {pendingCount}
                      </div>
                    </button>
                  </div>
                </section>

                {/* Stat Cards for CURRENT PAY PERIOD */}
                <section className="space-y-3">
                  <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
                    Current Pay Period ·{' '}
                    <span className="font-mono tabular-nums font-semibold text-slate-500 dark:text-slate-400">
                      {formatDateDisplay(currentPeriod.startDate, company.dateFormat)} –{' '}
                      {formatDateDisplay(currentPeriod.endDate, company.dateFormat)}
                    </span>
                  </h2>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4">
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5">
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Total paid hours
                      </div>
                      <div className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-2">
                        {formatHours(dashboardStats.periodPaidHours, company.timeTotalsFormat)}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setActiveView('Time Records')}
                      className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-2xl p-4 sm:p-5 transition-colors group"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                        <span>Total records</span>
                        <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                      </div>
                      <div className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-2">
                        {dashboardStats.periodTotalRecords}
                      </div>
                    </button>

                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5">
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Employees with no entry in the period
                      </div>
                      <div className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-2">
                        {dashboardStats.usersWithNoEntryInPeriod.length}
                      </div>
                      {dashboardStats.usersWithNoEntryInPeriod.length > 0 && (
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
                          Who has no entry:{' '}
                          <strong className="text-slate-700 dark:text-slate-200 font-semibold">
                            {dashboardStats.usersWithNoEntryInPeriod
                              .map(u => u.fullName)
                              .join(', ')}
                          </strong>
                        </div>
                      )}
                    </div>
                  </div>
                </section>

                {/* "Who is in right now" live board (shown if permitted) */}
                {currentUser.permissions.allowSeeWhoIsIn && (
                  <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                    <div className="px-5 py-3.5 bg-slate-50/80 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                      <h3 className="font-bold text-xs text-slate-800 dark:text-slate-200">
                        Who is in right now ·{' '}
                        <span className="font-mono tabular-nums">
                          {dashboardStats.whoIsInRows.length}
                        </span>
                      </h3>
                      <button
                        type="button"
                        onClick={() => setActiveView('Time Records')}
                        className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
                      >
                        Manage Time Records →
                      </button>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs text-left">
                        <thead className="bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 font-semibold">
                          <tr>
                            <th className="px-5 py-3">Employee</th>
                            <th className="px-5 py-3">Department</th>
                            <th className="px-5 py-3">Clocked in at</th>
                            <th className="px-5 py-3 text-right">Hours so far</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                          {dashboardStats.whoIsInRows.length === 0 ? (
                            <tr>
                              <td
                                colSpan={4}
                                className="px-5 py-8 text-center text-slate-500 dark:text-slate-400"
                              >
                                <p>No employees are currently clocked in.</p>
                                <button
                                  type="button"
                                  onClick={() => setActiveView('Time Records')}
                                  className="mt-2.5 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                                >
                                  Open Time Records
                                </button>
                              </td>
                            </tr>
                          ) : (
                            dashboardStats.whoIsInRows.map(row => (
                              <tr
                                key={row.record.id}
                                className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                              >
                                <td className="px-5 py-3 font-bold text-slate-900 dark:text-white">
                                  {row.employeeName}
                                </td>
                                <td className="px-5 py-3 text-slate-600 dark:text-slate-400">
                                  {row.departmentName}
                                </td>
                                <td className="px-5 py-3 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                                  {row.clockedInAt}
                                </td>
                                <td className="px-5 py-3 text-right font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400">
                                  {row.hoursSoFar}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}

                {/* Pending Approvals Preview List (up to 5) */}
                {company.approvalMode !== 'Off' &&
                  currentUser.permissions.allowApproveRecords && (
                    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                      <div className="px-5 py-3.5 bg-slate-50/80 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                        <h3 className="font-bold text-xs text-slate-800 dark:text-slate-200">
                          Pending Approvals Preview ·{' '}
                          <span className="font-mono tabular-nums">{pendingCount}</span>
                        </h3>
                        <button
                          type="button"
                          onClick={() => setActiveView('Approvals')}
                          className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
                        >
                          Go to Approvals →
                        </button>
                      </div>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                        {pendingApprovalRecords.slice(0, 5).map(rec => {
                          const emp = usersById[rec.userId];
                          const ev = evaluatedMap.get(rec.id);
                          return (
                            <button
                              key={rec.id}
                              type="button"
                              onClick={() => setActiveView('Approvals')}
                              className="w-full text-left px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                            >
                              <div className="text-slate-600 dark:text-slate-400">
                                <strong className="text-slate-900 dark:text-white font-bold">
                                  {emp?.fullName || 'Employee'}
                                </strong>{' '}
                                <span aria-hidden="true">·</span>{' '}
                                <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                  {formatDateDisplay(rec.date, company.dateFormat)}
                                </span>{' '}
                                <span aria-hidden="true">·</span> <span>{rec.recordType}</span>
                              </div>
                              <div className="font-mono tabular-nums font-bold text-slate-900 dark:text-white whitespace-nowrap">
                                {formatHours(ev?.totalHours || 0, company.timeTotalsFormat)} hrs
                              </div>
                            </button>
                          );
                        })}
                        {pendingCount === 0 && (
                          <div className="px-5 py-8 text-center text-slate-500 dark:text-slate-400">
                            All time records for this company are approved.
                          </div>
                        )}
                      </div>
                    </section>
                  )}
              </div>
            )}

            {/* ===============================================================
                VIEW 2: TIME RECORDS (List View & Day View)
               =============================================================== */}
            {activeView === 'Time Records' && (
              <TimeRecordsViews
                company={company}
                currentUser={currentUser}
                users={allUsers}
                activeUsers={activeUsers}
                departments={departments}
                records={records}
                initialSearchTerm={globalSearch}
                onRefresh={triggerRefresh}
              />
            )}

            {/* ===============================================================
                VIEW 3: APPROVALS
               =============================================================== */}
            {activeView === 'Approvals' && (
              <ApprovalsView
                company={company}
                currentUser={currentUser}
                users={allUsers}
                departments={departments}
                records={records}
                onRefresh={triggerRefresh}
              />
            )}

            {/* ===============================================================
                VIEW 3B: SHIFTS & SCHEDULING (Phase 2 Part B)
               =============================================================== */}
            {activeView === 'Shifts' && (
              <ShiftsViews
                company={company}
                currentUser={currentUser}
                users={allUsers}
                departments={departments}
                onRefresh={triggerRefresh}
                onOpenShiftSettings={
                  currentUser.permissions.accessCompanySettings
                    ? () => setActiveView('Company Settings')
                    : undefined
                }
              />
            )}

            {/* ===============================================================
                VIEW 3C: PTO (Phase 2 Part D)
               =============================================================== */}
            {activeView === 'PTO' && (
              <PtoViews
                company={company}
                currentUser={currentUser}
                users={allUsers}
                departments={departments}
                onRefresh={triggerRefresh}
              />
            )}

            {/* ===============================================================
                VIEW 4: USERS
               =============================================================== */}
            {activeView === 'Users' && (
              <UsersView
                company={company}
                currentUser={currentUser}
                allUsers={allUsers}
                departments={departments}
                initialSearch={globalSearch}
                onRefresh={triggerRefresh}
              />
            )}

            {/* ===============================================================
                VIEW 5: DEPARTMENTS
               =============================================================== */}
            {activeView === 'Departments' && (
              <DepartmentsView
                company={company}
                users={allUsers}
                departments={departments}
                onRefresh={triggerRefresh}
              />
            )}

            {/* ===============================================================
                VIEW 6: REPORTS
               =============================================================== */}
            {activeView === 'Reports' && (
              <ReportsView
                company={company}
                users={allUsers}
                departments={departments}
                records={records}
              />
            )}

            {/* ===============================================================
                VIEW 7: COMPANY SETTINGS
               =============================================================== */}
            {activeView === 'Company Settings' && (
              <CompanySettingsView
                company={company}
                currentUser={currentUser}
                users={allUsers}
                onRefresh={triggerRefresh}
              />
            )}

            {/* ===============================================================
                VIEW 8: NOTIFICATIONS
               =============================================================== */}
            {activeView === 'Notifications' && (
              <NotificationsView
                company={company}
                currentUser={currentUser}
                onRefresh={triggerRefresh}
              />
            )}

            {/* ===============================================================
                VIEW 9: IMMUTABLE CLOUD AUDIT LOG
               =============================================================== */}
            {activeView === 'Audit Log' && (
              <div className="space-y-4">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                      Workspace Audit Trail
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Append-only record of account invitations, role changes, approvals, settings updates, and removals.
                    </p>
                  </div>
                  <div className="relative w-full sm:w-72">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={auditSearch}
                      onChange={e => setAuditSearch(e.target.value)}
                      placeholder="Filter by actor, action, summary..."
                      className="w-full min-h-[38px] pl-8 pr-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
                    />
                  </div>
                </div>

                {!isCloudRuntimeActive() ? (
                  <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 text-center">
                    Immutable cloud audit logs are active for Cloud Firestore workspaces. Sign in with a real business account to view persisted audit history.
                  </div>
                ) : (
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs text-left">
                      <thead className="bg-slate-50/80 dark:bg-slate-950/50 text-slate-600 dark:text-slate-400 font-semibold">
                        <tr>
                          <th className="px-4 py-3">Timestamp</th>
                          <th className="px-4 py-3">Actor</th>
                          <th className="px-4 py-3">Action</th>
                          <th className="px-4 py-3">Summary</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {cloudState.auditLogs
                          .filter(ev => {
                            if (!auditSearch.trim()) return true;
                            const q = auditSearch.toLowerCase();
                            return (
                              ev.actorName.toLowerCase().includes(q) ||
                              ev.actorEmail.toLowerCase().includes(q) ||
                              ev.action.toLowerCase().includes(q) ||
                              ev.summary.toLowerCase().includes(q)
                            );
                          })
                          .map(ev => (
                            <tr key={ev.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                              <td className="px-4 py-2.5 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {ev.createdAt ? new Date(ev.createdAt).toLocaleString() : '—'}
                              </td>
                              <td className="px-4 py-2.5">
                                <div className="font-bold text-slate-900 dark:text-white">
                                  {ev.actorName}
                                </div>
                                {ev.actorEmail && (
                                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                    {ev.actorEmail}
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-2.5 font-mono text-[11px] text-indigo-600 dark:text-indigo-400 whitespace-nowrap">
                                {ev.action}
                              </td>
                              <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                                {ev.summary}
                              </td>
                            </tr>
                          ))}
                        {cloudState.auditLogs.length === 0 && (
                          <tr>
                            <td colSpan={4} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                              No audit events recorded yet.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
