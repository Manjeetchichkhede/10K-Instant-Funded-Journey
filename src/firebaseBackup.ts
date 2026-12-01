import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  collection,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  writeBatch,
  query,
  where,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

// =============================================================================
// 1. FIREBASE INITIALIZATION
// =============================================================================
const app = initializeApp(firebaseConfig);
const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Validate connectivity to Firestore on startup
async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

// =============================================================================
// 2. STRUCTURED FIRESTORE ERROR HANDLING
// =============================================================================
enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// =============================================================================
// 3. TYPES & STRICT SANITIZATION (MATCHING firebase-blueprint.json & RULES)
// =============================================================================
export interface LocalTrade {
  id: string;
  date: string;
  direction: 'BUY' | 'SELL';
  session: 'London' | 'New York' | 'NY PM' | 'Asia';
  slPips: number;
  lotSize: number;
  confluences: boolean[];
  entryNotes: string;
  status: 'OPEN' | 'WIN' | 'LOSS' | 'BE';
  netPnl: number | null;
  reviewNotes: string;
  screenshot: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface LocalDailyAnalysisEntry {
  date: string;
  forecastImg: string | null;
  forecastUrl: string;
  forecastNotes: string;
  actualImg: string | null;
  actualUrl: string;
  actualNotes: string;
  accuracy:
    | 'Pending EOD Review'
    | 'Forecast Played Out'
    | 'Partial Delivery'
    | 'Bias Invalidated';
  updatedAt?: string;
}

export interface CloudUserInfo {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  emailVerified: boolean;
}

export interface CloudBackupMeta {
  exists: boolean;
  tradesCount: number;
  analysisCount: number;
  updatedAtIso: string | null;
  theme: 'light' | 'dark';
  autoSync: boolean;
  appVersion: string;
}

export interface SaveBackupInput {
  trades: LocalTrade[];
  dailyAnalysis: Record<string, LocalDailyAnalysisEntry>;
  theme: 'light' | 'dark';
  autoSync: boolean;
  appVersion: string;
}

export interface SaveBackupResult {
  tradesCount: number;
  analysisCount: number;
  omittedImages: number;
  meta: CloudBackupMeta;
}

export interface RestoreBackupResult {
  exists: boolean;
  trades: LocalTrade[];
  dailyAnalysis: Record<string, LocalDailyAnalysisEntry>;
  theme: 'light' | 'dark' | null;
  autoSync: boolean | null;
  meta: CloudBackupMeta;
}

const VALID_DIRECTIONS = new Set(['BUY', 'SELL']);
const VALID_SESSIONS = new Set(['London', 'New York', 'NY PM', 'Asia']);
const VALID_STATUSES = new Set(['OPEN', 'WIN', 'LOSS', 'BE']);
const VALID_ACCURACY = new Set([
  'Pending EOD Review',
  'Forecast Played Out',
  'Partial Delivery',
  'Bias Invalidated',
]);
const MAX_IMAGE_CHARS = 345000;
const DATE_KEY_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function sanitizeDocId(raw: unknown, fallbackPrefix: string, index: number): string {
  const str = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  if (str.length >= 1 && DOC_ID_RE.test(str)) {
    return str;
  }
  return `${fallbackPrefix}_${Date.now()}_${index}`.slice(0, 128);
}

function sanitizeDateKey(raw: unknown): string {
  const str = String(raw || '').trim();
  if (DATE_KEY_RE.test(str)) return str;
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function clampString(raw: unknown, maxLen: number): string {
  return String(raw ?? '').slice(0, maxLen);
}

function sanitizeConfluences(raw: unknown): [boolean, boolean, boolean, boolean, boolean] {
  const arr = Array.isArray(raw) ? raw : [];
  return [
    Boolean(arr[0]),
    Boolean(arr[1]),
    Boolean(arr[2]),
    Boolean(arr[3]),
    Boolean(arr[4]),
  ];
}

// Re-compress any oversized data URL so it always fits cleanly under the 350KB Firestore rule cap
async function fitImageForCloud(
  raw: unknown
): Promise<{ value: string | null; omitted: boolean }> {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { value: null, omitted: false };
  }
  const trimmed = raw.trim();
  if (trimmed.length <= MAX_IMAGE_CHARS) {
    return { value: trimmed, omitted: false };
  }
  if (!trimmed.startsWith('data:image/')) {
    return { value: null, omitted: true };
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = trimmed;
    });

    const qualities = [0.68, 0.52, 0.38];
    const maxDims = [1100, 900, 720];

    for (let i = 0; i < qualities.length; i++) {
      const maxDim = maxDims[i];
      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      if (w > maxDim || h > maxDim) {
        const ratio = Math.min(maxDim / w, maxDim / h);
        w = Math.max(1, Math.round(w * ratio));
        h = Math.max(1, Math.round(h * ratio));
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) break;
      ctx.drawImage(img, 0, 0, w, h);
      const out = canvas.toDataURL('image/jpeg', qualities[i]);
      if (out.length <= MAX_IMAGE_CHARS) {
        return { value: out, omitted: false };
      }
    }
  } catch {
    // Fall through to safe omit
  }

  return { value: null, omitted: true };
}

function timestampToIso(ts: unknown): string | null {
  if (!ts) return null;
  if (ts instanceof Timestamp) {
    return ts.toDate().toISOString();
  }
  if (typeof ts === 'object' && ts !== null && 'toDate' in ts) {
    try {
      return (ts as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return null;
    }
  }
  if (typeof ts === 'string') return ts;
  return null;
}

function mapUser(user: User | null): CloudUserInfo | null {
  if (!user) return null;
  return {
    uid: user.uid,
    email: user.email || '',
    displayName: user.displayName || user.email || 'Trader',
    photoURL: user.photoURL || '',
    emailVerified: Boolean(user.emailVerified),
  };
}

function requireVerifiedUser(): User {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google to access Firebase Cloud Backup.');
  }
  if (!user.emailVerified) {
    throw new Error('Your Google account email must be verified to sync backups.');
  }
  return user;
}

// =============================================================================
// 4. CLOUD BACKUP CORE ENGINE
// =============================================================================
let currentUser: CloudUserInfo | null = null;
let lastMeta: CloudBackupMeta | null = null;
let authInitialized = false;

function broadcastState(): void {
  window.dispatchEvent(
    new CustomEvent('fs-cloud-state', {
      detail: {
        ready: authInitialized,
        user: currentUser,
        meta: lastMeta,
      },
    })
  );
}

async function fetchCloudMetaInternal(user: User): Promise<CloudBackupMeta> {
  const profilePath = `users/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', user.uid));
    if (!snap.exists()) {
      return {
        exists: false,
        tradesCount: 0,
        analysisCount: 0,
        updatedAtIso: null,
        theme: 'light',
        autoSync: false,
        appVersion: '2.6.0',
      };
    }
    const d = snap.data();
    return {
      exists: true,
      tradesCount: typeof d.tradesCount === 'number' ? d.tradesCount : 0,
      analysisCount: typeof d.analysisCount === 'number' ? d.analysisCount : 0,
      updatedAtIso: timestampToIso(d.updatedAt),
      theme: d.theme === 'dark' ? 'dark' : 'light',
      autoSync: Boolean(d.autoSync),
      appVersion: typeof d.appVersion === 'string' ? d.appVersion : '2.6.0',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, profilePath);
  }
}

async function signInWithGoogle(): Promise<CloudUserInfo> {
  const result = await signInWithPopup(auth, googleProvider);
  const mapped = mapUser(result.user);
  if (!mapped) {
    throw new Error('Google sign-in did not return a user profile.');
  }
  currentUser = mapped;
  try {
    lastMeta = await fetchCloudMetaInternal(result.user);
  } catch {
    lastMeta = null;
  }
  broadcastState();
  return mapped;
}

async function signOutUser(): Promise<void> {
  await signOut(auth);
  currentUser = null;
  lastMeta = null;
  broadcastState();
}

async function refreshMeta(): Promise<CloudBackupMeta | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    lastMeta = null;
    broadcastState();
    return null;
  }
  lastMeta = await fetchCloudMetaInternal(user);
  broadcastState();
  return lastMeta;
}

async function setAutoSyncPreference(enabled: boolean): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const profilePath = `users/${user.uid}`;
  const profileRef = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(profileRef);
    if (!snap.exists()) return;
    await updateDoc(profileRef, {
      autoSync: Boolean(enabled),
      updatedAt: serverTimestamp(),
    });
    if (lastMeta) {
      lastMeta = { ...lastMeta, autoSync: Boolean(enabled) };
      broadcastState();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, profilePath);
  }
}

async function saveBackup(input: SaveBackupInput): Promise<SaveBackupResult> {
  const user = requireVerifiedUser();
  const uid = user.uid;
  const email = clampString(user.email || 'user@unknown.local', 254);
  const displayName = clampString(user.displayName || '', 120);
  const theme: 'light' | 'dark' = input.theme === 'dark' ? 'dark' : 'light';
  const autoSync = Boolean(input.autoSync);
  const appVersion = clampString(input.appVersion || '2.6.0', 32) || '2.6.0';

  const rawTrades = Array.isArray(input.trades) ? input.trades : [];
  const rawDaily =
    input.dailyAnalysis && typeof input.dailyAnalysis === 'object'
      ? input.dailyAnalysis
      : {};

  // Prepare sanitized trade documents
  let omittedImages = 0;
  const preparedTrades: Array<{
    docId: string;
    mutable: Record<string, unknown>;
    full: Record<string, unknown>;
  }> = [];
  const seenTradeIds = new Set<string>();

  for (let i = 0; i < rawTrades.length && i < 5000; i++) {
    const t = rawTrades[i];
    if (!t || typeof t !== 'object') continue;
    const docId = sanitizeDocId(t.id, 'tr', i);
    if (seenTradeIds.has(docId)) continue;
    seenTradeIds.add(docId);

    const imgRes = await fitImageForCloud(t.screenshot);
    if (imgRes.omitted) omittedImages++;

    const rawPips = Number(t.slPips);
    const slPips =
      Number.isFinite(rawPips) && rawPips > 0 ? Math.min(1000, rawPips) : 20;

    const rawLot = Number(t.lotSize);
    const lotSize =
      Number.isFinite(rawLot) && rawLot >= 0 ? Math.min(100, rawLot) : 0;

    const status = VALID_STATUSES.has(t.status) ? t.status : 'OPEN';
    let netPnl: number | null = null;
    if (t.netPnl !== null && t.netPnl !== undefined && status !== 'OPEN') {
      const n = Number(t.netPnl);
      if (Number.isFinite(n)) {
        netPnl = Math.max(-100000, Math.min(1000000, n));
      }
    }

    const nowIso = new Date().toISOString();
    const mutable = {
      date: sanitizeDateKey(t.date),
      direction: VALID_DIRECTIONS.has(t.direction) ? t.direction : 'BUY',
      session: VALID_SESSIONS.has(t.session) ? t.session : 'London',
      slPips,
      lotSize,
      confluences: sanitizeConfluences(t.confluences),
      entryNotes: clampString(t.entryNotes, 4000),
      status,
      netPnl,
      reviewNotes: clampString(t.reviewNotes, 4000),
      screenshot: imgRes.value,
      tradeCreatedAt: clampString(t.createdAt || nowIso, 40),
      tradeUpdatedAt: clampString(t.updatedAt || nowIso, 40),
    };

    preparedTrades.push({
      docId,
      mutable,
      full: {
        id: docId,
        ownerId: uid,
        ...mutable,
      },
    });
  }

  // Prepare sanitized daily analysis documents
  const preparedAnalysis: Array<{
    dateKey: string;
    mutable: Record<string, unknown>;
    full: Record<string, unknown>;
  }> = [];

  const dailyEntries = Object.entries(rawDaily);
  for (let i = 0; i < dailyEntries.length && i < 5000; i++) {
    const [rawKey, entry] = dailyEntries[i];
    if (!entry || typeof entry !== 'object') continue;
    const dateKey = DATE_KEY_RE.test(rawKey)
      ? rawKey
      : DATE_KEY_RE.test(entry.date)
        ? entry.date
        : '';
    if (!dateKey) continue;

    const forecastImgRes = await fitImageForCloud(entry.forecastImg);
    if (forecastImgRes.omitted) omittedImages++;
    const actualImgRes = await fitImageForCloud(entry.actualImg);
    if (actualImgRes.omitted) omittedImages++;

    const accuracy = VALID_ACCURACY.has(entry.accuracy)
      ? entry.accuracy
      : 'Pending EOD Review';

    const mutable = {
      forecastImg: forecastImgRes.value,
      forecastUrl: clampString(entry.forecastUrl, 2048),
      forecastNotes: clampString(entry.forecastNotes, 4000),
      actualImg: actualImgRes.value,
      actualUrl: clampString(entry.actualUrl, 2048),
      actualNotes: clampString(entry.actualNotes, 4000),
      accuracy,
      entryUpdatedAt: clampString(entry.updatedAt || new Date().toISOString(), 40),
    };

    preparedAnalysis.push({
      dateKey,
      mutable,
      full: {
        date: dateKey,
        ownerId: uid,
        ...mutable,
      },
    });
  }

  // Step 1: Create or update Master Gate parent profile document (/users/{uid})
  const profilePath = `users/${uid}`;
  const profileRef = doc(db, 'users', uid);
  let profileExists = false;

  try {
    const existingProfile = await getDoc(profileRef);
    profileExists = existingProfile.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, profilePath);
  }

  const tradesCount = Math.floor(preparedTrades.length);
  const analysisCount = Math.floor(preparedAnalysis.length);

  if (!profileExists) {
    try {
      await setDoc(profileRef, {
        uid,
        email,
        displayName,
        theme,
        autoSync,
        tradesCount,
        analysisCount,
        appVersion,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, profilePath);
    }
  } else {
    try {
      await updateDoc(profileRef, {
        email,
        displayName,
        theme,
        autoSync,
        tradesCount,
        analysisCount,
        appVersion,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, profilePath);
    }
  }

  // Step 2: List existing cloud subcollection IDs so updates preserve createdAt and deleted items are pruned
  const tradesColPath = `users/${uid}/trades`;
  const analysisColPath = `users/${uid}/dailyAnalysis`;

  const existingTradeIds = new Set<string>();
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'trades'), where('ownerId', '==', uid))
    );
    snap.forEach((docSnap) => existingTradeIds.add(docSnap.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, tradesColPath);
  }

  const existingAnalysisKeys = new Set<string>();
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'dailyAnalysis'), where('ownerId', '==', uid))
    );
    snap.forEach((docSnap) => existingAnalysisKeys.add(docSnap.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, analysisColPath);
  }

  // Step 3: Build atomic write operations in batches <= 400 ops
  type BatchOp = {
    type: 'set' | 'update' | 'delete';
    path: string;
    ref: ReturnType<typeof doc>;
    data?: Record<string, unknown>;
  };

  const ops: BatchOp[] = [];
  const nextTradeIds = new Set<string>();

  for (const item of preparedTrades) {
    nextTradeIds.add(item.docId);
    const ref = doc(db, 'users', uid, 'trades', item.docId);
    if (existingTradeIds.has(item.docId)) {
      ops.push({
        type: 'update',
        path: `${tradesColPath}/${item.docId}`,
        ref,
        data: { ...item.mutable, updatedAt: serverTimestamp() },
      });
    } else {
      ops.push({
        type: 'set',
        path: `${tradesColPath}/${item.docId}`,
        ref,
        data: {
          ...item.full,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  for (const oldId of existingTradeIds) {
    if (!nextTradeIds.has(oldId)) {
      ops.push({
        type: 'delete',
        path: `${tradesColPath}/${oldId}`,
        ref: doc(db, 'users', uid, 'trades', oldId),
      });
    }
  }

  const nextAnalysisKeys = new Set<string>();
  for (const item of preparedAnalysis) {
    nextAnalysisKeys.add(item.dateKey);
    const ref = doc(db, 'users', uid, 'dailyAnalysis', item.dateKey);
    if (existingAnalysisKeys.has(item.dateKey)) {
      ops.push({
        type: 'update',
        path: `${analysisColPath}/${item.dateKey}`,
        ref,
        data: { ...item.mutable, updatedAt: serverTimestamp() },
      });
    } else {
      ops.push({
        type: 'set',
        path: `${analysisColPath}/${item.dateKey}`,
        ref,
        data: {
          ...item.full,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  for (const oldKey of existingAnalysisKeys) {
    if (!nextAnalysisKeys.has(oldKey)) {
      ops.push({
        type: 'delete',
        path: `${analysisColPath}/${oldKey}`,
        ref: doc(db, 'users', uid, 'dailyAnalysis', oldKey),
      });
    }
  }

  const CHUNK_SIZE = 400;
  for (let start = 0; start < ops.length; start += CHUNK_SIZE) {
    const chunk = ops.slice(start, start + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const op of chunk) {
      if (op.type === 'set' && op.data) {
        batch.set(op.ref, op.data);
      } else if (op.type === 'update' && op.data) {
        batch.update(op.ref, op.data);
      } else if (op.type === 'delete') {
        batch.delete(op.ref);
      }
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, chunk[0]?.path || profilePath);
    }
  }

  const meta = await fetchCloudMetaInternal(user);
  lastMeta = meta;
  broadcastState();

  return {
    tradesCount,
    analysisCount,
    omittedImages,
    meta,
  };
}

async function restoreBackup(): Promise<RestoreBackupResult> {
  const user = requireVerifiedUser();
  const uid = user.uid;

  const meta = await fetchCloudMetaInternal(user);
  lastMeta = meta;

  if (!meta.exists) {
    broadcastState();
    return {
      exists: false,
      trades: [],
      dailyAnalysis: {},
      theme: null,
      autoSync: null,
      meta,
    };
  }

  const tradesColPath = `users/${uid}/trades`;
  const analysisColPath = `users/${uid}/dailyAnalysis`;

  const trades: LocalTrade[] = [];
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'trades'), where('ownerId', '==', uid))
    );
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      trades.push({
        id: String(d.id || docSnap.id),
        date: sanitizeDateKey(d.date),
        direction: VALID_DIRECTIONS.has(d.direction) ? d.direction : 'BUY',
        session: VALID_SESSIONS.has(d.session) ? d.session : 'London',
        slPips: typeof d.slPips === 'number' ? d.slPips : 20,
        lotSize: typeof d.lotSize === 'number' ? d.lotSize : 0.25,
        confluences: sanitizeConfluences(d.confluences),
        entryNotes: typeof d.entryNotes === 'string' ? d.entryNotes : '',
        status: VALID_STATUSES.has(d.status) ? d.status : 'OPEN',
        netPnl: typeof d.netPnl === 'number' ? d.netPnl : null,
        reviewNotes: typeof d.reviewNotes === 'string' ? d.reviewNotes : '',
        screenshot: typeof d.screenshot === 'string' ? d.screenshot : null,
        createdAt:
          typeof d.tradeCreatedAt === 'string'
            ? d.tradeCreatedAt
            : timestampToIso(d.createdAt) || new Date().toISOString(),
        updatedAt:
          typeof d.tradeUpdatedAt === 'string'
            ? d.tradeUpdatedAt
            : timestampToIso(d.updatedAt) || new Date().toISOString(),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, tradesColPath);
  }

  // Sort newest trades first (matching local journal order)
  trades.sort((a, b) => {
    const aTime = new Date(a.createdAt || a.date).getTime() || 0;
    const bTime = new Date(b.createdAt || b.date).getTime() || 0;
    return bTime - aTime;
  });

  const dailyAnalysis: Record<string, LocalDailyAnalysisEntry> = {};
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'dailyAnalysis'), where('ownerId', '==', uid))
    );
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      const dateKey = DATE_KEY_RE.test(String(d.date || '')) ? String(d.date) : docSnap.id;
      dailyAnalysis[dateKey] = {
        date: dateKey,
        forecastImg: typeof d.forecastImg === 'string' ? d.forecastImg : null,
        forecastUrl: typeof d.forecastUrl === 'string' ? d.forecastUrl : '',
        forecastNotes: typeof d.forecastNotes === 'string' ? d.forecastNotes : '',
        actualImg: typeof d.actualImg === 'string' ? d.actualImg : null,
        actualUrl: typeof d.actualUrl === 'string' ? d.actualUrl : '',
        actualNotes: typeof d.actualNotes === 'string' ? d.actualNotes : '',
        accuracy: VALID_ACCURACY.has(d.accuracy) ? d.accuracy : 'Pending EOD Review',
        updatedAt:
          typeof d.entryUpdatedAt === 'string'
            ? d.entryUpdatedAt
            : timestampToIso(d.updatedAt) || new Date().toISOString(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, analysisColPath);
  }

  broadcastState();

  return {
    exists: true,
    trades,
    dailyAnalysis,
    theme: meta.theme,
    autoSync: meta.autoSync,
    meta,
  };
}

// Listen for Firebase Auth state changes
onAuthStateChanged(auth, async (user) => {
  authInitialized = true;
  currentUser = mapUser(user);
  if (user && user.emailVerified) {
    try {
      lastMeta = await fetchCloudMetaInternal(user);
    } catch {
      lastMeta = null;
    }
  } else {
    lastMeta = null;
  }
  broadcastState();
});

// =============================================================================
// 5. EXPOSE WINDOW BRIDGE FOR index.html
// =============================================================================
export interface FundedSquadCloudAPI {
  isReady: () => boolean;
  getUser: () => CloudUserInfo | null;
  getMeta: () => CloudBackupMeta | null;
  signInWithGoogle: () => Promise<CloudUserInfo>;
  signOut: () => Promise<void>;
  refreshMeta: () => Promise<CloudBackupMeta | null>;
  saveBackup: (input: SaveBackupInput) => Promise<SaveBackupResult>;
  restoreBackup: () => Promise<RestoreBackupResult>;
  setAutoSyncPreference: (enabled: boolean) => Promise<void>;
}

declare global {
  interface Window {
    FundedSquadCloud?: FundedSquadCloudAPI;
  }
}

window.FundedSquadCloud = {
  isReady: () => authInitialized,
  getUser: () => currentUser,
  getMeta: () => lastMeta,
  signInWithGoogle,
  signOut: signOutUser,
  refreshMeta,
  saveBackup,
  restoreBackup,
  setAutoSyncPreference,
};

broadcastState();
