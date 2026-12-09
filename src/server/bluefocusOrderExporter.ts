import axios from 'axios';
import { XMLParser } from 'fast-xml-parser';
import { cleanProductDescription } from '../constants';

export type BlueFocusAutoExportMode = 'manual' | 'on_create' | 'on_complete';

export interface BlueFocusExportConfig {
  empresaId: string;
  usuarioId: string;
  pdvCodigo: string;
  syncUrl?: string;
  orderUrl: string;
  authToken: string;
  autoExportMode: BlueFocusAutoExportMode;
  defaultClienteId: string;
  formaDinheiroId: string;
  formaPixId: string;
  formaDebitoId: string;
  formaCreditoId: string;
}

export interface BlueFocusProductFiscalInfo {
  unidadeVenda: string;
  tipoTributacao: string;
  aliquotaIcms: number;
  cstIcmsTipo: string;
  cstIcmsCodigo: string;
  barcode: string;
}

const FISCAL_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutos
const productFiscalCache = new Map<
  string,
  { updatedAt: number; items: Map<string, BlueFocusProductFiscalInfo> }
>();

interface BlueFocusSellerInfo {
  id: string;
  name: string;
  usuarioId: string;
}

interface BlueFocusCatalogMeta {
  updatedAt: number;
  sellers: BlueFocusSellerInfo[];
  tpCobrByFormaId: Map<string, string>;
}

const erpCatalogMetaCache = new Map<string, BlueFocusCatalogMeta>();

function buildFiscalCacheKey(empresaId: string, syncUrl: string): string {
  const cleanSync = String(syncUrl || '')
    .trim()
    .replace(/\?wsdl$/i, '')
    .replace(/&wsdl$/i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
  return `${String(empresaId || '').trim().toUpperCase()}::${cleanSync}`;
}

function normalizeCstIcmsCode(cstTipo: string, cstCodigo: string): string {
  const cleanTipo = String(cstTipo || '').trim();
  const cleanCod = String(cstCodigo ?? '').trim();
  if (!cleanCod) return '';
  if (/^\d+$/.test(cleanCod)) {
    if (cleanTipo === '1' && cleanCod.length < 3) return cleanCod.padStart(3, '0');
    if (cleanTipo === '2' && cleanCod.length < 4) return cleanCod.padStart(4, '0');
  }
  return cleanCod;
}

export function upsertBlueFocusProductFiscalCache(
  empresaId: string,
  syncUrl: string,
  productId: string | number,
  info: BlueFocusProductFiscalInfo
): void {
  const numericId = String(productId || '').replace(/\D/g, '');
  if (!numericId || !empresaId || !syncUrl) return;
  const key = buildFiscalCacheKey(empresaId, syncUrl);
  const now = Date.now();
  let bucket = productFiscalCache.get(key);
  if (!bucket || now - bucket.updatedAt > FISCAL_CACHE_TTL_MS) {
    bucket = { updatedAt: now, items: new Map() };
    productFiscalCache.set(key, bucket);
  }
  bucket.updatedAt = now;
  bucket.items.set(numericId, {
    ...info,
    cstIcmsCodigo: normalizeCstIcmsCode(info.cstIcmsTipo, info.cstIcmsCodigo),
  });
}

export const DEFAULT_BLUEFOCUS_ORDER_URL =
  'https://www.app.bluefocus.com.br/BlueFocusCloud/servlet/aintegracaofcxregprevendasat';

export const DEFAULT_BLUEFOCUS_EXPORT_CONFIG: BlueFocusExportConfig = {
  empresaId: 'BALBEC',
  usuarioId: 'CONSULTA',
  pdvCodigo: '1000',
  orderUrl: DEFAULT_BLUEFOCUS_ORDER_URL,
  authToken: '',
  autoExportMode: 'manual',
  defaultClienteId: '100',
  formaDinheiroId: '1',
  formaPixId: '1',
  formaDebitoId: '1',
  formaCreditoId: '1',
};

export function sanitizeBlueFocusOrderUrl(rawOrderUrl?: string, rawSyncUrl?: string): string {
  const stripWsdl = (url: string) =>
    url.trim().replace(/\?wsdl$/i, '').replace(/&wsdl$/i, '').replace(/\/+$/, '');

  const cleanedSync = rawSyncUrl ? stripWsdl(String(rawSyncUrl)) : '';
  let cleanedOrder = rawOrderUrl ? stripWsdl(String(rawOrderUrl)) : '';

  // Se orderUrl estiver vazio ou ainda no DDNS legado enquanto syncUrl aponta para outro host (ex.: BlueFocus Cloud), deriva do syncUrl
  if (
    (!cleanedOrder || /balbec\.ddns\.net/i.test(cleanedOrder)) &&
    cleanedSync &&
    !/balbec\.ddns\.net/i.test(cleanedSync)
  ) {
    cleanedOrder = cleanedSync;
  }

  if (!cleanedOrder) {
    return DEFAULT_BLUEFOCUS_ORDER_URL;
  }

  // Se o usuário colou a URL do serviço de sincronização de cadastros no campo de vendas, corrige automaticamente para Pré-Venda SAT
  if (/aintegracaofcxexportacadsat/i.test(cleanedOrder)) {
    cleanedOrder = cleanedOrder.replace(
      /aintegracaofcxexportacadsat/i,
      'aintegracaofcxregprevendasat'
    );
  }

  // No BlueFocus Cloud (sem ECF físico no PDV), aintegracaofcxregistravenda exige ECF; usa o serviço oficial de Pré-Venda SAT
  if (/bluefocuscloud\/servlet\/aintegracaofcxregistravenda$/i.test(cleanedOrder)) {
    cleanedOrder = cleanedOrder.replace(
      /aintegracaofcxregistravenda$/i,
      'aintegracaofcxregprevendasat'
    );
  }

  return cleanedOrder;
}

function resolveBlueFocusSoapContract(url: string): {
  executeTag: string;
  inputTag: string;
  soapAction: string;
  responseTag: string;
} {
  if (/aintegracaofcxregprevendasat/i.test(url)) {
    return {
      executeTag: 'IntegracaoFcxRegPreVendaSat.Execute',
      inputTag: 'Sdtwebserviceentradaprevenda',
      soapAction: 'Valimaction/AINTEGRACAOFCXREGPREVENDASAT.Execute',
      responseTag: 'IntegracaoFcxRegPreVendaSat.ExecuteResponse',
    };
  }
  if (/aintegracaofcxregistraprevenda/i.test(url)) {
    return {
      executeTag: 'IntegracaoFcxRegistraPreVenda.Execute',
      inputTag: 'Sdtwebserviceentradavenda',
      soapAction: 'Valimaction/AINTEGRACAOFCXREGISTRAPREVENDA.Execute',
      responseTag: 'IntegracaoFcxRegistraPreVenda.ExecuteResponse',
    };
  }
  return {
    executeTag: 'IntegracaoFcxRegistraVenda.Execute',
    inputTag: 'Sdtwebserviceentradavenda',
    soapAction: 'Valimaction/AINTEGRACAOFCXREGISTRAVENDA.Execute',
    responseTag: 'IntegracaoFcxRegistraVenda.ExecuteResponse',
  };
}

export function parseBlueFocusExportConfig(
  storeInfoOrRaw?: any,
  requestOverrides?: Record<string, any>
): BlueFocusExportConfig {
  let storedObj: Record<string, any> = {};

  if (typeof storeInfoOrRaw === 'string') {
    try {
      const parsed = JSON.parse(storeInfoOrRaw);
      if (parsed && typeof parsed === 'object') storedObj = parsed;
    } catch {}
  } else if (storeInfoOrRaw && typeof storeInfoOrRaw === 'object') {
    if (typeof storeInfoOrRaw.blueFocusExportConfig === 'string') {
      try {
        const parsed = JSON.parse(storeInfoOrRaw.blueFocusExportConfig);
        if (parsed && typeof parsed === 'object') storedObj = parsed;
      } catch {}
    } else if (
      storeInfoOrRaw.blueFocusExportConfig &&
      typeof storeInfoOrRaw.blueFocusExportConfig === 'object'
    ) {
      storedObj = storeInfoOrRaw.blueFocusExportConfig;
    } else {
      storedObj = storeInfoOrRaw;
    }
  }

  const ov = requestOverrides && typeof requestOverrides === 'object' ? requestOverrides : {};

  const pick = (key: keyof BlueFocusExportConfig, envFallback?: string) => {
    const fromOv = ov[key];
    if (fromOv !== undefined && fromOv !== null && String(fromOv).trim() !== '') {
      return String(fromOv).trim();
    }
    const fromStored = storedObj[key];
    if (fromStored !== undefined && fromStored !== null && String(fromStored).trim() !== '') {
      return String(fromStored).trim();
    }
    if (envFallback && String(envFallback).trim() !== '') {
      return String(envFallback).trim();
    }
    return String(DEFAULT_BLUEFOCUS_EXPORT_CONFIG[key]);
  };

  const rawMode = pick('autoExportMode');
  const autoExportMode: BlueFocusAutoExportMode =
    rawMode === 'on_create' || rawMode === 'on_complete' ? rawMode : 'manual';

  const rawOrderUrl = pick('orderUrl', process.env.BLUEFOCUS_ORDER_URL);
  const rawSyncUrl =
    (ov.syncUrl && String(ov.syncUrl).trim()) ||
    (storedObj.syncUrl && String(storedObj.syncUrl).trim()) ||
    (process.env.BLUEFOCUS_SYNC_URL && String(process.env.BLUEFOCUS_SYNC_URL).trim()) ||
    '';

  return {
    empresaId: pick(
      'empresaId',
      process.env.BLUEFOCUS_EMPRESA_ID || process.env.BLUEFOCUS_EMPRESA
    ),
    usuarioId: pick(
      'usuarioId',
      process.env.BLUEFOCUS_USUARIO_ID || process.env.BLUEFOCUS_USUARIO
    ),
    pdvCodigo: pick('pdvCodigo', process.env.BLUEFOCUS_PDV_CODIGO),
    syncUrl: rawSyncUrl || undefined,
    orderUrl: sanitizeBlueFocusOrderUrl(rawOrderUrl, rawSyncUrl),
    authToken:
      ov.authToken !== undefined && String(ov.authToken).trim() !== ''
        ? String(ov.authToken).trim()
        : storedObj.authToken !== undefined && String(storedObj.authToken).trim() !== ''
          ? String(storedObj.authToken).trim()
          : (
              process.env.BLUE_FOCUS_AUTH_KEY ||
              process.env.BLUEFOCUS_AUTH_KEY ||
              process.env.BLUEFOCUS_AUTH_TOKEN ||
              ''
            ).trim(),
    autoExportMode,
    defaultClienteId: pick('defaultClienteId'),
    formaDinheiroId: pick('formaDinheiroId'),
    formaPixId: pick('formaPixId'),
    formaDebitoId: pick('formaDebitoId'),
    formaCreditoId: pick('formaCreditoId'),
  };
}

export function escapeXml(value: any): string {
  if (value === undefined || value === null) return '';
  return String(value)
    // Strip characters disallowed in XML 1.0
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function normalizeDigits(val: any): string {
  return String(val || '').replace(/\D/g, '');
}

function isFrozenMarker(itemOrAddon: any): boolean {
  if (!itemOrAddon) return false;
  const id = String(itemOrAddon.id || itemOrAddon.productId || '').trim();
  const name = String(itemOrAddon.name || '').trim().toLowerCase();
  const price = Number(itemOrAddon.price || 0);
  return id === 'prod_congelado' || (name === 'congelado' && price <= 0);
}

function resolveProductExternalId(
  rawId: any,
  rawExternalId: any,
  rawName: any,
  productsList: any[]
): string {
  const ext = String(rawExternalId || '').trim();
  if (ext && ext !== 'prod_congelado') return ext;

  const idStr = String(rawId || '').trim();
  if (idStr.startsWith('bf_')) {
    return idStr.replace(/^bf_/, '');
  }

  if (Array.isArray(productsList) && productsList.length > 0) {
    if (idStr) {
      const byId = productsList.find((p) => p && String(p.id).trim() === idStr);
      if (byId) {
        if (byId.externalId && String(byId.externalId).trim()) {
          return String(byId.externalId).trim();
        }
        if (String(byId.id).startsWith('bf_')) {
          return String(byId.id).replace(/^bf_/, '');
        }
      }
    }

    const cleanName = cleanProductDescription(String(rawName || ''))
      .trim()
      .toLowerCase();
    if (cleanName) {
      const byName = productsList.find(
        (p) =>
          p &&
          cleanProductDescription(String(p.name || ''))
            .trim()
            .toLowerCase() === cleanName &&
          (p.externalId || String(p.id || '').startsWith('bf_'))
      );
      if (byName) {
        if (byName.externalId && String(byName.externalId).trim()) {
          return String(byName.externalId).trim();
        }
        if (String(byName.id).startsWith('bf_')) {
          return String(byName.id).replace(/^bf_/, '');
        }
      }
    }
  }

  return ext || idStr || '0';
}

function resolveCustomerExternalId(
  order: any,
  customersList: any[],
  defaultClienteId: string
): string {
  if (order?.customerExternalId && String(order.customerExternalId).trim()) {
    return String(order.customerExternalId).trim();
  }
  const custId = String(order?.customerId || '').trim();
  if (custId.startsWith('bf_cust_')) {
    return custId.replace(/^bf_cust_/, '');
  }

  if (Array.isArray(customersList) && customersList.length > 0) {
    if (custId) {
      const byId = customersList.find((c) => c && String(c.id).trim() === custId);
      if (byId) {
        if (byId.externalId && String(byId.externalId).trim()) {
          return String(byId.externalId).trim();
        }
        if (String(byId.id).startsWith('bf_cust_')) {
          return String(byId.id).replace(/^bf_cust_/, '');
        }
      }
    }

    const orderCpf = normalizeDigits(order?.customerCpf);
    if (orderCpf.length >= 11) {
      const byCpf = customersList.find(
        (c) =>
          c &&
          normalizeDigits(c.cpf) === orderCpf &&
          (c.externalId || String(c.id || '').startsWith('bf_cust_'))
      );
      if (byCpf) {
        return byCpf.externalId
          ? String(byCpf.externalId).trim()
          : String(byCpf.id).replace(/^bf_cust_/, '');
      }
    }

    const orderPhone = normalizeDigits(order?.customerPhone);
    if (orderPhone.length >= 8) {
      const orderTail = orderPhone.slice(-9);
      const byPhone = customersList.find((c) => {
        if (!c) return false;
        const cDigits = normalizeDigits(c.phone);
        if (cDigits.length < 8) return false;
        const matches = cDigits === orderPhone || cDigits.slice(-9) === orderTail;
        return matches && Boolean(c.externalId || String(c.id || '').startsWith('bf_cust_'));
      });
      if (byPhone) {
        return byPhone.externalId
          ? String(byPhone.externalId).trim()
          : String(byPhone.id).replace(/^bf_cust_/, '');
      }
    }
  }

  return defaultClienteId || '100';
}

function resolveFormaId(methodStr: string, cfg: BlueFocusExportConfig): string {
  const lower = String(methodStr || '').toLowerCase();
  if (lower.includes('pix')) return cfg.formaPixId || '1';
  if (lower.includes('déb') || lower.includes('deb')) return cfg.formaDebitoId || '1';
  if (lower.includes('créd') || lower.includes('cred') || lower.includes('cart')) {
    return cfg.formaCreditoId || '1';
  }
  if (lower.includes('din') || lower.includes('espéc') || lower.includes('espec')) {
    return cfg.formaDinheiroId || '1';
  }
  return cfg.formaDinheiroId || '1';
}

function formatScheduledDateForXml(rawDate: any, fallbackDate: string): string {
  const raw = String(rawDate || '').trim();
  if (!raw) return fallbackDate;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const brMatch = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (brMatch) return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
  return fallbackDate;
}

function formatPrepLabel(item: any): string {
  if (item?.prepLabel && String(item.prepLabel).trim()) {
    return String(item.prepLabel).trim();
  }
  switch (item?.prepType) {
    case 'congelado_cru':
      return 'CONGELADO (CRU / PRÉ-ASSADO)';
    case 'congelado_frito':
      return 'CONGELADO (FRITO / ASSADO)';
    case 'pronto_cru':
      return 'PRONTO (CRU / PRÉ-ASSADO)';
    case 'pronto_frito':
      return 'PRONTO (FRITO / ASSADO)';
    default:
      return '';
  }
}

export interface BlueFocusExportResult {
  success: boolean;
  saleNumber: string;
  error?: string;
  details?: any;
}

export async function exportOrderToBlueFocusSoap(params: {
  order: any;
  config: BlueFocusExportConfig;
  productsList?: any[];
  customersList?: any[];
}): Promise<BlueFocusExportResult> {
  const { order, config, productsList = [], customersList = [] } = params;

  if (!order || !Array.isArray(order.items) || order.items.length === 0) {
    return {
      success: false,
      saleNumber: '',
      error: 'Pedido inválido ou sem itens para exportar.',
    };
  }

  const now = new Date();
  const spParts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value])
  );
  const spHour = spParts.hour === '24' ? '00' : spParts.hour || '00';
  const dateStr = `${spParts.year}-${spParts.month}-${spParts.day}`;
  const timeStr = `${spHour}:${spParts.minute || '00'}:${spParts.second || '00'}`;
  const shortTimeStr = `${spHour}:${spParts.minute || '00'}`;
  const dateTimeStr = `${dateStr}T${timeStr}`;
  const numericOrderDigits = String(order.id || '').replace(/\D/g, '');
  const saleNumber =
    numericOrderDigits.substring(0, 9) || String(Math.floor(1000 + Math.random() * 90000));
  const saleNumberInt = String(parseInt(saleNumber, 10) || Math.floor(1000 + Math.random() * 90000));

  interface ExportLine {
    code: string;
    quantity: number;
    unitPrice: number;
    obs: string;
  }

  const lines: ExportLine[] = [];

  function getProductPackSize(codeOrItem: any): number {
    const code = typeof codeOrItem === 'string' ? codeOrItem : String(codeOrItem?.code || codeOrItem?.externalId || codeOrItem?.productId || '').trim();
    const numericCode = code.replace(/\D/g, '');

    const group25 = ['1413', '1414', '1415', '1417', '1418', '1425', '1426', '1427'];
    const group20 = ['1416', '1419', '1420', '1421', '1422', '1423', '1424'];

    if (group25.some(c => code === c || numericCode === c || code.endsWith(c) || (code.includes(c) && c.length >= 4))) {
      return 25;
    }
    if (group20.some(c => code === c || numericCode === c || code.endsWith(c) || (code.includes(c) && c.length >= 4))) {
      return 20;
    }
    const minFroz = Number(codeOrItem?.minFrozenQuantity);
    if (!isNaN(minFroz) && minFroz > 1) {
      return minFroz;
    }
    return 1;
  }

  for (const item of order.items) {
    if (!item) continue;
    const qty = Math.max(0.001, Number(item.quantity) || 1);
    const mainCode = resolveProductExternalId(
      item.productId || item.id,
      item.externalId,
      item.name,
      productsList
    );

    const obsParts: string[] = [];
    const prepText = formatPrepLabel(item);
    if (prepText) obsParts.push(prepText);
    if (item.flavor && Number(item.flavor.price || 0) <= 0 && item.flavor.name) {
      obsParts.push(`Sabor: ${item.flavor.name}`);
    }
    const freeAddons = Array.isArray(item.addons)
      ? item.addons.filter((a: any) => a && !isFrozenMarker(a) && Number(a.price || 0) <= 0)
      : [];
    if (freeAddons.length > 0) {
      obsParts.push(`+ ${freeAddons.map((a: any) => a.name).join(', ')}`);
    }
    if (item.notes && String(item.notes).trim()) {
      obsParts.push(String(item.notes).trim());
    }

    const packSize = getProductPackSize(mainCode);
    const effectiveUnitPrice = packSize > 1 ? Number(item.price || 0) / packSize : Number(item.price || 0);

    lines.push({
      code: mainCode,
      quantity: qty,
      unitPrice: Math.max(0, effectiveUnitPrice),
      obs: obsParts.join(' | ').substring(0, 200),
    });

    // Sabor pago como linha própria para fechar soma exata no BlueFocus
    if (item.flavor && Number(item.flavor.price || 0) > 0) {
      const flavorCode = resolveProductExternalId(
        item.flavor.productId || item.flavor.id,
        item.flavor.externalId || item.flavor.code,
        item.flavor.name,
        productsList
      );
      lines.push({
        code: flavorCode,
        quantity: qty,
        unitPrice: Number(item.flavor.price),
        obs: `Sabor p/ ${item.name || 'produto'}`.substring(0, 200),
      });
    }

    // Adicionais pagos (ignorando marcador virtual prod_congelado)
    if (Array.isArray(item.addons)) {
      for (const addon of item.addons) {
        if (!addon || isFrozenMarker(addon)) continue;
        const addonPrice = Number(addon.price || 0);
        if (addonPrice > 0) {
          const addonCode = resolveProductExternalId(
            addon.productId || addon.id,
            addon.externalId || addon.code,
            addon.name,
            productsList
          );
          lines.push({
            code: addonCode,
            quantity: qty,
            unitPrice: addonPrice,
            obs: `Adicional p/ ${item.name || 'produto'}`.substring(0, 200),
          });
        }
      }
    }
  }

  if (lines.length === 0) {
    return {
      success: false,
      saleNumber,
      error: 'Nenhum item válido encontrado para gerar o XML do BlueFocus.',
    };
  }

  const customerNameClean = String(order.customerName || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .substring(0, 50);
  const customerCpfCnpj = normalizeDigits(order.customerCpf).substring(0, 14);
  const targetOrderUrl = sanitizeBlueFocusOrderUrl(config.orderUrl, config.syncUrl);

  const isValidToken = (t?: string) => {
    if (!t) return false;
    const clean = String(t).trim();
    return clean.length > 5 && !clean.includes('XXXX') && clean !== 'AGUARDANDO_CHAVE';
  };

  const getXmlVal = (obj: any, key: string) => {
    if (!obj || typeof obj !== 'object') return undefined;
    const lowerKey = key.toLowerCase();
    for (const k of Object.keys(obj)) {
      const cleanK = k.toLowerCase().split(':').pop();
      if (cleanK === lowerKey) {
        const val = obj[k];
        if (val && typeof val === 'object' && val['#text'] !== undefined) {
          return val['#text'];
        }
        return val;
      }
    }
    return undefined;
  };

  // Busca em cache (ou consulta ao vivo no aintegracaofcxexportacadsat) os dados fiscais reais (CST/CSOSN, Alíquota ICMS, Unidade, Código de Barras)
  const resolvedSyncUrl = (
    config.syncUrl ||
    targetOrderUrl.replace(
      /aintegracaofcx(regprevendasat|registraprevenda|registravenda)$/i,
      'aintegracaofcxexportacadsat'
    )
  )
    .trim()
    .replace(/\?wsdl$/i, '')
    .replace(/&wsdl$/i, '')
    .replace(/\/+$/, '');

  const fiscalCacheKey = buildFiscalCacheKey(config.empresaId, resolvedSyncUrl);
  let fiscalBucket = productFiscalCache.get(fiscalCacheKey);
  if (!fiscalBucket || Date.now() - fiscalBucket.updatedAt > FISCAL_CACHE_TTL_MS) {
    fiscalBucket = { updatedAt: Date.now(), items: new Map() };
    productFiscalCache.set(fiscalCacheKey, fiscalBucket);
  }

  const neededProductIds = Array.from(
    new Set(lines.map((l) => normalizeDigits(l.code)).filter((c) => c && c !== '0'))
  );
  let missingIds = neededProductIds.filter((id) => !fiscalBucket!.items.has(id));

  if (missingIds.length > 0 && /aintegracaofcxexportacadsat/i.test(resolvedSyncUrl)) {
    const visitedCursors = new Set<number>();
    const fiscalHeaders: Record<string, string> = {
      'Content-Type': 'text/xml; charset=utf-8',
    };
    if (isValidToken(config.authToken)) {
      fiscalHeaders['autentica'] = config.authToken.trim();
    }
    const fiscalParser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
      parseTagValue: false,
      isArray: (name) => ['ProdutoItem', 'CodigoBarrasItem'].includes(name),
    });

    for (let attempt = 0; attempt < 5 && missingIds.length > 0; attempt++) {
      missingIds.sort((a, b) => Number(a) - Number(b));
      const targetNum = Number(missingIds[0]) || 0;
      const cursor = Math.max(0, targetNum - 1);
      if (visitedCursors.has(cursor)) break;
      visitedCursors.add(cursor);

      const lookupEnvelope = `<?xml version="1.0" encoding="utf-8"?>
<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<SOAP-ENV:Body>
<IntegracaoFcxExportaCadSAT.Execute xmlns="Valim">
<Sdtwebserviceentradaexpcadastro>
<EmpresaId>${escapeXml(config.empresaId)}</EmpresaId>
<UsuarioId>${escapeXml(config.usuarioId)}</UsuarioId>
<PDVCodigo>${escapeXml(normalizeDigits(config.pdvCodigo) || '1000')}</PDVCodigo>
<TipoAtualizacao>C</TipoAtualizacao>
<Tipo>4</Tipo>
<PessoaId>0</PessoaId>
<CargaPDVNumero>0</CargaPDVNumero>
<CargaPDVSequencia>0</CargaPDVSequencia>
<ProdutoId>${cursor}</ProdutoId>
<DataHoraInicio>30/12/1899</DataHoraInicio>
</Sdtwebserviceentradaexpcadastro>
</IntegracaoFcxExportaCadSAT.Execute>
</SOAP-ENV:Body>
</SOAP-ENV:Envelope>`;

      try {
        const lookupRes = await axios.post(resolvedSyncUrl, lookupEnvelope, {
          headers: fiscalHeaders,
          timeout: 12000,
        });
        const lookupJson = fiscalParser.parse(String(lookupRes.data || ''));
        const lEnv = getXmlVal(lookupJson, 'Envelope');
        const lBody = getXmlVal(lEnv, 'Body');
        const lExec =
          getXmlVal(lBody, 'IntegracaoFcxExportaCadSAT.ExecuteResponse') ||
          getXmlVal(lBody, 'ExecuteResponse');
        const lOut = getXmlVal(lExec, 'Sdtwebservicesaidaexpcadastrosat') || lExec;
        const rawItems = getXmlVal(lOut, 'ProdutoItem');
        const itemArr = Array.isArray(rawItems) ? rawItems : rawItems ? [rawItems] : [];

        let maxReturnedId = cursor;
        for (const pItem of itemArr) {
          const pId = normalizeDigits(getXmlVal(pItem, 'ProdutoId'));
          if (!pId) continue;
          const pNum = Number(pId) || 0;
          if (pNum > maxReturnedId) maxReturnedId = pNum;

          let barcode = pId;
          const bcItems = getXmlVal(pItem, 'CodigoBarrasItem');
          if (bcItems) {
            const bcArr = Array.isArray(bcItems) ? bcItems : [bcItems];
            const firstBc = normalizeDigits(getXmlVal(bcArr[0], 'CodigoBarras'));
            if (firstBc) barcode = firstBc;
          }

          const rawAliq = parseFloat(
            String(getXmlVal(pItem, 'ProdutoPCAliquota') ?? '0').replace(',', '.')
          );
          const cstTipoRaw = String(getXmlVal(pItem, 'produtosittridensaitipoicms') || '').trim();
          const cstCodRaw = normalizeCstIcmsCode(
            cstTipoRaw,
            String(getXmlVal(pItem, 'produtosittridensaicodicms') ?? '').trim()
          );
          fiscalBucket.items.set(pId, {
            unidadeVenda: String(getXmlVal(pItem, 'ProdutoUnidadeVendaId') || 'UN').trim() || 'UN',
            tipoTributacao: String(getXmlVal(pItem, 'ProdutoTipoTributacao') || 'T').trim().toUpperCase(),
            aliquotaIcms: isNaN(rawAliq) ? 0 : rawAliq,
            cstIcmsTipo: cstTipoRaw,
            cstIcmsCodigo: cstCodRaw,
            barcode,
          });
        }
        fiscalBucket.updatedAt = Date.now();
        // Remove encontrados e também IDs <= maxReturnedId que não existiam no ERP para evitar loop
        missingIds = missingIds.filter(
          (id) => !fiscalBucket!.items.has(id) && (Number(id) || 0) > maxReturnedId
        );
      } catch (lookupErr: any) {
        console.warn(
          `[BlueFocus Export] Aviso ao consultar dados fiscais dos produtos no ERP: ${lookupErr?.message || lookupErr}`
        );
        break;
      }
    }
  }

  // Descobre uma alíquota tributada padrão da própria empresa (ex.: 8.40% na MARCOSFELI) como fallback seguro
  let fallbackTaxedAliquota = 18.0;
  for (const info of fiscalBucket.items.values()) {
    if (info.tipoTributacao === 'T' && info.aliquotaIcms > 0) {
      fallbackTaxedAliquota = info.aliquotaIcms;
      break;
    }
  }

  const buildItemsXml = (includeSatCstFields: boolean) =>
    lines
      .map((line, index) => {
        const numericProdCode = normalizeDigits(line.code) || '0';
        const fiscal = fiscalBucket!.items.get(numericProdCode);
        const unidadeId = (fiscal?.unidadeVenda || 'UN').trim().substring(0, 6) || 'UN';
        const barcodeNum = (normalizeDigits(fiscal?.barcode) || numericProdCode).substring(0, 18);
        const tipoTrib = (fiscal?.tipoTributacao || 'T').trim().toUpperCase().charAt(0) || 'T';
        const cstTipo = (fiscal?.cstIcmsTipo || '').trim();
        const cstCodigo = (fiscal?.cstIcmsCodigo || '').trim();

        let aliquota =
          typeof fiscal?.aliquotaIcms === 'number' && !isNaN(fiscal.aliquotaIcms)
            ? fiscal.aliquotaIcms
            : 0;
        // Se for item tributado (CST regime normal) sem alíquota informada, aplica a alíquota tributada padrão da empresa
        if (tipoTrib === 'T' && (cstTipo === '' || cstTipo === '1') && aliquota <= 0) {
          aliquota = fallbackTaxedAliquota;
        }

        const totalizador =
          tipoTrib === 'F' ? 'FF' : tipoTrib === 'I' ? 'II' : tipoTrib === 'N' ? 'NN' : 'T1';

        const satCstXml =
          includeSatCstFields && (cstTipo || cstCodigo)
            ? `${cstTipo ? `\n<saidaitemcsticmstipo>${escapeXml(cstTipo)}</saidaitemcsticmstipo>` : ''}${
                cstCodigo ? `\n<saidaitemcsticmscodigo>${escapeXml(cstCodigo)}</saidaitemcsticmscodigo>` : ''
              }`
            : '';

        return `
<ProdutoItem>
<SaidaItemSeq>${index + 1}</SaidaItemSeq>
<SaidaItemLoteProdutoId>${escapeXml(numericProdCode)}</SaidaItemLoteProdutoId>
<SaidaItemUnidadeId>${escapeXml(unidadeId)}</SaidaItemUnidadeId>
<SaidaItemCodigoBarras>${escapeXml(barcodeNum)}</SaidaItemCodigoBarras>
<SaidaItemCancelado>N</SaidaItemCancelado>
<SaidaItemQuantidade>${line.quantity}</SaidaItemQuantidade>
<SaidaItemValorUnitario>${line.unitPrice.toFixed(2)}</SaidaItemValorUnitario>
<SaidaItemValorDesconto>0.00</SaidaItemValorDesconto>
<SaidaItemOutrasDespesas>0.00</SaidaItemOutrasDespesas>
<SaidaItemTotalizador>${escapeXml(totalizador)}</SaidaItemTotalizador>
<SaidaItemTipoTributacao>${escapeXml(tipoTrib)}</SaidaItemTipoTributacao>
<SaidaItemAliquotaICMS>${aliquota.toFixed(2)}</SaidaItemAliquotaICMS>${satCstXml}
</ProdutoItem>`;
      })
      .join('');

  // Consulta em cache (15 min) os vendedores ativos (VendedorItem) e tipos de cobrança (TpCobrFormaPgtoItem) via Tipo=1
  let catalogMeta = erpCatalogMetaCache.get(fiscalCacheKey);
  if (
    (!catalogMeta || Date.now() - catalogMeta.updatedAt > FISCAL_CACHE_TTL_MS) &&
    /aintegracaofcxexportacadsat/i.test(resolvedSyncUrl)
  ) {
    const metaHeaders: Record<string, string> = {
      'Content-Type': 'text/xml; charset=utf-8',
    };
    if (isValidToken(config.authToken)) {
      metaHeaders['autentica'] = config.authToken.trim();
    }
    const metaEnvelope = `<?xml version="1.0" encoding="utf-8"?>
<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<SOAP-ENV:Body>
<IntegracaoFcxExportaCadSAT.Execute xmlns="Valim">
<Sdtwebserviceentradaexpcadastro>
<EmpresaId>${escapeXml(config.empresaId)}</EmpresaId>
<UsuarioId>${escapeXml(config.usuarioId)}</UsuarioId>
<PDVCodigo>${escapeXml(normalizeDigits(config.pdvCodigo) || '1000')}</PDVCodigo>
<TipoAtualizacao>C</TipoAtualizacao>
<Tipo>1</Tipo>
<PessoaId>0</PessoaId>
<CargaPDVNumero>0</CargaPDVNumero>
<CargaPDVSequencia>0</CargaPDVSequencia>
<ProdutoId>0</ProdutoId>
<DataHoraInicio>30/12/1899</DataHoraInicio>
</Sdtwebserviceentradaexpcadastro>
</IntegracaoFcxExportaCadSAT.Execute>
</SOAP-ENV:Body>
</SOAP-ENV:Envelope>`;

    try {
      const metaRes = await axios.post(resolvedSyncUrl, metaEnvelope, {
        headers: metaHeaders,
        timeout: 15000,
      });
      const metaParser = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: '@_',
        parseTagValue: false,
        isArray: (name) => ['VendedorItem', 'TpCobrFormaPgtoItem'].includes(name),
      });
      const metaJson = metaParser.parse(String(metaRes.data || ''));
      const mEnv = getXmlVal(metaJson, 'Envelope');
      const mBody = getXmlVal(mEnv, 'Body');
      const mExec =
        getXmlVal(mBody, 'IntegracaoFcxExportaCadSAT.ExecuteResponse') ||
        getXmlVal(mBody, 'ExecuteResponse');
      const mOut = getXmlVal(mExec, 'Sdtwebservicesaidaexpcadastrosat') || mExec;

      const rawSellers = getXmlVal(mOut, 'VendedorItem');
      const sellerArr = Array.isArray(rawSellers) ? rawSellers : rawSellers ? [rawSellers] : [];
      const sellers: BlueFocusSellerInfo[] = [];
      for (const s of sellerArr) {
        const sId = normalizeDigits(getXmlVal(s, 'VendedorId'));
        const ativo = String(getXmlVal(s, 'VendedorAtivo') || 'S').trim().toUpperCase();
        const snVend = String(getXmlVal(s, 'VendedorSNVendedor') || 'S').trim().toUpperCase();
        const sUser = String(getXmlVal(s, 'UsuarioId') || '').trim();
        const sName = String(getXmlVal(s, 'VendedorNome') || '').trim();
        if (sId && ativo !== 'N' && snVend !== 'N') {
          sellers.push({ id: sId, name: sName, usuarioId: sUser });
        }
      }
      sellers.sort((a, b) => Number(a.id) - Number(b.id));

      const tpCobrByFormaId = new Map<string, string>();
      const rawTpCobrs = getXmlVal(mOut, 'TpCobrFormaPgtoItem');
      const tpArr = Array.isArray(rawTpCobrs) ? rawTpCobrs : rawTpCobrs ? [rawTpCobrs] : [];
      for (const tc of tpArr) {
        const formaId = normalizeDigits(getXmlVal(tc, 'FormaPgtoId'));
        const tpId = normalizeDigits(getXmlVal(tc, 'TpCobrFormaPgtoId'));
        if (formaId && tpId && !tpCobrByFormaId.has(formaId)) {
          tpCobrByFormaId.set(formaId, tpId);
        }
      }

      catalogMeta = { updatedAt: Date.now(), sellers, tpCobrByFormaId };
      erpCatalogMetaCache.set(fiscalCacheKey, catalogMeta);
    } catch (metaErr: any) {
      console.warn(
        `[BlueFocus Export] Aviso ao consultar vendedores/formas de pagamento (Tipo=1): ${metaErr?.message || metaErr}`
      );
    }
  }

  const configuredUserUpper = String(config.usuarioId || '').trim().toUpperCase();
  const activeSellers = catalogMeta?.sellers || [];
  const matchedSeller =
    activeSellers.find((s) => s.usuarioId.toUpperCase() === configuredUserUpper) ||
    activeSellers.find(
      (s) => s.usuarioId.toUpperCase() === 'CAIXA' || s.name.toUpperCase() === 'CAIXA'
    ) ||
    activeSellers.find((s) => Boolean(s.usuarioId)) ||
    activeSellers[0] ||
    null;

  // Parcelas (suporta pagamento 50% parcial em 2 parcelas ou integral em 1 parcela)
  const orderTotal = Math.max(0, Math.round((Number(order.total) || 0) * 100) / 100);
  const methodStr = String(order.paymentMethod || '');
  const isPartial =
    order.paymentPlan === 'parcial' ||
    /\[PARCIAL\s*50%\]/i.test(methodStr) ||
    /Pago\s*50%/i.test(methodStr) ||
    /Entrada\s*50%/i.test(methodStr);

  const buildParcelaXml = (seq: number, formaIdRaw: string, valor: number, vencimento: string) => {
    const formaNum = normalizeDigits(formaIdRaw) || '1';
    const tpCobrNum = catalogMeta?.tpCobrByFormaId.get(formaNum) || '1';
    return `
<ParcelaItem>
<SaidaPagtoParcelaSequencia>${seq}</SaidaPagtoParcelaSequencia>
<SaidaPagtoParcelaFormaId>${escapeXml(formaNum)}</SaidaPagtoParcelaFormaId>
<SaidaPagtoParcelaFormaTpCobr>${escapeXml(tpCobrNum)}</SaidaPagtoParcelaFormaTpCobr>
<SaidaPagtoParcelaValor>${valor.toFixed(2)}</SaidaPagtoParcelaValor>
<SaidaPagtoParcelaVencimento>${vencimento}</SaidaPagtoParcelaVencimento>${
      customerCpfCnpj ? `\n<SaidaPagtoParcelaCPFCNPJ>${escapeXml(customerCpfCnpj)}</SaidaPagtoParcelaCPFCNPJ>` : ''
    }${
      customerNameClean ? `\n<SaidaPagtoParcelaNomeCliente>${escapeXml(customerNameClean)}</SaidaPagtoParcelaNomeCliente>` : ''
    }
</ParcelaItem>`;
  };

  // Extrair múltiplas formas de pagamento (se o cliente dividiu o pagamento)
  const parsedExportSplits: Array<{ method: string; amount: number }> = [];
  if (Array.isArray(order.paymentSplits) && order.paymentSplits.length > 1) {
    for (const s of order.paymentSplits) {
      if (s && s.method && Number(s.amount) > 0) {
        parsedExportSplits.push({
          method: String(s.method).trim(),
          amount: Math.round(Number(s.amount) * 100) / 100,
        });
      }
    }
  } else if (/^misto(?:\s*\[[^\]]+\])?:/i.test(methodStr.trim())) {
    const body = methodStr.trim().replace(/^misto(?:\s*\[[^\]]+\])?:\s*/i, '').split('|')[0].trim();
    for (const seg of body.split(/\s+\+\s+/)) {
      const m = seg.trim().match(/^(.+?)\s*\(\s*R\$[\s\u00A0]*([\d.,]+)\s*\)\s*$/i);
      if (m) {
        const val = parseFloat(m[2].replace(/\./g, '').replace(',', '.'));
        if (Number.isFinite(val) && val > 0) {
          parsedExportSplits.push({
            method: m[1].trim(),
            amount: Math.round(val * 100) / 100,
          });
        }
      }
    }
  }

  let parcelasXml = '';
  if (parsedExportSplits.length > 1 && orderTotal > 0) {
    const splitsSum = Math.round(parsedExportSplits.reduce((acc, s) => acc + s.amount, 0) * 100) / 100;
    const due2 = formatScheduledDateForXml(order.scheduledDate || order.scheduledDay, dateStr);
    const hasRemainingAfterSplits = isPartial && splitsSum < orderTotal - 0.01;
    let seq = 1;
    let accumulated = 0;

    parsedExportSplits.forEach((sp, idx) => {
      let legVal = sp.amount;
      if (!hasRemainingAfterSplits && idx === parsedExportSplits.length - 1) {
        legVal = Math.max(0.01, Math.round((orderTotal - accumulated) * 100) / 100);
      }
      accumulated = Math.round((accumulated + legVal) * 100) / 100;
      parcelasXml += buildParcelaXml(seq++, resolveFormaId(sp.method, config), legVal, dateStr);
    });

    if (hasRemainingAfterSplits) {
      const remainingVal = Math.max(0, Math.round((orderTotal - accumulated) * 100) / 100);
      if (remainingVal > 0) {
        parcelasXml += buildParcelaXml(seq++, config.formaDinheiroId || '1', remainingVal, due2);
      }
    }
  } else if (isPartial && orderTotal > 0) {
    let paidVal = Number(order.paidAmount) || 0;
    if (paidVal <= 0) {
      const mPaid = methodStr.match(/Pago\s*50%\s*\(?R\$\s*([\d.,]+)\)?/i);
      if (mPaid?.[1]) {
        paidVal = parseFloat(mPaid[1].replace(/\./g, '').replace(',', '.')) || 0;
      }
    }
    if (paidVal <= 0 || paidVal >= orderTotal) {
      paidVal = Math.round((orderTotal / 2) * 100) / 100;
    } else {
      paidVal = Math.round(paidVal * 100) / 100;
    }
    const remainingVal = Math.max(0, Math.round((orderTotal - paidVal) * 100) / 100);
    const due2 = formatScheduledDateForXml(order.scheduledDate || order.scheduledDay, dateStr);

    parcelasXml =
      buildParcelaXml(1, resolveFormaId(methodStr, config), paidVal, dateStr) +
      (remainingVal > 0 ? buildParcelaXml(2, config.formaDinheiroId || '1', remainingVal, due2) : '');
  } else {
    parcelasXml = buildParcelaXml(1, resolveFormaId(methodStr, config), orderTotal, dateStr);
  }

  const vendedorXml = matchedSeller
    ? `
<VendedorItem>
<SaidaVendedorId>${escapeXml(matchedSeller.id)}</SaidaVendedorId>
<SaidaVendedorValor>${orderTotal.toFixed(2)}</SaidaVendedorValor>
</VendedorItem>`
    : '';

  const resolvedClienteId = resolveCustomerExternalId(
    order,
    customersList,
    config.defaultClienteId
  );
  const numericClienteId =
    normalizeDigits(resolvedClienteId) || normalizeDigits(config.defaultClienteId) || '0';
  const numericPdvCodigo = normalizeDigits(config.pdvCodigo) || '1000';

  const scheduleParts = [order.scheduledDate || order.scheduledDay, order.scheduledTime || order.scheduledPickupTime]
    .filter(Boolean)
    .join(' ');
  const itemNotesSummary = lines
    .map((l) => l.obs)
    .filter(Boolean)
    .join('; ');
  const obsSummary = [
    `#${String(order.id || saleNumber).slice(-4)}`,
    customerNameClean ? customerNameClean.substring(0, 24) : '',
    scheduleParts ? scheduleParts.substring(0, 22) : '',
    itemNotesSummary ? itemNotesSummary.substring(0, 24) : '',
  ]
    .filter(Boolean)
    .join(' | ')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .substring(0, 80);

  const buildVendaHeaderXml = (effectiveUsuarioId: string) => `<Venda>
<TipoVenda>P</TipoVenda>
<EmpresaId>${escapeXml(config.empresaId)}</EmpresaId>
<UsuarioId>${escapeXml(effectiveUsuarioId)}</UsuarioId>
<PDVCodigo>${escapeXml(numericPdvCodigo)}</PDVCodigo>
<SaidaSNCancela>N</SaidaSNCancela>
<SaidaDataEmissao>${dateStr}</SaidaDataEmissao>
<SaidaClienteId>${escapeXml(numericClienteId)}</SaidaClienteId>${
    customerNameClean ? `\n<SaidaClienteNome>${escapeXml(customerNameClean)}</SaidaClienteNome>` : ''
  }${
    customerCpfCnpj ? `\n<SaidaClienteCPFCNPJ>${escapeXml(customerCpfCnpj)}</SaidaClienteCPFCNPJ>` : ''
  }
<SaidaObservacao>${escapeXml(obsSummary)}</SaidaObservacao>
<SaidaDataHoraInclusao>${dateTimeStr}</SaidaDataHoraInclusao>
<SaidaUsuarioInclusao>${escapeXml(effectiveUsuarioId)}</SaidaUsuarioInclusao>
<SaidaUsuarioCaixaId>${escapeXml(effectiveUsuarioId)}</SaidaUsuarioCaixaId>
<SaidaNumeroVendaFCX>${escapeXml(saleNumberInt)}</SaidaNumeroVendaFCX>
<SaidaHora>${shortTimeStr}</SaidaHora>
</Venda>`;

  const buildEnvelopeForUrl = (
    url: string,
    opts?: { includeSatCstOverride?: boolean; usuarioIdOverride?: string }
  ) => {
    const contract = resolveBlueFocusSoapContract(url);
    const isPreVendaSat = /aintegracaofcxregprevendasat/i.test(url);
    const includeCst =
      opts?.includeSatCstOverride !== undefined ? opts.includeSatCstOverride : isPreVendaSat;
    const effectiveUser = (opts?.usuarioIdOverride || config.usuarioId).trim();
    const envelopeXml = `<?xml version="1.0" encoding="utf-8"?>
<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<SOAP-ENV:Body>
<${contract.executeTag} xmlns="Valim">
<${contract.inputTag}>
${buildVendaHeaderXml(effectiveUser)}${buildItemsXml(includeCst)}${parcelasXml}${vendedorXml}
</${contract.inputTag}>
</${contract.executeTag}>
</SOAP-ENV:Body>
</SOAP-ENV:Envelope>`;
    return { contract, envelopeXml, effectiveUser };
  };

  const sendSoapOnce = async (
    endpointUrl: string,
    opts?: { includeSatCstOverride?: boolean; usuarioIdOverride?: string }
  ): Promise<BlueFocusExportResult> => {
    const { contract, envelopeXml, effectiveUser } = buildEnvelopeForUrl(endpointUrl, opts);
    const headers: Record<string, string> = {
      'Content-Type': 'text/xml; charset=utf-8',
      SOAPAction: contract.soapAction,
    };
    if (isValidToken(config.authToken)) {
      headers['autentica'] = config.authToken.trim();
    }

    console.log(
      `[BlueFocus Export] Enviando Pré-Venda #${saleNumber} (${lines.length} itens, R$ ${orderTotal.toFixed(2)}, usuário=${effectiveUser}, vendedor=${matchedSeller?.id || 'auto'}) para ${endpointUrl} (${contract.executeTag})`
    );
    const response = await axios.post(endpointUrl, envelopeXml, {
      headers,
      timeout: 20000,
    });

    const rawResp = typeof response.data === 'string' ? response.data : String(response.data || '');
    const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });
    const jsonObj = parser.parse(rawResp);
    const envelope = getXmlVal(jsonObj, 'Envelope');
    const body = getXmlVal(envelope, 'Body');
    const soapFault = getXmlVal(body, 'Fault');
    if (soapFault) {
      const faultMsg =
        getXmlVal(soapFault, 'faultstring') ||
        getXmlVal(soapFault, 'Reason') ||
        JSON.stringify(soapFault);
      return {
        success: false,
        saleNumber,
        error: `BlueFocus retornou erro SOAP: ${String(faultMsg).trim()}`,
        details: soapFault,
      };
    }

    const executeResponse =
      getXmlVal(body, contract.responseTag) ||
      getXmlVal(body, 'IntegracaoFcxRegPreVendaSat.ExecuteResponse') ||
      getXmlVal(body, 'IntegracaoFcxRegistraPreVenda.ExecuteResponse') ||
      getXmlVal(body, 'IntegracaoFcxRegistraVenda.ExecuteResponse') ||
      getXmlVal(body, 'ExecuteResponse');

    if (!executeResponse) {
      const snippet = rawResp.replace(/\s+/g, ' ').trim().slice(0, 160);
      return {
        success: false,
        saleNumber,
        error: `Resposta inesperada do servidor BlueFocus em ${endpointUrl}${snippet ? `: ${snippet}` : ''}`,
        details: rawResp.slice(0, 800),
      };
    }

    const saidaVenda =
      getXmlVal(executeResponse, 'Sdtwebservicesaidavenda') ||
      getXmlVal(executeResponse, 'SdtWebServiceSaidaVenda') ||
      executeResponse;
    const msgErro = getXmlVal(saidaVenda, 'MsgErro');

    if (msgErro && String(msgErro).trim() !== '' && String(msgErro).trim().toUpperCase() !== 'OK') {
      const cleanMsg = String(msgErro).trim();
      const friendlyMsg = /usu[aá]rio\s+n[aã]o\s+cadastrado/i.test(cleanMsg)
        ? `${cleanMsg}: o login "${effectiveUser}" não existe na empresa "${config.empresaId}" do BlueFocus. Cadastre esse usuário no BlueFocus ou informe um login de usuário válido em Configurações → Integração BlueFocus → Usuário (UsuarioId).`
        : cleanMsg;
      return {
        success: false,
        saleNumber,
        error: friendlyMsg,
        details: saidaVenda,
      };
    }

    return {
      success: true,
      saleNumber,
    };
  };

  try {
    let activeUrl = targetOrderUrl;
    let activeOpts: { includeSatCstOverride?: boolean; usuarioIdOverride?: string } = {};
    let result = await sendSoapOnce(activeUrl, activeOpts);

    // Fallback 1: se servidor customizado apontar para aintegracaofcxregistravenda (ECF) e exigir ECF, tenta Pré-Venda SAT
    if (
      !result.success &&
      /ecf\s+n[aã]o\s+preenchido/i.test(result.error || '') &&
      /aintegracaofcxregistravenda$/i.test(activeUrl)
    ) {
      activeUrl = activeUrl.replace(
        /aintegracaofcxregistravenda$/i,
        'aintegracaofcxregprevendasat'
      );
      console.log(
        `[BlueFocus Export] Endpoint ECF retornou "${result.error}". Reenviando automaticamente via Pré-Venda SAT: ${activeUrl}`
      );
      result = await sendSoapOnce(activeUrl, activeOpts);
    }

    // Fallback 2: se o BlueFocus exigir um usuário vinculado a vendedor, reenvia usando o UsuarioId do vendedor ativo encontrado no ERP (ex.: CAIXA)
    if (
      !result.success &&
      /n[aã]o\s+existe\s+vendedor\s+para\s+o\s+usu[aá]rio/i.test(result.error || '') &&
      matchedSeller?.usuarioId &&
      matchedSeller.usuarioId.toUpperCase() !== configuredUserUpper
    ) {
      activeOpts = { ...activeOpts, usuarioIdOverride: matchedSeller.usuarioId };
      console.log(
        `[BlueFocus Export] Usuário "${config.usuarioId}" sem vendedor vinculado no ERP. Reenviando com vendedor/usuário ativo "${matchedSeller.usuarioId}" (Vendedor #${matchedSeller.id}).`
      );
      result = await sendSoapOnce(activeUrl, activeOpts);
    }

    // Fallback 3: se o BlueFocus rejeitar o código CST explícito, reenvia omitindo override CST para o ERP aplicar o CST nativo do produto (mantendo a alíquota ICMS real)
    if (
      !result.success &&
      /cst\s+do\s+icms.*n[aã]o\s+cadastrado/i.test(result.error || '')
    ) {
      activeOpts = { ...activeOpts, includeSatCstOverride: false };
      console.log(
        `[BlueFocus Export] BlueFocus retornou "${result.error}". Reenviando deixando o ERP aplicar o CST nativo do produto (com alíquota ICMS real).`
      );
      result = await sendSoapOnce(activeUrl, activeOpts);
    }

    return result;
  } catch (error: any) {
    const httpStatus = error?.response?.status;
    const errorDetail = error?.response?.data || error?.message || 'Erro de comunicação com o servidor BlueFocus';
    const decodeHtmlText = (raw: string) =>
      raw
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&#47;/gi, '/')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    if (typeof errorDetail === 'string') {
      const faultMatch = errorDetail.match(/<faultstring[^>]*>([\s\S]*?)<\/faultstring>/i);
      if (faultMatch?.[1]?.trim()) {
        const cleanFault = decodeHtmlText(faultMatch[1]);
        console.error(`[BlueFocus Export] SOAP Fault (HTTP ${httpStatus || '?'}):`, cleanFault);
        return {
          success: false,
          saleNumber,
          error: `BlueFocus retornou erro SOAP: ${cleanFault}`,
          details: errorDetail.slice(0, 1200),
        };
      }
      const msgErroMatch = errorDetail.match(/<MsgErro[^>]*>([\s\S]*?)<\/MsgErro>/i);
      if (msgErroMatch?.[1]?.trim()) {
        const cleanMsg = decodeHtmlText(msgErroMatch[1]);
        console.error(`[BlueFocus Export] MsgErro (HTTP ${httpStatus || '?'}):`, cleanMsg);
        return {
          success: false,
          saleNumber,
          error: cleanMsg,
          details: errorDetail.slice(0, 1200),
        };
      }
      // Páginas de erro HTTP 500 do Apache Tomcat (BlueFocus Cloud / GeneXus / PostgreSQL)
      const tomcatMsgMatch = errorDetail.match(/<b>Message<\/b>\s*([\s\S]*?)<\/p>/i);
      const tomcatRootMatch = errorDetail.match(/<b>Root Cause<\/b>[\s\S]*?<pre[^>]*>([\s\S]*?)<\/pre>/i);
      const tomcatExcMatch = errorDetail.match(/<b>Exception<\/b>[\s\S]*?<pre[^>]*>([\s\S]*?)<\/pre>/i);
      const rootFirstLine = tomcatRootMatch?.[1]
        ? decodeHtmlText(tomcatRootMatch[1].split('\n')[0] || '')
        : '';
      const excFirstLine = tomcatExcMatch?.[1]
        ? decodeHtmlText(tomcatExcMatch[1].split('\n')[0] || '')
        : '';
      const tomcatMessage = tomcatMsgMatch?.[1] ? decodeHtmlText(tomcatMsgMatch[1]) : '';
      const bestServerError = rootFirstLine || tomcatMessage || excFirstLine;

      if (bestServerError) {
        console.error(
          `[BlueFocus Export] Erro interno BlueFocus (HTTP ${httpStatus || 500}): ${bestServerError}`,
          tomcatExcMatch?.[1]?.slice(0, 500) || ''
        );
        return {
          success: false,
          saleNumber,
          error: `BlueFocus retornou erro interno (HTTP ${httpStatus || 500}): ${bestServerError.slice(0, 320)}`,
          details: errorDetail.slice(0, 1500),
        };
      }
    }

    console.error(`[BlueFocus Export] Falha de comunicação (HTTP ${httpStatus || '?'}):`, error?.message || errorDetail);
    return {
      success: false,
      saleNumber,
      error:
        typeof errorDetail === 'string' && errorDetail.length < 300
          ? errorDetail
          : `Erro ao conectar ao BlueFocus (${error?.message || 'timeout/rede'})`,
      details: errorDetail,
    };
  }
}
