import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import {
  acceptCompanyInvitation,
  type CloudAuthState,
  completeOwnerSetup,
  getCloudAuthState,
  getInvitationById,
  registerAndAcceptInvitation,
  sendPasswordReset,
  signInWithEmailPassword,
  signInWithGoogle,
  signOutCloudWorkspace,
  signUpBusinessOwner,
  subscribeCloudAuthState,
  validatePasswordStrength,
} from '../services/cloudStore';
import { signInUser, signOutSession } from '../services/dataStore';
import { firebaseConfig, isFirebaseConfigured } from '../firebase';
import type { AppUser, Company, CompanyInvitation, Role } from '../types/timeclock';

interface AuthScreenProps {
  onNavigate: (path: string) => void;
  onAuthenticated: (user: AppUser, company: Company) => void;
  intendedPath?: string;
}

const TIMEZONES = [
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

const DEMO_ACCOUNTS = [
  {
    user: 'admin1',
    name: 'Alex Owner',
    role: 'Admin',
    dept: 'Executive',
    summary: 'Full company console, payroll rules & approvals',
  },
  {
    user: 'manager1',
    name: 'Maria Manager',
    role: 'Manager',
    dept: 'Dispatch',
    summary: 'Team approvals, live attendance & reports',
  },
  {
    user: 'emp1',
    name: 'Emily Employee',
    role: 'Employee',
    dept: 'Office',
    summary: 'Punch clock & editable personal timecard',
  },
  {
    user: 'emp2',
    name: 'David Driver',
    role: 'Employee',
    dept: 'Drivers',
    summary: 'Punch clock & read-only verified timecard',
  },
  {
    user: 'emp3',
    name: 'Inactive Sample',
    role: 'Inactive',
    dept: 'Drivers',
    summary: 'Demonstrates deactivated account protection',
  },
];

function resolveDestinationForRole(role: Role, intendedPath?: string): string {
  if (intendedPath && intendedPath !== '/' && !intendedPath.startsWith('/auth')) {
    if (intendedPath.startsWith('/admin') && role === 'Employee') {
      return '/my-hours';
    }
    return intendedPath;
  }
  return role === 'Admin' || role === 'Manager' ? '/admin' : '/my-hours';
}

const FIREBASE_PROVIDERS_CONSOLE_URL = firebaseConfig.projectId
  ? `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`
  : 'https://console.firebase.google.com/';

function isEmailProviderDisabledError(errText: string): boolean {
  return (
    errText.includes('Email/Password sign-in is not enabled') ||
    errText.includes('operation-not-allowed')
  );
}

export default function AuthScreen({
  onNavigate,
  onAuthenticated,
  intendedPath,
}: AuthScreenProps) {
  const [cloudState, setCloudState] = useState<CloudAuthState>(() => getCloudAuthState());
  const [activeTab, setActiveTab] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [showDemoSandbox, setShowDemoSandbox] = useState(false);

  // URL invite parameters (?invite=&company=&email=)
  const urlInviteParams = useMemo(() => {
    if (typeof window === 'undefined') return null;
    const sp = new URLSearchParams(window.location.search);
    const inviteId = sp.get('invite')?.trim() || '';
    const companyId = sp.get('company')?.trim() || '';
    const email = sp.get('email')?.trim().toLowerCase() || '';
    if (!inviteId || !companyId) return null;
    return { inviteId, companyId, email };
  }, []);

  const [urlInviteDoc, setUrlInviteDoc] = useState<CompanyInvitation | null>(null);
  const [inviteFullName, setInviteFullName] = useState('');
  const [inviteEmail, setInviteEmail] = useState(urlInviteParams?.email || '');
  const [invitePassword, setInvitePassword] = useState('');
  const [inviteConfirmPassword, setInviteConfirmPassword] = useState('');
  const [inviteSubmitting, setInviteSubmitting] = useState(false);
  const [inviteError, setInviteError] = useState('');

  // Sign In state
  const [emailInput, setEmailInput] = useState('');
  const [signInPassword, setSignInPassword] = useState('');
  const [showSignInPassword, setShowSignInPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [signInSubmitting, setSignInSubmitting] = useState(false);
  const [signInError, setSignInError] = useState('');

  // Reset Password state
  const [resetEmail, setResetEmail] = useState('');
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [resetError, setResetError] = useState('');
  const [resetMessage, setResetMessage] = useState('');

  // Create Business Account state
  const [companyName, setCompanyName] = useState('');
  const [ownerFullName, setOwnerFullName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [signUpPassword, setSignUpPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showSignUpPassword, setShowSignUpPassword] = useState(false);
  const [timezone, setTimezone] = useState('America/New_York');
  const [signUpSubmitting, setSignUpSubmitting] = useState(false);
  const [signUpError, setSignUpError] = useState('');
  const [signUpEmailInUse, setSignUpEmailInUse] = useState(false);

  // Finish Setup (authenticated without company)
  const [setupCompanyName, setSetupCompanyName] = useState('');
  const [setupFullName, setSetupFullName] = useState('');
  const [setupTimezone, setSetupTimezone] = useState('America/New_York');
  const [setupSubmitting, setSetupSubmitting] = useState(false);
  const [setupError, setSetupError] = useState('');

  // Pending invite acceptance
  const [acceptingInviteId, setAcceptingInviteId] = useState<string | null>(null);
  const [pendingInviteError, setPendingInviteError] = useState('');

  useEffect(() => {
    return subscribeCloudAuthState(next => {
      setCloudState(next);
      if (next.phase === 'needs_setup' && next.firebaseUser) {
        setSetupFullName(prev => prev || next.firebaseUser?.displayName || '');
      }
      if (next.phase === 'ready' && next.activeProfile && next.activeCompany) {
        onAuthenticated(next.activeProfile, next.activeCompany);
        onNavigate(resolveDestinationForRole(next.activeProfile.role, intendedPath));
      }
    });
  }, [intendedPath, onAuthenticated, onNavigate]);

  // Load invite metadata if user signed in via URL invite link
  useEffect(() => {
    if (!urlInviteParams || !isFirebaseConfigured) return;
    if (cloudState.firebaseUser) {
      getInvitationById(urlInviteParams.companyId, urlInviteParams.inviteId)
        .then(inv => {
          if (inv) {
            setUrlInviteDoc(inv);
            setInviteFullName(prev => prev || inv.fullName);
            setInviteEmail(prev => prev || inv.email);
          }
        })
        .catch(() => {});
    }
  }, [urlInviteParams, cloudState.firebaseUser]);

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (signInSubmitting) return;
    setSignInError('');

    const trimmed = emailInput.trim();
    if (!trimmed) {
      setSignInError('Please enter your work email address.');
      return;
    }
    if (!signInPassword) {
      setSignInError('Please enter your password.');
      return;
    }

    // Allow explicit isolated demo usernames (admin1, manager1, emp1, emp2, emp3) only when no '@' is entered
    if (!trimmed.includes('@')) {
      const demoRes = signInUser(trimmed, signInPassword, rememberMe);
      if ('error' in demoRes) {
        setSignInError(demoRes.error);
        return;
      }
      onAuthenticated(demoRes.user, demoRes.company);
      onNavigate(resolveDestinationForRole(demoRes.user.role, intendedPath));
      return;
    }

    setSignInSubmitting(true);
    try {
      const res = await signInWithEmailPassword({
        email: trimmed,
        password: signInPassword,
        rememberMe,
      });
      if ('error' in res) {
        setSignInError(res.error);
        return;
      }
      const next = getCloudAuthState();
      if (next.phase === 'ready' && next.activeProfile && next.activeCompany) {
        onAuthenticated(next.activeProfile, next.activeCompany);
        onNavigate(resolveDestinationForRole(next.activeProfile.role, intendedPath));
      }
    } finally {
      setSignInSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (signInSubmitting || signUpSubmitting) return;
    setSignInError('');
    setSignUpError('');
    setInviteError('');
    setResetError('');
    setSignInSubmitting(true);
    try {
      const res = await signInWithGoogle();
      if ('error' in res) {
        setSignInError(res.error);
        setSignUpError(res.error);
        return;
      }
      // If coming from a URL invite link, attempt to accept right away
      if (urlInviteParams) {
        const acc = await acceptCompanyInvitation({
          companyId: urlInviteParams.companyId,
          inviteId: urlInviteParams.inviteId,
        });
        if ('error' in acc) {
          setInviteError(acc.error);
          return;
        }
      }
      const next = getCloudAuthState();
      if (next.phase === 'ready' && next.activeProfile && next.activeCompany) {
        onAuthenticated(next.activeProfile, next.activeCompany);
        onNavigate(resolveDestinationForRole(next.activeProfile.role, intendedPath));
        return;
      }
      if (next.phase === 'needs_setup' && next.firebaseUser) {
        const pendingCompany = companyName.trim();
        const fallbackName =
          ownerFullName.trim() ||
          next.firebaseUser.displayName?.trim() ||
          next.firebaseUser.email?.split('@')[0] ||
          'Owner';
        setSetupCompanyName(prev => prev || pendingCompany);
        setSetupFullName(prev => prev || fallbackName);
        setSetupTimezone(timezone);

        if (pendingCompany) {
          const setupRes = await completeOwnerSetup({
            companyName: pendingCompany,
            ownerFullName: fallbackName,
            timezone,
          });
          if ('error' in setupRes) {
            setSetupError(setupRes.error);
            return;
          }
          onAuthenticated(setupRes.user, setupRes.company);
          onNavigate('/admin');
        }
      }
    } finally {
      setSignInSubmitting(false);
    }
  };

  const renderEmailProviderRecoveryActions = (errorMessage: string) => {
    if (!isEmailProviderDisabledError(errorMessage)) return null;
    return (
      <div className="pt-2 mt-2 border-t border-red-200/80 dark:border-red-800/70 space-y-2">
        <p className="text-xs font-medium text-red-700/90 dark:text-red-300/90 leading-relaxed">
          Enable <strong>Email/Password</strong> once in Firebase Console (Authentication → Sign-in method → Email/Password → Enable → Save), or continue immediately with Google:
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {isFirebaseConfigured && (
            <button
              type="button"
              disabled={signInSubmitting || signUpSubmitting}
              onClick={handleGoogleSignIn}
              className="min-h-[36px] px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl transition-colors inline-flex items-center gap-1.5 shadow-xs"
            >
              <span>
                {activeTab === 'signup' && companyName.trim()
                  ? `Create "${companyName.trim()}" with Google`
                  : 'Continue with Google Now'}
              </span>
            </button>
          )}
          <a
            href={FIREBASE_PROVIDERS_CONSOLE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[36px] px-3 py-1.5 bg-white dark:bg-slate-900 hover:bg-red-100/60 dark:hover:bg-slate-800 border border-red-300 dark:border-red-800 text-red-800 dark:text-red-200 text-xs font-bold rounded-xl transition-colors inline-flex items-center gap-1.5"
          >
            <span>Open Firebase Console</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    );
  };

  const handleSignUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (signUpSubmitting) return;
    setSignUpError('');
    setSignUpEmailInUse(false);

    if (!companyName.trim()) {
      setSignUpError('Company Name is required.');
      return;
    }
    if (!ownerFullName.trim()) {
      setSignUpError('Your Full Name is required.');
      return;
    }
    if (!ownerEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail.trim())) {
      setSignUpError('Please enter a valid work email address.');
      return;
    }
    const pwdIssue = validatePasswordStrength(signUpPassword);
    if (pwdIssue) {
      setSignUpError(pwdIssue);
      return;
    }
    if (signUpPassword !== confirmPassword) {
      setSignUpError('Passwords do not match. Please re-enter your password.');
      return;
    }

    setSignUpSubmitting(true);
    try {
      const res = await signUpBusinessOwner({
        companyName,
        ownerFullName,
        email: ownerEmail,
        password: signUpPassword,
        timezone,
      });
      if ('error' in res) {
        setSignUpError(res.error);
        setSignUpEmailInUse(Boolean(res.emailInUse));
        return;
      }
      onAuthenticated(res.user, res.company);
      onNavigate('/admin');
    } finally {
      setSignUpSubmitting(false);
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resetSubmitting) return;
    setResetError('');
    setResetMessage('');
    setResetSubmitting(true);
    try {
      const res = await sendPasswordReset(resetEmail);
      if ('error' in res) {
        setResetError(res.error);
      } else {
        setResetMessage(res.message);
      }
    } finally {
      setResetSubmitting(false);
    }
  };

  const handleUrlInviteActivation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInviteParams || inviteSubmitting) return;
    setInviteError('');

    const targetEmail = (inviteEmail || urlInviteParams.email).trim().toLowerCase();
    if (!targetEmail || !targetEmail.includes('@')) {
      setInviteError('Please enter the email address that received this invitation.');
      return;
    }
    const pwdIssue = validatePasswordStrength(invitePassword);
    if (pwdIssue) {
      setInviteError(pwdIssue);
      return;
    }
    if (invitePassword !== inviteConfirmPassword) {
      setInviteError('Passwords do not match.');
      return;
    }

    setInviteSubmitting(true);
    try {
      const res = await registerAndAcceptInvitation({
        companyId: urlInviteParams.companyId,
        inviteId: urlInviteParams.inviteId,
        email: targetEmail,
        password: invitePassword,
        fullName: inviteFullName.trim() || undefined,
      });
      if ('error' in res) {
        setInviteError(res.error);
        return;
      }
      const next = getCloudAuthState();
      if (next.phase === 'ready' && next.activeProfile && next.activeCompany) {
        onAuthenticated(next.activeProfile, next.activeCompany);
        onNavigate(resolveDestinationForRole(next.activeProfile.role, intendedPath));
      }
    } finally {
      setInviteSubmitting(false);
    }
  };

  const handleAcceptPendingInvite = async (inv: CompanyInvitation) => {
    setAcceptingInviteId(inv.id);
    setPendingInviteError('');
    try {
      const res = await acceptCompanyInvitation({
        companyId: inv.companyId,
        inviteId: inv.id,
      });
      if ('error' in res) {
        setPendingInviteError(res.error);
        return;
      }
      const next = getCloudAuthState();
      if (next.phase === 'ready' && next.activeProfile && next.activeCompany) {
        onAuthenticated(next.activeProfile, next.activeCompany);
        onNavigate(resolveDestinationForRole(next.activeProfile.role, intendedPath));
      }
    } finally {
      setAcceptingInviteId(null);
    }
  };

  const handleCompleteSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (setupSubmitting) return;
    setSetupError('');
    setSetupSubmitting(true);
    try {
      const res = await completeOwnerSetup({
        companyName: setupCompanyName,
        ownerFullName: setupFullName,
        timezone: setupTimezone,
      });
      if ('error' in res) {
        setSetupError(res.error);
        return;
      }
      onAuthenticated(res.user, res.company);
      onNavigate('/admin');
    } finally {
      setSetupSubmitting(false);
    }
  };

  const handleCloudSignOut = async () => {
    await signOutCloudWorkspace();
    signOutSession();
  };

  const launchDemoAccount = (username: string) => {
    const res = signInUser(username, 'demo1234', false);
    if ('error' in res) {
      setSignInError(res.error);
      return;
    }
    onAuthenticated(res.user, res.company);
    onNavigate(resolveDestinationForRole(res.user.role, intendedPath));
  };

  // ============================================================================
  // SPECIAL CLOUD RECOVERY / ACCESS DENIED / PENDING INVITE STATES
  // ============================================================================

  if (cloudState.phase === 'access_denied') {
    return (
      <div className="min-h-screen app-canvas-bg text-slate-900 dark:text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/70 rounded-3xl p-6 sm:p-8 shadow-sm space-y-5">
          <div className="w-12 h-12 rounded-2xl bg-red-50 dark:bg-red-950/60 text-red-600 dark:text-red-400 flex items-center justify-center">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
              Workspace Access Disabled
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {cloudState.accessDeniedReason ||
                'Your account has been disabled, archived, or removed by a company administrator.'}
            </p>
            {cloudState.firebaseUser?.email && (
              <p className="text-xs font-mono text-slate-500 dark:text-slate-400 pt-1">
                Signed in as {cloudState.firebaseUser.email}
              </p>
            )}
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={handleCloudSignOut}
              className="flex-1 min-h-[44px] px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold rounded-xl transition-colors inline-flex items-center justify-center gap-2"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="min-h-[44px] px-4 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-semibold rounded-xl transition-colors"
            >
              Guest Sheet
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (cloudState.phase === 'pending_invite' && cloudState.pendingInvites.length > 0) {
    return (
      <div className="min-h-screen app-canvas-bg text-slate-900 dark:text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 shadow-sm space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                <UserCheck className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
                  You Have a Workspace Invitation
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                  {cloudState.firebaseUser?.email}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleCloudSignOut}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              Sign Out
            </button>
          </div>

          {pendingInviteError && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs font-semibold text-red-700 dark:text-red-300">
              {pendingInviteError}
            </div>
          )}

          <div className="space-y-3">
            {cloudState.pendingInvites.map(inv => (
              <div
                key={inv.id}
                className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-3 flex-wrap"
              >
                <div>
                  <div className="text-sm font-extrabold text-slate-900 dark:text-white">
                    {inv.companyName}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Role: <strong className="text-slate-700 dark:text-slate-200">{inv.role}</strong> · Invited as {inv.fullName}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={acceptingInviteId === inv.id}
                  onClick={() => handleAcceptPendingInvite(inv)}
                  className="min-h-[40px] px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl inline-flex items-center gap-2 transition-colors"
                >
                  {acceptingInviteId === inv.id && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Accept &amp; Join</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (cloudState.phase === 'needs_setup' && cloudState.firebaseUser) {
    return (
      <div className="min-h-screen app-canvas-bg text-slate-900 dark:text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 shadow-sm space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
                Finish Workspace Setup
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
                Signed in as <span className="font-mono">{cloudState.firebaseUser.email}</span>. Create your company workspace to continue.
              </p>
            </div>
            <button
              type="button"
              onClick={handleCloudSignOut}
              className="px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-lg"
            >
              Sign Out
            </button>
          </div>

          {setupError && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs font-semibold text-red-700 dark:text-red-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{setupError}</span>
            </div>
          )}

          <form onSubmit={handleCompleteSetup} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Company Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={setupCompanyName}
                onChange={e => setSetupCompanyName(e.target.value)}
                placeholder="e.g. Acme Logistics"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Your Full Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={setupFullName}
                onChange={e => setSetupFullName(e.target.value)}
                placeholder="Jordan Smith"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Company Timezone
              </label>
              <select
                value={setupTimezone}
                onChange={e => setSetupTimezone(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950"
              >
                {TIMEZONES.map(tz => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              disabled={setupSubmitting}
              className="w-full min-h-[46px] px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-bold rounded-xl transition-colors inline-flex items-center justify-center gap-2"
            >
              {setupSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Create Company Workspace</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  // ============================================================================
  // STANDARD AUTH SCREEN (SIGN IN / CREATE BUSINESS ACCOUNT / INVITE / RESET)
  // ============================================================================

  return (
    <div className="min-h-screen app-canvas-bg text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Clean 3-Zone Top Bar */}
      <header className="w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="inline-flex items-center gap-2.5 text-base font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded-xl"
        >
          <span className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm">
            <Clock className="w-5 h-5" />
          </span>
          <span>Time Sheet Manager</span>
        </button>

        <div className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400">
          <span className="whitespace-nowrap">Web Punch Clock</span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
          <span className="whitespace-nowrap">Team Approvals</span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
          <span className="whitespace-nowrap">Cloud Payroll &amp; PDF Export</span>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="min-h-[44px] px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Timesheet</span>
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 lg:px-8 py-4 sm:py-8">
        <div className="w-full max-w-6xl grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
          {/* Form Column */}
          <div className="order-1 lg:order-2 lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-3xl p-6 sm:p-8 lg:p-10 shadow-sm flex flex-col justify-between">
            <div>
              {urlInviteParams ? (
                <div className="space-y-5">
                  <div>
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 dark:text-indigo-400 mb-2">
                      <UserCheck className="w-4 h-4" />
                      <span>Team Invitation</span>
                    </div>
                    <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                      Activate your account
                    </h1>
                    <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5">
                      {urlInviteDoc
                        ? `Join ${urlInviteDoc.companyName} as ${urlInviteDoc.role}. Set your password below.`
                        : 'Set your own private password to join your company workspace.'}
                    </p>
                  </div>

                  {inviteError && (
                    <div
                      role="alert"
                      className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/80 text-xs sm:text-sm font-semibold text-red-700 dark:text-red-300 space-y-1"
                    >
                      <div className="flex items-start gap-2.5">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{inviteError}</span>
                      </div>
                      {renderEmailProviderRecoveryActions(inviteError)}
                    </div>
                  )}

                  <form onSubmit={handleUrlInviteActivation} className="space-y-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                        Invited Email Address
                      </label>
                      <input
                        type="email"
                        required
                        value={inviteEmail}
                        onChange={e => setInviteEmail(e.target.value)}
                        readOnly={Boolean(urlInviteParams.email)}
                        className="w-full min-h-[46px] px-3.5 py-2.5 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                        Your Full Name
                      </label>
                      <input
                        type="text"
                        value={inviteFullName}
                        onChange={e => setInviteFullName(e.target.value)}
                        placeholder="Confirm your full name"
                        className="w-full min-h-[46px] px-3.5 py-2.5 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                          Set Password <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="password"
                          required
                          value={invitePassword}
                          onChange={e => setInvitePassword(e.target.value)}
                          placeholder="8+ chars, letter & number"
                          className="w-full min-h-[46px] px-3.5 py-2.5 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                          Confirm Password <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="password"
                          required
                          value={inviteConfirmPassword}
                          onChange={e => setInviteConfirmPassword(e.target.value)}
                          placeholder="Re-enter password"
                          className="w-full min-h-[46px] px-3.5 py-2.5 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={inviteSubmitting}
                      className="w-full min-h-[48px] py-3 px-5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-bold rounded-xl shadow-sm transition-all flex items-center justify-center gap-2"
                    >
                      {inviteSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                      <span>Activate &amp; Join Workspace</span>
                    </button>

                    <button
                      type="button"
                      disabled={signInSubmitting}
                      onClick={handleGoogleSignIn}
                      className="w-full min-h-[44px] py-2.5 px-4 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-sm font-semibold rounded-xl transition-colors"
                    >
                      Or accept with Google ({inviteEmail || 'matching email'})
                    </button>
                  </form>
                </div>
              ) : (
                <>
                  <div className="mb-6">
                    <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                      {activeTab === 'signin'
                        ? 'Sign in to your workspace'
                        : activeTab === 'signup'
                        ? 'Create business workspace'
                        : 'Reset your password'}
                    </h1>
                    <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5">
                      {activeTab === 'signin'
                        ? 'Cloud-synced Punch Clock, personal timecards, and Admin Console across every device.'
                        : activeTab === 'signup'
                        ? 'Create your real cloud company workspace and primary owner Administrator account.'
                        : 'Enter your account email and we will send you a password reset link.'}
                    </p>
                  </div>

                  {/* Segmented Control */}
                  <div className="grid grid-cols-2 gap-1.5 p-1.5 bg-slate-100 dark:bg-slate-800/90 rounded-2xl mb-6">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('signin');
                        setSignInError('');
                      }}
                      className={`min-h-[44px] py-2 px-3 text-xs sm:text-sm font-bold rounded-xl transition-all whitespace-nowrap ${
                        activeTab === 'signin' || activeTab === 'reset'
                          ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('signup');
                        setSignUpError('');
                        setSignUpEmailInUse(false);
                      }}
                      className={`min-h-[44px] py-2 px-3 text-xs sm:text-sm font-bold rounded-xl transition-all whitespace-nowrap ${
                        activeTab === 'signup'
                          ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Create Business Account
                    </button>
                  </div>

                  {activeTab === 'signin' && (
                    <form onSubmit={handleSignInSubmit} className="space-y-4" noValidate>
                      {signInError && (
                        <div
                          role="alert"
                          className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/80 text-xs sm:text-sm font-semibold text-red-700 dark:text-red-300 space-y-1"
                        >
                          <div className="flex items-start gap-2.5">
                            <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                            <span>{signInError}</span>
                          </div>
                          {renderEmailProviderRecoveryActions(signInError)}
                        </div>
                      )}

                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                          Work Email <span className="text-red-600 dark:text-red-400">*</span>
                        </label>
                        <input
                          type="email"
                          required
                          autoComplete="email"
                          value={emailInput}
                          onChange={e => setEmailInput(e.target.value)}
                          placeholder="you@company.com"
                          className="w-full min-h-[46px] px-3.5 py-2.5 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 transition-colors"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                            Password <span className="text-red-600 dark:text-red-400">*</span>
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setResetEmail(emailInput.includes('@') ? emailInput : '');
                              setResetError('');
                              setResetMessage('');
                              setActiveTab('reset');
                            }}
                            className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                          >
                            Forgot password?
                          </button>
                        </div>
                        <div className="relative">
                          <input
                            type={showSignInPassword ? 'text' : 'password'}
                            required
                            autoComplete="current-password"
                            value={signInPassword}
                            onChange={e => setSignInPassword(e.target.value)}
                            placeholder="Enter password"
                            className="w-full min-h-[46px] pl-3.5 pr-12 py-2.5 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 transition-colors"
                          />
                          <button
                            type="button"
                            onClick={() => setShowSignInPassword(!showSignInPassword)}
                            className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg transition-colors"
                            aria-label={showSignInPassword ? 'Hide password' : 'Show password'}
                          >
                            {showSignInPassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <label className="inline-flex items-center gap-2.5 min-h-[40px] text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={rememberMe}
                            onChange={e => setRememberMe(e.target.checked)}
                            className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500"
                          />
                          <span>Keep me signed in on this device</span>
                        </label>
                      </div>

                      <button
                        type="submit"
                        disabled={signInSubmitting}
                        className="w-full min-h-[48px] py-3 px-5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 active:scale-[0.99] text-white text-sm font-bold rounded-xl shadow-sm transition-all flex items-center justify-center gap-2"
                      >
                        {signInSubmitting ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : null}
                        <span>{signInSubmitting ? 'Signing in...' : 'Sign In to Workspace'}</span>
                        {!signInSubmitting && <ChevronRight className="w-4 h-4" />}
                      </button>

                      {isFirebaseConfigured && (
                        <>
                          <div className="relative py-2">
                            <div className="absolute inset-0 flex items-center">
                              <div className="w-full border-t border-slate-200 dark:border-slate-800" />
                            </div>
                            <div className="relative flex justify-center text-xs">
                              <span className="px-3 bg-white dark:bg-slate-900 text-slate-400 font-medium">
                                or continue with
                              </span>
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={signInSubmitting}
                            onClick={handleGoogleSignIn}
                            className="w-full min-h-[46px] py-2.5 px-4 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-sm font-bold rounded-xl transition-colors flex items-center justify-center gap-2.5"
                          >
                            <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                              <path
                                fill="#4285F4"
                                d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                              />
                              <path
                                fill="#34A853"
                                d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
                              />
                              <path
                                fill="#FBBC05"
                                d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z"
                              />
                              <path
                                fill="#EA4335"
                                d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                              />
                            </svg>
                            <span>Continue with Google</span>
                          </button>
                        </>
                      )}
                    </form>
                  )}

                  {activeTab === 'reset' && (
                    <form onSubmit={handleResetSubmit} className="space-y-4" noValidate>
                      {resetError && (
                        <div
                          role="alert"
                          className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/80 text-xs sm:text-sm font-semibold text-red-700 dark:text-red-300 space-y-1"
                        >
                          <div className="flex items-start gap-2.5">
                            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>{resetError}</span>
                          </div>
                          {renderEmailProviderRecoveryActions(resetError)}
                        </div>
                      )}
                      {resetMessage && (
                        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 text-xs sm:text-sm font-semibold text-emerald-700 dark:text-emerald-300 flex items-start gap-2.5">
                          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{resetMessage}</span>
                        </div>
                      )}

                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                          Account Email Address <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="email"
                          required
                          value={resetEmail}
                          onChange={e => setResetEmail(e.target.value)}
                          placeholder="you@company.com"
                          className="w-full min-h-[46px] px-3.5 py-2.5 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={resetSubmitting}
                        className="w-full min-h-[48px] py-3 px-5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-bold rounded-xl shadow-sm transition-all flex items-center justify-center gap-2"
                      >
                        {resetSubmitting ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Mail className="w-4 h-4" />
                        )}
                        <span>Send Password Reset Link</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveTab('signin')}
                        className="w-full py-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400"
                      >
                        ← Back to Sign In
                      </button>
                    </form>
                  )}

                  {activeTab === 'signup' && (
                    <form onSubmit={handleSignUpSubmit} className="space-y-4" noValidate>
                      {signUpError && (
                        <div
                          role="alert"
                          className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/80 text-xs sm:text-sm font-semibold text-red-700 dark:text-red-300 space-y-2"
                        >
                          <div className="flex items-start gap-2.5">
                            <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                            <span>{signUpError}</span>
                          </div>
                          {renderEmailProviderRecoveryActions(signUpError)}
                          {signUpEmailInUse && (
                            <div className="flex items-center gap-3 pl-6 text-xs">
                              <button
                                type="button"
                                onClick={() => {
                                  setEmailInput(ownerEmail);
                                  setActiveTab('signin');
                                }}
                                className="font-bold underline text-red-700 dark:text-red-300"
                              >
                                Sign in instead
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setResetEmail(ownerEmail);
                                  setActiveTab('reset');
                                }}
                                className="font-bold underline text-red-700 dark:text-red-300"
                              >
                                Reset password
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                          Company Name <span className="text-red-600 dark:text-red-400">*</span>
                        </label>
                        <input
                          type="text"
                          required
                          value={companyName}
                          onChange={e => setCompanyName(e.target.value)}
                          placeholder="e.g. Acme Logistics"
                          className="w-full min-h-[46px] px-3.5 py-2.5 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-colors"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                            Your Full Name <span className="text-red-600 dark:text-red-400">*</span>
                          </label>
                          <input
                            type="text"
                            required
                            value={ownerFullName}
                            onChange={e => setOwnerFullName(e.target.value)}
                            placeholder="Jordan Smith"
                            className="w-full min-h-[46px] px-3.5 py-2.5 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-colors"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                            Work Email <span className="text-red-600 dark:text-red-400">*</span>
                          </label>
                          <input
                            type="email"
                            required
                            autoComplete="email"
                            value={ownerEmail}
                            onChange={e => setOwnerEmail(e.target.value)}
                            placeholder="owner@company.com"
                            className="w-full min-h-[46px] px-3.5 py-2.5 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-colors"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                            Password <span className="text-red-600 dark:text-red-400">*</span>
                          </label>
                          <div className="relative">
                            <input
                              type={showSignUpPassword ? 'text' : 'password'}
                              required
                              autoComplete="new-password"
                              value={signUpPassword}
                              onChange={e => setSignUpPassword(e.target.value)}
                              placeholder="8+ chars, letter & number"
                              className="w-full min-h-[46px] pl-3.5 pr-11 py-2.5 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-colors"
                            />
                            <button
                              type="button"
                              onClick={() => setShowSignUpPassword(!showSignUpPassword)}
                              className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg"
                              aria-label={showSignUpPassword ? 'Hide password' : 'Show password'}
                            >
                              {showSignUpPassword ? (
                                <EyeOff className="w-4 h-4" />
                              ) : (
                                <Eye className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                            Confirm Password <span className="text-red-600 dark:text-red-400">*</span>
                          </label>
                          <input
                            type={showSignUpPassword ? 'text' : 'password'}
                            required
                            autoComplete="new-password"
                            value={confirmPassword}
                            onChange={e => setConfirmPassword(e.target.value)}
                            placeholder="Re-enter password"
                            className="w-full min-h-[46px] px-3.5 py-2.5 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-colors"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                          Company Timezone <span className="text-red-600 dark:text-red-400">*</span>
                        </label>
                        <select
                          value={timezone}
                          onChange={e => setTimezone(e.target.value)}
                          className="w-full min-h-[46px] px-3.5 py-2.5 text-sm font-medium border border-slate-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-colors"
                        >
                          {TIMEZONES.map(tz => (
                            <option key={tz} value={tz}>
                              {tz}
                            </option>
                          ))}
                        </select>
                      </div>

                      <button
                        type="submit"
                        disabled={signUpSubmitting}
                        className="w-full min-h-[48px] py-3 px-5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 active:scale-[0.99] text-white text-sm font-bold rounded-xl shadow-sm transition-all flex items-center justify-center gap-2"
                      >
                        {signUpSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                        <span>
                          {signUpSubmitting ? 'Creating Cloud Workspace...' : 'Create Business Account'}
                        </span>
                        {!signUpSubmitting && <ChevronRight className="w-4 h-4" />}
                      </button>

                      {isFirebaseConfigured && (
                        <button
                          type="button"
                          disabled={signUpSubmitting || signInSubmitting}
                          onClick={handleGoogleSignIn}
                          className="w-full min-h-[44px] py-2.5 px-4 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-bold rounded-xl transition-colors"
                        >
                          Or create workspace with Google
                        </button>
                      )}
                    </form>
                  )}
                </>
              )}
            </div>

            <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2 flex-wrap">
              <span>
                {activeTab === 'signin'
                  ? 'Invited employees: open the invite link sent by your administrator.'
                  : 'Creates an empty, isolated cloud workspace — zero demo data mixed in.'}
              </span>
              <button
                type="button"
                onClick={() => onNavigate('/')}
                className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
              >
                Use guest sheet →
              </button>
            </div>
          </div>

          {/* Left Column: Platform Value + Separated Local Demo Sandbox */}
          <div className="order-2 lg:order-1 lg:col-span-6 bg-slate-900 dark:bg-slate-900/90 text-white border border-slate-800 rounded-3xl p-6 sm:p-8 lg:p-10 flex flex-col justify-between gap-8">
            <div className="space-y-6">
              <div className="space-y-3">
                <p className="text-xs font-semibold text-indigo-400 tracking-wide">
                  Multi-Device Cloud Time &amp; Attendance
                </p>
                <h2 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold tracking-tight leading-tight [text-wrap:balance]">
                  Every shift, break, and approval synced securely across every device.
                </h2>
                <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
                  Built for dispatchers, managers, and field teams who need durable cloud accounts, instant punch tracking, automated overtime calculation, and audit-ready PDF exports.
                </p>
              </div>

              <div className="space-y-3.5 pt-2 border-t border-slate-800">
                <div className="flex items-start gap-3">
                  <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="text-xs sm:text-sm text-slate-300">
                    <strong className="text-white font-semibold">Real Firebase Auth &amp; Firestore RBAC</strong> — Passwords stay strictly in Firebase Auth; permissions are enforced server-side.
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <Building2 className="w-5 h-5 text-indigo-400 shrink-0 mt-0.5" />
                  <div className="text-xs sm:text-sm text-slate-300">
                    <strong className="text-white font-semibold">Live multi-device sync &amp; audit trail</strong> — Changes appear across phones and desktops immediately with immutable audit logging.
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <FileSpreadsheet className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                  <div className="text-xs sm:text-sm text-slate-300">
                    <strong className="text-white font-semibold">Payroll CSV, Excel &amp; Vector PDF</strong> — Export signed A4 timesheets or multi-department payroll summaries in one click.
                  </div>
                </div>
              </div>
            </div>

            {/* Clearly Isolated Local Demo Sandbox (Collapsible) */}
            <div className="pt-5 border-t border-slate-800 space-y-3">
              <button
                type="button"
                onClick={() => setShowDemoSandbox(prev => !prev)}
                className="w-full flex items-center justify-between gap-2 text-left group"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-slate-400" />
                    <h3 className="text-sm font-bold text-slate-200 group-hover:text-white transition-colors">
                      Explore Local Demo Sandbox (Offline Sample Data)
                    </h3>
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Isolated browser-only preview · Separate from real cloud accounts
                  </p>
                </div>
                {showDemoSandbox ? (
                  <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                )}
              </button>

              {showDemoSandbox && (
                <div className="divide-y divide-slate-800/90 border-y border-slate-800/90">
                  {DEMO_ACCOUNTS.map(item => (
                    <div
                      key={item.user}
                      className="py-2.5 flex items-center justify-between gap-3 text-slate-300"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs sm:text-sm">
                          <span className="font-mono font-bold text-indigo-300">
                            {item.user}
                          </span>
                          <span aria-hidden="true" className="text-slate-600">·</span>
                          <span className="font-semibold text-white">{item.name}</span>
                          <span aria-hidden="true" className="text-slate-600">·</span>
                          <span className="text-xs text-slate-400">{item.role}</span>
                        </div>
                        <span className="text-[11px] text-slate-400 line-clamp-1">
                          {item.summary}
                        </span>
                      </div>

                      {item.role !== 'Inactive' && (
                        <button
                          type="button"
                          onClick={() => launchDemoAccount(item.user)}
                          className="min-h-[34px] px-3 py-1 text-xs font-bold text-white bg-slate-800 hover:bg-indigo-600 rounded-lg transition-colors whitespace-nowrap shrink-0"
                        >
                          Try Demo
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
