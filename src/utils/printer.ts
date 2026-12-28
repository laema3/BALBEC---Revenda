import { Order, StoreInfo, useStore } from '../store/useStore';
import { formatDateBR } from '../lib/utils';
import { getOrderPaymentBreakdown } from './paymentStatusHelper';
import { getReceiptLogoSrc } from './receiptLogo';

/**
 * Utilitário de impressão de cupom térmico (58mm e 80mm).
 * Gera estritamente 1 via única limpa e centralizada com avanço e picote de corte.
 */

export interface ActivePrinterInfo {
  name: string;
  model: string;
  isConfigured: boolean;
  isNetwork?: boolean;
  ip?: string;
  port?: number;
}

export const getNetworkPrinterConfig = (storeInfo: StoreInfo): { ip: string; port: number; enabled: boolean } => {
  let localIp = '';
  let localPort = '';
  try {
    if (typeof window !== 'undefined') {
      localIp = localStorage.getItem('balbec_network_printer_ip') || '';
      localPort = localStorage.getItem('balbec_network_printer_port') || '';
      if (localIp === '192.168.1.200' || localIp === '192.168.0.90') {
        localIp = '192.168.0.171';
        localStorage.setItem('balbec_network_printer_ip', '192.168.0.171');
      }
    }
  } catch (e) {}

  // Prioriza sempre o IP salvo no Painel de Controle (storeInfo) sobre o cache local antigo
  const storeIp = String(storeInfo?.networkPrinterIp || '').trim();
  let ip = (storeIp || localIp || '192.168.0.171').trim();
  if (ip === '192.168.1.200' || ip === '192.168.0.90') {
    ip = '192.168.0.171';
  }
  const port = Number(storeInfo?.networkPrinterPort) || Number(localPort) || 9100;
  const enabled = storeInfo?.printerConnectionType === 'network' || !storeInfo?.printerConnectionType;

  return { ip, port, enabled };
};

export const setLocalNetworkPrinter = (ip: string, port: number = 9100) => {
  try {
    if (typeof window !== 'undefined') {
      if (ip && ip.trim()) {
        localStorage.setItem('balbec_network_printer_ip', ip.trim());
      }
      if (port) {
        localStorage.setItem('balbec_network_printer_port', String(port));
      }
    }
  } catch (e) {}
};

export const setNetworkPrinterConfig = setLocalNetworkPrinter;

export const testNetworkPrinterIp = async (ip: string, port: number = 9100): Promise<{ success: boolean; message: string; code?: string }> => {
  try {
    const res = await fetch('/api/printer/test-ip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip, port })
    });
    const data = await res.json();
    return data;
  } catch (err: any) {
    return {
      success: false,
      message: `Não foi possível conectar na impressora: ${err?.message || 'Servidor inalcançável'}`
    };
  }
};

export const printViaNetworkIp = async (order: Order, storeInfo: StoreInfo): Promise<{ success: boolean; message?: string }> => {
  const { ip, port } = getNetworkPrinterConfig(storeInfo);
  if (!ip) return { success: false, message: 'IP da impressora não definido.' };

  const b64 = getEscPosReceiptBase64(order, storeInfo);

  // 1. Tenta envio direto pelo backend (Socket TCP porta 9100)
  try {
    const res = await fetch('/api/printer/network-print', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip, port, escPosBase64: b64 })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success) {
        return { success: true, message: data.message };
      }
    }
  } catch (err) {
    console.warn('[Network Print] Envio TCP via backend falhou:', err);
  }

  return { success: false, message: 'Conexão direta não alcançada' };
};

export const downloadWindowsNetworkPrinterScript = (ip: string, portOrPrinterName: number | string = 9100, customPrinterName?: string) => {
  const safeIp = (ip || '192.168.0.171').trim();
  const safePort = typeof portOrPrinterName === 'number' ? portOrPrinterName : 9100;
  const sanitizedIpName = safeIp.replace(/\./g, '_');
  const batContent = `@echo off
title BALBEC - Criar Porta TCP/IP ${safeIp} no Windows
cls
echo ======================================================================
echo    BALBEC - CONFIGURADOR DE PORTA TCP/IP DA IMPRESSORA DE REDE
echo ======================================================================
echo.
echo Endereco IP: ${safeIp}
echo Porta TCP: ${safePort}
echo.
echo [!] IMPORTANTE: Certifique-se de executar este arquivo como Administrador!
echo.
pause
echo.
echo [1/2] Criando Porta TCP/IP IP_${safeIp}...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Add-PrinterPort -Name 'IP_${safeIp}' -PrinterHostAddress '${safeIp}' -PortNumber ${safePort} -ErrorAction SilentlyContinue"
echo.
echo [2/2] Verificando se a porta 'IP_${safeIp}' foi criada...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-PrinterPort -Name 'IP_${safeIp}' | Select-Object Name, PrinterHostAddress, PortNumber"
echo.
echo ======================================================================
echo PORTA IP_${safeIp} CONFIGURADA COM SUCESSO!
echo.
echo INSTRUCOES FINAIS PARA VINCULAR SUA IMPRESSORA EPSON NO WINDOWS:
echo.
echo 1. Abra o "Painel de Controle" ^> "Dispositivos e Impressoras".
echo 2. Clique com o botao direito na sua Impressora Epson / Termica.
echo 3. Escolha "Propriedades da Impressora" e vá na aba "Portas".
echo 4. Marque a caixinha da porta "IP_${safeIp}" e clique em "Aplicar".
echo 5. Clique com o botao direito na impressora e escolha "Definir como Padrão".
echo ======================================================================
echo.
pause
exit
`;

  const blob = new Blob([batContent], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Criar_Porta_Rede_${sanitizedIpName}.bat`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {}
  }, 1000);
};

export interface PrinterAgentRecentJob {
  id: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  targetMode: 'usb' | 'network';
  targetRole?: 'cliente' | 'balcao';
  targetLabel: string;
  status: 'pending' | 'printed' | 'failed';
  error?: string;
  printedAt?: number;
}

export interface PrinterAgentStatusResponse {
  isOnline: boolean;
  lastSeen?: number;
  secondsAgo?: number | null;
  hostname?: string;
  version?: string;
  totalPrinted?: number;
  pendingCount?: number;
  configuredPrinter?: string;
  configuredUsbPrinter?: string;
  configuredNetworkPrinter?: string;
  clientePrinterEnabled?: boolean;
  clientePrinterName?: string;
  balcaoPrinterEnabled?: boolean;
  balcaoPrinterName?: string;
  balcaoPrinterMode?: 'usb' | 'network';
  activeUsbPrinter?: string;
  installedPrinters?: string[];
  recentJobs?: PrinterAgentRecentJob[];
}

export const fetchPrinterAgentStatus = async (): Promise<PrinterAgentStatusResponse> => {
  try {
    const res = await fetch('/api/printer-agent/status');
    if (res.ok) {
      return await res.json();
    }
  } catch (e) {}
  return { isOnline: false };
};

export const triggerPrinterAgentTestJob = async (
  mode: 'active' | 'both' | 'cliente' | 'balcao' | 'usb' | 'network' = 'active'
): Promise<{ success: boolean; message: string }> => {
  try {
    const res = await fetch('/api/printer-agent/test-job', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode })
    });
    if (res.ok) {
      return await res.json();
    }
    return { success: false, message: 'Falha ao solicitar cupom de teste' };
  } catch (e: any) {
    return { success: false, message: e?.message || 'Erro de conexão' };
  }
};

export const getWindowsAgentPowerShellCommand = (): string => {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `$f = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Iniciar-Agente-Balbec.bat'; Invoke-WebRequest -UseBasicParsing '${origin}/api/printer-agent/download/bat' -OutFile $f; Start-Process $f`;
};

export const downloadWindowsAgentBat = async () => {
  const endpoint = `/api/printer-agent/download/bat?v=${Date.now()}`;
  try {
    const res = await fetch(endpoint, { cache: 'no-store' });
    if (res.ok) {
      const text = await res.text();
      const blob = new Blob([text], { type: 'application/x-bat;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = 'Iniciar-Agente-Balbec.bat';
      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        try {
          document.body.removeChild(link);
          URL.revokeObjectURL(blobUrl);
        } catch (e) {}
      }, 1000);
      return;
    }
  } catch (e) {}

  const link = document.createElement('a');
  link.href = endpoint;
  link.download = 'Iniciar-Agente-Balbec.bat';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    try { document.body.removeChild(link); } catch (e) {}
  }, 500);
};

export const resolveItemCode = (item: any): string => {
  if (item?.externalId && String(item.externalId).trim()) return String(item.externalId).trim();
  if (item?.code && String(item.code).trim()) return String(item.code).trim();
  try {
    const products = useStore.getState?.()?.products;
    if (Array.isArray(products) && item?.productId) {
      const p = products.find(prod => prod.id === item.productId);
      if (p?.externalId && String(p.externalId).trim()) return String(p.externalId).trim();
      if (p && (p as any).code && String((p as any).code).trim()) return String((p as any).code).trim();
    }
  } catch (e) {}
  return '';
};

export const resolveAddonCode = (addon: any): string => {
  if (!addon) return '';
  if (addon?.externalId && String(addon.externalId).trim()) return String(addon.externalId).trim();
  if (addon?.code && String(addon.code).trim()) return String(addon.code).trim();
  try {
    const products = useStore.getState?.()?.products;
    if (Array.isArray(products)) {
      if (addon?.productId) {
        const p = products.find(prod => prod.id === addon.productId);
        if (p?.externalId && String(p.externalId).trim()) return String(p.externalId).trim();
        if (p && (p as any).code && String((p as any).code).trim()) return String((p as any).code).trim();
      }
      if (addon?.name) {
        const cleanName = String(addon.name).trim().toLowerCase();
        const p = products.find(prod => prod.name && prod.name.trim().toLowerCase() === cleanName);
        if (p?.externalId && String(p.externalId).trim()) return String(p.externalId).trim();
        if (p && (p as any).code && String((p as any).code).trim()) return String((p as any).code).trim();
      }
    }
  } catch (e) {}
  return '';
};

export const stripCodeFromReceiptText = (text?: string | null, itemCode?: string | null): string => {
  if (!text) return '';
  let result = String(text)
    .replace(/[\[\(]\s*(?:C[ÓO]D(?:IGO)?\.?(?:\s*(?:DE\s*)?BARRAS?)?|COD(?:IGO)?\.?|EAN(?:-?13)?|BARCODE|REF\.?)\s*:?\s*[^\]\)]+[\]\)]/gi, ' ')
    .replace(/(?:^|[\s•·|\-–—:,/])(?:C[ÓO]D(?:IGO)?\.?(?:\s*(?:DE\s*)?BARRAS?)?|COD(?:IGO)?\.?|EAN(?:-?13)?|BARCODE|REF\.?)\s*:?\s*[A-Za-z0-9._-]+(?:\s*[•·|\-–—:,/]\s*)?/gi, ' ');

  const cleanCode = String(itemCode || '').trim();
  if (cleanCode) {
    const escapedCode = cleanCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    result = result
      .replace(new RegExp(`^\\s*${escapedCode}\\s*(?:[•·|\\-–—:,/]\\s*|$)`, 'i'), ' ')
      .replace(new RegExp(`(?:[•·|\\-–—:,/]\\s*)${escapedCode}\\s*$`, 'i'), ' ');
  }

  return result
    .replace(/\s+/g, ' ')
    .replace(/^[\s•·|\-–—:,;/]+/, '')
    .replace(/[\s•·|\-–—:,;/]+$/, '')
    .trim();
};

export const cleanReceiptItemDescription = (
  description?: string | null,
  itemName?: string | null,
  itemCode?: string | null
): string => {
  const cleaned = stripCodeFromReceiptText(description, itemCode);
  if (!cleaned) return '';
  const norm = (s: string) =>
    s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const normDesc = norm(cleaned);
  const normName = norm(stripCodeFromReceiptText(itemName, itemCode) || String(itemName || ''));
  if (normName && normDesc === normName) return '';
  return cleaned;
};

export const formatScheduledDateForReceipt = (order: any): string => {
  const rawDate = String(
    order?.scheduledDate || order?.scheduled_date || order?.scheduleDate || ''
  ).trim();
  if (rawDate) {
    const isoMatch = rawDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
      return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
    }
    const brMatch = rawDate.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
    if (brMatch) {
      return `${brMatch[1]}/${brMatch[2]}/${brMatch[3]}`;
    }
    return rawDate;
  }

  const rawDay = String(
    order?.scheduledDay || order?.scheduled_day || order?.scheduleDay || ''
  ).trim();
  if (rawDay) {
    const fullBrMatch = rawDay.match(/(\d{2}\/\d{2}\/\d{4})/);
    if (fullBrMatch) return fullBrMatch[1];
    const shortBrMatch = rawDay.match(/(\d{2}\/\d{2})/);
    if (shortBrMatch) return shortBrMatch[1];
    return rawDay;
  }

  return '';
};

export type OrderModality = 'RETIRADA' | 'CONSUMO NA LOJA' | 'TOTEM';

export const resolveOrderModality = (order: any): OrderModality => {
  if (!order) return 'RETIRADA';
  const type = String(order.type || '').toLowerCase();
  const deliveryType = String(order.deliveryType || '').toLowerCase();
  const mode = String(order.mode || '').toLowerCase();
  const custName = String(order.customerName || '').toLowerCase();

  // 1. TOTEM
  if (type === 'kiosk' || mode === 'kiosk' || custName.includes('totem')) {
    return 'TOTEM';
  }

  // 2. CONSUMO NA LOJA (Mesa ou consumo local)
  if (order.tableNumber || type === 'dine_in' || deliveryType === 'dine_in') {
    return 'CONSUMO NA LOJA';
  }

  // 3. RETIRADA
  return 'RETIRADA';
};

export const getActiveOrderPrinter = (storeInfo: StoreInfo): ActivePrinterInfo => {
  const netConfig = getNetworkPrinterConfig(storeInfo);
  const isNetworkPreferred = storeInfo?.printerConnectionType === 'network' || (!storeInfo?.printerConnectionType && !!netConfig.ip);

  // Função auxiliar para ignorar a Elgin i9
  const isIgnoredElgin = (name: string) => /elgin/i.test(name || '');

  // 1. Se estiver configurado para impressora de rede por IP
  if (isNetworkPreferred && netConfig.ip) {
    return {
      name: `EPSON (Rede ${netConfig.ip}:${netConfig.port})`,
      model: `Epson Rede TCP/IP Porta ${netConfig.port}`,
      isConfigured: true,
      isNetwork: true,
      ip: netConfig.ip,
      port: netConfig.port
    };
  }

  // 2. Checa se este computador local (estação do caixa) tem impressora fixa definida no navegador (ignorando Elgin)
  try {
    if (typeof window !== 'undefined') {
      const localCaixa = localStorage.getItem('balbec_caixa_printer');
      if (localCaixa && localCaixa.trim() && !isIgnoredElgin(localCaixa)) {
        return { name: localCaixa.trim(), model: 'Térmica (Estação Caixa)', isConfigured: true };
      }
    }
  } catch (e) {}

  // 3. Checa a impressora definida nas configurações da loja especificamente para o Caixa (ignorando Elgin)
  if (storeInfo?.caixaPrinterName && storeInfo.caixaPrinterName.trim() && !isIgnoredElgin(storeInfo.caixaPrinterName)) {
    return { name: storeInfo.caixaPrinterName.trim(), model: 'Térmica (Caixa)', isConfigured: true };
  }

  // 4. Checa impressoras cadastradas na loja marcadas para pedidos (ignorando Elgin e priorizando EPSON)
  try {
    if (storeInfo?.configuredPrinters) {
      const printers = typeof storeInfo.configuredPrinters === 'string' 
        ? JSON.parse(storeInfo.configuredPrinters) 
        : storeInfo.configuredPrinters;
      if (Array.isArray(printers) && printers.length > 0) {
        // Prioridade 1: EPSON configurada para pedidos
        const epsonPrinter = printers.find((p: any) => /epson/i.test(p.name || '') && p.isOrderPrinter !== false);
        if (epsonPrinter && epsonPrinter.name) {
          return { name: epsonPrinter.name.trim(), model: epsonPrinter.model || 'Epson Térmica 80mm', isConfigured: true };
        }
        // Prioridade 2: Qualquer outra impressora que NÃO seja Elgin
        const nonElginOrderPrinter = printers.find((p: any) => p.isOrderPrinter && !isIgnoredElgin(p.name));
        if (nonElginOrderPrinter && nonElginOrderPrinter.name) {
          return { name: nonElginOrderPrinter.name.trim(), model: nonElginOrderPrinter.model || 'Térmica 80mm', isConfigured: true };
        }
      }
    }
  } catch (e) {}

  if (storeInfo?.preferredPrinterName && storeInfo.preferredPrinterName.trim() && !isIgnoredElgin(storeInfo.preferredPrinterName)) {
    return { name: storeInfo.preferredPrinterName.trim(), model: 'Térmica 80mm', isConfigured: true };
  }

  // Padrão oficial: Rede IP 192.168.0.171
  return { 
    name: 'BALCAO (Rede 192.168.0.171)', 
    model: 'Térmica 80mm (IP: 192.168.0.171)', 
    isConfigured: true,
    isNetwork: true,
    ip: '192.168.0.171',
    port: 9100
  };
};

export const getLocalCaixaPrinter = (): string => {
  try {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('balbec_caixa_printer') || '';
    }
  } catch (e) {}
  return '';
};

export const setLocalCaixaPrinter = (printerName: string) => {
  try {
    if (typeof window !== 'undefined') {
      if (printerName && printerName.trim()) {
        localStorage.setItem('balbec_caixa_printer', printerName.trim());
      } else {
        localStorage.removeItem('balbec_caixa_printer');
      }
    }
  } catch (e) {}
};

export const getFullReceiptHTML = (order: Order, storeInfo: StoreInfo, autoPrint: boolean = false): string => {
  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value || 0);
  };

  const customerNameStr = order.customerName ? order.customerName.trim().toUpperCase() : 'CLIENTE';
  const orderNumber = order.id ? String(order.id).slice(-4).padStart(4, '0') : '0001';
  const storeName = (storeInfo?.name || 'BALBEC - REVENDA').toUpperCase();
  const orderDate = order.createdAt ? new Date(order.createdAt).toLocaleString('pt-BR') : new Date().toLocaleString('pt-BR');
  const items = Array.isArray(order.items) ? order.items : [];

  const activePrinter = getActiveOrderPrinter(storeInfo);
  const activeOrderPrinterName = activePrinter.name;

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <title>🖨️ DESTINO: ${activeOrderPrinterName.toUpperCase()} | Pedido #${orderNumber}</title>
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }
    @page {
      margin: 0 !important;
      size: auto;
    }
    html, body {
      width: 100%;
      margin: 0 !important;
      padding: 0 !important;
      height: auto !important;
      min-height: 0 !important;
      max-height: fit-content !important;
      background-color: #fff;
      color: #000;
      font-family: Arial, 'Helvetica Neue', Helvetica, sans-serif;
      font-size: 13px;
      font-weight: 400;
      line-height: 1.35;
      -webkit-font-smoothing: antialiased;
    }
    .receipt-container {
      width: 100%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-start;
      padding: 0 !important;
      margin: 0 auto !important;
      height: auto !important;
      text-align: center;
    }
    .receipt-box {
      width: 100%;
      max-width: 245px;
      margin: 0 auto !important;
      padding: 2px 6px 4px 6px !important;
      height: auto !important;
      box-sizing: border-box !important;
    }
    .receipt-box-attendant {
      border-top: 1px dashed #000;
      padding-top: 8px !important;
    }
    .via-tag {
      text-align: center;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.5px;
      padding: 3px 4px;
      margin: 0 0 2px 0;
      border: 1px solid #000;
      text-transform: uppercase;
      border-radius: 3px;
    }
    .via-tag-client {
      background-color: #f3f3f3;
      color: #000;
    }
    .via-tag-attendant {
      background-color: #000 !important;
      color: #fff !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .cut-separator {
      width: 100%;
      max-width: 270px;
      text-align: center;
      margin: 12px 0 10px 0;
      page-break-after: always !important;
      break-after: page !important;
    }
    .cut-line-dashes {
      font-size: 11px;
      font-weight: 600;
      border-top: 1px dashed #000;
      border-bottom: 1px dashed #000;
      padding: 6px 0;
      letter-spacing: 0.5px;
    }
    .check-box {
      font-family: monospace;
      font-weight: 600;
      margin-right: 2px;
    }
    .box-modality {
      text-align: center;
      margin: 0 0 6px 0;
      font-weight: 600;
      font-size: 16px;
      letter-spacing: 1px;
      text-transform: uppercase;
      background-color: #000 !important;
      color: #fff !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      padding: 5px 4px;
      border-radius: 4px;
      line-height: 1.2;
    }
    .title {
      text-align: center;
      margin: 2px 0 6px 0;
      font-weight: 600;
      font-size: 18px;
      letter-spacing: 1px;
      text-transform: uppercase;
      background-color: #000 !important;
      color: #fff !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      padding: 5px 4px;
      border-radius: 4px;
    }
    .customer-order-box {
      margin: 6px 0 8px 0;
      text-align: center;
    }
    .box-client {
      font-size: 11px;
      font-weight: 600;
      line-height: 1.3;
      word-break: break-word;
      color: #fff !important;
      background-color: #000 !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      text-transform: uppercase;
      padding: 4px 4px;
      border-radius: 4px;
      margin-bottom: 4px;
    }
    .box-order {
      font-size: 14px;
      font-weight: 600;
      line-height: 1.3;
      color: #fff !important;
      background-color: #000 !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      letter-spacing: 1px;
      text-transform: uppercase;
      padding: 5px 4px;
      border-radius: 4px;
      margin-bottom: 4px;
    }
    .box-delivery-fee {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 12px;
      font-weight: 600;
      color: #fff !important;
      background-color: #000 !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      letter-spacing: 0.5px;
      text-transform: uppercase;
      padding: 5px 8px;
      border-radius: 4px;
      margin-top: 3px;
    }
    .divider {
      border-top: 1px dashed #000;
      margin: 8px 0;
      width: 100%;
    }
    .divider-solid {
      border-top: 2px solid #000;
      margin: 8px 0;
      width: 100%;
    }
    .item-row {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      margin-bottom: 5px;
      font-weight: 500;
      font-size: 13px;
      gap: 6px;
      color: #000;
    }
    .item-name {
      flex: 1;
      word-break: break-word;
      text-align: left;
      font-weight: 500;
    }
    .item-price {
      white-space: nowrap;
      text-align: right;
      font-weight: 500;
    }
    .item-description {
      font-size: 11px;
      font-weight: 300 !important;
      font-style: italic !important;
      color: #333 !important;
      padding-left: 8px;
      margin-top: 1px;
      margin-bottom: 2px;
      line-height: 1.25;
      word-break: break-word;
    }
    .item-code-badge {
      display: inline-block;
      background-color: #000 !important;
      color: #fff !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      font-family: monospace, Courier, monospace;
      font-size: 10px;
      font-weight: 600;
      padding: 1px 5px;
      border-radius: 3px;
      margin: 1px 0 2px 0;
      letter-spacing: 0.5px;
    }
    .addons {
      font-size: 11px;
      padding-left: 10px;
      color: #000;
      font-weight: 400;
      margin-bottom: 3px;
      word-break: break-word;
    }
    .item-prep-badge-wrap {
      text-align: left;
      padding-left: 8px;
      margin: 3px 0 4px 0;
    }
    .item-prep-badge {
      display: inline-block;
      background-color: #000 !important;
      color: #fff !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      font-size: 14px;
      font-weight: 900;
      line-height: 1.25;
      letter-spacing: 0.4px;
      text-transform: uppercase;
      padding: 3px 7px;
      border-radius: 3px;
      word-break: break-word;
    }
    .total-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-weight: 600;
      font-size: 16px;
      margin-top: 4px;
      padding: 2px 0;
      color: #000;
    }
    .center {
      text-align: center;
      word-break: break-word;
    }
    .text-sm {
      font-size: 12px;
      font-weight: 400;
    }
    .bold {
      font-weight: 600;
    }
    .other-products-box {
      margin-top: 10px;
      border-top: 1px dashed #000;
      padding-top: 6px;
      text-align: left;
    }
    .other-products-title {
      font-weight: 900;
      font-size: 11px;
      letter-spacing: 0.5px;
      text-transform: uppercase;
    }
    .other-products-space {
      display: block !important;
      width: 100% !important;
      clear: both !important;
      box-sizing: border-box !important;
    }
    .via-page-break {
      page-break-after: always !important;
      break-after: page !important;
    }
    .html-page-break {
      display: block !important;
      clear: both !important;
      page-break-before: always !important;
      break-before: page !important;
      page-break-after: always !important;
      break-after: page !important;
      height: 1px !important;
      margin: 0 !important;
      padding: 0 !important;
      border: none !important;
      visibility: hidden !important;
    }
    .cut-line {
      text-align: center;
      padding: 6px 0 8px 0;
      font-size: 12px;
      font-weight: bold;
      letter-spacing: -0.5px;
    }

    @media print {
      @page {
        size: 80mm auto !important;
        margin: 0 !important;
      }
      html, body {
        width: 100% !important;
        height: auto !important;
        background-color: #fff !important;
        margin: 0 !important;
        padding: 0 !important;
      }
      .receipt-container {
        width: 100% !important;
        padding: 0 !important;
        margin: 0 auto !important;
        height: auto !important;
        display: flex !important;
        flex-direction: column !important;
        align-items: center !important;
        page-break-inside: avoid !important;
        break-inside: avoid !important;
      }
      .receipt-box {
        width: 100% !important;
        max-width: 245px !important;
        margin: 0 auto !important;
        padding: 2px 6px 4px 6px !important;
        height: auto !important;
        box-sizing: border-box !important;
      }
      .via-page-break {
        page-break-after: always !important;
        break-after: page !important;
        padding-bottom: 2mm !important;
        margin-bottom: 0 !important;
      }
      .html-page-break {
        display: block !important;
        clear: both !important;
        page-break-before: always !important;
        break-before: page !important;
        page-break-after: always !important;
        break-after: page !important;
        height: 1px !important;
        margin: 0 !important;
        padding: 0 !important;
      }
      .other-products-box {
        margin-top: 8px !important;
        border-top: 1px dashed #000 !important;
        padding-top: 4px !important;
        text-align: left !important;
      }
      .other-products-title {
        font-weight: 900 !important;
        font-size: 11px !important;
        letter-spacing: 0.5px !important;
      }
      .other-products-space {
        display: block !important;
        width: 100% !important;
        clear: both !important;
        box-sizing: border-box !important;
      }
      .cut-separator {
        page-break-after: always !important;
        break-after: page !important;
      }
      .item-description {
        font-size: 11px !important;
        font-weight: 300 !important;
        font-style: italic !important;
        color: #000 !important;
        padding-left: 8px !important;
        margin-top: 1px !important;
        margin-bottom: 2px !important;
      }
      .box-modality, .title, .box-order, .box-client, .box-delivery-fee, .item-code-badge, .item-prep-badge {
        background-color: #000 !important;
        color: #fff !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      .item-prep-badge {
        font-size: 14px !important;
        font-weight: 900 !important;
        padding: 3px 7px !important;
      }
      .cut-line {
        padding-top: 4px !important;
        padding-bottom: 2px !important;
      }
    }
  </style>
</head>
<body>
  ${(() => {
    const isKiosk = order.type === 'kiosk' || (order as any).channel === 'kiosk';
    // Impressão em 1 via única (Via Cliente por padrão quando a impressora CLIENTE está ativa; Via Balcão se apenas BALCAO estiver ativa).
    const isSingleCopy = true;
    const singleViaType: 'cliente' | 'balcao' =
      storeInfo?.clientePrinterEnabled === false && storeInfo?.balcaoPrinterEnabled === true
        ? 'balcao'
        : 'cliente';
    const bottomSpaceCm = isKiosk
      ? (storeInfo?.totemPrinterBottomSpaceCm ?? 2.5)
      : (storeInfo?.windowsPrinterBottomSpaceCm ?? 8.0);

    const rawItems = Array.isArray(order.items)
      ? order.items
      : (typeof (order as any).items === 'string' ? JSON.parse((order as any).items || '[]') : []);

    const itemsSubtotal = rawItems.reduce((sum: number, it: any) => {
      const itPrice = ((Number(it.price) || 0) + (Number(it.flavor?.price) || 0) + (it.addons?.reduce((s: number, a: any) => s + (Number(a.price) || 0), 0) || 0));
      return sum + (itPrice * (Number(it.quantity) || 1));
    }, 0);

    const orderTotal = Number(order.total) || 0;
    const differenceFee = Math.max(0, orderTotal - itemsSubtotal);

    const isDeliveryOrder = false;

    let customerDisplayText = 'CLIENTE: BALCÃO / RETIRADA';
    if (order.customerName && order.customerName.trim() !== '' && order.customerName.trim().toUpperCase() !== 'CLIENTE' && order.customerName.trim().toUpperCase() !== 'CLIENTE TOTEM') {
      customerDisplayText = `CLIENTE: ${order.customerName.trim().toUpperCase()}`;
    } else if (isKiosk) {
      customerDisplayText = 'CLIENTE: TOTEM / AUTOATENDIMENTO';
    } else if (order.tableNumber) {
      customerDisplayText = `CLIENTE: MESA ${order.tableNumber}`;
    } else {
      customerDisplayText = 'CLIENTE: BALCÃO / RETIRADA';
    }

    const modalityText = resolveOrderModality(order);

    const renderSingleVia = (viaType: 'cliente' | 'balcao') => {
      const isClient = viaType === 'cliente';
      return `
      <div class="receipt-box ${!isClient ? 'receipt-box-attendant' : ''}">
        
        <div class="via-tag ${isClient ? 'via-tag-client' : 'via-tag-attendant'}">
          ${isSingleCopy
            ? (isClient ? '*** VIA CLIENTE ***' : '*** VIA BALCÃO (ATENDENTE) ***')
            : (isClient ? '*** 1ª VIA - CLIENTE ***' : '*** 2ª VIA - BALCÃO (ATENDENTE) ***')}
        </div>

        <div class="customer-order-box" style="margin-top: 2px !important; margin-bottom: 4px !important;">
          <div style="text-align: center; margin: 2px 0 !important; padding: 0 !important; line-height: 1;">
            <img src="${getReceiptLogoSrc(storeInfo?.logoUrl)}" alt="BALBEC" style="width: 175px; max-width: 230px; height: auto; max-height: 95px; object-fit: contain; display: inline-block; margin: 0 !important; padding: 0 !important;" />
          </div>
          <div class="box-order" style="margin-top: 2px !important;">PEDIDO #${orderNumber}</div>
          <div class="box-client">${customerDisplayText}</div>
          ${(() => {
            const subCust = order.termPaymentSubCustomer || (order as any).term_payment_sub_customer;
            if (!subCust || !String(subCust).trim()) return '';
            return `<div style="margin: 6px 0 4px 0; padding: 6px 8px; background-color: #000000 !important; color: #ffffff !important; border-radius: 4px; text-align: center; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
              <div style="font-size: 9px; font-weight: 800; letter-spacing: 1px; text-transform: uppercase; color: #ffffff !important; opacity: 0.9;">SUB-CLIENTE</div>
              <div style="font-size: 14px; font-weight: 900; letter-spacing: 0.5px; text-transform: uppercase; color: #ffffff !important; margin-top: 1px; word-break: break-word;">${String(subCust).trim().toUpperCase()}</div>
            </div>`;
          })()}
          ${order.tableNumber ? `<div class="box-client" style="font-size: 11px; margin-bottom: 2px;">🍽️ MESA: ${order.tableNumber}</div>` : ''}
        </div>

        ${(() => {
          const scheduledDateLabel = formatScheduledDateForReceipt(order);
          const rawTime = (order.scheduledTime || (order as any).scheduled_time || (order as any).scheduleTime || '').toString().trim();
          const pickupMatch = rawTime.match(/retirada\s+[àa]s\s+(\d{1,2}:\d{2})/i) || rawTime.match(/(\d{1,2}:\d{2})/);
          const pickupOnly = pickupMatch ? pickupMatch[1] : rawTime;
          if (!scheduledDateLabel && !pickupOnly) return '';
          return `
          <div style="margin: 5px 0; padding: 5px 4px; background-color: #000 !important; color: #fff !important; text-align: center; border-radius: 4px; font-weight: 900; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;">
            ${scheduledDateLabel ? `
              <div style="font-size: 8px; letter-spacing: 0.8px; text-transform: uppercase; color: #ffd700 !important;">DATA AGENDADA</div>
              <div style="font-size: 14px; letter-spacing: 1px; margin-top: 1px;${pickupOnly ? ' margin-bottom: 4px; padding-bottom: 4px; border-bottom: 1px dashed rgba(255,255,255,0.45);' : ''}">${scheduledDateLabel}</div>
            ` : ''}
            ${pickupOnly ? `
              <div style="font-size: 8px; letter-spacing: 0.8px; text-transform: uppercase; color: #ffd700 !important;">HORÁRIO RETIRADA</div>
              <div style="font-size: 15px; letter-spacing: 1px; margin-top: 1px;">${pickupOnly}</div>
            ` : ''}
          </div>`;
        })()}

        ${order.customerPhone ? `<div class="center text-sm">Tel: ${order.customerPhone}</div>` : ''}

        <div class="center text-sm bold" style="margin-top: 2px;">
          ${order.type === 'kiosk' 
            ? 'Canal: Totem Autoatendimento' 
            : (order.tableNumber 
                ? `Canal: Celular (Mesa ${order.tableNumber})` 
                : 'Canal: Celular (QR Code Balcão)')}
        </div>

        <div class="divider"></div>

        <div class="items-list">
          ${(() => {
            let totalItemsQuantity = 0;
            return items.map((item, itemIdx) => {
              const q = item.quantity || 1;
              totalItemsQuantity += q;

              const itemTotal = ((item.price || 0) + (item.flavor?.price || 0) + (item.addons?.reduce((s, a) => s + (a.price || 0), 0) || 0)) * q;
              const itemCode = resolveItemCode(item);
              const cleanName = stripCodeFromReceiptText(item.name || '', itemCode) || item.name || '';
              const cleanDesc = cleanReceiptItemDescription(item.description, item.name, itemCode);
              const cleanFlavorName = item.flavor ? (stripCodeFromReceiptText(item.flavor.name || '', resolveAddonCode(item.flavor)) || item.flavor.name || '') : '';
              return `
              <div class="item-row">
                <span class="item-name">${!isClient ? '<span class="check-box">[ ] </span>' : ''}${q}x ${cleanName}</span>
                ${isClient ? `<span class="item-price">${formatCurrency(itemTotal)}</span>` : ''}
              </div>
              ${item.prepLabel ? `<div style="font-size: 11px; font-weight: 700; color: #111; margin-top: 1px; padding-left: ${!isClient ? '16px' : '0'};">* OPÇÃO: ${String(item.prepLabel).trim().toUpperCase()}</div>` : ''}
              ${cleanDesc ? `<div class="item-description">${cleanDesc}</div>` : ''}
              ${cleanFlavorName ? `<div class="addons">Sabor: ${cleanFlavorName}</div>` : ''}
              ${(() => {
                if (!item.addons || item.addons.length === 0) return '';
                return item.addons.map(a => {
                  const cleanAddonName = stripCodeFromReceiptText(a.name || '', resolveAddonCode(a)) || a.name || '';
                  return `<div class="addons">+ ${cleanAddonName}</div>`;
                }).join('');
              })()}
              ${itemIdx < items.length - 1 ? '<div style="border-top: 1px dashed #999; margin: 4px 0;"></div>' : ''}
            `;
            }).join('') + `
            <div style="border-top: 2px solid #111; margin-top: 6px; padding-top: 4px; font-weight: 900; font-size: 12px; text-align: center;">
              QTDE TOTAL DE SALGADOS: ${totalItemsQuantity}
            </div>
            `;
          })()}
        </div>

        <div class="divider"></div>

        ${isClient ? `
        <div class="total-row">
          <span>TOTAL :</span>
          <span>${formatCurrency(order.total || 0)}</span>
        </div>

        ${(() => {
          const pb = getOrderPaymentBreakdown(order);
          const paymentBlock = pb.splits.length > 1
            ? `<div style="margin-top: 4px; padding-top: 3px; border-top: 1px dashed #000; text-align: left; font-size: 11px;">
                <div class="center bold" style="margin-bottom: 2px;">FORMAS DE PAGAMENTO:</div>
                ${pb.splits.map(s => `<div style="display: flex; justify-content: space-between; gap: 6px;"><span>• ${s.method}</span><span class="bold">${formatCurrency(s.amount)}</span></div>`).join('')}
              </div>`
            : `<div class="center text-sm bold" style="margin-top: 4px;">Pagamento: ${order.paymentMethod || 'Não informado'}</div>`;
          return `${paymentBlock}<div class="center" style="margin-top: 5px; padding: 4px 6px; border: 1.5px solid #000; font-size: 11px; font-weight: 900; text-transform: uppercase;">${pb.receiptLine}</div>`;
        })()}

        <div class="attendant-box" style="margin-top: 8px; font-size: 11px; border-top: 1px dashed #000; padding-top: 5px; text-align: left;">
          <div>Assinatura / Conferido: ___________________</div>
        </div>

        <div class="divider-solid"></div>
        <div class="center text-sm" style="font-size: 11px; margin-top: 2px; font-weight: 900;">
          *** OBRIGADO PELA PREFERÊNCIA ***
        </div>
        ` : ''}

        ${order.notes && order.notes.trim() !== '' ? `
        <div style="margin-top: 6px; padding: 5px 6px; border: 1.5px solid #000; text-align: left; font-size: 11px; font-weight: 900;">
          <div style="font-size: 10px; text-transform: uppercase; margin-bottom: 2px;">📝 OBSERVAÇÕES FINAIS:</div>
          <div style="font-weight: 700; word-break: break-word;">${order.notes.trim()}</div>
        </div>` : ''}

        <div class="cut-line">
          ✂ - - - - - - - - - - - - ✂
        </div>
      </div>
      `;
    };

    if (isSingleCopy) {
      return `<div class="receipt-container">${renderSingleVia(singleViaType)}</div>`;
    }

    return `
      <div class="receipt-container via-page-break" style="page-break-after: always !important; break-after: page !important;">
        ${renderSingleVia('cliente')}
      </div>
      <div class="receipt-container">
        ${renderSingleVia('balcao')}
      </div>
    `;
  })()}
  ${autoPrint ? `
  <script>
    window.onload = function() {
      setTimeout(function() {
        try {
          window.focus();
          window.print();
        } catch(e) {}
      }, 150);
    };
    window.onafterprint = function() {
      setTimeout(function() {
        try {
          if (window.parent && window.parent !== window) {
            var f = window.parent.document.getElementById('receipt-print-frame');
            if (f) f.remove();
          } else {
            window.close();
          }
        } catch(e) {}
      }, 300);
    };
  </script>` : ''}
</body>
</html>`;
};

export const normalizeEscPosText = (text: string): string => {
  if (!text) return '';
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E\n\r\t]/g, ' ');
};

export const getEscPosReceiptBase64 = (order: Order, storeInfo: StoreInfo): string => {
  const formatCurrency = (value: number) => {
    return 'R$ ' + (value || 0).toFixed(2).replace('.', ',');
  };
  const storeName = normalizeEscPosText((storeInfo?.name || 'BALBEC - REVENDA').toUpperCase());
  const orderNumber = order.id ? String(order.id).slice(-4).padStart(4, '0') : '0001';
  const customerName = order.customerName ? normalizeEscPosText(order.customerName.trim().toUpperCase()) : 'CLIENTE';
  const orderDate = order.createdAt ? new Date(order.createdAt).toLocaleString('pt-BR') : new Date().toLocaleString('pt-BR');
  const items = Array.isArray(order.items) ? order.items : [];
  
  const isKiosk = order.type === 'kiosk' || (order as any).channel === 'kiosk';
  const cutMode = isKiosk
    ? (storeInfo?.totemPrinterCutMode || storeInfo?.printerCutMode || 'partial')
    : (storeInfo?.windowsPrinterCutMode || storeInfo?.printerCutMode || 'partial');

  // Impressão em 1 via única (Via Cliente por padrão, ou Via Balcão se somente BALCAO estiver ativa)
  const isSingleCopy = true;
  const singleViaType: 'cliente' | 'balcao' =
    storeInfo?.clientePrinterEnabled === false && storeInfo?.balcaoPrinterEnabled === true
      ? 'balcao'
      : 'cliente';

  const bottomSpaceCm = isKiosk
    ? (storeInfo?.totemPrinterBottomSpaceCm ?? 2.5)
    : (storeInfo?.windowsPrinterBottomSpaceCm ?? 6.0);

  const feedLinesCount = Math.max(1, Math.min(12, Math.round(bottomSpaceCm * 2.2)));

  const buildViaLines = (viaType: 'cliente' | 'balcao', single: boolean = false): string[] => {
    const isClient = viaType === 'cliente';
    const lines: string[] = [];

    const rawItems = Array.isArray(order.items)
      ? order.items
      : (typeof (order as any).items === 'string' ? JSON.parse((order as any).items || '[]') : []);

    const itemsSubtotal = rawItems.reduce((sum: number, it: any) => {
      const itPrice = ((Number(it.price) || 0) + (Number(it.flavor?.price) || 0) + (it.addons?.reduce((s: number, a: any) => s + (Number(a.price) || 0), 0) || 0));
      return sum + (itPrice * (Number(it.quantity) || 1));
    }, 0);

    const orderTotal = Number(order.total) || 0;
    const differenceFee = Math.max(0, orderTotal - itemsSubtotal);

    const isDeliveryOrder = false;

    const modalityText = resolveOrderModality(order);

    // Initialize printer
    lines.push('\x1B\x40'); 
    lines.push('\x1B\x74\x00'); // Standard code page

    // Center alignment
    lines.push('\x1B\x61\x01'); 

    // Via Header
    if (single) {
      lines.push(
        isClient
          ? '\x1B\x45\x01*** VIA CLIENTE ***\x1B\x45\x00\n'
          : '\x1B\x45\x01*** VIA BALCAO (ATENDENTE) ***\x1B\x45\x00\n'
      );
    } else if (isClient) {
      lines.push('\x1B\x45\x01*** 1a VIA - CLIENTE ***\x1B\x45\x00\n');
    } else {
      lines.push('\x1B\x45\x01*** 2a VIA - BALCAO (ATENDENTE) ***\x1B\x45\x00\n');
    }

    lines.push('==========================================\n');
    // PEDIDO EM DESTAQUE (Font A Negrito 2x2 — limpo e nítido)
    lines.push('\x1B\x4D\x00\x1B\x45\x01\x1D\x21\x11');
    lines.push(`PEDIDO #${orderNumber}\n`);
    lines.push('\x1D\x21\x00\x1B\x45\x00');
    lines.push('------------------------------------------\n');

    // CLIENTE EM DESTAQUE (Font A Negrito grande, sem fundo preto borrado)
    let customerValue = 'RETIRADA BALCAO';
    if (order.customerName && order.customerName.trim() !== '' && order.customerName.trim().toUpperCase() !== 'CLIENTE' && order.customerName.trim().toUpperCase() !== 'CLIENTE TOTEM') {
      customerValue = normalizeEscPosText(order.customerName.trim().toUpperCase());
    } else if (isKiosk) {
      customerValue = 'TOTEM / AUTOATENDIMENTO';
    } else if (order.tableNumber) {
      customerValue = `MESA ${order.tableNumber}`;
    }

    lines.push('\x1B\x45\x01CLIENTE:\x1B\x45\x00\n');
    lines.push(`\x1B\x4D\x00\x1B\x45\x01${customerValue.length <= 20 ? '\x1D\x21\x11' : '\x1D\x21\x01'}`);
    lines.push(`${customerValue}\n`);
    lines.push('\x1D\x21\x00\x1B\x45\x00');

    const escSubCustomer = order.termPaymentSubCustomer || (order as any).term_payment_sub_customer;
    if (escSubCustomer && String(escSubCustomer).trim()) {
      const subVal = normalizeEscPosText(String(escSubCustomer).trim().toUpperCase());
      const padCenterEsc = (txt: string, width: number) => {
        const t = txt.trim();
        if (t.length >= width) return t.slice(0, width);
        const totalPad = width - t.length;
        const left = Math.floor(totalPad / 2);
        const right = totalPad - left;
        return `${' '.repeat(left)}${t}${' '.repeat(right)}`;
      };
      lines.push('\n');
      lines.push('\x1B\x4D\x00\x1B\x45\x01\x1D\x21\x00\x1D\x42\x01');
      lines.push(`${padCenterEsc('SUB-CLIENTE', 42)}\n`);
      if (subVal.length <= 19) {
        lines.push('\x1B\x4D\x00\x1B\x45\x01\x1D\x21\x11\x1D\x42\x01');
        lines.push(`${padCenterEsc(subVal, 21)}\n`);
      } else {
        const words = subVal.split(/\s+/).filter(Boolean);
        const wrapped: string[] = [];
        let cur = '';
        for (const w of words) {
          if (!cur) cur = w.slice(0, 38);
          else if ((cur + ' ' + w).length <= 38) cur += ' ' + w;
          else { wrapped.push(cur); cur = w.slice(0, 38); }
        }
        if (cur) wrapped.push(cur);
        lines.push('\x1B\x4D\x00\x1B\x45\x01\x1D\x21\x01\x1D\x42\x01');
        for (const l of wrapped) {
          lines.push(`${padCenterEsc(l, 42)}\n`);
        }
      }
      lines.push('\x1D\x42\x00\x1D\x21\x00\x1B\x45\x00\n');
    }

    // Número da mesa em destaque se houver
    if (order.tableNumber) {
      lines.push('\x1B\x45\x01\x1D\x21\x11');
      lines.push(`MESA: ${order.tableNumber}\n`);
      lines.push('\x1D\x21\x00\x1B\x45\x00');
    }

    if (order.customerPhone) {
      lines.push(`Tel: ${order.customerPhone}\n`);
    }
    const escScheduledDate = formatScheduledDateForReceipt(order);
    const rawEscTime = (order.scheduledTime || (order as any).scheduled_time || (order as any).scheduleTime || '').toString().trim();
    const escPickupMatch = rawEscTime.match(/retirada\s+[àa]s\s+(\d{1,2}:\d{2})/i) || rawEscTime.match(/(\d{1,2}:\d{2})/);
    const escPickupOnly = escPickupMatch ? escPickupMatch[1] : rawEscTime;
    if (escScheduledDate || escPickupOnly) {
      lines.push('------------------------------------------\n');
      if (escScheduledDate) {
        const normalizedEscDate = normalizeEscPosText(escScheduledDate);
        lines.push('\x1B\x4D\x00\x1B\x45\x01\x1D\x21\x01');
        lines.push('DATA AGENDADA\n');
        lines.push(normalizedEscDate.length <= 21 ? '\x1D\x21\x11' : '\x1D\x21\x01');
        lines.push(`${normalizedEscDate}\n`);
        lines.push('\x1D\x21\x00\x1B\x45\x00');
      }
      if (escPickupOnly) {
        lines.push('\x1B\x4D\x00\x1B\x45\x01\x1D\x21\x01');
        lines.push('HORARIO RETIRADA\n');
        lines.push('\x1D\x21\x11');
        lines.push(`${normalizeEscPosText(escPickupOnly)}\n`);
        lines.push('\x1D\x21\x00\x1B\x45\x00');
      }
    }
    const channelEscPos = order.type === 'kiosk' 
      ? 'Canal: Totem Autoatendimento' 
      : (order.tableNumber 
          ? `Canal: Celular (Mesa ${order.tableNumber})` 
          : 'Canal: Celular (QR Code Balcao)');
    lines.push('------------------------------------------\n');
    lines.push(`${channelEscPos}\n`);
    lines.push('==========================================\n');
    
    // Left alignment for items
    lines.push('\x1B\x61\x00'); 
    
    let totalItemsQuantity = 0;

    items.forEach((item, itemIdx) => {
      const q = item.quantity || 1;
      totalItemsQuantity += q;

      const itemTotal = ((item.price || 0) + (item.flavor?.price || 0) + (item.addons?.reduce((s, a) => s + (a.price || 0), 0) || 0)) * q;
      const itemCode = resolveItemCode(item);
      const itemName = normalizeEscPosText(stripCodeFromReceiptText(item.name || '', itemCode) || item.name || '');
      const checkbox = !isClient ? '[ ] ' : '';
      lines.push(`\x1B\x45\x01${checkbox}${q}x ${itemName}\x1B\x45\x00\n`);
      if (item.prepLabel) {
        const prepText = normalizeEscPosText(String(item.prepLabel).trim().toUpperCase());
        // Fundo preto removido: texto idêntico à descrição
        lines.push(`   * OPCAO: ${prepText}\n`);
      }
      if (isClient) {
        lines.push(`   Subtotal: ${formatCurrency(itemTotal)}\n`);
      }
      const cleanDesc = cleanReceiptItemDescription(item.description, item.name, itemCode);
      if (cleanDesc) lines.push(`   * ${normalizeEscPosText(cleanDesc)}\n`);
      if (item.flavor) {
        const cleanFlavorName = stripCodeFromReceiptText(item.flavor.name || '', resolveAddonCode(item.flavor)) || item.flavor.name || '';
        lines.push(`   * Sabor: ${normalizeEscPosText(cleanFlavorName)}\n`);
      }
      if (item.addons && item.addons.length > 0) {
        item.addons.forEach(a => {
          const cleanAddonName = stripCodeFromReceiptText(a.name || '', resolveAddonCode(a)) || a.name || '';
          lines.push(`   * + ${normalizeEscPosText(cleanAddonName)}\n`);
        });
      }

      if (itemIdx < items.length - 1) {
        lines.push('------------------------------------------\n');
      }
    });

    lines.push('==========================================\n');
    lines.push(`QTDE TOTAL DE SALGADOS: ${totalItemsQuantity}\n`);
    lines.push('==========================================\n');
    if (isClient) {
      lines.push('\x1B\x61\x02'); // Right alignment
      lines.push('\x1B\x45\x01\x1D\x21\x01'); // Bold + Double height total
      lines.push(`TOTAL: ${formatCurrency(order.total || 0)}\n`);
      lines.push('\x1D\x21\x00\x1B\x45\x00'); // Normal font

      const pbEsc = getOrderPaymentBreakdown(order);
      if (pbEsc.splits.length > 1) {
        lines.push('\x1B\x61\x01'); // Center alignment
        lines.push('\x1B\x45\x01FORMAS DE PAGAMENTO:\x1B\x45\x00\n');
        lines.push('\x1B\x61\x00'); // Left alignment
        pbEsc.splits.forEach(s => {
          lines.push(` - ${normalizeEscPosText(s.method)}: ${formatCurrency(s.amount)}\n`);
        });
        lines.push('\x1B\x61\x01'); // Center alignment
      } else {
        lines.push('\x1B\x61\x01'); // Center alignment
        lines.push(`Pagamento: ${normalizeEscPosText(order.paymentMethod || 'Balcao / Dinheiro')}\n`);
      }
      lines.push('\x1D\x42\x01\x1B\x45\x01');
      lines.push(` ${normalizeEscPosText(pbEsc.receiptLine)} \n`);
      lines.push('\x1B\x45\x00\x1D\x42\x00');
      if (order.notes && order.notes.trim() !== '') {
        lines.push('\n\x1B\x45\x01OBSERVACOES FINAIS:\x1B\x45\x00\n');
        lines.push(`${normalizeEscPosText(order.notes.trim())}\n`);
      }
      lines.push('--------------------------------\n');
      lines.push('\x1B\x61\x00');
      lines.push('Assinatura: ____________________\n');
      lines.push('\x1B\x61\x01');
      lines.push('*** OBRIGADO PELA PREFERENCIA ***\n');
    }
    if (order.notes && order.notes.trim() !== '') {
      lines.push('\n\x1B\x45\x01OBSERVACOES FINAIS:\x1B\x45\x00\n');
      lines.push(`${normalizeEscPosText(order.notes.trim())}\n`);
    }
    lines.push('\x1B\x64\x06');
    
    // Comando de corte universal (GS V 66 0 e GS V 1 para Elgin, Epson, Bematech, Daruma, etc.)
    if (cutMode === 'full') {
      lines.push('\x1D\x56\x40\x00\x1D\x56\x00');
    } else {
      // Padrão/Parcial: Dispara o corte parcial / picote entre as vias
      lines.push('\x1D\x56\x42\x00\x1D\x56\x01');
    }

    return lines;
  };

  let allLines: string[] = [];
  if (isSingleCopy) {
    allLines = buildViaLines(singleViaType, true);
  } else {
    // 2 vias: Via 1 para o cliente (com corte explícito) + Via 2 para a atendente do balcão
    const via1 = buildViaLines('cliente', false);
    const via2 = buildViaLines('balcao', false);
    allLines = [
      ...via1,
      '\n\n\n\n\n',
      '\x1B\x64\x06',
      '\x1D\x56\x42\x00',
      '\x1D\x56\x01',
      '\x1B\x40',
      ...via2
    ];
  }

  const fullText = allLines.join('');
  const encoder = new TextEncoder();
  const bytes = encoder.encode(fullText);
  let binary = '';
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
};

export const isAndroidDevice = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /Android|Linux.*arm|Silk|AFT/i.test(ua);
};

export const isTabletOrAndroidEnvironment = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isTouch = typeof window !== 'undefined' && ('ontouchstart' in window || (navigator.maxTouchPoints && navigator.maxTouchPoints > 0));
  return isAndroidDevice() || /Tablet|iPad/i.test(ua) || (Boolean(isTouch) && /Mobile/i.test(ua));
};

// Guarda de debounce para evitar disparos duplicados ou triplicados apenas em chamadas automáticas
let lastPrintedOrderId: string | number | null = null;
let lastPrintTimestamp: number = 0;



/**
 * Dispara a caixa de diálogo nativa do navegador/Windows para impressão em folha/térmica
 */
export const printNativeDialog = async (order: Order, storeInfo: StoreInfo): Promise<string | null> => {
  const fullHtml = getFullReceiptHTML(order, storeInfo, true);

  return new Promise((resolve) => {
    try {
      // 1. Usa IFRAME invisível em segundo plano para envio DIRETO e SILENCIOSO (Sem abrir popup ou tela no Windows)
      const existingIframe = document.getElementById('receipt-print-frame');
      if (existingIframe) {
        try { existingIframe.remove(); } catch (e) {}
      }

      const iframe = document.createElement('iframe');
      iframe.id = 'receipt-print-frame';
      iframe.style.position = 'fixed';
      iframe.style.top = '-9999px';
      iframe.style.left = '-9999px';
      iframe.style.width = '1px';
      iframe.style.height = '1px';
      iframe.style.opacity = '0';
      iframe.style.pointerEvents = 'none';
      iframe.style.border = 'none';
      iframe.style.zIndex = '-999';

      document.body.appendChild(iframe);

      const frameDoc = iframe.contentWindow?.document || iframe.contentDocument;
      if (frameDoc) {
        frameDoc.open();
        frameDoc.write(fullHtml);
        frameDoc.close();
        resolve('iframe-direct');
        return;
      }

      // 2. Fallback caso criação de iframe falhe
      const printWin = window.open('', '_blank', 'width=380,height=520,top=100,left=100');
      if (printWin) {
        const activePrinter = getActiveOrderPrinter(storeInfo);
        const orderNumStr = order.id ? String(order.id).slice(-4).padStart(4, '0') : '0001';
        printWin.document.title = `[IMPRIMINDO... ${activePrinter.name.toUpperCase()}] - Pedido #${orderNumStr}`;
        printWin.document.open();
        printWin.document.write(fullHtml);
        printWin.document.close();
        printWin.focus();
        resolve('popup');
        return;
      }

      fallbackToWindowPrint(fullHtml);
      resolve('window-fallback');
    } catch (err) {
      console.warn('[Impressão Direta] Falha no iframe, recorrendo a fallback:', err);
      fallbackToWindowPrint(fullHtml);
      resolve('window-fallback');
    }
  });
};

// ==========================================
// SUPORTE A WEB SERIAL (CABO USB/SERIAL DIRETO)
// ==========================================
let activeWebSerialPort: any = null;

export const isWebSerialSupported = (): boolean => {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
};

export const hasActiveSerialConnection = (): boolean => {
  return activeWebSerialPort !== null && !!activeWebSerialPort.writable;
};

export const connectWebSerialPrinter = async (): Promise<{ success: boolean; message: string }> => {
  if (!isWebSerialSupported()) {
    return {
      success: false,
      message: 'Este navegador não suporta Web Serial. Use Google Chrome ou Edge no Windows para conexão direta via cabo USB.'
    };
  }

  try {
    const port = await (navigator as any).serial.requestPort();
    await port.open({ baudRate: 9600 });
    activeWebSerialPort = port;
    return {
      success: true,
      message: 'Impressora conectada diretamente via porta USB/Serial! Agora todas as impressões serão enviadas sem abrir nenhuma tela do Windows.'
    };
  } catch (err: any) {
    console.warn('Erro ao conectar Web Serial:', err);
    return {
      success: false,
      message: err?.message || 'Seleção cancelada ou porta indisponível.'
    };
  }
};

export const disconnectWebSerialPrinter = async () => {
  if (activeWebSerialPort) {
    try {
      await activeWebSerialPort.close();
    } catch (e) {}
    activeWebSerialPort = null;
  }
};

export const printViaWebSerial = async (order: Order, storeInfo: StoreInfo): Promise<boolean> => {
  if (!activeWebSerialPort || !activeWebSerialPort.writable) return false;
  try {
    const b64 = getEscPosReceiptBase64(order, storeInfo);
    const binaryStr = atob(b64);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }
    const writer = activeWebSerialPort.writable.getWriter();
    await writer.write(bytes);
    writer.releaseLock();
    return true;
  } catch (err) {
    console.error('Falha na escrita Web Serial:', err);
    return false;
  }
};

/**
 * Redireciona qualquer botão legado de "Atalho Sem Diálogo" para o Agente Windows oficial
 * (Iniciar-Agente-Balbec.bat), que mantém a tela preta aberta e imprime automaticamente
 * na USB (CLIENTE) e na Rede (BALCAO) sem abrir o Chrome na tela de login.
 */
export const downloadChromeKioskShortcut = () => {
  void downloadWindowsAgentBat();
};

/**
 * Dispara a impressão do cupom térmico (ESC/POS e tela nativa).
 * - Conexão USB/Serial Direta: Envia ESC/POS puro sem caixa de diálogo.
 * - Impressora de Rede / TCP: Dispara via socket IP da impressora.
 * - Todos os dispositivos: Abre a interface nativa com o formato térmico otimizado.
 */
export const printReceipt = async (order: Order, storeInfo: StoreInfo, isAutoPrint: boolean = false): Promise<string | null> => {
  if (!order) return null;

  // Emite aviso sonoro (chime / bip duplo de restaurante) pelo alto-falante do computador
  try {
    playPrintBeepSound();
  } catch (e) {}

  // 1. Se o tipo de conexão estiver definido para Driver Windows / USB Local
  if (storeInfo?.printerConnectionType === 'windows' && !isAndroidDevice() && !isTabletOrAndroidEnvironment()) {
    return printNativeDialog(order, storeInfo);
  }

  // 2. Se a loja ou estação estiver configurada para Impressora de Rede por IP
  const netConfig = getNetworkPrinterConfig(storeInfo);
  const isNetworkPreferred = storeInfo?.printerConnectionType === 'network' || (!storeInfo?.printerConnectionType && !!netConfig.ip);

  if (isNetworkPreferred && netConfig.ip) {
    try {
      const netResult = await printViaNetworkIp(order, storeInfo);
      if (netResult && netResult.success) {
        return 'network-ip';
      }
    } catch (e) {
      console.warn('Tentativa via socket TCP de rede falhou, caindo para impressão via navegador:', e);
    }
  }

  // 3. Se estiver conectado via Web Serial (Cabo USB Direto), imprime instantaneamente
  if (hasActiveSerialConnection()) {
    const serialSuccess = await printViaWebSerial(order, storeInfo);
    if (serialSuccess) return 'webserial';
  }

  // 4. Aciona a impressão nativa/térmica no navegador/driver local
  // Se for Totem, evitamos o diálogo nativo para não travar a tela de vendas caso a impressão falhe ou demore
  const isKiosk = order.type === 'kiosk' || (order as any).channel === 'kiosk';
  if (isKiosk && isNetworkPreferred) {
    console.warn('[Totem] Impressão de rede preferida. Suprimindo diálogo nativo automático no Totem para manter fluxo.');
    return 'kiosk-silent-skip';
  }

  return printNativeDialog(order, storeInfo);

};

/**
 * Fallback via janela pop-up caso o iframe seja restringido pelo navegador
 */
const fallbackToWindowPrint = (html: string) => {
  try {
    const printWindow = window.open('', '_blank', 'width=420,height=650,resizable=yes,scrollbars=yes');
    if (printWindow) {
      printWindow.document.open();
      printWindow.document.write(html);
      printWindow.document.close();
      printWindow.focus();
      setTimeout(() => {
        try {
          printWindow.print();
        } catch (e) {
          console.warn('Falha no print da janela:', e);
        }
      }, 350);
    }
  } catch (e) {
    console.error('Falha no fallback de janela:', e);
  }
};

/**
 * Cria um pedido fictício para testes rápidos de impressão no Windows
 */
export const createSampleOrder = (storeInfo: StoreInfo): Order => {
  return {
    id: 'TEST-0001',
    customerName: 'Cliente Teste (Balcão)',
    customerPhone: '(11) 99999-9999',
    type: 'kiosk',
    deliveryType: 'pickup',
    deliveryAddress: '',
    items: [
      {
        productId: 'sample_prod_1',
        name: 'Pão de Queijo Tradicional (5 un)',
        price: 12.50,
        quantity: 1,
        description: 'Quentinho do forno'
      },
      {
        productId: 'sample_prod_2',
        name: 'Café Espresso Especial',
        price: 6.00,
        quantity: 1,
        flavor: { productId: 'sample_flv_1', name: 'Sem Açúcar', price: 0 }
      }
    ],
    total: 18.50,
    status: 'completed',
    paymentMethod: 'Cartão de Débito / Balcão',
    createdAt: Date.now()
  };
};

/**
 * Cria um pedido fictício de Retirada no Balcão para testes rápidos de impressão
 */
export const createSampleDeliveryOrder = (storeInfo: StoreInfo): Order => {
  return {
    id: 'TEST-0002',
    customerName: 'Cliente Teste (Balcão)',
    customerPhone: '(11) 98888-7777',
    type: 'online',
    deliveryType: 'pickup',
    deliveryAddress: '',
    deliveryNeighborhood: '',
    deliveryFee: 0,
    items: [
      {
        productId: 'sample_prod_1',
        name: 'Lanche X-Tudo Especial',
        price: 28.90,
        quantity: 1,
        description: 'Completo na chapa'
      },
      {
        productId: 'sample_prod_2',
        name: 'Suco Natural de Laranja 500ml',
        price: 9.50,
        quantity: 1
      }
    ],
    total: 38.40,
    status: 'pending',
    paymentMethod: 'PIX (Balcão)',
    createdAt: Date.now()
  };
};

/**
 * Envia comando universal de abertura de gaveta de dinheiro (pulso elétrico no conector RJ-11/RJ-12)
 * para a impressora térmica conectada.
 */
export const openCashDrawer = async (
  ip?: string,
  port: number = 9100
): Promise<{ success: boolean; message: string }> => {
  try {
    const res = await fetch('/api/printer/open-drawer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip, port })
    });
    const data = await res.json();
    return data;
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || 'Falha na comunicação ao tentar abrir a gaveta'
    };
  }
};

/**
 * Emite aviso sonoro agradável (bip duplo / chime de restaurante) pelo alto-falante do computador
 * sempre que um cupom for emitido.
 */
export const playPrintBeepSound = () => {
  try {
    const AudioContextClass = typeof window !== 'undefined' ? (window.AudioContext || (window as any).webkitAudioContext) : null;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    if (ctx.state === 'suspended') {
      ctx.resume();
    }
    const now = ctx.currentTime;

    // Tom 1: 987.77 Hz (B5)
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(987.77, now);
    gain1.gain.setValueAtTime(0.35, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.18);

    // Tom 2: 1318.51 Hz (E6) - Tom alegre e claro de impressão concluída
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(1318.51, now + 0.12);
    gain2.gain.setValueAtTime(0.4, now + 0.12);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.12);
    osc2.stop(now + 0.35);
  } catch (e) {
    console.warn('[Printer Audio] Beep error:', e);
  }
};
