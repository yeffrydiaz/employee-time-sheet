import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  Download,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  Shield,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import {
  type CloudAuthState,
  deleteCompanyWorkspace,
  deleteOwnCloudAccount,
  exportCompanyBackupJSON,
  getCloudAuthState,
  sendPasswordReset,
  signOutCloudWorkspace,
  subscribeCloudAuthState,
  switchActiveCompany,
  updateOwnEmail,
  updateOwnPassword,
  updateOwnProfile,
} from '../services/cloudStore';
import { isCloudRuntimeActive, signOutSession } from '../services/dataStore';
import type { AppUser, Company } from '../types/timeclock';
import { SyncStatusBanner } from './SyncStatusBanner';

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
  'America/Vancouver',
  'Europe/London',
  'UTC',
];

interface AccountSettingsScreenProps {
  user: AppUser;
  company: Company;
  onNavigate: (path: string) => void;
  onSignOut: () => void;
}

export default function AccountSettingsScreen({
  user,
  company,
  onNavigate,
  onSignOut,
}: AccountSettingsScreenProps) {
  const [cloudState, setCloudState] = useState<CloudAuthState>(() => getCloudAuthState());
  const isCloud = isCloudRuntimeActive();

  useEffect(() => {
    return subscribeCloudAuthState(setCloudState);
  }, []);

  const fbUser = cloudState.firebaseUser;
  const usesPasswordProvider = Boolean(
    fbUser?.providerData.some(p => p.providerId === 'password')
  );
  const isOwner = Boolean(
    isCloud && fbUser && (!company.ownerUid || company.ownerUid === fbUser.uid)
  );
  const canSelfDelete = Boolean(isCloud && !isOwner && user.role !== 'Admin');

  // Profile form
  const [fullName, setFullName] = useState(user.fullName);
  const [mobilePhone, setMobilePhone] = useState(user.mobilePhone || '');
  const [timezone, setTimezone] = useState(user.timezone || 'Company default');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileNotice, setProfileNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setFullName(user.fullName);
    setMobilePhone(user.mobilePhone || '');
    setTimezone(user.timezone || 'Company default');
  }, [user.fullName, user.mobilePhone, user.timezone]);

  // Email form
  const [newEmail, setNewEmail] = useState('');
  const [emailCurrentPassword, setEmailCurrentPassword] = useState('');
  const [emailSaving, setEmailSaving] = useState(false);
  const [emailNotice, setEmailNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Password form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdNotice, setPwdNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Workspace switcher
  const [switchingCompanyId, setSwitchingCompanyId] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState('');

  // Self-delete account state
  const [showSelfDelete, setShowSelfDelete] = useState(false);
  const [selfDeletePwd, setSelfDeletePwd] = useState('');
  const [selfDeleteConfirm, setSelfDeleteConfirm] = useState('');
  const [selfDeleting, setSelfDeleting] = useState(false);
  const [selfDeleteError, setSelfDeleteError] = useState('');

  // Owner Delete Company state
  const [backupDownloaded, setBackupDownloaded] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [showDeleteCompany, setShowDeleteCompany] = useState(false);
  const [deleteCompanyNameInput, setDeleteCompanyNameInput] = useState('');
  const [deleteCompanyPwd, setDeleteCompanyPwd] = useState('');
  const [deletingCompany, setDeletingCompany] = useState(false);
  const [deleteCompanyProgress, setDeleteCompanyProgress] = useState('');
  const [deleteCompanyError, setDeleteCompanyError] = useState('');

  const backRoute = user.role === 'Admin' || user.role === 'Manager' ? '/admin' : '/my-hours';

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isCloud) {
      setProfileNotice({
        type: 'error',
        text: 'Profile updates require a cloud account. Demo sandbox accounts are read-only here.',
      });
      return;
    }
    setProfileSaving(true);
    setProfileNotice(null);
    const res = await updateOwnProfile({
      companyId: company.id,
      fullName,
      mobilePhone,
      timezone,
    });
    setProfileSaving(false);
    if ('error' in res) {
      setProfileNotice({ type: 'error', text: res.error });
    } else {
      setProfileNotice({ type: 'success', text: 'Profile updated and synced to cloud.' });
    }
  };

  const handleEmailUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isCloud) return;
    setEmailSaving(true);
    setEmailNotice(null);
    const res = await updateOwnEmail({
      companyId: company.id,
      currentPassword: emailCurrentPassword || undefined,
      newEmail,
    });
    setEmailSaving(false);
    if ('error' in res) {
      setEmailNotice({ type: 'error', text: res.error });
    } else {
      setNewEmail('');
      setEmailCurrentPassword('');
      setEmailNotice({ type: 'success', text: res.message });
    }
  };

  const handlePasswordUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isCloud) return;
    setPwdNotice(null);
    if (newPassword !== confirmNewPassword) {
      setPwdNotice({ type: 'error', text: 'New passwords do not match.' });
      return;
    }
    setPwdSaving(true);
    const res = await updateOwnPassword({
      currentPassword,
      newPassword,
    });
    setPwdSaving(false);
    if ('error' in res) {
      setPwdNotice({ type: 'error', text: res.error });
    } else {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPwdNotice({ type: 'success', text: 'Password updated successfully.' });
    }
  };

  const handleSendResetEmail = async () => {
    if (!fbUser?.email) return;
    setPwdSaving(true);
    const res = await sendPasswordReset(fbUser.email);
    setPwdSaving(false);
    if ('error' in res) {
      setPwdNotice({ type: 'error', text: res.error });
    } else {
      setPwdNotice({ type: 'success', text: res.message });
    }
  };

  const handleSwitchCompany = async (targetCompanyId: string) => {
    setSwitchingCompanyId(targetCompanyId);
    setSwitchError('');
    const res = await switchActiveCompany(targetCompanyId);
    setSwitchingCompanyId(null);
    if ('error' in res) {
      setSwitchError(res.error);
      return;
    }
    const nextState = getCloudAuthState();
    if (nextState.activeProfile?.role === 'Admin' || nextState.activeProfile?.role === 'Manager') {
      onNavigate('/admin');
    } else {
      onNavigate('/my-hours');
    }
  };

  const handleDownloadBackup = async () => {
    setExportingBackup(true);
    setDeleteCompanyError('');
    try {
      const json = await exportCompanyBackupJSON(company.id);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safeName = company.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      a.download = `${safeName}-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setBackupDownloaded(true);
    } catch (err: any) {
      setDeleteCompanyError(err?.message || 'Failed to export company backup.');
    } finally {
      setExportingBackup(false);
    }
  };

  const handleSelfDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    setSelfDeleteError('');
    if (selfDeleteConfirm.trim().toUpperCase() !== 'DELETE') {
      setSelfDeleteError('Type DELETE in all caps to confirm account deletion.');
      return;
    }
    setSelfDeleting(true);
    const res = await deleteOwnCloudAccount({
      company,
      profile: user,
      currentPassword: selfDeletePwd || undefined,
    });
    setSelfDeleting(false);
    if ('error' in res) {
      setSelfDeleteError(res.error);
      return;
    }
    await signOutCloudWorkspace();
    signOutSession();
    onSignOut();
  };

  const handleDeleteCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeleteCompanyError('');
    if (deleteCompanyNameInput.trim() !== company.name.trim()) {
      setDeleteCompanyError(`Type the exact company name "${company.name}" to confirm.`);
      return;
    }
    setDeletingCompany(true);
    setDeleteCompanyProgress('Starting deletion...');
    const res = await deleteCompanyWorkspace({
      company,
      currentPassword: deleteCompanyPwd || undefined,
      onProgress: step => setDeleteCompanyProgress(step),
    });
    setDeletingCompany(false);
    if ('error' in res) {
      setDeleteCompanyError(res.error);
      return;
    }
    const nextState = getCloudAuthState();
    if (nextState.phase === 'ready' && nextState.activeProfile) {
      onNavigate(
        nextState.activeProfile.role === 'Admin' || nextState.activeProfile.role === 'Manager'
          ? '/admin'
          : '/my-hours'
      );
    } else {
      await signOutCloudWorkspace();
      signOutSession();
      onSignOut();
    }
  };

  const handleSignOutClick = async () => {
    await signOutCloudWorkspace();
    signOutSession();
    onSignOut();
  };

  return (
    <div className="min-h-screen app-canvas-bg text-slate-900 dark:text-slate-100">
      <header className="sticky top-0 z-20 bg-white/90 dark:bg-slate-900/90 backdrop-blur border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => onNavigate(backRoute)}
              className="min-h-[40px] px-3 py-2 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl inline-flex items-center gap-1.5 transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate">
                Account &amp; Security
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {user.fullName} · {company.name} ({user.role})
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSignOutClick}
            className="min-h-[40px] px-3.5 py-2 text-xs font-bold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-950/70 rounded-xl inline-flex items-center gap-1.5 transition-colors shrink-0"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        <SyncStatusBanner />

        {!isCloud && (
          <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs sm:text-sm text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <strong className="font-bold">Local Demo Mode Active:</strong> You are viewing the isolated demo sandbox. Sign out and create or sign in with a real cloud account to manage email, password, and multi-device persistence.
            </div>
          </div>
        )}

        {/* Section 1: Personal Profile */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xs space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <UserIcon className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                Personal Profile
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Changes sync immediately across all your devices.
              </p>
            </div>
          </div>

          {profileNotice && (
            <div
              className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${
                profileNotice.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900'
                  : 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900'
              }`}
            >
              {profileNotice.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{profileNotice.text}</span>
            </div>
          )}

          <form onSubmit={handleProfileSave} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Full Name
              </label>
              <input
                type="text"
                required
                disabled={!isCloud || profileSaving}
                value={fullName}
                onChange={e => setFullName(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Mobile Phone
              </label>
              <input
                type="tel"
                disabled={!isCloud || profileSaving}
                value={mobilePhone}
                onChange={e => setMobilePhone(e.target.value)}
                placeholder="(555) 123-4567"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Preferred Timezone
              </label>
              <select
                disabled={!isCloud || profileSaving}
                value={timezone}
                onChange={e => setTimezone(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white disabled:opacity-60"
              >
                {TIMEZONES.map(tz => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Workspace Role
              </label>
              <div className="min-h-[44px] px-3.5 py-2.5 text-sm font-semibold border border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-300">
                {user.role} {isOwner ? '· Primary Owner' : ''}
              </div>
            </div>

            <div className="sm:col-span-2 flex justify-end">
              <button
                type="submit"
                disabled={!isCloud || profileSaving}
                className="min-h-[42px] px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-bold rounded-xl transition-colors inline-flex items-center gap-2"
              >
                {profileSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Save Profile</span>
              </button>
            </div>
          </form>
        </section>

        {/* Section 2: Login Email & Password */}
        {isCloud && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Change Email */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xs space-y-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                  <Mail className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                    Login Email
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                    Current: {fbUser?.email || user.email}
                  </p>
                </div>
              </div>

              {emailNotice && (
                <div
                  className={`p-3 rounded-xl text-xs font-semibold ${
                    emailNotice.type === 'success'
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900'
                      : 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900'
                  }`}
                >
                  {emailNotice.text}
                </div>
              )}

              <form onSubmit={handleEmailUpdate} className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    New Email Address
                  </label>
                  <input
                    type="email"
                    required
                    value={newEmail}
                    onChange={e => setNewEmail(e.target.value)}
                    placeholder="new.email@company.com"
                    className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>

                {usesPasswordProvider && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Current Password (for verification)
                    </label>
                    <input
                      type="password"
                      required
                      value={emailCurrentPassword}
                      onChange={e => setEmailCurrentPassword(e.target.value)}
                      placeholder="Enter current password"
                      className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={emailSaving}
                  className="w-full min-h-[42px] px-4 py-2 bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 dark:hover:bg-indigo-700 disabled:opacity-50 text-white text-xs sm:text-sm font-bold rounded-xl transition-colors inline-flex items-center justify-center gap-2"
                >
                  {emailSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Send Email Change Verification</span>
                </button>
              </form>
            </section>

            {/* Change Password */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xs space-y-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                    Password &amp; Recovery
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Managed securely by Firebase Auth (never stored in database).
                  </p>
                </div>
              </div>

              {pwdNotice && (
                <div
                  className={`p-3 rounded-xl text-xs font-semibold ${
                    pwdNotice.type === 'success'
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900'
                      : 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900'
                  }`}
                >
                  {pwdNotice.text}
                </div>
              )}

              {usesPasswordProvider ? (
                <form onSubmit={handlePasswordUpdate} className="space-y-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Current Password
                    </label>
                    <input
                      type="password"
                      required
                      value={currentPassword}
                      onChange={e => setCurrentPassword(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        New Password
                      </label>
                      <input
                        type="password"
                        required
                        value={newPassword}
                        onChange={e => setNewPassword(e.target.value)}
                        placeholder="8+ chars, letter & number"
                        className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Confirm Password
                      </label>
                      <input
                        type="password"
                        required
                        value={confirmNewPassword}
                        onChange={e => setConfirmNewPassword(e.target.value)}
                        className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={pwdSaving}
                      className="flex-1 min-h-[42px] px-4 py-2 bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 dark:hover:bg-indigo-700 disabled:opacity-50 text-white text-xs sm:text-sm font-bold rounded-xl transition-colors"
                    >
                      Update Password
                    </button>
                    <button
                      type="button"
                      disabled={pwdSaving}
                      onClick={handleSendResetEmail}
                      className="min-h-[42px] px-3 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap"
                    >
                      Email Reset Link
                    </button>
                  </div>
                </form>
              ) : (
                <div className="space-y-3 text-xs text-slate-600 dark:text-slate-400">
                  <p>
                    Your account signs in via Google authentication. You can manage your Google password through your Google Account settings, or send a password setup link below.
                  </p>
                  <button
                    type="button"
                    disabled={pwdSaving}
                    onClick={handleSendResetEmail}
                    className="min-h-[40px] px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold rounded-xl transition-colors"
                  >
                    Send Password Setup / Reset Email
                  </button>
                </div>
              )}
            </section>
          </div>
        )}

        {/* Section 3: Multi-Company Workspaces */}
        {isCloud && cloudState.memberships.length > 1 && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                <Building2 className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Your Workspaces
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Switch between companies associated with your account.
                </p>
              </div>
            </div>

            {switchError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 text-xs font-semibold">
                {switchError}
              </div>
            )}

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {cloudState.memberships.map(m => {
                const isCurrent = m.companyId === company.id;
                const isActive = m.status === 'active';
                return (
                  <div
                    key={m.companyId}
                    className="py-3 flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white">
                        {m.companyName}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Role: {m.role} · Status: {m.status}
                      </div>
                    </div>
                    {isCurrent ? (
                      <span className="px-3 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-xs font-bold">
                        Current
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!isActive || switchingCompanyId === m.companyId}
                        onClick={() => handleSwitchCompany(m.companyId)}
                        className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-xs font-bold transition-colors"
                      >
                        {switchingCompanyId === m.companyId ? 'Switching...' : 'Switch'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Section 4: Danger Zone (Self Delete or Owner Delete Company) */}
        {isCloud && (
          <section className="bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/70 rounded-3xl p-5 sm:p-6 shadow-xs space-y-5">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-red-50 dark:bg-red-950/60 text-red-600 dark:text-red-400 flex items-center justify-center">
                <Shield className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-extrabold text-red-700 dark:text-red-400">
                  Danger Zone
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Permanent account and company lifecycle actions.
                </p>
              </div>
            </div>

            {canSelfDelete ? (
              <div className="space-y-3">
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                  Permanently delete your personal login account. If you have existing payroll or time records, your profile will be anonymized as &ldquo;Former Employee (Removed)&rdquo; so company payroll history remains accurate, and your Firebase Auth login will be permanently deleted.
                </p>

                {!showSelfDelete ? (
                  <button
                    type="button"
                    onClick={() => setShowSelfDelete(true)}
                    className="min-h-[42px] px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-xs sm:text-sm font-bold rounded-xl inline-flex items-center gap-2 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Delete My Account</span>
                  </button>
                ) : (
                  <form
                    onSubmit={handleSelfDelete}
                    className="p-4 rounded-2xl bg-red-50/70 dark:bg-red-950/30 border border-red-200 dark:border-red-900 space-y-3"
                  >
                    {selfDeleteError && (
                      <div className="text-xs font-semibold text-red-700 dark:text-red-300">
                        {selfDeleteError}
                      </div>
                    )}
                    {usesPasswordProvider && (
                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                          Re-enter Password
                        </label>
                        <input
                          type="password"
                          required
                          value={selfDeletePwd}
                          onChange={e => setSelfDeletePwd(e.target.value)}
                          className="w-full min-h-[40px] px-3 py-2 text-sm border border-red-300 dark:border-red-800 rounded-xl bg-white dark:bg-slate-950"
                        />
                      </div>
                    )}
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Type <span className="font-mono text-red-600">DELETE</span> to confirm
                      </label>
                      <input
                        type="text"
                        required
                        value={selfDeleteConfirm}
                        onChange={e => setSelfDeleteConfirm(e.target.value)}
                        placeholder="DELETE"
                        className="w-full min-h-[40px] px-3 py-2 text-sm border border-red-300 dark:border-red-800 rounded-xl bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="submit"
                        disabled={selfDeleting}
                        className="min-h-[40px] px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl inline-flex items-center gap-2"
                      >
                        {selfDeleting && <Loader2 className="w-4 h-4 animate-spin" />}
                        <span>Permanently Delete My Account</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowSelfDelete(false)}
                        className="min-h-[40px] px-3 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </div>
            ) : isOwner ? (
              <div className="space-y-4">
                <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
                  As the primary company owner, your Admin account cannot be removed alone to prevent orphaning <strong className="text-slate-900 dark:text-white">{company.name}</strong>. To close this workspace permanently, download a full backup first and then delete the company below.
                </div>

                {/* Step 1: Export Backup */}
                <div className="flex items-center justify-between gap-3 flex-wrap p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                      Step 1: Export Company Backup (JSON)
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Downloads all users, departments, time entries, approvals, notifications, and audit logs.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={exportingBackup}
                    onClick={handleDownloadBackup}
                    className="min-h-[40px] px-4 py-2 bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-bold rounded-xl inline-flex items-center gap-2 transition-colors"
                  >
                    {exportingBackup ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                    <span>{backupDownloaded ? 'Backup Downloaded' : 'Download Backup'}</span>
                  </button>
                </div>

                {/* Step 2: Delete Company */}
                {!showDeleteCompany ? (
                  <button
                    type="button"
                    onClick={() => setShowDeleteCompany(true)}
                    className="min-h-[42px] px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-xs sm:text-sm font-bold rounded-xl inline-flex items-center gap-2 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Delete Company &ldquo;{company.name}&rdquo;</span>
                  </button>
                ) : (
                  <form
                    onSubmit={handleDeleteCompany}
                    className="p-4 rounded-2xl bg-red-50/70 dark:bg-red-950/30 border border-red-200 dark:border-red-900 space-y-3"
                  >
                    <p className="text-xs font-semibold text-red-800 dark:text-red-300">
                      This permanently deletes the company workspace, all time records, departments, approvals, invitations, and member profiles from Firestore. This cannot be undone.
                    </p>
                    {deleteCompanyError && (
                      <div className="p-2.5 rounded-xl bg-red-100 dark:bg-red-950/80 text-xs font-semibold text-red-800 dark:text-red-200">
                        {deleteCompanyError}
                      </div>
                    )}
                    {deletingCompany && deleteCompanyProgress && (
                      <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-2">
                        <Loader2 className="w-4 h-4 animate-spin text-red-600" />
                        <span>{deleteCompanyProgress}</span>
                      </div>
                    )}
                    {usesPasswordProvider && (
                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                          Re-enter Owner Password
                        </label>
                        <input
                          type="password"
                          required
                          disabled={deletingCompany}
                          value={deleteCompanyPwd}
                          onChange={e => setDeleteCompanyPwd(e.target.value)}
                          className="w-full min-h-[40px] px-3 py-2 text-sm border border-red-300 dark:border-red-800 rounded-xl bg-white dark:bg-slate-950"
                        />
                      </div>
                    )}
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Type exact company name: <span className="font-mono text-red-700 dark:text-red-400">{company.name}</span>
                      </label>
                      <input
                        type="text"
                        required
                        disabled={deletingCompany}
                        value={deleteCompanyNameInput}
                        onChange={e => setDeleteCompanyNameInput(e.target.value)}
                        placeholder={company.name}
                        className="w-full min-h-[40px] px-3 py-2 text-sm border border-red-300 dark:border-red-800 rounded-xl bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="submit"
                        disabled={deletingCompany}
                        className="min-h-[40px] px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl inline-flex items-center gap-2"
                      >
                        {deletingCompany && <Loader2 className="w-4 h-4 animate-spin" />}
                        <span>Permanently Delete Company</span>
                      </button>
                      <button
                        type="button"
                        disabled={deletingCompany}
                        onClick={() => setShowDeleteCompany(false)}
                        className="min-h-[40px] px-3 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Admin accounts must be demoted or removed by another Admin to preserve at least one active workspace Administrator.
              </p>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
