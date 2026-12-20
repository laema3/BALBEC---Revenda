import React, { useState, useEffect } from 'react';
import { 
  Printer, 
  Check, 
  AlertCircle, 
  Zap, 
  Download, 
  HelpCircle, 
  ChevronDown, 
  ChevronUp, 
  Lock, 
  Sliders,
  Laptop,
  Usb,
  Network,
  Globe,
  Wifi,
  Terminal,
  Activity,
  RefreshCw,
  Coins,
  Volume2,
  Copy,
  CheckCircle2,
  XCircle
} from 'lucide-react';
import { StoreInfo } from '../store/useStore';
import { 
  getActiveOrderPrinter, 
  getLocalCaixaPrinter, 
  setLocalCaixaPrinter, 
  downloadChromeKioskShortcut,
  connectWebSerialPrinter,
  disconnectWebSerialPrinter,
  hasActiveSerialConnection,
  isWebSerialSupported,
  printReceipt,
  createSampleOrder,
  getNetworkPrinterConfig,
  setNetworkPrinterConfig,
  testNetworkPrinterIp,
  downloadWindowsNetworkPrinterScript,
  fetchPrinterAgentStatus,
  triggerPrinterAgentTestJob,
  downloadWindowsAgentBat,
  getWindowsAgentPowerShellCommand,
  PrinterAgentStatusResponse,
  openCashDrawer,
  playPrintBeepSound
} from '../utils/printer';

interface CaixaPrinterStationCardProps {
  storeInfo: StoreInfo;
  onUpdateStoreInfo?: (updates: Partial<StoreInfo>) => Promise<void> | void;
  currentUserEmail?: string;
  isCaixaUser?: boolean;
}

export const CaixaPrinterStationCard: React.FC<CaixaPrinterStationCardProps> = ({
  storeInfo,
  onUpdateStoreInfo,
  currentUserEmail,
  isCaixaUser = false
}) => {
  const [connectionType, setConnectionType] = useState<'network' | 'windows'>('network');
  const [networkIp, setNetworkIp] = useState('192.168.0.171');
  const [networkPort, setNetworkPort] = useState(9100);
  const [isTestingNetIp, setIsTestingNetIp] = useState(false);

  const [selectedPrinterName, setSelectedPrinterName] = useState('');
  const [customPrinterInput, setCustomPrinterInput] = useState('');
  const [isEditingCustom, setIsEditingCustom] = useState(false);
  const [isAutoPrint, setIsAutoPrint] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [isSerialConnected, setIsSerialConnected] = useState(false);
  const [showInstructions, setShowInstructions] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [agentStatus, setAgentStatus] = useState<PrinterAgentStatusResponse>({ isOnline: false });
  const [isTriggeringAgentTest, setIsTriggeringAgentTest] = useState<'active' | 'both' | 'cliente' | 'balcao' | null>(null);
  const [showAgentDetails, setShowAgentDetails] = useState(false);
  const [clientePrinterEnabled, setClientePrinterEnabled] = useState(true);
  const [clientePrinterInput, setClientePrinterInput] = useState('CLIENTE');
  const [balcaoPrinterEnabled, setBalcaoPrinterEnabled] = useState(true);
  const [balcaoPrinterInput, setBalcaoPrinterInput] = useState('BALCAO');
  const [balcaoPrinterMode, setBalcaoPrinterMode] = useState<'usb' | 'network'>('network');
  const [copiedPsCommand, setCopiedPsCommand] = useState(false);
  const [isTestingDrawer, setIsTestingDrawer] = useState(false);
  const [showDrawerGuide, setShowDrawerGuide] = useState(false);

  // Determina a impressora ativa atual
  const activePrinter = getActiveOrderPrinter(storeInfo);

  useEffect(() => {
    const netConf = getNetworkPrinterConfig(storeInfo);
    setNetworkIp(netConf.ip || '192.168.0.171');
    setNetworkPort(netConf.port || 9100);
    setConnectionType(storeInfo?.printerConnectionType === 'network' ? 'network' : 'windows');

    setClientePrinterEnabled(storeInfo?.clientePrinterEnabled !== false);
    const rawCliente = (storeInfo?.clientePrinterName || '').trim();
    setClientePrinterInput(rawCliente || 'CLIENTE');

    setBalcaoPrinterEnabled(storeInfo?.balcaoPrinterEnabled !== false);
    const rawBalcao = (storeInfo?.balcaoPrinterName || '').trim();
    setBalcaoPrinterInput(rawBalcao || 'BALCAO');
    setBalcaoPrinterMode(storeInfo?.balcaoPrinterMode === 'usb' ? 'usb' : 'network');

    const local = getLocalCaixaPrinter();
    const current = local || storeInfo?.clientePrinterName || storeInfo?.caixaPrinterName || storeInfo?.preferredPrinterName || 'CLIENTE';
    setSelectedPrinterName(current);
    setCustomPrinterInput(current);

    const autoPrintStorage = localStorage.getItem('balbec_auto_print_caixa');
    if (autoPrintStorage !== null) {
      setIsAutoPrint(autoPrintStorage === 'true');
    } else {
      setIsAutoPrint(storeInfo?.autoPrintOrdersOnCaixa !== false);
    }

    setIsSerialConnected(hasActiveSerialConnection());

    // Monitora periodicamente o status do Agente Windows local
    const pollAgent = async () => {
      const res = await fetchPrinterAgentStatus();
      setAgentStatus(res);
    };
    pollAgent();
    const agentInterval = setInterval(pollAgent, 4000);

    return () => {
      clearInterval(agentInterval);
    };
  }, [storeInfo]);

  const normalizePrinterMatchKey = (name: string) =>
    String(name || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toUpperCase();

  const findDetectedWindowsPrinter = (requestedName: string): string | null => {
    const installed = agentStatus.installedPrinters || [];
    if (!installed.length) return null;
    const key = normalizePrinterMatchKey(requestedName);
    if (!key || key === 'PADRAO_WINDOWS') return agentStatus.activeUsbPrinter || installed[0] || null;
    const exact = installed.find((p) => normalizePrinterMatchKey(p) === key);
    if (exact) return exact;
    const partial = installed.find((p) => normalizePrinterMatchKey(p).includes(key));
    return partial || null;
  };

  const detectedClienteMatch = findDetectedWindowsPrinter(clientePrinterInput);
  const detectedBalcaoMatch = findDetectedWindowsPrinter(balcaoPrinterInput);

  const persistAgentPrintersConfig = async (overrides?: {
    clienteEnabled?: boolean;
    clienteName?: string;
    balcaoEnabled?: boolean;
    balcaoName?: string;
    balcaoMode?: 'usb' | 'network';
  }) => {
    const finalClienteEnabled = overrides?.clienteEnabled ?? clientePrinterEnabled;
    const finalClienteName = (overrides?.clienteName ?? clientePrinterInput).trim() || 'CLIENTE';
    const finalBalcaoEnabled = overrides?.balcaoEnabled ?? balcaoPrinterEnabled;
    const finalBalcaoName = (overrides?.balcaoName ?? balcaoPrinterInput).trim() || 'BALCAO';
    const finalBalcaoMode = overrides?.balcaoMode ?? balcaoPrinterMode;
    const cleanIp = networkIp.trim() || '192.168.0.171';
    const cleanPort = Number(networkPort) || 9100;

    setIsSaving(true);
    setNetworkPrinterConfig(cleanIp, cleanPort);
    setLocalCaixaPrinter(finalClienteName);
    setIsAutoPrint(true);
    localStorage.setItem('balbec_auto_print_caixa', 'true');

    try {
      if (onUpdateStoreInfo) {
        await onUpdateStoreInfo({
          clientePrinterEnabled: finalClienteEnabled,
          clientePrinterName: finalClienteName,
          balcaoPrinterEnabled: finalBalcaoEnabled,
          balcaoPrinterName: finalBalcaoName,
          balcaoPrinterMode: finalBalcaoMode,
          caixaPrinterName: finalClienteName,
          preferredPrinterName: finalClienteName,
          printerConnectionType: 'windows',
          printerCopies: 1,
          windowsPrinterCopies: 1,
          totemPrinterCopies: 1,
          networkPrinterIp: cleanIp,
          networkPrinterPort: cleanPort,
          autoPrintOrdersOnCaixa: true
        });
      }

      const activeSummary: string[] = [];
      if (finalClienteEnabled) {
        activeSummary.push(`${finalClienteName} (1 via Cliente)`);
      }
      if (finalBalcaoEnabled) {
        activeSummary.push(
          finalBalcaoMode === 'network'
            ? `${finalBalcaoName} (${cleanIp}:${cleanPort} • 1 via Balcão)`
            : `${finalBalcaoName} (1 via Balcão)`
        );
      }

      setFeedbackMsg({
        type: 'success',
        text: activeSummary.length > 0
          ? `Configuração salva! Impressoras ativas no .bat: ${activeSummary.join(' + ')}.`
          : 'Configuração salva! Nenhuma impressora está ativa no momento.'
      });
      setTimeout(() => setFeedbackMsg(null), 7000);
    } catch (err: any) {
      setFeedbackMsg({
        type: 'error',
        text: err?.message || 'Erro ao salvar configuração das impressoras.'
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveDualPrinters = async () => {
    await persistAgentPrintersConfig();
  };

  const handleToggleClientePrinter = async (enabled: boolean) => {
    setClientePrinterEnabled(enabled);
    await persistAgentPrintersConfig({ clienteEnabled: enabled });
  };

  const handleToggleBalcaoPrinter = async (enabled: boolean) => {
    setBalcaoPrinterEnabled(enabled);
    await persistAgentPrintersConfig({ balcaoEnabled: enabled });
  };

  const handleCopyPowerShellCommand = async () => {
    const cmd = getWindowsAgentPowerShellCommand();
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedPsCommand(true);
      setFeedbackMsg({
        type: 'success',
        text: 'Comando PowerShell copiado! No Windows do Caixa, pressione Win + R, digite powershell, aperte Enter, cole (Ctrl + V) e aperte Enter.'
      });
      setTimeout(() => setCopiedPsCommand(false), 4000);
      setTimeout(() => setFeedbackMsg(null), 9000);
    } catch {
      setShowAgentDetails(true);
      setFeedbackMsg({
        type: 'info',
        text: 'Copie o comando exibido abaixo na caixa de instruções e cole no PowerShell do Windows.'
      });
    }
  };

  const handleTriggerAgentTest = async (mode: 'active' | 'both' | 'cliente' | 'balcao' = 'active') => {
    setIsTriggeringAgentTest(mode);
    setFeedbackMsg(null);
    try {
      const res = await triggerPrinterAgentTestJob(mode);
      if (res.success) {
        setFeedbackMsg({
          type: 'success',
          text: `${res.message} A impressão sairá em segundos se a janela do .bat estiver aberta.`
        });
      } else {
        setFeedbackMsg({
          type: 'error',
          text: res.message || 'Falha ao solicitar teste para o agente.'
        });
      }
    } catch (err: any) {
      setFeedbackMsg({
        type: 'error',
        text: err?.message || 'Erro ao conectar ao servidor.'
      });
    } finally {
      setIsTriggeringAgentTest(null);
    }
  };

  // Lista de impressoras cadastradas na loja (preserva todas as impressoras USB e Rede)
  const configuredList = React.useMemo(() => {
    try {
      if (storeInfo?.configuredPrinters) {
        const parsed = typeof storeInfo.configuredPrinters === 'string'
          ? JSON.parse(storeInfo.configuredPrinters)
          : storeInfo.configuredPrinters;
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch (e) {}
    return [
      { id: 'p0', name: 'PADRAO_WINDOWS', model: 'Impressora Padrão do Windows (USB)', isOrderPrinter: true },
      { id: 'p1', name: 'EPSON TM-T20X', model: 'Epson Térmica 80mm', isOrderPrinter: true },
      { id: 'p2', name: 'Elgin i9', model: 'Elgin Térmica 80mm USB', isOrderPrinter: false },
      { id: 'p3', name: 'Bematech MP-4200 TH', model: 'Térmica 80mm', isOrderPrinter: false },
      { id: 'p4', name: 'Daruma DR800', model: 'Térmica 80mm', isOrderPrinter: false }
    ];
  }, [storeInfo?.configuredPrinters]);

  const handleSaveNetworkPrinter = async () => {
    const trimmedIp = networkIp.trim();
    if (!trimmedIp) return;

    setIsSaving(true);
    setNetworkPrinterConfig(trimmedIp, networkPort);

    try {
      if (onUpdateStoreInfo) {
        await onUpdateStoreInfo({
          printerConnectionType: 'network',
          networkPrinterIp: trimmedIp,
          networkPrinterPort: networkPort
        });
      }
      setFeedbackMsg({
        type: 'success',
        text: `Impressora de Rede ${trimmedIp}:${networkPort} salva e fixada como padrão do site!`
      });
      setTimeout(() => setFeedbackMsg(null), 5000);
    } catch (err) {
      setFeedbackMsg({
        type: 'info',
        text: `Impressora de Rede salva localmente no navegador deste computador como ${trimmedIp}:${networkPort}.`
      });
      setTimeout(() => setFeedbackMsg(null), 5000);
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestNetworkIp = async () => {
    const trimmedIp = networkIp.trim();
    if (!trimmedIp) return;

    setIsTestingNetIp(true);
    try {
      const res = await testNetworkPrinterIp(trimmedIp, networkPort);
      setFeedbackMsg({
        type: res.success ? 'success' : 'error',
        text: res.message
      });
      setTimeout(() => setFeedbackMsg(null), 7000);
    } catch (err: any) {
      setFeedbackMsg({
        type: 'error',
        text: err?.message || 'Falha ao conectar no IP da impressora'
      });
      setTimeout(() => setFeedbackMsg(null), 7000);
    } finally {
      setIsTestingNetIp(false);
    }
  };

  const handleOpenCashDrawer = async () => {
    setIsTestingDrawer(true);
    try {
      const res = await openCashDrawer(networkIp, networkPort);
      setFeedbackMsg({
        type: res.success ? 'success' : 'info',
        text: res.success
          ? 'Comando de abertura enviado com sucesso para a impressora! A trava da gaveta deve se soltar.'
          : `Aviso: ${res.message}. Certifique-se de que o cabo RJ-11 da gaveta está conectado na porta DK atrás da impressora.`
      });
      setTimeout(() => setFeedbackMsg(null), 7000);
    } catch (err: any) {
      setFeedbackMsg({
        type: 'error',
        text: err?.message || 'Falha ao acionar comando de abertura da gaveta'
      });
      setTimeout(() => setFeedbackMsg(null), 7000);
    } finally {
      setIsTestingDrawer(false);
    }
  };

  const handleSavePrinterChoice = async (nameToSave: string) => {
    const trimmed = nameToSave.trim();
    if (!trimmed) return;

    setIsSaving(true);
    setLocalCaixaPrinter(trimmed);
    setSelectedPrinterName(trimmed);

    try {
      if (onUpdateStoreInfo) {
        await onUpdateStoreInfo({ 
          printerConnectionType: 'windows',
          caixaPrinterName: trimmed 
        });
      }
      setFeedbackMsg({
        type: 'success',
        text: `Impressora "${trimmed}" fixada com sucesso para esta estação do Caixa!`
      });
      setTimeout(() => setFeedbackMsg(null), 5000);
    } catch (err) {
      setFeedbackMsg({
        type: 'info',
        text: `Impressora salva localmente no computador do Caixa como "${trimmed}".`
      });
      setTimeout(() => setFeedbackMsg(null), 5000);
    } finally {
      setIsSaving(false);
      setIsEditingCustom(false);
    }
  };

  const handleToggleAutoPrint = async (enabled: boolean) => {
    setIsAutoPrint(enabled);
    localStorage.setItem('balbec_auto_print_caixa', String(enabled));

    try {
      if (onUpdateStoreInfo) {
        await onUpdateStoreInfo({ autoPrintOrdersOnCaixa: enabled });
      }
      setFeedbackMsg({
        type: 'success',
        text: enabled 
          ? 'Impressão automática de novos pedidos ATIVADA! Novos pedidos serão impressos no Caixa.' 
          : 'Impressão automática desativada. Os pedidos poderão ser impressos manualmente no botão Imprimir.'
      });
      setTimeout(() => setFeedbackMsg(null), 4000);
    } catch (e) {}
  };

  const handleTestPrint = async () => {
    setIsTesting(true);
    try {
      const sample = createSampleOrder(storeInfo);
      sample.customerName = 'TESTE CAIXA';
      sample.id = 'TEST-' + Math.floor(1000 + Math.random() * 9000);
      
      const res = await printReceipt(sample, storeInfo);
      setFeedbackMsg({
        type: 'success',
        text: `Cupom de teste enviado para a impressora [${activePrinter.name}] (${
          res === 'network-ip' ? 'via Rede TCP/IP Direta' :
          res === 'webserial' ? 'via USB Direto' : 'via Diálogo do Navegador'
        }).`
      });
      setTimeout(() => setFeedbackMsg(null), 6000);
    } catch (err: any) {
      setFeedbackMsg({
        type: 'error',
        text: `Erro ao testar impressão: ${err?.message || 'Falha no envio'}`
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleConnectSerial = async () => {
    if (isSerialConnected) {
      await disconnectWebSerialPrinter();
      setIsSerialConnected(false);
      setFeedbackMsg({ type: 'info', text: 'Conexão USB direta desconectada. O sistema voltará ao modo padrão.' });
      setTimeout(() => setFeedbackMsg(null), 4000);
      return;
    }

    const res = await connectWebSerialPrinter();
    if (res.success) {
      setIsSerialConnected(true);
      setFeedbackMsg({ type: 'success', text: res.message });
    } else {
      setFeedbackMsg({ type: 'error', text: res.message });
    }
    setTimeout(() => setFeedbackMsg(null), 6000);
  };

  return (
    <div className="bg-gradient-to-br from-amber-500/10 via-orange-500/5 to-amber-500/10 border-2 border-orange-300/80 rounded-2xl p-4 sm:p-5 shadow-sm space-y-4">
      {/* Header do Card */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-orange-200/60">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-orange-600 text-white flex items-center justify-center shadow-xs shrink-0">
            <Printer className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm sm:text-base font-black text-stone-900">
                Estação de Impressão do Caixa
              </h3>
              <span className="bg-orange-600 text-white text-[10px] font-black uppercase px-2 py-0.5 rounded-full tracking-wider flex items-center gap-1">
                <Lock className="w-2.5 h-2.5" /> Impressora Fixa
              </span>
              {isCaixaUser && (
                <span className="bg-emerald-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
                  <Laptop className="w-2.5 h-2.5" /> Estação: caixa@balbec.com.br
                </span>
              )}
            </div>
            <p className="text-xs text-stone-600 mt-0.5">
              Defina exatamente para qual impressora os pedidos do site serão enviados, sem risco de confusão na hora de imprimir.
            </p>
          </div>
        </div>

        {/* Status Atual e Botão de Teste Rápido */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleTestPrint}
            disabled={isTesting}
            className="px-3.5 py-2 bg-stone-900 hover:bg-stone-800 active:scale-[0.98] text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
            title="Emite um cupom de teste agora para conferir a impressora física"
          >
            <Printer className="w-3.5 h-3.5 text-orange-400" />
            <span>{isTesting ? 'Imprimindo...' : 'Testar Impressão Agora'}</span>
          </button>
        </div>
      </div>

      {/* Feedback Alert */}
      {feedbackMsg && (
        <div className={`p-3.5 rounded-xl text-xs font-bold flex flex-col gap-2 ${
          feedbackMsg.type === 'success' ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' :
          feedbackMsg.type === 'error' ? 'bg-red-50 text-red-900 border border-red-300' :
          'bg-blue-100 text-blue-800 border border-blue-300'
        }`}>
          <div className="flex items-start gap-2.5">
            {feedbackMsg.type === 'success' ? <Check className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" /> : <AlertCircle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />}
            <span className="leading-relaxed">{feedbackMsg.text}</span>
          </div>

          {/* Botão de resolução instantânea quando ocorre Timeout em IP de Rede Local */}
          {feedbackMsg.type === 'error' && (feedbackMsg.text.includes('Tempo limite esgotado') || feedbackMsg.text.includes('192.168.') || feedbackMsg.text.includes('Driver Windows')) && (
            <div className="mt-1 pt-2.5 border-t border-red-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 bg-white/90 p-2.5 rounded-lg">
              <div className="text-[11px] text-stone-700 font-semibold leading-snug">
                💡 <strong>Solução para Impressão Automática no Caixa:</strong> Como o site roda na nuvem e a impressora está no IP local da sua loja (<code>{networkIp}</code>), altere para <strong>"Driver Windows / USB Local"</strong> para que seu computador no caixa envie os pedidos automaticamente sem falhas!
              </div>
              <button
                type="button"
                onClick={async () => {
                  setConnectionType('windows');
                  if (onUpdateStoreInfo) {
                    await onUpdateStoreInfo({ printerConnectionType: 'windows' });
                  }
                  setFeedbackMsg({
                    type: 'success',
                    text: '✅ Modo alterado para "Driver Windows / USB Local"! Agora todos os novos pedidos do site serão impressos automaticamente pelo seu computador no caixa.'
                  });
                  setTimeout(() => setFeedbackMsg(null), 8000);
                }}
                className="px-3.5 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-xs font-black shrink-0 transition-all shadow-xs cursor-pointer flex items-center gap-1.5"
              >
                <Zap className="w-3.5 h-3.5 text-amber-300 fill-amber-300" />
                <span>Mudar para Driver Windows Agora</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Banner Principal: Download do Agente Automático (.bat da Tela Preta) */}
      <div className="bg-amber-50/90 border border-amber-300 p-3 rounded-xl text-xs text-amber-900 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-2xs">
        <div className="flex items-start gap-2.5">
          <Zap className="w-4 h-4 text-amber-600 fill-amber-500 shrink-0 mt-0.5" />
          <div className="leading-relaxed">
            <strong className="text-amber-950 font-black">Impressão Automática nas 2 Impressoras (0 Cliques — Tela Preta):</strong><br />
            Baixe e abra o arquivo <code>Iniciar-Agente-Balbec.bat</code>. Ele fica aberto em segundo plano e envia automaticamente a Via Cliente (USB <strong>{clientePrinterInput || 'CLIENTE'}</strong>) e a Via Balcão (Rede <strong>{balcaoPrinterInput || 'BALCAO'} • {networkIp}</strong>) sem abrir o navegador nem janela de impressão.
          </div>
        </div>
        <button
          type="button"
          onClick={downloadWindowsAgentBat}
          className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-black text-xs shrink-0 transition-all cursor-pointer shadow-xs flex items-center gap-1.5"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Baixar Iniciar-Agente-Balbec.bat</span>
        </button>
      </div>

      {/* Bloco Principal: Agente Windows (.bat) — 1 Via por Impressora (CLIENTE + BALCAO) */}
      <div className={`p-4 sm:p-5 rounded-2xl border-2 transition-all shadow-sm space-y-4 ${
        agentStatus.isOnline
          ? 'bg-gradient-to-br from-emerald-50 via-white to-teal-50/70 border-emerald-400'
          : 'bg-gradient-to-br from-amber-50 via-white to-orange-50/70 border-orange-300'
      }`}>
        {/* Cabeçalho + Toggle Master de Auto-Impressão */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 shadow-xs ${
              agentStatus.isOnline ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-amber-400'
            }`}>
              <Terminal className="w-5 h-5" />
            </div>

            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-black text-sm sm:text-base text-stone-900">
                  Impressão Automática (.bat) — 1 Via por Impressora
                </span>
                {agentStatus.isOnline ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                    ESCUTANDO ONLINE ({agentStatus.hostname || 'Caixa PC'}) • v{agentStatus.version || '3.0'}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                    <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                    AGUARDANDO JANELA DO .BAT
                  </span>
                )}
              </div>

              <p className="text-xs text-stone-600 mt-1 leading-relaxed">
                {agentStatus.isOnline ? (
                  <>
                    Janela do agente ativa há <strong>{agentStatus.secondsAgo ?? 0}s</strong>. Cada pedido novo imprime{' '}
                    <strong>apenas 1 via</strong> em cada impressora ativada abaixo (<strong>CLIENTE</strong> e/ou <strong>BALCAO</strong>).
                  </>
                ) : (
                  <>
                    Configurado para <strong>CLIENTE</strong> na porta USB (1 via completa) e{' '}
                    <strong>BALCAO</strong> na rede <code>{networkIp}:{networkPort}</code> (1 via resumida). Baixe e abra o novo <code>.bat</code>.
                  </>
                )}
              </p>
            </div>
          </div>

          {/* Switch Auto-Impressão de Todo Pedido Novo */}
          <div className="shrink-0 px-3.5 py-2.5 bg-white rounded-xl border border-stone-200 flex items-center gap-3 shadow-2xs">
            <div className="flex flex-col">
              <span className="text-xs font-black text-stone-900 flex items-center gap-1">
                <Zap className="w-3.5 h-3.5 text-amber-500 fill-amber-400" />
                Auto-Imprimir Novos Pedidos
              </span>
              <span className="text-[10px] text-stone-500">
                {isAutoPrint ? 'Ativo para todos os pedidos' : 'Desativado'}
              </span>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={isAutoPrint}
                onChange={(e) => handleToggleAutoPrint(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-stone-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-stone-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600"></div>
            </label>
          </div>
        </div>

        {/* Configuração das 2 Impressoras Independentes (CLIENTE + BALCAO) */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {/* Impressora 1: CLIENTE — 1 Via Cliente Resumida */}
          <div className={`rounded-xl border-2 p-3.5 space-y-2.5 shadow-2xs transition-all ${
            clientePrinterEnabled
              ? 'bg-white border-emerald-300'
              : 'bg-stone-50/90 border-stone-200 opacity-80'
          }`}>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                  clientePrinterEnabled ? 'bg-blue-100 text-blue-700' : 'bg-stone-200 text-stone-500'
                }`}>
                  <Usb className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-black text-stone-900 flex items-center gap-1.5 flex-wrap">
                    <span>Impressora 1 — CLIENTE</span>
                    <span className="text-[10px] font-black uppercase bg-blue-100 text-blue-800 px-1.5 py-0.5 rounded">
                      1 Via • Via Cliente Completa
                    </span>
                  </div>
                  <div className="text-[10px] text-stone-500">
                    Apenas 1 cópia completa (com valores, total, pagamento, observações e assinatura)
                  </div>
                </div>
              </div>

              <label className="relative inline-flex items-center cursor-pointer shrink-0" title={clientePrinterEnabled ? 'Desativar impressora CLIENTE' : 'Ativar impressora CLIENTE'}>
                <input
                  type="checkbox"
                  checked={clientePrinterEnabled}
                  disabled={isSaving}
                  onChange={(e) => handleToggleClientePrinter(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-10 h-5 bg-stone-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-stone-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600"></div>
              </label>
            </div>

            <div className="flex items-center justify-between gap-2 text-[10px]">
              <span className={`font-black uppercase px-2 py-0.5 rounded ${
                clientePrinterEnabled
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-stone-200 text-stone-600'
              }`}>
                {clientePrinterEnabled ? 'Ativa no .bat' : 'Desativada'}
              </span>
              {agentStatus.isOnline && (
                detectedClienteMatch ? (
                  <span className="font-mono font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded truncate max-w-[200px]" title={`Detectada no Windows: ${detectedClienteMatch}`}>
                    ✓ Detectada: {detectedClienteMatch}
                  </span>
                ) : (
                  <span className="font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded truncate max-w-[210px]">
                    Nome "{clientePrinterInput}" não encontrado ainda
                  </span>
                )
              )}
            </div>

            {agentStatus.installedPrinters && agentStatus.installedPrinters.length > 0 && (
              <select
                value={
                  clientePrinterInput === 'PADRAO_WINDOWS' ||
                  agentStatus.installedPrinters.includes(clientePrinterInput)
                    ? clientePrinterInput
                    : '__CUSTOM__'
                }
                onChange={(e) => {
                  if (e.target.value !== '__CUSTOM__') {
                    setClientePrinterInput(e.target.value);
                  }
                }}
                className="w-full bg-stone-50 border border-stone-300 rounded-lg px-2.5 py-2 text-xs font-bold text-stone-800 focus:ring-2 focus:ring-blue-500 outline-none cursor-pointer"
              >
                <option value="PADRAO_WINDOWS">Impressora Padrão do Windows (Automático)</option>
                <optgroup label="Impressoras detectadas no Windows do Caixa">
                  {agentStatus.installedPrinters.map((printerName) => (
                    <option key={printerName} value={printerName}>
                      {printerName}
                    </option>
                  ))}
                </optgroup>
                <option value="__CUSTOM__">Usar nome digitado abaixo ({clientePrinterInput})</option>
              </select>
            )}

            <div className="space-y-1">
              <label className="block text-[10px] font-bold text-stone-500 uppercase tracking-wide">
                Nome da Impressora no Windows (Padrão: CLIENTE)
              </label>
              <input
                type="text"
                value={clientePrinterInput}
                onChange={(e) => setClientePrinterInput(e.target.value)}
                placeholder="CLIENTE"
                className="w-full font-mono text-xs font-bold bg-stone-50 border border-stone-300 rounded-lg px-3 py-2 text-stone-900 focus:ring-2 focus:ring-blue-500 outline-none"
              />
            </div>
          </div>

          {/* Impressora 2: BALCAO — 1 Via Balcão Completa (Desativada até ser instalada) */}
          <div className={`rounded-xl border-2 p-3.5 space-y-2.5 shadow-2xs transition-all ${
            balcaoPrinterEnabled
              ? 'bg-white border-orange-300'
              : 'bg-stone-50/90 border-dashed border-stone-300'
          }`}>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                  balcaoPrinterEnabled ? 'bg-orange-100 text-orange-700' : 'bg-stone-200 text-stone-500'
                }`}>
                  {balcaoPrinterMode === 'network' ? <Network className="w-4 h-4" /> : <Usb className="w-4 h-4" />}
                </div>
                <div>
                  <div className="text-xs font-black text-stone-900 flex items-center gap-1.5 flex-wrap">
                    <span>Impressora 2 — BALCAO</span>
                    <span className="text-[10px] font-black uppercase bg-orange-100 text-orange-800 px-1.5 py-0.5 rounded">
                      1 Via • Via Balcão Resumida
                    </span>
                  </div>
                  <div className="text-[10px] text-stone-500">
                    Apenas 1 cópia resumida para separação (sem valores, total, pagamento ou assinatura)
                  </div>
                </div>
              </div>

              <label className="relative inline-flex items-center cursor-pointer shrink-0" title={balcaoPrinterEnabled ? 'Desativar impressora BALCAO' : 'Ativar impressora BALCAO quando instalar'}>
                <input
                  type="checkbox"
                  checked={balcaoPrinterEnabled}
                  disabled={isSaving}
                  onChange={(e) => handleToggleBalcaoPrinter(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-10 h-5 bg-stone-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-stone-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-orange-600"></div>
              </label>
            </div>

            <div className="flex items-center justify-between gap-2 text-[10px] flex-wrap">
              <span className={`font-black uppercase px-2 py-0.5 rounded ${
                balcaoPrinterEnabled
                  ? 'bg-orange-100 text-orange-800'
                  : 'bg-stone-200 text-stone-600'
              }`}>
                {balcaoPrinterEnabled ? 'Ativa no .bat' : 'Desativada (ative quando instalar)'}
              </span>

              <div className="flex items-center gap-1 bg-stone-100 p-0.5 rounded-lg border border-stone-200">
                <button
                  type="button"
                  onClick={() => setBalcaoPrinterMode('usb')}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition-all ${
                    balcaoPrinterMode === 'usb' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  USB / Windows
                </button>
                <button
                  type="button"
                  onClick={() => setBalcaoPrinterMode('network')}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition-all ${
                    balcaoPrinterMode === 'network' ? 'bg-white text-stone-900 shadow-2xs' : 'text-stone-500 hover:text-stone-800'
                  }`}
                >
                  Rede IP
                </button>
              </div>
            </div>

            {balcaoPrinterMode === 'usb' ? (
              <>
                {agentStatus.isOnline && balcaoPrinterEnabled && (
                  <div className="text-[10px]">
                    {detectedBalcaoMatch ? (
                      <span className="font-mono font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded inline-block">
                        ✓ Detectada no Windows: {detectedBalcaoMatch}
                      </span>
                    ) : (
                      <span className="font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded inline-block">
                        Impressora "{balcaoPrinterInput}" ainda não encontrada no Windows
                      </span>
                    )}
                  </div>
                )}

                {agentStatus.installedPrinters && agentStatus.installedPrinters.length > 0 && (
                  <select
                    value={
                      agentStatus.installedPrinters.includes(balcaoPrinterInput)
                        ? balcaoPrinterInput
                        : '__CUSTOM__'
                    }
                    onChange={(e) => {
                      if (e.target.value !== '__CUSTOM__') {
                        setBalcaoPrinterInput(e.target.value);
                      }
                    }}
                    className="w-full bg-stone-50 border border-stone-300 rounded-lg px-2.5 py-2 text-xs font-bold text-stone-800 focus:ring-2 focus:ring-orange-500 outline-none cursor-pointer"
                  >
                    <optgroup label="Impressoras detectadas no Windows do Caixa">
                      {agentStatus.installedPrinters.map((printerName) => (
                        <option key={printerName} value={printerName}>
                          {printerName}
                        </option>
                      ))}
                    </optgroup>
                    <option value="__CUSTOM__">Usar nome digitado abaixo ({balcaoPrinterInput})</option>
                  </select>
                )}

                <div className="space-y-1">
                  <label className="block text-[10px] font-bold text-stone-500 uppercase tracking-wide">
                    Nome da 2ª Impressora no Windows (Padrão: BALCAO)
                  </label>
                  <input
                    type="text"
                    value={balcaoPrinterInput}
                    onChange={(e) => setBalcaoPrinterInput(e.target.value)}
                    placeholder="BALCAO"
                    className="w-full font-mono text-xs font-bold bg-stone-50 border border-stone-300 rounded-lg px-3 py-2 text-stone-900 focus:ring-2 focus:ring-orange-500 outline-none"
                  />
                </div>
              </>
            ) : (
              <div className="space-y-2 pt-0.5">
                <div className="space-y-1">
                  <label className="block text-[10px] font-bold text-stone-500 uppercase tracking-wide">
                    Nome Associado da Impressora (Padrão: BALCAO)
                  </label>
                  <input
                    type="text"
                    value={balcaoPrinterInput}
                    onChange={(e) => setBalcaoPrinterInput(e.target.value)}
                    placeholder="BALCAO"
                    className="w-full font-mono text-xs font-bold bg-stone-50 border border-stone-300 rounded-lg px-3 py-2 text-stone-900 focus:ring-2 focus:ring-orange-500 outline-none"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2 space-y-1">
                    <label className="block text-[10px] font-bold text-stone-500 uppercase tracking-wide">
                      IP Fixo da Impressora {balcaoPrinterInput || 'BALCAO'}
                    </label>
                    <input
                      type="text"
                      value={networkIp}
                      onChange={(e) => setNetworkIp(e.target.value)}
                      placeholder="Ex: 192.168.0.171"
                      className="w-full font-mono text-xs font-bold bg-stone-50 border border-stone-300 rounded-lg px-3 py-2 text-stone-900 focus:ring-2 focus:ring-orange-500 outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10px] font-bold text-stone-500 uppercase tracking-wide">
                      Porta TCP
                    </label>
                    <input
                      type="number"
                      value={networkPort}
                      onChange={(e) => setNetworkPort(Number(e.target.value) || 9100)}
                      className="w-full font-mono text-xs font-bold bg-stone-50 border border-stone-300 rounded-lg px-2.5 py-2 text-stone-900 text-center focus:ring-2 focus:ring-orange-500 outline-none"
                    />
                  </div>
                </div>
                {agentStatus.isOnline && detectedBalcaoMatch && (
                  <div className="text-[10px]">
                    <span className="font-mono font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded inline-block">
                      ✓ Também detectada no Windows como: {detectedBalcaoMatch}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Barra de Salvar, Baixar .bat e Testar Impressoras */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleSaveDualPrinters}
              disabled={isSaving}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white rounded-xl text-xs font-black transition-all shadow-xs cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{isSaving ? 'Salvando...' : 'Salvar Configuração'}</span>
            </button>

            <button
              type="button"
              onClick={downloadWindowsAgentBat}
              className="px-3.5 py-2 bg-stone-900 hover:bg-black active:scale-[0.98] text-white rounded-xl text-xs font-black transition-all shadow-xs cursor-pointer flex items-center gap-1.5"
              title="Baixar arquivo Iniciar-Agente-Balbec.bat para impressão automática nas impressoras CLIENTE e BALCAO"
            >
              <Download className="w-3.5 h-3.5 text-amber-400" />
              <span>Baixar Iniciar-Agente-Balbec.bat</span>
            </button>

            <button
              type="button"
              onClick={handleCopyPowerShellCommand}
              className="px-3 py-2 bg-white hover:bg-stone-100 text-stone-800 border border-stone-300 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5"
              title="Copia o comando para abrir a janela do agente no PowerShell do Windows 11"
            >
              {copiedPsCommand ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-stone-600" />
              )}
              <span>{copiedPsCommand ? 'Copiado!' : 'Comando PowerShell'}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => handleTriggerAgentTest('active')}
              disabled={isTriggeringAgentTest !== null || (!clientePrinterEnabled && !balcaoPrinterEnabled)}
              className="px-3.5 py-2 bg-orange-600 hover:bg-orange-700 active:scale-[0.98] text-white rounded-xl text-xs font-black transition-all shadow-xs cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
            >
              <Activity className="w-3.5 h-3.5" />
              <span>
                {isTriggeringAgentTest === 'active'
                  ? 'Enviando...'
                  : clientePrinterEnabled && balcaoPrinterEnabled
                    ? 'Testar CLIENTE + BALCAO'
                    : clientePrinterEnabled
                      ? `Testar ${clientePrinterInput} (1 via)`
                      : `Testar ${balcaoPrinterInput} (1 via)`}
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleTriggerAgentTest('cliente')}
              disabled={isTriggeringAgentTest !== null}
              className="px-2.5 py-2 bg-white hover:bg-blue-50 text-blue-800 border border-blue-200 rounded-xl text-[11px] font-bold transition-all cursor-pointer disabled:opacity-50"
              title="Testa apenas a impressora CLIENTE (1 Via Cliente Completa com valores e assinatura)"
            >
              {isTriggeringAgentTest === 'cliente' ? '...' : 'Só CLIENTE'}
            </button>

            <button
              type="button"
              onClick={() => handleTriggerAgentTest('balcao')}
              disabled={isTriggeringAgentTest !== null}
              className="px-2.5 py-2 bg-white hover:bg-orange-50 text-orange-800 border border-orange-200 rounded-xl text-[11px] font-bold transition-all cursor-pointer disabled:opacity-50"
              title="Testa apenas a impressora BALCAO (1 Via Balcão Resumida sem valores)"
            >
              {isTriggeringAgentTest === 'balcao' ? '...' : 'Só BALCAO'}
            </button>

            <button
              type="button"
              onClick={() => setShowAgentDetails(!showAgentDetails)}
              className="p-2 text-stone-600 hover:text-stone-900 hover:bg-stone-200/60 rounded-xl transition-all cursor-pointer"
              title="Como usar o .bat com as impressoras CLIENTE e BALCAO"
            >
              {showAgentDetails ? <ChevronUp className="w-4 h-4" /> : <HelpCircle className="w-4 h-4 text-stone-500" />}
            </button>
          </div>
        </div>

        {/* Histórico em tempo real dos últimos disparos do Agente */}
        {agentStatus.recentJobs && agentStatus.recentJobs.length > 0 && (
          <div className="bg-white/90 rounded-xl border border-stone-200 p-3 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-bold text-stone-600">
              <span>Últimas impressões automáticas pelo Agente (.bat)</span>
              <span className="font-mono text-stone-500">
                Total: {agentStatus.totalPrinted || 0} • Na fila: {agentStatus.pendingCount || 0}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {[...agentStatus.recentJobs].reverse().slice(0, 6).map((job) => (
                <div
                  key={job.id}
                  className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11px] border ${
                    job.status === 'printed'
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                      : 'bg-red-50/70 border-red-200 text-red-900'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    {job.status === 'printed' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                    )}
                    <span className={`px-1.5 py-0.5 rounded font-black text-[9px] uppercase shrink-0 ${
                      job.targetRole === 'balcao'
                        ? 'bg-orange-100 text-orange-800'
                        : 'bg-blue-100 text-blue-800'
                    }`}>
                      {job.targetRole === 'balcao' ? 'BALCAO' : 'CLIENTE'}
                    </span>
                    <span className="font-bold truncate">#{job.orderNumber}</span>
                    <span className="text-stone-600 truncate">{job.targetLabel}</span>
                  </div>
                  {job.error && (
                    <span className="text-[10px] text-red-700 font-semibold truncate max-w-[140px]" title={job.error}>
                      {job.error}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Instruções passo a passo */}
        {showAgentDetails && (
          <div className="pt-3 border-t border-stone-200/70 text-xs text-stone-800 space-y-2.5">
            <div className="font-black text-stone-900">
              Como funciona com as duas impressoras (instalando uma por vez):
            </div>
            <ol className="list-decimal list-inside space-y-1.5 text-stone-700 leading-relaxed">
              <li>
                <strong>Impressora 1 (CLIENTE — USB):</strong> renomeie sua impressora USB no Windows para <code>CLIENTE</code>. Ela recebe automaticamente <strong>1 Via Cliente (completa</strong> com valores, total, pagamento e assinatura).
              </li>
              <li>
                <strong>Impressora 2 (BALCAO — Rede {networkIp}:{networkPort}):</strong> associada ao nome <code>BALCAO</code> e IP <code>{networkIp}</code>. Ela recebe automaticamente <strong>1 Via Balcão (resumida</strong> para separação). Se ainda não estiver ligada, você pode desligar a chave dela acima a qualquer momento.
              </li>
              <li>
                <strong>Permissão automática no Windows:</strong> o novo arquivo <code>Iniciar-Agente-Balbec.bat</code> já solicita permissão de <strong>Administrador</strong> automaticamente ao dar duplo clique para não fechar sozinho nem ser bloqueado. Se preferir, também pode usar o botão <strong>"Comando PowerShell"</strong>.
              </li>
            </ol>
            <div className="bg-stone-900 text-amber-300 font-mono text-[11px] p-2.5 rounded-lg break-all select-all">
              {getWindowsAgentPowerShellCommand()}
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 bg-white/70 p-1.5 rounded-xl border border-orange-200">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setConnectionType('network');
              if (onUpdateStoreInfo) onUpdateStoreInfo({ printerConnectionType: 'network' });
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              connectionType === 'network'
                ? 'bg-orange-600 text-white shadow-xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <Network className="w-3.5 h-3.5" />
            <span>Impressora de Rede (por IP)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setConnectionType('windows');
              if (onUpdateStoreInfo) onUpdateStoreInfo({ printerConnectionType: 'windows' });
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              connectionType === 'windows'
                ? 'bg-orange-600 text-white shadow-xs'
                : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Driver Windows / USB Local</span>
          </button>
        </div>

        <div className="text-[11px] font-bold text-stone-700 hidden sm:flex items-center gap-1">
          <span>Destino Atual:</span>
          <span className="text-orange-700 font-mono bg-orange-100/70 px-2 py-0.5 rounded-md">
            {activePrinter.name}
          </span>
        </div>
      </div>

      {/* Conteúdo do Modo: Rede por IP */}
      {connectionType === 'network' ? (
        <div className="bg-white/95 p-4 rounded-xl border border-orange-200 shadow-xs space-y-3">
          <div className="bg-amber-50 border border-amber-300 p-3 rounded-xl text-xs text-amber-900 space-y-1.5">
            <div className="font-black text-amber-950 flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>Por que a impressora pode ignorar o IP e imprimir na padrão do Windows?</span>
            </div>
            <p className="leading-relaxed">
              O Google Chrome no Windows envia os trabalhos de impressão para a <strong>Impressora Padrão do Windows</strong>. Se você preencheu o IP acima, o Windows precisa ter a porta TCP/IP instalada para redirecionar o tráfego corretamente para a impressora térmica.
            </p>
            <p className="font-bold text-amber-900">
              👉 Clique no botão <strong>"Instalar Porta TCP/IP no Windows (.bat)"</strong> abaixo para que o Windows reconheça este IP e o defina como padrão.
            </p>
          </div>

          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex-1 min-w-0">
              <label className="block text-xs font-black text-stone-800 mb-1 flex items-center gap-1.5">
                <Globe className="w-4 h-4 text-orange-600" />
                <span>Endereço IP da Impressora de Cupom na Rede:</span>
                <span className="text-orange-600 font-mono">[{networkIp}:{networkPort}]</span>
              </label>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                  type="text"
                  placeholder="Ex: 192.168.0.171"
                  value={networkIp}
                  onChange={(e) => setNetworkIp(e.target.value)}
                  className="w-full sm:w-64 font-mono font-bold bg-stone-50 border border-orange-300 rounded-xl px-3 py-2 text-xs text-stone-900 focus:ring-2 focus:ring-orange-500 outline-none"
                />

                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-stone-500">Porta:</span>
                  <input
                    type="number"
                    value={networkPort}
                    onChange={(e) => setNetworkPort(Number(e.target.value) || 9100)}
                    className="w-20 font-mono font-bold bg-stone-50 border border-stone-300 rounded-xl px-2 py-2 text-xs text-stone-900 text-center focus:ring-2 focus:ring-orange-500 outline-none"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSaveNetworkPrinter}
                    disabled={isSaving || !networkIp.trim()}
                    className="px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer disabled:opacity-50 flex items-center gap-1 shrink-0"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Salvar e Fixar como Padrão</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleTestNetworkIp}
                    disabled={isTestingNetIp || !networkIp.trim()}
                    className="px-3 py-2 bg-stone-900 hover:bg-stone-800 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer disabled:opacity-50 flex items-center gap-1 shrink-0"
                  >
                    <Wifi className="w-3.5 h-3.5 text-orange-400" />
                    <span>{isTestingNetIp ? 'Conectando...' : 'Testar Conexão IP'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Toggle de Auto-Impressão */}
            <div className="shrink-0 p-3 bg-stone-50 rounded-xl border border-stone-200 flex items-center gap-3">
              <div className="flex flex-col">
                <span className="text-xs font-black text-stone-900 flex items-center gap-1">
                  <Zap className="w-3.5 h-3.5 text-amber-600 fill-amber-500" />
                  Impressão Automática
                </span>
                <span className="text-[10px] text-stone-500">Imprimir na hora ao chegar pedido</span>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={isAutoPrint}
                  onChange={(e) => handleToggleAutoPrint(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-stone-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-stone-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-orange-600"></div>
              </label>
            </div>
          </div>

          {/* Ações e Ferramentas para Impressora de Rede */}
          <div className="pt-2 border-t border-stone-100 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  downloadWindowsNetworkPrinterScript(
                    networkIp || '192.168.0.171',
                    selectedPrinterName || 'Impressora Cupom Rede'
                  );
                }}
                className="px-3 py-1.5 bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-200 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
                title="Gera um instalador .bat para configurar a porta de rede Standard TCP/IP no Windows"
              >
                <Download className="w-3.5 h-3.5 text-orange-600" />
                <span>Instalar Porta TCP/IP no Windows (.bat)</span>
              </button>

              <button
                type="button"
                onClick={downloadChromeKioskShortcut}
                className="px-3 py-1.5 bg-stone-100 hover:bg-stone-200 text-stone-700 border border-stone-300 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
                title="Baixa um atalho do Windows para abrir o sistema em modo direto sem diálogo de confirmação"
              >
                <Download className="w-3.5 h-3.5 text-stone-600" />
                <span>Atalho Sem Diálogo (--kiosk-printing)</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowInstructions(!showInstructions)}
              className="text-stone-600 hover:text-stone-900 text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5 text-orange-500" />
              <span>Como funciona a impressora por IP</span>
              {showInstructions ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      ) : (
        /* Conteúdo do Modo: Driver Windows / USB Local */
        <div className="bg-white/90 p-4 rounded-xl border border-orange-200 shadow-xs space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex-1 min-w-0">
              <label className="block text-xs font-black text-stone-800 mb-1 flex items-center gap-1.5">
                <span>Impressora de Cupom Selecionada para Este Computador:</span>
                <span className="text-orange-600 font-bold font-mono">[{activePrinter.name}]</span>
              </label>

              {!isEditingCustom ? (
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <select
                    value={selectedPrinterName}
                    onChange={(e) => {
                      if (e.target.value === 'custom') {
                        setIsEditingCustom(true);
                      } else {
                        handleSavePrinterChoice(e.target.value);
                      }
                    }}
                    className="w-full sm:w-80 bg-stone-50 border border-stone-300 rounded-xl px-3 py-2 text-xs font-bold text-stone-800 focus:ring-2 focus:ring-orange-500 focus:border-transparent outline-none cursor-pointer"
                  >
                    <optgroup label="Impressoras Cadastradas">
                      {configuredList.map((p: any) => (
                        <option key={p.id} value={p.name}>
                          {p.name} ({p.model || 'Térmica'})
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Outras Opções">
                      <option value="custom">✏️ Digitar outro nome exato da impressora no Windows...</option>
                    </optgroup>
                  </select>

                  <button
                    type="button"
                    onClick={() => setIsEditingCustom(true)}
                    className="px-3 py-2 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-xl text-xs font-bold transition-colors cursor-pointer shrink-0"
                  >
                    Alterar Nome / Digitar Manual
                  </button>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="text"
                    placeholder="Ex: Elgin i9, EPSON TM-T20, Bematech..."
                    value={customPrinterInput}
                    onChange={(e) => setCustomPrinterInput(e.target.value)}
                    className="flex-1 max-w-md bg-stone-50 border border-orange-400 rounded-xl px-3 py-2 text-xs font-bold text-stone-800 focus:ring-2 focus:ring-orange-500 outline-none"
                    autoFocus
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleSavePrinterChoice(customPrinterInput)}
                      disabled={isSaving || !customPrinterInput.trim()}
                      className="px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer disabled:opacity-50 flex items-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5" /> Salvar e Fixar
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEditingCustom(false)}
                      className="px-3 py-2 bg-stone-200 hover:bg-stone-300 text-stone-700 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Toggle de Auto-Impressão */}
            <div className="shrink-0 p-3 bg-stone-50 rounded-xl border border-stone-200 flex items-center gap-3">
              <div className="flex flex-col">
                <span className="text-xs font-black text-stone-900 flex items-center gap-1">
                  <Zap className="w-3.5 h-3.5 text-amber-600 fill-amber-500" />
                  Impressão Automática
                </span>
                <span className="text-[10px] text-stone-500">Imprimir na hora ao chegar pedido</span>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={isAutoPrint}
                  onChange={(e) => handleToggleAutoPrint(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-stone-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-stone-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-orange-600"></div>
              </label>
            </div>
          </div>

          {/* Garantia Anti-Erro & Ações */}
          <div className="pt-2 border-t border-stone-100 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 flex-wrap">
              {/* Opção Web Serial Direto */}
              {isWebSerialSupported() && (
                <button
                  type="button"
                  onClick={handleConnectSerial}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                    isSerialConnected
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                      : 'bg-stone-100 hover:bg-stone-200 text-stone-700 border-stone-300'
                  }`}
                  title="Conecta o cabo USB/Serial diretamente à impressora térmica, imprimindo sem abrir telas"
                >
                  <Usb className="w-3.5 h-3.5 text-stone-600" />
                  <span>{isSerialConnected ? 'Cabo USB Conectado (ESC/POS Direto)' : 'Conectar Cabo USB Direto'}</span>
                </button>
              )}

              {/* Download do Atalho Kiosk do Windows */}
              <button
                type="button"
                onClick={downloadChromeKioskShortcut}
                className="px-3 py-1.5 bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-200 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
                title="Baixa um atalho pronto do Windows para abrir o sistema com impressão direta sem janela de diálogo"
              >
                <Download className="w-3.5 h-3.5 text-orange-600" />
                <span>Baixar Atalho Windows Sem Diálogo (--kiosk-printing)</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowInstructions(!showInstructions)}
              className="text-stone-600 hover:text-stone-900 text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5 text-orange-500" />
              <span>Como garantir que a operadora nunca erre a impressora</span>
              {showInstructions ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      )}

      {/* Guia Rápido Passo-a-Passo */}
      {showInstructions && (
        <div className="bg-white p-4 rounded-xl border border-stone-200 text-xs text-stone-700 space-y-3 animate-in fade-in duration-200">
          <div className="font-bold text-stone-900 flex items-center gap-2">
            <Lock className="w-4 h-4 text-orange-600" />
            <span>Vantagens e Como Configurar a Impressora de Rede por IP:</span>
          </div>

          <ol className="list-decimal pl-5 space-y-2 text-stone-600 leading-relaxed">
            <li>
              <strong>Mais Assertivo (Por IP):</strong> Com o IP definido (ex: <code>{networkIp}</code> na porta <code>{networkPort}</code>), os pedidos do site são enviados diretamente ao endereço fixo da impressora, eliminando qualquer risco da operadora se confundir com outras impressoras instaladas no computador.
            </li>
            <li>
              <strong>Porta Standard TCP/IP no Windows:</strong> Caso queira que o próprio Windows também imprima sempre nela, clique em <em>"Instalar Porta TCP/IP no Windows (.bat)"</em>. O script configura a porta de rede no Windows automaticamente.
            </li>
            <li>
              <strong>Aviso Visual no Cupom:</strong> O sistema coloca no cabeçalho do cupom impresso a identificação <code>🖨️ DESTINO: IMPRESSORA DE REDE ({networkIp}:{networkPort})</code>.
            </li>
            <li>
              <strong>Modo Sem Janelas (Kiosk Printing):</strong> Com a impressão automática ligada e o atalho Kiosk, ao chegar um novo pedido ele é impresso diretamente sem abrir caixas de diálogo na tela.
            </li>
          </ol>
        </div>
      )}

      {/* Seção de Separação Total entre Impressão de TOTEM e IMPRESSÃO DE MESA / WINDOWS */}
      <div className="bg-white/95 border border-orange-200 rounded-xl p-4 shadow-2xs space-y-4">
        <div className="flex items-center justify-between border-b border-stone-200 pb-2.5">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-orange-600" />
            <h4 className="text-xs sm:text-sm font-black text-stone-900">
              Formatação de Cupom Separada (Totem vs. Consumo na Mesa / Caixa)
            </h4>
          </div>
          <span className="text-[10px] bg-emerald-100 text-emerald-800 font-bold px-2 py-0.5 rounded-full">
            Configurações Decopladas
          </span>
        </div>

        <p className="text-xs text-stone-600">
          Altere as configurações de vias, corte e tamanho em branco do <strong>Consumo na Mesa / Caixa</strong> sem afetar nada do <strong>Totem</strong> que já está configurado.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Card 1: TOTEM */}
          <div className="bg-amber-50/70 border border-amber-300/80 rounded-xl p-3.5 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-amber-200/80">
              <span className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                📱 1. Impressora do TOTEM (Térmica Direta)
              </span>
              <span className="text-[10px] bg-amber-200 text-amber-900 font-bold px-1.5 py-0.5 rounded">
                Autoatendimento
              </span>
            </div>

            {/* Vias Totem */}
            <div>
              <label className="block text-[11px] font-bold text-stone-700 mb-1">Número de Vias:</label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => onUpdateStoreInfo?.({ totemPrinterCopies: 2 })}
                  className={`px-2.5 py-1.5 text-xs font-bold rounded-lg border transition-all cursor-pointer ${
                    (storeInfo?.totemPrinterCopies ?? 2) === 2
                      ? 'bg-orange-600 text-white border-orange-600 shadow-2xs'
                      : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
                  }`}
                >
                  2 Vias (Cliente + Balcão) [Padrão]
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateStoreInfo?.({ totemPrinterCopies: 1 })}
                  className={`px-2.5 py-1.5 text-xs font-bold rounded-lg border transition-all cursor-pointer ${
                    storeInfo?.totemPrinterCopies === 1
                      ? 'bg-orange-600 text-white border-orange-600 shadow-2xs'
                      : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
                  }`}
                >
                  1 Via Única
                </button>
              </div>
            </div>

            {/* Corte Totem */}
            <div>
              <label className="block text-[11px] font-bold text-stone-700 mb-1">Guilhotina / Corte:</label>
              <select
                value={storeInfo?.totemPrinterCutMode || 'partial'}
                onChange={(e) => onUpdateStoreInfo?.({ totemPrinterCutMode: e.target.value as any })}
                className="w-full bg-white border border-stone-300 rounded-lg px-2.5 py-1.5 text-xs font-bold text-stone-800 outline-none focus:ring-2 focus:ring-orange-500 cursor-pointer"
              >
                <option value="partial">1 Picote Parcial (Recomendado)</option>
                <option value="full">1 Corte Total</option>
                <option value="none">Sem Corte no Código</option>
              </select>
            </div>

            {/* Espaço no final Totem */}
            <div>
              <label className="block text-[11px] font-bold text-stone-700 mb-1">Espaço em Branco no Final (Avanço):</label>
              <select
                value={storeInfo?.totemPrinterBottomSpaceCm ?? 2.5}
                onChange={(e) => onUpdateStoreInfo?.({ totemPrinterBottomSpaceCm: Number(e.target.value) })}
                className="w-full bg-white border border-stone-300 rounded-lg px-2.5 py-1.5 text-xs font-bold text-stone-800 outline-none focus:ring-2 focus:ring-orange-500 cursor-pointer"
              >
                <option value={1.5}>1.5 cm (Muito Curto)</option>
                <option value={2.5}>2.5 cm (Ideal para Totem)</option>
                <option value={4.0}>4.0 cm (Médio)</option>
                <option value={6.0}>6.0 cm (Longo)</option>
              </select>
            </div>
          </div>

          {/* Card 2: WINDOWS / CONSUMO NA MESA */}
          <div className="bg-blue-50/70 border border-blue-300/80 rounded-xl p-3.5 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-blue-200/80">
              <span className="text-xs font-black text-blue-950 flex items-center gap-1.5">
                🖥️ 2. Impressora MESA / CAIXA (Windows / Rede IP 192.168.0.171)
              </span>
              <span className="text-[10px] bg-blue-200 text-blue-900 font-bold px-1.5 py-0.5 rounded">
                Consumo na Mesa
              </span>
            </div>

            {/* Vias Mesa/Windows */}
            <div>
              <label className="block text-[11px] font-bold text-stone-700 mb-1">Número de Vias:</label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => onUpdateStoreInfo?.({ windowsPrinterCopies: 1 })}
                  className={`px-2.5 py-1.5 text-xs font-bold rounded-lg border transition-all cursor-pointer ${
                    storeInfo?.windowsPrinterCopies === 1
                      ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                      : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
                  }`}
                >
                  1 Via Única
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateStoreInfo?.({ windowsPrinterCopies: 2 })}
                  className={`px-2.5 py-1.5 text-xs font-bold rounded-lg border transition-all cursor-pointer ${
                    (storeInfo?.windowsPrinterCopies ?? 2) === 2
                      ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                      : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
                  }`}
                >
                  2 Vias (Cliente + Atendente)
                </button>
              </div>
            </div>

            {/* Corte Mesa/Windows */}
            <div>
              <label className="block text-[11px] font-bold text-stone-700 mb-1">Guilhotina / Corte:</label>
              <select
                value={storeInfo?.windowsPrinterCutMode || 'partial'}
                onChange={(e) => onUpdateStoreInfo?.({ windowsPrinterCutMode: e.target.value as any })}
                className="w-full bg-white border border-stone-300 rounded-lg px-2.5 py-1.5 text-xs font-bold text-stone-800 outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
              >
                <option value="partial">1 Picote Parcial (Recomendado)</option>
                <option value="full">1 Corte Total</option>
                <option value="none">Sem Corte no Código</option>
              </select>
            </div>

            {/* Espaço no final Mesa/Windows */}
            <div>
              <label className="block text-[11px] font-bold text-stone-700 mb-1">Espaço em Branco no Final (Avanço p/ Observações):</label>
              <select
                value={storeInfo?.windowsPrinterBottomSpaceCm ?? 8.0}
                onChange={(e) => onUpdateStoreInfo?.({ windowsPrinterBottomSpaceCm: Number(e.target.value) })}
                className="w-full bg-white border border-stone-300 rounded-lg px-2.5 py-1.5 text-xs font-bold text-stone-800 outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
              >
                <option value={4.0}>4.0 cm (Padrão Curto)</option>
                <option value={6.0}>6.0 cm (Médio)</option>
                <option value={8.0}>8.0 cm (Ideal / 8 Centímetros p/ Observações)</option>
                <option value={10.0}>10.0 cm (Extra Amplo)</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Seção Dedicada: Gaveta de Dinheiro do Caixa (Conector RJ-11 / Impressora Térmica) */}
      <div className="bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50 border-2 border-emerald-300 rounded-xl p-4 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-black text-lg shrink-0 shadow-xs">
              <Coins className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-black text-sm text-stone-900">
                  Gaveta de Dinheiro do Caixa (Conector RJ-11 / Impressora Térmica)
                </span>
                <span className="text-[10px] bg-emerald-200 text-emerald-900 font-bold px-2 py-0.5 rounded-full border border-emerald-300">
                  Conexão Direta na Impressora
                </span>
              </div>
              <p className="text-xs text-stone-700 mt-1 leading-relaxed">
                A gaveta de dinheiro <strong>não se conecta diretamente ao computador</strong> (ela não tem porta USB). Ela se liga diretamente na porta traseira da impressora de cupom (porta identificada como <strong>"DK"</strong>, <strong>"Drawer"</strong> ou ícone de gaveta). É a impressora que manda o pulso elétrico para a gaveta abrir!
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              onClick={handleOpenCashDrawer}
              disabled={isTestingDrawer}
              className="px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 active:scale-95 text-white rounded-xl text-xs font-black transition-all shadow-md cursor-pointer flex items-center gap-2 disabled:opacity-50"
              title="Envia comando ESC/POS com pulso elétrico para a porta RJ-11 da impressora abrir a gaveta"
            >
              <Zap className="w-4 h-4 text-amber-300 fill-amber-300" />
              <span>{isTestingDrawer ? 'Enviando Pulso...' : '⚡ Testar Abertura da Gaveta'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowDrawerGuide(!showDrawerGuide)}
              className="p-2 text-stone-600 hover:text-stone-900 hover:bg-stone-200/50 rounded-xl transition-all cursor-pointer"
              title="Como configurar no Windows para abrir automaticamente"
            >
              {showDrawerGuide ? <ChevronUp className="w-4 h-4" /> : <HelpCircle className="w-4 h-4 text-emerald-700" />}
            </button>
          </div>
        </div>

        {/* Guia Didático de Configuração da Gaveta */}
        {showDrawerGuide && (
          <div className="mt-3 pt-3 border-t border-emerald-200/80 text-xs text-stone-800 space-y-3 bg-white/90 p-4 rounded-xl">
            <div className="font-black text-stone-900 flex items-center gap-1.5 text-xs sm:text-sm">
              <span>💡 Como funciona e como configurar para abrir automaticamente no Windows:</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px] leading-relaxed">
              <div className="bg-emerald-50/70 p-3 rounded-lg border border-emerald-200">
                <strong className="text-emerald-950 font-bold block mb-1">1. Conexão Física (Cabo RJ-11):</strong>
                O conector da gaveta parece um plugue de telefone. Conecte-o na parte de trás da impressora térmica (porta <strong>"DK" - Drawer Kick-out</strong>). A gaveta possui uma mola de empuxo e uma trava acionada por eletroímã (solenoide de 12V ou 24V).
              </div>

              <div className="bg-emerald-50/70 p-3 rounded-lg border border-emerald-200">
                <strong className="text-emerald-950 font-bold block mb-1">2. Quem manda a ordem para abrir?</strong>
                O <strong>driver do Windows</strong> ou o <strong>próprio sistema</strong>! Ao imprimir o cupom, um comando envia o sinal elétrico para a porta RJ-11, liberando a mola da gaveta instantaneamente.
              </div>
            </div>

            <div className="bg-stone-50 p-3.5 rounded-lg border border-stone-200 space-y-2 text-[11px]">
              <strong className="text-stone-900 font-bold block">Passo a passo no Windows para abrir automaticamente ao imprimir qualquer cupom:</strong>
              <ol className="list-decimal pl-5 space-y-1.5 text-stone-700">
                <li>No computador do Caixa, abra o <strong>Painel de Controle ➔ Dispositivos e Impressoras</strong>.</li>
                <li>Clique com o <strong>botão direito</strong> na impressora EPSON / Elgin do caixa e escolha <strong>Propriedades da Impressora</strong>.</li>
                <li>Acesse a aba <strong>Configurações do Dispositivo</strong> (ou <em>Preferências de Impressão ➔ Recursos Avançados / Cash Drawer</em>).</li>
                <li>Procure pelo item <strong>"Gaveta de Dinheiro" (Cash Drawer)</strong>.</li>
                <li>Altere para <strong>"Abrir antes de imprimir"</strong> ou <strong>"Abrir após imprimir"</strong> e clique em <strong>Aplicar / OK</strong>.</li>
                <li>Pronto! Sempre que o Caixa imprimir uma venda, a gaveta abrirá sozinha.</li>
              </ol>
            </div>
          </div>
        )}
      </div>

      {/* Seção Dedicada: Aviso Sonoro ao Imprimir (Epson TM-T20X e Computador) */}
      <div className="bg-gradient-to-r from-blue-50 via-indigo-50 to-blue-50 border-2 border-blue-300 rounded-xl p-4 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center font-black text-lg shrink-0 shadow-xs">
              <Volume2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-black text-sm text-stone-900">
                  Aviso Sonoro ao Imprimir Pedido (Epson TM-T20X)
                </span>
                <span className="text-[10px] bg-blue-200 text-blue-900 font-bold px-2 py-0.5 rounded-full border border-blue-300">
                  Áudio Ativo no Sistema
                </span>
              </div>
              <p className="text-xs text-stone-700 mt-1 leading-relaxed">
                A <strong>Epson TM-T20X</strong> não tem alto-falante interno de fábrica (apenas o som mecânico da guilhotina cortando o papel). Por isso, o sistema BALBEC agora toca automaticamente um <strong>aviso sonoro nítido (bip duplo de restaurante)</strong> pelas caixas de som do computador a cada impressão!
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => {
                playPrintBeepSound();
                setFeedbackMsg({
                  type: 'success',
                  text: 'Som de impressão tocado! Este mesmo alerta sonoro toca a cada impressão disparada no Caixa.'
                });
                setTimeout(() => setFeedbackMsg(null), 5000);
              }}
              className="px-4 py-2.5 bg-blue-700 hover:bg-blue-800 active:scale-95 text-white rounded-xl text-xs font-black transition-all shadow-md cursor-pointer flex items-center gap-2"
              title="Testar o som que o computador emite a cada cupom impresso"
            >
              <Volume2 className="w-4 h-4 text-amber-300" />
              <span>🔊 Testar Som de Impressão</span>
            </button>
          </div>
        </div>

        <div className="bg-white/80 p-3.5 rounded-xl border border-blue-200 text-[11px] text-stone-700 space-y-2 leading-relaxed">
          <strong className="text-blue-950 font-bold block text-xs">
            Como ter aviso sonoro na Epson TM-T20X (Opções disponíveis):
          </strong>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="bg-blue-50/60 p-2.5 rounded-lg border border-blue-200">
              <span className="font-bold text-blue-950 block mb-0.5">Opção 1: Som pelo Computador (Já Ativo e Gratuito)</span>
              O sistema dispara um chime sonoro pelo alto-falante do PC do caixa a cada impressão. Você pode ajustar o volume diretamente nas caixinhas de som do computador, garantindo som alto sem conflito com a gaveta de dinheiro.
            </div>
            <div className="bg-blue-50/60 p-2.5 rounded-lg border border-blue-200">
              <span className="font-bold text-blue-950 block mb-0.5">Opção 2: Buzzer Físico Epson (OT-BZ20)</span>
              A Epson comercializa um acessório chamado <strong>Buzzer OT-BZ20</strong>. Ele se conecta na porta traseira RJ-11 da impressora. <em>Atenção:</em> se a gaveta de dinheiro já estiver ocupando o plug RJ-11, é necessário um adaptador divisor Y de cabo RJ-11.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
