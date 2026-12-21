import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import QRCode from 'qrcode';
import pino from 'pino';
import { pool, isDatabaseConfigured, withDbRetry } from '../db/index';
import {
  saveEncryptedWhatsAppAuthToCloud,
  loadEncryptedWhatsAppAuthFromCloud,
  clearEncryptedWhatsAppAuthFromCloud,
  saveWhatsAppLeaseToCloud,
  loadWhatsAppLeaseFromCloud,
  type WhatsAppInstanceLease,
} from './cloudPersistence';
import { WHATSAPP_NOTIFICATION_RULES } from './whatsappMessages';

export type WhatsAppConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'qr'
  | 'connected'
  | 'reconnecting';

export interface WhatsAppDispatchLogEntry {
  id: string;
  timestamp: number;
  orderId?: string;
  customerName?: string;
  phone: string;
  resolvedJid?: string;
  eventType: string;
  message: string;
  status: 'sent' | 'failed' | 'skipped';
  error?: string;
}

interface QueuedWhatsAppTask {
  phone: string;
  message: string;
  orderId?: string;
  customerName?: string;
  eventType: string;
  dedupKey?: string;
  bypassAutoToggle?: boolean;
  resolve: (result: { success: boolean; error?: string; resolvedJid?: string }) => void;
}

const STORAGE_DIR = path.resolve(process.cwd(), '.data', 'balbec_persistent_store');
const AUTH_DIR = path.resolve(STORAGE_DIR, 'baileys_auth');
const LOGS_FILE = path.resolve(STORAGE_DIR, '.whatsapp_dispatch_log.json');
const DISK_CLEARED_FILE = path.resolve(STORAGE_DIR, '.whatsapp_cleared_at.json');

const PG_META_LEASE_KEY = '__wa_instance_lease';
const PG_META_CLEARED_KEY = '__wa_cleared_at';

const INSTANCE_ID = `wa_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
const DEPLOYMENT_ID =
  process.env.RAILWAY_DEPLOYMENT_ID ||
  process.env.K_REVISION ||
  process.env.HOSTNAME ||
  'local';

// Ensure base directories exist safely
try {
  if (!fs.existsSync(STORAGE_DIR)) fs.mkdirSync(STORAGE_DIR, { recursive: true });
  if (!fs.existsSync(AUTH_DIR)) fs.mkdirSync(AUTH_DIR, { recursive: true });
} catch {}

// Dynamic ESM loader that works in both tsx dev and esbuild CJS production bundle
const dynamicImport = new Function('specifier', 'return import(specifier)') as (
  specifier: string
) => Promise<any>;

let baileysModuleCache: any = null;
async function loadBaileys(): Promise<any> {
  if (!baileysModuleCache) {
    baileysModuleCache = await dynamicImport('@whiskeysockets/baileys');
  }
  return baileysModuleCache;
}

// Runtime singleton state
let activeSocket: any = null;
let connectionState: WhatsAppConnectionState = 'disconnected';
let currentQrRaw: string | null = null;
let currentQrDataUrl: string | null = null;
let qrGeneratedAt: number | null = null;
let connectedUserJid: string | null = null;
let connectedPhoneNumber: string | null = null;
let connectedProfileName: string | null = null;
let connectedSince: number | null = null;
let lastErrorMessage: string | null = null;
let lastDisconnectCode: number | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempt = 0;
let consecutive401Count = 0;
let consecutive440Count = 0;
let manualDisconnectRequested = false;
let isShuttingDown = false;
let stoodDownForNewDeploy = false;
let isConnectingLock = false;
let connectingStartedAt = 0;
let socketGeneration = 0;

// Lease & triple-layer persistence state
let myLeaseClaimedAt = 0;
let lastCloudLeaseSyncAt = 0;
let lastCloudBackupAt: number | null = null;
let lastPersistenceSource: 'firestore' | 'postgres' | 'disk' | 'none' = 'none';
let loadedSnapshotUpdatedAt = 0;
let liveAuthCache = new Map<string, string>();
let liveAuthUpdatedAt = 0;
let cloudSyncTimer: ReturnType<typeof setTimeout> | null = null;
let cloudSyncInFlight: Promise<boolean> | null = null;
let watchdogTimer: ReturnType<typeof setInterval> | null = null;

let getStoreInfoProvider: () => any = () => ({});
let broadcastSSEProvider: (payload: any) => void = () => {};

// Resolved JID cache (cleanPhone -> { jid, cachedAt })
const resolvedJidCache = new Map<string, { jid: string; cachedAt: number }>();
const recentDedupMap = new Map<string, number>();

// Dispatch logs
let dispatchLogs: WhatsAppDispatchLogEntry[] = (() => {
  try {
    if (fs.existsSync(LOGS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOGS_FILE, 'utf-8'));
      if (Array.isArray(parsed)) return parsed.slice(0, 150);
    }
  } catch {}
  return [];
})();

function persistLogs() {
  try {
    if (dispatchLogs.length > 150) {
      dispatchLogs = dispatchLogs.slice(0, 150);
    }
    fs.writeFileSync(LOGS_FILE, JSON.stringify(dispatchLogs, null, 2), 'utf-8');
  } catch {}
}

function recordDispatchLog(entry: Omit<WhatsAppDispatchLogEntry, 'id' | 'timestamp'>) {
  const full: WhatsAppDispatchLogEntry = {
    id: `wa_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
    ...entry,
  };
  dispatchLogs.unshift(full);
  persistLogs();
  emitStatusUpdate();
  return full;
}

function emitStatusUpdate() {
  try {
    broadcastSSEProvider({
      type: 'sync',
      target: 'whatsapp_status',
      status: connectionState,
      connectedPhone: connectedPhoneNumber,
      connectedName: connectedProfileName,
      hasQr: Boolean(currentQrDataUrl),
      cloudBackupActive: Boolean(lastCloudBackupAt),
      time: Date.now(),
    });
  } catch {}
}

// =========================================================================
// Triple-Layer Persistence (Disk + PostgreSQL + Encrypted Cloud Firestore)
// + Rolling-Deploy Instance Lease so deploys NEVER drop or revoke WhatsApp
// =========================================================================

async function ensureAuthTableExists(): Promise<boolean> {
  if (!isDatabaseConfigured()) return false;
  try {
    await withDbRetry(async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS whatsapp_auth_keys (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at BIGINT
        )
      `);
    }, 2);
    return true;
  } catch (err: any) {
    console.warn('[WhatsApp Baileys] Aviso ao garantir tabela whatsapp_auth_keys:', err?.message);
    return false;
  }
}

function safeAuthFilename(key: string): string {
  return key.replace(/\//g, '__').replace(/:/g, '-').replace(/[^a-zA-Z0-9._-]/g, '_');
}

function resolveConfinedAuthPath(key: string): string {
  const fileName = `${safeAuthFilename(key)}.json`;
  const resolved = path.resolve(AUTH_DIR, fileName);
  if (!resolved.startsWith(AUTH_DIR + path.sep)) {
    throw new Error('Invalid auth key path');
  }
  return resolved;
}

function isRegisteredCredsString(rawCreds?: string | null): boolean {
  if (!rawCreds || typeof rawCreds !== 'string') return false;
  try {
    const parsed = JSON.parse(rawCreds);
    if (!parsed || typeof parsed !== 'object') return false;
    return Boolean(parsed.registered === true || parsed.me?.id);
  } catch {
    return false;
  }
}

function readDiskClearedAt(): number {
  try {
    if (fs.existsSync(DISK_CLEARED_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DISK_CLEARED_FILE, 'utf-8'));
      return Number(parsed?.clearedAt || 0);
    }
  } catch {}
  return 0;
}

function writeDiskClearedAt(ts: number) {
  try {
    fs.writeFileSync(DISK_CLEARED_FILE, JSON.stringify({ clearedAt: ts }), 'utf-8');
  } catch {}
}

function readDiskAuthSnapshot(): {
  entries: Record<string, string>;
  updatedAt: number;
  clearedAt: number;
} {
  const entries: Record<string, string> = {};
  let maxUpdatedAt = 0;
  const clearedAt = readDiskClearedAt();

  try {
    if (fs.existsSync(AUTH_DIR)) {
      const files = fs.readdirSync(AUTH_DIR).filter((f) => f.endsWith('.json'));
      for (const file of files) {
        const full = path.resolve(AUTH_DIR, file);
        if (!full.startsWith(AUTH_DIR + path.sep)) continue;
        const key = file.slice(0, -5);
        if (key.startsWith('__wa_')) continue;
        const stat = fs.statSync(full);
        const raw = fs.readFileSync(full, 'utf-8');
        if (raw) {
          entries[key] = raw;
          if (stat.mtimeMs > maxUpdatedAt) {
            maxUpdatedAt = Math.floor(stat.mtimeMs);
          }
        }
      }
    }
  } catch {}

  return { entries, updatedAt: maxUpdatedAt, clearedAt };
}

async function readPostgresAuthSnapshot(): Promise<{
  entries: Record<string, string>;
  updatedAt: number;
  clearedAt: number;
  lease: WhatsAppInstanceLease | null;
  available: boolean;
}> {
  const ok = await ensureAuthTableExists();
  if (!ok) {
    return { entries: {}, updatedAt: 0, clearedAt: 0, lease: null, available: false };
  }

  try {
    const rowsRes = await withDbRetry(
      () => pool.query('SELECT key, value, updated_at FROM whatsapp_auth_keys'),
      2
    );
    const entries: Record<string, string> = {};
    let maxUpdatedAt = 0;
    let clearedAt = 0;
    let lease: WhatsAppInstanceLease | null = null;

    for (const row of rowsRes.rows || []) {
      if (!row?.key || typeof row?.value !== 'string') continue;
      if (row.key === PG_META_CLEARED_KEY) {
        clearedAt = Math.max(clearedAt, Number(row.value || 0), Number(row.updated_at || 0));
        continue;
      }
      if (row.key === PG_META_LEASE_KEY) {
        try {
          const parsed = JSON.parse(row.value);
          if (parsed && typeof parsed.instanceId === 'string') {
            lease = parsed as WhatsAppInstanceLease;
          }
        } catch {}
        continue;
      }
      entries[row.key] = row.value;
      const rowTs = Number(row.updated_at || 0);
      if (rowTs > maxUpdatedAt) maxUpdatedAt = rowTs;
    }

    return { entries, updatedAt: maxUpdatedAt, clearedAt, lease, available: true };
  } catch (err: any) {
    console.warn('[WhatsApp Baileys] Aviso ao ler sessão do PostgreSQL:', err?.message);
    return { entries: {}, updatedAt: 0, clearedAt: 0, lease: null, available: false };
  }
}

async function loadBestAuthSnapshot(): Promise<{
  entries: Record<string, string>;
  updatedAt: number;
  source: 'firestore' | 'postgres' | 'disk' | 'none';
  hasRegisteredCreds: boolean;
}> {
  const [pgSnap, cloudSnap] = await Promise.all([
    readPostgresAuthSnapshot(),
    loadEncryptedWhatsAppAuthFromCloud(),
  ]);
  const diskSnap = readDiskAuthSnapshot();

  const maxClearedAt = Math.max(
    pgSnap.clearedAt || 0,
    cloudSnap?.clearedAt || 0,
    diskSnap.clearedAt || 0
  );

  type Candidate = {
    source: 'firestore' | 'postgres' | 'disk';
    entries: Record<string, string>;
    updatedAt: number;
    priority: number;
  };

  const candidates: Candidate[] = [];

  if (cloudSnap && isRegisteredCredsString(cloudSnap.entries.creds)) {
    const ts = cloudSnap.updatedAt || 1;
    if (maxClearedAt === 0 || ts > maxClearedAt) {
      candidates.push({
        source: 'firestore',
        entries: cloudSnap.entries,
        updatedAt: ts,
        priority: 3,
      });
      if (!lastCloudBackupAt) {
        lastCloudBackupAt = ts;
      }
    }
  }

  if (pgSnap.available && isRegisteredCredsString(pgSnap.entries.creds)) {
    const ts = pgSnap.updatedAt || 1;
    if (maxClearedAt === 0 || ts > maxClearedAt) {
      candidates.push({
        source: 'postgres',
        entries: pgSnap.entries,
        updatedAt: ts,
        priority: 2,
      });
    }
  }

  if (isRegisteredCredsString(diskSnap.entries.creds)) {
    const ts = diskSnap.updatedAt || 1;
    if (maxClearedAt === 0 || ts > maxClearedAt) {
      candidates.push({
        source: 'disk',
        entries: diskSnap.entries,
        updatedAt: ts,
        priority: 1,
      });
    }
  }

  if (candidates.length === 0) {
    return { entries: {}, updatedAt: 0, source: 'none', hasRegisteredCreds: false };
  }

  // Sort freshest first; on near-tie (< 2s), prefer cloud/postgres over ephemeral disk
  candidates.sort((a, b) => {
    if (Math.abs(b.updatedAt - a.updatedAt) > 2000) {
      return b.updatedAt - a.updatedAt;
    }
    return b.priority - a.priority;
  });

  const winner = candidates[0];
  // Merge missing Signal keys from secondary valid sources without overriding winner's fresher keys
  const mergedEntries: Record<string, string> = {};
  for (let i = candidates.length - 1; i >= 0; i--) {
    Object.assign(mergedEntries, candidates[i].entries);
  }

  return {
    entries: mergedEntries,
    updatedAt: winner.updatedAt,
    source: winner.source,
    hasRegisteredCreds: true,
  };
}

function mirrorEntriesToDisk(entries: Record<string, string>) {
  try {
    if (!fs.existsSync(AUTH_DIR)) fs.mkdirSync(AUTH_DIR, { recursive: true });
    for (const [key, raw] of Object.entries(entries)) {
      if (key.startsWith('__wa_')) continue;
      const diskPath = resolveConfinedAuthPath(key);
      const tmpPath = `${diskPath}.tmp`;
      fs.writeFileSync(tmpPath, raw, 'utf-8');
      fs.renameSync(tmpPath, diskPath);
    }
  } catch {}
}

async function mirrorEntriesToPostgres(entries: Record<string, string>, updatedAt: number): Promise<void> {
  const ok = await ensureAuthTableExists();
  if (!ok) return;
  try {
    const pairs = Object.entries(entries).filter(([k]) => !k.startsWith('__wa_'));
    if (pairs.length === 0) return;
    await withDbRetry(async () => {
      await pool.query('DELETE FROM whatsapp_auth_keys WHERE key = $1', [PG_META_CLEARED_KEY]);
      for (const [key, raw] of pairs) {
        await pool.query(
          'INSERT INTO whatsapp_auth_keys (key, value, updated_at) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at',
          [key, raw, updatedAt]
        );
      }
    }, 2);
  } catch (err: any) {
    console.warn('[WhatsApp Baileys] Aviso ao espelhar sessão no PostgreSQL:', err?.message);
  }
}

function getPersistableAuthRecord(): Record<string, string> | null {
  const rawCreds = liveAuthCache.get('creds');
  if (!isRegisteredCredsString(rawCreds)) {
    return null;
  }
  const obj: Record<string, string> = {};
  for (const [k, v] of liveAuthCache.entries()) {
    if (!k.startsWith('__wa_') && typeof v === 'string' && v.length > 0) {
      obj[k] = v;
    }
  }
  return obj;
}

export async function flushCloudAuthSync(force: boolean = false): Promise<boolean> {
  if (cloudSyncTimer) {
    clearTimeout(cloudSyncTimer);
    cloudSyncTimer = null;
  }

  const record = getPersistableAuthRecord();
  if (!record) return false;

  if (cloudSyncInFlight) {
    await cloudSyncInFlight.catch(() => false);
    if (!force) return Boolean(lastCloudBackupAt);
  }

  const ts = Math.max(liveAuthUpdatedAt, Date.now());
  const task = saveEncryptedWhatsAppAuthToCloud(record, ts, force)
    .then((ok) => {
      if (ok) {
        lastCloudBackupAt = ts;
      }
      return ok;
    })
    .catch(() => false)
    .finally(() => {
      cloudSyncInFlight = null;
    });

  cloudSyncInFlight = task;
  return await task;
}

function scheduleCloudAuthSync(delayMs: number = 2500) {
  if (isShuttingDown) return;
  if (!isRegisteredCredsString(liveAuthCache.get('creds'))) return;

  if (cloudSyncTimer) {
    // If an urgent sync (e.g., 400ms for creds.update) arrives while a slower 2500ms timer is pending, reschedule sooner
    if (delayMs <= 600) {
      clearTimeout(cloudSyncTimer);
      cloudSyncTimer = null;
    } else {
      return;
    }
  }

  cloudSyncTimer = setTimeout(() => {
    cloudSyncTimer = null;
    void flushCloudAuthSync(false);
  }, delayMs);
}

// =========================================================================
// Distributed Deploy Instance Lease (prevents 440 ping-pong on rolling deploys)
// =========================================================================

async function readRemoteInstanceLease(): Promise<WhatsAppInstanceLease | null> {
  const [pgRes, cloudLease] = await Promise.all([
    (async (): Promise<WhatsAppInstanceLease | null> => {
      if (!isDatabaseConfigured()) return null;
      try {
        const ok = await ensureAuthTableExists();
        if (!ok) return null;
        const r = await pool.query('SELECT value FROM whatsapp_auth_keys WHERE key = $1 LIMIT 1', [
          PG_META_LEASE_KEY,
        ]);
        const val = r.rows?.[0]?.value;
        if (typeof val === 'string') {
          const parsed = JSON.parse(val);
          if (parsed && typeof parsed.instanceId === 'string') return parsed as WhatsAppInstanceLease;
        }
      } catch {}
      return null;
    })(),
    loadWhatsAppLeaseFromCloud(),
  ]);

  if (pgRes && cloudLease) {
    return (cloudLease.claimedAt || 0) >= (pgRes.claimedAt || 0) ? cloudLease : pgRes;
  }
  return cloudLease || pgRes || null;
}

async function claimInstanceLease(syncCloud: boolean = true): Promise<WhatsAppInstanceLease> {
  const now = Date.now();
  if (!myLeaseClaimedAt) {
    myLeaseClaimedAt = now;
  }
  const lease: WhatsAppInstanceLease = {
    instanceId: INSTANCE_ID,
    claimedAt: myLeaseClaimedAt,
    heartbeatAt: now,
    deploymentId: DEPLOYMENT_ID,
  };
  const serialized = JSON.stringify(lease);

  if (isDatabaseConfigured()) {
    ensureAuthTableExists()
      .then((ok) => {
        if (!ok) return;
        return pool.query(
          'INSERT INTO whatsapp_auth_keys (key, value, updated_at) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at',
          [PG_META_LEASE_KEY, serialized, now]
        );
      })
      .catch(() => {});
  }

  // Throttle cloud lease heartbeat writes to at most once every 2 minutes unless explicitly claiming
  if (syncCloud || now - lastCloudLeaseSyncAt > 120_000) {
    lastCloudLeaseSyncAt = now;
    await saveWhatsAppLeaseToCloud(lease).catch(() => false);
  }

  return lease;
}

async function hasNewerInstanceTakenOver(): Promise<boolean> {
  try {
    const remote = await readRemoteInstanceLease();
    if (!remote || remote.instanceId === INSTANCE_ID) return false;
    // Another container instance claimed ownership after (or right alongside) us
    const isNewer = remote.claimedAt > myLeaseClaimedAt;
    const isFreshHeartbeat = Date.now() - (remote.heartbeatAt || remote.claimedAt) < 180_000;
    return isNewer && isFreshHeartbeat;
  } catch {
    return false;
  }
}

async function hasSavedSession(): Promise<boolean> {
  const snap = await loadBestAuthSnapshot();
  return snap.hasRegisteredCreds;
}

async function clearSavedSession(): Promise<void> {
  const clearedAt = Date.now();

  if (cloudSyncTimer) {
    clearTimeout(cloudSyncTimer);
    cloudSyncTimer = null;
  }

  liveAuthCache.clear();
  liveAuthUpdatedAt = 0;
  lastCloudBackupAt = null;
  lastPersistenceSource = 'none';
  writeDiskClearedAt(clearedAt);

  try {
    if (fs.existsSync(AUTH_DIR)) {
      const entries = fs.readdirSync(AUTH_DIR);
      for (const entry of entries) {
        const target = path.resolve(AUTH_DIR, entry);
        if (target.startsWith(AUTH_DIR + path.sep)) {
          fs.rmSync(target, { recursive: true, force: true });
        }
      }
    }
  } catch (err: any) {
    console.warn('[WhatsApp Baileys] Aviso ao limpar pasta local de sessão:', err?.message);
  }

  if (isDatabaseConfigured()) {
    try {
      const ok = await ensureAuthTableExists();
      if (ok) {
        await withDbRetry(async () => {
          await pool.query('DELETE FROM whatsapp_auth_keys WHERE key <> $1', [PG_META_LEASE_KEY]);
          await pool.query(
            'INSERT INTO whatsapp_auth_keys (key, value, updated_at) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at',
            [PG_META_CLEARED_KEY, String(clearedAt), clearedAt]
          );
        }, 2);
      }
    } catch (err: any) {
      console.warn('[WhatsApp Baileys] Aviso ao limpar sessão no PostgreSQL:', err?.message);
    }
  }

  await clearEncryptedWhatsAppAuthFromCloud(clearedAt).catch(() => false);
}

async function createTripleLayerAuthState(baileys: any): Promise<{
  state: any;
  saveCreds: () => Promise<void>;
}> {
  const { initAuthCreds, BufferJSON, proto } = baileys;
  const useDb = await ensureAuthTableExists();

  const bestSnap = await loadBestAuthSnapshot();
  const storeCache = new Map<string, string>();

  if (bestSnap.hasRegisteredCreds) {
    for (const [k, v] of Object.entries(bestSnap.entries)) {
      storeCache.set(k, v);
    }
    loadedSnapshotUpdatedAt = bestSnap.updatedAt;
    lastPersistenceSource = bestSnap.source;
    liveAuthUpdatedAt = bestSnap.updatedAt;
    console.log(
      `[WhatsApp Baileys] Sessão restaurada via [${bestSnap.source.toUpperCase()}] (${storeCache.size} chaves, atualizada em ${new Date(bestSnap.updatedAt).toLocaleString('pt-BR')}).`
    );

    // Mirror recovered session across all 3 layers asynchronously so disk/PG/Firestore stay in lockstep
    mirrorEntriesToDisk(bestSnap.entries);
    if (useDb && bestSnap.source !== 'postgres') {
      void mirrorEntriesToPostgres(bestSnap.entries, bestSnap.updatedAt);
    }
    if (bestSnap.source !== 'firestore') {
      void saveEncryptedWhatsAppAuthToCloud(bestSnap.entries, bestSnap.updatedAt, false).then((ok) => {
        if (ok) lastCloudBackupAt = bestSnap.updatedAt;
      });
    } else {
      lastCloudBackupAt = bestSnap.updatedAt;
    }
  } else {
    loadedSnapshotUpdatedAt = 0;
    lastPersistenceSource = 'none';
  }

  liveAuthCache = storeCache;

  const readData = async (key: string): Promise<any | null> => {
    const safeKey = safeAuthFilename(key);
    let raw = storeCache.get(safeKey);
    if (raw === undefined) {
      try {
        const diskPath = resolveConfinedAuthPath(safeKey);
        if (fs.existsSync(diskPath)) {
          raw = fs.readFileSync(diskPath, 'utf-8');
          storeCache.set(safeKey, raw);
        }
      } catch {}
    }
    if (!raw) return null;
    try {
      return JSON.parse(raw, BufferJSON.reviver);
    } catch {
      return null;
    }
  };

  const writeData = async (key: string, data: any): Promise<void> => {
    const safeKey = safeAuthFilename(key);
    const serialized = JSON.stringify(data, BufferJSON.replacer);
    const now = Date.now();

    storeCache.set(safeKey, serialized);
    liveAuthUpdatedAt = now;

    const isRegisteredNow = isRegisteredCredsString(storeCache.get('creds'));

    // Always write locally for instant restart resilience
    try {
      const diskPath = resolveConfinedAuthPath(safeKey);
      const tmpPath = `${diskPath}.tmp`;
      fs.writeFileSync(tmpPath, serialized, 'utf-8');
      fs.renameSync(tmpPath, diskPath);
      if (isRegisteredNow) {
        writeDiskClearedAt(0);
      }
    } catch {}

    // Only persist to PostgreSQL & Cloud Firestore once paired/registered so unscanned QR sessions
    // can NEVER overwrite a valid production session in DB/Cloud!
    if (!isRegisteredNow) {
      return;
    }

    if (useDb) {
      try {
        await withDbRetry(async () => {
          await pool.query(
            'INSERT INTO whatsapp_auth_keys (key, value, updated_at) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at',
            [safeKey, serialized, now]
          );
          if (safeKey === 'creds') {
            await pool.query('DELETE FROM whatsapp_auth_keys WHERE key = $1', [PG_META_CLEARED_KEY]);
          }
        }, 2);
      } catch {}
    }

    scheduleCloudAuthSync(safeKey === 'creds' ? 400 : 2500);
  };

  const removeData = async (key: string): Promise<void> => {
    const safeKey = safeAuthFilename(key);
    storeCache.delete(safeKey);
    liveAuthUpdatedAt = Date.now();

    try {
      const diskPath = resolveConfinedAuthPath(safeKey);
      if (fs.existsSync(diskPath)) fs.unlinkSync(diskPath);
    } catch {}

    if (useDb && isRegisteredCredsString(storeCache.get('creds'))) {
      try {
        await pool.query('DELETE FROM whatsapp_auth_keys WHERE key = $1', [safeKey]);
      } catch {}
    }

    scheduleCloudAuthSync(2500);
  };

  const creds = (await readData('creds')) || initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async (type: string, ids: string[]) => {
          const data: Record<string, any> = {};
          await Promise.all(
            ids.map(async (id) => {
              let value = await readData(`${type}-${id}`);
              if (type === 'app-state-sync-key' && value && proto?.Message?.AppStateSyncKeyData) {
                value = proto.Message.AppStateSyncKeyData.fromObject(value);
              }
              data[id] = value;
            })
          );
          return data;
        },
        set: async (data: Record<string, Record<string, any>>) => {
          const tasks: Promise<void>[] = [];
          for (const category of Object.keys(data)) {
            const entries = data[category] || {};
            for (const id of Object.keys(entries)) {
              const value = entries[id];
              const key = `${category}-${id}`;
              tasks.push(value ? writeData(key, value) : removeData(key));
            }
          }
          await Promise.all(tasks);
        },
      },
    },
    saveCreds: async () => {
      await writeData('creds', creds);
    },
  };
}

// =========================================================================
// Baileys Socket Lifecycle, Auto-Reconnect & Watchdog
// =========================================================================

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function cleanupActiveSocket() {
  if (activeSocket) {
    try {
      activeSocket.ev?.removeAllListeners?.('connection.update');
      activeSocket.ev?.removeAllListeners?.('creds.update');
    } catch {}
    try {
      activeSocket.end?.(undefined);
    } catch {}
    activeSocket = null;
  }
}

function extractPhoneFromJid(jid?: string | null): string | null {
  if (!jid) return null;
  const userPart = String(jid).split('@')[0] || '';
  const digits = userPart.split(':')[0].replace(/\D/g, '');
  return digits || null;
}

function scheduleAutoReconnect(delayMs: number, expectedGeneration: number, reasonLog: string) {
  if (manualDisconnectRequested || isShuttingDown || stoodDownForNewDeploy) return;
  clearReconnectTimer();
  console.log(
    `[WhatsApp Baileys] ${reasonLog} — reconectando em ${Math.round(delayMs / 1000)}s (tentativa ${reconnectAttempt})...`
  );
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (!manualDisconnectRequested && !isShuttingDown && !stoodDownForNewDeploy && expectedGeneration === socketGeneration) {
      connectWhatsApp().catch((e) => {
        console.warn('[WhatsApp Baileys] Erro na reconexão automática:', e?.message);
      });
    }
  }, delayMs);
}

export async function connectWhatsApp(options?: { forceFreshQr?: boolean }): Promise<void> {
  if (isShuttingDown) return;
  if (isConnectingLock && !options?.forceFreshQr) {
    return;
  }

  clearReconnectTimer();
  manualDisconnectRequested = false;
  stoodDownForNewDeploy = false;
  isConnectingLock = true;
  connectingStartedAt = Date.now();
  const myGeneration = ++socketGeneration;

  try {
    cleanupActiveSocket();

    if (options?.forceFreshQr) {
      await clearSavedSession();
      resolvedJidCache.clear();
      consecutive401Count = 0;
      consecutive440Count = 0;
    }

    // Claim distributed ownership lease before opening WebSocket so any older deploy instance yields cleanly
    myLeaseClaimedAt = Date.now();
    await claimInstanceLease(true);

    connectionState = 'connecting';
    currentQrRaw = null;
    currentQrDataUrl = null;
    qrGeneratedAt = null;
    lastErrorMessage = null;
    emitStatusUpdate();

    const baileys = await loadBaileys();
    const makeWASocket = baileys.makeWASocket || baileys.default;
    const { DisconnectReason, fetchLatestBaileysVersion, Browsers, makeCacheableSignalKeyStore } = baileys;

    const { state, saveCreds } = await createTripleLayerAuthState(baileys);

    let version: [number, number, number] | undefined;
    try {
      const latest = await Promise.race([
        fetchLatestBaileysVersion(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 6000)),
      ]);
      if (latest?.version) {
        version = latest.version;
      }
    } catch (verErr: any) {
      console.warn(
        '[WhatsApp Baileys] Usando versão padrão do protocolo (falha ao consultar versão mais recente):',
        verErr?.message
      );
    }

    const logger = pino({ level: 'silent' });
    const authKeys = makeCacheableSignalKeyStore
      ? makeCacheableSignalKeyStore(state.keys, logger)
      : state.keys;

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: {
        creds: state.creds,
        keys: authKeys,
      },
      logger,
      browser: Browsers?.ubuntu ? Browsers.ubuntu('Balbec WhatsApp') : ['Balbec', 'Chrome', '120.0.0'],
      markOnlineOnConnect: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
      connectTimeoutMs: 60000,
      defaultQueryTimeoutMs: 60000,
      keepAliveIntervalMs: 25000,
      retryRequestDelayMs: 500,
    });

    if (myGeneration !== socketGeneration || isShuttingDown) {
      try {
        sock.end?.(undefined);
      } catch {}
      return;
    }

    activeSocket = sock;

    sock.ev.on('creds.update', async () => {
      try {
        await saveCreds();
      } catch (err: any) {
        console.warn('[WhatsApp Baileys] Erro ao salvar credenciais:', err?.message);
      }
    });

    sock.ev.on('connection.update', async (update: any) => {
      if (myGeneration !== socketGeneration) return;

      const { connection, lastDisconnect, qr } = update || {};

      if (qr) {
        currentQrRaw = qr;
        qrGeneratedAt = Date.now();
        connectionState = 'qr';
        lastErrorMessage = null;
        try {
          currentQrDataUrl = await QRCode.toDataURL(qr, {
            width: 320,
            margin: 2,
            color: { dark: '#111827', light: '#ffffff' },
          });
        } catch (qrErr: any) {
          console.warn('[WhatsApp Baileys] Falha ao gerar imagem QR:', qrErr?.message);
        }
        console.log('[WhatsApp Baileys] Novo QR Code gerado — aguardando leitura no painel administrativo.');
        emitStatusUpdate();
      }

      if (connection === 'open') {
        reconnectAttempt = 0;
        consecutive401Count = 0;
        consecutive440Count = 0;
        connectionState = 'connected';
        currentQrRaw = null;
        currentQrDataUrl = null;
        qrGeneratedAt = null;
        lastErrorMessage = null;
        lastDisconnectCode = null;
        connectedSince = Date.now();
        connectedUserJid = sock.user?.id || null;
        connectedPhoneNumber = extractPhoneFromJid(sock.user?.id);
        connectedProfileName = sock.user?.name || null;
        console.log(
          `[WhatsApp Baileys] CONECTADO COM SUCESSO! Número: ${connectedPhoneNumber || 'desconhecido'} (${connectedProfileName || 'Loja'}) [Instância ${INSTANCE_ID}]`
        );

        // Immediately flush encrypted backup to Cloud Firestore + renew lease
        void flushCloudAuthSync(true);
        void claimInstanceLease(true);

        emitStatusUpdate();
        processSendQueue();
      }

      if (connection === 'close') {
        const statusCode =
          lastDisconnect?.error?.output?.statusCode ??
          lastDisconnect?.error?.statusCode ??
          null;
        const errText = lastDisconnect?.error?.message || '';
        lastDisconnectCode = statusCode;

        const isLoggedOut =
          statusCode === DisconnectReason.loggedOut ||
          statusCode === 401 ||
          statusCode === DisconnectReason.forbidden ||
          statusCode === 403;

        const isConnectionReplaced =
          statusCode === DisconnectReason.connectionReplaced || statusCode === 440;

        const isRestartRequired =
          statusCode === DisconnectReason.restartRequired || statusCode === 515;

        connectedUserJid = null;
        connectedPhoneNumber = null;
        connectedProfileName = null;
        connectedSince = null;
        activeSocket = null;

        if (manualDisconnectRequested || isShuttingDown) {
          connectionState = 'disconnected';
          currentQrRaw = null;
          currentQrDataUrl = null;
          emitStatusUpdate();
          return;
        }

        // 1) Handle 440 Connection Replaced (typically rolling deploy overlap!)
        // NEVER ping-pong reconnect against a newer container, which causes WhatsApp to revoke (401) the session!
        if (isConnectionReplaced) {
          const newerTookOver = await hasNewerInstanceTakenOver();
          if (newerTookOver) {
            stoodDownForNewDeploy = true;
            connectionState = 'disconnected';
            currentQrRaw = null;
            currentQrDataUrl = null;
            lastErrorMessage = 'Nova versão em deploy assumiu a conexão WhatsApp com segurança.';
            console.log(
              '[WhatsApp Baileys] Código 440 detectado e nova instância de deploy já assumiu a sessão. Encerrando instância antiga sem desconectar o WhatsApp.'
            );
            emitStatusUpdate();
            return;
          }

          // No newer deploy instance found — wait calmly before reclaiming so we never fight a transient overlap
          consecutive440Count += 1;
          reconnectAttempt += 1;
          const delayMs = Math.min(60_000, 15_000 * consecutive440Count);
          connectionState = 'reconnecting';
          lastErrorMessage =
            'Conexão substituída temporariamente (código 440). Aguardando estabilização para reconectar sem perder a sessão...';
          emitStatusUpdate();

          clearReconnectTimer();
          reconnectTimer = setTimeout(async () => {
            reconnectTimer = null;
            if (manualDisconnectRequested || isShuttingDown || myGeneration !== socketGeneration) return;
            if (await hasNewerInstanceTakenOver()) {
              stoodDownForNewDeploy = true;
              connectionState = 'disconnected';
              emitStatusUpdate();
              return;
            }
            connectWhatsApp().catch((e) => {
              console.warn('[WhatsApp Baileys] Erro ao retomar após 440:', e?.message);
            });
          }, delayMs);
          return;
        }

        // 2) Handle 515 Restart Required (normal right after QR scan!)
        if (isRestartRequired) {
          await flushCloudAuthSync(true).catch(() => false);
          reconnectAttempt += 1;
          connectionState = 'reconnecting';
          lastErrorMessage = 'Finalizando pareamento com o WhatsApp...';
          emitStatusUpdate();
          scheduleAutoReconnect(1200, myGeneration, 'Restart obrigatório (515) após pareamento');
          return;
        }

        // 3) Handle 401 / 403 Logged Out — guard against false wipes during rolling deploys!
        if (isLoggedOut) {
          const newerTookOver = await hasNewerInstanceTakenOver();
          if (newerTookOver) {
            stoodDownForNewDeploy = true;
            connectionState = 'disconnected';
            currentQrRaw = null;
            currentQrDataUrl = null;
            console.log(
              '[WhatsApp Baileys] Código 401/403 ignorado pois nova instância de deploy já assumiu a sessão — preservando credenciais salvas.'
            );
            emitStatusUpdate();
            return;
          }

          // Check if Cloud/PostgreSQL has a fresher session written by another instance or earlier flush
          const remoteSnap = await loadBestAuthSnapshot();
          const hasFresherRemote =
            remoteSnap.hasRegisteredCreds && remoteSnap.updatedAt > loadedSnapshotUpdatedAt;

          if (hasFresherRemote || (consecutive401Count < 1 && remoteSnap.hasRegisteredCreds)) {
            consecutive401Count += 1;
            reconnectAttempt += 1;
            connectionState = 'reconnecting';
            lastErrorMessage = 'Recarregando credenciais mais recentes da nuvem e reconectando...';
            emitStatusUpdate();
            scheduleAutoReconnect(
              4000,
              myGeneration,
              `Código ${statusCode} com sessão na nuvem — tentando recarregar credenciais antes de descartar`
            );
            return;
          }

          console.warn(
            `[WhatsApp Baileys] Sessão desconectada definitivamente pelo celular (código ${statusCode}). Limpando credenciais...`
          );
          lastErrorMessage =
            'WhatsApp desconectado pelo aparelho. Clique em "Conectar / Gerar QR Code" para parear novamente.';
          connectionState = 'disconnected';
          currentQrRaw = null;
          currentQrDataUrl = null;
          await clearSavedSession();
          emitStatusUpdate();
          return;
        }

        // 4) All other drops (408, 428, 500, 503, network/DNS hiccups) -> Seamless auto-reconnect forever
        reconnectAttempt += 1;
        const delayMs = Math.min(30_000, 3000 * Math.min(reconnectAttempt, 10));
        connectionState = 'reconnecting';
        lastErrorMessage = `Conexão oscilou (código ${statusCode ?? 'rede'}${errText ? `: ${errText}` : ''}). Reconectando automaticamente...`;
        emitStatusUpdate();
        scheduleAutoReconnect(delayMs, myGeneration, `Conexão fechada (code=${statusCode})`);
      }
    });
  } catch (err: any) {
    console.error('[WhatsApp Baileys] Erro ao iniciar conexão:', err?.message || err);
    lastErrorMessage = err?.message || 'Erro temporário ao conectar ao WhatsApp. Tentando novamente...';

    // CRITICAL: Never permanently die in 'disconnected' if we have a saved session!
    const stillHasSession = !options?.forceFreshQr && (await hasSavedSession().catch(() => false));
    if (stillHasSession && !manualDisconnectRequested && !isShuttingDown && !stoodDownForNewDeploy) {
      reconnectAttempt += 1;
      const delayMs = Math.min(30_000, 5000 * Math.min(reconnectAttempt, 6));
      connectionState = 'reconnecting';
      emitStatusUpdate();
      scheduleAutoReconnect(delayMs, myGeneration, 'Exceção ao conectar com sessão salva');
    } else {
      connectionState = 'disconnected';
      emitStatusUpdate();
    }
  } finally {
    isConnectingLock = false;
  }
}

export async function disconnectWhatsApp(clearSession: boolean = true): Promise<void> {
  manualDisconnectRequested = true;
  clearReconnectTimer();
  socketGeneration += 1;

  if (activeSocket) {
    if (clearSession && connectionState === 'connected') {
      try {
        await activeSocket.logout?.();
      } catch {}
    }
    cleanupActiveSocket();
  }

  if (clearSession) {
    await clearSavedSession();
    resolvedJidCache.clear();
  }

  connectionState = 'disconnected';
  currentQrRaw = null;
  currentQrDataUrl = null;
  qrGeneratedAt = null;
  connectedUserJid = null;
  connectedPhoneNumber = null;
  connectedProfileName = null;
  connectedSince = null;
  lastErrorMessage = null;
  reconnectAttempt = 0;
  consecutive401Count = 0;
  consecutive440Count = 0;
  emitStatusUpdate();
}

/**
 * Graceful shutdown for container deploys (SIGTERM / SIGINT).
 * Closes WebSocket cleanly WITHOUT logging out and flushes latest Signal keys to Cloud + PostgreSQL.
 */
export async function gracefulShutdownWhatsApp(): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;

  clearReconnectTimer();
  if (watchdogTimer) {
    clearInterval(watchdogTimer);
    watchdogTimer = null;
  }

  console.log('[WhatsApp Baileys] Encerramento gracioso (deploy/reinício): salvando sessão e fechando socket sem deslogar...');

  // Close WebSocket cleanly (end, NEVER logout!) so new container won't suffer 440 conflict
  cleanupActiveSocket();

  // Flush any pending credentials & Signal keys to encrypted Cloud Firestore (max 3.5s)
  try {
    await Promise.race([
      flushCloudAuthSync(true),
      new Promise((resolve) => setTimeout(resolve, 3500)),
    ]);
    console.log('[WhatsApp Baileys] Sessão salva na nuvem com sucesso antes do encerramento.');
  } catch (err: any) {
    console.warn('[WhatsApp Baileys] Aviso ao salvar sessão no encerramento:', err?.message);
  }
}

function startWatchdog() {
  if (watchdogTimer) return;
  watchdogTimer = setInterval(async () => {
    if (isShuttingDown || manualDisconnectRequested || stoodDownForNewDeploy) return;

    try {
      // 1) If connected: verify socket isn't zombie, renew lease, and yield if newer deploy claimed lease
      if (connectionState === 'connected') {
        const newerTookOver = await hasNewerInstanceTakenOver();
        if (newerTookOver) {
          console.log(
            '[WhatsApp Baileys] Watchdog detectou nova instância de deploy ativa. Encerrando socket antigo sem deslogar.'
          );
          stoodDownForNewDeploy = true;
          cleanupActiveSocket();
          connectionState = 'disconnected';
          connectedUserJid = null;
          connectedPhoneNumber = null;
          connectedProfileName = null;
          connectedSince = null;
          emitStatusUpdate();
          return;
        }

        const wsReadyState = activeSocket?.ws?.readyState;
        if (typeof wsReadyState === 'number' && wsReadyState >= 2) {
          console.warn('[WhatsApp Baileys] Watchdog detectou WebSocket encerrado silenciosamente. Reconectando...');
          cleanupActiveSocket();
          connectionState = 'reconnecting';
          emitStatusUpdate();
          void connectWhatsApp();
          return;
        }

        // Renew lease heartbeat (PostgreSQL every 30s, Cloud Firestore every 2 min)
        void claimInstanceLease(false);
        return;
      }

      // 2) If stuck in connecting/reconnecting for > 90s without a scheduled timer, force recovery
      if (
        (connectionState === 'connecting' || connectionState === 'reconnecting') &&
        !reconnectTimer &&
        Date.now() - connectingStartedAt > 90_000
      ) {
        console.warn('[WhatsApp Baileys] Watchdog detectou conexão travada há >90s. Reiniciando tentativa...');
        isConnectingLock = false;
        cleanupActiveSocket();
        void connectWhatsApp();
        return;
      }

      // 3) If disconnected with no timer (e.g., cold-start DB delay at boot), check if session exists and auto-connect!
      if (connectionState === 'disconnected' && !reconnectTimer && !isConnectingLock) {
        const exists = await hasSavedSession();
        if (exists) {
          const newerTookOver = await hasNewerInstanceTakenOver();
          if (!newerTookOver) {
            console.log('[WhatsApp Baileys] Watchdog encontrou sessão salva em modo desconectado. Reconectando automaticamente...');
            void connectWhatsApp();
          }
        }
      }
    } catch (err: any) {
      console.warn('[WhatsApp Baileys] Aviso no watchdog:', err?.message);
    }
  }, 30_000);
}

export async function initWhatsAppAutoConnect(
  getStoreInfo: () => any,
  broadcastSSE: (payload: any) => void
): Promise<void> {
  getStoreInfoProvider = getStoreInfo;
  broadcastSSEProvider = broadcastSSE;
  startWatchdog();

  try {
    const exists = await hasSavedSession();
    if (!exists) {
      console.log(
        '[WhatsApp Baileys] Nenhuma sessão WhatsApp pareada ainda. Aguardando pareamento via QR Code no painel.'
      );
      return;
    }

    // Check if an older container was actively connected moments ago (rolling deploy handoff)
    const prevLease = await readRemoteInstanceLease();
    const otherInstanceRecentlyActive =
      Boolean(prevLease && prevLease.instanceId !== INSTANCE_ID) &&
      Date.now() - (prevLease?.heartbeatAt || prevLease?.claimedAt || 0) < 60_000;

    // Immediately announce our new deploy lease so the older container stops reconnecting & flushes final keys
    myLeaseClaimedAt = Date.now();
    await claimInstanceLease(true);

    if (otherInstanceRecentlyActive) {
      console.log(
        '[WhatsApp Baileys] Deploy detectado com instância anterior ativa — aguardando 2,5s para transição limpa da sessão sem conflito 440...'
      );
      await new Promise((r) => setTimeout(r, 2500));
    }

    console.log('[WhatsApp Baileys] Sessão salva encontrada! Reconectando automaticamente em segundo plano...');
    await connectWhatsApp();
  } catch (err: any) {
    console.warn('[WhatsApp Baileys] Erro na inicialização automática (watchdog tentará novamente):', err?.message);
  }
}

// =========================================================================
// Brazilian Phone Normalization & Safe Dispatch Queue
// =========================================================================

function buildBrazilPhoneCandidates(rawPhone: string): string[] {
  const digitsOnly = String(rawPhone || '').replace(/\D/g, '').replace(/^0+/, '');
  if (digitsOnly.length < 8) return [];

  const candidates: string[] = [];
  const pushUnique = (val: string) => {
    if (val && !candidates.includes(val)) candidates.push(val);
  };

  let withCountry = digitsOnly;
  if (digitsOnly.length === 10 || digitsOnly.length === 11) {
    withCountry = `55${digitsOnly}`;
  }

  pushUnique(withCountry);

  // Handle Brazilian mobile 9th-digit variation (55 + 2-digit DDD + 9 + 8 digits <-> 55 + 2-digit DDD + 8 digits)
  if (withCountry.startsWith('55')) {
    const ddd = withCountry.slice(2, 4);
    const local = withCountry.slice(4);
    if (local.length === 9 && local.startsWith('9')) {
      pushUnique(`55${ddd}${local.slice(1)}`);
    } else if (local.length === 8 && /^[6-9]/.test(local)) {
      pushUnique(`55${ddd}9${local}`);
    }
  }

  return candidates;
}

async function resolveWhatsAppJid(sock: any, rawPhone: string): Promise<string | null> {
  const candidates = buildBrazilPhoneCandidates(rawPhone);
  if (candidates.length === 0) return null;

  const primaryKey = candidates[0];
  const cached = resolvedJidCache.get(primaryKey);
  if (cached && Date.now() - cached.cachedAt < 24 * 60 * 60 * 1000) {
    return cached.jid;
  }

  if (typeof sock?.onWhatsApp === 'function') {
    for (const candidate of candidates) {
      try {
        const res = await sock.onWhatsApp(`${candidate}@s.whatsapp.net`);
        const found = Array.isArray(res) ? res.find((r: any) => r?.exists && r?.jid) : null;
        if (found?.jid) {
          resolvedJidCache.set(primaryKey, { jid: found.jid, cachedAt: Date.now() });
          return found.jid;
        }
      } catch {
        // Fallback to next candidate or direct JID
      }
    }
  }

  // Fallback directly to primary formatted Brazilian JID
  return `${primaryKey}@s.whatsapp.net`;
}

const sendQueue: QueuedWhatsAppTask[] = [];
let isProcessingQueue = false;

async function waitForConnectionIfReconnecting(maxWaitMs: number = 20_000): Promise<boolean> {
  const getState = (): WhatsAppConnectionState => connectionState;
  const initialState = getState();
  if (activeSocket && initialState === 'connected') return true;
  if (initialState !== 'connecting' && initialState !== 'reconnecting') return false;

  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline && !isShuttingDown) {
    const curState = getState();
    if (activeSocket && curState === 'connected') return true;
    if (curState !== 'connecting' && curState !== 'reconnecting') return false;
    await new Promise((r) => setTimeout(r, 500));
  }
  return Boolean(activeSocket && getState() === 'connected');
}

async function processSendQueue(): Promise<void> {
  if (isProcessingQueue) return;
  if (sendQueue.length === 0) return;

  isProcessingQueue = true;
  try {
    while (sendQueue.length > 0) {
      const task = sendQueue.shift()!;
      const storeInfo = getStoreInfoProvider?.() || {};

      if (!task.bypassAutoToggle && storeInfo.whatsappAutoSendEnabled === false) {
        recordDispatchLog({
          orderId: task.orderId,
          customerName: task.customerName,
          phone: task.phone,
          eventType: task.eventType,
          message: task.message,
          status: 'skipped',
          error: 'Envio automático pelo WhatsApp está desativado nas configurações.',
        });
        task.resolve({ success: false, error: 'Envio automático pelo WhatsApp está desativado.' });
        continue;
      }

      // If a deploy/reconnect is currently finishing, hold the message briefly instead of dropping it
      const ready = await waitForConnectionIfReconnecting(20_000);
      if (!ready || !activeSocket || connectionState !== 'connected') {
        recordDispatchLog({
          orderId: task.orderId,
          customerName: task.customerName,
          phone: task.phone,
          eventType: task.eventType,
          message: task.message,
          status: 'skipped',
          error: 'WhatsApp da loja não está conectado (escaneie o QR Code no painel).',
        });
        task.resolve({ success: false, error: 'WhatsApp da loja não está conectado.' });
        continue;
      }

      try {
        const jid = await resolveWhatsAppJid(activeSocket, task.phone);
        if (!jid) {
          recordDispatchLog({
            orderId: task.orderId,
            customerName: task.customerName,
            phone: task.phone,
            eventType: task.eventType,
            message: task.message,
            status: 'failed',
            error: 'Número de telefone inválido ou incompleto.',
          });
          task.resolve({ success: false, error: 'Número de telefone inválido ou incompleto.' });
          continue;
        }

        await activeSocket.sendMessage(jid, { text: task.message });

        console.log(
          `[WhatsApp Baileys] Mensagem enviada (${task.eventType}) para ${jid}${task.orderId ? ` [Pedido #${task.orderId}]` : ''}`
        );

        recordDispatchLog({
          orderId: task.orderId,
          customerName: task.customerName,
          phone: task.phone,
          resolvedJid: jid,
          eventType: task.eventType,
          message: task.message,
          status: 'sent',
        });

        task.resolve({ success: true, resolvedJid: jid });
      } catch (err: any) {
        const errMsg = err?.message || 'Erro ao enviar mensagem pelo WhatsApp.';
        console.warn(`[WhatsApp Baileys] Falha ao enviar (${task.eventType}) para ${task.phone}:`, errMsg);
        recordDispatchLog({
          orderId: task.orderId,
          customerName: task.customerName,
          phone: task.phone,
          eventType: task.eventType,
          message: task.message,
          status: 'failed',
          error: errMsg,
        });
        task.resolve({ success: false, error: errMsg });
      }

      // Gentle spacing between consecutive messages to avoid WhatsApp rate-limits
      if (sendQueue.length > 0) {
        await new Promise((r) => setTimeout(r, 850));
      }
    }
  } finally {
    isProcessingQueue = false;
  }
}

export function sendWhatsAppMessage(params: {
  phone?: string | null;
  message: string;
  orderId?: string | number;
  customerName?: string | null;
  eventType: string;
  dedupKey?: string;
  bypassAutoToggle?: boolean;
}): Promise<{ success: boolean; error?: string; resolvedJid?: string }> {
  const cleanPhone = String(params.phone || '').trim();
  const digits = cleanPhone.replace(/\D/g, '');
  const trimmedMsg = String(params.message || '').trim().slice(0, 4000);

  if (digits.length < 8) {
    return Promise.resolve({ success: false, error: 'Cliente sem telefone válido cadastrado.' });
  }
  if (!trimmedMsg) {
    return Promise.resolve({ success: false, error: 'Mensagem vazia.' });
  }

  // Deduplication window (15s) to prevent accidental double dispatches
  if (params.dedupKey) {
    const now = Date.now();
    const prevTs = recentDedupMap.get(params.dedupKey);
    if (prevTs && now - prevTs < 15000) {
      return Promise.resolve({ success: true });
    }
    recentDedupMap.set(params.dedupKey, now);
    if (recentDedupMap.size > 500) {
      for (const [k, ts] of recentDedupMap.entries()) {
        if (now - ts > 60000) recentDedupMap.delete(k);
      }
    }
  }

  return new Promise((resolve) => {
    sendQueue.push({
      phone: cleanPhone,
      message: trimmedMsg,
      orderId: params.orderId !== undefined ? String(params.orderId) : undefined,
      customerName: params.customerName ? String(params.customerName) : undefined,
      eventType: params.eventType,
      dedupKey: params.dedupKey,
      bypassAutoToggle: params.bypassAutoToggle,
      resolve,
    });
    void processSendQueue();
  });
}

/**
 * Fire-and-forget wrapper used by order creation, status updates, payment confirmation,
 * 90-min alerts, daily scheduled reminders, and 48h frozen reminders.
 */
export function dispatchOrderWhatsAppAsync(params: {
  phone?: string | null;
  message: string;
  orderId?: string | number;
  customerName?: string | null;
  eventType: string;
  dedupKey?: string;
}): void {
  const digits = String(params.phone || '').replace(/\D/g, '');
  if (digits.length < 8) return;
  void sendWhatsAppMessage(params).catch((err) => {
    console.warn('[WhatsApp Baileys] Erro inesperado na fila de envio:', err?.message);
  });
}

export function getWhatsAppStatus() {
  const storeInfo = getStoreInfoProvider?.() || {};
  const sentCount = dispatchLogs.filter((l) => l.status === 'sent').length;
  const failedCount = dispatchLogs.filter((l) => l.status === 'failed').length;

  return {
    status: connectionState,
    isConnected: connectionState === 'connected',
    qrCodeDataUrl: connectionState === 'qr' ? currentQrDataUrl : null,
    qrGeneratedAt: connectionState === 'qr' ? qrGeneratedAt : null,
    connectedPhone: connectedPhoneNumber,
    connectedName: connectedProfileName,
    connectedSince,
    lastError: lastErrorMessage,
    lastDisconnectCode,
    reconnectAttempt,
    queueLength: sendQueue.length,
    whatsappAutoSendEnabled: storeInfo.whatsappAutoSendEnabled !== false,
    cloudBackupActive: Boolean(lastCloudBackupAt),
    lastCloudBackupAt,
    persistenceSource: lastPersistenceSource,
    stats: {
      totalLogs: dispatchLogs.length,
      sent: sentCount,
      failed: failedCount,
    },
    rules: WHATSAPP_NOTIFICATION_RULES,
  };
}

export function getWhatsAppLogs(): WhatsAppDispatchLogEntry[] {
  return dispatchLogs;
}

export function clearWhatsAppLogs(): void {
  dispatchLogs = [];
  persistLogs();
}
