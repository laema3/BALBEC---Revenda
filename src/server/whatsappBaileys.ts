import fs from 'fs';
import path from 'path';
import QRCode from 'qrcode';
import pino from 'pino';
import { pool, isDatabaseConfigured } from '../db/index';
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
let manualDisconnectRequested = false;
let isConnectingLock = false;
let socketGeneration = 0;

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
      time: Date.now(),
    });
  } catch {}
}

// =========================================================================
// Hybrid PostgreSQL + Disk Auth State so WhatsApp stays connected 24/7
// even across container redeploys or server restarts
// =========================================================================

async function ensureAuthTableExists(): Promise<boolean> {
  if (!isDatabaseConfigured()) return false;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS whatsapp_auth_keys (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at BIGINT
      )
    `);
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

async function hasSavedSession(): Promise<boolean> {
  try {
    const credsDiskPath = resolveConfinedAuthPath('creds');
    if (fs.existsSync(credsDiskPath)) return true;
  } catch {}

  if (isDatabaseConfigured()) {
    try {
      const ok = await ensureAuthTableExists();
      if (ok) {
        const res = await pool.query(`SELECT 1 FROM whatsapp_auth_keys WHERE key = $1 LIMIT 1`, ['creds']);
        if (res.rows && res.rows.length > 0) return true;
      }
    } catch {}
  }
  return false;
}

async function clearSavedSession(): Promise<void> {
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
        await pool.query('DELETE FROM whatsapp_auth_keys');
      }
    } catch (err: any) {
      console.warn('[WhatsApp Baileys] Aviso ao limpar sessão no PostgreSQL:', err?.message);
    }
  }
}

async function createHybridAuthState(baileys: any): Promise<{
  state: any;
  saveCreds: () => Promise<void>;
}> {
  const { initAuthCreds, BufferJSON, proto } = baileys;
  const useDb = await ensureAuthTableExists();

  // Load cache from DB (preferred) or disk
  const storeCache = new Map<string, string>();

  if (useDb) {
    try {
      const rowsRes = await pool.query('SELECT key, value FROM whatsapp_auth_keys');
      for (const row of rowsRes.rows || []) {
        if (row?.key && typeof row?.value === 'string') {
          storeCache.set(row.key, row.value);
        }
      }
    } catch (err: any) {
      console.warn('[WhatsApp Baileys] Falha ao carregar sessão do PostgreSQL, usando disco:', err?.message);
    }
  }

  // Fallback / hydrate from local disk if cache is empty
  if (storeCache.size === 0) {
    try {
      if (fs.existsSync(AUTH_DIR)) {
        const files = fs.readdirSync(AUTH_DIR).filter((f) => f.endsWith('.json'));
        for (const file of files) {
          const full = path.resolve(AUTH_DIR, file);
          if (!full.startsWith(AUTH_DIR + path.sep)) continue;
          const key = file.slice(0, -5);
          const raw = fs.readFileSync(full, 'utf-8');
          storeCache.set(key, raw);
          if (useDb) {
            pool
              .query(
                'INSERT INTO whatsapp_auth_keys (key, value, updated_at) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at',
                [key, raw, Date.now()]
              )
              .catch(() => {});
          }
        }
      }
    } catch {}
  }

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
    storeCache.set(safeKey, serialized);

    try {
      const diskPath = resolveConfinedAuthPath(safeKey);
      const tmpPath = `${diskPath}.tmp`;
      fs.writeFileSync(tmpPath, serialized, 'utf-8');
      fs.renameSync(tmpPath, diskPath);
    } catch {}

    if (useDb) {
      try {
        await pool.query(
          'INSERT INTO whatsapp_auth_keys (key, value, updated_at) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at',
          [safeKey, serialized, Date.now()]
        );
      } catch {}
    }
  };

  const removeData = async (key: string): Promise<void> => {
    const safeKey = safeAuthFilename(key);
    storeCache.delete(safeKey);

    try {
      const diskPath = resolveConfinedAuthPath(safeKey);
      if (fs.existsSync(diskPath)) fs.unlinkSync(diskPath);
    } catch {}

    if (useDb) {
      try {
        await pool.query('DELETE FROM whatsapp_auth_keys WHERE key = $1', [safeKey]);
      } catch {}
    }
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
// Baileys Socket Lifecycle & Auto-Reconnect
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

export async function connectWhatsApp(options?: { forceFreshQr?: boolean }): Promise<void> {
  if (isConnectingLock && !options?.forceFreshQr) {
    return;
  }

  clearReconnectTimer();
  manualDisconnectRequested = false;
  isConnectingLock = true;
  const myGeneration = ++socketGeneration;

  try {
    cleanupActiveSocket();

    if (options?.forceFreshQr) {
      await clearSavedSession();
      resolvedJidCache.clear();
    }

    connectionState = 'connecting';
    currentQrRaw = null;
    currentQrDataUrl = null;
    qrGeneratedAt = null;
    lastErrorMessage = null;
    emitStatusUpdate();

    const baileys = await loadBaileys();
    const makeWASocket = baileys.makeWASocket || baileys.default;
    const { DisconnectReason, fetchLatestBaileysVersion, Browsers, makeCacheableSignalKeyStore } = baileys;

    const { state, saveCreds } = await createHybridAuthState(baileys);

    let version: [number, number, number] | undefined;
    try {
      const latest = await fetchLatestBaileysVersion();
      if (latest?.version) {
        version = latest.version;
      }
    } catch (verErr: any) {
      console.warn('[WhatsApp Baileys] Usando versão padrão do protocolo (falha ao consultar versão mais recente):', verErr?.message);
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

    if (myGeneration !== socketGeneration) {
      try { sock.end?.(undefined); } catch {}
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
          `[WhatsApp Baileys] CONECTADO COM SUCESSO! Número: ${connectedPhoneNumber || 'desconhecido'} (${connectedProfileName || 'Loja'})`
        );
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
          statusCode === DisconnectReason.forbidden;

        const isRestartRequired = statusCode === DisconnectReason.restartRequired || statusCode === 515;

        connectedUserJid = null;
        connectedPhoneNumber = null;
        connectedProfileName = null;
        connectedSince = null;
        activeSocket = null;

        if (manualDisconnectRequested) {
          connectionState = 'disconnected';
          currentQrRaw = null;
          currentQrDataUrl = null;
          emitStatusUpdate();
          return;
        }

        if (isLoggedOut) {
          console.warn('[WhatsApp Baileys] Sessão desconectada pelo celular (Logged Out). Limpando credenciais...');
          lastErrorMessage = 'WhatsApp desconectado pelo aparelho. Clique em "Gerar QR Code" para reconectar.';
          connectionState = 'disconnected';
          currentQrRaw = null;
          currentQrDataUrl = null;
          await clearSavedSession();
          emitStatusUpdate();
          return;
        }

        // Auto-reconnect seamlessly (including 515 restartRequired right after QR scan!)
        reconnectAttempt += 1;
        const delayMs = isRestartRequired
          ? 1200
          : Math.min(30000, 3000 * Math.min(reconnectAttempt, 6));

        connectionState = 'reconnecting';
        lastErrorMessage = isRestartRequired
          ? 'Finalizando pareamento com o WhatsApp...'
          : `Conexão oscilou (código ${statusCode ?? 'rede'}${errText ? `: ${errText}` : ''}). Reconectando automaticamente...`;
        console.log(
          `[WhatsApp Baileys] Conexão fechada (code=${statusCode}). Reconectando em ${Math.round(delayMs / 1000)}s (tentativa ${reconnectAttempt})...`
        );
        emitStatusUpdate();

        clearReconnectTimer();
        reconnectTimer = setTimeout(() => {
          if (!manualDisconnectRequested && myGeneration === socketGeneration) {
            connectWhatsApp().catch((e) => {
              console.warn('[WhatsApp Baileys] Erro na reconexão automática:', e?.message);
            });
          }
        }, delayMs);
      }
    });
  } catch (err: any) {
    console.error('[WhatsApp Baileys] Erro ao iniciar conexão:', err?.message || err);
    connectionState = 'disconnected';
    lastErrorMessage = err?.message || 'Erro ao iniciar conexão com o WhatsApp.';
    emitStatusUpdate();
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
  emitStatusUpdate();
}

export async function initWhatsAppAutoConnect(
  getStoreInfo: () => any,
  broadcastSSE: (payload: any) => void
): Promise<void> {
  getStoreInfoProvider = getStoreInfo;
  broadcastSSEProvider = broadcastSSE;

  try {
    const exists = await hasSavedSession();
    if (exists) {
      console.log('[WhatsApp Baileys] Sessão salva encontrada! Reconectando automaticamente em segundo plano...');
      await connectWhatsApp();
    } else {
      console.log('[WhatsApp Baileys] Nenhuma sessão WhatsApp pareada ainda. Aguardando pareamento via QR Code no painel.');
    }
  } catch (err: any) {
    console.warn('[WhatsApp Baileys] Erro na inicialização automática:', err?.message);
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

      if (!activeSocket || connectionState !== 'connected') {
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
