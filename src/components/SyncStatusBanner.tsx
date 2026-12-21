import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  CloudOff,
  Loader2,
  Mail,
  RefreshCw,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  type CloudAuthState,
  getCloudAuthState,
  markMigrationPromptSeen,
  migrateLocalDataToCloud,
  resendVerificationEmail,
  retryLastCloudSync,
  subscribeCloudAuthState,
} from '../services/cloudStore';
import { isCloudRuntimeActive, type LocalLegacyDataSummary } from '../services/dataStore';
import type { AppUser, Company, MigrationReport } from '../types/timeclock';

// ============================================================================
// COMPACT SYNC STATUS & EMAIL VERIFICATION BANNER
// ============================================================================

export function SyncStatusBanner() {
  const [cloudState, setCloudState] = useState<CloudAuthState>(() => getCloudAuthState());
  const [isRetrying, setIsRetrying] = useState(false);
  const [resendState, setResendState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [resendMsg, setResendMsg] = useState('');
  const [dismissedVerifyBanner, setDismissedVerifyBanner] = useState(false);

  useEffect(() => {
    return subscribeCloudAuthState(setCloudState);
  }, []);

  if (!isCloudRuntimeActive() || cloudState.phase !== 'ready') {
    return null;
  }

  const { syncStatus, firebaseUser } = cloudState;
  const showVerifyNotice =
    Boolean(firebaseUser) &&
    !firebaseUser?.emailVerified &&
    !dismissedVerifyBanner;

  const showSyncBar =
    syncStatus.state === 'loading' ||
    syncStatus.state === 'saving' ||
    syncStatus.state === 'offline' ||
    syncStatus.state === 'error';

  if (!showVerifyNotice && !showSyncBar) {
    return null;
  }

  const handleRetry = async () => {
    setIsRetrying(true);
    try {
      await retryLastCloudSync();
    } finally {
      setIsRetrying(false);
    }
  };

  const handleResend = async () => {
    setResendState('sending');
    setResendMsg('');
    const res = await resendVerificationEmail();
    if ('error' in res) {
      setResendState('error');
      setResendMsg(res.error);
    } else {
      setResendState('sent');
      setResendMsg('Verification email sent. Check your inbox and spam folder.');
    }
  };

  return (
    <div className="space-y-2 mb-4 print:hidden">
      {showSyncBar && (
        <div
          role={syncStatus.state === 'error' ? 'alert' : 'status'}
          className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 flex-wrap ${
            syncStatus.state === 'error'
              ? 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
              : syncStatus.state === 'offline'
              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300'
              : 'bg-indigo-50/70 dark:bg-indigo-950/40 border-indigo-200/80 dark:border-indigo-900 text-indigo-700 dark:text-indigo-300'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {syncStatus.state === 'loading' || syncStatus.state === 'saving' ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : syncStatus.state === 'offline' ? (
              <CloudOff className="w-4 h-4 shrink-0" />
            ) : syncStatus.state === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <Cloud className="w-4 h-4 shrink-0" />
            )}
            <span className="truncate">
              {syncStatus.message ||
                (syncStatus.state === 'saving'
                  ? 'Saving changes to cloud...'
                  : syncStatus.state === 'loading'
                  ? 'Loading cloud workspace...'
                  : 'Cloud sync notice')}
            </span>
          </div>

          {syncStatus.state === 'error' && syncStatus.retryable && (
            <button
              type="button"
              disabled={isRetrying}
              onClick={handleRetry}
              className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRetrying ? 'animate-spin' : ''}`} />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      {showVerifyNotice && (
        <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/80 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <Mail className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              <strong className="font-bold">Verify your email:</strong> Confirm{' '}
              <span className="font-mono">{firebaseUser?.email}</span> to keep account recovery active.
              {resendMsg && (
                <span className="ml-2 font-semibold text-emerald-700 dark:text-emerald-400">
                  {resendMsg}
                </span>
              )}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={resendState === 'sending'}
              onClick={handleResend}
              className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-bold transition-colors"
            >
              {resendState === 'sending'
                ? 'Sending...'
                : resendState === 'sent'
                ? 'Sent'
                : 'Resend Verification'}
            </button>
            <button
              type="button"
              onClick={() => setDismissedVerifyBanner(true)}
              className="p-1 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 rounded-lg"
              aria-label="Dismiss verification notice"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// ONE-TIME IDEMPOTENT GUEST / LOCAL DATA MIGRATION MODAL
// ============================================================================

interface MigrationModalProps {
  company: Company;
  profile: AppUser;
  summary: LocalLegacyDataSummary;
  onClose: () => void;
}

export function MigrationModal({ company, profile, summary, onClose }: MigrationModalProps) {
  const [includeGuestSheet, setIncludeGuestSheet] = useState(summary.guestWorkedRowsCount > 0);
  const [includeLegacyRecords, setIncludeLegacyRecords] = useState(summary.legacyLocalRecordsCount > 0);
  const [isMigrating, setIsMigrating] = useState(false);
  const [report, setReport] = useState<MigrationReport | null>(null);
  const guestCompanyLabel = summary.guestEntries[0]?.companyName || 'your guest sheet';

  const handleSkip = () => {
    markMigrationPromptSeen(profile.id);
    onClose();
  };

  const handleImport = async () => {
    setIsMigrating(true);
    try {
      const result = await migrateLocalDataToCloud({
        company,
        profile,
        summary,
        includeGuestSheet,
        includeLegacyRecords,
      });
      setReport(result);
      if (result.failed === 0) {
        markMigrationPromptSeen(profile.id);
      }
    } finally {
      setIsMigrating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-xl space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <UploadCloud className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
                Import Local Timesheet Data?
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Found saved records on this browser that can be copied to {company.name}.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSkip}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!report ? (
          <>
            <div className="space-y-2.5">
              {summary.guestWorkedRowsCount > 0 && (
                <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeGuestSheet}
                    onChange={e => setIncludeGuestSheet(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <div className="text-xs sm:text-sm">
                    <div className="font-bold text-slate-900 dark:text-white">
                      Guest Timesheet Entries ({summary.guestWorkedRowsCount} day
                      {summary.guestWorkedRowsCount === 1 ? '' : 's'})
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Saved locally for {guestCompanyLabel}. Imported under your cloud profile.
                    </p>
                  </div>
                </label>
              )}

              {summary.legacyLocalRecordsCount > 0 && (
                <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeLegacyRecords}
                    onChange={e => setIncludeLegacyRecords(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <div className="text-xs sm:text-sm">
                    <div className="font-bold text-slate-900 dark:text-white">
                      Previous Browser Time Records ({summary.legacyLocalRecordsCount})
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Non-demo records previously stored in this browser. Duplicates are automatically skipped.
                    </p>
                  </div>
                </label>
              )}
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              This import is idempotent and will never overwrite existing cloud entries. Your local guest sheet stays intact.
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={isMigrating}
                onClick={handleSkip}
                className="min-h-[42px] px-4 py-2 text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
              >
                Skip for Now
              </button>
              <button
                type="button"
                disabled={isMigrating || (!includeGuestSheet && !includeLegacyRecords)}
                onClick={handleImport}
                className="min-h-[42px] px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs sm:text-sm font-bold rounded-xl shadow-xs transition-colors inline-flex items-center gap-2"
              >
                {isMigrating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Importing...</span>
                  </>
                ) : (
                  <span>Import to Cloud</span>
                )}
              </button>
            </div>
          </>
        ) : (
          <div className="space-y-4">
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                <span>Migration Summary</span>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40">
                  <div className="text-lg font-extrabold text-emerald-700 dark:text-emerald-300 tabular-nums">
                    {report.imported}
                  </div>
                  <div className="text-[11px] font-semibold text-emerald-700/80 dark:text-emerald-400">
                    Imported
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-900">
                  <div className="text-lg font-extrabold text-slate-700 dark:text-slate-200 tabular-nums">
                    {report.skipped}
                  </div>
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Skipped
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/40">
                  <div className="text-lg font-extrabold text-red-700 dark:text-red-300 tabular-nums">
                    {report.failed}
                  </div>
                  <div className="text-[11px] font-semibold text-red-600 dark:text-red-400">
                    Failed
                  </div>
                </div>
              </div>
              {report.errors.length > 0 && (
                <ul className="text-xs text-red-600 dark:text-red-400 list-disc pl-5 pt-2 space-y-0.5">
                  {report.errors.slice(0, 4).map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  markMigrationPromptSeen(profile.id);
                  onClose();
                }}
                className="min-h-[42px] px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold rounded-xl transition-colors"
              >
                Continue to Workspace
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
