import type { Express, Request, Response, NextFunction } from 'express';
import {
  connectWhatsApp,
  disconnectWhatsApp,
  getWhatsAppStatus,
  getWhatsAppLogs,
  clearWhatsAppLogs,
  sendWhatsAppMessage,
} from './whatsappBaileys';
import {
  buildOrderCreatedWhatsAppMessage,
  buildOrderStatusWhatsAppMessage,
  buildPaymentConfirmedWhatsAppMessage,
  buildReminder90MinWhatsAppMessage,
  buildScheduledReminderWhatsAppMessage,
  buildFrozen48hWhatsAppMessage,
} from './whatsappMessages';
import { isAuthorizedAdminEmail } from '../constants';

const testSendRateMap = new Map<string, number[]>();

function isRateLimitedForTest(ip: string): boolean {
  const now = Date.now();
  const windowMs = 5 * 60 * 1000;
  const maxRequests = 12;
  const prev = (testSendRateMap.get(ip) || []).filter((ts) => now - ts < windowMs);
  if (prev.length >= maxRequests) {
    testSendRateMap.set(ip, prev);
    return true;
  }
  prev.push(now);
  testSendRateMap.set(ip, prev);
  return false;
}

export function setupWhatsAppRoutes(app: Express, getUsersList: () => any[] = () => []) {
  const requireWhatsAppAdmin = (req: Request, res: Response, next: NextFunction) => {
    // Same-origin check when Origin header is present
    const originHeader = String(req.headers.origin || '').trim();
    const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '').trim();
    if (originHeader && hostHeader) {
      try {
        const originHost = new URL(originHeader).host;
        if (originHost && originHost !== hostHeader) {
          return res.status(403).json({
            success: false,
            error: 'Origem não autorizada para operar o WhatsApp da loja.',
          });
        }
      } catch {
        return res.status(403).json({ success: false, error: 'Cabeçalho de origem inválido.' });
      }
    }

    const adminEmail = String(req.headers['x-admin-email'] || '').trim().toLowerCase();
    const users = getUsersList();
    const matchedUser = users.find(
      (u: any) => u && String(u.email || '').trim().toLowerCase() === adminEmail && u.active !== false
    );
    const hasAuthorizedRole =
      matchedUser &&
      ['master', 'admin', 'administrador', 'caixa', 'gerente'].includes(
        String(matchedUser.role || '').trim().toLowerCase()
      );

    if (!adminEmail || (!isAuthorizedAdminEmail(adminEmail) && !hasAuthorizedRole)) {
      return res.status(401).json({
        success: false,
        error: 'Acesso restrito a administradores autenticados no painel.',
      });
    }

    next();
  };

  app.get('/api/whatsapp/status', requireWhatsAppAdmin, (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    return res.json(getWhatsAppStatus());
  });

  app.get('/api/whatsapp/logs', requireWhatsAppAdmin, (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    return res.json(getWhatsAppLogs());
  });

  app.post('/api/whatsapp/connect', requireWhatsAppAdmin, async (req: Request, res: Response) => {
    try {
      const forceFreshQr = req.body?.forceFreshQr === true;
      void connectWhatsApp({ forceFreshQr });
      await new Promise((r) => setTimeout(r, 800));
      return res.json({ success: true, ...getWhatsAppStatus() });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || 'Erro ao iniciar conexão com o WhatsApp.',
      });
    }
  });

  app.post('/api/whatsapp/disconnect', requireWhatsAppAdmin, async (req: Request, res: Response) => {
    try {
      const clearSession = req.body?.clearSession !== false;
      await disconnectWhatsApp(clearSession);
      return res.json({ success: true, ...getWhatsAppStatus() });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || 'Erro ao desconectar WhatsApp.',
      });
    }
  });

  app.post('/api/whatsapp/send-test', requireWhatsAppAdmin, async (req: Request, res: Response) => {
    try {
      const clientIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown');
      if (isRateLimitedForTest(clientIp)) {
        return res.status(429).json({
          success: false,
          error: 'Muitos testes enviados em poucos minutos. Aguarde um instante antes de tentar novamente.',
        });
      }

      const rawPhone = String(req.body?.phone || '').trim();
      const digits = rawPhone.replace(/\D/g, '');
      if (digits.length < 8 || digits.length > 15) {
        return res.status(400).json({
          success: false,
          error: 'Informe um número de WhatsApp válido com DDD (ex: 34 99999-8888).',
        });
      }

      const customerName = String(req.body?.customerName || 'Cliente Teste').trim().slice(0, 80);
      const orderId = String(req.body?.orderId || '0001').trim().slice(0, 20);
      const templateType = String(req.body?.templateType || 'custom').trim();
      const customMessage = String(req.body?.message || '').trim().slice(0, 4000);

      let finalMessage = customMessage;
      const sampleOrder = {
        id: orderId,
        customerName,
        customerPhone: rawPhone,
        scheduledTime: '14:00',
      };

      if (!finalMessage || templateType !== 'custom') {
        switch (templateType) {
          case 'pending':
            finalMessage = buildOrderCreatedWhatsAppMessage(sampleOrder, false).text;
            break;
          case 'pending_payment':
            finalMessage = buildOrderCreatedWhatsAppMessage(sampleOrder, true).text;
            break;
          case 'payment_confirmed':
            finalMessage = buildPaymentConfirmedWhatsAppMessage(sampleOrder, false, 'R$ 120,00').text;
            break;
          case 'preparing':
          case 'ready':
          case 'ready_for_pickup':
          case 'completed':
          case 'cancelled':
            finalMessage = buildOrderStatusWhatsAppMessage(sampleOrder, templateType).text;
            break;
          case 'reminder_90min':
            finalMessage = buildReminder90MinWhatsAppMessage(sampleOrder, 90).text;
            break;
          case 'scheduled_reminder': {
            const todayBr = new Date().toLocaleDateString('pt-BR').replace(/\//g, '-');
            finalMessage = buildScheduledReminderWhatsAppMessage(sampleOrder, todayBr).text;
            break;
          }
          case 'frozen_48h':
            finalMessage = buildFrozen48hWhatsAppMessage(sampleOrder).text;
            break;
          default:
            finalMessage =
              customMessage ||
              `✅ *Teste WhatsApp BALBEC*\n\nOlá ${customerName}! O WhatsApp automático da loja (Baileys) está conectado e funcionando perfeitamente.`;
            break;
        }
      }

      const result = await sendWhatsAppMessage({
        phone: rawPhone,
        message: finalMessage,
        orderId,
        customerName,
        eventType: `teste_${templateType}`,
        bypassAutoToggle: true,
      });

      if (!result.success) {
        return res.status(400).json({
          success: false,
          error: result.error || 'Falha ao enviar mensagem de teste.',
        });
      }

      return res.json({
        success: true,
        resolvedJid: result.resolvedJid,
        sentMessage: finalMessage,
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || 'Erro interno ao enviar mensagem de teste.',
      });
    }
  });

  app.post('/api/whatsapp/logs/clear', requireWhatsAppAdmin, (_req: Request, res: Response) => {
    clearWhatsAppLogs();
    return res.json({ success: true });
  });
}
