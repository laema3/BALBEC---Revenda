import { Express, Request, Response } from 'express';
import { buildOrderEscPosBuffer } from './printerRoutes';

export type AgentTargetMode = 'usb' | 'network';
export type AgentPrinterRole = 'cliente' | 'balcao';

export interface AgentPrintJob {
  id: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  total: number;
  type: string;
  escPosBase64: string;
  targetMode: AgentTargetMode;
  targetRole: AgentPrinterRole;
  targetLabel: string;
  targetUsbPrinter?: string;
  allowFallback?: boolean;
  targetIp: string;
  targetPort: number;
  createdAt: number;
  status: 'pending' | 'printed' | 'failed';
  attempts: number;
  error?: string;
  printedAt?: number;
}

export interface ResolvedAgentPrinters {
  cliente: {
    enabled: boolean;
    name: string;
  };
  balcao: {
    enabled: boolean;
    mode: 'usb' | 'network';
    name: string;
    ip: string;
    port: number;
  };
}

// Fila em memória dos pedidos pendentes para o Agente Windows
let pendingJobs: AgentPrintJob[] = [];
let printedJobsHistory: AgentPrintJob[] = [];
let totalPrintedByAgent = 0;
const recoveredHandledOrderIds = new Set<string>();
const UNPRINTED_RECOVERY_WINDOW_MS = 24 * 60 * 60 * 1000; // Recupera pedidos não impressos das últimas 24h

// Estado do Agente Windows conectado
let agentStatus: {
  isOnline: boolean;
  lastSeen: number;
  hostname: string;
  ip: string;
  version: string;
  targetPrinter: string;
  usbPrinter: string;
  networkPrinter: string;
  installedPrinters: string[];
} = {
  isOnline: false,
  lastSeen: 0,
  hostname: '',
  ip: '',
  version: '3.4.0',
  targetPrinter: 'CLIENTE',
  usbPrinter: 'CLIENTE',
  networkPrinter: 'BALCAO (192.168.0.171:9100)',
  installedPrinters: []
};

export const DEFAULT_NETWORK_PRINTER_IP = '192.168.0.171';

export function resolveConfiguredNetworkPrinter(storeInfo: any): { ip: string; port: number } {
  const rawIp = String(storeInfo?.networkPrinterIp || '').trim();
  const ip = (!rawIp || rawIp === '192.168.1.200' || rawIp === '192.168.0.90') ? DEFAULT_NETWORK_PRINTER_IP : rawIp;
  const port = Number(storeInfo?.networkPrinterPort) || 9100;
  return { ip, port };
}

export function resolveAgentPrinters(storeInfo: any): ResolvedAgentPrinters {
  const clienteEnabled = storeInfo?.clientePrinterEnabled !== false;
  const rawClienteName = String(storeInfo?.clientePrinterName || '').trim();
  const clienteName =
    rawClienteName && rawClienteName.toUpperCase() !== 'DESATIVADA'
      ? rawClienteName
      : 'CLIENTE';

  const balcaoEnabled = storeInfo?.balcaoPrinterEnabled !== false;
  const balcaoMode: 'usb' | 'network' =
    storeInfo?.balcaoPrinterMode === 'usb' ? 'usb' : 'network';
  const rawBalcaoName = String(storeInfo?.balcaoPrinterName || '').trim();
  const balcaoName =
    rawBalcaoName && rawBalcaoName.toUpperCase() !== 'DESATIVADA'
      ? rawBalcaoName
      : 'BALCAO';

  const { ip, port } = resolveConfiguredNetworkPrinter(storeInfo);

  return {
    cliente: {
      enabled: clienteEnabled,
      name: clienteName
    },
    balcao: {
      enabled: balcaoEnabled,
      mode: balcaoMode,
      name: balcaoName,
      ip,
      port
    }
  };
}

/**
 * Enfileira um pedido para impressão automática via Agente Windows (.bat):
 * - Impressora 1 (CLIENTE): busca pelo nome no Windows (USB, Rede ou Wi-Fi) — 1 via completa
 * - Impressora 2 (BALCAO): busca primeiro pelo nome no Windows (USB, Rede ou Wi-Fi) e, se não encontrada, usa o IP configurado no painel como Plano B — 1 via resumida
 */
export function queueOrderForAgent(order: any, storeInfo: any): AgentPrintJob | null {
  if (!order || !order.id) return null;

  const orderIdStr = String(order.id);

  // Evita enfileirar novamente se este pedido já está pendente ou já foi impresso recentemente
  const existingPending = pendingJobs.find(j => j.orderId === orderIdStr && j.status === 'pending');
  if (existingPending) {
    return existingPending;
  }
  const alreadyPrinted = printedJobsHistory.find(j => j.orderId === orderIdStr && j.status === 'printed');
  if (alreadyPrinted) {
    return alreadyPrinted;
  }

  const printers = resolveAgentPrinters(storeInfo);
  const enabledCount = (printers.cliente.enabled ? 1 : 0) + (printers.balcao.enabled ? 1 : 0);

  if (enabledCount === 0) {
    console.log(`[Printer Agent] Nenhuma impressora ativa para pedido #${orderIdStr}. Pulando fila.`);
    return null;
  }

  try {
    const orderNumber = order?.id ? String(order.id).slice(-4).padStart(4, '0') : '0001';
    const customerName = String(order.customerName || 'Cliente').trim();
    const total = Number(order.total) || 0;
    const type = String(order.type || 'smartphone');
    const now = Date.now();
    const createdJobs: AgentPrintJob[] = [];

    // 1) Impressora CLIENTE -> APENAS 1 via (Via Cliente resumida)
    if (printers.cliente.enabled && printers.cliente.name.toUpperCase() !== 'DESATIVADA') {
      const clienteBase64 = buildOrderEscPosBuffer(order, storeInfo, 'cliente').toString('base64');
      const clienteJob: AgentPrintJob = {
        id: `job_cliente_${now}_${Math.random().toString(36).slice(2, 6)}_${orderIdStr}`,
        orderId: orderIdStr,
        orderNumber,
        customerName,
        total,
        type,
        escPosBase64: clienteBase64,
        targetMode: 'usb',
        targetRole: 'cliente',
        targetUsbPrinter: printers.cliente.name,
        allowFallback: enabledCount === 1 || printers.cliente.name.toUpperCase() === 'PADRAO_WINDOWS',
        targetLabel: printers.cliente.name === 'PADRAO_WINDOWS'
          ? 'Via Cliente (1 via) • Padrão Windows'
          : `Via Cliente (1 via) • ${printers.cliente.name}`,
        targetIp: '',
        targetPort: 0,
        createdAt: now,
        status: 'pending',
        attempts: 0
      };
      pendingJobs.push(clienteJob);
      createdJobs.push(clienteJob);
    }

    // 2) Impressora BALCAO -> APENAS 1 via (busca sempre pelo nome no Windows primeiro; usa IP configurado no painel como Plano B)
    if (printers.balcao.enabled && printers.balcao.name.toUpperCase() !== 'DESATIVADA') {
      const balcaoBase64 = buildOrderEscPosBuffer(order, storeInfo, 'balcao').toString('base64');
      const hasBackupIp = Boolean(printers.balcao.ip && printers.balcao.ip.toUpperCase() !== 'DESATIVADA');
      const balcaoJob: AgentPrintJob = {
        id: `job_balcao_${now}_${Math.random().toString(36).slice(2, 6)}_${orderIdStr}`,
        orderId: orderIdStr,
        orderNumber,
        customerName,
        total,
        type,
        escPosBase64: balcaoBase64,
        targetMode: hasBackupIp ? 'network' : 'usb',
        targetRole: 'balcao',
        targetUsbPrinter: printers.balcao.name,
        allowFallback: printers.balcao.name.toUpperCase() === 'PADRAO_WINDOWS',
        targetLabel: hasBackupIp
          ? `Via Balcão (1 via) • ${printers.balcao.name} (Nome Windows / IP ${printers.balcao.ip}:${printers.balcao.port})`
          : `Via Balcão (1 via) • ${printers.balcao.name}`,
        targetIp: hasBackupIp ? printers.balcao.ip : '',
        targetPort: hasBackupIp ? printers.balcao.port : 0,
        createdAt: now,
        status: 'pending',
        attempts: 0
      };
      pendingJobs.push(balcaoJob);
      createdJobs.push(balcaoJob);
    }

    console.log(
      `[Printer Agent] Pedido #${orderIdStr} enfileirado (1 via por impressora ativa): ` +
      createdJobs.map(j => j.targetLabel).join(' + ') +
      `. Total na fila: ${pendingJobs.length}`
    );
    return createdJobs[0] || null;
  } catch (err: any) {
    console.error(`[Printer Agent] Erro ao gerar buffer para pedido #${order?.id}:`, err);
    return null;
  }
}

export type AgentTestMode = 'active' | 'both' | 'cliente' | 'balcao' | 'usb' | 'network';

/**
 * Cria cupons de teste (1 via) para envio ao Agente Windows
 */
export function queueTestJobForAgent(
  storeInfo: any,
  mode: AgentTestMode = 'active'
): AgentPrintJob[] {
  const testCode = Date.now().toString().slice(-4);
  const sampleOrder = {
    id: `TEST-${testCode}`,
    customerName: 'TESTE IMPRESSORA',
    termPaymentSubCustomer: 'SETOR RECEPCAO',
    customerPhone: '(11) 99999-9999',
    type: 'smartphone',
    paymentMethod: 'Pagamento a Prazo',
    scheduledDate: new Date().toISOString().slice(0, 10),
    scheduledTime: '14:00 (Retirada às 14:40)',
    notes: 'Observacao de teste (sai na Via Cliente completa)',
    total: 32.50,
    createdAt: Date.now(),
    items: [
      { name: 'Coxinha de Frango (Pacote)', price: 12.50, quantity: 1, itemCode: '001', prepLabel: 'FRITO' },
      { name: 'Bolinha de Queijo (Pacote)', price: 8.00, quantity: 1, itemCode: '042', prepLabel: 'CRU CONGELADO' },
      { name: 'Kibe Recheado (Pacote)', price: 12.00, quantity: 1, itemCode: '105', prepLabel: 'CRU' }
    ]
  };

  const printers = resolveAgentPrinters(storeInfo);
  const now = Date.now();
  const created: AgentPrintJob[] = [];

  const sendCliente =
    mode === 'cliente' ||
    mode === 'usb' ||
    mode === 'both' ||
    (mode === 'active' && printers.cliente.enabled);

  const sendBalcao =
    mode === 'balcao' ||
    mode === 'network' ||
    mode === 'both' ||
    (mode === 'active' && printers.balcao.enabled);

  const onlyOneTarget = (sendCliente ? 1 : 0) + (sendBalcao ? 1 : 0) === 1;

  if (sendCliente) {
    const clienteBase64 = buildOrderEscPosBuffer(sampleOrder, storeInfo, 'cliente').toString('base64');
    const clienteJob: AgentPrintJob = {
      id: `test_cliente_${now}_${Math.random().toString(36).slice(2, 5)}`,
      orderId: sampleOrder.id,
      orderNumber: testCode,
      customerName: `${sampleOrder.customerName} [${printers.cliente.name}]`,
      total: sampleOrder.total,
      type: 'test_cliente',
      escPosBase64: clienteBase64,
      targetMode: 'usb',
      targetRole: 'cliente',
      targetUsbPrinter: printers.cliente.name,
      allowFallback: onlyOneTarget || printers.cliente.name.toUpperCase() === 'PADRAO_WINDOWS',
      targetLabel: printers.cliente.name === 'PADRAO_WINDOWS'
        ? 'Via Cliente (1 via) • Padrão Windows'
        : `Via Cliente (1 via) • ${printers.cliente.name}`,
      targetIp: '',
      targetPort: 0,
      createdAt: now,
      status: 'pending',
      attempts: 0
    };
    pendingJobs.push(clienteJob);
    created.push(clienteJob);
  }

  if (sendBalcao) {
    const balcaoBase64 = buildOrderEscPosBuffer(sampleOrder, storeInfo, 'balcao').toString('base64');
    const hasBackupIp = Boolean(printers.balcao.ip && printers.balcao.ip.toUpperCase() !== 'DESATIVADA');
    const balcaoJob: AgentPrintJob = {
      id: `test_balcao_${now}_${Math.random().toString(36).slice(2, 5)}`,
      orderId: sampleOrder.id,
      orderNumber: testCode,
      customerName: `${sampleOrder.customerName} [${printers.balcao.name}]`,
      total: sampleOrder.total,
      type: 'test_balcao',
      escPosBase64: balcaoBase64,
      targetMode: hasBackupIp || mode === 'network' ? 'network' : 'usb',
      targetRole: 'balcao',
      targetUsbPrinter: printers.balcao.name,
      allowFallback: printers.balcao.name.toUpperCase() === 'PADRAO_WINDOWS',
      targetLabel: hasBackupIp
        ? `Via Balcão (1 via) • ${printers.balcao.name} (Nome Windows / IP ${printers.balcao.ip}:${printers.balcao.port})`
        : `Via Balcão (1 via) • ${printers.balcao.name}`,
      targetIp: hasBackupIp ? printers.balcao.ip : '',
      targetPort: hasBackupIp ? printers.balcao.port : 0,
      createdAt: now,
      status: 'pending',
      attempts: 0
    };
    pendingJobs.push(balcaoJob);
    created.push(balcaoJob);
  }

  console.log(
    `[Printer Agent] Cupom de TESTE (${mode}) enfileirado: ` +
    created.map(j => `${j.targetLabel} (${j.id})`).join(' + ')
  );
  return created;
}

function escapePsSingleQuote(str: string): string {
  return String(str || '').replace(/'/g, "''");
}

/**
 * Gera o script PowerShell nativo v3.0 para Windows 10/11:
 * - Suporta 2 impressoras independentes por nome no Windows (CLIENTE e BALCAO), imprimindo 1 via em cada
 * - Permite instalar uma por vez: impressoras desativadas no painel não recebem trabalhos
 * - Imprime RAW ESC/POS direto no Spooler do Windows (winspool.drv) ou TCP/IP porta 9100
 * - Evita envio acidental para a impressora errada quando o nome específico (ex: BALCAO) não estiver instalado
 */
function buildPowerShellAgentScript(
  baseUrl: string,
  printers: ResolvedAgentPrinters
): string {
  const safeBaseUrl = escapePsSingleQuote(baseUrl);
  const safeCliente = escapePsSingleQuote(printers.cliente.name);
  const safeBalcao = escapePsSingleQuote(printers.balcao.name);
  const safeBalcaoIp = escapePsSingleQuote(printers.balcao.ip);
  const clienteEnabledPs = printers.cliente.enabled ? '$true' : '$false';
  const balcaoEnabledPs = printers.balcao.enabled ? '$true' : '$false';
  const balcaoModePs = escapePsSingleQuote(printers.balcao.mode);

  return `$ErrorActionPreference = 'Continue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
[Net.ServicePointManager]::Expect100Continue = $false
[Net.ServicePointManager]::DefaultConnectionLimit = 10
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
try { $Host.UI.RawUI.WindowTitle = 'BALBEC - Agente Automatico de Impressao (CLIENTE / BALCAO)' } catch {}

$serverUrl = '${safeBaseUrl}'
$clientePrinterName = '${safeCliente}'
$clienteEnabled = ${clienteEnabledPs}
$balcaoPrinterName = '${safeBalcao}'
$balcaoEnabled = ${balcaoEnabledPs}
$balcaoMode = '${balcaoModePs}'
$defaultNetworkIp = '${safeBalcaoIp}'
$defaultNetworkPort = ${printers.balcao.port}
$agentVersion = '3.4.0'
$maxConsecutiveErrors = 5
$autoRenewMinutes = 30
$httpHeaders = @{ 'Cache-Control' = 'no-cache' }

# Evita sockets TLS presos no Windows quando ha oscilacao de Wi-Fi/roteador
try {
  $sp = [Net.ServicePointManager]::FindServicePoint([Uri]$serverUrl)
  $sp.ConnectionLeaseTimeout = 30000
  $sp.MaxIdleTime = 15000
} catch {}

# Carrega driver nativo winspool.drv para envio RAW ESC/POS direto para impressoras USB/Windows
if (-not ('BalbecRawPrinter' -as [type])) {
  try {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public class BalbecRawPrinter {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class DOCINFOW {
        [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
        [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
        [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
    }

    [DllImport("winspool.Drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool OpenPrinter([MarshalAs(UnmanagedType.LPWStr)] string szPrinter, out IntPtr hPrinter, IntPtr pd);

    [DllImport("winspool.Drv", EntryPoint = "ClosePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool ClosePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool StartDocPrinter(IntPtr hPrinter, Int32 level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOW di);

    [DllImport("winspool.Drv", EntryPoint = "EndDocPrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool EndDocPrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "StartPagePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool StartPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "EndPagePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool EndPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "WritePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, Int32 dwCount, out Int32 dwWritten);

    public static string SendBytesToPrinter(string szPrinterName, byte[] bytes) {
        IntPtr hPrinter = IntPtr.Zero;
        DOCINFOW di = new DOCINFOW();
        di.pDocName = "Balbec Pedido";
        di.pDataType = "RAW";

        if (!OpenPrinter(szPrinterName, out hPrinter, IntPtr.Zero)) {
            return "OpenPrinter falhou (codigo " + Marshal.GetLastWin32Error() + ") para: " + szPrinterName;
        }
        try {
            if (!StartDocPrinter(hPrinter, 1, di)) {
                return "StartDocPrinter falhou (codigo " + Marshal.GetLastWin32Error() + ")";
            }
            try {
                if (!StartPagePrinter(hPrinter)) {
                    return "StartPagePrinter falhou (codigo " + Marshal.GetLastWin32Error() + ")";
                }
                try {
                    IntPtr pUnmanagedBytes = Marshal.AllocCoTaskMem(bytes.Length);
                    try {
                        Marshal.Copy(bytes, 0, pUnmanagedBytes, bytes.Length);
                        Int32 dwWritten = 0;
                        if (!WritePrinter(hPrinter, pUnmanagedBytes, bytes.Length, out dwWritten)) {
                            return "WritePrinter falhou (codigo " + Marshal.GetLastWin32Error() + ")";
                        }
                    } finally {
                        Marshal.FreeCoTaskMem(pUnmanagedBytes);
                    }
                } finally {
                    EndPagePrinter(hPrinter);
                }
            } finally {
                EndDocPrinter(hPrinter);
            }
        } finally {
            ClosePrinter(hPrinter);
        }
        return "OK";
    }
}
"@
  } catch {
    Write-Host ('  [AVISO] Driver RAW winspool.drv: ' + $_.Exception.Message) -ForegroundColor DarkYellow
  }
}

function Normalize-PrinterKey {
  param([string]$text)
  if (-not $text) { return '' }
  $norm = $text.Normalize([System.Text.NormalizationForm]::FormD)
  $sb = New-Object System.Text.StringBuilder
  foreach ($ch in $norm.ToCharArray()) {
    if ([System.Globalization.CharUnicodeInfo]::GetUnicodeCategory($ch) -ne [System.Globalization.UnicodeCategory]::NonSpacingMark) {
      [void]$sb.Append($ch)
    }
  }
  return $sb.ToString().Trim().ToUpperInvariant()
}

function Get-WindowsPrintersList {
  try {
    $printers = @(Get-CimInstance -ClassName Win32_Printer -ErrorAction Stop)
    return $printers
  } catch {
    try {
      return @(Get-WmiObject -Class Win32_Printer -ErrorAction Stop)
    } catch {
      return @()
    }
  }
}

function Resolve-UsbPrinterName {
  param(
    [string]$requestedName,
    [bool]$allowFallback = $false
  )
  $printers = Get-WindowsPrintersList
  if (-not $printers -or $printers.Count -eq 0) {
    return @{ found = $false; name = $null; fallback = $false }
  }

  $cleanReq = if ($requestedName) { $requestedName.Trim() } else { '' }
  $reqKey = Normalize-PrinterKey $cleanReq

  if ($cleanReq -and $reqKey -ne 'PADRAO_WINDOWS') {
    $exact = $printers | Where-Object { (Normalize-PrinterKey $_.Name) -eq $reqKey } | Select-Object -First 1
    if ($exact) { return @{ found = $true; name = $exact.Name; fallback = $false } }

    $partial = $printers | Where-Object { (Normalize-PrinterKey $_.Name) -like "*$reqKey*" } | Select-Object -First 1
    if ($partial) { return @{ found = $true; name = $partial.Name; fallback = $false } }

    if (-not $allowFallback) {
      return @{ found = $false; name = $null; fallback = $false }
    }
  }

  $defaultPrt = $printers | Where-Object { $_.Default -eq $true -and $_.Name -notmatch 'PDF|XPS|OneNote|Fax' } | Select-Object -First 1
  if ($defaultPrt) { return @{ found = $true; name = $defaultPrt.Name; fallback = ($reqKey -ne 'PADRAO_WINDOWS') } }

  $physical = $printers | Where-Object { $_.Name -notmatch 'PDF|XPS|OneNote|Fax' } | Select-Object -First 1
  if ($physical) { return @{ found = $true; name = $physical.Name; fallback = ($reqKey -ne 'PADRAO_WINDOWS') } }

  if ($reqKey -eq 'PADRAO_WINDOWS') {
    $anyDefault = $printers | Where-Object { $_.Default -eq $true } | Select-Object -First 1
    if ($anyDefault) { return @{ found = $true; name = $anyDefault.Name; fallback = $false } }
    return @{ found = $true; name = $printers[0].Name; fallback = $false }
  }

  return @{ found = $false; name = $null; fallback = $false }
}

function Send-RawUsb {
  param(
    [string]$requestedPrinter,
    [byte[]]$bytes,
    [bool]$allowFallback = $false
  )
  $resolved = Resolve-UsbPrinterName -requestedName $requestedPrinter -allowFallback $allowFallback
  if (-not $resolved.found -or -not $resolved.name) {
    return @{ ok = $false; printer = $requestedPrinter; fallback = $false; error = ('Impressora "' + $requestedPrinter + '" nao encontrada no Windows.') }
  }
  try {
    $result = [BalbecRawPrinter]::SendBytesToPrinter($resolved.name, $bytes)
    if ($result -eq 'OK') {
      return @{ ok = $true; printer = $resolved.name; fallback = [bool]$resolved.fallback; error = '' }
    }
    return @{ ok = $false; printer = $resolved.name; fallback = [bool]$resolved.fallback; error = $result }
  } catch {
    return @{ ok = $false; printer = $resolved.name; fallback = [bool]$resolved.fallback; error = $_.Exception.Message }
  }
}

function Send-RawNetwork {
  param([string]$ip, [int]$port, [byte[]]$bytes)
  $client = $null
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $asyncResult = $client.BeginConnect($ip, $port, $null, $null)
    $connected = $asyncResult.AsyncWaitHandle.WaitOne(2500, $false)
    if (-not $connected) {
      try { $client.Close() } catch {}
      return @{ ok = $false; error = ('Timeout ao conectar em ' + $ip + ':' + $port) }
    }
    $client.EndConnect($asyncResult)
    $client.SendTimeout = 3000
    $stream = $client.GetStream()
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Flush()
    $stream.Close()
    $client.Close()
    return @{ ok = $true; error = '' }
  } catch {
    try { if ($client) { $client.Close() } } catch {}
    return @{ ok = $false; error = $_.Exception.Message }
  }
}

Clear-Host
Write-Host '==============================================================================' -ForegroundColor Yellow
Write-Host '    BALBEC - AGENTE DE IMPRESSAO POR NOME NO WINDOWS (CLIENTE / BALCAO) v3.4  ' -ForegroundColor Yellow
Write-Host '==============================================================================' -ForegroundColor Yellow
Write-Host ''
$cStatus = if ($clienteEnabled) { ' [ATIVA]' } else { ' [DESATIVADA]' }
$cColor = if ($clienteEnabled) { 'Green' } else { 'DarkGray' }
$bStatus = if ($balcaoEnabled) { ' [ATIVA]' } else { ' [DESATIVADA]' }
$bColor = if ($balcaoEnabled) { 'Green' } else { 'DarkGray' }
$balcaoTargetText = if ($defaultNetworkIp) { $balcaoPrinterName + ' (Nome Windows | Plano B IP: ' + $defaultNetworkIp + ':' + $defaultNetworkPort + ')' } else { $balcaoPrinterName + ' (Nome Windows)' }
Write-Host ('  Servidor em Nuvem          : ' + $serverUrl) -ForegroundColor Cyan
Write-Host ('  Impressora 1 (Via Cliente) : ' + $clientePrinterName + ' (Nome Windows - USB ou Rede)' + $cStatus) -ForegroundColor $cColor
Write-Host ('  Impressora 2 (Via Balcao)  : ' + $balcaoTargetText + $bStatus) -ForegroundColor $bColor
Write-Host ''

$initialPrinters = Get-WindowsPrintersList
$printerNames = @($initialPrinters | ForEach-Object { $_.Name } | Where-Object { $_ })
$detectedCliente = Resolve-UsbPrinterName -requestedName $clientePrinterName -allowFallback $true
$detectedBalcao = Resolve-UsbPrinterName -requestedName $balcaoPrinterName -allowFallback $false

Write-Host '  Impressoras instaladas neste Windows:' -ForegroundColor White
if ($printerNames.Count -gt 0) {
  foreach ($p in $initialPrinters) {
    $tags = @()
    if ($detectedCliente.found -and $p.Name -eq $detectedCliente.name -and -not $detectedCliente.fallback) { $tags += '[CLIENTE]' }
    if ($detectedBalcao.found -and $p.Name -eq $detectedBalcao.name) { $tags += '[BALCAO]' }
    if ($p.Default) { $tags += '[PADRAO WINDOWS]' }
    $marker = if ($tags.Count -gt 0) { ' ' + ($tags -join ' ') } else { '' }
    $color = if ($marker -match 'CLIENTE|BALCAO') { 'Green' } elseif ($p.Default) { 'Cyan' } else { 'Gray' }
    Write-Host ('    - ' + $p.Name + ' (' + $p.PortName + ')' + $marker) -ForegroundColor $color
  }
} else {
  Write-Host '    (Nenhuma impressora instalada detectada)' -ForegroundColor Red
}

Write-Host ''
Write-Host '  [+] Auto-renovacao ativa: reinicia sozinho apos 5 falhas de rede ou a cada 30 min.' -ForegroundColor Cyan
Write-Host '  [+] Deixe esta janela aberta (pode minimizar).' -ForegroundColor White
Write-Host '  [+] Cada pedido sai em 1 via apenas nas impressoras ATIVAS no painel!' -ForegroundColor White
Write-Host '==============================================================================' -ForegroundColor Yellow
Write-Host ''

$printedJobs = @{}
$errCount = 0
$lastPrinterScan = Get-Date
$sessionStartedAt = Get-Date

while ($true) {
  # Renovacao preventiva periodica (a cada 30 min) para limpar sockets e atualizar configuracoes do painel
  if (((Get-Date) - $sessionStartedAt).TotalMinutes -ge $autoRenewMinutes) {
    $stamp = Get-Date -Format 'HH:mm:ss'
    Write-Host ('[' + $stamp + '] [RENOVACAO AUTOMATICA] Reiniciando agente para renovar a conexao de rede (ciclo de ' + $autoRenewMinutes + ' min)...') -ForegroundColor Cyan
    break
  }

  try {
    # Atualiza lista de impressoras do Windows a cada 30 segundos (facilita instalar a 2a impressora sem reiniciar)
    if (((Get-Date) - $lastPrinterScan).TotalSeconds -ge 30) {
      $freshPrinters = Get-WindowsPrintersList
      $printerNames = @($freshPrinters | ForEach-Object { $_.Name } | Where-Object { $_ })
      $detectedCliente = Resolve-UsbPrinterName -requestedName $clientePrinterName -allowFallback $true
      $lastPrinterScan = Get-Date
    }

    # 1) Heartbeat com a lista real de impressoras do Windows
    $hbUrl = $serverUrl + '/api/printer-agent/heartbeat'
    $hbPayload = @{
      hostname = $env:COMPUTERNAME
      version = $agentVersion
      printerIp = $balcaoTargetText
      usbPrinter = if ($detectedCliente.found -and $detectedCliente.name) { $detectedCliente.name } else { $clientePrinterName }
      networkPrinter = $balcaoTargetText
      installedPrinters = @($printerNames)
    } | ConvertTo-Json -Depth 4
    $hbBytes = [System.Text.Encoding]::UTF8.GetBytes($hbPayload)
    Invoke-RestMethod -Uri $hbUrl -Method Post -Body $hbBytes -Headers $httpHeaders -ContentType 'application/json; charset=utf-8' -TimeoutSec 5 -ErrorAction SilentlyContinue | Out-Null

    # 2) Busca novos pedidos na fila
    $jobsUrl = $serverUrl + '/api/printer-agent/jobs'
    $response = Invoke-RestMethod -Uri $jobsUrl -Method Get -Headers $httpHeaders -TimeoutSec 6 -ErrorAction Stop

    if ($response.success) {
      if ($errCount -gt 0) {
        $stampOk = Get-Date -Format 'HH:mm:ss'
        Write-Host ('[' + $stampOk + '] [CONEXAO RESTABELECIDA] Comunicacao com o servidor normalizada!') -ForegroundColor Green
      }
      $errCount = 0

      # Sincroniza configuracoes do Painel de Controle em tempo real (IP, porta e nomes das impressoras)
      if ($response.config) {
        if ($response.config.clientePrinterName) { $clientePrinterName = [string]$response.config.clientePrinterName }
        if ($response.config.balcaoPrinterName) { $balcaoPrinterName = [string]$response.config.balcaoPrinterName }
        if ($response.config.networkIp) { $defaultNetworkIp = [string]$response.config.networkIp }
        if ($response.config.networkPort -and [int]$response.config.networkPort -gt 0) { $defaultNetworkPort = [int]$response.config.networkPort }
        $balcaoTargetText = if ($defaultNetworkIp) { $balcaoPrinterName + ' (Nome Windows - Plano B IP ' + $defaultNetworkIp + ':' + $defaultNetworkPort + ')' } else { $balcaoPrinterName + ' (Nome Windows)' }
      }

      $jobs = @($response.jobs)

      if ($jobs -and $jobs.Count -gt 0) {
        foreach ($job in $jobs) {
          if ($job -and $job.id -and -not $printedJobs.ContainsKey($job.id)) {
            $mode = if ($job.targetMode) { $job.targetMode } else { 'usb' }
            $stamp = Get-Date -Format 'HH:mm:ss'
            Write-Host ('[' + $stamp + '] PEDIDO #' + $job.orderNumber + ' (' + $job.customerName + ') -> ' + $job.targetLabel) -ForegroundColor Yellow

            $bytes = [System.Convert]::FromBase64String($job.escPosBase64)
            $printSuccess = $false
            $printError = ''

            # REGRA v3.2: SEMPRE busca primeiro pelo NOME da impressora no Windows (funciona em USB, Rede TCP/IP, Wi-Fi ou Compartilhada).
            # Se o nome configurado nao existir no Windows (ou falhar) e houver IP configurado no painel, usa o IP automaticamente como Plano B.
            $winNameReq = if ($job.targetUsbPrinter) { [string]$job.targetUsbPrinter } elseif ($job.targetRole -eq 'balcao') { $balcaoPrinterName } else { $clientePrinterName }
            $jobFallback = if ($null -ne $job.allowFallback) { [bool]$job.allowFallback } else { $false }
            $destIp = if ($job.targetIp -and [string]$job.targetIp -ne '') { [string]$job.targetIp } elseif ($mode -eq 'network' -or $job.targetRole -eq 'balcao') { $defaultNetworkIp } else { '' }
            $destPort = if ($job.targetPort -and [int]$job.targetPort -gt 0) { [int]$job.targetPort } else { $defaultNetworkPort }

            $winCheck = Resolve-UsbPrinterName -requestedName $winNameReq -allowFallback $jobFallback
            if ($winCheck.found -and $winCheck.name) {
              $resWin = Send-RawUsb -requestedPrinter $winCheck.name -bytes $bytes -allowFallback $false
              $printSuccess = [bool]$resWin.ok
              $printError = [string]$resWin.error
              if ($printSuccess) {
                if ($winCheck.fallback) {
                  Write-Host ('    [OK WINDOWS - PADRAO] Impressora "' + $winNameReq + '" nao encontrada; impresso na padrao "' + $resWin.printer + '"!') -ForegroundColor Cyan
                } else {
                  Write-Host ('    [OK WINDOWS] Impresso (1 via) com sucesso em "' + $resWin.printer + '"!') -ForegroundColor Green
                }
              } else {
                Write-Host ('    [AVISO WINDOWS] Falha na fila "' + $winCheck.name + '": ' + $printError) -ForegroundColor DarkYellow
              }
            } else {
              $printError = 'Impressora "' + $winNameReq + '" nao encontrada por nome no Windows.'
            }

            # Plano B automatico: se nao encontrou por nome no Windows (ou falhou) e existe IP configurado no painel
            if (-not $printSuccess -and $destIp -and $destIp.Trim().Length -gt 0) {
              $resNet = Send-RawNetwork -ip $destIp.Trim() -port $destPort -bytes $bytes
              if ($resNet.ok) {
                $printSuccess = $true
                $printError = ''
                Write-Host ('    [OK REDE IP - PLANO B] Nome "' + $winNameReq + '" indisponivel no Windows; impresso via IP ' + $destIp.Trim() + ':' + $destPort + '!') -ForegroundColor Green
              } else {
                $printError = $printError + ' | Plano B IP(' + $destIp.Trim() + ':' + $destPort + '): ' + $resNet.error
                Write-Host ('    [FALHA IMPRESSAO] ' + $printError) -ForegroundColor Red
              }
            } elseif (-not $printSuccess) {
              Write-Host ('    [FALHA IMPRESSAO] ' + $printError) -ForegroundColor Red
            }

            # 3) Confirma impressao (ACK) ao servidor
            $ackUrl = $serverUrl + '/api/printer-agent/ack'
            $ackPayload = @{
              jobId = $job.id
              orderId = $job.orderId
              success = $printSuccess
              error = $printError
            } | ConvertTo-Json -Depth 3
            $ackBytes = [System.Text.Encoding]::UTF8.GetBytes($ackPayload)
            Invoke-RestMethod -Uri $ackUrl -Method Post -Body $ackBytes -Headers $httpHeaders -ContentType 'application/json; charset=utf-8' -TimeoutSec 5 -ErrorAction SilentlyContinue | Out-Null

            if ($printSuccess) {
              $printedJobs[$job.id] = $true
              if ($printedJobs.Count -gt 500) {
                $printedJobs.Clear()
              }
            }
          }
        }
      }
    }
  } catch {
    $errCount++
    $stamp = Get-Date -Format 'HH:mm:ss'
    Write-Host ('[' + $stamp + '] Conexao instavel (' + $errCount + '/' + $maxConsecutiveErrors + ') - tentando novamente em 3s... ' + $_.Exception.Message) -ForegroundColor DarkYellow

    # Apos 5 falhas seguidas, limpa cache DNS/socket e encerra este ciclo para o .bat reiniciar limpo e renovar a conexao
    if ($errCount -ge $maxConsecutiveErrors) {
      Write-Host ('[' + $stamp + '] [AUTO-REINICIO] ' + $maxConsecutiveErrors + ' falhas seguidas de rede. Renovando conexao automaticamente...') -ForegroundColor Cyan
      try { Clear-DnsClientCache -ErrorAction SilentlyContinue } catch {}
      try {
        $spReset = [Net.ServicePointManager]::FindServicePoint([Uri]$serverUrl)
        $spReset.ConnectionLeaseTimeout = 0
        $spReset.CloseConnectionGroup('') | Out-Null
      } catch {}
      Start-Sleep -Seconds 2
      break
    }

    Start-Sleep -Seconds 3
    continue
  }

  Start-Sleep -Seconds 2
}
`;
}

function findUnprintedRecoverableOrders(ordersList: any[], storeInfo: any): any[] {
  if (!Array.isArray(ordersList) || ordersList.length === 0) return [];
  if (storeInfo?.autoPrintOrdersOnCaixa === false) return [];

  const now = Date.now();
  const candidates: any[] = [];

  for (const order of ordersList) {
    if (!order || !order.id) continue;
    const orderIdStr = String(order.id).trim();
    if (!orderIdStr || orderIdStr.startsWith('TEST-')) continue;

    // Já foi impresso no banco de dados
    if (order.isPrinted || order.printedAt || (order as any).autoPrinted90Min) continue;

    // Ignora pedidos cancelados
    const statusLower = String(order.status || '').toLowerCase();
    if (statusLower === 'cancelled' || statusLower === 'canceled') continue;

    // Apenas pedidos criados nas últimas 24 horas (evita reimprimir pedidos antigos de dias/semanas atrás)
    const createdAt = Number(order.createdAt) || 0;
    if (createdAt <= 0 || (now - createdAt) > UNPRINTED_RECOVERY_WINDOW_MS) continue;

    // Já está na fila, no histórico ou já foi finalizado nesta execução
    if (recoveredHandledOrderIds.has(orderIdStr)) continue;
    if (pendingJobs.some(j => j.orderId === orderIdStr)) continue;
    if (printedJobsHistory.some(j => j.orderId === orderIdStr)) continue;

    candidates.push(order);
  }

  // Ordena do mais antigo para o mais recente para imprimir na ordem em que os clientes pediram
  candidates.sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0));
  return candidates.slice(0, 50);
}

function recoverUnprintedOrdersFromDb(ordersList: any[], storeInfo: any): number {
  const toRecover = findUnprintedRecoverableOrders(ordersList, storeInfo);
  if (toRecover.length === 0) return 0;

  let recoveredCount = 0;
  for (const order of toRecover) {
    const queued = queueOrderForAgent(order, storeInfo);
    if (queued) {
      recoveredCount += 1;
    }
  }

  if (recoveredCount > 0) {
    console.log(`[Printer Agent Recovery] ${recoveredCount} pedido(s) não impresso(s) recuperado(s) do banco de dados para impressão automática!`);
  }
  return recoveredCount;
}

export function setupPrinterAgentRoutes(
  app: Express,
  getStoreInfo: () => any,
  onOrderPrinted?: (orderId: string) => void,
  getOrders?: () => any[]
) {
  // 1. Heartbeat do Agente Windows (enviado a cada ~2s)
  app.post('/api/printer-agent/heartbeat', (req: Request, res: Response) => {
    const {
      hostname,
      ip,
      version,
      printerIp,
      usbPrinter,
      networkPrinter,
      installedPrinters
    } = req.body || {};

    const cleanPrinters = Array.isArray(installedPrinters)
      ? installedPrinters.map((p: any) => String(p || '').trim()).filter(Boolean)
      : agentStatus.installedPrinters;

    agentStatus = {
      isOnline: true,
      lastSeen: Date.now(),
      hostname: String(hostname || agentStatus.hostname || 'Windows-Caixa'),
      ip: String(ip || req.ip || ''),
      version: String(version || '3.4.0'),
      targetPrinter: String(printerIp || networkPrinter || agentStatus.targetPrinter || 'CLIENTE'),
      usbPrinter: String(usbPrinter || agentStatus.usbPrinter || 'CLIENTE'),
      networkPrinter: String(networkPrinter || printerIp || agentStatus.networkPrinter || 'BALCAO (192.168.0.171:9100)'),
      installedPrinters: cleanPrinters
    };

    res.json({
      success: true,
      pendingJobsCount: pendingJobs.filter(j => j.status === 'pending').length,
      serverTime: Date.now()
    });
  });

  // 2. Status atual do Agente (usado pelo painel Admin da loja)
  app.get('/api/printer-agent/status', (req: Request, res: Response) => {
    const now = Date.now();
    const isOnline = agentStatus.lastSeen > 0 && (now - agentStatus.lastSeen) < 25000;
    const storeInfo = getStoreInfo?.() || {};
    const printers = resolveAgentPrinters(storeInfo);
    const dbWaitingCount = getOrders
      ? findUnprintedRecoverableOrders(getOrders(), storeInfo).length
      : 0;

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({
      isOnline,
      lastSeen: agentStatus.lastSeen,
      secondsAgo: agentStatus.lastSeen > 0 ? Math.round((now - agentStatus.lastSeen) / 1000) : null,
      hostname: agentStatus.hostname || 'Não conectado',
      version: agentStatus.version,
      pendingCount: pendingJobs.filter(j => j.status === 'pending').length + dbWaitingCount,
      totalPrinted: totalPrintedByAgent,
      configuredPrinter: printers.cliente.name,
      configuredUsbPrinter: printers.cliente.name,
      configuredNetworkPrinter: `${printers.balcao.ip}:${printers.balcao.port}`,
      clientePrinterEnabled: printers.cliente.enabled,
      clientePrinterName: printers.cliente.name,
      balcaoPrinterEnabled: printers.balcao.enabled,
      balcaoPrinterName: printers.balcao.name,
      balcaoPrinterMode: printers.balcao.mode,
      activeUsbPrinter: agentStatus.usbPrinter,
      installedPrinters: agentStatus.installedPrinters || [],
      recentJobs: printedJobsHistory.slice(-8).map(j => ({
        id: j.id,
        orderId: j.orderId,
        orderNumber: j.orderNumber,
        customerName: j.customerName,
        targetMode: j.targetMode,
        targetRole: j.targetRole,
        targetLabel: j.targetLabel,
        status: j.status,
        error: j.error,
        printedAt: j.printedAt || j.createdAt
      }))
    });
  });

  // 3. Fila de Pedidos Pendentes para o Agente Buscar (Poll a cada 2s)
  app.get('/api/printer-agent/jobs', (req: Request, res: Response) => {
    agentStatus.isOnline = true;
    agentStatus.lastSeen = Date.now();

    const storeInfo = getStoreInfo?.() || {};
    const printers = resolveAgentPrinters(storeInfo);

    // Recupera automaticamente do banco qualquer pedido das últimas 24h que ainda não foi impresso
    // (garante impressão mesmo se o PC ficou desligado e o servidor reiniciou nesse meio tempo)
    if (getOrders) {
      recoverUnprintedOrdersFromDb(getOrders(), storeInfo);
    }

    const jobsToReturn = pendingJobs.filter(j => j.status === 'pending');
    jobsToReturn.forEach(j => {
      j.attempts += 1;
    });

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({
      success: true,
      count: jobsToReturn.length,
      jobs: jobsToReturn,
      config: {
        clienteEnabled: printers.cliente.enabled,
        clientePrinterName: printers.cliente.name,
        balcaoEnabled: printers.balcao.enabled,
        balcaoPrinterName: printers.balcao.name,
        networkIp: printers.balcao.ip,
        networkPort: printers.balcao.port
      }
    });
  });

  // 4. Confirmação de Impressão (ACK) enviada pelo Agente após imprimir cada impressora
  app.post('/api/printer-agent/ack', (req: Request, res: Response) => {
    const { jobId, orderId, success, error } = req.body || {};

    const jobIndex = pendingJobs.findIndex(j =>
      jobId ? j.id === jobId : (orderId && j.orderId === orderId)
    );

    if (jobIndex >= 0) {
      const job = pendingJobs[jobIndex];
      if (success) {
        job.status = 'printed';
        job.printedAt = Date.now();
        job.error = undefined;
        totalPrintedByAgent += 1;
        printedJobsHistory.push(job);
        if (printedJobsHistory.length > 60) {
          printedJobsHistory.shift();
        }
        pendingJobs.splice(jobIndex, 1);
        console.log(`[Printer Agent ACK] Pedido #${job.orderId} impresso com sucesso em ${job.targetLabel}!`);

        const hasMorePendingForOrder = pendingJobs.some(
          j => j.orderId === job.orderId && j.status === 'pending'
        );
        if (!hasMorePendingForOrder) {
          recoveredHandledOrderIds.add(job.orderId);
          if (recoveredHandledOrderIds.size > 1000) {
            const firstKey = recoveredHandledOrderIds.values().next().value;
            if (firstKey) recoveredHandledOrderIds.delete(firstKey);
          }
          try {
            if (job.orderId && !String(job.orderId).startsWith('TEST-')) {
              onOrderPrinted?.(String(job.orderId));
            }
          } catch (cbErr) {
            console.warn('[Printer Agent ACK] Erro ao marcar pedido como impresso:', cbErr);
          }
        }
      } else {
        job.error = String(error || 'Erro desconhecido');
        const maxAttempts = job.targetMode === 'network' ? 2 : 5;
        console.warn(`[Printer Agent ACK] Falha (tentativa ${job.attempts}/${maxAttempts}) em ${job.targetLabel} para #${job.orderId}: ${job.error}`);
        if (job.attempts >= maxAttempts) {
          job.status = 'failed';
          job.printedAt = Date.now();
          printedJobsHistory.push(job);
          if (printedJobsHistory.length > 60) {
            printedJobsHistory.shift();
          }
          pendingJobs.splice(jobIndex, 1);

          const hasMorePendingForOrder = pendingJobs.some(
            j => j.orderId === job.orderId && j.status === 'pending'
          );
          if (!hasMorePendingForOrder) {
            recoveredHandledOrderIds.add(job.orderId);
            const anySucceeded = printedJobsHistory.some(
              j => j.orderId === job.orderId && j.status === 'printed'
            );
            if (anySucceeded && job.orderId && !String(job.orderId).startsWith('TEST-')) {
              try {
                onOrderPrinted?.(String(job.orderId));
              } catch (cbErr) {
                console.warn('[Printer Agent ACK] Erro ao marcar pedido como impresso:', cbErr);
              }
            }
          }
        } else {
          job.status = 'pending';
        }
      }
      return res.json({ success: true, message: 'Status do job atualizado' });
    }

    res.json({ success: true, message: 'Job não encontrado ou já processado' });
  });

  // 5. Disparar teste manual direto para o Agente Windows (Ativas, só CLIENTE, só BALCAO ou Ambas)
  app.post('/api/printer-agent/test-job', (req: Request, res: Response) => {
    const storeInfo = getStoreInfo?.() || {};
    const rawMode = String(req.body?.mode || 'active').toLowerCase();
    const validModes: AgentTestMode[] = ['active', 'both', 'cliente', 'balcao', 'usb', 'network'];
    const mode: AgentTestMode = validModes.includes(rawMode as AgentTestMode)
      ? (rawMode as AgentTestMode)
      : 'active';

    const jobs = queueTestJobForAgent(storeInfo, mode);
    if (jobs.length === 0) {
      return res.json({
        success: false,
        message: 'Nenhuma impressora está ativada no painel. Ative pelo menos uma impressora para testar.'
      });
    }

    const labelSummary = jobs.map(j => j.targetLabel).join(' + ');
    res.json({
      success: true,
      message: `Cupom de teste (1 via) enfileirado para: ${labelSummary}!`,
      jobId: jobs[0]?.id,
      jobIds: jobs.map(j => j.id)
    });
  });

  // 6. Script PowerShell direto para rodar sem bloqueio do Controle Inteligente do Windows 11
  app.get('/api/printer-agent/script.ps1', (req: Request, res: Response) => {
    const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
    const protocol = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
    const baseUrl = `${protocol}://${host}`;
    const storeInfo = getStoreInfo?.() || {};
    const printers = resolveAgentPrinters(storeInfo);

    const psScript = buildPowerShellAgentScript(baseUrl, printers);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.send(psScript);
  });

  // 7. Download do Arquivo em Lote (.BAT) v3.4 autocontido (sem irm|iex, sem Unblock-File, sem Bypass — evita falso positivo no Windows Defender)
  app.get('/api/printer-agent/download/bat', (req: Request, res: Response) => {
    const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
    const protocol = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
    const baseUrl = `${protocol}://${host}`;
    const storeInfo = getStoreInfo?.() || {};
    const printers = resolveAgentPrinters(storeInfo);
    const sanitizeBatEcho = (val: string) =>
      String(val || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[|&<>^%!]/g, '-')
        .replace(/[^\x20-\x7E]/g, ' ')
        .trim();

    const safeBaseUrlEcho = sanitizeBatEcho(baseUrl);
    const safeClienteEcho = sanitizeBatEcho(printers.cliente.name);
    const safeBalcaoNameEcho = sanitizeBatEcho(printers.balcao.name);
    const safeBalcaoIpEcho = sanitizeBatEcho(printers.balcao.ip);
    const balcaoLabel = safeBalcaoIpEcho
      ? `${safeBalcaoNameEcho} (Nome Windows - Plano B IP ${safeBalcaoIpEcho}:${printers.balcao.port})`
      : `${safeBalcaoNameEcho} (Nome Windows)`;

    const embeddedPsScript = buildPowerShellAgentScript(baseUrl, printers).replace(/\r?\n/g, '\r\n');

    const batHeaderLines = [
      '@echo off',
      'chcp 65001 >nul',
      'set "BAT_SRC=%~f0"',
      'set "AGENT_DIR=%LOCALAPPDATA%\\BalbecAgente"',
      'if not exist "%AGENT_DIR%" mkdir "%AGENT_DIR%"',
      'set "PS_FILE=%AGENT_DIR%\\balbec-agente.ps1"',
      'title BALBEC - Agente Automatico de Impressao (CLIENTE / BALCAO)',
      'cls',
      'color 0E',
      '',
      'echo ==============================================================================',
      'echo      BALBEC - AGENTE AUTOMATICO POR NOME NO WINDOWS (USB OU REDE) v3.4',
      'echo ==============================================================================',
      'echo.',
      `echo  Servidor em Nuvem          : ${safeBaseUrlEcho}`,
      `echo  Impressora 1 (Via Cliente) : ${safeClienteEcho} (USB ou Rede) [${printers.cliente.enabled ? 'ATIVA' : 'DESATIVADA'}]`,
      `echo  Impressora 2 (Via Balcao)  : ${balcaoLabel} [${printers.balcao.enabled ? 'ATIVA' : 'DESATIVADA'}]`,
      'echo.',
      'echo  [+] Preparando modulo local de impressao...',
      'echo.',
      '',
      'powershell -NoProfile -Command "$l = Get-Content -LiteralPath $env:BAT_SRC -Encoding UTF8; $i = [Array]::IndexOf($l, \'###BALBEC_PS_BEGIN###\'); if ($i -ge 0) { Set-Content -LiteralPath $env:PS_FILE -Value $l[($i+1)..($l.Count-1)] -Encoding UTF8 }"',
      '',
      'if not exist "%PS_FILE%" (',
      '  echo [ERRO] Nao foi possivel iniciar o modulo de impressao em "%PS_FILE%".',
      '  pause',
      '  exit /b 1',
      ')',
      '',
      ':AGENT_LOOP',
      'powershell -NoProfile -ExecutionPolicy RemoteSigned -File "%PS_FILE%"',
      '',
      'echo.',
      'echo [AUTO-RENOVACAO] Renovando conexao e reiniciando Agente BALBEC em 3 segundos...',
      'timeout /t 3 /nobreak >nul',
      'cls',
      'goto AGENT_LOOP',
      '',
      'exit /b 0',
      '###BALBEC_PS_BEGIN###'
    ];

    const batScript = `${batHeaderLines.join('\r\n')}\r\n${embeddedPsScript}\r\n`;

    res.setHeader('Content-Type', 'application/x-bat; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Content-Disposition', 'attachment; filename="Iniciar-Agente-Balbec.bat"');
    res.send(batScript);
  });
}
