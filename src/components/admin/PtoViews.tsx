import React, { useState, useMemo } from 'react';
import {
  Plus,
  Edit2,
  Trash2,
  Check,
  X,
  CheckCircle2,
  AlertCircle,
  ShieldAlert,
} from 'lucide-react';
import {
  AppUser,
  Company,
  Department,
  PtoAccrualFrequency,
  PtoAccrualRule,
  PtoRequest,
  PtoType,
} from '../../types/timeclock';
import {
  decidePtoRequest,
  deletePtoAccrualRule,
  deletePtoType,
  getCompanyPtoBalances,
  getPtoAccrualRules,
  getPtoCarryovers,
  getPtoRequests,
  getPtoTypes,
  savePtoAccrualRule,
  savePtoCarryover,
  savePtoType,
} from '../../services/dataStore';
import { formatDateDisplay } from '../../services/calculations';

interface PtoViewsProps {
  company: Company;
  currentUser: AppUser;
  users: AppUser[];
  departments: Department[];
  onRefresh: () => void;
}

type PtoSubTab = 'Requests' | 'Balances' | 'Accruals' | 'Names';

const ALL_FREQUENCIES: PtoAccrualFrequency[] = [
  'No Award',
  'Daily',
  'Weekly',
  'Monthly',
  'Yearly Allotment',
  'Based On Hours Worked',
  'Based On Overtime Hours',
  'Manually Entered',
];

const inputClass =
  'w-full min-h-[38px] px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 transition-colors';

export default function PtoViews({
  company,
  currentUser,
  users,
  departments,
  onRefresh,
}: PtoViewsProps) {
  const isAdmin = currentUser.role === 'Admin';
  const canDecide = isAdmin || currentUser.role === 'Manager' || currentUser.permissions.allowApproveRecords;

  const [subTab, setSubTab] = useState<PtoSubTab>('Requests');
  const [reqViewMode, setReqViewMode] = useState<'Pending' | 'History'>('Pending');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [version, setVersion] = useState(0);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const bump = () => {
    setVersion(v => v + 1);
    onRefresh();
  };

  const ptoTypes = useMemo(() => getPtoTypes(company.id), [company.id, version]);
  const accrualRules = useMemo(() => getPtoAccrualRules(company.id), [company.id, version]);
  const carryovers = useMemo(() => getPtoCarryovers(company.id), [company.id, version]);
  const requests = useMemo(() => getPtoRequests(company.id), [company.id, version]);
  const balancesByUser = useMemo(
    () => getCompanyPtoBalances(company.id),
    [company.id, version]
  );

  const usersById = useMemo(() => {
    const m: Record<string, AppUser> = {};
    users.forEach(u => {
      m[u.id] = u;
    });
    return m;
  }, [users]);

  const deptById = useMemo(() => {
    const m: Record<string, Department> = {};
    departments.forEach(d => {
      m[d.id] = d;
    });
    return m;
  }, [departments]);

  const activeUsers = useMemo(
    () =>
      users
        .filter(u => !u.archived)
        .filter(u => deptFilter === 'ALL' || u.departmentId === deptFilter),
    [users, deptFilter]
  );

  const pendingRequests = useMemo(
    () => requests.filter(r => r.status === 'Pending'),
    [requests]
  );
  const historyRequests = useMemo(
    () => requests.filter(r => r.status !== 'Pending'),
    [requests]
  );

  // =========================================================================
  // PTO REQUEST DECISION & NEGATIVE-BALANCE ADMIN OVERRIDE MODAL
  // =========================================================================
  const [overrideTargetReq, setOverrideTargetReq] = useState<PtoRequest | null>(null);
  const [overrideConfirmChecked, setOverrideConfirmChecked] = useState(false);

  const handleDecision = (
    req: PtoRequest,
    decision: 'Approve' | 'Deny',
    adminNegativeOverride = false
  ) => {
    const res = decidePtoRequest(company.id, req.id, decision, currentUser, {
      adminNegativeOverride,
    });
    if ('error' in res) {
      if (res.requiresAdminOverride && isAdmin) {
        setOverrideTargetReq(req);
        setOverrideConfirmChecked(false);
        return;
      }
      setBanner({ type: 'err', text: res.error });
      return;
    }
    setOverrideTargetReq(null);
    setBanner({
      type: 'ok',
      text:
        decision === 'Approve'
          ? `Approved ${req.totalHours.toFixed(2)} hrs of ${req.ptoTypeName} for ${usersById[req.userId]?.fullName || 'employee'} and created Absence record(s).`
          : `Denied PTO request for ${usersById[req.userId]?.fullName || 'employee'} (0.00 hrs deducted).`,
    });
    bump();
  };

  // =========================================================================
  // PTO CARRYOVER / MANUAL AWARD MODAL
  // =========================================================================
  const [carryModal, setCarryModal] = useState<{
    userId: string;
    ptoTypeId: string;
    carryoverHours: string;
    manualAwardHours: string;
    isManualFreq: boolean;
  } | null>(null);

  const handleSaveCarryModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!carryModal) return;
    savePtoCarryover(company.id, {
      userId: carryModal.userId,
      ptoTypeId: carryModal.ptoTypeId,
      carryoverHours: Number(carryModal.carryoverHours) || 0,
      manualAwardHours: carryModal.isManualFreq
        ? Number(carryModal.manualAwardHours) || 0
        : undefined,
    });
    setCarryModal(null);
    setBanner({ type: 'ok', text: 'Updated PTO carryover / manual award balance.' });
    bump();
  };

  // =========================================================================
  // PTO ACCRUAL RULE MODAL
  // =========================================================================
  const [accrualModalOpen, setAccrualModalOpen] = useState(false);
  const [editingAccrual, setEditingAccrual] = useState<PtoAccrualRule | null>(null);
  const [accForm, setAccForm] = useState<Omit<PtoAccrualRule, 'id' | 'companyId'>>({
    ptoTypeId: ptoTypes[0]?.id || '',
    scopeType: 'Department',
    departmentId: departments[0]?.id || '',
    userId: activeUsers[0]?.id || '',
    frequency: 'Yearly Allotment',
    awardAmount: 40,
    includeInOvertimeCalc: false,
  });

  const openNewAccrualModal = () => {
    setEditingAccrual(null);
    setAccForm({
      ptoTypeId: ptoTypes[0]?.id || '',
      scopeType: 'Department',
      departmentId: departments[0]?.id || '',
      userId: users.find(u => !u.archived)?.id || '',
      frequency: 'Yearly Allotment',
      awardAmount: 40,
      includeInOvertimeCalc: false,
    });
    setAccrualModalOpen(true);
  };

  const openEditAccrualModal = (rule: PtoAccrualRule) => {
    setEditingAccrual(rule);
    const { id: _id, companyId: _cid, ...rest } = rule;
    void _id;
    void _cid;
    setAccForm({ ...rest });
    setAccrualModalOpen(true);
  };

  const handleSaveAccrual = (e: React.FormEvent) => {
    e.preventDefault();
    const res = savePtoAccrualRule(company.id, accForm, editingAccrual?.id);
    if ('error' in res) {
      setBanner({ type: 'err', text: res.error });
      return;
    }
    setAccrualModalOpen(false);
    setBanner({ type: 'ok', text: 'Saved PTO accrual rule.' });
    bump();
  };

  // =========================================================================
  // PTO NAMES (ADMIN ONLY) MODAL
  // =========================================================================
  const [typeModalOpen, setTypeModalOpen] = useState(false);
  const [editingType, setEditingType] = useState<PtoType | null>(null);
  const [typeName, setTypeName] = useState('');
  const [typePaid, setTypePaid] = useState(true);
  const [typeColor, setTypeColor] = useState('#4F46E5');

  const openNewTypeModal = () => {
    setEditingType(null);
    setTypeName('');
    setTypePaid(true);
    setTypeColor('#4F46E5');
    setTypeModalOpen(true);
  };

  const openEditTypeModal = (t: PtoType) => {
    setEditingType(t);
    setTypeName(t.name);
    setTypePaid(t.paidDefault);
    setTypeColor(t.color);
    setTypeModalOpen(true);
  };

  const handleSaveType = (e: React.FormEvent) => {
    e.preventDefault();
    const res = savePtoType(
      company.id,
      { name: typeName, paidDefault: typePaid, color: typeColor },
      editingType?.id
    );
    if ('error' in res) {
      setBanner({ type: 'err', text: res.error });
      return;
    }
    setTypeModalOpen(false);
    setBanner({
      type: 'ok',
      text: editingType
        ? `Updated PTO type "${res.ptoType.name}".`
        : `Added PTO type "${res.ptoType.name}".`,
    });
    bump();
  };

  const tabs: Array<{ id: PtoSubTab; label: string }> = [
    {
      id: 'Requests',
      label: `PTO Requests${pendingRequests.length > 0 ? ` (${pendingRequests.length})` : ''}`,
    },
    { id: 'Balances', label: 'PTO Balances' },
    { id: 'Accruals', label: 'PTO Accruals' },
    ...(isAdmin ? ([{ id: 'Names', label: 'PTO Names' }] as const) : []),
  ];

  return (
    <div className="space-y-5">
      {/* Header & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">
            Paid Time Off (PTO)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Manage PTO requests, employee balances (Carryover + Accrued − Used), accrual rules, and PTO types.
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900 p-1">
          {tabs.map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === t.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Policy setting strip per Part D4 */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 text-xs text-slate-600 dark:text-slate-300">
        <span>
          Allow Request PTO when:{' '}
          <strong className="text-slate-900 dark:text-white">
            {company.allowRequestPtoMode || 'In All Conditions'}
          </strong>
        </span>
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          Balances never go negative unless an Admin explicitly records an override.
        </span>
      </div>

      {banner && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium ${
            banner.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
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
          <button type="button" onClick={() => setBanner(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: PTO REQUESTS (PENDING & HISTORY)                               */}
      {/* ===================================================================== */}
      {subTab === 'Requests' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setReqViewMode('Pending')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                reqViewMode === 'Pending'
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              Pending ({pendingRequests.length})
            </button>
            <button
              type="button"
              onClick={() => setReqViewMode('History')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                reqViewMode === 'History'
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              History ({historyRequests.length})
            </button>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60">
                    <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300">
                      Employee
                    </th>
                    <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300">
                      PTO Type
                    </th>
                    <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300">
                      Dates
                    </th>
                    <th className="py-3 px-4 font-semibold text-right text-slate-600 dark:text-slate-300">
                      Hours
                    </th>
                    <th className="py-3 px-4 font-semibold text-right text-slate-600 dark:text-slate-300">
                      Current Balance
                    </th>
                    <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300">
                      Note
                    </th>
                    <th className="py-3 px-4 font-semibold text-right text-slate-600 dark:text-slate-300">
                      {reqViewMode === 'Pending' ? 'Decision' : 'Status & Decider'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(reqViewMode === 'Pending' ? pendingRequests : historyRequests).length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="py-10 text-center text-slate-400 dark:text-slate-500"
                      >
                        {reqViewMode === 'Pending'
                          ? 'No pending PTO requests.'
                          : 'No decided PTO requests in history yet.'}
                      </td>
                    </tr>
                  ) : (
                    (reqViewMode === 'Pending' ? pendingRequests : historyRequests).map(req => {
                      const emp = usersById[req.userId];
                      const pType = ptoTypes.find(t => t.id === req.ptoTypeId);
                      const balObj = (balancesByUser[req.userId] || []).find(
                        b => b.ptoTypeId === req.ptoTypeId
                      );
                      const balVal = balObj ? balObj.balance : 0;

                      return (
                        <tr key={req.id}>
                          <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                            {emp?.fullName || req.userId}
                          </td>
                          <td className="py-3 px-4">
                            <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: pType?.color || '#4F46E5' }}
                              />
                              {req.ptoTypeName}
                            </span>
                          </td>
                          <td className="py-3 px-4 tabular-nums text-slate-700 dark:text-slate-200">
                            {req.startDate === req.endDate
                              ? formatDateDisplay(req.startDate, company.dateFormat)
                              : `${formatDateDisplay(req.startDate, company.dateFormat)} – ${formatDateDisplay(req.endDate, company.dateFormat)}`}
                          </td>
                          <td className="py-3 px-4 text-right font-bold tabular-nums text-slate-900 dark:text-white">
                            {req.totalHours.toFixed(2)}h
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-semibold tabular-nums ${
                              balVal < req.totalHours && reqViewMode === 'Pending'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {balVal.toFixed(2)}h
                          </td>
                          <td className="py-3 px-4 text-slate-600 dark:text-slate-300 max-w-[200px] truncate">
                            {req.note || '—'}
                          </td>
                          <td className="py-3 px-4 text-right">
                            {reqViewMode === 'Pending' ? (
                              canDecide ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleDecision(req, 'Approve')}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDecision(req, 'Deny')}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-semibold"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                    Deny
                                  </button>
                                </div>
                              ) : (
                                <span className="text-slate-400">Awaiting Manager</span>
                              )
                            ) : (
                              <div className="text-right">
                                <div
                                  className={`font-bold ${
                                    req.status === 'Approved'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {req.status}
                                  {req.adminNegativeOverride ? ' (Admin Override)' : ''}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  by {req.decidedByName || 'Manager'} •{' '}
                                  {req.decidedAt
                                    ? new Date(req.decidedAt).toLocaleDateString()
                                    : ''}
                                </div>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: PTO BALANCES (CARRYOVER + ACCRUED − USED = BALANCE)            */}
      {/* ===================================================================== */}
      {subTab === 'Balances' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="w-56">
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
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Formula: <strong>Carryover + Accrued − Used = Balance</strong>
            </span>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60">
                    <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300">
                      Employee
                    </th>
                    <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300">
                      PTO Type
                    </th>
                    <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300">
                      Accrual Frequency
                    </th>
                    <th className="py-3 px-4 font-semibold text-right text-slate-600 dark:text-slate-300">
                      Carryover
                    </th>
                    <th className="py-3 px-4 font-semibold text-right text-slate-600 dark:text-slate-300">
                      Accrued
                    </th>
                    <th className="py-3 px-4 font-semibold text-right text-slate-600 dark:text-slate-300">
                      Used
                    </th>
                    <th className="py-3 px-4 font-semibold text-right text-slate-700 dark:text-slate-200">
                      Balance
                    </th>
                    {isAdmin && (
                      <th className="py-3 px-4 font-semibold text-right text-slate-600 dark:text-slate-300">
                        Adjust
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {activeUsers.flatMap(emp =>
                    (balancesByUser[emp.id] || []).map((b, idx) => {
                      const carryRec = carryovers.find(
                        c => c.userId === emp.id && c.ptoTypeId === b.ptoTypeId
                      );
                      return (
                        <tr key={`${emp.id}_${b.ptoTypeId}`}>
                          <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-white">
                            {idx === 0 ? (
                              <div>
                                <div className="font-semibold">{emp.fullName}</div>
                                <div className="text-[11px] text-slate-400">
                                  {deptById[emp.departmentId]?.name || 'Unassigned'}
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-400 text-[11px]">{emp.fullName}</span>
                            )}
                          </td>
                          <td className="py-2.5 px-4">
                            <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                              <span
                                className="w-2.5 h-2.5 rounded-full"
                                style={{ backgroundColor: b.color }}
                              />
                              {b.ptoTypeName}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                            {b.frequency}
                            {b.includeInOvertimeCalc ? ' • Counts in OT' : ''}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-200">
                            {b.carryover.toFixed(2)}h
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-200">
                            +{b.accrued.toFixed(2)}h
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-200">
                            −{b.used.toFixed(2)}h
                          </td>
                          <td
                            className={`py-2.5 px-4 text-right font-bold tabular-nums ${
                              b.balance < 0
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {b.balance.toFixed(2)}h
                          </td>
                          {isAdmin && (
                            <td className="py-2.5 px-4 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  setCarryModal({
                                    userId: emp.id,
                                    ptoTypeId: b.ptoTypeId,
                                    carryoverHours: String(b.carryover),
                                    manualAwardHours: String(
                                      carryRec?.manualAwardHours ?? b.accrued
                                    ),
                                    isManualFreq: b.frequency === 'Manually Entered',
                                  })
                                }
                                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium"
                              >
                                Carryover
                              </button>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: PTO ACCRUALS (8 FREQUENCIES + OVERTIME INCLUSION)              */}
      {/* ===================================================================== */}
      {subTab === 'Accruals' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              User-specific rules override Department default rules. Supports all 8 accrual frequencies.
            </p>
            {isAdmin && (
              <button
                type="button"
                onClick={openNewAccrualModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
              >
                <Plus className="w-4 h-4" />
                Add Accrual Rule
              </button>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60">
                    <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300">
                      PTO Type
                    </th>
                    <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300">
                      Applies To
                    </th>
                    <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300">
                      Frequency
                    </th>
                    <th className="py-3 px-4 font-semibold text-right text-slate-600 dark:text-slate-300">
                      Award Amount
                    </th>
                    <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300">
                      Included in Overtime Calc
                    </th>
                    {isAdmin && (
                      <th className="py-3 px-4 font-semibold text-right text-slate-600 dark:text-slate-300">
                        Actions
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {accrualRules.map(rule => {
                    const pType = ptoTypes.find(t => t.id === rule.ptoTypeId);
                    const targetLabel =
                      rule.scopeType === 'User'
                        ? `User: ${usersById[rule.userId || '']?.fullName || rule.userId}`
                        : `Department: ${deptById[rule.departmentId || '']?.name || rule.departmentId}`;

                    return (
                      <tr key={rule.id}>
                        <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                          <span className="inline-flex items-center gap-2">
                            <span
                              className="w-2.5 h-2.5 rounded-full"
                              style={{ backgroundColor: pType?.color || '#4F46E5' }}
                            />
                            {pType?.name || 'PTO'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-700 dark:text-slate-200">
                          {targetLabel}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-800 dark:text-slate-200">
                          {rule.frequency}
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums text-slate-900 dark:text-white font-semibold">
                          {rule.frequency === 'No Award'
                            ? '0.00 hrs'
                            : rule.frequency === 'Based On Hours Worked'
                            ? `${rule.awardAmount} hrs / hr worked`
                            : rule.frequency === 'Based On Overtime Hours'
                            ? `${rule.awardAmount} hrs / OT hr`
                            : `${rule.awardAmount.toFixed(2)} hrs`}
                        </td>
                        <td className="py-3 px-4 text-slate-700 dark:text-slate-200">
                          {rule.includeInOvertimeCalc ? 'Yes (counts toward OT)' : 'No'}
                        </td>
                        {isAdmin && (
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditAccrualModal(rule)}
                                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  deletePtoAccrualRule(company.id, rule.id);
                                  bump();
                                }}
                                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        )}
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
      {/* TAB 4: PTO NAMES (ADMIN ONLY — PART D1)                               */}
      {/* ===================================================================== */}
      {subTab === 'Names' && isAdmin && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Seeded with Comp Time, Holiday, Personal, Sick, and Vacation. Used across PTO Requests and Add Absence.
            </p>
            <button
              type="button"
              onClick={openNewTypeModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
            >
              <Plus className="w-4 h-4" />
              Add PTO Type
            </button>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60">
                  <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300">
                    Colour &amp; PTO Name
                  </th>
                  <th className="py-3 px-4 font-semibold text-slate-600 dark:text-slate-300">
                    Default Pay Status
                  </th>
                  <th className="py-3 px-4 font-semibold text-right text-slate-600 dark:text-slate-300">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {ptoTypes.map(t => (
                  <tr key={t.id}>
                    <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                      <span className="inline-flex items-center gap-2.5">
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-black/10"
                          style={{ backgroundColor: t.color }}
                        />
                        {t.name}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-200">
                      {t.paidDefault ? 'Paid' : 'Unpaid'}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditTypeModal(t)}
                          className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const res = deletePtoType(company.id, t.id);
                            if ('error' in res) {
                              setBanner({ type: 'err', text: res.error });
                              return;
                            }
                            setBanner({ type: 'ok', text: `Removed PTO type "${t.name}".` });
                            bump();
                          }}
                          className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: ADMIN NEGATIVE-BALANCE OVERRIDE CONFIRMATION                   */}
      {/* ===================================================================== */}
      {overrideTargetReq && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 rounded-2xl max-w-md w-full p-6 shadow-xl space-y-4 text-xs">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Negative PTO Balance — Admin Override Required
                </h3>
                <p className="text-slate-600 dark:text-slate-300 mt-1">
                  Approving{' '}
                  <strong>
                    {overrideTargetReq.totalHours.toFixed(2)} hrs of{' '}
                    {overrideTargetReq.ptoTypeName}
                  </strong>{' '}
                  for{' '}
                  <strong>{usersById[overrideTargetReq.userId]?.fullName}</strong> exceeds
                  their available balance. Balances never go negative unless an Admin explicitly records an override on the record.
                </p>
              </div>
            </div>

            <label className="flex items-center gap-2.5 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 font-semibold text-amber-900 dark:text-amber-200 cursor-pointer">
              <input
                type="checkbox"
                checked={overrideConfirmChecked}
                onChange={e => setOverrideConfirmChecked(e.target.checked)}
                className="rounded border-amber-400 text-amber-600"
              />
              <span>Admin Override: Allow negative PTO balance and record override</span>
            </label>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setOverrideTargetReq(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!overrideConfirmChecked}
                onClick={() => handleDecision(overrideTargetReq, 'Approve', true)}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white font-semibold"
              >
                Approve with Override
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: EDIT CARRYOVER / MANUAL AWARD                                  */}
      {/* ===================================================================== */}
      {carryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-sm w-full p-6 shadow-xl text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3 mb-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Update PTO Carryover
              </h3>
              <button type="button" onClick={() => setCarryModal(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>

            <form onSubmit={handleSaveCarryModal} className="space-y-4">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Carryover Hours
                </label>
                <input
                  type="number"
                  step="0.25"
                  value={carryModal.carryoverHours}
                  onChange={e =>
                    setCarryModal(m => (m ? { ...m, carryoverHours: e.target.value } : m))
                  }
                  className={inputClass}
                />
              </div>

              {carryModal.isManualFreq && (
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Manually Entered Accrued Hours
                  </label>
                  <input
                    type="number"
                    step="0.25"
                    value={carryModal.manualAwardHours}
                    onChange={e =>
                      setCarryModal(m =>
                        m ? { ...m, manualAwardHours: e.target.value } : m
                      )
                    }
                    className={inputClass}
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCarryModal(null)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
                >
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: ADD / EDIT ACCRUAL RULE                                        */}
      {/* ===================================================================== */}
      {accrualModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-xl text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3 mb-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {editingAccrual ? 'Edit PTO Accrual Rule' : 'Add PTO Accrual Rule'}
              </h3>
              <button type="button" onClick={() => setAccrualModalOpen(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>

            <form onSubmit={handleSaveAccrual} className="space-y-4">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  PTO Type
                </label>
                <select
                  value={accForm.ptoTypeId}
                  onChange={e => setAccForm(f => ({ ...f, ptoTypeId: e.target.value }))}
                  className={inputClass}
                >
                  {ptoTypes.map(t => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-4">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    checked={accForm.scopeType === 'Department'}
                    onChange={() => setAccForm(f => ({ ...f, scopeType: 'Department' }))}
                  />
                  <span>Department Default</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    checked={accForm.scopeType === 'User'}
                    onChange={() => setAccForm(f => ({ ...f, scopeType: 'User' }))}
                  />
                  <span>Per User</span>
                </label>
              </div>

              {accForm.scopeType === 'Department' ? (
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Department
                  </label>
                  <select
                    value={accForm.departmentId || ''}
                    onChange={e => setAccForm(f => ({ ...f, departmentId: e.target.value }))}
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
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Employee
                  </label>
                  <select
                    value={accForm.userId || ''}
                    onChange={e => setAccForm(f => ({ ...f, userId: e.target.value }))}
                    className={inputClass}
                  >
                    {users
                      .filter(u => !u.archived)
                      .map(u => (
                        <option key={u.id} value={u.id}>
                          {u.fullName}
                        </option>
                      ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Accrual Frequency
                </label>
                <select
                  value={accForm.frequency}
                  onChange={e =>
                    setAccForm(f => ({
                      ...f,
                      frequency: e.target.value as PtoAccrualFrequency,
                    }))
                  }
                  className={inputClass}
                >
                  {ALL_FREQUENCIES.map(freq => (
                    <option key={freq} value={freq}>
                      {freq}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {accForm.frequency === 'Based On Hours Worked'
                    ? 'Award Hours per 1 Hour Worked (e.g. 0.05 = 2h per 40h)'
                    : accForm.frequency === 'Based On Overtime Hours'
                    ? 'Award Hours per 1 Overtime Hour Worked'
                    : 'Award Amount (Hours)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  disabled={accForm.frequency === 'No Award'}
                  value={accForm.awardAmount}
                  onChange={e =>
                    setAccForm(f => ({ ...f, awardAmount: Number(e.target.value) || 0 }))
                  }
                  className={inputClass}
                />
              </div>

              <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={accForm.includeInOvertimeCalc}
                  onChange={e =>
                    setAccForm(f => ({ ...f, includeInOvertimeCalc: e.target.checked }))
                  }
                  className="rounded border-slate-300 text-indigo-600"
                />
                <span>Included in overtime calculation</span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAccrualModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
                >
                  Save Rule
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL: ADD / EDIT PTO TYPE (ADMIN ONLY)                               */}
      {/* ===================================================================== */}
      {typeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-sm w-full p-6 shadow-xl text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3 mb-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {editingType ? `Edit PTO Type — ${editingType.name}` : 'Add PTO Type'}
              </h3>
              <button type="button" onClick={() => setTypeModalOpen(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>

            <form onSubmit={handleSaveType} className="space-y-4">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  PTO Name *
                </label>
                <input
                  type="text"
                  required
                  value={typeName}
                  onChange={e => setTypeName(e.target.value)}
                  placeholder="e.g. Bereavement"
                  className={inputClass}
                />
              </div>

              <div className="flex items-center justify-between">
                <label className="font-semibold text-slate-700 dark:text-slate-300">
                  Badge Colour
                </label>
                <input
                  type="color"
                  value={typeColor}
                  onChange={e => setTypeColor(e.target.value)}
                  className="w-12 h-8 rounded cursor-pointer border border-slate-200 dark:border-slate-700"
                />
              </div>

              <label className="flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={typePaid}
                  onChange={e => setTypePaid(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                <span>Paid by default</span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTypeModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
                >
                  Save PTO Type
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
