import React, { useState, useMemo, useEffect } from 'react';
import {
  Plus,
  Copy,
  Edit2,
  Archive,
  ArchiveRestore,
  Trash2,
  Printer,
  Search,
  Upload,
  Users,
  X,
  CheckCircle2,
  AlertCircle,
  Mail,
  Link2,
  UserPlus,
  Loader2,
  KeyRound,
  Ban,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  AppUser,
  Company,
  Department,
  Role,
  UserAutoLunchMode,
  UserCustomFields,
  UserPermissions,
  UserStatus,
} from '../../types/timeclock';
import {
  assignUsersToDepartment,
  bulkUpdateUsers,
  deleteDepartment,
  deleteUser,
  getAdminPermissions,
  getDefaultPermissionsForRole,
  getLastCreatedOrEditedUser,
  getOvertimeRules,
  getTodayISO,
  getUserPtoBalances,
  importDepartmentsFromRows,
  isCloudRuntimeActive,
  removeUserFromDepartment,
  saveDepartment,
  saveUser,
  setDepartmentManagers,
  setDepartmentTrackHours,
  setUsersArchived,
} from '../../services/dataStore';
import {
  adminHardDeleteOrAnonymizeUser,
  type CloudAuthState,
  getCloudAuthState,
  inviteCompanyUser,
  revokeCompanyInvite,
  sendPasswordReset,
  subscribeCloudAuthState,
} from '../../services/cloudStore';
import { formatHours } from '../../services/calculations';

const TIMEZONES = [
  'Company default',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Phoenix',
  'America/Anchorage',
  'Pacific/Honolulu',
  'America/Toronto',
  'Europe/London',
  'UTC',
];

const PERMISSION_LABELS: Array<{ key: keyof UserPermissions; label: string }> = [
  { key: 'allowEditOwnTime', label: 'Allow edit own time' },
  { key: 'allowComments', label: 'Allow comments on records' },
  { key: 'allowApproveRecords', label: 'Allow approve time records (Manager use)' },
  { key: 'allowViewReports', label: 'Allow view reports' },
  { key: 'viewOwnPayRate', label: 'View own pay rate & gross pay calculation' },
  { key: 'allowAddEntryRequest', label: 'Allow add entry request' },
  { key: 'allowAddAbsenceRequest', label: 'Allow add absence request' },
  { key: 'allowSeeWhoIsIn', label: 'Allow see Who Is In (Dashboard board)' },
  { key: 'accessCompanySettings', label: 'Access Company Settings (Admin use)' },
  { key: 'accessUsers', label: 'Access Users (Admin use)' },
  { key: 'accessNotifications', label: 'Access Notifications settings' },
];

const inputClass =
  'w-full min-h-[40px] px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 transition-colors';

// ============================================================================
// PART D4: USERS VIEW
// ============================================================================

interface UsersViewProps {
  company: Company;
  currentUser: AppUser;
  allUsers: AppUser[];
  departments: Department[];
  initialSearch?: string;
  onRefresh: () => void;
}

export function UsersView({
  company,
  currentUser,
  allUsers,
  departments,
  initialSearch = '',
  onRefresh,
}: UsersViewProps) {
  const [showArchived, setShowArchived] = useState(false);
  const [searchTerm, setSearchTerm] = useState(initialSearch);
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [cloudState, setCloudState] = useState<CloudAuthState>(() => getCloudAuthState());
  const isCloud = isCloudRuntimeActive();

  useEffect(() => {
    return subscribeCloudAuthState(setCloudState);
  }, []);

  const pendingInvites = useMemo(
    () => cloudState.invitations.filter(i => i.status === 'pending'),
    [cloudState.invitations]
  );

  // Cloud Invite Link banner & modal state
  const [latestInviteLink, setLatestInviteLink] = useState<{ email: string; url: string } | null>(null);
  const [submittingUserForm, setSubmittingUserForm] = useState(false);
  const [sendingResetForId, setSendingResetForId] = useState<string | null>(null);

  // Cloud Hard-Delete / Anonymize confirmation modal state
  const [deleteTargetUser, setDeleteTargetUser] = useState<AppUser | null>(null);
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  // Add / Edit User Modal state
  const [showUserModal, setShowUserModal] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | undefined>(undefined);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [employeeNumber, setEmployeeNumber] = useState('');
  const [email, setEmail] = useState('');
  const [mobilePhone, setMobilePhone] = useState('');
  const [departmentId, setDepartmentId] = useState(departments[0]?.id || '');
  const [role, setRole] = useState<Role>('Employee');
  const [status, setStatus] = useState<UserStatus>('Active');
  const [hireDate, setHireDate] = useState(getTodayISO());
  const [employmentType, setEmploymentType] = useState<'Full Time' | 'Part Time'>('Full Time');
  const [rateType, setRateType] = useState<'Hourly' | 'Salary'>('Hourly');
  const [payRate, setPayRate] = useState('20.00');
  const [timezone, setTimezone] = useState('Company default');
  const [autoLunchMode, setAutoLunchMode] = useState<UserAutoLunchMode>('Use company setting');
  const [autoLunchMinutes, setAutoLunchMinutes] = useState('30');
  const [autoLunchAfterHours, setAutoLunchAfterHours] = useState('6');
  const [permissions, setPermissions] = useState<UserPermissions>(() =>
    getDefaultPermissionsForRole('Employee')
  );
  // Phase 2 User fields: Overtime Rule, Self Notifications, Custom Fields A1–A5
  const [overtimeRuleEnabled, setOvertimeRuleEnabled] = useState(true);
  const [overtimeRuleId, setOvertimeRuleId] = useState('');
  const [employeeSelfNotifications, setEmployeeSelfNotifications] = useState(true);
  const [customFields, setCustomFields] = useState<UserCustomFields>({
    A1: '',
    A2: '',
    A3: '',
    A4: '',
    A5: '',
  });
  const [formError, setFormError] = useState('');

  const overtimeRules = useMemo(() => getOvertimeRules(company.id), [company.id, showUserModal]);
  const editingUserPtoBalances = useMemo(
    () => (editingUserId ? getUserPtoBalances(company.id, editingUserId) : []),
    [company.id, editingUserId, showUserModal]
  );
  const activeCustomFieldKeys = useMemo(() => {
    const keys: Array<keyof UserCustomFields> = ['A1', 'A2', 'A3', 'A4', 'A5'];
    return keys.filter(k => Boolean(company.customFieldLabels?.[k]?.trim()));
  }, [company.customFieldLabels]);

  // Bulk Edit Modal state
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkDeptId, setBulkDeptId] = useState('');
  const [bulkRole, setBulkRole] = useState<'' | Role>('');
  const [bulkStatus, setBulkStatus] = useState<'' | UserStatus>('');

  const deptMap = useMemo(() => {
    const map: Record<string, string> = {};
    departments.forEach(d => {
      map[d.id] = d.name;
    });
    return map;
  }, [departments]);

  const filteredUsers = useMemo(() => {
    return allUsers.filter(u => {
      if (!showArchived && u.archived) return false;
      if (deptFilter !== 'ALL' && u.departmentId !== deptFilter) return false;
      if (searchTerm.trim()) {
        const t = searchTerm.trim().toLowerCase();
        const matchName = u.fullName.toLowerCase().includes(t);
        const matchUser = u.username.toLowerCase().includes(t);
        const matchNo = (u.employeeNumber || '').toLowerCase().includes(t);
        if (!matchName && !matchUser && !matchNo) return false;
      }
      return true;
    });
  }, [allUsers, showArchived, deptFilter, searchTerm]);

  const openAddUser = () => {
    setEditingUserId(undefined);
    setFirstName('');
    setLastName('');
    setUsername('');
    setPassword('');
    setEmployeeNumber(`EMP-00${allUsers.length + 1}`);
    setEmail('');
    setMobilePhone('');
    setDepartmentId(departments[0]?.id || '');
    setRole('Employee');
    setStatus('Active');
    setHireDate(getTodayISO());
    setEmploymentType('Full Time');
    setRateType('Hourly');
    setPayRate('24.00');
    setTimezone('Company default');
    setAutoLunchMode('Use company setting');
    setAutoLunchMinutes('30');
    setAutoLunchAfterHours('6');
    setPermissions(getDefaultPermissionsForRole('Employee'));
    setOvertimeRuleEnabled(true);
    setOvertimeRuleId('');
    setEmployeeSelfNotifications(true);
    setCustomFields({ A1: '', A2: '', A3: '', A4: '', A5: '' });
    setFormError('');
    setShowUserModal(true);
  };

  const openCopyFromUser = (source: AppUser) => {
    setEditingUserId(undefined);
    setFirstName('');
    setLastName('');
    setUsername('');
    setPassword('');
    setEmployeeNumber(`EMP-00${allUsers.length + 1}`);
    setEmail('');
    setMobilePhone('');
    setDepartmentId(source.departmentId);
    setRole(currentUser.role === 'Manager' && source.role === 'Admin' ? 'Employee' : source.role);
    setStatus(source.status);
    setHireDate(getTodayISO());
    setEmploymentType(source.employmentType);
    setRateType(source.rateType);
    setPayRate(String(source.payRate));
    setTimezone(source.timezone);
    setAutoLunchMode(source.autoLunchMode);
    setAutoLunchMinutes(String(source.autoLunchMinutes));
    setAutoLunchAfterHours(String(source.autoLunchAfterHours));
    setPermissions({ ...source.permissions });
    setOvertimeRuleEnabled(source.overtimeRuleEnabled !== false);
    setOvertimeRuleId(source.overtimeRuleId || '');
    setEmployeeSelfNotifications(source.employeeSelfNotifications !== false);
    setCustomFields({
      A1: source.customFields?.A1 || '',
      A2: source.customFields?.A2 || '',
      A3: source.customFields?.A3 || '',
      A4: source.customFields?.A4 || '',
      A5: source.customFields?.A5 || '',
    });
    setFormError('');
    setShowUserModal(true);
  };

  const handleCopyLastUser = () => {
    const last = getLastCreatedOrEditedUser(company.id);
    if (last) {
      openCopyFromUser(last);
    } else {
      openAddUser();
    }
  };

  const openEditUser = (u: AppUser) => {
    setEditingUserId(u.id);
    setFirstName(u.firstName);
    setLastName(u.lastName);
    setUsername(u.username);
    setPassword('');
    setEmployeeNumber(u.employeeNumber);
    setEmail(u.email);
    setMobilePhone(u.mobilePhone);
    setDepartmentId(u.departmentId);
    setRole(u.role);
    setStatus(u.status);
    setHireDate(u.hireDate);
    setEmploymentType(u.employmentType);
    setRateType(u.rateType);
    setPayRate(String(u.payRate));
    setTimezone(u.timezone);
    setAutoLunchMode(u.autoLunchMode);
    setAutoLunchMinutes(String(u.autoLunchMinutes));
    setAutoLunchAfterHours(String(u.autoLunchAfterHours));
    setPermissions(u.role === 'Admin' ? getAdminPermissions() : { ...u.permissions });
    setOvertimeRuleEnabled(u.overtimeRuleEnabled !== false);
    setOvertimeRuleId(u.overtimeRuleId || '');
    setEmployeeSelfNotifications(u.employeeSelfNotifications !== false);
    setCustomFields({
      A1: u.customFields?.A1 || '',
      A2: u.customFields?.A2 || '',
      A3: u.customFields?.A3 || '',
      A4: u.customFields?.A4 || '',
      A5: u.customFields?.A5 || '',
    });
    setFormError('');
    setShowUserModal(true);
  };

  const handleSaveUserForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingUserForm) return;
    setFormError('');

    if (currentUser.role === 'Manager' && role === 'Admin') {
      setFormError('Managers cannot assign the Admin role.');
      return;
    }

    // Cloud Mode: creating a new user sends an invitation (zero plaintext passwords)
    if (isCloud && !editingUserId) {
      if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        setFormError('A valid email address is required to invite a team member.');
        return;
      }
      setSubmittingUserForm(true);
      try {
        const res = await inviteCompanyUser({
          company,
          actor: currentUser,
          firstName,
          lastName,
          email,
          username: username.trim() || email.trim().split('@')[0],
          employeeNumber,
          mobilePhone,
          departmentId,
          role,
          employmentType,
          rateType,
          payRate: parseFloat(payRate) || 0,
          permissions: role === 'Admin' ? getAdminPermissions() : permissions,
        });
        if ('error' in res) {
          setFormError(res.error);
          return;
        }
        setShowUserModal(false);
        setLatestInviteLink({ email: res.invite.email, url: res.inviteLink });
        setBanner({
          type: 'success',
          text: `Invitation created for ${res.invite.fullName} (${res.invite.email}). Share the activation link below so they can set their own password.`,
        });
        onRefresh();
      } finally {
        setSubmittingUserForm(false);
      }
      return;
    }

    const res = saveUser(
      company.id,
      {
        firstName,
        lastName,
        username: username.trim() || email.trim().split('@')[0] || 'user',
        employeeNumber,
        email,
        mobilePhone,
        departmentId,
        role,
        status,
        hireDate,
        employmentType,
        rateType,
        payRate: parseFloat(payRate) || 0,
        timezone,
        autoLunchMode,
        autoLunchMinutes: parseFloat(autoLunchMinutes) || 30,
        autoLunchAfterHours: parseFloat(autoLunchAfterHours) || 6,
        permissions: role === 'Admin' ? getAdminPermissions() : permissions,
        overtimeRuleEnabled,
        overtimeRuleId: overtimeRuleId || undefined,
        employeeSelfNotifications,
        customFields,
      },
      editingUserId
    );

    if ('error' in res) {
      setFormError(res.error);
      return;
    }

    setShowUserModal(false);
    onRefresh();
    setBanner({
      type: 'success',
      text: editingUserId
        ? `Updated user ${res.user.fullName}.`
        : `Created user ${res.user.fullName} (${res.user.username}).`,
    });
  };

  const handleBulkSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedUserIds.length === 0) return;
    if (currentUser.role === 'Manager' && bulkRole === 'Admin') {
      setBanner({ type: 'error', text: 'Managers cannot promote users to Admin.' });
      return;
    }
    bulkUpdateUsers(company.id, selectedUserIds, {
      departmentId: bulkDeptId || undefined,
      role: bulkRole || undefined,
      status: bulkStatus || undefined,
    });
    setShowBulkModal(false);
    setSelectedUserIds([]);
    onRefresh();
    setBanner({
      type: 'success',
      text: `Bulk updated ${selectedUserIds.length} user(s).`,
    });
  };

  const handleArchiveSelected = () => {
    if (selectedUserIds.length === 0) return;
    setUsersArchived(company.id, selectedUserIds, true);
    setSelectedUserIds([]);
    onRefresh();
    setBanner({
      type: 'success',
      text: `Archived ${selectedUserIds.length} user(s).`,
    });
  };

  const handleSendPasswordResetForUser = async (u: AppUser) => {
    if (!u.email) {
      setBanner({ type: 'error', text: `${u.fullName} does not have an email address on file.` });
      return;
    }
    setSendingResetForId(u.id);
    try {
      const res = await sendPasswordReset(u.email);
      if ('error' in res) {
        setBanner({ type: 'error', text: res.error });
      } else {
        setBanner({ type: 'success', text: `Password reset email requested for ${u.email}.` });
      }
    } finally {
      setSendingResetForId(null);
    }
  };

  const handleCopyInviteLink = async (inviteId: string, inviteEmail: string) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://clock.webnow.company';
    const link = `${origin}/auth?invite=${encodeURIComponent(inviteId)}&company=${encodeURIComponent(
      company.id
    )}&email=${encodeURIComponent(inviteEmail)}`;
    try {
      await navigator.clipboard.writeText(link);
      setBanner({ type: 'success', text: `Activation link copied for ${inviteEmail}.` });
    } catch {
      setLatestInviteLink({ email: inviteEmail, url: link });
    }
  };

  const handleRevokeInvite = async (inviteId: string, inviteEmail: string) => {
    const res = await revokeCompanyInvite(company.id, currentUser, inviteId);
    if ('error' in res) {
      setBanner({ type: 'error', text: res.error });
    } else {
      setBanner({ type: 'success', text: `Revoked pending invitation for ${inviteEmail}.` });
      onRefresh();
    }
  };

  const handleDeleteUserClick = (u: AppUser) => {
    if (isCloud) {
      setDeleteTargetUser(u);
      setDeleteConfirmInput('');
      setDeleteError('');
      return;
    }
    const res = deleteUser(company.id, u.id);
    if ('error' in res) {
      setBanner({ type: 'error', text: res.error });
      return;
    }
    onRefresh();
    setBanner({ type: 'success', text: `Deleted user ${u.fullName}.` });
  };

  const handleConfirmCloudDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTargetUser || deleteSubmitting) return;
    setDeleteError('');
    const typed = deleteConfirmInput.trim();
    const matchesEmail =
      Boolean(deleteTargetUser.email) &&
      typed.toLowerCase() === deleteTargetUser.email.trim().toLowerCase();
    if (!matchesEmail && typed.toUpperCase() !== 'DELETE') {
      setDeleteError(
        deleteTargetUser.email
          ? `Type "${deleteTargetUser.email}" or DELETE to confirm permanent removal.`
          : 'Type DELETE to confirm permanent removal.'
      );
      return;
    }

    setDeleteSubmitting(true);
    try {
      const res = await adminHardDeleteOrAnonymizeUser({
        company,
        actor: currentUser,
        targetUser: deleteTargetUser,
      });
      if ('error' in res) {
        setDeleteError(res.error);
        return;
      }
      setDeleteTargetUser(null);
      onRefresh();
      setBanner({
        type: 'success',
        text:
          res.mode === 'anonymized'
            ? `Removed ${deleteTargetUser.fullName}. Profile anonymized to preserve ${res.retainedEntriesCount}+ payroll/time record(s), and workspace access was immediately revoked.`
            : `Permanently removed ${deleteTargetUser.fullName} from workspace.`,
      });
    } finally {
      setDeleteSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openAddUser}
              className="min-h-[40px] px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              {isCloud ? <UserPlus className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{isCloud ? 'Invite User' : 'Add User'}</span>
            </button>
            <button
              type="button"
              onClick={handleCopyLastUser}
              className="min-h-[40px] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy Last User</span>
            </button>
            <button
              type="button"
              disabled={selectedUserIds.length === 0}
              onClick={() => {
                setBulkDeptId('');
                setBulkRole('');
                setBulkStatus('');
                setShowBulkModal(true);
              }}
              className="min-h-[40px] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              Bulk Edit ({selectedUserIds.length})
            </button>
            <button
              type="button"
              disabled={selectedUserIds.length === 0}
              onClick={handleArchiveSelected}
              className="min-h-[40px] px-3.5 py-2 text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-950/70 rounded-xl disabled:opacity-40 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>Archive Selected</span>
            </button>
            <label className="min-h-[40px] inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl cursor-pointer whitespace-nowrap shrink-0">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={e => setShowArchived(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-slate-900 dark:accent-indigo-500"
              />
              <span>Show Archived</span>
            </label>
          </div>

          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[40px] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print list</span>
          </button>
        </div>

        {/* Search & Department filter */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
          <div className="sm:col-span-2 relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="Search Name, Username, or Employee No..."
              className={`${inputClass} pl-9`}
            />
          </div>
          <div>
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
      </div>

      {banner && (
        <div
          role="alert"
          className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 ${
            banner.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300'
          }`}
        >
          <span className="flex items-center gap-2">
            {banner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
            )}
            {banner.text}
          </span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Shareable Activation Link Box after inviting a user */}
      {latestInviteLink && (
        <div className="p-4 rounded-2xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900 space-y-2 print:hidden">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-indigo-900 dark:text-indigo-200">
              <Link2 className="w-4 h-4" />
              <span>Activation Link for {latestInviteLink.email}</span>
            </div>
            <button
              type="button"
              onClick={() => setLatestInviteLink(null)}
              className="p-1 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 rounded-lg"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={latestInviteLink.url}
              className="flex-1 min-h-[38px] px-3 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-indigo-200 dark:border-indigo-800 rounded-xl text-slate-700 dark:text-slate-200"
            />
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(latestInviteLink.url);
                  setBanner({ type: 'success', text: `Copied activation link for ${latestInviteLink.email}.` });
                } catch {}
              }}
              className="min-h-[38px] px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl whitespace-nowrap"
            >
              Copy Link
            </button>
          </div>
        </div>
      )}

      {/* Pending Invitations Panel (Cloud Mode) */}
      {isCloud && pendingInvites.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-indigo-200/80 dark:border-indigo-900/70 rounded-2xl p-4 space-y-3 print:hidden">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-extrabold text-indigo-700 dark:text-indigo-300">
              <Mail className="w-4 h-4" />
              <span>Pending Invitations ({pendingInvites.length})</span>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Invited users set their own private password when accepting.
            </span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {pendingInvites.map(inv => (
              <div
                key={inv.id}
                className="py-2.5 flex items-center justify-between gap-3 flex-wrap text-xs"
              >
                <div>
                  <span className="font-bold text-slate-900 dark:text-white">{inv.fullName}</span>
                  <span className="mx-1.5 text-slate-400">·</span>
                  <span className="font-mono text-slate-600 dark:text-slate-300">{inv.email}</span>
                  <span className="mx-1.5 text-slate-400">·</span>
                  <span className="text-indigo-600 dark:text-indigo-400 font-semibold">{inv.role}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyInviteLink(inv.id, inv.email)}
                    className="px-2.5 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 font-semibold inline-flex items-center gap-1"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>Copy Invite Link</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRevokeInvite(inv.id, inv.email)}
                    className="px-2.5 py-1.5 rounded-lg bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/60 font-semibold inline-flex items-center gap-1"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    <span>Revoke</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Users Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs text-left">
          <thead className="bg-slate-50/80 dark:bg-slate-950/50 text-slate-600 dark:text-slate-400 font-semibold">
            <tr>
              <th className="px-4 py-3 w-10">
                <input
                  type="checkbox"
                  checked={
                    filteredUsers.length > 0 && selectedUserIds.length === filteredUsers.length
                  }
                  onChange={e => {
                    if (e.target.checked) {
                      setSelectedUserIds(filteredUsers.map(u => u.id));
                    } else {
                      setSelectedUserIds([]);
                    }
                  }}
                  className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-slate-900 dark:accent-indigo-500"
                />
              </th>
              <th className="px-3 py-3 w-12">#</th>
              <th className="px-3 py-3">Department</th>
              <th className="px-3 py-3">Full Name</th>
              <th className="px-3 py-3">Username</th>
              <th className="px-3 py-3">Employee No</th>
              <th className="px-3 py-3">Role</th>
              <th className="px-3 py-3">Status</th>
              <th className="px-4 py-3 text-right print:hidden">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {filteredUsers.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                  No users match the current search or department filter.
                </td>
              </tr>
            ) : (
              filteredUsers.map((u, idx) => (
                <tr
                  key={u.id}
                  className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <td className="px-4 py-2.5">
                    <input
                      type="checkbox"
                      checked={selectedUserIds.includes(u.id)}
                      onChange={e => {
                        if (e.target.checked) {
                          setSelectedUserIds(prev => [...prev, u.id]);
                        } else {
                          setSelectedUserIds(prev => prev.filter(id => id !== u.id));
                        }
                      }}
                      className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-slate-900 dark:accent-indigo-500"
                    />
                  </td>
                  <td className="px-3 py-2.5 font-mono tabular-nums text-slate-400 dark:text-slate-500">
                    {idx + 1}
                  </td>
                  <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300">
                    {deptMap[u.departmentId] || 'Unassigned'}
                  </td>
                  <td className="px-3 py-2.5 font-bold text-slate-900 dark:text-white">
                    <div>
                      {u.fullName}
                      {u.archived && (
                        <span className="ml-1.5 text-[11px] font-normal text-amber-600 dark:text-amber-400">
                          · Archived
                        </span>
                      )}
                      {u.accountStatus === 'invited' && (
                        <span className="ml-1.5 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                          · Invited
                        </span>
                      )}
                    </div>
                    {u.email && (
                      <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400 font-mono">
                        {u.email}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-slate-700 dark:text-slate-300">
                    {u.username}
                  </td>
                  <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    {u.employeeNumber || '—'}
                  </td>
                  <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300">{u.role}</td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`font-semibold ${
                        u.anonymized || u.accountStatus === 'removed'
                          ? 'text-slate-400 dark:text-slate-500'
                          : u.accountStatus === 'invited'
                          ? 'text-indigo-600 dark:text-indigo-400'
                          : u.archived
                          ? 'text-amber-600 dark:text-amber-400'
                          : u.status === 'Active'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {u.anonymized || u.accountStatus === 'removed'
                        ? 'Removed'
                        : u.accountStatus === 'invited'
                        ? 'Invited'
                        : u.archived
                        ? 'Archived'
                        : u.status === 'Active'
                        ? 'Active'
                        : 'Disabled'}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-right whitespace-nowrap print:hidden">
                    <div className="inline-flex items-center gap-1">
                      {!(currentUser.role === 'Manager' && u.role === 'Admin') && !u.anonymized && (
                        <button
                          type="button"
                          onClick={() => openEditUser(u)}
                          title="Edit User"
                          className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {isCloud && u.accountStatus === 'active' && u.email && !u.anonymized && (
                        <button
                          type="button"
                          disabled={sendingResetForId === u.id}
                          onClick={() => handleSendPasswordResetForUser(u)}
                          title="Send Password Reset Email"
                          className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 rounded-lg transition-colors"
                        >
                          {sendingResetForId === u.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <KeyRound className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openCopyFromUser(u)}
                        title={isCloud ? 'Invite Similar User' : 'Copy User'}
                        className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      {!u.anonymized && !(currentUser.role === 'Manager' && u.role === 'Admin') && (
                        u.archived ? (
                          <button
                            type="button"
                            onClick={() => {
                              setUsersArchived(company.id, [u.id], false);
                              onRefresh();
                              setBanner({ type: 'success', text: `Restored ${u.fullName}.` });
                            }}
                            title="Restore User"
                            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-lg transition-colors"
                          >
                            <ArchiveRestore className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setUsersArchived(company.id, [u.id], true);
                              onRefresh();
                              setBanner({ type: 'success', text: `Archived ${u.fullName}.` });
                            }}
                            title="Archive User"
                            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 rounded-lg transition-colors"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                        )
                      )}
                      {/* B1: Managers see the same console minus Users-delete */}
                      {currentUser.role === 'Admin' && u.id !== currentUser.id && !u.anonymized && (
                        <button
                          type="button"
                          onClick={() => handleDeleteUserClick(u)}
                          title="Permanently Delete / Anonymize User"
                          className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Add / Edit User Modal (D4 + Part E Permissions) */}
      {showUserModal && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center z-50 p-0 sm:p-4"
          onClick={() => setShowUserModal(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl max-w-2xl w-full p-5 sm:p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-5 max-h-[92vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}
          >
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto -mt-1 mb-2" />
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                {editingUserId ? 'Edit User' : isCloud ? 'Invite Team Member' : 'Add User'}
              </h3>
              <button
                type="button"
                onClick={() => setShowUserModal(false)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div
                role="alert"
                className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs font-semibold text-red-700 dark:text-red-300 rounded-xl"
              >
                {formError}
              </div>
            )}

            <form onSubmit={handleSaveUserForm} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    First Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={firstName}
                    onChange={e => setFirstName(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Last Name
                  </label>
                  <input
                    type="text"
                    value={lastName}
                    onChange={e => setLastName(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Username {!isCloud && <span className="text-red-600">*</span>}
                  </label>
                  <input
                    type="text"
                    required={!isCloud}
                    value={username}
                    onChange={e => setUsername(e.target.value)}
                    placeholder={isCloud ? 'Auto from email if blank' : 'e.g. jsmith'}
                    className={`${inputClass} font-mono`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Work Email {isCloud && <span className="text-red-600">*</span>}
                  </label>
                  <input
                    type="email"
                    required={isCloud}
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="member@company.com"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Employee Number
                  </label>
                  <input
                    type="text"
                    value={employeeNumber}
                    onChange={e => setEmployeeNumber(e.target.value)}
                    className={`${inputClass} font-mono`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Authentication
                  </label>
                  <div className="min-h-[40px] px-3 py-2 text-[11px] leading-snug rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                    {isCloud
                      ? editingUserId
                        ? 'Passwords managed in Firebase Auth. Use Reset Email action in table.'
                        : 'No password set here — user sets their own password via activation link.'
                      : 'Local Demo Sandbox profile (no cloud password stored).'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Mobile Phone
                  </label>
                  <input
                    type="text"
                    value={mobilePhone}
                    onChange={e => setMobilePhone(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Department
                  </label>
                  <select
                    value={departmentId}
                    onChange={e => setDepartmentId(e.target.value)}
                    className={inputClass}
                  >
                    <option value="">Unassigned</option>
                    {departments.map(d => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Role
                  </label>
                  <select
                    value={role}
                    onChange={e => {
                      const nextRole = e.target.value as Role;
                      setRole(nextRole);
                      setPermissions(getDefaultPermissionsForRole(nextRole));
                    }}
                    className={inputClass}
                  >
                    <option value="Employee">Employee</option>
                    <option value="Manager">Manager</option>
                    {currentUser.role === 'Admin' && <option value="Admin">Admin</option>}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Status
                  </label>
                  <select
                    value={status}
                    disabled={isCloud && !editingUserId}
                    onChange={e => setStatus(e.target.value as UserStatus)}
                    className={`${inputClass} disabled:opacity-60`}
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Disabled / Inactive</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Hire Date
                  </label>
                  <input
                    type="date"
                    value={hireDate}
                    onChange={e => setHireDate(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Full/Part Time
                  </label>
                  <select
                    value={employmentType}
                    onChange={e => setEmploymentType(e.target.value as 'Full Time' | 'Part Time')}
                    className={inputClass}
                  >
                    <option value="Full Time">Full Time</option>
                    <option value="Part Time">Part Time</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Rate Type
                  </label>
                  <select
                    value={rateType}
                    onChange={e => setRateType(e.target.value as 'Hourly' | 'Salary')}
                    className={inputClass}
                  >
                    <option value="Hourly">Hourly</option>
                    <option value="Salary">Salary</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Pay Rate ({company.currencySymbol})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={payRate}
                    onChange={e => setPayRate(e.target.value)}
                    className={`${inputClass} font-mono tabular-nums`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Timezone
                  </label>
                  <select
                    value={timezone}
                    onChange={e => setTimezone(e.target.value)}
                    className={inputClass}
                  >
                    {TIMEZONES.map(tz => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Auto Lunch Deduction
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={autoLunchMode}
                      onChange={e => setAutoLunchMode(e.target.value as UserAutoLunchMode)}
                      className="min-h-[40px] px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="Use company setting">Use company setting</option>
                      <option value="No">No</option>
                      <option value="Yes">Yes</option>
                    </select>
                    {autoLunchMode === 'Yes' && (
                      <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                        <input
                          type="number"
                          value={autoLunchMinutes}
                          onChange={e => setAutoLunchMinutes(e.target.value)}
                          className="w-16 min-h-[40px] px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 font-mono tabular-nums"
                        />
                        <span>mins after</span>
                        <input
                          type="number"
                          step="0.5"
                          value={autoLunchAfterHours}
                          onChange={e => setAutoLunchAfterHours(e.target.value)}
                          className="w-16 min-h-[40px] px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 font-mono tabular-nums"
                        />
                        <span>hrs</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Phase 2: Overtime Rule (Part C2) & Employee Self Notifications (Part F2) */}
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  Overtime Rule &amp; Self Notifications
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-950 p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800">
                  <div className="space-y-2">
                    <label className="flex items-center gap-2.5 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={overtimeRuleEnabled}
                        onChange={e => setOvertimeRuleEnabled(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-slate-900 dark:accent-indigo-500"
                      />
                      <span>Overtime Rule ON (apply OT/DT rules)</span>
                    </label>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                        Assigned Overtime Rule
                      </label>
                      <select
                        value={overtimeRuleId}
                        disabled={!overtimeRuleEnabled}
                        onChange={e => setOvertimeRuleId(e.target.value)}
                        className={`${inputClass} disabled:opacity-50`}
                      >
                        <option value="">Company Default Rule</option>
                        {overtimeRules.map(r => (
                          <option key={r.id} value={r.id}>
                            {r.name} ({r.type}, &gt;{r.thresholdHours}h @ {r.otRateMultiplier}×)
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-col justify-center">
                    <label className="flex items-start gap-2.5 text-xs text-slate-800 dark:text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={employeeSelfNotifications}
                        onChange={e => setEmployeeSelfNotifications(e.target.checked)}
                        className="w-4 h-4 mt-0.5 rounded border-slate-300 dark:border-slate-700 accent-slate-900 dark:accent-indigo-500"
                      />
                      <span>
                        <strong className="font-semibold block">Employee Self Notifications</strong>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Receive automated event notifications routed &ldquo;To Employee&rdquo;.
                        </span>
                      </span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Phase 2 Part G2: Custom Fields A1–A5 */}
              {activeCustomFieldKeys.length > 0 && (
                <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                  <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    Custom Fields
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {activeCustomFieldKeys.map(key => (
                      <div key={key}>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          {company.customFieldLabels?.[key]} ({key})
                        </label>
                        <input
                          type="text"
                          value={customFields[key] || ''}
                          onChange={e =>
                            setCustomFields(prev => ({
                              ...prev,
                              [key]: e.target.value,
                            }))
                          }
                          className={inputClass}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Phase 2 Part D3: PTO Balances on User Detail */}
              {editingUserId && editingUserPtoBalances.length > 0 && (
                <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      PTO Balances (Carryover + Accrued − Used = Balance)
                    </h4>
                  </div>
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto bg-slate-50/70 dark:bg-slate-950/60">
                    <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs font-mono tabular-nums">
                      <thead className="bg-slate-100/80 dark:bg-slate-900 text-slate-600 dark:text-slate-400 font-sans font-semibold">
                        <tr>
                          <th className="px-3 py-2 text-left">PTO Type</th>
                          <th className="px-2.5 py-2 text-right">Carryover</th>
                          <th className="px-2.5 py-2 text-right">Accrued</th>
                          <th className="px-2.5 py-2 text-right">Used</th>
                          <th className="px-3 py-2 text-right">Balance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {editingUserPtoBalances.map(b => (
                          <tr key={b.ptoTypeId}>
                            <td className="px-3 py-1.5 font-sans font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: b.color }}
                              />
                              <span>{b.ptoTypeName}</span>
                            </td>
                            <td className="px-2.5 py-1.5 text-right text-slate-600 dark:text-slate-400">
                              {formatHours(b.carryover, company.timeTotalsFormat)}
                            </td>
                            <td className="px-2.5 py-1.5 text-right text-slate-600 dark:text-slate-400">
                              {formatHours(b.accrued, company.timeTotalsFormat)}
                            </td>
                            <td className="px-2.5 py-1.5 text-right text-slate-600 dark:text-slate-400">
                              {formatHours(b.used, company.timeTotalsFormat)}
                            </td>
                            <td
                              className={`px-3 py-1.5 text-right font-bold ${
                                b.balance < 0
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {formatHours(b.balance, company.timeTotalsFormat)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Part E: Permissions Checkboxes */}
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center justify-between mb-2.5">
                  <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    User Permissions
                  </h4>
                  {role === 'Admin' && (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Admins always have every permission enabled.
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-slate-50 dark:bg-slate-950 p-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800">
                  {PERMISSION_LABELS.map(item => {
                    const isChecked = role === 'Admin' ? true : Boolean(permissions[item.key]);
                    return (
                      <label
                        key={item.key}
                        className="flex items-center gap-2.5 text-xs text-slate-800 dark:text-slate-200 cursor-pointer py-0.5"
                      >
                        <input
                          type="checkbox"
                          disabled={role === 'Admin'}
                          checked={isChecked}
                          onChange={e =>
                            setPermissions(prev => ({
                              ...prev,
                              [item.key]: e.target.checked,
                            }))
                          }
                          className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-slate-900 dark:accent-indigo-500 disabled:opacity-60"
                        />
                        <span>{item.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowUserModal(false)}
                  className="min-h-[40px] px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingUserForm}
                  className="min-h-[40px] px-5 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 disabled:opacity-50 rounded-xl transition-colors inline-flex items-center gap-2"
                >
                  {submittingUserForm && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {editingUserId
                      ? 'Save Changes'
                      : isCloud
                      ? 'Create Invitation'
                      : 'Save User'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Edit Modal */}
      {showBulkModal && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center z-50 p-0 sm:p-4"
          onClick={() => setShowBulkModal(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl max-w-md w-full p-5 sm:p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto -mt-1 mb-2" />
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                Bulk Edit ({selectedUserIds.length} Selected Users)
              </h3>
              <button
                type="button"
                onClick={() => setShowBulkModal(false)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleBulkSave} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Department (leave unchanged if blank)
                </label>
                <select
                  value={bulkDeptId}
                  onChange={e => setBulkDeptId(e.target.value)}
                  className={inputClass}
                >
                  <option value="">— No Change —</option>
                  {departments.map(d => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Role (leave unchanged if blank)
                </label>
                <select
                  value={bulkRole}
                  onChange={e => setBulkRole(e.target.value as '' | Role)}
                  className={inputClass}
                >
                  <option value="">— No Change —</option>
                  <option value="Employee">Employee</option>
                  <option value="Manager">Manager</option>
                  {currentUser.role === 'Admin' && <option value="Admin">Admin</option>}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Status (leave unchanged if blank)
                </label>
                <select
                  value={bulkStatus}
                  onChange={e => setBulkStatus(e.target.value as '' | UserStatus)}
                  className={inputClass}
                >
                  <option value="">— No Change —</option>
                  <option value="Active">Active</option>
                  <option value="Inactive">Disabled / Inactive</option>
                </select>
              </div>
              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowBulkModal(false)}
                  className="min-h-[40px] px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] px-4 py-2 text-xs font-bold text-white bg-slate-900 dark:bg-indigo-600 rounded-xl"
                >
                  Apply Bulk Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Cloud Permanent Delete / Anonymize Confirmation Modal */}
      {deleteTargetUser && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4"
          onClick={() => !deleteSubmitting && setDeleteTargetUser(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-5 sm:p-6 border border-red-200 dark:border-red-900 shadow-2xl space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-extrabold text-red-700 dark:text-red-400">
                  Permanently Remove {deleteTargetUser.fullName}?
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                  {deleteTargetUser.email || deleteTargetUser.username}
                </p>
              </div>
              <button
                type="button"
                disabled={deleteSubmitting}
                onClick={() => setDeleteTargetUser(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/70 text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
              <p>
                <strong className="font-bold">Payroll &amp; History Retention:</strong> If this user has recorded time entries or approvals, their profile will be anonymized as <em>&ldquo;Former Employee (Removed)&rdquo;</em> so historical payroll reports remain accurate. Users with no history are hard-deleted.
              </p>
              <p>
                <strong className="font-bold">Immediate Revocation:</strong> Workspace access and pending invitations are revoked immediately across all devices.
              </p>
            </div>

            {deleteError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs font-semibold text-red-700 dark:text-red-300">
                {deleteError}
              </div>
            )}

            <form onSubmit={handleConfirmCloudDelete} className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Type{' '}
                  <span className="font-mono text-red-600 dark:text-red-400">
                    {deleteTargetUser.email || 'DELETE'}
                  </span>{' '}
                  or <span className="font-mono text-red-600 dark:text-red-400">DELETE</span> to confirm
                </label>
                <input
                  type="text"
                  required
                  disabled={deleteSubmitting}
                  value={deleteConfirmInput}
                  onChange={e => setDeleteConfirmInput(e.target.value)}
                  placeholder={deleteTargetUser.email || 'DELETE'}
                  className={inputClass}
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={deleteSubmitting}
                  onClick={() => setDeleteTargetUser(null)}
                  className="min-h-[40px] px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={deleteSubmitting}
                  className="min-h-[40px] px-4 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-xl inline-flex items-center gap-2"
                >
                  {deleteSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Confirm Removal</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// PART D5: DEPARTMENTS VIEW
// ============================================================================

interface DepartmentsViewProps {
  company: Company;
  users: AppUser[];
  departments: Department[];
  onRefresh: () => void;
}

export function DepartmentsView({
  company,
  users,
  departments,
  onRefresh,
}: DepartmentsViewProps) {
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [showDeptModal, setShowDeptModal] = useState(false);
  const [editingDept, setEditingDept] = useState<Department | null>(null);
  const [deptName, setDeptName] = useState('');
  const [deptCode, setDeptCode] = useState('');
  const [trackDeptHours, setTrackDeptHours] = useState(false);
  const [deptError, setDeptError] = useState('');

  // Department Detail modal (Assign Users & Assign Managers)
  const [managingDept, setManagingDept] = useState<Department | null>(null);
  const [selectedAssignUserIds, setSelectedAssignUserIds] = useState<string[]>([]);
  const [selectedManagerIds, setSelectedManagerIds] = useState<string[]>([]);

  const activeUsers = useMemo(() => users.filter(u => !u.archived), [users]);
  const managers = useMemo(
    () => activeUsers.filter(u => u.role === 'Manager'),
    [activeUsers]
  );

  const openAddDept = () => {
    setEditingDept(null);
    setDeptName('');
    setDeptCode('');
    setTrackDeptHours(false);
    setDeptError('');
    setShowDeptModal(true);
  };

  const openEditDept = (d: Department) => {
    setEditingDept(d);
    setDeptName(d.name);
    setDeptCode(d.code);
    setTrackDeptHours(Boolean(d.trackDepartmentHours));
    setDeptError('');
    setShowDeptModal(true);
  };

  const handleSaveDept = (e: React.FormEvent) => {
    e.preventDefault();
    setDeptError('');
    const res = saveDepartment(
      company.id,
      { name: deptName, code: deptCode, trackDepartmentHours: trackDeptHours },
      editingDept?.id
    );
    if ('error' in res) {
      setDeptError(res.error);
      return;
    }
    setShowDeptModal(false);
    onRefresh();
    setBanner({
      type: 'success',
      text: editingDept
        ? `Updated department "${res.department.name}".`
        : `Created department "${res.department.name}".`,
    });
  };

  const handleDeleteDept = (d: Department) => {
    const res = deleteDepartment(company.id, d.id);
    if ('error' in res) {
      setBanner({ type: 'error', text: res.error });
      return;
    }
    onRefresh();
    setBanner({ type: 'success', text: `Deleted department "${d.name}".` });
  };

  const handleImportDeptsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { raw: false });
      const mapped = rows.map(r => {
        const keys = Object.keys(r);
        const find = (k: string) => {
          const found = keys.find(x => x.trim().toLowerCase() === k);
          return found ? String(r[found] ?? '') : '';
        };
        return {
          name: find('name') || find('department') || find('department name'),
          code: find('code'),
        };
      });
      const res = importDepartmentsFromRows(company.id, mapped);
      onRefresh();
      setBanner({
        type: res.errors.length > 0 && res.imported === 0 ? 'error' : 'success',
        text: `Imported ${res.imported} department(s). ${res.errors.join(' ')}`,
      });
    } catch {
      setBanner({
        type: 'error',
        text: 'Could not read the uploaded department file. Please upload a valid CSV or Excel file with columns Name, Code.',
      });
    }
    e.target.value = '';
  };

  const openManageDept = (d: Department) => {
    setManagingDept(d);
    setSelectedAssignUserIds([]);
    setSelectedManagerIds([...d.managerIds]);
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-2.5 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openAddDept}
            className="min-h-[40px] px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Department</span>
          </button>

          <label className="min-h-[40px] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0">
            <Upload className="w-3.5 h-3.5" />
            <span>Import Excel/CSV</span>
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={handleImportDeptsFile}
              className="hidden"
            />
          </label>
        </div>

        <span className="text-xs text-slate-500 dark:text-slate-400">
          {departments.length} department(s)
        </span>
      </div>

      {banner && (
        <div
          role="alert"
          className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 ${
            banner.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Departments Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs text-left">
          <thead className="bg-slate-50/80 dark:bg-slate-950/50 text-slate-600 dark:text-slate-400 font-semibold">
            <tr>
              <th className="px-4 py-3 w-12">#</th>
              <th className="px-3 py-3">Department Name</th>
              <th className="px-3 py-3">Code</th>
              <th className="px-3 py-3"># of Users</th>
              <th className="px-3 py-3">Managers</th>
              <th className="px-3 py-3 text-center">Track Department Hours</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {departments.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                  No departments created yet. Click &ldquo;Add Department&rdquo; to organize your team.
                </td>
              </tr>
            ) : (
              departments.map((d, idx) => {
                const deptUsers = activeUsers.filter(u => u.departmentId === d.id);
                const deptManagers = activeUsers.filter(u => d.managerIds.includes(u.id));
                return (
                  <tr
                    key={d.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-400 dark:text-slate-500">
                      {idx + 1}
                    </td>
                    <td className="px-3 py-2.5 font-bold text-slate-900 dark:text-white">
                      {d.name}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-600 dark:text-slate-400">
                      {d.code || '—'}
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                      {deptUsers.length}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300">
                      {deptManagers.length > 0
                        ? deptManagers.map(m => m.fullName).join(', ')
                        : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(d.trackDepartmentHours)}
                          onChange={e => {
                            setDepartmentTrackHours(company.id, d.id, e.target.checked);
                            onRefresh();
                            setBanner({
                              type: 'success',
                              text: `Track Department Hours ${
                                e.target.checked ? 'enabled' : 'disabled'
                              } for "${d.name}".`,
                            });
                          }}
                          className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-indigo-600"
                        />
                        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                          {d.trackDepartmentHours ? 'ON' : 'OFF'}
                        </span>
                      </label>
                    </td>
                    <td className="px-4 py-2 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openManageDept(d)}
                          className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-950/80 rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <Users className="w-3.5 h-3.5" />
                          <span>Assign Users / Managers</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditDept(d)}
                          title="Edit Department"
                          className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteDept(d)}
                          title="Delete Department"
                          className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Add/Edit Department Modal */}
      {showDeptModal && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center z-50 p-0 sm:p-4"
          onClick={() => setShowDeptModal(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl max-w-md w-full p-5 sm:p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto -mt-1 mb-2" />
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                {editingDept ? 'Edit Department' : 'Add Department'}
              </h3>
              <button
                type="button"
                onClick={() => setShowDeptModal(false)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {deptError && (
              <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 rounded-xl">
                {deptError}
              </div>
            )}
            <form onSubmit={handleSaveDept} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Department Name <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={deptName}
                  onChange={e => setDeptName(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Code (optional)
                </label>
                <input
                  type="text"
                  value={deptCode}
                  onChange={e => setDeptCode(e.target.value)}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <label className="flex items-start gap-2.5 text-xs text-slate-800 dark:text-slate-200 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={trackDeptHours}
                  onChange={e => setTrackDeptHours(e.target.checked)}
                  className="w-4 h-4 mt-0.5 rounded border-slate-300 dark:border-slate-700 accent-indigo-600"
                />
                <span>
                  <strong className="font-semibold block">Track Department Hours</strong>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Show department hours as a dedicated subtotal line in Timecard Summary &amp; Payroll Summary.
                  </span>
                </span>
              </label>
              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowDeptModal(false)}
                  className="min-h-[40px] px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] px-4 py-2 text-xs font-bold text-white bg-slate-900 dark:bg-indigo-600 rounded-xl"
                >
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Department Detail Modal: Assign Users & Assign Managers */}
      {managingDept && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center z-50 p-0 sm:p-4"
          onClick={() => setManagingDept(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl max-w-lg w-full p-5 sm:p-6 border border-slate-200 dark:border-slate-800 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}
          >
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto -mt-1 mb-2" />
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                Department Detail — {managingDept.name}
              </h3>
              <button
                type="button"
                onClick={() => setManagingDept(null)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Current Assigned Users */}
            <div>
              <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">
                Assigned Users
              </h4>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50/70 dark:bg-slate-950/60 overflow-hidden">
                {activeUsers.filter(u => u.departmentId === managingDept.id).length === 0 ? (
                  <p className="text-xs text-slate-400 p-3.5">
                    No users currently in this department.
                  </p>
                ) : (
                  activeUsers
                    .filter(u => u.departmentId === managingDept.id)
                    .map(u => (
                      <div
                        key={u.id}
                        className="flex items-center justify-between text-xs px-3.5 py-2.5"
                      >
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {u.fullName} · <span className="text-slate-500">{u.role}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            removeUserFromDepartment(company.id, managingDept.id, u.id);
                            onRefresh();
                          }}
                          className="text-red-600 dark:text-red-400 hover:underline font-semibold"
                        >
                          Remove
                        </button>
                      </div>
                    ))
                )}
              </div>
            </div>

            {/* Assign Users from other departments / unassigned */}
            <div>
              <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">
                Assign User (from other departments)
              </h4>
              <div className="max-h-36 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl p-2 space-y-1 bg-slate-50/70 dark:bg-slate-950/60">
                {activeUsers
                  .filter(u => u.departmentId !== managingDept.id)
                  .map(u => (
                    <label
                      key={u.id}
                      className="flex items-center gap-2.5 text-xs text-slate-800 dark:text-slate-200 px-2.5 py-1.5 rounded-lg hover:bg-white dark:hover:bg-slate-900 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedAssignUserIds.includes(u.id)}
                        onChange={e => {
                          if (e.target.checked) {
                            setSelectedAssignUserIds(prev => [...prev, u.id]);
                          } else {
                            setSelectedAssignUserIds(prev => prev.filter(id => id !== u.id));
                          }
                        }}
                        className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-slate-900 dark:accent-indigo-500"
                      />
                      <span>{u.fullName}</span>
                    </label>
                  ))}
              </div>
              <button
                type="button"
                disabled={selectedAssignUserIds.length === 0}
                onClick={() => {
                  assignUsersToDepartment(company.id, managingDept.id, selectedAssignUserIds);
                  setSelectedAssignUserIds([]);
                  onRefresh();
                }}
                className="mt-2.5 min-h-[38px] px-3.5 py-2 text-xs font-bold text-white bg-slate-900 dark:bg-indigo-600 rounded-xl disabled:opacity-40"
              >
                Assign Selected Users
              </button>
            </div>

            {/* Assign Managers */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
              <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">
                Assign Managers (Users with Manager Role)
              </h4>
              <div className="space-y-1 bg-slate-50/70 dark:bg-slate-950/60 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                {managers.length === 0 ? (
                  <p className="text-xs text-slate-400">No users have the Manager role yet.</p>
                ) : (
                  managers.map(m => (
                    <label
                      key={m.id}
                      className="flex items-center gap-2.5 text-xs text-slate-800 dark:text-slate-200 cursor-pointer py-1"
                    >
                      <input
                        type="checkbox"
                        checked={selectedManagerIds.includes(m.id)}
                        onChange={e => {
                          const next = e.target.checked
                            ? [...selectedManagerIds, m.id]
                            : selectedManagerIds.filter(id => id !== m.id);
                          setSelectedManagerIds(next);
                          setDepartmentManagers(company.id, managingDept.id, next);
                          onRefresh();
                        }}
                        className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-slate-900 dark:accent-indigo-500"
                      />
                      <span className="font-medium">{m.fullName}</span>
                    </label>
                  ))
                )}
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setManagingDept(null)}
                className="min-h-[40px] px-5 py-2 text-xs font-bold text-white bg-slate-900 dark:bg-indigo-600 rounded-xl"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
