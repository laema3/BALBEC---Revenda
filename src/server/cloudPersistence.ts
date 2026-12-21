import { initializeApp, getApps } from 'firebase/app';
import { getFirestore, doc, getDoc, setDoc } from 'firebase/firestore';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import firebaseConfigJson from '../../firebase-applet-config.json';

const SYNC_KEY = 'balbec_server_sync_v1';
const COLLECTION_NAME = 'balbec_cloud_store';
const MAX_CHUNK_BYTES = 600_000; // Safe margin below Firestore 1MB limit

const lastCloudHashes: Record<string, string> = {};
let lastCloudWriteError: { code: string; message: string; isQuotaExceeded: boolean; at: number } | null = null;

function hashPayload(str: string): string {
  return crypto.createHash('sha256').update(str).digest('hex');
}

export function getLastCloudWriteStatus() {
  return lastCloudWriteError;
}

export function clearLastCloudWriteError() {
  lastCloudWriteError = null;
}

function recordCloudWriteError(scope: string, err: any) {
  const msg = String(err?.message || err || '');
  const code = String(err?.code || '');
  const isQuotaExceeded =
    code === 'resource-exhausted' ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.toLowerCase().includes('quota');
  lastCloudWriteError = {
    code: code || (isQuotaExceeded ? 'resource-exhausted' : 'unknown'),
    message: msg,
    isQuotaExceeded,
    at: Date.now(),
  };
  console.warn(`[CloudPersistence] Aviso ao salvar ${scope}:`, msg);
}

function loadFirebaseConfig() {
  const candidates = [
    path.join(process.cwd(), 'firebase-applet-config.json'),
    path.join(process.cwd(), '..', 'firebase-applet-config.json'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (parsed && parsed.projectId && parsed.apiKey) {
          return parsed;
        }
      }
    } catch {}
  }
  return firebaseConfigJson;
}

let firestoreInstance: ReturnType<typeof getFirestore> | null = null;

export function getCloudFirestore() {
  if (firestoreInstance) return firestoreInstance;
  try {
    const config = loadFirebaseConfig();
    if (!config.apiKey) return null;
    const existingApps = getApps();
    const app = existingApps.length > 0 ? existingApps[0] : initializeApp(config, 'balbec-cloud-persistence');
    firestoreInstance = getFirestore(app, config.firestoreDatabaseId);
    return firestoreInstance;
  } catch (err: any) {
    console.warn('[CloudPersistence] Aviso ao inicializar Firestore:', err?.message || err);
    return null;
  }
}

export interface DeletedIdsRegistry {
  categories: Record<string, number>;
  products: Record<string, number>;
  orders: Record<string, number>;
  customers: Record<string, number>;
  users: Record<string, number>;
  tables: Record<string, number>;
  tvMedia: Record<string, number>;
  totemBackups: Record<string, number>;
  ordersClearedAt?: number;
  updatedAt: number;
}

export function createEmptyDeletedRegistry(): DeletedIdsRegistry {
  return {
    categories: {},
    products: {},
    orders: {},
    customers: {},
    users: {},
    tables: {},
    tvMedia: {},
    totemBackups: {},
    ordersClearedAt: 0,
    updatedAt: 0,
  };
}

export function mergeDeletedRegistries(
  a?: Partial<DeletedIdsRegistry> | null,
  b?: Partial<DeletedIdsRegistry> | null
): DeletedIdsRegistry {
  const result = createEmptyDeletedRegistry();
  const keys: Array<keyof Omit<DeletedIdsRegistry, 'ordersClearedAt' | 'updatedAt'>> = [
    'categories',
    'products',
    'orders',
    'customers',
    'users',
    'tables',
    'tvMedia',
    'totemBackups',
  ];

  for (const k of keys) {
    const mapA = (a && a[k] && typeof a[k] === 'object') ? a[k]! : {};
    const mapB = (b && b[k] && typeof b[k] === 'object') ? b[k]! : {};
    const merged: Record<string, number> = { ...mapA };
    for (const [id, ts] of Object.entries(mapB)) {
      merged[id] = Math.max(Number(merged[id] || 0), Number(ts || 0));
    }
    result[k] = merged;
  }

  result.ordersClearedAt = Math.max(Number(a?.ordersClearedAt || 0), Number(b?.ordersClearedAt || 0));
  result.updatedAt = Math.max(Number(a?.updatedAt || 0), Number(b?.updatedAt || 0), Date.now());
  return result;
}

function withTimeout<T>(promise: Promise<T>, ms = 8000, fallback: T): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))
  ]);
}

/**
 * Salva um objeto único (ex: storeInfo ou deletedIds) no Cloud Firestore.
 */
export async function saveSingleToCloud(key: string, data: any, force = false): Promise<boolean> {
  const db = getCloudFirestore();
  if (!db || data === undefined || data === null) return false;
  try {
    let payloadJson = JSON.stringify(data);
    // Se exceder o limite seguro por conta de imagem base64 gigante, preserva versão leve na nuvem
    if (Buffer.byteLength(payloadJson, 'utf8') > MAX_CHUNK_BYTES && typeof data === 'object') {
      const copy = { ...data };
      if (copy.logoUrl && copy.logoUrl.startsWith('data:') && copy.logoUrl.length > 250_000) {
        delete copy.logoUrl;
      }
      payloadJson = JSON.stringify(copy);
    }

    const digest = hashPayload(payloadJson);
    if (!force && lastCloudHashes[`single_${key}`] === digest) {
      return true;
    }

    const ref = doc(db, COLLECTION_NAME, `single_${key}`);
    const writeRes = await withTimeout(
      setDoc(ref, {
        syncKey: SYNC_KEY,
        updatedAt: Date.now(),
        payloadJson,
      }).then(() => true),
      8000,
      false
    );
    if (writeRes) {
      lastCloudHashes[`single_${key}`] = digest;
      lastCloudWriteError = null;
    } else if (!lastCloudWriteError || Date.now() - lastCloudWriteError.at > 10000) {
      lastCloudWriteError = {
        code: 'timeout-or-quota',
        message: `Tempo limite esgotado ao salvar ${key} no Cloud Firestore.`,
        isQuotaExceeded: false,
        at: Date.now(),
      };
    }
    return writeRes;
  } catch (err: any) {
    recordCloudWriteError(`single_${key}`, err);
    return false;
  }
}

/**
 * Carrega um objeto único (ex: storeInfo ou deletedIds) do Cloud Firestore.
 */
export async function loadSingleFromCloud<T>(key: string, fallback: T): Promise<T> {
  const db = getCloudFirestore();
  if (!db) return fallback;
  try {
    const ref = doc(db, COLLECTION_NAME, `single_${key}`);
    const snap = await withTimeout(getDoc(ref), 4000, null);
    if (snap && snap.exists()) {
      const d = snap.data();
      if (d && typeof d.payloadJson === 'string') {
        lastCloudHashes[`single_${key}`] = hashPayload(d.payloadJson);
        return JSON.parse(d.payloadJson) as T;
      }
    }
  } catch (err: any) {
    console.warn(`[CloudPersistence] Aviso ao carregar single_${key}:`, err?.message || err);
  }
  return fallback;
}

/**
 * Divide e salva uma coleção em chunks no Cloud Firestore para nunca exceder o limite de 1MB por documento.
 */
const activeSaveTimers: Record<string, NodeJS.Timeout> = {};

export function saveCollectionToCloudDebounced(collectionKey: string, items: any[], delayMs = 400): void {
  if (activeSaveTimers[collectionKey]) {
    clearTimeout(activeSaveTimers[collectionKey]);
  }
  activeSaveTimers[collectionKey] = setTimeout(() => {
    saveCollectionToCloud(collectionKey, items).catch(() => {});
  }, delayMs);
}

function compactItemForCloud(collectionKey: string, rawItem: any): any {
  if (!rawItem || typeof rawItem !== 'object') return rawItem;

  // Compacta snapshots de Totem Backups para não consumir megabytes de cota diária do Firestore
  if (collectionKey === 'totemBackups') {
    return {
      ...rawItem,
      categories: Array.isArray(rawItem.categories)
        ? rawItem.categories.map((c: any) => ({
            id: c.id,
            name: c.name,
            externalId: c.externalId ?? null,
            order: c.order ?? 0,
            isVisible: c.isVisible !== false,
            modality: c.modality || 'pronto',
            saleMode: c.saleMode || 'pack',
            defaultPackSize: c.defaultPackSize ?? 1,
            availableForDelivery: c.availableForDelivery !== false,
            availableInStore: c.availableInStore !== false,
            availableForKiosk: c.availableForKiosk !== false,
          }))
        : [],
      products: Array.isArray(rawItem.products)
        ? rawItem.products.map((p: any) => ({
            id: p.id,
            categoryId: p.categoryId ?? null,
            frozenCategoryId: p.frozenCategoryId ?? null,
            name: p.name,
            externalId: p.externalId ?? null,
            price: p.price ?? 0,
            isActive: p.isActive !== false,
            availableForDelivery: p.availableForDelivery !== false,
            availableInStore: p.availableInStore !== false,
            availableForKiosk: p.availableForKiosk !== false,
            minFrozenQuantity: p.minFrozenQuantity ?? 1,
            imageUrl: p.imageUrl && !String(p.imageUrl).startsWith('data:') ? p.imageUrl : '',
          }))
        : [],
    };
  }

  return rawItem;
}

export async function saveCollectionToCloud(collectionKey: string, items: any[], force = false): Promise<boolean> {
  const db = getCloudFirestore();
  if (!db || !Array.isArray(items)) return false;

  try {
    // Para totemBackups, mantém no máximo os 5 snapshots mais recentes na nuvem para economizar cota
    const effectiveItems = collectionKey === 'totemBackups' ? items.slice(0, 5) : items;

    const preparedItems = effectiveItems
      .filter((rawItem) => rawItem && typeof rawItem === 'object')
      .map((rawItem) => compactItemForCloud(collectionKey, rawItem));

    const collectionDigest = hashPayload(JSON.stringify(preparedItems));
    if (!force && lastCloudHashes[`col_${collectionKey}`] === collectionDigest) {
      return true;
    }

    const chunks: any[][] = [];
    let currentChunk: any[] = [];
    let currentBytes = 2;

    for (const rawItem of preparedItems) {
      let itemToStore = rawItem;
      let serialized = JSON.stringify(itemToStore);
      let itemBytes = Buffer.byteLength(serialized, 'utf8');

      // Se um único item tiver uma imagem base64 gigante (>450KB), enxuga a imagem apenas no backup da nuvem se necessário
      if (itemBytes > 450_000) {
        itemToStore = { ...rawItem };
        if (itemToStore.imageUrl && String(itemToStore.imageUrl).startsWith('data:')) {
          itemToStore.imageUrl = '';
        }
        if (itemToStore.url && String(itemToStore.url).startsWith('data:')) {
          itemToStore.url = '';
        }
        serialized = JSON.stringify(itemToStore);
        itemBytes = Buffer.byteLength(serialized, 'utf8');
      }

      if (currentChunk.length > 0 && (currentBytes + itemBytes > MAX_CHUNK_BYTES || currentChunk.length >= 100)) {
        chunks.push(currentChunk);
        currentChunk = [];
        currentBytes = 2;
      }

      currentChunk.push(itemToStore);
      currentBytes += itemBytes + 1;
    }

    if (currentChunk.length > 0) {
      chunks.push(currentChunk);
    }

    const now = Date.now();
    // Grava cada chunk em paralelo com timeout de 8000ms
    const writeRes = await withTimeout(
      Promise.all(
        chunks.map((chunk, idx) => {
          const chunkRef = doc(db, COLLECTION_NAME, `${collectionKey}_chunk_${idx}`);
          return setDoc(chunkRef, {
            syncKey: SYNC_KEY,
            updatedAt: now,
            chunkIndex: idx,
            itemCount: chunk.length,
            payloadJson: JSON.stringify(chunk),
          });
        })
      ).then(() => true),
      8000,
      false
    );

    if (writeRes) {
      // Grava o metadado da coleção por último (commit atômico lógico)
      const metaRef = doc(db, COLLECTION_NAME, `${collectionKey}_meta`);
      const metaOk = await withTimeout(
        setDoc(metaRef, {
          syncKey: SYNC_KEY,
          updatedAt: now,
          chunkCount: chunks.length,
          totalItems: preparedItems.length,
        }).then(() => true),
        8000,
        false
      );
      if (metaOk) {
        lastCloudHashes[`col_${collectionKey}`] = collectionDigest;
        lastCloudWriteError = null;
        return true;
      }
    }

    if (!lastCloudWriteError || Date.now() - lastCloudWriteError.at > 10000) {
      lastCloudWriteError = {
        code: 'timeout-or-quota',
        message: `Falha ou tempo limite ao gravar coleção ${collectionKey} no Cloud Firestore.`,
        isQuotaExceeded: false,
        at: Date.now(),
      };
    }
    return false;
  } catch (err: any) {
    recordCloudWriteError(`coleção ${collectionKey}`, err);
    return false;
  }
}

export interface CloudCollectionResult {
  items: any[];
  updatedAt: number;
  existsInCloud: boolean;
}

/**
 * Carrega uma coleção completa do Cloud Firestore remontando todos os seus chunks.
 */
export async function loadCollectionFromCloud(collectionKey: string): Promise<CloudCollectionResult | null> {
  const db = getCloudFirestore();
  if (!db) return null;

  try {
    const metaRef = doc(db, COLLECTION_NAME, `${collectionKey}_meta`);
    const metaSnap = await withTimeout(getDoc(metaRef), 4000, null);
    if (!metaSnap) {
      // Timeout ou erro de rede: retorna null para que o servidor NUNCA sobrescreva a nuvem com seed
      return null;
    }
    if (!metaSnap.exists()) {
      // Coleção confirmadamente ainda não criada no Cloud Firestore
      return { items: [], updatedAt: 0, existsInCloud: false };
    }

    const meta = metaSnap.data();
    const chunkCount = Number(meta?.chunkCount || 0);
    const updatedAt = Number(meta?.updatedAt || 0);

    if (chunkCount <= 0) {
      lastCloudHashes[`col_${collectionKey}`] = hashPayload('[]');
      return { items: [], updatedAt, existsInCloud: true };
    }

    const chunkSnaps = await withTimeout(
      Promise.all(
        Array.from({ length: chunkCount }, (_, idx) =>
          getDoc(doc(db, COLLECTION_NAME, `${collectionKey}_chunk_${idx}`))
        )
      ),
      5000,
      []
    );

    const allItems: any[] = [];
    for (const snap of chunkSnaps) {
      if (snap.exists()) {
        const d = snap.data();
        if (d && typeof d.payloadJson === 'string') {
          try {
            const parsed = JSON.parse(d.payloadJson);
            if (Array.isArray(parsed)) {
              allItems.push(...parsed);
            }
          } catch {}
        }
      }
    }

    if (chunkSnaps.length === chunkCount) {
      lastCloudHashes[`col_${collectionKey}`] = hashPayload(JSON.stringify(allItems));
    }

    return { items: allItems, updatedAt, existsInCloud: true };
  } catch (err: any) {
    console.warn(`[CloudPersistence] Aviso ao carregar coleção ${collectionKey}:`, err?.message || err);
    return null;
  }
}

/**
 * Faz o Smart Merge inteligente de múltiplas listas de uma coleção (Cloud Firestore, PostgreSQL, Disco, Seed),
 * respeitando os IDs excluídos (tombstones) e priorizando sempre a versão mais recente (updatedAt) ou mais completa de cada registro.
 */
export function smartMergeCollectionItems(
  collectionKey: keyof Omit<DeletedIdsRegistry, 'ordersClearedAt' | 'updatedAt'>,
  sources: any[][],
  deletedRegistry: DeletedIdsRegistry
): any[] {
  const deletedMap = deletedRegistry[collectionKey] || {};
  const ordersClearedAt = collectionKey === 'orders' ? Number(deletedRegistry.ordersClearedAt || 0) : 0;

  const mergedMap = new Map<string, any>();

  for (const list of sources) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const rawId = item.id ?? item.uid;
      if (rawId === undefined || rawId === null || String(rawId).trim() === '') continue;
      const id = String(rawId).trim();

      // Verifica se foi explicitamente excluído
      const deletedAt = Number(deletedMap[id] || 0);
      const isSeedItem = Boolean(item._isSeed);
      const itemUpdatedAt = Number(item.updatedAt || item.createdAt || 0);

      // Seed estático NUNCA pode ressuscitar um item deletado pelo usuário
      if (deletedAt > 0) {
        if (isSeedItem || itemUpdatedAt === 0 || itemUpdatedAt <= deletedAt) {
          continue;
        }
      }

      // Se a coleção for pedidos e houve limpeza geral, ignora pedidos anteriores à limpeza
      if (collectionKey === 'orders' && ordersClearedAt > 0) {
        const createdAt = Number(item.createdAt || 0);
        if (createdAt > 0 && createdAt <= ordersClearedAt) {
          continue;
        }
      }

      const existing = mergedMap.get(id);
      if (!existing) {
        mergedMap.set(id, { ...item });
      } else {
        const existingIsSeed = Boolean(existing._isSeed);
        const existingTs = Number(existing.updatedAt || existing.createdAt || 0);
        const incomingTs = itemUpdatedAt;

        // Regra de ouro da persistência:
        // 1. Se o existente for Seed e o novo for dado real (banco/nuvem), o novo SEMPRE ganha!
        // 2. Se o novo for Seed e o existente for dado real, o existente SEMPRE se mantém!
        // 3. Caso contrário, compara timestamps; se empatar, a fonte mais recente na lista de sources prevalece.
        let incomingWins = false;
        if (existingIsSeed && !isSeedItem) {
          incomingWins = true;
        } else if (!existingIsSeed && isSeedItem) {
          incomingWins = false;
        } else if (incomingTs !== 0 && existingTs !== 0) {
          incomingWins = incomingTs >= existingTs;
        } else if (incomingTs !== 0 && existingTs === 0) {
          incomingWins = true;
        } else {
          // Empate de timestamps: a fonte subsequente (mais autoritativa) sobrescreve
          incomingWins = true;
        }

        if (incomingWins) {
          // O registro recebido é mais recente ou prioritário
          const merged = { ...existing, ...item };
          if (!merged.imageUrl && existing.imageUrl) merged.imageUrl = existing.imageUrl;
          if (merged.frozenCategoryId === undefined && existing.frozenCategoryId) {
            merged.frozenCategoryId = existing.frozenCategoryId;
          }
          if (merged.minFrozenQuantity === undefined && existing.minFrozenQuantity) {
            merged.minFrozenQuantity = existing.minFrozenQuantity;
          }
          if (merged.saleMode === undefined && existing.saleMode !== undefined) {
            merged.saleMode = existing.saleMode;
          }
          if (merged.defaultPackSize === undefined && existing.defaultPackSize !== undefined) {
            merged.defaultPackSize = existing.defaultPackSize;
          }
          if ((!merged.modality || merged.modality === 'pronto') && existing.modality === 'congelado' && !item.updatedAt) {
            merged.modality = existing.modality;
          }
          if (collectionKey === 'orders') {
            if (existing.isPrinted || item.isPrinted || existing.printedAt || item.printedAt) {
              merged.isPrinted = true;
              merged.printedAt = Number(existing.printedAt || item.printedAt || 0) || undefined;
            }
            if (existing.autoPrinted90Min || item.autoPrinted90Min) {
              merged.autoPrinted90Min = true;
            }
            if (existing.paymentConfirmedByOperator === true || item.paymentConfirmedByOperator === true || existing.paymentConfirmedAt || item.paymentConfirmedAt) {
              merged.paymentConfirmedByOperator = true;
              merged.paymentConfirmedAt = Math.max(Number(existing.paymentConfirmedAt || 0), Number(item.paymentConfirmedAt || 0)) || undefined;
              merged.paymentConfirmedBy = existing.paymentConfirmedBy || item.paymentConfirmedBy || 'Operador';
            }
            if (item.pixReceiptUrl || existing.pixReceiptUrl) {
              merged.pixReceiptUrl = item.pixReceiptUrl || existing.pixReceiptUrl;
            }
            if (existing.blueFocusExported || item.blueFocusExported || existing.blueFocusExportedAt || item.blueFocusExportedAt) {
              merged.blueFocusExported = true;
              merged.blueFocusExportedAt = Math.max(Number(existing.blueFocusExportedAt || 0), Number(item.blueFocusExportedAt || 0)) || undefined;
              merged.blueFocusExportError = null;
            }
            if (existing.preparingAt || item.preparingAt) {
              merged.preparingAt = Math.max(Number(existing.preparingAt || 0), Number(item.preparingAt || 0)) || undefined;
            }
            if (existing.readyAt || item.readyAt) {
              merged.readyAt = Math.max(Number(existing.readyAt || 0), Number(item.readyAt || 0)) || undefined;
            }
            if (existing.deliveredAt || item.deliveredAt || existing.deliveryCompletedAt || item.deliveryCompletedAt) {
              merged.deliveredAt = Math.max(
                Number(existing.deliveredAt || existing.deliveryCompletedAt || 0),
                Number(item.deliveredAt || item.deliveryCompletedAt || 0)
              ) || undefined;
            }
          }
          delete merged._isSeed;
          mergedMap.set(id, merged);
        } else {
          // O registro existente é mais recente ou prioritário
          const merged = { ...item, ...existing };
          if (!merged.imageUrl && item.imageUrl) merged.imageUrl = item.imageUrl;
          if (merged.frozenCategoryId === undefined && item.frozenCategoryId) {
            merged.frozenCategoryId = item.frozenCategoryId;
          }
          if (merged.minFrozenQuantity === undefined && item.minFrozenQuantity) {
            merged.minFrozenQuantity = item.minFrozenQuantity;
          }
          if (merged.saleMode === undefined && item.saleMode !== undefined) {
            merged.saleMode = item.saleMode;
          }
          if (merged.defaultPackSize === undefined && item.defaultPackSize !== undefined) {
            merged.defaultPackSize = item.defaultPackSize;
          }
          if ((!merged.modality || merged.modality === 'pronto') && item.modality === 'congelado' && !existing.updatedAt) {
            merged.modality = item.modality;
          }
          if (collectionKey === 'orders') {
            if (existing.isPrinted || item.isPrinted || existing.printedAt || item.printedAt) {
              merged.isPrinted = true;
              merged.printedAt = Number(existing.printedAt || item.printedAt || 0) || undefined;
            }
            if (existing.autoPrinted90Min || item.autoPrinted90Min) {
              merged.autoPrinted90Min = true;
            }
            if (existing.paymentConfirmedByOperator === true || item.paymentConfirmedByOperator === true || existing.paymentConfirmedAt || item.paymentConfirmedAt) {
              merged.paymentConfirmedByOperator = true;
              merged.paymentConfirmedAt = Math.max(Number(existing.paymentConfirmedAt || 0), Number(item.paymentConfirmedAt || 0)) || undefined;
              merged.paymentConfirmedBy = existing.paymentConfirmedBy || item.paymentConfirmedBy || 'Operador';
            }
            if (existing.pixReceiptUrl || item.pixReceiptUrl) {
              merged.pixReceiptUrl = existing.pixReceiptUrl || item.pixReceiptUrl;
            }
            if (existing.blueFocusExported || item.blueFocusExported || existing.blueFocusExportedAt || item.blueFocusExportedAt) {
              merged.blueFocusExported = true;
              merged.blueFocusExportedAt = Math.max(Number(existing.blueFocusExportedAt || 0), Number(item.blueFocusExportedAt || 0)) || undefined;
              merged.blueFocusExportError = null;
            }
            if (existing.preparingAt || item.preparingAt) {
              merged.preparingAt = Math.max(Number(existing.preparingAt || 0), Number(item.preparingAt || 0)) || undefined;
            }
            if (existing.readyAt || item.readyAt) {
              merged.readyAt = Math.max(Number(existing.readyAt || 0), Number(item.readyAt || 0)) || undefined;
            }
            if (existing.deliveredAt || item.deliveredAt || existing.deliveryCompletedAt || item.deliveryCompletedAt) {
              merged.deliveredAt = Math.max(
                Number(existing.deliveredAt || existing.deliveryCompletedAt || 0),
                Number(item.deliveredAt || item.deliveryCompletedAt || 0)
              ) || undefined;
            }
          }
          delete merged._isSeed;
          mergedMap.set(id, merged);
        }
      }
    }
  }

  const finalArray = Array.from(mergedMap.values());
  if (collectionKey === 'categories' || collectionKey === 'tvMedia') {
    finalArray.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
  } else if (collectionKey === 'orders') {
    finalArray.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
  }
  return finalArray;
}

// =========================================================================
// Encrypted WhatsApp Session Cloud Persistence & Rolling-Deploy Instance Lease
// Uses AES-256-GCM + chunking so Baileys sessions survive ANY container deploy
// (Cloud Run, Railway, Docker) without exposing raw credentials in Firestore.
// =========================================================================

const WA_AUTH_META_DOC = 'wa_auth_meta';
const WA_AUTH_CHUNK_PREFIX = 'wa_auth_chunk_';
const WA_LEASE_DOC = 'single_wa_lease';
const WA_AUTH_CHUNK_SIZE = 420_000; // Safe margin well below Firestore 1MB limit

export interface WhatsAppCloudAuthSnapshot {
  entries: Record<string, string>;
  updatedAt: number;
  clearedAt: number;
  existsInCloud: boolean;
}

export interface WhatsAppInstanceLease {
  instanceId: string;
  claimedAt: number;
  heartbeatAt: number;
  deploymentId?: string;
}

function deriveWhatsAppAesKey(): Buffer {
  const cfg = loadFirebaseConfig();
  const rawSecret =
    process.env.WHATSAPP_SESSION_SECRET ||
    `${cfg?.projectId || 'balbec'}:${cfg?.firestoreDatabaseId || 'default'}:balbec-wa-session-aes256gcm-v1`;
  return crypto.createHash('sha256').update(rawSecret).digest();
}

function encryptWhatsAppPayload(plaintext: string): string {
  const key = deriveWhatsAppAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    iv: iv.toString('base64'),
    tag: authTag.toString('base64'),
    data: encrypted.toString('base64'),
  });
}

function decryptWhatsAppPayload(envelopeStr: string): string | null {
  try {
    const env = JSON.parse(envelopeStr);
    if (!env || env.v !== 1 || !env.iv || !env.tag || !env.data) return null;
    const key = deriveWhatsAppAesKey();
    const iv = Buffer.from(env.iv, 'base64');
    const authTag = Buffer.from(env.tag, 'base64');
    const ciphertext = Buffer.from(env.data, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch (err: any) {
    console.warn('[CloudPersistence] Falha ao descriptografar sessão WhatsApp da nuvem:', err?.message || err);
    return null;
  }
}

export async function saveEncryptedWhatsAppAuthToCloud(
  entries: Record<string, string>,
  updatedAt: number = Date.now(),
  force: boolean = false
): Promise<boolean> {
  const db = getCloudFirestore();
  if (!db) return false;

  try {
    // Canonical sorted serialization so SHA-256 digest reliably skips no-op writes
    const sortedKeys = Object.keys(entries).sort();
    if (sortedKeys.length === 0) return false;

    const canonicalObj: Record<string, string> = {};
    for (const k of sortedKeys) {
      canonicalObj[k] = entries[k];
    }
    const plaintext = JSON.stringify(canonicalObj);
    const digest = hashPayload(plaintext);

    if (!force && lastCloudHashes['wa_auth'] === digest) {
      return true;
    }

    const encryptedBlob = encryptWhatsAppPayload(plaintext);
    const chunks: string[] = [];
    for (let i = 0; i < encryptedBlob.length; i += WA_AUTH_CHUNK_SIZE) {
      chunks.push(encryptedBlob.slice(i, i + WA_AUTH_CHUNK_SIZE));
    }

    const writeChunksOk = await withTimeout(
      Promise.all(
        chunks.map((chunkData, idx) =>
          setDoc(doc(db, COLLECTION_NAME, `${WA_AUTH_CHUNK_PREFIX}${idx}`), {
            syncKey: SYNC_KEY,
            updatedAt,
            chunkIndex: idx,
            payloadEnc: chunkData,
          })
        )
      ).then(() => true),
      8000,
      false
    );

    if (!writeChunksOk) return false;

    const metaOk = await withTimeout(
      setDoc(doc(db, COLLECTION_NAME, WA_AUTH_META_DOC), {
        syncKey: SYNC_KEY,
        updatedAt,
        clearedAt: 0,
        chunkCount: chunks.length,
        keyCount: sortedKeys.length,
        digest,
      }).then(() => true),
      8000,
      false
    );

    if (metaOk) {
      lastCloudHashes['wa_auth'] = digest;
      lastCloudWriteError = null;
      return true;
    }
    return false;
  } catch (err: any) {
    recordCloudWriteError('whatsapp_auth', err);
    return false;
  }
}

export async function loadEncryptedWhatsAppAuthFromCloud(): Promise<WhatsAppCloudAuthSnapshot | null> {
  const db = getCloudFirestore();
  if (!db) return null;

  try {
    const metaRef = doc(db, COLLECTION_NAME, WA_AUTH_META_DOC);
    const metaSnap = await withTimeout(getDoc(metaRef), 5000, null);
    if (!metaSnap) return null;
    if (!metaSnap.exists()) {
      return { entries: {}, updatedAt: 0, clearedAt: 0, existsInCloud: false };
    }

    const meta = metaSnap.data() || {};
    const updatedAt = Number(meta.updatedAt || 0);
    const clearedAt = Number(meta.clearedAt || 0);
    const chunkCount = Number(meta.chunkCount || 0);

    if (clearedAt > 0 && (chunkCount <= 0 || clearedAt >= updatedAt)) {
      return { entries: {}, updatedAt, clearedAt, existsInCloud: true };
    }
    if (chunkCount <= 0) {
      return { entries: {}, updatedAt, clearedAt, existsInCloud: true };
    }

    const chunkSnaps = await withTimeout(
      Promise.all(
        Array.from({ length: chunkCount }, (_, idx) =>
          getDoc(doc(db, COLLECTION_NAME, `${WA_AUTH_CHUNK_PREFIX}${idx}`))
        )
      ),
      6000,
      []
    );

    if (chunkSnaps.length !== chunkCount) {
      return null;
    }

    let combinedEnc = '';
    for (const snap of chunkSnaps) {
      if (!snap.exists()) return null;
      const d = snap.data();
      if (!d || typeof d.payloadEnc !== 'string') return null;
      combinedEnc += d.payloadEnc;
    }

    const plaintext = decryptWhatsAppPayload(combinedEnc);
    if (!plaintext) return null;

    const parsed = JSON.parse(plaintext);
    if (!parsed || typeof parsed !== 'object') return null;

    if (typeof meta.digest === 'string') {
      lastCloudHashes['wa_auth'] = meta.digest;
    } else {
      lastCloudHashes['wa_auth'] = hashPayload(plaintext);
    }

    return {
      entries: parsed as Record<string, string>,
      updatedAt,
      clearedAt,
      existsInCloud: true,
    };
  } catch (err: any) {
    console.warn('[CloudPersistence] Aviso ao carregar sessão WhatsApp da nuvem:', err?.message || err);
    return null;
  }
}

export async function clearEncryptedWhatsAppAuthFromCloud(clearedAt: number = Date.now()): Promise<boolean> {
  const db = getCloudFirestore();
  if (!db) return false;

  try {
    // Use setDoc (not deleteDoc) so server syncKey rules always permit clearing without client auth
    const ok = await withTimeout(
      setDoc(doc(db, COLLECTION_NAME, WA_AUTH_META_DOC), {
        syncKey: SYNC_KEY,
        updatedAt: clearedAt,
        clearedAt,
        chunkCount: 0,
        keyCount: 0,
        digest: '',
      }).then(() => true),
      8000,
      false
    );
    // Also overwrite chunk 0 to scrub encrypted data from the primary chunk
    await withTimeout(
      setDoc(doc(db, COLLECTION_NAME, `${WA_AUTH_CHUNK_PREFIX}0`), {
        syncKey: SYNC_KEY,
        updatedAt: clearedAt,
        chunkIndex: 0,
        payloadEnc: '',
      }).then(() => true),
      5000,
      false
    );
    delete lastCloudHashes['wa_auth'];
    return ok;
  } catch (err: any) {
    recordCloudWriteError('whatsapp_auth_clear', err);
    return false;
  }
}

export async function saveWhatsAppLeaseToCloud(lease: WhatsAppInstanceLease): Promise<boolean> {
  const db = getCloudFirestore();
  if (!db) return false;
  try {
    const ref = doc(db, COLLECTION_NAME, WA_LEASE_DOC);
    return await withTimeout(
      setDoc(ref, {
        syncKey: SYNC_KEY,
        updatedAt: Date.now(),
        payloadJson: JSON.stringify(lease),
      }).then(() => true),
      5000,
      false
    );
  } catch {
    return false;
  }
}

export async function loadWhatsAppLeaseFromCloud(): Promise<WhatsAppInstanceLease | null> {
  const db = getCloudFirestore();
  if (!db) return null;
  try {
    const ref = doc(db, COLLECTION_NAME, WA_LEASE_DOC);
    const snap = await withTimeout(getDoc(ref), 4000, null);
    if (snap && snap.exists()) {
      const d = snap.data();
      if (d && typeof d.payloadJson === 'string') {
        const parsed = JSON.parse(d.payloadJson);
        if (parsed && typeof parsed.instanceId === 'string') {
          return parsed as WhatsAppInstanceLease;
        }
      }
    }
  } catch {}
  return null;
}

