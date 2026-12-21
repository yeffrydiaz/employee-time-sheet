import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
} from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  memoryLocalCache,
  setLogLevel,
  collection,
  doc,
  setDoc,
  getDocFromServer,
  getDocs,
  serverTimestamp,
  query,
  where,
  disableNetwork,
  enableNetwork,
  type Firestore,
} from 'firebase/firestore';
import appletFirebaseConfig from '../firebase-applet-config.json';

const rawApiKey = appletFirebaseConfig.apiKey || import.meta.env.VITE_FIREBASE_API_KEY || '';
const rawProjectId = appletFirebaseConfig.projectId || import.meta.env.VITE_FIREBASE_PROJECT_ID || '';

export const isFirebaseConfigured = Boolean(
  rawApiKey &&
    rawApiKey !== 'AIzaSyDemoPlaceholderKeyForLocalDev00000' &&
    rawProjectId &&
    rawProjectId !== 'demo-timesheet-project'
);

export const firebaseConfig = {
  projectId: rawProjectId,
  appId: appletFirebaseConfig.appId || import.meta.env.VITE_FIREBASE_APP_ID || '',
  apiKey: rawApiKey,
  authDomain: appletFirebaseConfig.authDomain || import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  storageBucket: appletFirebaseConfig.storageBucket || import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId:
    appletFirebaseConfig.messagingSenderId || import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  firestoreDatabaseId:
    appletFirebaseConfig.firestoreDatabaseId || import.meta.env.VITE_FIREBASE_DATABASE_ID || '(default)',
};

export const app = initializeApp({
  projectId: firebaseConfig.projectId,
  appId: firebaseConfig.appId,
  apiKey: firebaseConfig.apiKey,
  authDomain: firebaseConfig.authDomain,
  storageBucket: firebaseConfig.storageBucket,
  messagingSenderId: firebaseConfig.messagingSenderId,
});

export const auth = getAuth(app);

// Default to persistent local auth across refreshes
setPersistence(auth, browserLocalPersistence).catch(() => {});

export async function applyAuthPersistence(rememberMe: boolean): Promise<void> {
  try {
    await setPersistence(
      auth,
      rememberMe ? browserLocalPersistence : browserSessionPersistence
    );
  } catch {
    // Fallback gracefully in restricted environments
  }
}

const resolvedDbId =
  firebaseConfig.firestoreDatabaseId &&
  firebaseConfig.firestoreDatabaseId !== '(default)' &&
  firebaseConfig.firestoreDatabaseId !== 'default'
    ? firebaseConfig.firestoreDatabaseId
    : undefined;

function createFirestoreInstance(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      resolvedDbId
    );
  } catch {
    return initializeFirestore(app, { localCache: memoryLocalCache() }, resolvedDbId);
  }
}

export const db = createFirestoreInstance();

try {
  setLogLevel('error');
} catch {}

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// ============================================================================
// STRUCTURED FIRESTORE ERROR HANDLING & STARTUP CONNECTION VERIFICATION
// ============================================================================

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  };
}

export function formatFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  return {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map(provider => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo = formatFirestoreError(error, operationType, path);
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function getFriendlyFirebaseError(error: unknown, fallback = 'An unexpected error occurred.'): string {
  const code = (error as { code?: string })?.code || '';
  const msg = error instanceof Error ? error.message : String(error || '');

  if (code === 'auth/email-already-in-use' || msg.includes('email-already-in-use')) {
    return 'An account with this email already exists. Please sign in or use Forgot Password.';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    msg.includes('invalid-credential')
  ) {
    return 'Invalid email or password. Please check your credentials and try again.';
  }
  if (code === 'auth/invalid-email') {
    return 'Please enter a valid email address.';
  }
  if (code === 'auth/weak-password') {
    return 'Password is too weak. Use at least 8 characters with letters and numbers.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many failed attempts. Please wait a few minutes or reset your password.';
  }
  if (code === 'auth/requires-recent-login') {
    return 'For security, please re-enter your password or sign in again before making this change.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Email/Password sign-in is not enabled yet in Firebase Console (Authentication → Sign-in method). Please enable it or use Sign in with Google.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Sign-in window was closed before completing.';
  }
  if (code === 'auth/network-request-failed' || msg.includes('network')) {
    return 'Network connection error. Please check your internet connection and retry.';
  }
  if (code === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
    return 'Permission denied. Your account may not have access to this workspace or action.';
  }
  if (code === 'unavailable' || msg.includes('offline')) {
    return 'Cloud database is temporarily unreachable. Your connection appears offline.';
  }
  return fallback;
}

// Verify Firestore connectivity on startup without failing on expected permission-denied
async function testConnection() {
  if (!isFirebaseConfigured) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration: Firestore client is offline.');
    }
  }
}
void testConnection();

// ============================================================================
// STANDALONE LANDING SHEET CLOUD SYNC (PRESERVED & RATE-LIMITED)
// ============================================================================

const BACKOFF_STORAGE_KEY = 'tsm_firestore_write_backoff_state_v1';
const SYNC_HASH_PREFIX = 'tsm_firestore_synced_hash_v1_';
const DEBOUNCE_DELAY_MS = 3500;
const MIN_WRITE_INTERVAL_MS = 10000;
const BASE_BACKOFF_MS = 15000;
const MAX_BACKOFF_MS = 300000;

interface BackoffState {
  attempt: number;
  cooldownUntil: number;
}

let networkDisabled = false;
const lastWriteTimestampByDoc: Record<string, number> = {};
const pendingTimersByDoc: Record<string, number> = {};

function getBackoffState(): BackoffState {
  if (typeof window === 'undefined') return { attempt: 0, cooldownUntil: 0 };
  try {
    const raw =
      sessionStorage.getItem(BACKOFF_STORAGE_KEY) || localStorage.getItem(BACKOFF_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed.attempt === 'number' && typeof parsed.cooldownUntil === 'number') {
        return parsed;
      }
    }
  } catch {}
  return { attempt: 0, cooldownUntil: 0 };
}

function saveBackoffState(state: BackoffState): void {
  if (typeof window === 'undefined') return;
  try {
    const serialized = JSON.stringify(state);
    sessionStorage.setItem(BACKOFF_STORAGE_KEY, serialized);
    localStorage.setItem(BACKOFF_STORAGE_KEY, serialized);
  } catch {}
}

function resetBackoffState(): void {
  saveBackoffState({ attempt: 0, cooldownUntil: 0 });
}

function recordResourceExhaustedError(): number {
  const current = getBackoffState();
  const nextAttempt = Math.min(current.attempt + 1, 8);
  const expDelay = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, nextAttempt - 1));
  const jitter = Math.floor(Math.random() * 3000);
  const delayMs = expDelay + jitter;
  saveBackoffState({ attempt: nextAttempt, cooldownUntil: Date.now() + delayMs });

  if (!networkDisabled) {
    networkDisabled = true;
    disableNetwork(db).catch(() => {});
  }
  return delayMs;
}

async function ensureNetworkEnabledIfReady(): Promise<boolean> {
  if (!isFirebaseConfigured) return false;
  const { cooldownUntil } = getBackoffState();
  if (Date.now() < cooldownUntil) {
    if (!networkDisabled) {
      networkDisabled = true;
      disableNetwork(db).catch(() => {});
    }
    return false;
  }
  if (networkDisabled) {
    try {
      await enableNetwork(db);
      networkDisabled = false;
    } catch {
      return false;
    }
  }
  return true;
}

function isResourceExhaustedOrQuotaError(err: unknown): boolean {
  if (!err) return false;
  const code = (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message : String(err);
  return (
    code === 'resource-exhausted' ||
    msg.includes('resource-exhausted') ||
    msg.includes('maximum bandwidth') ||
    msg.includes('Quota exceeded')
  );
}

export function computeTimesheetContentHash(payload: Record<string, any>): string {
  const canonical = {
    companyName: payload.companyName || '',
    name: payload.name || '',
    employeeEmail: payload.employeeEmail || '',
    weekOf: payload.weekOf || payload.periodStart || '',
    records: Array.isArray(payload.records)
      ? payload.records.map((r: any) => ({
          day: r.day || '',
          date: r.date || '',
          timeIn: r.timeIn || '',
          lunchStart: r.lunchStart || '',
          lunchEnd: r.lunchEnd || '',
          timeOut: r.timeOut || '',
          totalHours: r.totalHours || '',
          notes: r.notes || '',
        }))
      : [],
    signature: payload.signature || '',
    date: payload.date || '',
    recipientEmail: payload.recipientEmail || '',
    sentLogs: payload.sentLogs || [],
  };
  const str = JSON.stringify(canonical);
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function markTimesheetSyncedHash(uid: string, docId: string, payload: Record<string, any>): void {
  if (typeof window === 'undefined') return;
  try {
    const hash = computeTimesheetContentHash(payload);
    localStorage.setItem(`${SYNC_HASH_PREFIX}${uid}_${docId}`, hash);
  } catch {}
}

function getLastSyncedHash(uid: string, docId: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return localStorage.getItem(`${SYNC_HASH_PREFIX}${uid}_${docId}`);
  } catch {
    return null;
  }
}

export async function fetchCompanyTimesheetsFromCloud(
  uid: string,
  companyName: string
): Promise<Record<string, any> | null> {
  if (!isFirebaseConfigured || !uid || !companyName) return null;
  const ready = await ensureNetworkEnabledIfReady();
  if (!ready) return null;

  try {
    const q = query(
      collection(db, 'users', uid, 'timesheets'),
      where('companyName', '==', companyName)
    );
    const querySnapshot = await getDocs(q);
    const history: Record<string, any> = {};
    querySnapshot.forEach(docSnap => {
      const data = docSnap.data();
      if (data.data) {
        try {
          const parsed = JSON.parse(data.data);
          const weekKey = data.weekOf || data.periodStart || parsed.weekOf || parsed.periodStart;
          if (weekKey) {
            history[weekKey] = parsed;
            markTimesheetSyncedHash(uid, `${companyName}_${weekKey}`, parsed);
          }
        } catch {}
      }
    });
    resetBackoffState();
    return history;
  } catch (err) {
    if (isResourceExhaustedOrQuotaError(err)) {
      recordResourceExhaustedError();
    }
    return null;
  }
}

export function scheduleTimesheetCloudSync(params: {
  uid: string;
  companyName: string;
  periodStart: string;
  payload: Record<string, any>;
}): void {
  const { uid, companyName, periodStart, payload } = params;
  if (!isFirebaseConfigured || !uid || !companyName || !periodStart || typeof window === 'undefined') {
    return;
  }

  const docId = `${companyName}_${periodStart}`;
  const currentHash = computeTimesheetContentHash(payload);
  const lastHash = getLastSyncedHash(uid, docId);

  if (currentHash === lastHash) {
    return;
  }

  if (pendingTimersByDoc[docId]) {
    window.clearTimeout(pendingTimersByDoc[docId]);
    delete pendingTimersByDoc[docId];
  }

  const now = Date.now();
  const { cooldownUntil } = getBackoffState();
  const lastWrite = lastWriteTimestampByDoc[docId] || 0;
  const timeSinceLastWrite = now - lastWrite;

  const rateLimitWait = Math.max(DEBOUNCE_DELAY_MS, MIN_WRITE_INTERVAL_MS - timeSinceLastWrite);
  const backoffWait = cooldownUntil > now ? cooldownUntil - now : 0;
  const delay = Math.max(rateLimitWait, backoffWait);

  pendingTimersByDoc[docId] = window.setTimeout(async () => {
    delete pendingTimersByDoc[docId];

    const latestHash = computeTimesheetContentHash(payload);
    if (latestHash === getLastSyncedHash(uid, docId)) {
      return;
    }

    const ready = await ensureNetworkEnabledIfReady();
    if (!ready) {
      scheduleTimesheetCloudSync(params);
      return;
    }

    try {
      lastWriteTimestampByDoc[docId] = Date.now();
      const timesheetRef = doc(db, 'users', uid, 'timesheets', docId);
      const serializedData = JSON.stringify(payload);

      if (serializedData.length > 900000) {
        return;
      }

      await setDoc(timesheetRef, {
        userId: uid,
        companyName,
        weekOf: periodStart,
        data: serializedData,
        updatedAt: serverTimestamp(),
      });

      markTimesheetSyncedHash(uid, docId, payload);
      resetBackoffState();
    } catch (err) {
      if (isResourceExhaustedOrQuotaError(err)) {
        recordResourceExhaustedError();
        scheduleTimesheetCloudSync(params);
      }
    }
  }, delay);
}
