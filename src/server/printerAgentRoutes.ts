import { Express, Request, Response } from 'express';
import { buildOrderEscPosBuffer } from './printerRoutes';

export type AgentTargetMode = 'usb' | 'network';

export interface AgentPrintJob {
  id: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  total: number;
  type: string;
  escPosBase64: string;
  targetMode: AgentTargetMode;
  targetLabel: string;
  targetUsbPrinter?: string;
  targetIp: string;
  targetPort: number;
  createdAt: number;
  status: 'pending' | 'printed' | 'failed';
  attempts: number;
  error?: string;
  printedAt?: number;
}

// Fila em memória dos pedidos pendentes para o Agente Windows
let pendingJobs: AgentPrintJob[] = [];
let printedJobsHistory: AgentPrintJob[] = [];
let totalPrintedByAgent = 0;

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
  version: '2.0.0',
  targetPrinter: 'USB + Rede 192.168.0.171:9100',
  usbPrinter: 'PADRAO_WINDOWS',
  networkPrinter: '192.168.0.171:9100',
  installedPrinters: []
};

function resolveConfiguredUsbPrinter(storeInfo: any): string {
  const raw = String(storeInfo?.caixaPrinterName || '').trim();
  if (!raw || /\(Rede|\b192\.168\.|\b10\.|\b172\./i.test(raw)) {
    return 'PADRAO_WINDOWS';
  }
  return raw;
}

function resolveConfiguredNetworkPrinter(storeInfo: any): { ip: string; port: number } {
  const rawIp = String(storeInfo?.networkPrinterIp || '').trim();
  const ip = (!rawIp || rawIp === '192.168.1.200' || rawIp === '192.168.0.90') ? '192.168.0.171' : rawIp;
  const port = Number(storeInfo?.networkPrinterPort) || 9100;
  return { ip, port };
}

/**
 * Enfileira um pedido para impressão automática simultânea em DUAS impressoras pelo Agente Windows:
 * 1) Impressora USB conectada localmente ao computador do Caixa (Spooler RAW Windows)
 * 2) Impressora de Rede com IP fixo (TCP/IP porta 9100)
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

  const usbPrinterName = resolveConfiguredUsbPrinter(storeInfo);
  const { ip: networkIp, port: networkPort } = resolveConfiguredNetworkPrinter(storeInfo);

  try {
    // 1 via por impressora:
    // - Porta USB -> Via Balcão (completa com preços, códigos, total, pagamento e observações)
    // - Rede IP Fixo -> Via Cliente (resumida, sem preços, códigos, total, pagamento e observações)
    const balcaoBase64 = buildOrderEscPosBuffer(order, storeInfo, 'balcao').toString('base64');
    const clienteBase64 = buildOrderEscPosBuffer(order, storeInfo, 'cliente').toString('base64');
    const orderNumber = order?.id ? String(order.id).slice(-4).padStart(4, '0') : '0001';
    const customerName = String(order.customerName || 'Cliente').trim();
    const total = Number(order.total) || 0;
    const type = String(order.type || 'smartphone');
    const now = Date.now();

    const createdJobs: AgentPrintJob[] = [];

    // 1) Job para Impressora USB (porta USB no PC do Caixa) -> 1 via Balcão Completa
    if (usbPrinterName.toUpperCase() !== 'DESATIVADA') {
      const usbJob: AgentPrintJob = {
        id: `job_usb_${now}_${Math.random().toString(36).slice(2, 6)}_${orderIdStr}`,
        orderId: orderIdStr,
        orderNumber,
        customerName,
        total,
        type,
        escPosBase64: balcaoBase64,
        targetMode: 'usb',
        targetUsbPrinter: usbPrinterName,
        targetLabel: usbPrinterName === 'PADRAO_WINDOWS'
          ? 'Via Balcão • USB (Padrão Windows)'
          : `Via Balcão • USB (${usbPrinterName})`,
        targetIp: '',
        targetPort: 0,
        createdAt: now,
        status: 'pending',
        attempts: 0
      };
      pendingJobs.push(usbJob);
      createdJobs.push(usbJob);
    }

    // 2) Job para Impressora de Rede (IP Fixo) -> 1 via Cliente Resumida
    if (networkIp && networkIp.toUpperCase() !== 'DESATIVADA') {
      const netJob: AgentPrintJob = {
        id: `job_net_${now}_${Math.random().toString(36).slice(2, 6)}_${orderIdStr}`,
        orderId: orderIdStr,
        orderNumber,
        customerName,
        total,
        type,
        escPosBase64: clienteBase64,
        targetMode: 'network',
        targetUsbPrinter: '',
        targetLabel: `Via Cliente • Rede (${networkIp}:${networkPort})`,
        targetIp: networkIp,
        targetPort: networkPort,
        createdAt: now,
        status: 'pending',
        attempts: 0
      };
      pendingJobs.push(netJob);
      createdJobs.push(netJob);
    }

    console.log(
      `[Printer Agent] Pedido #${orderIdStr} enfileirado (1 via por impressora): ` +
      createdJobs.map(j => j.targetLabel).join(' + ') +
      `. Total na fila: ${pendingJobs.length}`
    );
    return createdJobs[0] || null;
  } catch (err: any) {
    console.error(`[Printer Agent] Erro ao gerar buffer para pedido #${order?.id}:`, err);
    return null;
  }
}

/**
 * Cria cupons de teste para envio ao Agente Windows (Ambas, só USB [Balcão] ou só Rede IP [Cliente])
 */
export function queueTestJobForAgent(
  storeInfo: any,
  mode: 'both' | 'usb' | 'network' = 'both'
): AgentPrintJob[] {
  const testCode = Date.now().toString().slice(-4);
  const sampleOrder = {
    id: `TEST-${testCode}`,
    customerName: 'TESTE DUAS IMPRESSORAS',
    customerPhone: '(11) 99999-9999',
    type: 'smartphone',
    paymentMethod: 'PIX',
    scheduledTime: '14:00 (Retirada às 14:40)',
    notes: 'Observacao de teste (sai apenas na Via Balcao USB)',
    total: 32.50,
    createdAt: Date.now(),
    items: [
      { name: 'Pao Frances Quentinho (KG)', price: 12.50, quantity: 1, itemCode: '001' },
      { name: 'Cafe com Leite Grande', price: 8.00, quantity: 1, itemCode: '042' },
      { name: 'Misto Quente na Chapa', price: 12.00, quantity: 1, itemCode: '105' }
    ]
  };

  const usbPrinterName = resolveConfiguredUsbPrinter(storeInfo);
  const { ip: networkIp, port: networkPort } = resolveConfiguredNetworkPrinter(storeInfo);
  const balcaoBase64 = buildOrderEscPosBuffer(sampleOrder, storeInfo, 'balcao').toString('base64');
  const clienteBase64 = buildOrderEscPosBuffer(sampleOrder, storeInfo, 'cliente').toString('base64');
  const now = Date.now();
  const created: AgentPrintJob[] = [];

  if (mode === 'both' || mode === 'usb') {
    const usbJob: AgentPrintJob = {
      id: `test_usb_${now}_${Math.random().toString(36).slice(2, 5)}`,
      orderId: sampleOrder.id,
      orderNumber: testCode,
      customerName: `${sampleOrder.customerName} [USB BALCAO]`,
      total: sampleOrder.total,
      type: 'test_usb',
      escPosBase64: balcaoBase64,
      targetMode: 'usb',
      targetUsbPrinter: usbPrinterName,
      targetLabel: usbPrinterName === 'PADRAO_WINDOWS'
        ? 'Via Balcão • USB (Padrão Windows)'
        : `Via Balcão • USB (${usbPrinterName})`,
      targetIp: '',
      targetPort: 0,
      createdAt: now,
      status: 'pending',
      attempts: 0
    };
    pendingJobs.push(usbJob);
    created.push(usbJob);
  }

  if (mode === 'both' || mode === 'network') {
    const netJob: AgentPrintJob = {
      id: `test_net_${now}_${Math.random().toString(36).slice(2, 5)}`,
      orderId: sampleOrder.id,
      orderNumber: testCode,
      customerName: `${sampleOrder.customerName} [REDE CLIENTE]`,
      total: sampleOrder.total,
      type: 'test_network',
      escPosBase64: clienteBase64,
      targetMode: 'network',
      targetUsbPrinter: '',
      targetLabel: `Via Cliente • Rede (${networkIp}:${networkPort})`,
      targetIp: networkIp,
      targetPort: networkPort,
      createdAt: now,
      status: 'pending',
      attempts: 0
    };
    pendingJobs.push(netJob);
    created.push(netJob);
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
 * Gera o script PowerShell nativo v2.0 para Windows 10/11:
 * - Imprime RAW ESC/POS direto na impressora USB (via winspool.drv, sem abrir janela e com picote)
 * - Imprime RAW ESC/POS direto na impressora de Rede por IP fixo (via TCP Socket porta 9100)
 * - Detecta e reporta todas as impressoras instaladas no Windows para o painel Admin
 * - Roda em memória via `irm ... | iex` (não é bloqueado pelo Controle Inteligente de Aplicativos do Windows 11)
 */
function buildPowerShellAgentScript(
  baseUrl: string,
  defaultUsbPrinter: string,
  defaultNetworkIp: string,
  defaultNetworkPort: number
): string {
  const safeBaseUrl = escapePsSingleQuote(baseUrl);
  const safeUsb = escapePsSingleQuote(defaultUsbPrinter);
  const safeIp = escapePsSingleQuote(defaultNetworkIp);

  return `$ErrorActionPreference = 'Continue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
try { $Host.UI.RawUI.WindowTitle = 'BALBEC - Agente Dual Impressao (USB + Rede IP)' } catch {}

$serverUrl = '${safeBaseUrl}'
$defaultUsbPrinter = '${safeUsb}'
$defaultNetworkIp = '${safeIp}'
$defaultNetworkPort = ${defaultNetworkPort}
$agentVersion = '2.0.0'

# Carrega driver nativo winspool.drv para envio RAW ESC/POS direto para impressoras USB do Windows
if (-not ('BalbecRawPrinter' -as [type])) {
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
  param([string]$requestedName)
  $printers = Get-WindowsPrintersList
  if (-not $printers -or $printers.Count -eq 0) {
    return $null
  }

  $cleanReq = if ($requestedName) { $requestedName.Trim() } else { '' }

  if ($cleanReq -and $cleanReq -ne 'PADRAO_WINDOWS') {
    $exact = $printers | Where-Object { $_.Name -ieq $cleanReq } | Select-Object -First 1
    if ($exact) { return $exact.Name }

    $partial = $printers | Where-Object { $_.Name -like "*$cleanReq*" } | Select-Object -First 1
    if ($partial) { return $partial.Name }
  }

  $defaultPrt = $printers | Where-Object { $_.Default -eq $true } | Select-Object -First 1
  if ($defaultPrt) { return $defaultPrt.Name }

  $physical = $printers | Where-Object { $_.Name -notmatch 'PDF|XPS|OneNote|Fax' } | Select-Object -First 1
  if ($physical) { return $physical.Name }

  return $printers[0].Name
}

function Send-RawUsb {
  param([string]$requestedPrinter, [byte[]]$bytes)
  $resolvedName = Resolve-UsbPrinterName -requestedName $requestedPrinter
  if (-not $resolvedName) {
    return @{ ok = $false; printer = 'Nenhuma'; error = 'Nenhuma impressora instalada encontrada no Windows.' }
  }
  try {
    $result = [BalbecRawPrinter]::SendBytesToPrinter($resolvedName, $bytes)
    if ($result -eq 'OK') {
      return @{ ok = $true; printer = $resolvedName; error = '' }
    }
    return @{ ok = $false; printer = $resolvedName; error = $result }
  } catch {
    return @{ ok = $false; printer = $resolvedName; error = $_.Exception.Message }
  }
}

function Send-RawNetwork {
  param([string]$ip, [int]$port, [byte[]]$bytes)
  $client = $null
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $asyncResult = $client.BeginConnect($ip, $port, $null, $null)
    $connected = $asyncResult.AsyncWaitHandle.WaitOne(4000, $false)
    if (-not $connected) {
      try { $client.Close() } catch {}
      return @{ ok = $false; error = ('Timeout ao conectar em ' + $ip + ':' + $port) }
    }
    $client.EndConnect($asyncResult)
    $client.SendTimeout = 4000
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
Write-Host '        BALBEC - AGENTE AUTOMATICO DUAL IMPRESSORA (USB + REDE IP) v2.0       ' -ForegroundColor Yellow
Write-Host '==============================================================================' -ForegroundColor Yellow
Write-Host ''
Write-Host ('  Servidor em Nuvem     : ' + $serverUrl) -ForegroundColor Cyan
Write-Host ('  Impressora 1 (USB)    : ' + $defaultUsbPrinter) -ForegroundColor Green
Write-Host ('  Impressora 2 (Rede)   : ' + $defaultNetworkIp + ':' + $defaultNetworkPort) -ForegroundColor Green
Write-Host ''

$initialPrinters = Get-WindowsPrintersList
$printerNames = @($initialPrinters | ForEach-Object { $_.Name } | Where-Object { $_ })
$detectedDefaultUsb = Resolve-UsbPrinterName -requestedName $defaultUsbPrinter

Write-Host '  Impressoras detectadas neste Windows:' -ForegroundColor White
if ($printerNames.Count -gt 0) {
  foreach ($p in $initialPrinters) {
    $marker = if ($p.Name -eq $detectedDefaultUsb) { ' [SELECIONADA USB]' } elseif ($p.Default) { ' [PADRAO WINDOWS]' } else { '' }
    $color = if ($p.Name -eq $detectedDefaultUsb) { 'Green' } else { 'Gray' }
    Write-Host ('    - ' + $p.Name + ' (' + $p.PortName + ')' + $marker) -ForegroundColor $color
  }
} else {
  Write-Host '    (Nenhuma impressora instalada detectada)' -ForegroundColor Red
}

Write-Host ''
Write-Host '  [+] Deixe esta janela aberta (pode minimizar).' -ForegroundColor White
Write-Host '  [+] Todo pedido novo sera impresso AUTOMATICAMENTE nas 2 impressoras!' -ForegroundColor White
Write-Host '==============================================================================' -ForegroundColor Yellow
Write-Host ''

$printedJobs = @{}
$errCount = 0
$lastPrinterScan = Get-Date

while ($true) {
  try {
    # Atualiza lista de impressoras do Windows a cada 60 segundos
    if (((Get-Date) - $lastPrinterScan).TotalSeconds -ge 60) {
      $freshPrinters = Get-WindowsPrintersList
      $printerNames = @($freshPrinters | ForEach-Object { $_.Name } | Where-Object { $_ })
      $detectedDefaultUsb = Resolve-UsbPrinterName -requestedName $defaultUsbPrinter
      $lastPrinterScan = Get-Date
    }

    # 1) Heartbeat com a lista real de impressoras USB do Windows
    $hbUrl = $serverUrl + '/api/printer-agent/heartbeat'
    $hbPayload = @{
      hostname = $env:COMPUTERNAME
      version = $agentVersion
      printerIp = ($defaultNetworkIp + ':' + $defaultNetworkPort)
      usbPrinter = if ($detectedDefaultUsb) { $detectedDefaultUsb } else { $defaultUsbPrinter }
      networkPrinter = ($defaultNetworkIp + ':' + $defaultNetworkPort)
      installedPrinters = @($printerNames)
    } | ConvertTo-Json -Depth 4
    $hbBytes = [System.Text.Encoding]::UTF8.GetBytes($hbPayload)
    Invoke-RestMethod -Uri $hbUrl -Method Post -Body $hbBytes -ContentType 'application/json; charset=utf-8' -TimeoutSec 5 -ErrorAction SilentlyContinue | Out-Null

    # 2) Busca novos pedidos na fila
    $jobsUrl = $serverUrl + '/api/printer-agent/jobs'
    $response = Invoke-RestMethod -Uri $jobsUrl -Method Get -TimeoutSec 6 -ErrorAction Stop

    if ($response.success) {
      $errCount = 0
      $jobs = @($response.jobs)

      if ($jobs -and $jobs.Count -gt 0) {
        foreach ($job in $jobs) {
          if ($job -and $job.id -and -not $printedJobs.ContainsKey($job.id)) {
            $mode = if ($job.targetMode) { $job.targetMode } else { 'network' }
            $stamp = Get-Date -Format 'HH:mm:ss'
            Write-Host ('[' + $stamp + '] PEDIDO #' + $job.orderNumber + ' (' + $job.customerName + ') -> ' + $job.targetLabel) -ForegroundColor Yellow

            $bytes = [System.Convert]::FromBase64String($job.escPosBase64)
            $printSuccess = $false
            $printError = ''

            if ($mode -eq 'usb') {
              $usbReq = if ($job.targetUsbPrinter) { $job.targetUsbPrinter } else { $defaultUsbPrinter }
              $resUsb = Send-RawUsb -requestedPrinter $usbReq -bytes $bytes
              $printSuccess = [bool]$resUsb.ok
              $printError = [string]$resUsb.error
              if ($printSuccess) {
                Write-Host ('    [OK USB] Impresso com sucesso em "' + $resUsb.printer + '"!') -ForegroundColor Green
              } else {
                Write-Host ('    [FALHA USB] ' + $printError) -ForegroundColor Red
              }
            } else {
              $destIp = if ($job.targetIp) { $job.targetIp } else { $defaultNetworkIp }
              $destPort = if ($job.targetPort -and [int]$job.targetPort -gt 0) { [int]$job.targetPort } else { $defaultNetworkPort }
              $resNet = Send-RawNetwork -ip $destIp -port $destPort -bytes $bytes
              $printSuccess = [bool]$resNet.ok
              $printError = [string]$resNet.error
              if ($printSuccess) {
                Write-Host ('    [OK REDE IP] Impresso com sucesso em ' + $destIp + ':' + $destPort + '!') -ForegroundColor Green
              } else {
                Write-Host ('    [FALHA REDE IP] ' + $printError) -ForegroundColor Red
              }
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
            Invoke-RestMethod -Uri $ackUrl -Method Post -Body $ackBytes -ContentType 'application/json; charset=utf-8' -TimeoutSec 5 -ErrorAction SilentlyContinue | Out-Null

            if ($printSuccess) {
              $printedJobs[$job.id] = $true
              # Mantem cache em memoria enxuto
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
    Write-Host ('[' + $stamp + '] Conexao instavel (' + $errCount + ') - tentando novamente em 3s... ' + $_.Exception.Message) -ForegroundColor DarkYellow
    Start-Sleep -Seconds 3
    continue
  }

  Start-Sleep -Seconds 2
}
`;
}

export function setupPrinterAgentRoutes(
  app: Express,
  getStoreInfo: () => any,
  onOrderPrinted?: (orderId: string) => void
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
      version: String(version || '2.0.0'),
      targetPrinter: String(printerIp || networkPrinter || agentStatus.targetPrinter || '192.168.0.171:9100'),
      usbPrinter: String(usbPrinter || agentStatus.usbPrinter || 'PADRAO_WINDOWS'),
      networkPrinter: String(networkPrinter || printerIp || agentStatus.networkPrinter || '192.168.0.171:9100'),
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
    const configuredUsb = resolveConfiguredUsbPrinter(storeInfo);
    const { ip: configuredIp, port: configuredPort } = resolveConfiguredNetworkPrinter(storeInfo);

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({
      isOnline,
      lastSeen: agentStatus.lastSeen,
      secondsAgo: agentStatus.lastSeen > 0 ? Math.round((now - agentStatus.lastSeen) / 1000) : null,
      hostname: agentStatus.hostname || 'Não conectado',
      version: agentStatus.version,
      pendingCount: pendingJobs.filter(j => j.status === 'pending').length,
      totalPrinted: totalPrintedByAgent,
      configuredPrinter: `${configuredIp}:${configuredPort}`,
      configuredUsbPrinter: configuredUsb,
      configuredNetworkPrinter: `${configuredIp}:${configuredPort}`,
      activeUsbPrinter: agentStatus.usbPrinter,
      installedPrinters: agentStatus.installedPrinters || [],
      recentJobs: printedJobsHistory.slice(-8).map(j => ({
        id: j.id,
        orderId: j.orderId,
        orderNumber: j.orderNumber,
        customerName: j.customerName,
        targetMode: j.targetMode,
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

    const jobsToReturn = pendingJobs.filter(j => j.status === 'pending');
    jobsToReturn.forEach(j => {
      j.attempts += 1;
    });

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({
      success: true,
      count: jobsToReturn.length,
      jobs: jobsToReturn
    });
  });

  // 4. Confirmação de Impressão (ACK) enviada pelo Agente após imprimir cada impressora (USB ou Rede)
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
        try {
          if (job.orderId && !String(job.orderId).startsWith('TEST-')) {
            onOrderPrinted?.(String(job.orderId));
          }
        } catch (cbErr) {
          console.warn('[Printer Agent ACK] Erro ao marcar pedido como impresso:', cbErr);
        }
      } else {
        job.error = String(error || 'Erro desconhecido');
        console.warn(`[Printer Agent ACK] Falha (tentativa ${job.attempts}) em ${job.targetLabel} para #${job.orderId}: ${job.error}`);
        if (job.attempts >= 5) {
          job.status = 'failed';
          job.printedAt = Date.now();
          printedJobsHistory.push(job);
          if (printedJobsHistory.length > 60) {
            printedJobsHistory.shift();
          }
          pendingJobs.splice(jobIndex, 1);
        } else {
          // Mantém pendente para o agente tentar novamente no próximo ciclo
          job.status = 'pending';
        }
      }
      return res.json({ success: true, message: 'Status do job atualizado' });
    }

    res.json({ success: true, message: 'Job não encontrado ou já processado' });
  });

  // 5. Disparar teste manual direto para o Agente Windows (Ambas, só USB ou só Rede IP)
  app.post('/api/printer-agent/test-job', (req: Request, res: Response) => {
    const storeInfo = getStoreInfo?.() || {};
    const rawMode = String(req.body?.mode || 'both').toLowerCase();
    const mode: 'both' | 'usb' | 'network' =
      rawMode === 'usb' || rawMode === 'network' ? rawMode : 'both';

    const jobs = queueTestJobForAgent(storeInfo, mode);
    const labelSummary = jobs.map(j => j.targetLabel).join(' + ');
    res.json({
      success: true,
      message: `Cupom de teste enfileirado para: ${labelSummary}!`,
      jobId: jobs[0]?.id,
      jobIds: jobs.map(j => j.id)
    });
  });

  // 6. Script PowerShell direto para rodar sem bloqueio do Controle Inteligente do Windows 11
  // Comando 1-linha: powershell -NoProfile -ExecutionPolicy Bypass -Command "irm '<URL>/api/printer-agent/script.ps1' | iex"
  app.get('/api/printer-agent/script.ps1', (req: Request, res: Response) => {
    const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
    const protocol = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
    const baseUrl = `${protocol}://${host}`;
    const storeInfo = getStoreInfo?.() || {};
    const usbPrinter = resolveConfiguredUsbPrinter(storeInfo);
    const { ip: networkIp, port: networkPort } = resolveConfiguredNetworkPrinter(storeInfo);

    const psScript = buildPowerShellAgentScript(baseUrl, usbPrinter, networkIp, networkPort);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.send(psScript);
  });

  // 7. Download do Arquivo em Lote (.BAT) v2.0 para Windows
  app.get('/api/printer-agent/download/bat', (req: Request, res: Response) => {
    const host = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
    const protocol = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
    const baseUrl = `${protocol}://${host}`;
    const storeInfo = getStoreInfo?.() || {};
    const usbPrinter = resolveConfiguredUsbPrinter(storeInfo);
    const { ip: printerIp, port: printerPort } = resolveConfiguredNetworkPrinter(storeInfo);

    const batScript = `@echo off
chcp 65001 >nul
title BALBEC - Agente Dual Impressao (USB + Rede IP)
cls
color 0E

echo ==============================================================================
echo          BALBEC - AGENTE AUTOMATICO DUAL IMPRESSORA (USB + REDE IP)
echo ==============================================================================
echo.
echo  Servidor em Nuvem   : ${baseUrl}
echo  Impressora 1 (USB)  : ${usbPrinter}
echo  Impressora 2 (Rede) : ${printerIp}:${printerPort}
echo.
echo  [+] Mantenha esta janela aberta (pode minimizar).
echo  [+] Todo pedido novo sera impresso nas DUAS impressoras automaticamente!
echo.
echo ==============================================================================
echo.

:AGENT_LOOP
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; irm '${baseUrl}/api/printer-agent/script.ps1' | iex"

echo.
echo [AUTO-RECOVERY] Reiniciando Agente BALBEC em 5 segundos...
timeout /t 5 /nobreak >nul
goto AGENT_LOOP
`;

    res.setHeader('Content-Type', 'application/x-bat');
    res.setHeader('Content-Disposition', 'attachment; filename="Iniciar-Agente-Balbec.bat"');
    res.send(batScript);
  });
}
