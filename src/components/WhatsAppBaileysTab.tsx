import React, { useState, useEffect, useCallback } from 'react';
import {
  MessageCircle,
  QrCode,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Send,
  LogOut,
  Smartphone,
  Clock,
  Trash2,
  ShieldCheck,
  AlertTriangle,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { auth } from '../firebase';

interface WhatsAppRule {
  id: string;
  label: string;
  trigger: string;
}

interface WhatsAppStatusResponse {
  status: 'disconnected' | 'connecting' | 'qr' | 'connected' | 'reconnecting';
  isConnected: boolean;
  qrCodeDataUrl: string | null;
  qrGeneratedAt: number | null;
  connectedPhone: string | null;
  connectedName: string | null;
  connectedSince: number | null;
  lastError: string | null;
  reconnectAttempt: number;
  queueLength: number;
  whatsappAutoSendEnabled: boolean;
  cloudBackupActive?: boolean;
  lastCloudBackupAt?: number | null;
  persistenceSource?: 'firestore' | 'postgres' | 'disk' | 'none';
  stats: {
    totalLogs: number;
    sent: number;
    failed: number;
  };
  rules: WhatsAppRule[];
}

interface WhatsAppLogEntry {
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

const TEST_TEMPLATES = [
  { value: 'custom', label: 'Mensagem de Teste Padrão / Personalizada' },
  { value: 'pending', label: 'Pedido Recebido (Na fila)' },
  { value: 'pending_payment', label: 'Pedido Recebido (Aguardando Financeiro)' },
  { value: 'payment_confirmed', label: 'Pagamento Confirmado' },
  { value: 'preparing', label: 'Em Preparo na Cozinha' },
  { value: 'ready', label: 'Pedido Pronto no Balcão' },
  { value: 'completed', label: 'Pedido Finalizado / Entregue' },
  { value: 'cancelled', label: 'Pedido Cancelado' },
  { value: 'reminder_90min', label: 'Aviso 90 Minutos Antes' },
  { value: 'scheduled_reminder', label: 'Lembrete Diário de Agendamento (3x/dia)' },
  { value: 'frozen_48h', label: 'Aviso Congelados (Prazo 48h)' },
];

const EVENT_LABELS: Record<string, string> = {
  pedido_recebido: 'Pedido Recebido',
  pedido_recebido_financeiro: 'Pedido (Aguard. Financeiro)',
  pagamento_confirmado: 'Pagamento Confirmado',
  status_preparing: 'Em Preparo',
  status_ready: 'Pedido Pronto',
  status_ready_for_pickup: 'Pronto p/ Retirada',
  status_ready_for_delivery: 'Pronto p/ Retirada',
  status_out_for_delivery: 'Pronto p/ Retirada',
  status_completed: 'Finalizado',
  status_cancelled: 'Cancelado',
  lembrete_90min: 'Aviso 90 Minutos',
  lembrete_agendamento_slot_1_09h: 'Lembrete Agendado (Manhã)',
  lembrete_agendamento_slot_2_12h: 'Lembrete Agendado (Almoço)',
  lembrete_agendamento_slot_3_15h: 'Lembrete Agendado (Tarde)',
  aviso_congelados_48h_slot_1_09h: 'Congelados 48h (Manhã)',
  aviso_congelados_48h_slot_2_12h: 'Congelados 48h (Almoço)',
  aviso_congelados_48h_slot_3_15h: 'Congelados 48h (Tarde)',
};

function formatPhoneDisplay(raw?: string | null): string {
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('55') && digits.length >= 12) {
    const ddd = digits.slice(2, 4);
    const local = digits.slice(4);
    if (local.length === 9) return `+55 (${ddd}) ${local.slice(0, 5)}-${local.slice(5)}`;
    if (local.length === 8) return `+55 (${ddd}) ${local.slice(0, 4)}-${local.slice(4)}`;
  }
  return `+${digits}`;
}

export const WhatsAppBaileysTab: React.FC<{ adminEmail?: string }> = ({ adminEmail }) => {
  const [waStatus, setWaStatus] = useState<WhatsAppStatusResponse | null>(null);
  const [logs, setLogs] = useState<WhatsAppLogEntry[]>([]);

  const getAdminHeaders = useCallback((): Record<string, string> => {
    let email = adminEmail || auth.currentUser?.email || '';
    if (!email) {
      try {
        const raw = localStorage.getItem('balbec_admin_session');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.email) email = String(parsed.email);
        }
      } catch {}
    }
    return {
      'Content-Type': 'application/json',
      ...(email ? { 'X-Admin-Email': email } : {}),
    };
  }, [adminEmail]);
  const [isLoading, setIsLoading] = useState(true);
  const [isActionLoading, setIsActionLoading] = useState(false);
  const [isSavingToggle, setIsSavingToggle] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Test form
  const [testPhone, setTestPhone] = useState('');
  const [testName, setTestName] = useState('Cliente Teste');
  const [testOrderId, setTestOrderId] = useState('0001');
  const [testTemplate, setTestTemplate] = useState('preparing');
  const [testCustomMsg, setTestCustomMsg] = useState('');
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{ type: 'success' | 'error'; text: string; preview?: string } | null>(null);

  const fetchStatusAndLogs = useCallback(async (silent: boolean = false) => {
    if (!silent) setIsLoading(true);
    try {
      const headers = getAdminHeaders();
      const [statusRes, logsRes] = await Promise.all([
        fetch(`/api/whatsapp/status?_t=${Date.now()}`, { headers }),
        fetch(`/api/whatsapp/logs?_t=${Date.now()}`, { headers }),
      ]);
      if (statusRes.ok) {
        const st: WhatsAppStatusResponse = await statusRes.json();
        setWaStatus(st);
      }
      if (logsRes.ok) {
        const lg = await logsRes.json();
        if (Array.isArray(lg)) setLogs(lg);
      }
    } catch (err) {
      console.warn('[WhatsApp UI] Erro ao carregar status:', err);
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, [getAdminHeaders]);

  useEffect(() => {
    fetchStatusAndLogs(false);
  }, [fetchStatusAndLogs]);

  // Fast polling during QR pairing/connecting, gentle polling otherwise
  useEffect(() => {
    const isPairing =
      waStatus?.status === 'qr' ||
      waStatus?.status === 'connecting' ||
      waStatus?.status === 'reconnecting';
    const intervalMs = isPairing ? 2500 : 8000;
    const timer = window.setInterval(() => {
      fetchStatusAndLogs(true);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [waStatus?.status, fetchStatusAndLogs]);

  const handleConnect = async (forceFreshQr: boolean = false) => {
    setIsActionLoading(true);
    setActionFeedback(null);
    try {
      const res = await fetch('/api/whatsapp/connect', {
        method: 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify({ forceFreshQr }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setWaStatus(data);
        setActionFeedback({
          type: 'success',
          text: forceFreshQr
            ? 'Gerando um novo QR Code. Aguarde alguns segundos...'
            : 'Iniciando conexão com o WhatsApp da loja...',
        });
        setTimeout(() => fetchStatusAndLogs(true), 1500);
      } else {
        setActionFeedback({ type: 'error', text: data.error || 'Falha ao iniciar conexão.' });
      }
    } catch {
      setActionFeedback({ type: 'error', text: 'Erro de conexão com o servidor.' });
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleDisconnect = async () => {
    setIsActionLoading(true);
    setActionFeedback(null);
    try {
      const res = await fetch('/api/whatsapp/disconnect', {
        method: 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify({ clearSession: true }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setWaStatus(data);
        setActionFeedback({
          type: 'success',
          text: 'WhatsApp desconectado e sessão removida. Você pode gerar um novo QR Code quando quiser.',
        });
      } else {
        setActionFeedback({ type: 'error', text: data.error || 'Falha ao desconectar.' });
      }
    } catch {
      setActionFeedback({ type: 'error', text: 'Erro de conexão com o servidor.' });
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleToggleAutoSend = async (enabled: boolean) => {
    setIsSavingToggle(true);
    try {
      const res = await fetch('/api/db/store-info', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ whatsappAutoSendEnabled: enabled }),
      });
      if (res.ok) {
        setWaStatus((prev) => (prev ? { ...prev, whatsappAutoSendEnabled: enabled } : prev));
        setActionFeedback({
          type: 'success',
          text: enabled
            ? 'Disparo automático pelo WhatsApp ATIVADO para todos os status e lembretes!'
            : 'Disparo automático pelo WhatsApp pausado temporariamente.',
        });
      }
    } catch {
      setActionFeedback({ type: 'error', text: 'Erro ao salvar configuração.' });
    } finally {
      setIsSavingToggle(false);
    }
  };

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSendingTest) return;
    setIsSendingTest(true);
    setTestFeedback(null);
    try {
      const res = await fetch('/api/whatsapp/send-test', {
        method: 'POST',
        headers: getAdminHeaders(),
        body: JSON.stringify({
          phone: testPhone,
          customerName: testName,
          orderId: testOrderId,
          templateType: testTemplate,
          message: testTemplate === 'custom' ? testCustomMsg : '',
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setTestFeedback({
          type: 'success',
          text: `Mensagem enviada com sucesso pelo WhatsApp para ${testPhone}!`,
          preview: data.sentMessage,
        });
        fetchStatusAndLogs(true);
      } else {
        setTestFeedback({
          type: 'error',
          text: data.error || 'Não foi possível enviar o teste pelo WhatsApp.',
        });
      }
    } catch {
      setTestFeedback({ type: 'error', text: 'Erro de rede ao tentar enviar o teste.' });
    } finally {
      setIsSendingTest(false);
    }
  };

  const handleClearLogs = async () => {
    try {
      await fetch('/api/whatsapp/logs/clear', { method: 'POST', headers: getAdminHeaders() });
      setLogs([]);
    } catch {}
  };

  const status = waStatus?.status || 'disconnected';
  const isConnected = status === 'connected';
  const isWaitingQr = status === 'qr' && Boolean(waStatus?.qrCodeDataUrl);
  const isConnecting = status === 'connecting' || status === 'reconnecting';

  return (
    <div className="space-y-6 pb-10">
      {/* Cabeçalho */}
      <div className="bg-white rounded-2xl border border-stone-200 shadow-xs p-5 sm:p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <MessageCircle className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-black text-stone-900">
                WhatsApp Automático (Baileys)
              </h2>
              <p className="text-sm text-stone-600 mt-0.5">
                Conecte o WhatsApp da loja via QR Code para disparar automaticamente todas as mensagens de status e lembretes para o cliente — idênticas às notificações atuais.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold border ${
                isConnected
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                  : isWaitingQr
                  ? 'bg-amber-50 text-amber-800 border-amber-300'
                  : isConnecting
                  ? 'bg-blue-50 text-blue-800 border-blue-300'
                  : 'bg-stone-100 text-stone-700 border-stone-300'
              }`}
            >
              {isConnected ? (
                <Wifi className="w-4 h-4 text-emerald-600" />
              ) : isConnecting ? (
                <RefreshCw className="w-4 h-4 text-blue-600 animate-spin" />
              ) : (
                <WifiOff className="w-4 h-4 text-stone-500" />
              )}
              {isConnected
                ? 'Conectado 24h'
                : isWaitingQr
                ? 'Aguardando Leitura do QR Code'
                : status === 'reconnecting'
                ? 'Reconectando...'
                : status === 'connecting'
                ? 'Gerando QR Code...'
                : 'Desconectado'}
            </span>

            <button
              type="button"
              onClick={() => fetchStatusAndLogs(false)}
              disabled={isLoading}
              className="p-2 rounded-xl border border-stone-200 hover:bg-stone-100 text-stone-600 transition-colors"
              title="Atualizar status"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {actionFeedback && (
          <div
            className={`mt-4 px-4 py-3 rounded-xl text-xs sm:text-sm font-medium border flex items-center gap-2 ${
              actionFeedback.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-red-50 text-red-800 border-red-200'
            }`}
          >
            {actionFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{actionFeedback.text}</span>
          </div>
        )}

        {waStatus?.lastError && !isConnected && (
          <div className="mt-3 px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
            <span>{waStatus.lastError}</span>
          </div>
        )}
      </div>

      {/* Bloco Principal: Conexão QR Code + Controle de Disparos */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Esquerda: Pareamento QR Code / Aparelho Conectado */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-stone-200 shadow-xs p-5 sm:p-6 flex flex-col justify-between space-y-5">
          <div>
            <h3 className="text-base font-bold text-stone-900 flex items-center gap-2">
              <QrCode className="w-5 h-5 text-emerald-600" />
              Conexão do WhatsApp da Loja
            </h3>
            <p className="text-xs text-stone-500 mt-1">
              A sessão fica criptografada e sincronizada na nuvem (Firestore + banco) com troca limpa de instância para permanecer conectada mesmo após deploys e reinicializações.
            </p>
          </div>

          {isConnected ? (
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-5 text-center space-y-3">
              <div className="w-14 h-14 rounded-full bg-emerald-100 text-emerald-700 mx-auto flex items-center justify-center">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div>
                <div className="text-base font-black text-emerald-900">
                  WhatsApp Conectado e Ativo!
                </div>
                {waStatus?.connectedPhone && (
                  <div className="text-sm font-bold text-emerald-800 mt-1">
                    {formatPhoneDisplay(waStatus.connectedPhone)}
                  </div>
                )}
                {waStatus?.connectedName && (
                  <div className="text-xs text-emerald-700 mt-0.5">
                    Perfil: {waStatus.connectedName}
                  </div>
                )}
                {waStatus?.connectedSince && (
                  <div className="text-[11px] text-emerald-700/80 mt-2">
                    Conectado desde {new Date(waStatus.connectedSince).toLocaleString('pt-BR')}
                  </div>
                )}
                {waStatus?.cloudBackupActive && (
                  <div className="inline-flex items-center gap-1.5 mt-2 px-2.5 py-1 rounded-lg bg-white/90 border border-emerald-200 text-[11px] font-semibold text-emerald-800">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>Sessão salva na nuvem (protegida contra deploys)</span>
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 pt-2">
                <div className="bg-white rounded-xl p-2.5 border border-emerald-200/80">
                  <div className="text-lg font-black text-emerald-700">{waStatus?.stats?.sent ?? 0}</div>
                  <div className="text-[11px] font-semibold text-stone-500">Enviadas</div>
                </div>
                <div className="bg-white rounded-xl p-2.5 border border-stone-200">
                  <div className="text-lg font-black text-stone-700">{waStatus?.stats?.failed ?? 0}</div>
                  <div className="text-[11px] font-semibold text-stone-500">Falhas</div>
                </div>
              </div>
            </div>
          ) : isWaitingQr && waStatus?.qrCodeDataUrl ? (
            <div className="flex flex-col items-center space-y-4">
              <div className="p-3 bg-white rounded-2xl border-2 border-emerald-500 shadow-md">
                <img
                  src={waStatus.qrCodeDataUrl}
                  alt="QR Code WhatsApp Baileys"
                  className="w-60 h-60 sm:w-64 sm:h-64 object-contain"
                />
              </div>
              <div className="w-full bg-stone-50 border border-stone-200 rounded-xl p-3.5 text-xs text-stone-700 space-y-1.5">
                <div className="font-bold text-stone-900 flex items-center gap-1.5">
                  <Smartphone className="w-4 h-4 text-emerald-600" />
                  Como conectar em 10 segundos:
                </div>
                <p>1. Abra o <strong>WhatsApp</strong> no celular da loja</p>
                <p>2. Vá em <strong>Aparelhos conectados</strong> &gt; <strong>Conectar um aparelho</strong></p>
                <p>3. Aponte a câmera para o QR Code acima</p>
              </div>
            </div>
          ) : isConnecting ? (
            <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-8 text-center space-y-3">
              <RefreshCw className="w-10 h-10 text-blue-600 animate-spin mx-auto" />
              <div className="text-sm font-bold text-blue-900">
                {status === 'reconnecting'
                  ? 'Reconectando sessão do WhatsApp...'
                  : 'Gerando QR Code do WhatsApp...'}
              </div>
              <p className="text-xs text-blue-700">
                Aguarde alguns segundos, o QR Code aparecerá automaticamente aqui.
              </p>
            </div>
          ) : (
            <div className="bg-stone-50 border border-dashed border-stone-300 rounded-2xl p-8 text-center space-y-3">
              <QrCode className="w-12 h-12 text-stone-400 mx-auto" />
              <div className="text-sm font-bold text-stone-800">
                Nenhum WhatsApp conectado ainda
              </div>
              <p className="text-xs text-stone-500">
                Clique no botão abaixo para gerar o QR Code e conectar o WhatsApp da loja.
              </p>
            </div>
          )}

          {/* Botões de Ação */}
          <div className="flex flex-wrap gap-2.5">
            {!isConnected ? (
              <>
                <button
                  type="button"
                  disabled={isActionLoading}
                  onClick={() => handleConnect(false)}
                  className="flex-1 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-sm py-3 px-4 rounded-xl transition-colors flex items-center justify-center gap-2 shadow-xs"
                >
                  <QrCode className="w-4 h-4" />
                  <span>{isWaitingQr ? 'Atualizar QR Code' : 'Conectar / Gerar QR Code'}</span>
                </button>
                {(isWaitingQr || isConnecting) && (
                  <button
                    type="button"
                    disabled={isActionLoading}
                    onClick={() => handleConnect(true)}
                    className="bg-stone-100 hover:bg-stone-200 text-stone-700 font-bold text-xs py-3 px-3.5 rounded-xl border border-stone-300 transition-colors"
                    title="Limpar sessão e gerar QR do zero"
                  >
                    Novo QR
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                disabled={isActionLoading}
                onClick={handleDisconnect}
                className="w-full bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-bold text-sm py-2.5 px-4 rounded-xl transition-colors flex items-center justify-center gap-2"
              >
                <LogOut className="w-4 h-4" />
                <span>Desconectar WhatsApp da Loja</span>
              </button>
            )}
          </div>
        </div>

        {/* Direita: Toggle Automático + Regras Espelhadas + Teste */}
        <div className="lg:col-span-7 space-y-6">
          {/* Controle de Disparo Automático + Regras */}
          <div className="bg-white rounded-2xl border border-stone-200 shadow-xs p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-stone-900 flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-emerald-600" />
                  Disparo Automático (Mesmas Regras das Notificações)
                </h3>
                <p className="text-xs text-stone-500 mt-0.5">
                  As notificações antigas continuam ativas em paralelo para você validar que tudo sai idêntico pelo WhatsApp antes de desabilitá-las.
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  disabled={isSavingToggle}
                  checked={waStatus?.whatsappAutoSendEnabled !== false}
                  onChange={(e) => handleToggleAutoSend(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-stone-300 rounded-full peer peer-checked:bg-emerald-600 transition-colors after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-full"></div>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              {(waStatus?.rules || []).map((rule) => (
                <div
                  key={rule.id}
                  className="bg-stone-50 border border-stone-200/80 rounded-xl px-3.5 py-2.5 flex items-start gap-2.5"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-bold text-stone-800">{rule.label}</div>
                    <div className="text-[11px] text-stone-500 leading-snug">{rule.trigger}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Envio de Teste pelo WhatsApp */}
          <form
            onSubmit={handleSendTest}
            className="bg-white rounded-2xl border border-stone-200 shadow-xs p-5 sm:p-6 space-y-4"
          >
            <div>
              <h3 className="text-base font-bold text-stone-900 flex items-center gap-2">
                <Send className="w-4 h-4 text-emerald-600" />
                Testar Envio pelo WhatsApp
              </h3>
              <p className="text-xs text-stone-500 mt-0.5">
                Escolha qualquer regra de status/lembrete abaixo e envie uma mensagem real para o seu número para conferir o formato.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-bold text-stone-700 mb-1">
                  WhatsApp Destino (com DDD)
                </label>
                <input
                  type="text"
                  required
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                  placeholder="34 99999-8888"
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-stone-700 mb-1">
                  Nome do Cliente
                </label>
                <input
                  type="text"
                  value={testName}
                  onChange={(e) => setTestName(e.target.value)}
                  placeholder="Cliente Teste"
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-stone-700 mb-1">
                  Nº Pedido Exemplo
                </label>
                <input
                  type="text"
                  value={testOrderId}
                  onChange={(e) => setTestOrderId(e.target.value)}
                  placeholder="0001"
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-stone-700 mb-1">
                Tipo de Mensagem / Regra para Testar
              </label>
              <select
                value={testTemplate}
                onChange={(e) => setTestTemplate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                {TEST_TEMPLATES.map((tpl) => (
                  <option key={tpl.value} value={tpl.value}>
                    {tpl.label}
                  </option>
                ))}
              </select>
            </div>

            {testTemplate === 'custom' && (
              <div>
                <label className="block text-xs font-bold text-stone-700 mb-1">
                  Mensagem Personalizada (opcional)
                </label>
                <textarea
                  rows={2}
                  value={testCustomMsg}
                  onChange={(e) => setTestCustomMsg(e.target.value)}
                  placeholder="Deixe vazio para usar o texto padrão de teste da BALBEC..."
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            )}

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-stone-500">
                {isConnected
                  ? 'Pronto para envio imediato.'
                  : 'Conecte o QR Code ao lado antes de enviar o teste.'}
              </span>
              <button
                type="submit"
                disabled={isSendingTest || !isConnected}
                className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs sm:text-sm py-2.5 px-5 rounded-xl transition-colors flex items-center gap-2 shrink-0"
              >
                <Send className="w-4 h-4" />
                <span>{isSendingTest ? 'Enviando...' : 'Enviar Teste no WhatsApp'}</span>
              </button>
            </div>

            {testFeedback && (
              <div
                className={`p-3.5 rounded-xl text-xs border space-y-1.5 ${
                  testFeedback.type === 'success'
                    ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                    : 'bg-red-50 text-red-800 border-red-200'
                }`}
              >
                <div className="font-bold flex items-center gap-1.5">
                  {testFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <XCircle className="w-4 h-4 text-red-600" />
                  )}
                  <span>{testFeedback.text}</span>
                </div>
                {testFeedback.preview && (
                  <pre className="whitespace-pre-wrap font-sans bg-white/80 p-2.5 rounded-lg border border-emerald-200/80 text-stone-700">
                    {testFeedback.preview}
                  </pre>
                )}
              </div>
            )}
          </form>
        </div>
      </div>

      {/* Histórico de Disparos WhatsApp */}
      <div className="bg-white rounded-2xl border border-stone-200 shadow-xs p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-stone-900 flex items-center gap-2">
              <Clock className="w-4 h-4 text-emerald-600" />
              Histórico de Mensagens WhatsApp ({logs.length})
            </h3>
            <p className="text-xs text-stone-500 mt-0.5">
              Registro em tempo real de todas as mensagens de status e lembretes disparadas para os clientes.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => fetchStatusAndLogs(false)}
              className="text-xs font-semibold text-stone-700 bg-stone-100 hover:bg-stone-200 px-3 py-2 rounded-xl flex items-center gap-1.5 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Atualizar
            </button>
            {logs.length > 0 && (
              <button
                type="button"
                onClick={handleClearLogs}
                className="text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 px-3 py-2 rounded-xl flex items-center gap-1.5 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Limpar
              </button>
            )}
          </div>
        </div>

        {logs.length === 0 ? (
          <div className="text-center py-10 text-sm text-stone-500 bg-stone-50 rounded-xl border border-stone-200/70">
            Nenhuma mensagem WhatsApp registrada ainda. Assim que um pedido entrar ou mudar de status, os envios aparecerão aqui.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-stone-200 text-stone-500 uppercase text-[11px]">
                  <th className="py-2.5 pr-3">Horário</th>
                  <th className="py-2.5 px-3">Pedido / Cliente</th>
                  <th className="py-2.5 px-3">Evento</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 pl-3">Mensagem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {logs.slice(0, 50).map((log) => (
                  <tr key={log.id} className="hover:bg-stone-50/80 align-top">
                    <td className="py-3 pr-3 whitespace-nowrap text-stone-500 font-mono">
                      {new Date(log.timestamp).toLocaleString('pt-BR', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="font-bold text-stone-800">
                        {log.orderId ? `#${String(log.orderId).slice(-4).padStart(4, '0')} • ` : ''}
                        {log.customerName || 'Cliente'}
                      </div>
                      <div className="text-[11px] text-stone-500">{log.phone}</div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap font-semibold text-stone-700">
                      {EVENT_LABELS[log.eventType] || log.eventType}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      {log.status === 'sent' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                          <CheckCircle2 className="w-3 h-3" /> Enviada
                        </span>
                      ) : log.status === 'skipped' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold">
                          <AlertTriangle className="w-3 h-3" /> Ignorada
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-red-100 text-red-800 font-bold">
                          <XCircle className="w-3 h-3" /> Falha
                        </span>
                      )}
                      {log.error && (
                        <div className="text-[10px] text-red-600 mt-1 max-w-[200px] whitespace-normal">
                          {log.error}
                        </div>
                      )}
                    </td>
                    <td className="py-3 pl-3 text-stone-600 max-w-md whitespace-pre-wrap">
                      {log.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
