import React, { useState, useMemo } from 'react';
import {
  Check,
  CheckCircle2,
  Star,
  Download,
  FileSpreadsheet,
  FileText,
  Search,
  Lock,
  X,
  Printer,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { exportAdminReportVectorPDF } from '../../services/pdfExport';
import {
  ApprovalMode,
  AppUser,
  AutoLunchMode,
  Company,
  CustomFieldLabels,
  DateFormatType,
  Department,
  EditLockMode,
  ForgotClockOutMode,
  NotificationEventType,
  NotificationSettings,
  PayPeriodType,
  RoundingDirection,
  RoundingMinutes,
  TimeFormatType,
  TimeRecord,
  TimeTotalsFormat,
} from '../../types/timeclock';
import {
  getFavoriteReports,
  getNotificationLogs,
  getNotificationSettings,
  getOvertimeEvaluationOptions,
  getTodayISO,
  resolveEmployeeRequest,
  runAttendanceCheckNow,
  saveNotificationSettings,
  setRecordsApproval,
  toggleFavoriteReport,
  updateCompanySettings,
} from '../../services/dataStore';
import {
  describeEditLockStatus,
  EDIT_LOCK_TOOLTIP,
  EvaluatedRecord,
  evaluateRecordsWithOvertime,
  formatDateDisplay,
  formatHours,
  formatTimeDisplay,
  getPayPeriodRange,
  isRecordEditLocked,
  isRecordFullyApproved,
  listDatesInRange,
  summarizeEvaluatedRecords,
} from '../../services/calculations';
import {
  HolidayCountryCode,
  SUPPORTED_HOLIDAY_COUNTRIES,
} from '../../services/holidays';
import OvertimeRulesSection from './OvertimeRulesSection';

const inputClass =
  'w-full min-h-[40px] px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 transition-colors';

// ============================================================================
// PART D7: APPROVALS VIEW
// ============================================================================

interface ApprovalsViewProps {
  company: Company;
  currentUser: AppUser;
  users: AppUser[];
  departments: Department[];
  records: TimeRecord[];
  onRefresh: () => void;
}

export function ApprovalsView({
  company,
  currentUser,
  users,
  departments,
  records,
  onRefresh,
}: ApprovalsViewProps) {
  const todayISO = getTodayISO();
  const currentPeriod = useMemo(
    () => getPayPeriodRange(company, todayISO, 0),
    [company, todayISO]
  );

  const [deptFilter, setDeptFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState(currentPeriod.startDate);
  const [toDate, setToDate] = useState(currentPeriod.endDate);
  const [searchName, setSearchName] = useState('');
  const [selectedRecordIds, setSelectedRecordIds] = useState<string[]>([]);
  const [statusBanner, setStatusBanner] = useState('');

  const usersById = useMemo(() => {
    const map: Record<string, AppUser> = {};
    users.forEach(u => {
      map[u.id] = u;
    });
    return map;
  }, [users]);

  const otEvalOptions = useMemo(
    () => getOvertimeEvaluationOptions(company.id),
    [company.id, records]
  );

  const evaluatedMap = useMemo(
    () => evaluateRecordsWithOvertime(records, company, usersById, undefined, otEvalOptions),
    [records, company, usersById, otEvalOptions]
  );

  const editLockStatusText = useMemo(
    () => describeEditLockStatus(company, todayISO),
    [company, todayISO]
  );

  // Pending Employee Entry/Absence Requests (Part G3)
  const pendingRequests = useMemo(() => {
    return records.filter(r => r.requestStatus === 'Pending');
  }, [records]);

  // Filtered records for approval table
  const filteredRecords = useMemo(() => {
    return records
      .filter(r => r.requestStatus !== 'Pending' && r.requestStatus !== 'Denied')
      .filter(r => {
        if (fromDate && r.date < fromDate) return false;
        if (toDate && r.date > toDate) return false;
        const u = usersById[r.userId];
        if (deptFilter !== 'ALL' && u?.departmentId !== deptFilter) return false;
        if (searchName.trim()) {
          const t = searchName.trim().toLowerCase();
          if (
            !u?.fullName.toLowerCase().includes(t) &&
            !u?.username.toLowerCase().includes(t)
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [records, fromDate, toDate, deptFilter, searchName, usersById]);

  const selectableFilteredRecords = useMemo(
    () => filteredRecords.filter(r => !isRecordEditLocked(r, company, todayISO)),
    [filteredRecords, company, todayISO]
  );

  const groupedByEmployee = useMemo(() => {
    const map = new Map<string, TimeRecord[]>();
    for (const r of filteredRecords) {
      const list = map.get(r.userId) || [];
      list.push(r);
      map.set(r.userId, list);
    }
    return Array.from(map.entries());
  }, [filteredRecords]);

  const showEmployeeColumn = company.approvalMode === 'Employee and Manager';

  const canApproveAsManager =
    currentUser.role === 'Admin' ||
    (currentUser.role === 'Manager' && Boolean(currentUser.permissions.allowApproveRecords));

  const canActAsEmployeeOnRecord = (rec: TimeRecord) =>
    currentUser.role === 'Admin' || rec.userId === currentUser.id;

  const canActAsEmployeeOnSelection =
    selectedRecordIds.length > 0 &&
    (currentUser.role === 'Admin' ||
      selectedRecordIds.every(id => {
        const rec = records.find(r => r.id === id);
        return Boolean(rec && rec.userId === currentUser.id);
      }));

  const handleBulkApproveManager = () => {
    if (selectedRecordIds.length === 0 || !canApproveAsManager) return;
    const res = setRecordsApproval(company.id, selectedRecordIds, { approvedByManager: true });
    if ('error' in res) {
      setStatusBanner(res.error);
      return;
    }
    setSelectedRecordIds([]);
    onRefresh();
    setStatusBanner(`Approved ${res.updatedCount} record(s) as Manager.`);
  };

  const handleBulkApproveEmployee = () => {
    if (selectedRecordIds.length === 0 || !canActAsEmployeeOnSelection) return;
    const res = setRecordsApproval(company.id, selectedRecordIds, { approvedByEmployee: true });
    if ('error' in res) {
      setStatusBanner(res.error);
      return;
    }
    setSelectedRecordIds([]);
    onRefresh();
    setStatusBanner(`Approved ${res.updatedCount} record(s) as Employee.`);
  };

  const handleBulkUnapproveManager = () => {
    if (selectedRecordIds.length === 0 || !canApproveAsManager) return;
    const res = setRecordsApproval(company.id, selectedRecordIds, { approvedByManager: false });
    if ('error' in res) {
      setStatusBanner(res.error);
      return;
    }
    setSelectedRecordIds([]);
    onRefresh();
    setStatusBanner(`Unapproved ${res.updatedCount} record(s) as Manager.`);
  };

  const handleBulkUnapproveEmployee = () => {
    if (selectedRecordIds.length === 0 || !canActAsEmployeeOnSelection) return;
    const res = setRecordsApproval(company.id, selectedRecordIds, { approvedByEmployee: false });
    if ('error' in res) {
      setStatusBanner(res.error);
      return;
    }
    setSelectedRecordIds([]);
    onRefresh();
    setStatusBanner(`Unapproved ${res.updatedCount} record(s) as Employee.`);
  };

  return (
    <div className="space-y-5">
      {/* Filters & Bulk Approval Actions */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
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
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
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
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              To Date
            </label>
            <input
              type="date"
              value={toDate}
              onChange={e => setToDate(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Search by Name
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchName}
                onChange={e => setSearchName(e.target.value)}
                placeholder="Employee name..."
                className={`${inputClass} pl-8`}
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3.5 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            {canApproveAsManager && (
              <button
                type="button"
                disabled={selectedRecordIds.length === 0}
                onClick={handleBulkApproveManager}
                className="min-h-[40px] px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 rounded-xl disabled:opacity-40 whitespace-nowrap transition-colors"
              >
                Approve ({selectedRecordIds.length})
              </button>
            )}
            {showEmployeeColumn &&
              (currentUser.role === 'Admin' ||
                canActAsEmployeeOnSelection ||
                selectedRecordIds.length === 0) && (
                <button
                  type="button"
                  disabled={!canActAsEmployeeOnSelection}
                  onClick={handleBulkApproveEmployee}
                  className="min-h-[40px] px-3.5 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200 bg-emerald-100 dark:bg-emerald-950/60 hover:bg-emerald-200 dark:hover:bg-emerald-900/70 rounded-xl disabled:opacity-40 whitespace-nowrap transition-colors"
                >
                  Approve as Employee ({selectedRecordIds.length})
                </button>
              )}
            {canApproveAsManager && (
              <button
                type="button"
                disabled={selectedRecordIds.length === 0}
                onClick={handleBulkUnapproveManager}
                className="min-h-[40px] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl disabled:opacity-40 whitespace-nowrap transition-colors"
              >
                Unapprove as Manager ({selectedRecordIds.length})
              </button>
            )}
            {showEmployeeColumn &&
              (currentUser.role === 'Admin' ||
                canActAsEmployeeOnSelection ||
                selectedRecordIds.length === 0) && (
                <button
                  type="button"
                  disabled={!canActAsEmployeeOnSelection}
                  onClick={handleBulkUnapproveEmployee}
                  className="min-h-[40px] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl disabled:opacity-40 whitespace-nowrap transition-colors"
                >
                  Unapprove as Employee ({selectedRecordIds.length})
                </button>
              )}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1 font-semibold">
              <Lock className="w-3.5 h-3.5 text-slate-400" />
              <span>{editLockStatusText}</span>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Approval Mode:{' '}
              <strong className="text-slate-800 dark:text-slate-200">{company.approvalMode}</strong>
            </span>
          </div>
        </div>
      </div>

      {statusBanner && (
        <div className="p-3.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs font-semibold text-emerald-800 dark:text-emerald-200 rounded-xl flex items-center justify-between gap-3">
          <span>{statusBanner}</span>
          <button
            type="button"
            onClick={() => setStatusBanner('')}
            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Pending Employee Requests (from My Hours) — Single-Elevation List */}
      {pendingRequests.length > 0 && (
        <div className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-2xl overflow-hidden">
          <div className="px-5 py-3 border-b border-amber-200/80 dark:border-amber-900/60">
            <h3 className="text-xs font-bold text-amber-900 dark:text-amber-200">
              Pending Employee Entry &amp; Absence Requests ·{' '}
              <span className="font-mono tabular-nums">{pendingRequests.length}</span>
            </h3>
          </div>
          <div className="divide-y divide-amber-200/60 dark:divide-amber-900/40">
            {pendingRequests.map(req => {
              const u = usersById[req.userId];
              return (
                <div
                  key={req.id}
                  className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="text-slate-700 dark:text-slate-300">
                    <strong className="text-slate-900 dark:text-white">
                      {u?.fullName || 'Employee'}
                    </strong>{' '}
                    · <span className="font-mono tabular-nums">{req.date}</span> ·{' '}
                    <span>
                      {req.recordType === 'Work'
                        ? `Work Entry: ${formatTimeDisplay(req.timeIn, company.timeFormat)} – ${formatTimeDisplay(req.timeOut, company.timeFormat)}`
                        : `Absence Request: ${req.absenceType} (${req.absenceHours} hrs)`}
                    </span>
                    {req.comment && (
                      <span className="text-slate-500 dark:text-slate-400">
                        {' '}
                        — &ldquo;{req.comment}&rdquo;
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        resolveEmployeeRequest(company.id, req.id, 'Approve');
                        onRefresh();
                        setStatusBanner(
                          'Employee request approved and converted to a real record.'
                        );
                      }}
                      className="min-h-[36px] px-3.5 py-1.5 font-bold text-white bg-emerald-600 hover:bg-emerald-500 rounded-xl transition-colors"
                    >
                      Approve Request
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        resolveEmployeeRequest(company.id, req.id, 'Deny');
                        onRefresh();
                        setStatusBanner('Employee request denied and employee notified.');
                      }}
                      className="min-h-[36px] px-3.5 py-1.5 font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 hover:bg-red-100 dark:hover:bg-red-950/80 rounded-xl transition-colors"
                    >
                      Deny Request
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Approvals Table Grouped by Employee */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs text-left">
          <thead className="bg-slate-50/80 dark:bg-slate-950/50 text-slate-600 dark:text-slate-400 font-semibold">
            <tr>
              <th className="px-4 py-3 w-10">
                <input
                  type="checkbox"
                  disabled={selectableFilteredRecords.length === 0}
                  checked={
                    selectableFilteredRecords.length > 0 &&
                    selectedRecordIds.length === selectableFilteredRecords.length
                  }
                  onChange={e => {
                    if (e.target.checked) {
                      setSelectedRecordIds(selectableFilteredRecords.map(r => r.id));
                    } else {
                      setSelectedRecordIds([]);
                    }
                  }}
                  className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-slate-900 dark:accent-indigo-500 disabled:opacity-40"
                />
              </th>
              <th className="px-3 py-3">Date</th>
              <th className="px-3 py-3">In</th>
              <th className="px-3 py-3">Out</th>
              <th className="px-3 py-3 text-right">Hours</th>
              <th className="px-3 py-3">Type</th>
              <th className="px-3 py-3 text-center">Approved by Manager</th>
              {showEmployeeColumn && (
                <th className="px-3 py-3 text-center">Approved by Employee</th>
              )}
              <th className="px-4 py-3 text-right">Lock Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {groupedByEmployee.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                  No time records found for the selected filters.
                </td>
              </tr>
            ) : (
              groupedByEmployee.map(([userId, empRecords]) => {
                const emp = usersById[userId];
                return (
                  <React.Fragment key={userId}>
                    <tr className="bg-slate-100/80 dark:bg-slate-800/60">
                      <td
                        colSpan={9}
                        className="px-4 py-2.5 font-bold text-slate-900 dark:text-white"
                      >
                        {emp?.fullName || 'Employee'} ·{' '}
                        <span className="font-mono tabular-nums font-normal text-slate-500 dark:text-slate-400">
                          {empRecords.length} record(s)
                        </span>
                      </td>
                    </tr>
                    {empRecords.map(rec => {
                      const ev = evaluatedMap.get(rec.id);
                      const editLocked = isRecordEditLocked(rec, company, todayISO);
                      const fullyApproved = isRecordFullyApproved(rec, company);
                      const checked = selectedRecordIds.includes(rec.id);

                      return (
                        <tr
                          key={rec.id}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="px-4 py-2.5" title={editLocked ? EDIT_LOCK_TOOLTIP : undefined}>
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={editLocked}
                              title={editLocked ? EDIT_LOCK_TOOLTIP : undefined}
                              onChange={e => {
                                if (e.target.checked) {
                                  setSelectedRecordIds(prev => [...prev, rec.id]);
                                } else {
                                  setSelectedRecordIds(prev => prev.filter(id => id !== rec.id));
                                }
                              }}
                              className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-slate-900 dark:accent-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed"
                            />
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                            {formatDateDisplay(rec.date, company.dateFormat)}
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                            {rec.recordType === 'Work'
                              ? formatTimeDisplay(rec.timeIn, company.timeFormat)
                              : '—'}
                          </td>
                          <td className="px-3 py-2.5 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                            {rec.recordType === 'Work'
                              ? rec.workingNow || !rec.timeOut
                                ? 'Working Now'
                                : formatTimeDisplay(rec.timeOut, company.timeFormat)
                              : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                            {formatHours(ev?.totalHours || 0, company.timeTotalsFormat)}
                          </td>
                          <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300">
                            {rec.recordType}
                          </td>
                          <td className="px-3 py-2 text-center" title={editLocked ? EDIT_LOCK_TOOLTIP : undefined}>
                            <button
                              type="button"
                              disabled={!canApproveAsManager || editLocked}
                              title={editLocked ? EDIT_LOCK_TOOLTIP : undefined}
                              onClick={() => {
                                if (!canApproveAsManager || editLocked) return;
                                const res = setRecordsApproval(company.id, [rec.id], {
                                  approvedByManager: !rec.approvedByManager,
                                });
                                if ('error' in res) {
                                  setStatusBanner(res.error);
                                  return;
                                }
                                onRefresh();
                              }}
                              className={`min-h-[32px] px-3 py-1 rounded-lg text-xs font-bold transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap ${
                                rec.approvedByManager
                                  ? 'text-emerald-800 dark:text-emerald-200 bg-emerald-100 dark:bg-emerald-950/60 hover:bg-emerald-200 dark:hover:bg-emerald-900/70'
                                  : 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-950/70'
                              }`}
                            >
                              {rec.approvedByManager ? '✓ Approved' : 'Pending'}
                            </button>
                          </td>
                          {showEmployeeColumn && (
                            <td className="px-3 py-2 text-center" title={editLocked ? EDIT_LOCK_TOOLTIP : undefined}>
                              <button
                                type="button"
                                disabled={!canActAsEmployeeOnRecord(rec) || editLocked}
                                title={editLocked ? EDIT_LOCK_TOOLTIP : undefined}
                                onClick={() => {
                                  if (!canActAsEmployeeOnRecord(rec) || editLocked) return;
                                  const res = setRecordsApproval(company.id, [rec.id], {
                                    approvedByEmployee: !rec.approvedByEmployee,
                                  });
                                  if ('error' in res) {
                                    setStatusBanner(res.error);
                                    return;
                                  }
                                  onRefresh();
                                }}
                                className={`min-h-[32px] px-3 py-1 rounded-lg text-xs font-bold transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap ${
                                  rec.approvedByEmployee
                                    ? 'text-emerald-800 dark:text-emerald-200 bg-emerald-100 dark:bg-emerald-950/60 hover:bg-emerald-200 dark:hover:bg-emerald-900/70'
                                    : 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-950/70'
                                }`}
                              >
                                {rec.approvedByEmployee ? '✓ Approved' : 'Pending'}
                              </button>
                            </td>
                          )}
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            {editLocked ? (
                              <span
                                title={EDIT_LOCK_TOOLTIP}
                                className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-bold cursor-help"
                              >
                                <Lock className="w-3.5 h-3.5" /> Edit Locked
                              </span>
                            ) : fullyApproved ? (
                              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-bold">
                                <Lock className="w-3.5 h-3.5" /> Fully Approved
                              </span>
                            ) : (
                              <span className="text-slate-400 dark:text-slate-500">Unlocked</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ============================================================================
// PART D8: REPORTS VIEW
// ============================================================================

type ReportId =
  | 'Timecard Detail'
  | 'Timecard Summary'
  | 'Payroll Summary'
  | 'Who Has No Entry';

const ALL_REPORTS: Array<{ id: ReportId; description: string }> = [
  {
    id: 'Timecard Detail',
    description: 'Per employee per day breakdown with employee subtotals and company total.',
  },
  {
    id: 'Timecard Summary',
    description: 'One row per employee showing Reg, OT, Absence, Paid, Unpaid, and Total.',
  },
  {
    id: 'Payroll Summary',
    description: 'Total Paid Hours, Pay Rate, and Gross Pay per employee plus company total.',
  },
  {
    id: 'Who Has No Entry',
    description: 'Active employees with no record on each day of the selected date range.',
  },
];

interface ReportsViewProps {
  company: Company;
  users: AppUser[];
  departments: Department[];
  records: TimeRecord[];
}

export function ReportsView({
  company,
  users,
  departments,
  records,
}: ReportsViewProps) {
  const todayISO = getTodayISO();
  const currentPeriod = useMemo(
    () => getPayPeriodRange(company, todayISO, 0),
    [company, todayISO]
  );

  const [favorites, setFavorites] = useState<string[]>(() => getFavoriteReports(company.id));
  const [selectedReport, setSelectedReport] = useState<ReportId>('Timecard Summary');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [empFilter, setEmpFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState(currentPeriod.startDate);
  const [toDate, setToDate] = useState(currentPeriod.endDate);

  const activeUsers = useMemo(
    () => users.filter(u => !u.archived && u.status === 'Active'),
    [users]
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
    users.forEach(u => {
      map[u.id] = u;
    });
    return map;
  }, [users]);

  const sortedReports = useMemo(() => {
    return [...ALL_REPORTS].sort((a, b) => {
      const aFav = favorites.includes(a.id) ? 0 : 1;
      const bFav = favorites.includes(b.id) ? 0 : 1;
      return aFav - bFav;
    });
  }, [favorites]);

  const otEvalOptions = useMemo(
    () => getOvertimeEvaluationOptions(company.id),
    [company.id, records]
  );

  const evaluatedMap = useMemo(
    () =>
      evaluateRecordsWithOvertime(
        records,
        company,
        usersById,
        { fromDate, toDate },
        otEvalOptions
      ),
    [records, company, usersById, fromDate, toDate, otEvalOptions]
  );

  const targetEmployees = useMemo(() => {
    return activeUsers.filter(u => {
      if (deptFilter !== 'ALL' && u.departmentId !== deptFilter) return false;
      if (empFilter !== 'ALL' && u.id !== empFilter) return false;
      return true;
    });
  }, [activeUsers, deptFilter, empFilter]);

  const filteredPeriodRecords = useMemo(() => {
    const targetIds = new Set(targetEmployees.map(u => u.id));
    return records
      .filter(r => r.requestStatus !== 'Pending' && r.requestStatus !== 'Denied')
      .filter(r => targetIds.has(r.userId) && r.date >= fromDate && r.date <= toDate)
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [records, targetEmployees, fromDate, toDate]);

  const formatCurrencyAmount = (val: number) =>
    `${company.currencySymbol}${val.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  // Phase 2 Part G1: Tracked Department Hours breakdown
  const trackedDepartmentsBreakdown = useMemo(() => {
    const trackedDepts = departments.filter(
      d => Boolean(d.trackDepartmentHours) && (deptFilter === 'ALL' || d.id === deptFilter)
    );
    return trackedDepts.map(dept => {
      const deptEmps = targetEmployees.filter(u => u.departmentId === dept.id);
      const deptEmpIds = new Set(deptEmps.map(u => u.id));
      const deptRecs = filteredPeriodRecords.filter(r => deptEmpIds.has(r.userId));
      const deptSum = summarizeEvaluatedRecords(
        deptRecs.map(r => evaluatedMap.get(r.id)).filter((x): x is EvaluatedRecord => Boolean(x))
      );
      let deptGross = 0;
      for (const emp of deptEmps) {
        const empRecs = deptRecs.filter(r => r.userId === emp.id);
        const s = summarizeEvaluatedRecords(
          empRecs.map(r => evaluatedMap.get(r.id)).filter((x): x is EvaluatedRecord => Boolean(x))
        );
        deptGross +=
          emp.rateType === 'Salary'
            ? emp.payRate
            : s.weightedPayHours * emp.payRate + s.amountAdjustment;
      }
      return {
        department: dept,
        summary: deptSum,
        grossPay: deptGross,
      };
    });
  }, [departments, deptFilter, targetEmployees, filteredPeriodRecords, evaluatedMap]);

  // Build tabular export rows for CSV / Excel / PDF
  const buildReportExportRows = (): { headers: string[]; rows: string[][] } => {
    if (selectedReport === 'Timecard Detail') {
      const headers = [
        'Employee',
        'Date',
        'In',
        'Out',
        'Lunch Deducted (m)',
        'Reg',
        'OT',
        'DT',
        'Absence',
        'Paid',
        'Unpaid',
        'Total',
      ];
      const rows: string[][] = [];
      for (const emp of targetEmployees) {
        const empRecs = filteredPeriodRecords.filter(r => r.userId === emp.id);
        for (const r of empRecs) {
          const ev = evaluatedMap.get(r.id);
          if (!ev) continue;
          rows.push([
            emp.fullName,
            formatDateDisplay(r.date, company.dateFormat),
            r.recordType === 'Work' ? formatTimeDisplay(r.timeIn, company.timeFormat) : '—',
            r.recordType === 'Work' ? formatTimeDisplay(r.timeOut, company.timeFormat) : '—',
            String(ev.lunchDeductedMins || 0),
            formatHours(ev.regHours, company.timeTotalsFormat),
            formatHours(ev.otHours, company.timeTotalsFormat),
            formatHours(ev.dtHours, company.timeTotalsFormat),
            formatHours(ev.paidAbsenceHours + ev.unpaidAbsenceHours, company.timeTotalsFormat),
            formatHours(ev.paidHours, company.timeTotalsFormat),
            formatHours(ev.unpaidHours, company.timeTotalsFormat),
            formatHours(ev.totalHours, company.timeTotalsFormat),
          ]);
        }
        const empSummary = summarizeEvaluatedRecords(
          empRecs.map(r => evaluatedMap.get(r.id)).filter((x): x is EvaluatedRecord => Boolean(x))
        );
        rows.push([
          `${emp.fullName} Subtotal`,
          '',
          '',
          '',
          '',
          formatHours(empSummary.regHours, company.timeTotalsFormat),
          formatHours(empSummary.otHours, company.timeTotalsFormat),
          formatHours(empSummary.dtHours, company.timeTotalsFormat),
          formatHours(
            empSummary.paidAbsenceHours + empSummary.unpaidAbsenceHours,
            company.timeTotalsFormat
          ),
          formatHours(empSummary.paidHours, company.timeTotalsFormat),
          formatHours(empSummary.unpaidHours, company.timeTotalsFormat),
          formatHours(empSummary.totalHours, company.timeTotalsFormat),
        ]);
      }
      return { headers, rows };
    }

    if (selectedReport === 'Timecard Summary') {
      const headers = [
        'Employee',
        'Department',
        'Reg',
        'OT',
        'DT',
        'Absence',
        'Paid',
        'Unpaid',
        'Total',
      ];
      const rows: string[][] = [];
      for (const emp of targetEmployees) {
        const empRecs = filteredPeriodRecords.filter(r => r.userId === emp.id);
        const s = summarizeEvaluatedRecords(
          empRecs.map(r => evaluatedMap.get(r.id)).filter((x): x is EvaluatedRecord => Boolean(x))
        );
        rows.push([
          emp.fullName,
          deptMap[emp.departmentId] || 'Unassigned',
          formatHours(s.regHours, company.timeTotalsFormat),
          formatHours(s.otHours, company.timeTotalsFormat),
          formatHours(s.dtHours, company.timeTotalsFormat),
          formatHours(s.paidAbsenceHours + s.unpaidAbsenceHours, company.timeTotalsFormat),
          formatHours(s.paidHours, company.timeTotalsFormat),
          formatHours(s.unpaidHours, company.timeTotalsFormat),
          formatHours(s.totalHours, company.timeTotalsFormat),
        ]);
      }
      return { headers, rows };
    }

    if (selectedReport === 'Payroll Summary') {
      const headers = [
        'Employee',
        'Department',
        'Rate Type',
        'Regular Hours',
        'Overtime Hours',
        'Double Time Hours',
        'Total Paid Hours',
        'Pay Rate',
        'Gross Pay',
      ];
      const rows: string[][] = [];
      for (const emp of targetEmployees) {
        const empRecs = filteredPeriodRecords.filter(r => r.userId === emp.id);
        const s = summarizeEvaluatedRecords(
          empRecs.map(r => evaluatedMap.get(r.id)).filter((x): x is EvaluatedRecord => Boolean(x))
        );
        const gross =
          emp.rateType === 'Salary'
            ? emp.payRate
            : s.weightedPayHours * emp.payRate + s.amountAdjustment;
        rows.push([
          emp.fullName,
          deptMap[emp.departmentId] || 'Unassigned',
          emp.rateType,
          formatHours(s.regHours, company.timeTotalsFormat),
          formatHours(s.otHours, company.timeTotalsFormat),
          formatHours(s.dtHours, company.timeTotalsFormat),
          formatHours(s.paidHours, company.timeTotalsFormat),
          `${company.currencySymbol}${emp.payRate.toFixed(2)}`,
          formatCurrencyAmount(gross),
        ]);
      }
      return { headers, rows };
    }

    // Who Has No Entry
    const headers = ['Date', 'Employee', 'Department', 'Role'];
    const rows: string[][] = [];
    const dates = listDatesInRange(fromDate, toDate);
    for (const d of dates) {
      for (const emp of targetEmployees) {
        const hasRec = filteredPeriodRecords.some(r => r.userId === emp.id && r.date === d);
        if (!hasRec) {
          rows.push([
            formatDateDisplay(d, company.dateFormat),
            emp.fullName,
            deptMap[emp.departmentId] || 'Unassigned',
            emp.role,
          ]);
        }
      }
    }
    return { headers, rows };
  };

  const companyOverallSummary = useMemo(() => {
    const evals = filteredPeriodRecords
      .map(r => evaluatedMap.get(r.id))
      .filter((x): x is EvaluatedRecord => Boolean(x));
    return summarizeEvaluatedRecords(evals);
  }, [filteredPeriodRecords, evaluatedMap]);

  const buildFooterRows = (): string[][] => {
    if (selectedReport === 'Timecard Detail') {
      return [
        [
          'COMPANY TOTAL',
          '',
          '',
          '',
          '',
          formatHours(companyOverallSummary.regHours, company.timeTotalsFormat),
          formatHours(companyOverallSummary.otHours, company.timeTotalsFormat),
          formatHours(companyOverallSummary.dtHours, company.timeTotalsFormat),
          formatHours(
            companyOverallSummary.paidAbsenceHours + companyOverallSummary.unpaidAbsenceHours,
            company.timeTotalsFormat
          ),
          formatHours(companyOverallSummary.paidHours, company.timeTotalsFormat),
          formatHours(companyOverallSummary.unpaidHours, company.timeTotalsFormat),
          formatHours(companyOverallSummary.totalHours, company.timeTotalsFormat),
        ],
      ];
    }
    if (selectedReport === 'Timecard Summary') {
      const deptRows = trackedDepartmentsBreakdown.map(tb => [
        `Department Hours — ${tb.department.name}`,
        tb.department.code || tb.department.name,
        formatHours(tb.summary.regHours, company.timeTotalsFormat),
        formatHours(tb.summary.otHours, company.timeTotalsFormat),
        formatHours(tb.summary.dtHours, company.timeTotalsFormat),
        formatHours(
          tb.summary.paidAbsenceHours + tb.summary.unpaidAbsenceHours,
          company.timeTotalsFormat
        ),
        formatHours(tb.summary.paidHours, company.timeTotalsFormat),
        formatHours(tb.summary.unpaidHours, company.timeTotalsFormat),
        formatHours(tb.summary.totalHours, company.timeTotalsFormat),
      ]);
      return [
        ...deptRows,
        [
          'COMPANY TOTAL',
          '',
          formatHours(companyOverallSummary.regHours, company.timeTotalsFormat),
          formatHours(companyOverallSummary.otHours, company.timeTotalsFormat),
          formatHours(companyOverallSummary.dtHours, company.timeTotalsFormat),
          formatHours(
            companyOverallSummary.paidAbsenceHours + companyOverallSummary.unpaidAbsenceHours,
            company.timeTotalsFormat
          ),
          formatHours(companyOverallSummary.paidHours, company.timeTotalsFormat),
          formatHours(companyOverallSummary.unpaidHours, company.timeTotalsFormat),
          formatHours(companyOverallSummary.totalHours, company.timeTotalsFormat),
        ],
      ];
    }
    if (selectedReport === 'Payroll Summary') {
      let hourlyGrossSubtotal = 0;
      let salarySubtotal = 0;
      for (const emp of targetEmployees) {
        const empRecs = filteredPeriodRecords.filter(r => r.userId === emp.id);
        const s = summarizeEvaluatedRecords(
          empRecs.map(r => evaluatedMap.get(r.id)).filter((x): x is EvaluatedRecord => Boolean(x))
        );
        const gross =
          emp.rateType === 'Salary'
            ? emp.payRate
            : s.weightedPayHours * emp.payRate + s.amountAdjustment;
        if (emp.rateType === 'Hourly') {
          hourlyGrossSubtotal += gross;
        } else if (emp.rateType === 'Salary') {
          salarySubtotal += gross;
        }
      }
      const combinedGrossTotal = hourlyGrossSubtotal + salarySubtotal;
      const deptRows = trackedDepartmentsBreakdown.map(tb => [
        `Department Hours — ${tb.department.name}`,
        tb.department.code || tb.department.name,
        'Tracked Dept',
        formatHours(tb.summary.regHours, company.timeTotalsFormat),
        formatHours(tb.summary.otHours, company.timeTotalsFormat),
        formatHours(tb.summary.dtHours, company.timeTotalsFormat),
        formatHours(tb.summary.paidHours, company.timeTotalsFormat),
        '—',
        formatCurrencyAmount(tb.grossPay),
      ]);
      return [
        ...deptRows,
        [
          'Company Total',
          '',
          '',
          formatHours(companyOverallSummary.regHours, company.timeTotalsFormat),
          formatHours(companyOverallSummary.otHours, company.timeTotalsFormat),
          formatHours(companyOverallSummary.dtHours, company.timeTotalsFormat),
          formatHours(companyOverallSummary.paidHours, company.timeTotalsFormat),
          '—',
          '—',
        ],
        [
          'Hourly Gross Subtotal',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          formatCurrencyAmount(hourlyGrossSubtotal),
        ],
        ['Salary Subtotal', '', '', '', '', '', '', '', formatCurrencyAmount(salarySubtotal)],
        ['Combined Total', '', '', '', '', '', '', '', formatCurrencyAmount(combinedGrossTotal)],
      ];
    }
    return [];
  };

  const handleDownloadCSV = () => {
    const { headers, rows } = buildReportExportRows();
    const footerRows = buildFooterRows();
    const csvContent = [headers, ...rows, ...footerRows]
      .map(r => r.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedReport.replace(/\s+/g, '_')}_${fromDate}_${toDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadExcel = () => {
    const { headers, rows } = buildReportExportRows();
    const footerRows = buildFooterRows();
    const ws = XLSX.utils.aoa_to_sheet([headers, ...rows, ...footerRows]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Report');
    XLSX.writeFile(wb, `${selectedReport.replace(/\s+/g, '_')}_${fromDate}_${toDate}.xlsx`);
  };

  const handleDownloadPDF = () => {
    const { headers, rows } = buildReportExportRows();
    exportAdminReportVectorPDF({
      companyName: company.name,
      reportTitle: selectedReport,
      fromDate: formatDateDisplay(fromDate, company.dateFormat),
      toDate: formatDateDisplay(toDate, company.dateFormat),
      headers,
      rows,
      footerRows: buildFooterRows(),
      filename: `${selectedReport.replace(/\s+/g, '_')}_${fromDate}_${toDate}.pdf`,
    });
  };

  const handlePrintReport = () => {
    handleDownloadPDF();
    window.setTimeout(() => {
      try {
        window.print();
      } catch {}
    }, 120);
  };

  const noEntryRows = useMemo(() => {
    if (selectedReport !== 'Who Has No Entry') return [];
    return listDatesInRange(fromDate, toDate).flatMap(d =>
      targetEmployees
        .filter(emp => !filteredPeriodRecords.some(r => r.userId === emp.id && r.date === d))
        .map(emp => ({ date: d, emp }))
    );
  }, [selectedReport, fromDate, toDate, targetEmployees, filteredPeriodRecords]);

  return (
    <div className="space-y-5">
      {/* Report Picker List with Favorite Star Pinning */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 print:hidden">
        {sortedReports.map(rep => {
          const isFav = favorites.includes(rep.id);
          const isSelected = selectedReport === rep.id;
          return (
            <div
              key={rep.id}
              onClick={() => setSelectedReport(rep.id)}
              className={`p-4 rounded-2xl border cursor-pointer transition-colors flex flex-col justify-between ${
                isSelected
                  ? 'bg-slate-900 dark:bg-indigo-600 text-white border-slate-900 dark:border-indigo-500 shadow-xs'
                  : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-sm font-bold">{rep.id}</span>
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    setFavorites(toggleFavoriteReport(company.id, rep.id));
                  }}
                  title={isFav ? 'Unpin Favorite' : 'Pin Favorite to top'}
                  className="p-1 -mr-1 -mt-1 rounded-lg hover:bg-black/10 dark:hover:bg-white/10"
                >
                  <Star
                    className={`w-4 h-4 ${
                      isFav
                        ? 'fill-amber-400 text-amber-400'
                        : isSelected
                        ? 'text-white/60'
                        : 'text-slate-300 dark:text-slate-600'
                    }`}
                  />
                </button>
              </div>
              <p
                className={`text-xs mt-1.5 leading-relaxed ${
                  isSelected ? 'text-white/80' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {rep.description}
              </p>
            </div>
          );
        })}
      </div>

      {/* Filters & Export Buttons */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4 print:hidden">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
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

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Employee
            </label>
            <select
              value={empFilter}
              onChange={e => setEmpFilter(e.target.value)}
              className={inputClass}
            >
              <option value="ALL">All Employees</option>
              {activeUsers.map(u => (
                <option key={u.id} value={u.id}>
                  {u.fullName}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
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
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              To Date
            </label>
            <input
              type="date"
              value={toDate}
              onChange={e => setToDate(e.target.value)}
              className={inputClass}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3.5 border-t border-slate-100 dark:border-slate-800">
          {/* Clean unboxed metadata with typographic separators */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <strong className="text-slate-900 dark:text-white font-bold">
              {selectedReport}
            </strong>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {formatDateDisplay(fromDate, company.dateFormat)} –{' '}
              {formatDateDisplay(toDate, company.dateFormat)}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Overtime:{' '}
              {company.calculateOvertimeWeekly !== false ? 'Weekly (>40h/wk)' : 'Pay Period'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePrintReport}
              className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Report</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadPDF}
              className="min-h-[38px] px-3.5 py-1.5 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Download as PDF</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadExcel}
              className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Download as Excel</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadCSV}
              className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download as CSV</span>
            </button>
          </div>
        </div>
      </div>

      {/* Report Preview Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
        {selectedReport === 'Timecard Detail' && (
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs font-mono tabular-nums">
            <thead className="bg-slate-50/80 dark:bg-slate-950/50 text-slate-600 dark:text-slate-400 font-sans font-semibold">
              <tr>
                <th className="px-4 py-3 text-left">Employee / Date</th>
                <th className="px-3 py-3 text-left">In</th>
                <th className="px-3 py-3 text-left">Out</th>
                <th className="px-3 py-3 text-right">Lunch Deducted</th>
                <th className="px-3 py-3 text-right">Reg</th>
                <th className="px-3 py-3 text-right">OT</th>
                <th className="px-3 py-3 text-right">DT</th>
                <th className="px-3 py-3 text-right">Absence</th>
                <th className="px-3 py-3 text-right">Paid</th>
                <th className="px-3 py-3 text-right">Unpaid</th>
                <th className="px-4 py-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {targetEmployees.map(emp => {
                const empRecs = filteredPeriodRecords.filter(r => r.userId === emp.id);
                const empSum = summarizeEvaluatedRecords(
                  empRecs
                    .map(r => evaluatedMap.get(r.id))
                    .filter((x): x is EvaluatedRecord => Boolean(x))
                );
                return (
                  <React.Fragment key={emp.id}>
                    <tr className="bg-slate-100/80 dark:bg-slate-800/60 font-sans font-bold text-slate-900 dark:text-white">
                      <td colSpan={11} className="px-4 py-2.5">
                        {emp.fullName} ·{' '}
                        <span className="font-normal text-slate-500 dark:text-slate-400">
                          {deptMap[emp.departmentId] || 'Unassigned'}
                        </span>
                      </td>
                    </tr>
                    {empRecs.map(r => {
                      const ev = evaluatedMap.get(r.id);
                      if (!ev) return null;
                      return (
                        <tr
                          key={r.id}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 text-slate-800 dark:text-slate-200"
                        >
                          <td className="px-4 py-2">
                            {formatDateDisplay(r.date, company.dateFormat)}{' '}
                            {r.recordType !== 'Work' && `(${r.recordType})`}
                          </td>
                          <td className="px-3 py-2">
                            {r.recordType === 'Work'
                              ? formatTimeDisplay(r.timeIn, company.timeFormat)
                              : '—'}
                          </td>
                          <td className="px-3 py-2">
                            {r.recordType === 'Work'
                              ? formatTimeDisplay(r.timeOut, company.timeFormat)
                              : '—'}
                          </td>
                          <td className="px-3 py-2 text-right">{ev.lunchDeductedMins}m</td>
                          <td className="px-3 py-2 text-right">
                            {formatHours(ev.regHours, company.timeTotalsFormat)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {formatHours(ev.otHours, company.timeTotalsFormat)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {formatHours(ev.dtHours, company.timeTotalsFormat)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {formatHours(
                              ev.paidAbsenceHours + ev.unpaidAbsenceHours,
                              company.timeTotalsFormat
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-bold text-slate-900 dark:text-white">
                            {formatHours(ev.paidHours, company.timeTotalsFormat)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {formatHours(ev.unpaidHours, company.timeTotalsFormat)}
                          </td>
                          <td className="px-4 py-2 text-right font-bold text-slate-900 dark:text-white">
                            {formatHours(ev.totalHours, company.timeTotalsFormat)}
                          </td>
                        </tr>
                      );
                    })}
                    <tr className="bg-indigo-50/70 dark:bg-indigo-950/40 font-bold text-indigo-950 dark:text-indigo-200">
                      <td colSpan={4} className="px-4 py-2 font-sans">
                        Subtotal — {emp.fullName}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {formatHours(empSum.regHours, company.timeTotalsFormat)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {formatHours(empSum.otHours, company.timeTotalsFormat)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {formatHours(empSum.dtHours, company.timeTotalsFormat)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {formatHours(
                          empSum.paidAbsenceHours + empSum.unpaidAbsenceHours,
                          company.timeTotalsFormat
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {formatHours(empSum.paidHours, company.timeTotalsFormat)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {formatHours(empSum.unpaidHours, company.timeTotalsFormat)}
                      </td>
                      <td className="px-4 py-2 text-right">
                        {formatHours(empSum.totalHours, company.timeTotalsFormat)}
                      </td>
                    </tr>
                  </React.Fragment>
                );
              })}
              <tr className="bg-slate-900 dark:bg-slate-950 text-white font-bold">
                <td colSpan={4} className="px-4 py-3 font-sans">
                  Company Total
                </td>
                <td className="px-3 py-3 text-right">
                  {formatHours(companyOverallSummary.regHours, company.timeTotalsFormat)}
                </td>
                <td className="px-3 py-3 text-right">
                  {formatHours(companyOverallSummary.otHours, company.timeTotalsFormat)}
                </td>
                <td className="px-3 py-3 text-right">
                  {formatHours(companyOverallSummary.dtHours, company.timeTotalsFormat)}
                </td>
                <td className="px-3 py-3 text-right">
                  {formatHours(
                    companyOverallSummary.paidAbsenceHours +
                      companyOverallSummary.unpaidAbsenceHours,
                    company.timeTotalsFormat
                  )}
                </td>
                <td className="px-3 py-3 text-right">
                  {formatHours(companyOverallSummary.paidHours, company.timeTotalsFormat)}
                </td>
                <td className="px-3 py-3 text-right">
                  {formatHours(companyOverallSummary.unpaidHours, company.timeTotalsFormat)}
                </td>
                <td className="px-4 py-3 text-right">
                  {formatHours(companyOverallSummary.totalHours, company.timeTotalsFormat)}
                </td>
              </tr>
            </tbody>
          </table>
        )}

        {selectedReport === 'Timecard Summary' && (
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs font-mono tabular-nums">
            <thead className="bg-slate-50/80 dark:bg-slate-950/50 text-slate-600 dark:text-slate-400 font-sans font-semibold">
              <tr>
                <th className="px-4 py-3 text-left">Employee</th>
                <th className="px-3 py-3 text-left">Department</th>
                <th className="px-3 py-3 text-right">Reg</th>
                <th className="px-3 py-3 text-right">OT</th>
                <th className="px-3 py-3 text-right">DT</th>
                <th className="px-3 py-3 text-right">Absence</th>
                <th className="px-3 py-3 text-right">Paid</th>
                <th className="px-3 py-3 text-right">Unpaid</th>
                <th className="px-4 py-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {targetEmployees.map(emp => {
                const empRecs = filteredPeriodRecords.filter(r => r.userId === emp.id);
                const s = summarizeEvaluatedRecords(
                  empRecs
                    .map(r => evaluatedMap.get(r.id))
                    .filter((x): x is EvaluatedRecord => Boolean(x))
                );
                return (
                  <tr
                    key={emp.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 text-slate-800 dark:text-slate-200"
                  >
                    <td className="px-4 py-2.5 font-sans font-bold text-slate-900 dark:text-white">
                      {emp.fullName}
                    </td>
                    <td className="px-3 py-2.5 font-sans text-slate-600 dark:text-slate-400">
                      {deptMap[emp.departmentId] || 'Unassigned'}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {formatHours(s.regHours, company.timeTotalsFormat)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {formatHours(s.otHours, company.timeTotalsFormat)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {formatHours(s.dtHours, company.timeTotalsFormat)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {formatHours(
                        s.paidAbsenceHours + s.unpaidAbsenceHours,
                        company.timeTotalsFormat
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold text-slate-900 dark:text-white">
                      {formatHours(s.paidHours, company.timeTotalsFormat)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      {formatHours(s.unpaidHours, company.timeTotalsFormat)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold text-slate-900 dark:text-white">
                      {formatHours(s.totalHours, company.timeTotalsFormat)}
                    </td>
                  </tr>
                );
              })}
              {trackedDepartmentsBreakdown.map(tb => (
                <tr
                  key={`dept_tc_${tb.department.id}`}
                  className="bg-indigo-50/75 dark:bg-indigo-950/40 text-indigo-950 dark:text-indigo-200 font-bold"
                >
                  <td className="px-4 py-2.5 font-sans">
                    Department Hours — {tb.department.name}
                  </td>
                  <td className="px-3 py-2.5 font-sans">
                    {tb.department.code || tb.department.name}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {formatHours(tb.summary.regHours, company.timeTotalsFormat)}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {formatHours(tb.summary.otHours, company.timeTotalsFormat)}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {formatHours(tb.summary.dtHours, company.timeTotalsFormat)}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {formatHours(
                      tb.summary.paidAbsenceHours + tb.summary.unpaidAbsenceHours,
                      company.timeTotalsFormat
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {formatHours(tb.summary.paidHours, company.timeTotalsFormat)}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {formatHours(tb.summary.unpaidHours, company.timeTotalsFormat)}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {formatHours(tb.summary.totalHours, company.timeTotalsFormat)}
                  </td>
                </tr>
              ))}
              <tr className="bg-slate-900 dark:bg-slate-950 text-white font-bold">
                <td colSpan={2} className="px-4 py-3 font-sans">
                  Company Total
                </td>
                <td className="px-3 py-3 text-right">
                  {formatHours(companyOverallSummary.regHours, company.timeTotalsFormat)}
                </td>
                <td className="px-3 py-3 text-right">
                  {formatHours(companyOverallSummary.otHours, company.timeTotalsFormat)}
                </td>
                <td className="px-3 py-3 text-right">
                  {formatHours(companyOverallSummary.dtHours, company.timeTotalsFormat)}
                </td>
                <td className="px-3 py-3 text-right">
                  {formatHours(
                    companyOverallSummary.paidAbsenceHours +
                      companyOverallSummary.unpaidAbsenceHours,
                    company.timeTotalsFormat
                  )}
                </td>
                <td className="px-3 py-3 text-right">
                  {formatHours(companyOverallSummary.paidHours, company.timeTotalsFormat)}
                </td>
                <td className="px-3 py-3 text-right">
                  {formatHours(companyOverallSummary.unpaidHours, company.timeTotalsFormat)}
                </td>
                <td className="px-4 py-3 text-right">
                  {formatHours(companyOverallSummary.totalHours, company.timeTotalsFormat)}
                </td>
              </tr>
            </tbody>
          </table>
        )}

        {selectedReport === 'Payroll Summary' && (
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs font-mono tabular-nums">
            <thead className="bg-slate-50/80 dark:bg-slate-950/50 text-slate-600 dark:text-slate-400 font-sans font-semibold">
              <tr>
                <th className="px-4 py-3 text-left">Employee</th>
                <th className="px-3 py-3 text-left">Department</th>
                <th className="px-3 py-3 text-left">Rate Type</th>
                <th className="px-3 py-3 text-right">Regular Hours</th>
                <th className="px-3 py-3 text-right">Overtime Hours</th>
                <th className="px-3 py-3 text-right">Double Time</th>
                <th className="px-3 py-3 text-right">Total Paid Hours</th>
                <th className="px-3 py-3 text-right">Pay Rate</th>
                <th className="px-4 py-3 text-right">Gross Pay</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {(() => {
                let hourlyGrossSubtotal = 0;
                let salarySubtotal = 0;
                const rows = targetEmployees.map(emp => {
                  const empRecs = filteredPeriodRecords.filter(r => r.userId === emp.id);
                  const s = summarizeEvaluatedRecords(
                    empRecs
                      .map(r => evaluatedMap.get(r.id))
                      .filter((x): x is EvaluatedRecord => Boolean(x))
                  );
                  const gross =
                    emp.rateType === 'Salary'
                      ? emp.payRate
                      : s.weightedPayHours * emp.payRate + s.amountAdjustment;
                  if (emp.rateType === 'Hourly') {
                    hourlyGrossSubtotal += gross;
                  } else if (emp.rateType === 'Salary') {
                    salarySubtotal += gross;
                  }
                  return (
                    <tr
                      key={emp.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 text-slate-800 dark:text-slate-200"
                    >
                      <td className="px-4 py-2.5 font-sans font-bold text-slate-900 dark:text-white">
                        {emp.fullName}
                      </td>
                      <td className="px-3 py-2.5 font-sans text-slate-600 dark:text-slate-400">
                        {deptMap[emp.departmentId] || 'Unassigned'}
                      </td>
                      <td className="px-3 py-2.5 font-sans text-slate-600 dark:text-slate-400">
                        {emp.rateType}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {formatHours(s.regHours, company.timeTotalsFormat)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right ${
                          s.otHours > 0 ? 'font-bold text-rose-600 dark:text-rose-400' : ''
                        }`}
                      >
                        {formatHours(s.otHours, company.timeTotalsFormat)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right ${
                          s.dtHours > 0 ? 'font-bold text-rose-600 dark:text-rose-400' : ''
                        }`}
                      >
                        {formatHours(s.dtHours, company.timeTotalsFormat)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-bold text-slate-900 dark:text-white">
                        {formatHours(s.paidHours, company.timeTotalsFormat)}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {company.currencySymbol}
                        {emp.payRate.toFixed(2)}
                        {emp.rateType === 'Salary' ? ' / period' : ' / hr'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-bold text-slate-900 dark:text-white">
                        {formatCurrencyAmount(gross)}
                      </td>
                    </tr>
                  );
                });
                const combinedGrossTotal = hourlyGrossSubtotal + salarySubtotal;
                return (
                  <>
                    {rows}
                    {trackedDepartmentsBreakdown.map(tb => (
                      <tr
                        key={`dept_pr_${tb.department.id}`}
                        className="bg-indigo-50/75 dark:bg-indigo-950/40 text-indigo-950 dark:text-indigo-200 font-bold"
                      >
                        <td className="px-4 py-2.5 font-sans">
                          Department Hours — {tb.department.name}
                        </td>
                        <td className="px-3 py-2.5 font-sans">
                          {tb.department.code || tb.department.name}
                        </td>
                        <td className="px-3 py-2.5 font-sans">Tracked Dept</td>
                        <td className="px-3 py-2.5 text-right">
                          {formatHours(tb.summary.regHours, company.timeTotalsFormat)}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {formatHours(tb.summary.otHours, company.timeTotalsFormat)}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {formatHours(tb.summary.dtHours, company.timeTotalsFormat)}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {formatHours(tb.summary.paidHours, company.timeTotalsFormat)}
                        </td>
                        <td className="px-3 py-2.5 text-right">—</td>
                        <td className="px-4 py-2.5 text-right">
                          {formatCurrencyAmount(tb.grossPay)}
                        </td>
                      </tr>
                    ))}
                    <tr className="bg-slate-100/90 dark:bg-slate-800/70 text-slate-800 dark:text-slate-200 font-bold border-t border-slate-300 dark:border-slate-700">
                      <td colSpan={3} className="px-4 py-2.5 font-sans">
                        Company Total
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {formatHours(companyOverallSummary.regHours, company.timeTotalsFormat)}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {formatHours(companyOverallSummary.otHours, company.timeTotalsFormat)}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {formatHours(companyOverallSummary.dtHours, company.timeTotalsFormat)}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {formatHours(companyOverallSummary.paidHours, company.timeTotalsFormat)}
                      </td>
                      <td className="px-3 py-2.5 text-right">—</td>
                      <td className="px-4 py-2.5 text-right">—</td>
                    </tr>
                    <tr className="bg-slate-50/80 dark:bg-slate-900 text-slate-600 dark:text-slate-400 font-semibold">
                      <td colSpan={8} className="px-3 py-2 font-sans text-right">
                        Hourly Gross Subtotal
                      </td>
                      <td className="px-4 py-2 text-right text-slate-900 dark:text-white font-bold">
                        {formatCurrencyAmount(hourlyGrossSubtotal)}
                      </td>
                    </tr>
                    <tr className="bg-slate-50/80 dark:bg-slate-900 text-slate-600 dark:text-slate-400 font-semibold">
                      <td colSpan={8} className="px-3 py-2 font-sans text-right">
                        Salary Subtotal
                      </td>
                      <td className="px-4 py-2 text-right text-slate-900 dark:text-white font-bold">
                        {formatCurrencyAmount(salarySubtotal)}
                      </td>
                    </tr>
                    <tr className="bg-slate-900 dark:bg-slate-950 text-white font-bold">
                      <td colSpan={8} className="px-3 py-3 font-sans text-right">
                        Combined Total
                      </td>
                      <td className="px-4 py-3 text-right">
                        {formatCurrencyAmount(combinedGrossTotal)}
                      </td>
                    </tr>
                  </>
                );
              })()}
            </tbody>
          </table>
        )}

        {selectedReport === 'Who Has No Entry' && (
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            <thead className="bg-slate-50/80 dark:bg-slate-950/50 text-slate-600 dark:text-slate-400 font-semibold">
              <tr>
                <th className="px-4 py-3 text-left">Date</th>
                <th className="px-3 py-3 text-left">Employee</th>
                <th className="px-3 py-3 text-left">Department</th>
                <th className="px-4 py-3 text-left">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {noEntryRows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                    Every active employee has a recorded entry for every day in this range.
                  </td>
                </tr>
              ) : (
                noEntryRows.map(({ date: d, emp }) => (
                  <tr
                    key={`${d}_${emp.id}`}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {formatDateDisplay(d, company.dateFormat)} ({d})
                    </td>
                    <td className="px-3 py-2.5 font-bold text-slate-900 dark:text-white">
                      {emp.fullName}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600 dark:text-slate-400">
                      {deptMap[emp.departmentId] || 'Unassigned'}
                    </td>
                    <td className="px-4 py-2.5 text-amber-600 dark:text-amber-400 font-semibold">
                      No Entry
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// PART D6: COMPANY SETTINGS VIEW
// ============================================================================

interface CompanySettingsViewProps {
  company: Company;
  currentUser: AppUser;
  users?: AppUser[];
  onRefresh: () => void;
}

const ROUNDING_MINS: RoundingMinutes[] = [1, 5, 6, 7, 10, 15, 30];

export function CompanySettingsView({
  company,
  currentUser,
  users = [],
  onRefresh,
}: CompanySettingsViewProps) {
  const [name, setName] = useState(company.name);
  const [shortName, setShortName] = useState(company.shortName);
  const [ownerEmail, setOwnerEmail] = useState(company.ownerEmail);
  const [weekStartDay, setWeekStartDay] = useState(company.weekStartDay);
  const [payPeriodType, setPayPeriodType] = useState<PayPeriodType>(company.payPeriodType);
  const [payPeriodStartDate, setPayPeriodStartDate] = useState(company.payPeriodStartDate);
  const [defaultTimezone, setDefaultTimezone] = useState(company.defaultTimezone);
  const [dateFormat, setDateFormat] = useState<DateFormatType>(company.dateFormat);
  const [timeFormat, setTimeFormat] = useState<TimeFormatType>(company.timeFormat);
  const [timeTotalsFormat, setTimeTotalsFormat] = useState<TimeTotalsFormat>(
    company.timeTotalsFormat
  );
  const [currencySymbol, setCurrencySymbol] = useState(company.currencySymbol);

  // Time Rules
  const [roundingInDir, setRoundingInDir] = useState<RoundingDirection>(company.roundingInDir);
  const [roundingInMins, setRoundingInMins] = useState<RoundingMinutes>(company.roundingInMins);
  const [roundingOutDir, setRoundingOutDir] = useState<RoundingDirection>(company.roundingOutDir);
  const [roundingOutMins, setRoundingOutMins] = useState<RoundingMinutes>(company.roundingOutMins);
  const [autoLunchMode, setAutoLunchMode] = useState<AutoLunchMode>(company.autoLunchMode);
  const [autoLunchMinutes, setAutoLunchMinutes] = useState(String(company.autoLunchMinutes));
  const [autoLunchAfterHours, setAutoLunchAfterHours] = useState(
    String(company.autoLunchAfterHours)
  );
  const [defaultShiftStart, setDefaultShiftStart] = useState(company.defaultShiftStart);
  const [defaultShiftEnd, setDefaultShiftEnd] = useState(company.defaultShiftEnd);
  const [minLunchMinutes, setMinLunchMinutes] = useState(String(company.minLunchMinutes));
  const [calculateOvertimeWeekly, setCalculateOvertimeWeekly] = useState<boolean>(
    company.calculateOvertimeWeekly !== false
  );
  const [highlightPublicHolidays, setHighlightPublicHolidays] = useState<boolean>(
    company.highlightPublicHolidays !== false
  );
  const [holidayCountry, setHolidayCountry] = useState<HolidayCountryCode>(
    company.holidayCountry || 'US'
  );

  // Approvals
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>(company.approvalMode);

  // Phase 2 Part B4: Shifts Enforcement (both default OFF)
  const [blockClockInIfNotScheduled, setBlockClockInIfNotScheduled] = useState<boolean>(
    Boolean(company.blockClockInIfNotScheduled)
  );
  const [allowSelectShiftOnClockIn, setAllowSelectShiftOnClockIn] = useState<boolean>(
    Boolean(company.allowSelectShiftOnClockIn)
  );

  // Phase 2 Part E1: Edit Lock
  const [editLockMode, setEditLockMode] = useState<EditLockMode>(company.editLockMode || 'Off');
  const [editLockFixedDate, setEditLockFixedDate] = useState<string>(
    company.editLockFixedDate || getTodayISO()
  );
  const [editLockDynamicDays, setEditLockDynamicDays] = useState<string>(
    String(company.editLockDynamicDays ?? 90)
  );

  // Phase 2 Part G2: Extra Company Settings (all default OFF)
  const [latePenaltyEnabled, setLatePenaltyEnabled] = useState<boolean>(
    Boolean(company.latePenaltyEnabled)
  );
  const [latePenaltyMinutes, setLatePenaltyMinutes] = useState<string>(
    String(company.latePenaltyMinutes ?? 0)
  );
  const [minimumBreakMinutes, setMinimumBreakMinutes] = useState<string>(
    String(company.minBreakMinutes ?? 0)
  );
  const [clockInOutGapMinutes, setClockInOutGapMinutes] = useState<string>(
    String(company.clockInOutGapMinutes ?? 0)
  );
  const [forgotClockOutMode, setForgotClockOutMode] = useState<ForgotClockOutMode>(
    company.forgotClockOutMode || 'Leave open'
  );
  const [forcedGpsEnabled, setForcedGpsEnabled] = useState<boolean>(
    Boolean(company.forcedGpsEnabled)
  );
  const [cameraRequirementEnabled, setCameraRequirementEnabled] = useState<boolean>(
    Boolean(company.cameraRequiredEnabled)
  );
  const [requireNoteOnClockIn, setRequireNoteOnClockIn] = useState<boolean>(
    Boolean(company.requireNoteOnClockIn)
  );
  const [employeeEditNoteEnabled, setEmployeeEditNoteEnabled] = useState<boolean>(
    Boolean(company.employeeEditNoteEnabled)
  );
  const [employeeEditNoteRetentionDays, setEmployeeEditNoteRetentionDays] = useState<string>(
    String(company.employeeEditNoteRetainDays ?? 45)
  );
  const [customFieldLabels, setCustomFieldLabels] = useState<CustomFieldLabels>({
    A1: company.customFieldLabels?.A1 || '',
    A2: company.customFieldLabels?.A2 || '',
    A3: company.customFieldLabels?.A3 || '',
    A4: company.customFieldLabels?.A4 || '',
    A5: company.customFieldLabels?.A5 || '',
  });

  const [savedSuccess, setSavedSuccess] = useState(false);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    updateCompanySettings(company.id, {
      name,
      shortName,
      ownerEmail,
      weekStartDay: Number(weekStartDay),
      payPeriodType,
      payPeriodStartDate,
      defaultTimezone,
      dateFormat,
      timeFormat,
      timeTotalsFormat,
      currencySymbol,
      roundingInDir,
      roundingInMins: Number(roundingInMins) as RoundingMinutes,
      roundingOutDir,
      roundingOutMins: Number(roundingOutMins) as RoundingMinutes,
      autoLunchMode,
      autoLunchMinutes: Number(autoLunchMinutes) || 0,
      autoLunchAfterHours: Number(autoLunchAfterHours) || 6,
      defaultShiftStart,
      defaultShiftEnd,
      minLunchMinutes: Number(minLunchMinutes) || 30,
      calculateOvertimeWeekly,
      highlightPublicHolidays,
      holidayCountry,
      approvalMode,
      blockClockInIfNotScheduled,
      allowSelectShiftOnClockIn,
      editLockMode,
      editLockFixedDate,
      editLockDynamicDays: Math.max(0, Number(editLockDynamicDays) || 90),
      allowRequestPtoMode: 'In All Conditions',
      latePenaltyEnabled,
      latePenaltyMinutes: Math.max(0, Number(latePenaltyMinutes) || 0),
      minBreakMinutes: Math.max(0, Number(minimumBreakMinutes) || 0),
      clockInOutGapMinutes: Math.max(0, Number(clockInOutGapMinutes) || 0),
      forgotClockOutMode,
      forcedGpsEnabled,
      cameraRequiredEnabled: cameraRequirementEnabled,
      requireNoteOnClockIn,
      employeeEditNoteEnabled,
      employeeEditNoteRetainDays: Math.max(1, Number(employeeEditNoteRetentionDays) || 45),
      customFieldLabels,
    });
    onRefresh();
    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 3000);
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <form onSubmit={handleSave} className="space-y-6">
      {savedSuccess && (
        <div
          role="status"
          className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-200 text-xs font-bold flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <span>Settings saved</span>
        </div>
      )}

      {/* Section 1: Common */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
            Common Company Settings
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Organization identity, pay period cadence, and regional display formats.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Company Name
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={e => setName(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Company Short Name
            </label>
            <input
              type="text"
              value={shortName}
              onChange={e => setShortName(e.target.value)}
              className={`${inputClass} font-mono`}
            />
          </div>
          {currentUser.role === 'Admin' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Account Owner Email
              </label>
              <input
                type="email"
                value={ownerEmail}
                onChange={e => setOwnerEmail(e.target.value)}
                className={inputClass}
              />
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Week Start Day
            </label>
            <select
              value={weekStartDay}
              onChange={e => setWeekStartDay(Number(e.target.value))}
              className={inputClass}
            >
              {[
                'Sunday',
                'Monday',
                'Tuesday',
                'Wednesday',
                'Thursday',
                'Friday',
                'Saturday',
              ].map((d, idx) => (
                <option key={d} value={idx}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Pay Period
            </label>
            <select
              value={payPeriodType}
              onChange={e => setPayPeriodType(e.target.value as PayPeriodType)}
              className={inputClass}
            >
              <option value="Weekly">Weekly</option>
              <option value="Bi-Weekly">Bi-Weekly</option>
              <option value="Semi-Monthly">Semi-Monthly</option>
              <option value="Monthly">Monthly</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Pay Period Start Date
            </label>
            <input
              type="date"
              value={payPeriodStartDate}
              onChange={e => setPayPeriodStartDate(e.target.value)}
              className={inputClass}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-5 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Default Timezone
            </label>
            <select
              value={defaultTimezone}
              onChange={e => setDefaultTimezone(e.target.value)}
              className={inputClass}
            >
              {[
                'America/New_York',
                'America/Chicago',
                'America/Denver',
                'America/Los_Angeles',
                'America/Phoenix',
                'Europe/London',
                'UTC',
              ].map(tz => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Date Format
            </label>
            <select
              value={dateFormat}
              onChange={e => setDateFormat(e.target.value as DateFormatType)}
              className={inputClass}
            >
              <option value="US">US (MM/DD/YYYY)</option>
              <option value="Canada">Canada (YYYY-MM-DD)</option>
              <option value="UK">UK (DD/MM/YYYY)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Time Format
            </label>
            <select
              value={timeFormat}
              onChange={e => setTimeFormat(e.target.value as TimeFormatType)}
              className={inputClass}
            >
              <option value="12-hour">12-hour</option>
              <option value="24-hour">24-hour</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Time Totals Format
            </label>
            <select
              value={timeTotalsFormat}
              onChange={e => setTimeTotalsFormat(e.target.value as TimeTotalsFormat)}
              className={inputClass}
            >
              <option value="2:30">2:30</option>
              <option value="2h 30m">2h 30m</option>
              <option value="2.50">2.50</option>
              <option value="2.500">2.500</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Currency Symbol
            </label>
            <input
              type="text"
              value={currencySymbol}
              onChange={e => setCurrencySymbol(e.target.value)}
              className={`${inputClass} font-mono`}
            />
          </div>
        </div>
      </div>

      {/* Section 2: Time Rules — Clean Hairline Dividers (No Nested Card Boxes) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
            Time Rules, Auto Lunch &amp; Shift Thresholds
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Configure punch rounding, automatic lunch deductions, overtime, and holiday markers.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">
              Rounding — Clock In
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <select
                value={roundingInDir}
                onChange={e => setRoundingInDir(e.target.value as RoundingDirection)}
                className={inputClass}
              >
                <option value="NEAREST">NEAREST</option>
                <option value="UP">UP</option>
                <option value="DOWN">DOWN</option>
              </select>
              <select
                value={roundingInMins}
                onChange={e => setRoundingInMins(Number(e.target.value) as RoundingMinutes)}
                className={inputClass}
              >
                {ROUNDING_MINS.map(m => (
                  <option key={m} value={m}>
                    {m} minute{m > 1 ? 's' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">
              Rounding — Clock Out
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <select
                value={roundingOutDir}
                onChange={e => setRoundingOutDir(e.target.value as RoundingDirection)}
                className={inputClass}
              >
                <option value="NEAREST">NEAREST</option>
                <option value="UP">UP</option>
                <option value="DOWN">DOWN</option>
              </select>
              <select
                value={roundingOutMins}
                onChange={e => setRoundingOutMins(Number(e.target.value) as RoundingMinutes)}
                className={inputClass}
              >
                {ROUNDING_MINS.map(m => (
                  <option key={m} value={m}>
                    {m} minute{m > 1 ? 's' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Auto Lunch Deduction
            </label>
            <select
              value={autoLunchMode}
              onChange={e => setAutoLunchMode(e.target.value as AutoLunchMode)}
              className={inputClass}
            >
              <option value="No">No</option>
              <option value="Yes">Yes</option>
              <option value="Per user">Per user</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Minutes to Deduct
            </label>
            <input
              type="number"
              value={autoLunchMinutes}
              onChange={e => setAutoLunchMinutes(e.target.value)}
              className={`${inputClass} font-mono tabular-nums`}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              After X Hours Worked
            </label>
            <input
              type="number"
              step="0.5"
              value={autoLunchAfterHours}
              onChange={e => setAutoLunchAfterHours(e.target.value)}
              className={`${inputClass} font-mono tabular-nums`}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Default Shift Start
            </label>
            <input
              type="time"
              value={defaultShiftStart}
              onChange={e => setDefaultShiftStart(e.target.value)}
              className={`${inputClass} font-mono tabular-nums`}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Default Shift End
            </label>
            <input
              type="time"
              value={defaultShiftEnd}
              onChange={e => setDefaultShiftEnd(e.target.value)}
              className={`${inputClass} font-mono tabular-nums`}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Minimum Lunch Minutes
            </label>
            <input
              type="number"
              value={minLunchMinutes}
              onChange={e => setMinLunchMinutes(e.target.value)}
              className={`${inputClass} font-mono tabular-nums`}
            />
          </div>
        </div>

        {/* Overtime Calculation Rule */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
          <label className="flex items-start justify-between gap-4 cursor-pointer">
            <div>
              <span className="text-xs font-bold text-slate-900 dark:text-white block">
                Calculate Overtime Weekly (Default)
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 block leading-relaxed">
                {calculateOvertimeWeekly
                  ? 'Overtime (>40 hrs) is calculated per 7-day workweek and reflected in Payroll Summary.'
                  : 'Overtime (>40 hrs) is calculated per pay period instead of weekly.'}
              </span>
            </div>
            <input
              type="checkbox"
              checked={calculateOvertimeWeekly}
              onChange={e => setCalculateOvertimeWeekly(e.target.checked)}
              className="w-5 h-5 mt-0.5 rounded border-slate-300 dark:border-slate-700 accent-indigo-600 shrink-0"
            />
          </label>
        </div>

        {/* Public Holidays Highlighting */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-5 items-center">
          <label className="flex items-start justify-between gap-4 cursor-pointer">
            <div>
              <span className="text-xs font-bold text-slate-900 dark:text-white block">
                Highlight Public Holidays in Timesheet
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 block leading-relaxed">
                Automatically mark official public holidays and custom company holidays on timesheet
                rows.
              </span>
            </div>
            <input
              type="checkbox"
              checked={highlightPublicHolidays}
              onChange={e => setHighlightPublicHolidays(e.target.checked)}
              className="w-5 h-5 mt-0.5 rounded border-slate-300 dark:border-slate-700 accent-indigo-600 shrink-0"
            />
          </label>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Public Holiday Calendar / Region
            </label>
            <select
              value={holidayCountry}
              onChange={e => setHolidayCountry(e.target.value as HolidayCountryCode)}
              disabled={!highlightPublicHolidays}
              className={`${inputClass} disabled:opacity-50`}
            >
              {SUPPORTED_HOLIDAY_COUNTRIES.map(c => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Section 3: Approvals (Part D7) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-3">
        <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
            Approval Workflow
          </h3>
        </div>
        <div className="max-w-sm">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Approval Mode
          </label>
          <select
            value={approvalMode}
            onChange={e => setApprovalMode(e.target.value as ApprovalMode)}
            className={inputClass}
          >
            <option value="Off">Off</option>
            <option value="Manager only">Manager only</option>
            <option value="Employee and Manager">Employee and Manager</option>
          </select>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
            Note: A Manager can approve their own records in Phase 1.
          </p>
        </div>
      </div>

      {/* Section 4: Shifts Enforcement (Phase 2 Part B4) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
            Shifts &amp; Punch Clock Enforcement
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Control schedule enforcement and shift selection on the Web Punch Clock (both default OFF).
          </p>
        </div>

        <div className="space-y-3.5">
          <label className="flex items-start justify-between gap-4 cursor-pointer">
            <div>
              <span className="text-xs font-bold text-slate-900 dark:text-white block">
                Block clock-in if not scheduled
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 block">
                When ON, employees without a scheduled shift today cannot punch in and see a clear message naming their next scheduled shift.
              </span>
            </div>
            <input
              type="checkbox"
              checked={blockClockInIfNotScheduled}
              onChange={e => setBlockClockInIfNotScheduled(e.target.checked)}
              className="w-5 h-5 mt-0.5 rounded border-slate-300 dark:border-slate-700 accent-indigo-600 shrink-0"
            />
          </label>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
            <label className="flex items-start justify-between gap-4 cursor-pointer">
              <div>
                <span className="text-xs font-bold text-slate-900 dark:text-white block">
                  Allow Select Shift YES (if scheduled)
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 block">
                  When ON, the Web Punch Clock shows a picker of today&apos;s scheduled shift(s) for the employee before clocking in.
                </span>
              </div>
              <input
                type="checkbox"
                checked={allowSelectShiftOnClockIn}
                onChange={e => setAllowSelectShiftOnClockIn(e.target.checked)}
                className="w-5 h-5 mt-0.5 rounded border-slate-300 dark:border-slate-700 accent-indigo-600 shrink-0"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Section 5: Edit Lock & PTO Policy (Phase 2 Parts D4 & E1) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
            Edit Lock &amp; PTO Request Rule
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Prevent changes to historical records on or before a fixed date or rolling day window.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Edit Lock Mode
            </label>
            <select
              value={editLockMode}
              onChange={e => setEditLockMode(e.target.value as EditLockMode)}
              className={inputClass}
            >
              <option value="Off">Off (Default)</option>
              <option value="Fixed Date">Fixed Date</option>
              <option value="Dynamic">Dynamic (Days Ago)</option>
            </select>
          </div>

          {editLockMode === 'Fixed Date' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Lock Records On or Before Date
              </label>
              <input
                type="date"
                value={editLockFixedDate}
                onChange={e => setEditLockFixedDate(e.target.value)}
                className={inputClass}
              />
            </div>
          )}

          {editLockMode === 'Dynamic' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Lock Records Older Than (Days)
              </label>
              <input
                type="number"
                min="1"
                value={editLockDynamicDays}
                onChange={e => setEditLockDynamicDays(e.target.value)}
                className={`${inputClass} font-mono tabular-nums`}
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Allow Request PTO when
            </label>
            <input
              type="text"
              readOnly
              value="In All Conditions"
              className={`${inputClass} bg-slate-50 dark:bg-slate-900 font-semibold cursor-default`}
            />
          </div>
        </div>
      </div>

      {/* Section 6: Extra Company Settings (Phase 2 Part G2) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
            Attendance Policies, Custom User Fields &amp; Terminal Options
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Configure late penalties, break floors, punch gaps, forgot clock-out handling, edit notes, and custom user fields.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={latePenaltyEnabled}
                onChange={e => setLatePenaltyEnabled(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-indigo-600"
              />
              <span>Late Penalty (Minutes Deducted)</span>
            </label>
            <input
              type="number"
              min="0"
              disabled={!latePenaltyEnabled}
              value={latePenaltyMinutes}
              onChange={e => setLatePenaltyMinutes(e.target.value)}
              className={`${inputClass} font-mono tabular-nums disabled:opacity-50`}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Minimum Break Minutes (0 = Off)
            </label>
            <input
              type="number"
              min="0"
              value={minimumBreakMinutes}
              onChange={e => setMinimumBreakMinutes(e.target.value)}
              className={`${inputClass} font-mono tabular-nums`}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Clock In/Out Gap (Minutes, 0 = Off)
            </label>
            <input
              type="number"
              min="0"
              value={clockInOutGapMinutes}
              onChange={e => setClockInOutGapMinutes(e.target.value)}
              className={`${inputClass} font-mono tabular-nums`}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Forgot Clock-Out Handling
            </label>
            <select
              value={forgotClockOutMode}
              onChange={e => setForgotClockOutMode(e.target.value as ForgotClockOutMode)}
              className={inputClass}
            >
              <option value="Leave open">Leave open</option>
              <option value="Auto clock-out at shift end">Auto clock-out at shift end</option>
            </select>
          </div>

          <div className="flex flex-col justify-center pt-2 sm:pt-5">
            <label className="flex items-center gap-2.5 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={requireNoteOnClockIn}
                onChange={e => setRequireNoteOnClockIn(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-indigo-600"
              />
              <span>Enter Note When Clock In (require note on /clock)</span>
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800 items-center">
          <label className="flex items-start gap-2.5 text-xs text-slate-800 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={employeeEditNoteEnabled}
              onChange={e => setEmployeeEditNoteEnabled(e.target.checked)}
              className="w-4 h-4 mt-0.5 rounded border-slate-300 dark:border-slate-700 accent-indigo-600"
            />
            <span>
              <strong className="font-bold block">Employee Edit Note (retain {employeeEditNoteRetentionDays || 45} days)</strong>
              <span className="text-slate-500 dark:text-slate-400">
                Allow employees to attach an edit note when editing own time, retained for the configured days.
              </span>
            </span>
          </label>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Edit Note Retention Days
            </label>
            <input
              type="number"
              min="1"
              disabled={!employeeEditNoteEnabled}
              value={employeeEditNoteRetentionDays}
              onChange={e => setEmployeeEditNoteRetentionDays(e.target.value)}
              className={`${inputClass} font-mono tabular-nums disabled:opacity-50`}
            />
          </div>
        </div>

        {/* Custom Fields A1–A5 */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
          <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">
            Custom User Fields (A1–A5 Labels — leave blank to hide on User form)
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
            {(['A1', 'A2', 'A3', 'A4', 'A5'] as const).map(k => (
              <div key={k}>
                <label className="block text-[11px] font-mono text-slate-500 dark:text-slate-400 mb-1">
                  Field {k}
                </label>
                <input
                  type="text"
                  placeholder={`Label ${k}`}
                  value={customFieldLabels[k] || ''}
                  onChange={e =>
                    setCustomFieldLabels(prev => ({
                      ...prev,
                      [k]: e.target.value,
                    }))
                  }
                  className={inputClass}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Phase 3 Placeholders (Forced GPS & Camera Requirement) */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="flex items-start justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer">
            <div>
              <span className="text-xs font-bold text-slate-900 dark:text-white block">
                Forced GPS
              </span>
              <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 block mt-0.5">
                Phase 3 — not enforced yet
              </span>
            </div>
            <input
              type="checkbox"
              checked={forcedGpsEnabled}
              onChange={e => setForcedGpsEnabled(e.target.checked)}
              className="w-4 h-4 mt-0.5 rounded border-slate-300 dark:border-slate-700 accent-indigo-600 shrink-0"
            />
          </label>

          <label className="flex items-start justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer">
            <div>
              <span className="text-xs font-bold text-slate-900 dark:text-white block">
                Camera Requirement
              </span>
              <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 block mt-0.5">
                Phase 3 — not enforced yet
              </span>
            </div>
            <input
              type="checkbox"
              checked={cameraRequirementEnabled}
              onChange={e => setCameraRequirementEnabled(e.target.checked)}
              className="w-4 h-4 mt-0.5 rounded border-slate-300 dark:border-slate-700 accent-indigo-600 shrink-0"
            />
          </label>
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          className="min-h-[44px] px-6 py-2.5 text-sm font-bold text-white bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 rounded-xl shadow-xs transition-colors"
        >
          Save Settings
        </button>
      </div>
      </form>

      {/* Admin-Only Overtime Rules Engine & Overtime Rule Users (Phase 2 Part C1 & C2) */}
      {currentUser.role === 'Admin' && (
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
          <OvertimeRulesSection company={company} users={users} onRefresh={onRefresh} />
        </div>
      )}
    </div>
  );
}

// ============================================================================
// PART F: FULL 14-EVENT NOTIFICATIONS VIEW (Phase 2 Part F1–F4)
// ============================================================================

const NOTIFICATION_EVENTS: Array<{ event: NotificationEventType; desc: string }> = [
  { event: 'Clock IN', desc: 'When an employee punches in on the Web Punch Clock' },
  { event: 'Clock OUT', desc: 'When an employee punches out on the Web Punch Clock' },
  { event: 'Late IN', desc: 'Punch in after scheduled/default Shift Start + 5 min grace' },
  { event: 'Early OUT', desc: 'Punch out before scheduled/default Shift End' },
  { event: 'Forgot Clock In', desc: 'No clock-in recorded after scheduled/default Shift Start + 60 min' },
  { event: 'Forgot Clock Out', desc: 'Shift left open past scheduled/default Shift End' },
  { event: 'Single Shift Clock IN', desc: 'Clock-in recorded against a scheduled shift' },
  { event: 'Single Shift Clock OUT', desc: 'Clock-out recorded against a scheduled shift' },
  { event: 'Before Overtime', desc: 'Approaching overtime threshold (within 1.00 hr of OT)' },
  { event: 'After Overtime', desc: 'Employee crosses into overtime or double-time hours' },
  { event: 'Manager Approve Timecard', desc: 'When a manager approves time records' },
  { event: 'Employee Approve Timecard', desc: 'When an employee approves their timecard' },
  { event: 'Daily Total', desc: 'Daily hours summary upon shift completion' },
  { event: 'Weekly Total', desc: 'Weekly cumulative hours summary' },
];

interface NotificationsViewProps {
  company: Company;
  currentUser: AppUser;
  onRefresh: () => void;
}

export function NotificationsView({ company, currentUser, onRefresh }: NotificationsViewProps) {
  const [settings, setSettings] = useState<NotificationSettings>(() =>
    getNotificationSettings(company.id)
  );
  const [savedToast, setSavedToast] = useState('');

  const logs = getNotificationLogs(company.id);

  const updateAndPersist = (next: NotificationSettings, msg = 'Notification settings updated.') => {
    setSettings(next);
    saveNotificationSettings(company.id, next);
    onRefresh();
    setSavedToast(msg);
    setTimeout(() => setSavedToast(''), 2500);
  };

  const handleManualAttendanceCheck = () => {
    const res = runAttendanceCheckNow(company.id);
    onRefresh();
    setSavedToast(
      `Attendance check completed: ${res.forgotClockInCount} Forgot Clock In, ${res.forgotClockOutCount} Forgot Clock Out logged.`
    );
    setTimeout(() => setSavedToast(''), 3500);
  };

  return (
    <div className="space-y-6">
      {savedToast && (
        <div className="p-3.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 rounded-xl text-xs font-semibold text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>{savedToast}</span>
        </div>
      )}

      {/* Master Notify Switch & Extra Emails */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
              Master Notify Switch
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Turn all automated event notifications ON or OFF for {company.name}. Notifications fire only on real events — never on page load.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleManualAttendanceCheck}
              className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-950/80 rounded-xl transition-colors whitespace-nowrap"
            >
              Run Attendance Check Now
            </button>
            <label className="inline-flex items-center gap-2.5 text-xs font-bold text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.masterEnabled}
                onChange={e =>
                  updateAndPersist({
                    ...settings,
                    masterEnabled: e.target.checked,
                  })
                }
                className="w-5 h-5 rounded border-slate-300 dark:border-slate-700 accent-indigo-600"
              />
              <span>{settings.masterEnabled ? 'Master Notify: ON' : 'Master Notify: OFF'}</span>
            </label>
          </div>
        </div>

        <div className="pt-3.5 border-t border-slate-100 dark:border-slate-800">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Global Notify Emails (extra recipients for all enabled events, comma or semicolon separated)
          </label>
          <input
            type="text"
            value={settings.extraEmails}
            onChange={e =>
              updateAndPersist({
                ...settings,
                extraEmails: e.target.value,
              })
            }
            placeholder="payroll@company.com; hr@company.com"
            className={inputClass}
          />
        </div>
      </div>

      {/* 14-Event Rules & Recipient Routing Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs text-left">
          <thead className="bg-slate-50/80 dark:bg-slate-950/50 text-slate-600 dark:text-slate-400 font-semibold">
            <tr>
              <th className="px-5 py-3">Event (14 Total)</th>
              <th className="px-3 py-3 text-center">ON / OFF</th>
              <th className="px-3 py-3 text-center">To Employee</th>
              <th className="px-3 py-3 text-center">To Direct Manager(s)</th>
              <th className="px-3 py-3 text-center">To Admins</th>
              <th className="px-4 py-3 min-w-[210px]">Listed Persons (Emails)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {NOTIFICATION_EVENTS.map(({ event, desc }) => {
              const rule = settings.events[event] || {
                enabled: false,
                toEmployee: false,
                toManagers: false,
                toAdmins: false,
                personEmails: '',
              };
              const toggleField = (
                field: 'enabled' | 'toEmployee' | 'toManagers' | 'toAdmins',
                val: boolean
              ) => {
                updateAndPersist({
                  ...settings,
                  events: {
                    ...settings.events,
                    [event]: {
                      ...rule,
                      [field]: val,
                    },
                  },
                });
              };

              const updatePersonEmails = (val: string) => {
                updateAndPersist({
                  ...settings,
                  events: {
                    ...settings.events,
                    [event]: {
                      ...rule,
                      personEmails: val,
                    },
                  },
                });
              };

              return (
                <tr
                  key={event}
                  className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <td className="px-5 py-3">
                    <div className="font-bold text-slate-900 dark:text-white">{event}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {desc}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-center">
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={e => toggleField('enabled', e.target.checked)}
                      aria-label={`${event} ON/OFF`}
                      className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-indigo-600"
                    />
                  </td>
                  <td className="px-3 py-3 text-center">
                    <input
                      type="checkbox"
                      checked={rule.toEmployee}
                      onChange={e => toggleField('toEmployee', e.target.checked)}
                      aria-label={`${event} To Employee`}
                      className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-indigo-600"
                    />
                  </td>
                  <td className="px-3 py-3 text-center">
                    <input
                      type="checkbox"
                      checked={rule.toManagers}
                      onChange={e => toggleField('toManagers', e.target.checked)}
                      aria-label={`${event} To Direct Managers`}
                      className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-indigo-600"
                    />
                  </td>
                  <td className="px-3 py-3 text-center">
                    <input
                      type="checkbox"
                      checked={rule.toAdmins}
                      onChange={e => toggleField('toAdmins', e.target.checked)}
                      aria-label={`${event} To Admins`}
                      className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-indigo-600"
                    />
                  </td>
                  <td className="px-4 py-2.5">
                    <input
                      type="text"
                      value={rule.personEmails || ''}
                      onChange={e => updatePersonEmails(e.target.value)}
                      placeholder="supervisor@company.com"
                      className="w-full min-h-[34px] px-2.5 py-1 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-mono"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Admin-Only Notifications Log (Phase 2 Part F4) */}
      {currentUser.role === 'Admin' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 bg-slate-50/80 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 font-bold text-xs text-slate-800 dark:text-slate-200">
            Notifications Log (Admin Only) · <span className="font-mono tabular-nums">{logs.length}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs text-left">
              <thead className="bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 font-semibold">
                <tr>
                  <th className="px-5 py-2.5">Time</th>
                  <th className="px-4 py-2.5">Event</th>
                  <th className="px-4 py-2.5">Employee</th>
                  <th className="px-4 py-2.5">Recipients</th>
                  <th className="px-5 py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-slate-500 dark:text-slate-400">
                      No notifications logged yet.
                    </td>
                  </tr>
                ) : (
                  logs.map(log => (
                    <tr
                      key={log.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="px-5 py-2.5 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {new Date(log.timestamp).toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5 font-bold text-slate-900 dark:text-white">
                        {log.event}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-slate-800 dark:text-slate-200">
                        {log.employeeName}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-400">
                        {log.recipients.join(', ')}
                      </td>
                      <td className="px-5 py-2.5 text-slate-600 dark:text-slate-400">
                        {log.details}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
