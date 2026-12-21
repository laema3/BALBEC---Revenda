export interface WhatsAppOrderLike {
  id: string | number;
  customerName?: string | null;
  customerPhone?: string | null;
  status?: string | null;
  scheduledDate?: string | null;
  scheduledTime?: string | null;
  total?: number | null;
  paidAmount?: number | null;
}

const formatIsoDateToBR = (str?: string | null): string => {
  if (!str) return '';
  return String(str).replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, '$3-$2-$1');
};

export const getShortOrderId = (orderId: string | number): string =>
  String(orderId || '').slice(-4).padStart(4, '0');

export const getClientName = (customerName?: string | null): string => {
  const clean = String(customerName || '').trim();
  return clean || 'Cliente';
};

/**
 * Regra 1: Novo pedido recebido (status = pending)
 * Espelha exatamente a mensagem de notificação do FirebaseProvider.
 */
export function buildOrderCreatedWhatsAppMessage(
  order: WhatsAppOrderLike,
  awaitingFinancialConfirm: boolean
): { title: string; text: string } {
  const shortId = getShortOrderId(order.id);
  const clientName = getClientName(order.customerName);

  if (awaitingFinancialConfirm) {
    const title = `💳 Pedido Recebido #${shortId}`;
    const body = `Olá ${clientName}, recebemos o seu pedido #${shortId}! Ele está aguardando a confirmação do pagamento pela nossa equipe do financeiro para entrar na fila de preparação.`;
    return {
      title,
      text: `*${title}*\n\n${body}`,
    };
  }

  const title = `🧾 Pedido #${shortId}`;
  const body = `Olá ${clientName}, seu pedido foi recebido e está na fila de atendimento!`;
  return {
    title,
    text: `*${title}*\n\n${body}`,
  };
}

/**
 * Regra 2: Alteração de status do pedido
 * Espelha exatamente todas as mensagens de status de FirebaseProvider.tsx -> getStatusDetails.
 */
export function buildOrderStatusWhatsAppMessage(
  order: WhatsAppOrderLike,
  status: string
): { title: string; text: string } {
  const shortId = getShortOrderId(order.id);
  const clientName = getClientName(order.customerName);
  const normalizedStatus = String(status || '').trim();

  const statusMap: Record<string, { title: string; body: string }> = {
    preparing: {
      title: `👨‍🍳 Pedido em Preparo #${shortId}`,
      body: `Olá ${clientName}, seu pedido já está sendo preparado com todo carinho na nossa cozinha!`,
    },
    ready: {
      title: `📦 Pedido Pronto #${shortId}`,
      body: `Olá ${clientName}, seu pedido está pronto para retirada no balcão da loja!`,
    },
    ready_for_pickup: {
      title: `🛍️ Pronto para Retirada #${shortId}`,
      body: `Olá ${clientName}, seu pedido está embalado e disponível para retirada!`,
    },
    ready_for_delivery: {
      title: `📦 Pedido Pronto #${shortId}`,
      body: `Olá ${clientName}, seu pedido está pronto para retirada no balcão da loja!`,
    },
    out_for_delivery: {
      title: `🛍️ Pedido Pronto #${shortId}`,
      body: `Olá ${clientName}, seu pedido está disponível para retirada no balcão da loja!`,
    },
    completed: {
      title: `🎉 Pedido Finalizado #${shortId}`,
      body: `Olá ${clientName}, seu pedido foi concluído com sucesso. Bom apetite e muito obrigado pela preferência!`,
    },
    cancelled: {
      title: `⚠️ Pedido Cancelado #${shortId}`,
      body: `Olá ${clientName}, seu pedido foi cancelado pelo estabelecimento. Entre em contato conosco para suporte.`,
    },
  };

  const matched = statusMap[normalizedStatus] || {
    title: `🔔 Pedido #${shortId}`,
    body: `Olá ${clientName}, seu pedido teve uma atualização no status: ${normalizedStatus}.`,
  };

  return {
    title: matched.title,
    text: `*${matched.title}*\n\n${matched.body}`,
  };
}

/**
 * Regra 3: Confirmação de pagamento pelo financeiro/operador (50% ou Integral)
 */
export function buildPaymentConfirmedWhatsAppMessage(
  order: WhatsAppOrderLike,
  isPartial50Order: boolean,
  formattedPaid: string
): { title: string; text: string } {
  const shortId = getShortOrderId(order.id);
  const clientName = getClientName(order.customerName);
  const title = `✅ Pagamento Confirmado #${shortId}`;
  const body = isPartial50Order
    ? `Olá ${clientName}! Recebemos a confirmação do seu pagamento de 50% (${formattedPaid}) referente ao Pedido #${shortId} na BALBEC. Seu pedido já foi liberado para nossa equipe iniciar a produção!`
    : `Olá ${clientName}! Recebemos a confirmação do seu pagamento integral (${formattedPaid}) referente ao Pedido #${shortId} na BALBEC. Seu pedido já foi liberado para nossa equipe iniciar a produção!`;

  return {
    title,
    text: `*${title}*\n\n${body}`,
  };
}

/**
 * Regra 4: Aviso automático de antecedência (padrão 90 min antes da retirada agendada)
 */
export function buildReminder90MinWhatsAppMessage(
  order: WhatsAppOrderLike,
  advanceMinutes: number = 90
): { title: string; text: string } {
  const shortId = getShortOrderId(order.id);
  const title = `⏰ Atenção: Faltam ${advanceMinutes} Minutos!`;
  const body = `Faltam menos de ${advanceMinutes} minutos para a retirada do seu Pedido #${shortId} agendado para às ${order.scheduledTime || '09:00'}. Nossa equipe já iniciou a preparação!`;
  return {
    title,
    text: `*${title}*\n\n${body}`,
  };
}

/**
 * Regra 5: Lembrete diário de pedido agendado (3x ao dia: 09h, 12h, 15h ou horários configurados)
 */
export function buildScheduledReminderWhatsAppMessage(
  order: WhatsAppOrderLike,
  displayDateBR: string
): { title: string; text: string } {
  const shortId = getShortOrderId(order.id);
  const clientName = getClientName(order.customerName);
  const formattedDate = formatIsoDateToBR(displayDateBR);
  const title = `⏰ Lembrete do Pedido #${shortId}`;
  const body = `Olá ${clientName}! Lembrete BALBEC: Seu pedido #${shortId} está agendado para ${formattedDate} às ${order.scheduledTime || '09:00'}. Estamos te aguardando!`;
  return {
    title,
    text: `*${title}*\n\n${body}`,
  };
}

/**
 * Regra 6: Aviso periódico de salgados congelados (3x ao dia durante o período de 48h)
 */
export function buildFrozen48hWhatsAppMessage(
  order: WhatsAppOrderLike
): { title: string; text: string } {
  const shortId = getShortOrderId(order.id);
  const clientName = getClientName(order.customerName);
  const title = `❄️ Aviso Congelados: Pedido #${shortId}`;
  const body = `Olá ${clientName}! Informamos que seu pedido #${shortId} contém salgados congelados, que possuem um período de preparo de até 48 horas a partir do envio. Seu pedido pode ficar pronto antes e, caso isso aconteça, nossos atendentes entrarão em contato para avisar!`;
  return {
    title,
    text: `*${title}*\n\n${body}`,
  };
}

export const WHATSAPP_NOTIFICATION_RULES = [
  {
    id: 'order_created',
    label: 'Pedido Recebido / Aguardando Financeiro',
    trigger: 'Assim que o cliente envia um novo pedido',
  },
  {
    id: 'payment_confirmed',
    label: 'Pagamento Confirmado (50% ou Integral)',
    trigger: 'Quando o operador confirma o pagamento no painel',
  },
  {
    id: 'status_preparing',
    label: 'Pedido em Preparo na Cozinha',
    trigger: 'Ao mudar status para Preparando',
  },
  {
    id: 'status_ready',
    label: 'Pedido Pronto para Retirada no Balcão',
    trigger: 'Ao mudar status para Pronto / Retirada',
  },
  {
    id: 'status_completed',
    label: 'Pedido Finalizado / Entregue',
    trigger: 'Ao mudar status para Entregue / Finalizado',
  },
  {
    id: 'status_cancelled',
    label: 'Pedido Cancelado',
    trigger: 'Ao cancelar o pedido no painel',
  },
  {
    id: 'reminder_90min',
    label: 'Aviso de Antecedência (90 min antes)',
    trigger: 'Automaticamente antes do horário agendado de retirada',
  },
  {
    id: 'scheduled_3x',
    label: 'Lembrete Diário de Agendamento (3x/dia)',
    trigger: 'Nos 3 horários configurados até o dia da retirada',
  },
  {
    id: 'frozen_48h',
    label: 'Aviso Periódico de Congelados (48h • 3x/dia)',
    trigger: '3x ao dia durante o prazo de até 48h para congelados',
  },
];
