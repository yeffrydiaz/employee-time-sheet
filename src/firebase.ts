import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  initializeFirestore,
  memoryLocalCache,
  setLogLevel,
  collection,
  doc,
  setDoc,
  getDocs,
  serverTimestamp,
  query,
  where,
  disableNetwork,
  enableNetwork,
} from 'firebase/firestore';

const rawApiKey = import.meta.env.VITE_FIREBASE_API_KEY || '';
const rawProjectId = import.meta.env.VITE_FIREBASE_PROJECT_ID || '';

export const isFirebaseConfigured = Boolean(
  rawApiKey &&
    rawApiKey !== 'AIzaSyDemoPlaceholderKeyForLocalDev00000' &&
    rawProjectId &&
    rawProjectId !== 'demo-timesheet-project'
);

const firebaseConfig = {
  projectId: rawProjectId || 'demo-timesheet-project',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:000000000000:web:000000000000',
  apiKey: rawApiKey || 'AIzaSyDemoPlaceholderKeyForLocalDev00000',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'demo-timesheet-project.firebaseapp.com',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'demo-timesheet-project.appspot.com',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '000000000000',
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

const dbId = import.meta.env.VITE_FIREBASE_DATABASE_ID;
// Use memoryLocalCache to prevent stale/bloated IndexedDB write queues from replaying and exhausting write bandwidth
export const db = initializeFirestore(
  app,
  { localCache: memoryLocalCache() },
  dbId && dbId !== 'default' ? dbId : undefined
);

// Suppress verbose internal Firestore stream retry noise when rate-limited
try {
  setLogLevel('silent');
} catch {}

export const googleProvider = new GoogleAuthProvider();

// ============================================================================
// EXPONENTIAL BACKOFF, DEDUPLICATION & WRITE RATE-LIMITER FOR FIRESTORE
// ============================================================================

const BACKOFF_STORAGE_KEY = 'tsm_firestore_write_backoff_state_v1';
const SYNC_HASH_PREFIX = 'tsm_firestore_synced_hash_v1_';
const DEBOUNCE_DELAY_MS = 3500; // Wait 3.5s after user stops typing/editing
const MIN_WRITE_INTERVAL_MS = 10000; // Max 1 write per 10s per document
const BASE_BACKOFF_MS = 15000; // 15s initial exponential backoff on resource-exhausted
const MAX_BACKOFF_MS = 300000; // 5m max backoff ceiling

interface BackoffState {
  attempt: number;
  cooldownUntil: number;
}

let networkDisabled = false;
let lastWriteTimestampByDoc: Record<string, number> = {};
let pendingTimersByDoc: Record<string, number> = {};

function getBackoffState(): BackoffState {
  if (typeof window === 'undefined') return { attempt: 0, cooldownUntil: 0 };
  try {
    const raw = sessionStorage.getItem(BACKOFF_STORAGE_KEY) || localStorage.getItem(BACKOFF_STORAGE_KEY);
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
  const cooldownUntil = Date.now() + delayMs;
  saveBackoffState({ attempt: nextAttempt, cooldownUntil });

  // Halt Firestore's internal WriteStream immediately so it stops hammering the backend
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

/**
 * Computes a fast deterministic hash of the canonical timesheet payload
 * (ignoring transient fields like `lastModified`) so unchanged data is never re-written.
 */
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

  // Skip completely if content has not changed since last cloud sync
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

    // Re-verify hash before writing
    const latestHash = computeTimesheetContentHash(payload);
    if (latestHash === getLastSyncedHash(uid, docId)) {
      return;
    }

    const ready = await ensureNetworkEnabledIfReady();
    if (!ready) {
      // Reschedule after cooldown window
      scheduleTimesheetCloudSync(params);
      return;
    }

    try {
      lastWriteTimestampByDoc[docId] = Date.now();
      const timesheetRef = doc(db, 'users', uid, 'timesheets', docId);
      const serializedData = JSON.stringify(payload);

      // Guard against 1MB Firestore document limit in firestore.rules
      if (serializedData.length > 900000) {
        return;
      }

      // Strictly adhere to firestore.rules allowed fields: ['userId', 'companyName', 'weekOf', 'data', 'updatedAt']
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
        // Reschedule write automatically with exponential backoff
        scheduleTimesheetCloudSync(params);
      }
    }
  }, delay);
}

