import React, { useState, useMemo, useEffect } from 'react';
import { useStore, Customer, Order } from '../store/useStore';
import { formatCurrency } from '../lib/utils';
import { 
  Users, 
  Search, 
  Plus, 
  RefreshCw, 
  Download, 
  MessageCircle, 
  Phone, 
  Mail, 
  MapPin, 
  ShoppingBag, 
  DollarSign, 
  Tag, 
  Trash2, 
  Edit3, 
  Copy, 
  Check, 
  Sparkles, 
  Send,
  X,
  UserCheck,
  Award,
  Clock,
  ArrowUpDown,
  TrendingUp,
  Flame,
  Gift,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Info
} from 'lucide-react';

interface ProductConsumptionItem {
  productId: string;
  name: string;
  quantity: number;
  totalSpent: number;
  imageUrl?: string;
  categoryId?: string;
}

export interface CustomersTabProps {
  onSyncBlueFocusCustomers?: (overrideConfig?: any) => void;
  isSyncingERP?: boolean;
}

export const CustomersTab: React.FC<CustomersTabProps> = ({
  onSyncBlueFocusCustomers,
  isSyncingERP = false
}) => {
  const { 
    customers, 
    orders,
    products,
    categories,
    saveCustomer, 
    updateCustomer, 
    deleteCustomer, 
    syncCustomersFromOrders, 
    fetchCustomers,
    storeInfo,
    setOrders
  } = useStore();

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedTag, setSelectedTag] = useState<string>('all');
  const [selectedSource, setSelectedSource] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [sortBy, setSortBy] = useState<'recent' | 'spent' | 'orders' | 'name'>('recent');
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  // Pending, approved, rejected customers counts
  const pendingCount = useMemo(() => customers.filter(c => c.status === 'pending').length, [customers]);
  const approvedCount = useMemo(() => customers.filter(c => c.status === 'approved' || !c.status).length, [customers]);
  const rejectedCount = useMemo(() => customers.filter(c => c.status === 'rejected').length, [customers]);

  const handleApproveCustomer = async (customer: Customer) => {
    try {
      await updateCustomer(customer.id, { status: 'approved' });
    } catch (err) {
      console.error('Erro ao aprovar cliente:', err);
    }
  };

  const handleRejectCustomer = async (customer: Customer) => {
    if (window.confirm(`Deseja realmente REPROVAR o cadastro do cliente "${customer.name}"?`)) {
      try {
        await updateCustomer(customer.id, { status: 'rejected' });
      } catch (err) {
        console.error('Erro ao reprovar cliente:', err);
      }
    }
  };

  // Reset to page 1 whenever filters or sorting change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, selectedTag, selectedSource, statusFilter, sortBy]);
  
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncSuccessMsg, setSyncSuccessMsg] = useState('');
  
  // Modal states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [copiedNumbers, setCopiedNumbers] = useState(false);
  const [showMarketingModal, setShowMarketingModal] = useState(false);
  const [promoMessageTemplate, setPromoMessageTemplate] = useState('ola_cliente');
  const [customPromoText, setCustomPromoText] = useState(
    `Olá {nome}! 🥟\nPassando para avisar que o cardápio da ${storeInfo.name || 'BALBEC - REVENDA'} está cheio de delícias fresquinhas esperando por você hoje!\n\nConfira e faça seu pedido direto pelo link:\n${window.location.origin}`
  );

  // Consumption Profile State
  const [selectedProfileCustomer, setSelectedProfileCustomer] = useState<Customer | null>(null);
  const [customOfferText, setCustomOfferText] = useState('');
  const [copiedOfferText, setCopiedOfferText] = useState(false);
  const [selectedOfferTemplate, setSelectedOfferTemplate] = useState<'favorito' | 'categoria' | 'saudades'>('favorito');

  // Term Settlement (Acerto Diário à Prazo) State
  const [isTermSettlementModalOpen, setIsTermSettlementModalOpen] = useState(false);
  const [settlementDateFilter, setSettlementDateFilter] = useState<'today' | 'all'>('today');
  const [settlementStatusFilter, setSettlementStatusFilter] = useState<'all' | 'pending' | 'paid'>('all');
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [isUpdatingOrderPayment, setIsUpdatingOrderPayment] = useState<string | 'batch' | null>(null);
  const [settlementFeedbackMsg, setSettlementFeedbackMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const getLocalDateKey = (timestamp?: number | string | Date) => {
    const d = timestamp ? new Date(timestamp) : new Date();
    if (Number.isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const escapePrintHtml = (value: unknown) =>
    String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const formatPrintBRL = (value: number) =>
    `R$ ${(Number(value) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const printHtmlViaIframe = (html: string) => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc) {
      document.body.removeChild(iframe);
      return;
    }

    doc.open();
    doc.write(html);
    doc.close();

    const cleanup = () => {
      try {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe);
        }
      } catch {
        // ignore cleanup error
      }
    };

    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch (err) {
        console.error('Erro ao imprimir acerto:', err);
      } finally {
        setTimeout(cleanup, 1500);
      }
    }, 300);
  };

  const isOrderPaid = (o: Order) => Boolean(
    o.paymentConfirmedByOperator === true ||
    Boolean(o.paymentConfirmedAt) ||
    (o.paymentPlan === 'integral' && Number(o.paidAmount) > 0) ||
    (Number(o.paidAmount) > 0 && Number(o.paidAmount) >= Number(o.total))
  );

  const allTermOrders = useMemo(() => {
    return orders.filter(o => {
      if (o.status === 'cancelled' || (o as any).status === 'canceled') return false;
      const pm = String(o.paymentMethod || '').toLowerCase();
      return (
        pm.includes('prazo') ||
        pm.includes('à prazo') ||
        pm.includes('faturado') ||
        Boolean(o.termPaymentSubCustomer || (o as any).term_payment_sub_customer)
      );
    });
  }, [orders]);

  const allOpenTermOrders = allTermOrders;

  const dateScopedTermOrders = useMemo(() => {
    if (settlementDateFilter === 'all') return allTermOrders;
    const todayStr = getLocalDateKey();
    return allTermOrders.filter(o => {
      const oDate = o.createdAt ? getLocalDateKey(o.createdAt) : '';
      return oDate === todayStr;
    });
  }, [allTermOrders, settlementDateFilter]);

  const termOrders = useMemo(() => {
    if (settlementStatusFilter === 'pending') {
      return dateScopedTermOrders.filter(o => !isOrderPaid(o));
    }
    if (settlementStatusFilter === 'paid') {
      return dateScopedTermOrders.filter(o => isOrderPaid(o));
    }
    return dateScopedTermOrders;
  }, [dateScopedTermOrders, settlementStatusFilter]);

  const dateScopedStats = useMemo(() => {
    let pendingCount = 0;
    let paidCount = 0;
    let pendingSum = 0;
    let paidSum = 0;
    let totalSum = 0;

    dateScopedTermOrders.forEach(o => {
      const val = Number(o.total) || 0;
      totalSum += val;
      if (isOrderPaid(o)) {
        paidCount++;
        paidSum += val;
      } else {
        pendingCount++;
        pendingSum += val;
      }
    });

    return {
      totalCount: dateScopedTermOrders.length,
      pendingCount,
      paidCount,
      totalSum,
      pendingSum,
      paidSum,
    };
  }, [dateScopedTermOrders]);

  const selectedOrders = useMemo(() => {
    const idSet = new Set(selectedOrderIds);
    return dateScopedTermOrders.filter(o => idSet.has(String(o.id).trim()));
  }, [dateScopedTermOrders, selectedOrderIds]);

  const selectedOrdersTotal = useMemo(() => {
    return selectedOrders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
  }, [selectedOrders]);

  const toggleSelectOrder = (orderId: string) => {
    const cleanId = String(orderId).trim();
    setSelectedOrderIds(prev =>
      prev.includes(cleanId) ? prev.filter(id => id !== cleanId) : [...prev, cleanId]
    );
  };

  const toggleSelectSubCustomerOrders = (groupOrders: Order[]) => {
    const groupIds = groupOrders.map(o => String(o.id).trim());
    const allInGroupSelected = groupIds.length > 0 && groupIds.every(id => selectedOrderIds.includes(id));
    if (allInGroupSelected) {
      setSelectedOrderIds(prev => prev.filter(id => !groupIds.includes(id)));
    } else {
      setSelectedOrderIds(prev => Array.from(new Set([...prev, ...groupIds])));
    }
  };

  const handleSelectAllPending = () => {
    const pendingIds = dateScopedTermOrders.filter(o => !isOrderPaid(o)).map(o => String(o.id).trim());
    const allPendingSelected = pendingIds.length > 0 && pendingIds.every(id => selectedOrderIds.includes(id));
    if (allPendingSelected) {
      setSelectedOrderIds(prev => prev.filter(id => !pendingIds.includes(id)));
    } else {
      setSelectedOrderIds(prev => Array.from(new Set([...prev, ...pendingIds])));
    }
  };

  const handleSelectAllVisible = () => {
    const visibleIds = termOrders.map(o => String(o.id).trim());
    const allVisibleSelected = visibleIds.length > 0 && visibleIds.every(id => selectedOrderIds.includes(id));
    if (allVisibleSelected) {
      setSelectedOrderIds(prev => prev.filter(id => !visibleIds.includes(id)));
    } else {
      setSelectedOrderIds(prev => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const handleToggleOrderPayment = async (order: Order, forcePaid?: boolean) => {
    const targetId = String(order.id).trim();
    if (!targetId) return;

    const currentlyPaid = isOrderPaid(order);
    const markAsPaid = forcePaid !== undefined ? forcePaid : !currentlyPaid;
    const nowTs = Date.now();

    setIsUpdatingOrderPayment(targetId);
    setSettlementFeedbackMsg(null);

    const updatePayload = markAsPaid
      ? {
          paymentConfirmedByOperator: true,
          paymentConfirmedAt: nowTs,
          paymentConfirmedBy: 'Acerto Diário',
          paymentPlan: 'integral' as const,
          paidAmount: Number(order.total) || 0,
          remainingAmount: 0,
        }
      : {
          paymentConfirmedByOperator: false,
          paymentConfirmedAt: null,
          paymentConfirmedBy: null,
          paymentPlan: 'parcial' as const,
          paidAmount: 0,
          remainingAmount: Number(order.total) || 0,
        };

    const updatedOrder: Order = {
      ...order,
      ...updatePayload,
      updatedAt: nowTs,
    };

    const nextOrders = orders.map(o => (String(o.id).trim() === targetId ? updatedOrder : o));
    setOrders(nextOrders);
    setSelectedOrderIds(prev => prev.filter(id => id !== targetId));

    try {
      const res = await fetch(`/api/db/orders/${encodeURIComponent(targetId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatePayload),
      });
      if (!res.ok) {
        throw new Error('Falha ao sincronizar com servidor');
      }
      setSettlementFeedbackMsg({
        type: 'success',
        text: markAsPaid
          ? `✓ Pedido #${targetId.slice(-4)} marcado como PAGO com sucesso!`
          : `Pedido #${targetId.slice(-4)} alterado para pendente.`,
      });
      setTimeout(() => setSettlementFeedbackMsg(null), 3000);
    } catch (err: any) {
      console.warn('Erro ao atualizar no servidor, mantido localmente:', err);
      setSettlementFeedbackMsg({
        type: 'success',
        text: markAsPaid
          ? `✓ Pedido #${targetId.slice(-4)} marcado como PAGO (salvo localmente).`
          : `Pedido #${targetId.slice(-4)} alterado para pendente (local).`,
      });
      setTimeout(() => setSettlementFeedbackMsg(null), 3500);
    } finally {
      setIsUpdatingOrderPayment(null);
    }
  };

  const handleBatchMarkPaid = async (idsToMark?: string[]) => {
    const targetIds = (idsToMark || selectedOrderIds).map(id => String(id).trim()).filter(Boolean);
    if (targetIds.length === 0) return;

    setIsUpdatingOrderPayment('batch');
    setSettlementFeedbackMsg(null);
    const nowTs = Date.now();
    const targetSet = new Set(targetIds);
    const updatedOrdersList: Order[] = [];

    const nextOrders = orders.map(o => {
      if (targetSet.has(String(o.id).trim())) {
        const updated: Order = {
          ...o,
          paymentConfirmedByOperator: true,
          paymentConfirmedAt: nowTs,
          paymentConfirmedBy: 'Acerto Diário',
          paymentPlan: 'integral',
          paidAmount: Number(o.total) || 0,
          remainingAmount: 0,
          updatedAt: nowTs,
        };
        updatedOrdersList.push(updated);
        return updated;
      }
      return o;
    });

    setOrders(nextOrders);
    setSelectedOrderIds(prev => prev.filter(id => !targetSet.has(id)));

    try {
      const res = await fetch('/api/db/orders/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orders: updatedOrdersList }),
      });
      if (!res.ok) {
        await Promise.allSettled(
          updatedOrdersList.map(ord =>
            fetch(`/api/db/orders/${encodeURIComponent(String(ord.id).trim())}`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                paymentConfirmedByOperator: true,
                paymentConfirmedAt: nowTs,
                paymentConfirmedBy: 'Acerto Diário',
                paymentPlan: 'integral',
                paidAmount: Number(ord.total) || 0,
                remainingAmount: 0,
              }),
            })
          )
        );
      }
      setSettlementFeedbackMsg({
        type: 'success',
        text: `✓ ${targetIds.length} pedidos marcados como PAGO com sucesso!`,
      });
      setTimeout(() => setSettlementFeedbackMsg(null), 3500);
    } catch (err: any) {
      console.warn('Erro ao sincronizar lote com servidor, mantido localmente:', err);
      setSettlementFeedbackMsg({
        type: 'success',
        text: `✓ ${targetIds.length} pedidos marcados como PAGO (salvo localmente).`,
      });
      setTimeout(() => setSettlementFeedbackMsg(null), 3500);
    } finally {
      setIsUpdatingOrderPayment(null);
    }
  };

  const groupTermOrdersBySubCustomer = (list: Order[]) => {
    const map = new Map<string, {
      subCustomer: string;
      customerName: string;
      orders: Order[];
      totalAmount: number;
      pendingAmount: number;
      paidAmount: number;
      pendingCount: number;
      paidCount: number;
    }>();
    list.forEach(o => {
      const sub = (o.termPaymentSubCustomer || (o as any).term_payment_sub_customer || 'Geral / Sem Sub-Cliente').trim().toUpperCase();
      const clientName = (o.customerName || 'Cliente').trim();
      const key = `${sub}__${clientName}`;
      if (!map.has(key)) {
        map.set(key, {
          subCustomer: sub,
          customerName: clientName,
          orders: [],
          totalAmount: 0,
          pendingAmount: 0,
          paidAmount: 0,
          pendingCount: 0,
          paidCount: 0,
        });
      }
      const entry = map.get(key)!;
      entry.orders.push(o);
      const val = Number(o.total) || 0;
      entry.totalAmount += val;
      if (isOrderPaid(o)) {
        entry.paidAmount += val;
        entry.paidCount += 1;
      } else {
        entry.pendingAmount += val;
        entry.pendingCount += 1;
      }
    });
    return Array.from(map.values())
      .map(entry => ({
        ...entry,
        orders: [...entry.orders].sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0)),
      }))
      .sort((a, b) => b.pendingAmount - a.pendingAmount || b.totalAmount - a.totalAmount);
  };

  const termOrdersBySubCustomer = useMemo(
    () => groupTermOrdersBySubCustomer(termOrders),
    [termOrders]
  );

  const allOpenTermOrdersBySubCustomer = useMemo(
    () => groupTermOrdersBySubCustomer(allOpenTermOrders),
    [allOpenTermOrders]
  );

  const allOpenTermGrandTotal = useMemo(
    () => allOpenTermOrdersBySubCustomer.reduce((sum, entry) => sum + entry.totalAmount, 0),
    [allOpenTermOrdersBySubCustomer]
  );

  const handlePrintSubCustomerStatement = (entry: {
    subCustomer: string;
    customerName: string;
    orders: Order[];
    totalAmount: number;
    pendingAmount?: number;
    paidAmount?: number;
    pendingCount?: number;
    paidCount?: number;
  }) => {
    const storeTitle = escapePrintHtml((storeInfo.name || 'BALBEC - REVENDA').toUpperCase());
    const todayDateStr = new Date().toLocaleDateString('pt-BR');
    const nowTimeStr = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

    const paidSum = entry.orders.filter(isOrderPaid).reduce((s, o) => s + (Number(o.total) || 0), 0);
    const pendingSum = entry.orders.filter(o => !isOrderPaid(o)).reduce((s, o) => s + (Number(o.total) || 0), 0);
    const paidOrdersCount = entry.orders.filter(isOrderPaid).length;
    const pendingOrdersCount = entry.orders.filter(o => !isOrderPaid(o)).length;

    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <title>Acerto Diário - ${escapePrintHtml(entry.subCustomer)}</title>
        <style>
          @page { margin: 4mm; }
          body { font-family: monospace; font-size: 12px; color: #000; margin: 0; padding: 10px; width: 320px; max-width: 100%; }
          .center { text-align: center; }
          .bold { font-weight: bold; }
          .divider { border-top: 1px dashed #000; margin: 8px 0; }
          .divider-solid { border-top: 2px solid #000; margin: 10px 0; }
          .row { display: flex; justify-content: space-between; margin: 3px 0; gap: 8px; }
          .badge-paid { font-size: 10px; font-weight: bold; padding: 1px 4px; border: 1px solid #000; border-radius: 3px; background: #eee; }
          .badge-pending { font-size: 10px; font-weight: bold; padding: 1px 4px; border: 1px dashed #000; border-radius: 3px; }
        </style>
      </head>
      <body>
        <div class="center bold" style="font-size: 14px;">${storeTitle}</div>
        <div class="center bold" style="font-size: 13px; margin-top: 2px;">RESUMO DE ACERTO DIÁRIO • À PRAZO</div>
        <div class="center" style="font-size: 11px; margin-top: 2px;">Emitido em: ${todayDateStr} às ${nowTimeStr}</div>
        <div class="divider"></div>
        <div><b>CLIENTE PRINCIPAL:</b> ${escapePrintHtml(entry.customerName)}</div>
        <div><b>SUB-CLIENTE / DEP:</b> ${escapePrintHtml(entry.subCustomer)}</div>
        <div class="divider"></div>
        <div class="bold">PEDIDOS REALIZADOS (${entry.orders.length}):</div>
        ${entry.orders.map(o => {
          const num = String(o.id).slice(-4).padStart(4, '0');
          const dateStr = o.createdAt ? new Date(o.createdAt).toLocaleDateString('pt-BR') : '';
          const time = o.createdAt ? new Date(o.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '--:--';
          const itemsSummary = Array.isArray(o.items) ? o.items.map(it => `${it.quantity}x ${it.name}`).join(', ') : '';
          const paid = isOrderPaid(o);
          return `<div style="margin: 6px 0; border-bottom: 1px dotted #999; padding-bottom: 4px;">
            <div class="row">
              <span><b>Pedido #${escapePrintHtml(num)}</b> • ${escapePrintHtml(dateStr)} ${escapePrintHtml(time)}</span>
              <span class="${paid ? 'badge-paid' : 'badge-pending'}">${paid ? '✓ PAGO' : '⏳ A PAGAR'}</span>
            </div>
            <div style="font-size: 11px; color: #222;">${escapePrintHtml(itemsSummary)}</div>
            <div style="text-align: right; font-weight: bold;">${formatPrintBRL(Number(o.total) || 0)}</div>
          </div>`;
        }).join('')}
        <div class="divider"></div>
        <div class="row" style="font-size: 11px;">
          <span>PEDIDOS PAGOS (${paidOrdersCount}):</span>
          <span>${formatPrintBRL(paidSum)}</span>
        </div>
        <div class="row" style="font-size: 13px; font-weight: bold;">
          <span>SALDO A ACERTAR (${pendingOrdersCount}):</span>
          <span>${formatPrintBRL(pendingSum)}</span>
        </div>
        <div class="row" style="font-size: 11px; color: #444;">
          <span>VALOR TOTAL DO SUB-CLIENTE:</span>
          <span>${formatPrintBRL(entry.totalAmount)}</span>
        </div>
        <div class="divider"></div>
        <div class="center" style="margin-top: 16px; font-size: 11px;">
          <div>Assinatura do Conferente: ______________________</div>
          <div style="margin-top: 12px;">Assinatura do Cliente: ______________________</div>
        </div>
      </body>
      </html>
    `;
    printHtmlViaIframe(html);
  };

  const handlePrintConsolidatedTermStatement = (scope: 'all_open' | 'today') => {
    const sourceList = scope === 'today' ? dateScopedTermOrders : allOpenTermOrders;
    const entries = groupTermOrdersBySubCustomer(sourceList);
    if (entries.length === 0) return;

    const totalOrdersCount = entries.reduce((sum, e) => sum + e.orders.length, 0);
    const grandTotal = entries.reduce((sum, e) => sum + e.totalAmount, 0);
    const totalPaidSum = entries.reduce((sum, e) => sum + e.paidAmount, 0);
    const totalPendingSum = entries.reduce((sum, e) => sum + e.pendingAmount, 0);
    const totalPendingOrders = entries.reduce((sum, e) => sum + e.pendingCount, 0);
    const totalPaidOrders = entries.reduce((sum, e) => sum + e.paidCount, 0);

    const storeTitle = escapePrintHtml((storeInfo.name || 'BALBEC - REVENDA').toUpperCase());
    const todayDateStr = new Date().toLocaleDateString('pt-BR');
    const nowTimeStr = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const scopeLabel = scope === 'today' ? `APENAS VENDAS DE HOJE (${todayDateStr})` : 'TODAS AS VENDAS À PRAZO';

    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <title>Resumo Geral de Acerto • Vendas à Prazo</title>
        <style>
          @page { margin: 4mm; }
          body { font-family: monospace; font-size: 12px; color: #000; margin: 0; padding: 10px; width: 320px; max-width: 100%; }
          .center { text-align: center; }
          .bold { font-weight: bold; }
          .divider { border-top: 1px dashed #000; margin: 8px 0; }
          .divider-solid { border-top: 2px solid #000; margin: 10px 0; }
          .row { display: flex; justify-content: space-between; margin: 3px 0; gap: 8px; }
          .sub-header { background: #000; color: #fff; padding: 4px 6px; font-weight: bold; margin-top: 10px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          .grand-total-box { border: 2px solid #000; padding: 8px 6px; margin-top: 8px; }
          .badge-paid { font-size: 9px; font-weight: bold; padding: 1px 3px; border: 1px solid #000; }
          .badge-pending { font-size: 9px; font-weight: bold; padding: 1px dashed #000; }
        </style>
      </head>
      <body>
        <div class="center bold" style="font-size: 14px;">${storeTitle}</div>
        <div class="center bold" style="font-size: 13px; margin-top: 2px;">RESUMO GERAL DE ACERTO • À PRAZO</div>
        <div class="center bold" style="font-size: 11px; margin-top: 3px;">${escapePrintHtml(scopeLabel)}</div>
        <div class="center" style="font-size: 11px; margin-top: 2px;">Emitido em: ${todayDateStr} às ${nowTimeStr}</div>
        <div class="divider-solid"></div>

        <div class="bold" style="font-size: 12px; margin-bottom: 4px;">DETALHAMENTO POR SUB-CLIENTE (${entries.length})</div>
        ${entries.map((entry, idx) => `
          <div style="margin-bottom: 10px;">
            <div class="sub-header">${idx + 1}. ${escapePrintHtml(entry.subCustomer)}</div>
            <div style="font-size: 11px; margin: 3px 0;"><b>Cliente:</b> ${escapePrintHtml(entry.customerName)} (${entry.orders.length} ped. | ${entry.pendingCount} pendentes)</div>
            ${entry.orders.map(o => {
              const num = String(o.id).slice(-4).padStart(4, '0');
              const dateStr = o.createdAt ? new Date(o.createdAt).toLocaleDateString('pt-BR') : '';
              const time = o.createdAt ? new Date(o.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '--:--';
              const itemsSummary = Array.isArray(o.items) ? o.items.map(it => `${it.quantity}x ${it.name}`).join(', ') : '';
              const paid = isOrderPaid(o);
              return `<div style="margin: 4px 0; border-bottom: 1px dotted #999; padding-bottom: 3px;">
                <div class="row">
                  <span><b>#${escapePrintHtml(num)}</b> (${escapePrintHtml(dateStr)} ${escapePrintHtml(time)})</span>
                  <span class="${paid ? 'badge-paid' : 'badge-pending'}">${paid ? '✓ PAGO' : '⏳ A PAGAR'}</span>
                  <span class="bold">${formatPrintBRL(Number(o.total) || 0)}</span>
                </div>
                <div style="font-size: 10px; color: #222;">${escapePrintHtml(itemsSummary)}</div>
              </div>`;
            }).join('')}
            <div class="row" style="margin-top: 4px; font-size: 11px;">
              <span>Subtotal Quitado:</span>
              <span>${formatPrintBRL(entry.paidAmount)}</span>
            </div>
            <div class="row bold" style="font-size: 12px;">
              <span>Subtotal A Acertar:</span>
              <span>${formatPrintBRL(entry.pendingAmount)}</span>
            </div>
          </div>
        `).join('')}

        <div class="divider-solid"></div>
        <div class="bold" style="font-size: 12px; margin-bottom: 4px;">RESUMO CONSOLIDADO</div>
        ${entries.map(entry => `
          <div class="row" style="font-size: 11px;">
            <span>${escapePrintHtml(entry.subCustomer)} (${entry.orders.length} ped.)</span>
            <span class="bold">A Acertar: ${formatPrintBRL(entry.pendingAmount)}</span>
          </div>
        `).join('')}

        <div class="grand-total-box">
          <div class="row" style="font-size: 11px;">
            <span>SUB-CLIENTES:</span>
            <span class="bold">${entries.length}</span>
          </div>
          <div class="row" style="font-size: 11px;">
            <span>TOTAL DE PEDIDOS:</span>
            <span class="bold">${totalOrdersCount} (${totalPendingOrders} pendentes / ${totalPaidOrders} pagos)</span>
          </div>
          <div class="row" style="font-size: 11px;">
            <span>TOTAL JÁ PAGO:</span>
            <span class="bold">${formatPrintBRL(totalPaidSum)}</span>
          </div>
          <div class="divider"></div>
          <div class="row bold" style="font-size: 14px; color: #000;">
            <span>TOTAL PENDENTE A RECEBER:</span>
            <span>${formatPrintBRL(totalPendingSum)}</span>
          </div>
          <div class="row" style="font-size: 11px; color: #444; margin-top: 3px;">
            <span>VALOR TOTAL GERAL:</span>
            <span>${formatPrintBRL(grandTotal)}</span>
          </div>
        </div>

        <div class="center" style="margin-top: 18px; font-size: 11px;">
          <div>Assinatura do Conferente: ______________________</div>
          <div style="margin-top: 12px;">Assinatura do Responsável: _____________________</div>
        </div>
      </body>
      </html>
    `;
    printHtmlViaIframe(html);
  };

  // Form states
  const [formName, setFormName] = useState('');
  const [formCpf, setFormCpf] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formAddress, setFormAddress] = useState('');
  const [formSource, setFormSource] = useState('manual');
  const [formStatus, setFormStatus] = useState<'approved' | 'pending' | 'rejected'>('approved');
  const [formMonthlyGoal, setFormMonthlyGoal] = useState<string>('');
  const [formPagamentoAPrazo, setFormPagamentoAPrazo] = useState(false);
  const [formTags, setFormTags] = useState('');
  const [formNotes, setFormNotes] = useState('');

  // Helper to extract phone digits
  const cleanDigits = (phone?: string) => (phone || '').replace(/\D/g, '');

  // Calculate customer consumption profile
  const getCustomerConsumption = (customer: Customer) => {
    const cDigits = cleanDigits(customer.phone);
    const cCpfDigits = cleanDigits(customer.cpf);
    const cNameNorm = (customer.name || '').trim().toLowerCase();

    // Match orders (non-cancelled)
    const matchedOrders = orders.filter(o => {
      if (o.status === 'cancelled' || (o as any).status === 'canceled') return false;
      if (customer.id && o.customerId && String(customer.id) === String(o.customerId)) {
        return true;
      }
      const oCpfDigits = cleanDigits(o.customerCpf);
      if (cCpfDigits.length >= 11 && oCpfDigits.length >= 11 && cCpfDigits === oCpfDigits) {
        return true;
      }
      const oDigits = cleanDigits(o.customerPhone);
      if (cDigits && oDigits && (cDigits === oDigits || cDigits.endsWith(oDigits) || oDigits.endsWith(cDigits))) {
        return true;
      }
      if (cNameNorm && o.customerName && o.customerName.trim().toLowerCase() === cNameNorm) {
        return true;
      }
      return false;
    });

    const now = new Date();
    const curMonth = now.getMonth();
    const curYear = now.getFullYear();
    const currentMonthSpent = matchedOrders.reduce((sum, o) => {
      const oDate = new Date(Number(o.createdAt) || 0);
      if (oDate.getMonth() === curMonth && oDate.getFullYear() === curYear) {
        return sum + (Number(o.total) || 0);
      }
      return sum;
    }, 0);

    // Aggregate products
    const productMap = new Map<string, ProductConsumptionItem>();
    let totalItemsOrdered = 0;

    matchedOrders.forEach(order => {
      const items = Array.isArray(order.items) ? order.items : [];
      items.forEach((it: any) => {
        const qty = Number(it.quantity) || 1;
        const price = Number(it.price) || 0;
        const name = it.name || 'Produto';
        const pId = it.productId || it.id || name;
        totalItemsOrdered += qty;

        const existing = productMap.get(pId) || {
          productId: pId,
          name,
          quantity: 0,
          totalSpent: 0,
          imageUrl: it.imageUrl,
          categoryId: it.categoryId
        };

        existing.quantity += qty;
        existing.totalSpent += price * qty;
        if (it.imageUrl && !existing.imageUrl) existing.imageUrl = it.imageUrl;
        productMap.set(pId, existing);
      });
    });

    const topProducts = Array.from(productMap.values()).sort((a, b) => b.quantity - a.quantity);
    const favoriteProduct = topProducts[0] || null;

    // Determine favorite category
    let favoriteCategoryName = '';
    if (favoriteProduct) {
      const matchedProduct = products.find(p => p.id === favoriteProduct.productId || p.name.toLowerCase() === favoriteProduct.name.toLowerCase());
      if (matchedProduct) {
        const cat = categories.find(c => c.id === matchedProduct.categoryId);
        if (cat) favoriteCategoryName = cat.name;
      }
    }

    // Recommended products (active products from same category or popular products not yet ordered)
    const orderedProductIds = new Set(topProducts.map(tp => tp.productId));
    const recommendedProducts = products
      .filter(p => p.isActive && !orderedProductIds.has(p.id))
      .slice(0, 3);

    const matchedTotalSpent = matchedOrders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
    const finalTotalOrders = matchedOrders.length > 0 ? matchedOrders.length : (Number(customer.totalOrders) || 0);
    const finalTotalSpent = matchedOrders.length > 0 ? matchedTotalSpent : (Number(customer.totalSpent) || 0);

    return {
      matchedOrders,
      totalOrders: finalTotalOrders,
      totalSpent: finalTotalSpent,
      currentMonthSpent,
      totalItemsOrdered,
      topProducts,
      favoriteProduct,
      favoriteCategoryName,
      recommendedProducts,
      lastOrder: matchedOrders[0] || null
    };
  };

  // Open Consumption Profile Modal & build initial personalized message
  const handleOpenConsumptionProfile = (customer: Customer) => {
    setSelectedProfileCustomer(customer);
    const profile = getCustomerConsumption(customer);
    const firstName = (customer.name || 'Cliente').split(' ')[0];
    const topProd = profile.favoriteProduct?.name || 'nossas delícias';
    const storeTitle = storeInfo.name || 'BALBEC - REVENDA';
    const siteUrl = window.location.origin;

    const initialText = `Olá ${firstName}! 🥟\nPassando para avisar que acabou de sair uma fornada fresquinha de *${topProd}* aqui na ${storeTitle}!\n\nQue tal garantir o seu hoje com a qualidade de sempre?\nPeça direto pelo link:\n${siteUrl}`;
    setCustomOfferText(initialText);
    setSelectedOfferTemplate('favorito');
  };

  const handleSelectOfferTemplate = (template: 'favorito' | 'categoria' | 'saudades') => {
    if (!selectedProfileCustomer) return;
    setSelectedOfferTemplate(template);
    const profile = getCustomerConsumption(selectedProfileCustomer);
    const firstName = (selectedProfileCustomer.name || 'Cliente').split(' ')[0];
    const topProd = profile.favoriteProduct?.name || 'nossas delícias';
    const catName = profile.favoriteCategoryName || 'Salgados & Lanches';
    const storeTitle = storeInfo.name || 'BALBEC - REVENDA';
    const siteUrl = window.location.origin;

    let text = '';
    if (template === 'favorito') {
      text = `Olá ${firstName}! 🥖\nPassando para avisar que acabou de sair uma fornada quentinha de *${topProd}* aqui na ${storeTitle}!\n\nQue tal saborear hoje? Peça rápido pelo link:\n${siteUrl}`;
    } else if (template === 'categoria') {
      text = `Oi ${firstName}! 🥐\nComo você sempre aprecia nossas opções de *${catName}*, separamos delícias especiais fresquinhas esperando por você na ${storeTitle} hoje!\n\nConfira o cardápio e faça seu pedido:\n${siteUrl}`;
    } else if (template === 'saudades') {
      text = `Olá ${firstName}! ☕\nSentimos sua falta na ${storeTitle}!\nPreparamos tudo com muito carinho para o seu próximo pedido de *${topProd}*.\n\nAcesse nosso cardápio online e aproveite:\n${siteUrl}`;
    }
    setCustomOfferText(text);
  };

  const handleOpenModal = (customer?: Customer) => {
    if (customer) {
      setEditingCustomer(customer);
      setFormName(customer.name || '');
      setFormCpf(customer.cpf || '');
      setFormPhone(customer.phone || '');
      setFormEmail(customer.email || '');
      setFormAddress(customer.address || '');
      setFormSource(customer.source || 'manual');
      setFormStatus((customer.status as any) || 'approved');
      setFormMonthlyGoal(customer.monthlyGoal && customer.monthlyGoal > 0 ? String(customer.monthlyGoal) : '');
      setFormPagamentoAPrazo(Boolean(customer.pagamentoAPrazo));
      const tagsList = Array.isArray(customer.tags) 
        ? customer.tags.join(', ') 
        : typeof customer.tags === 'string' ? customer.tags : '';
      setFormTags(tagsList);
      setFormNotes(customer.notes || '');
    } else {
      setEditingCustomer(null);
      setFormName('');
      setFormCpf('');
      setFormPhone('');
      setFormEmail('');
      setFormAddress('');
      setFormSource('manual');
      setFormStatus('approved');
      setFormMonthlyGoal('');
      setFormPagamentoAPrazo(false);
      setFormTags('Cliente, Revenda');
      setFormNotes('');
    }
    setIsModalOpen(true);
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim() || !formPhone.trim()) {
      alert('Por favor, informe ao menos o Nome e o Telefone/WhatsApp.');
      return;
    }

    setIsSaving(true);
    try {
      const parsedTags = formTags
        .split(',')
        .map(t => t.trim())
        .filter(Boolean);

      const parsedGoal = formMonthlyGoal.trim() !== '' ? (parseFloat(formMonthlyGoal.replace(',', '.')) || 0) : 0;
      const cleanDoc = formCpf.replace(/\D/g, '');
      const defaultPass = cleanDoc.length >= 5 ? cleanDoc.slice(0, 5) : undefined;

      const customerPayload: Partial<Customer> = {
        name: formName.trim(),
        cpf: formCpf.trim() || undefined,
        password: defaultPass,
        phone: formPhone.trim(),
        email: formEmail.trim() || undefined,
        address: formAddress.trim() || undefined,
        source: formSource,
        status: formStatus,
        monthlyGoal: parsedGoal,
        pagamentoAPrazo: formPagamentoAPrazo,
        tags: parsedTags,
        notes: formNotes.trim() || undefined
      };

      if (editingCustomer) {
        await updateCustomer(editingCustomer.id, customerPayload);
      } else {
        await saveCustomer(customerPayload);
      }

      setIsModalOpen(false);
    } catch (err) {
      console.error('Erro ao salvar cliente:', err);
      alert('Erro ao salvar cliente. Verifique os dados e tente novamente.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (id: string, name: string) => {
    if (window.confirm(`Tem certeza que deseja excluir o cliente/lead "${name}"?`)) {
      await deleteCustomer(id);
    }
  };

  const handleSyncFromOrders = async () => {
    setIsSyncing(true);
    try {
      await syncCustomersFromOrders();
      await fetchCustomers();
      setSyncSuccessMsg('Base de clientes sincronizada com sucesso dos pedidos!');
      setTimeout(() => setSyncSuccessMsg(''), 4000);
    } catch (err) {
      console.error('Erro ao sincronizar:', err);
      alert('Erro ao sincronizar pedidos.');
    } finally {
      setIsSyncing(false);
    }
  };

  // Extract all unique tags
  const allTags = useMemo(() => {
    const set = new Set<string>();
    customers.forEach(c => {
      if (Array.isArray(c.tags)) {
        c.tags.forEach(t => t && set.add(t));
      }
    });
    return Array.from(set);
  }, [customers]);

  // Filter and Sort Customers
  const filteredCustomers = useMemo(() => {
    return customers.filter(c => {
      // REGRA: Pedidos do totem não viram leads no sistema
      if (c.source === 'pedido_totem' || c.source === 'totem' || c.source === 'kiosk') return false;
      if ((c.name || '').trim().toLowerCase() === 'cliente totem') return false;

      const query = searchTerm.toLowerCase().trim();
      const matchesSearch = !query || 
        c.name.toLowerCase().includes(query) ||
        c.phone.toLowerCase().includes(query) ||
        (c.externalId && String(c.externalId).toLowerCase().includes(query)) ||
        (c.cpf && String(c.cpf).toLowerCase().includes(query)) ||
        (c.email && c.email.toLowerCase().includes(query)) ||
        (c.address && c.address.toLowerCase().includes(query)) ||
        (c.notes && c.notes.toLowerCase().includes(query));

      const tagsList = Array.isArray(c.tags) ? c.tags : [];
      const matchesTag = selectedTag === 'all' || tagsList.includes(selectedTag);

      const consumption = getCustomerConsumption(c);
      const ordersCount = consumption.totalOrders;

      const matchesSource = selectedSource === 'all' || 
        (selectedSource === 'orders' && (c.source === 'order' || ordersCount > 0)) ||
        (selectedSource === 'leads' && (c.source !== 'order' && ordersCount === 0)) ||
        (selectedSource === 'instore' && (c.source === 'instore' || c.source === 'pedido_loja' || c.source === 'dine_in')) ||
        (selectedSource === 'bluefocus_erp' && (c.source === 'bluefocus_erp' || Boolean(c.externalId))) ||
        c.source === selectedSource;

      const matchesStatus = statusFilter === 'all' || 
        (statusFilter === 'pending' && c.status === 'pending') ||
        (statusFilter === 'approved' && (c.status === 'approved' || !c.status)) ||
        (statusFilter === 'rejected' && c.status === 'rejected');

      return matchesSearch && matchesTag && matchesSource && matchesStatus;
    }).sort((a, b) => {
      if (sortBy === 'recent') {
        const timeA = a.lastOrderAt || a.createdAt || 0;
        const timeB = b.lastOrderAt || b.createdAt || 0;
        return timeB - timeA;
      }
      if (sortBy === 'spent') {
        const spentA = getCustomerConsumption(a).totalSpent;
        const spentB = getCustomerConsumption(b).totalSpent;
        return spentB - spentA;
      }
      if (sortBy === 'orders') {
        const ordersA = getCustomerConsumption(a).totalOrders;
        const ordersB = getCustomerConsumption(b).totalOrders;
        return ordersB - ordersA;
      }
      if (sortBy === 'name') {
        return a.name.localeCompare(b.name, 'pt-BR');
      }
      return 0;
    });
  }, [customers, searchTerm, selectedTag, selectedSource, statusFilter, sortBy]);

  // Pagination logic
  const totalPages = Math.ceil(filteredCustomers.length / itemsPerPage) || 1;
  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);

  const paginatedCustomers = useMemo(() => {
    const startIndex = (safeCurrentPage - 1) * itemsPerPage;
    return filteredCustomers.slice(startIndex, startIndex + itemsPerPage);
  }, [filteredCustomers, safeCurrentPage, itemsPerPage]);

  // Key Metrics
  const metrics = useMemo(() => {
    const totalCount = customers.length;
    let totalSpent = 0;
    let buyersCount = 0;

    customers.forEach(c => {
      const consumption = getCustomerConsumption(c);
      const ordersCount = consumption.totalOrders;
      const spentAmount = consumption.totalSpent;

      if (ordersCount > 0) {
        buyersCount++;
        totalSpent += spentAmount;
      }
    });

    const avgSpent = buyersCount > 0 ? totalSpent / buyersCount : 0;
    const thirtyDaysAgo = Date.now() - (30 * 24 * 60 * 60 * 1000);
    const newLeadsMonth = customers.filter(c => (c.createdAt || 0) >= thirtyDaysAgo).length;

    return {
      totalCount,
      buyersCount,
      totalSpent,
      avgSpent,
      newLeadsMonth
    };
  }, [customers, orders]);

  const cleanPhoneForWhatsApp = (phone: string) => {
    const digits = phone.replace(/\D/g, '');
    if (digits.length === 10 || digits.length === 11) {
      return `55${digits}`;
    }
    if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) {
      return digits;
    }
    return digits;
  };

  const getWhatsAppLink = (phone: string, customerName?: string, customText?: string) => {
    const cleaned = cleanPhoneForWhatsApp(phone);
    if (!cleaned) return '#';
    let text = customText || customPromoText;
    if (customerName) {
      text = text.replace('{nome}', customerName);
    } else {
      text = text.replace('{nome}', 'Cliente');
    }
    return `https://wa.me/${cleaned}?text=${encodeURIComponent(text)}`;
  };

  const handleCopyPhoneNumbers = () => {
    const phoneList = filteredCustomers
      .map(c => c.phone.replace(/\D/g, ''))
      .filter(p => p.length >= 8)
      .join('\n');

    if (!phoneList) {
      alert('Nenhum número de telefone encontrado com os filtros atuais.');
      return;
    }

    navigator.clipboard.writeText(phoneList);
    setCopiedNumbers(true);
    setTimeout(() => setCopiedNumbers(false), 3000);
  };

  const handleExportCSV = () => {
    if (filteredCustomers.length === 0) {
      alert('Nenhum cliente para exportar.');
      return;
    }

    const headers = ['Cód. ERP', 'Nome', 'CPF/CNPJ', 'WhatsApp / Telefone', 'Email', 'Endereço', 'Origem', 'Data de Registro', 'Total Pedidos', 'Total Gasto (R$)', 'Data Último Pedido', 'Tags', 'Observações'];
    const rows = filteredCustomers.map(c => {
      const consumption = getCustomerConsumption(c);
      return [
        `"${(c.externalId || '').replace(/"/g, '""')}"`,
        `"${(c.name || '').replace(/"/g, '""')}"`,
        `"${(c.cpf || '').replace(/"/g, '""')}"`,
        `"${(c.phone || '').replace(/"/g, '""')}"`,
        `"${(c.email || '').replace(/"/g, '""')}"`,
        `"${(c.address || '').replace(/"/g, '""')}"`,
        `"${(c.source || 'manual').replace(/"/g, '""')}"`,
        c.createdAt ? new Date(c.createdAt).toLocaleDateString('pt-BR') + ' ' + new Date(c.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '',
        consumption.totalOrders || 0,
        (consumption.totalSpent || 0).toFixed(2),
        c.lastOrderAt ? new Date(c.lastOrderAt).toLocaleDateString('pt-BR') : '',
        `"${(Array.isArray(c.tags) ? c.tags.join(', ') : '').replace(/"/g, '""')}"`,
        `"${(c.notes || '').replace(/"/g, '""')}"`
      ];
    });

    const csvContent = '\uFEFF' + [headers.join(';'), ...rows.map(r => r.join(';'))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `clientes_leads_balbec_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">

      {/* Header & Main Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 bg-orange-600 text-white rounded-2xl shadow-sm">
              <Users className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-2xl font-bold text-stone-800 flex items-center gap-2">
                <span>Clientes & Leads</span>
                <span className="text-xs bg-orange-100 text-orange-700 px-2.5 py-1 rounded-full font-black">
                  {customers.length} cadastrados
                </span>
              </h2>
              <p className="text-xs text-stone-500 font-medium">
                Base de contatos automáticos, histórico de consumo e ofertas personalizadas para WhatsApp.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onSyncBlueFocusCustomers && (
            <>
              <button
                type="button"
                onClick={() => onSyncBlueFocusCustomers()}
                disabled={isSyncingERP || isSyncing}
                className="flex items-center gap-2 px-3.5 py-2.5 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-bold rounded-xl text-xs transition-all shadow-sm disabled:opacity-50 cursor-pointer"
                title="Sincronizar novos clientes ou alterações cadastrais do ERP BlueFocus"
              >
                <RefreshCw className={`w-4 h-4 ${isSyncingERP ? 'animate-spin' : ''}`} />
                <span>{isSyncingERP ? 'Sincronizando ERP...' : 'Sincronizar Alterações (ERP)'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  localStorage.setItem('bluefocus_cliente_carga_numero', '0');
                  localStorage.setItem('bluefocus_cliente_carga_sequencia', '0');
                  localStorage.setItem('bluefocus_start_pessoa_id', '0');
                  localStorage.setItem('bluefocus_tipo_atualizacao_cliente', 'C');
                  onSyncBlueFocusCustomers({
                    cargaNumero: 0,
                    cargaSequencia: 0,
                    startPessoaId: 0,
                    tipoAtualizacao: 'C'
                  });
                }}
                disabled={isSyncingERP || isSyncing}
                className="flex items-center gap-2 px-3.5 py-2.5 bg-purple-600 hover:bg-purple-700 active:scale-95 text-white font-bold rounded-xl text-xs transition-all shadow-sm disabled:opacity-50 cursor-pointer"
                title="Zera marcadores e faz uma Carga Total de todos os clientes do ERP BlueFocus"
              >
                <RefreshCw className={`w-4 h-4 ${isSyncingERP ? 'animate-spin' : ''}`} />
                <span>Zerar & Sincronizar Tudo (Carga Total)</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleSyncFromOrders}
            disabled={isSyncing || isSyncingERP}
            className="flex items-center gap-2 px-3.5 py-2.5 bg-stone-100 hover:bg-stone-200 active:scale-95 text-stone-700 font-bold rounded-xl text-xs transition-all shadow-xs disabled:opacity-50 cursor-pointer"
            title="Importar e atualizar clientes com base em todos os pedidos realizados"
          >
            <RefreshCw className={`w-4 h-4 text-stone-600 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Sincronizando...' : 'Sincronizar Pedidos'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowMarketingModal(true)}
            className="flex items-center gap-2 px-3.5 py-2.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold rounded-xl text-xs transition-all shadow-sm cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            <span>Disparo WhatsApp</span>
          </button>

          <button
            type="button"
            onClick={() => setIsTermSettlementModalOpen(true)}
            className="flex items-center gap-2 px-3.5 py-2.5 bg-purple-600 hover:bg-purple-700 active:scale-95 text-white font-bold rounded-xl text-xs transition-all shadow-sm cursor-pointer"
            title="Resumo de Acerto Diário por Sub-Cliente para Vendas à Prazo"
          >
            <span>📋 Acerto Diário • À Prazo</span>
          </button>

          <button
            type="button"
            onClick={() => handleOpenModal()}
            className="flex items-center gap-2 px-4 py-2.5 bg-orange-600 hover:bg-orange-700 active:scale-95 text-white font-bold rounded-xl text-xs transition-all shadow-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Novo Lead</span>
          </button>
        </div>
      </div>

      {syncSuccessMsg && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-bold flex items-center gap-2 animate-in fade-in">
          <Check className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{syncSuccessMsg}</span>
        </div>
      )}

      {pendingCount > 0 && (
        <div className="p-4 bg-amber-50 border-2 border-amber-300 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs animate-in fade-in">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center font-black shrink-0 shadow-xs">
              <Clock className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-black text-amber-950 uppercase tracking-tight">
                {pendingCount} {pendingCount === 1 ? 'Novo Cadastro Pendente de Aprovação' : 'Novos Cadastros Pendentes de Aprovação'}
              </h3>
              <p className="text-xs text-amber-800 font-medium">
                Revise os cadastros solicitados na tela de login e clique em Aprovar ou Reprovar para liberar o acesso.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setStatusFilter(statusFilter === 'pending' ? 'all' : 'pending')}
            className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all cursor-pointer shrink-0 shadow-xs"
          >
            {statusFilter === 'pending' ? 'Mostrar Todos' : `Ver Pendentes (${pendingCount})`}
          </button>
        </div>
      )}

      {/* Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-2xl shadow-xs border border-stone-100 flex items-center justify-between">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-stone-400">Total de Leads</span>
            <p className="text-2xl font-black text-stone-800 mt-1">{metrics.totalCount}</p>
            <span className="text-[11px] text-stone-500 font-medium">Contatos no sistema</span>
          </div>
          <div className="p-3 bg-orange-50 text-orange-600 rounded-2xl">
            <Users className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl shadow-xs border border-stone-100 flex items-center justify-between">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-stone-400">Clientes Ativos</span>
            <p className="text-2xl font-black text-emerald-600 mt-1">{metrics.buyersCount}</p>
            <span className="text-[11px] text-stone-500 font-medium">Já realizaram compras</span>
          </div>
          <div className="p-3 bg-emerald-50 text-emerald-600 rounded-2xl">
            <ShoppingBag className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl shadow-xs border border-stone-100 flex items-center justify-between">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-stone-400">Total em Vendas</span>
            <p className="text-2xl font-black text-stone-800 mt-1">{formatCurrency(metrics.totalSpent)}</p>
            <span className="text-[11px] text-stone-500 font-medium">Acumulado dos clientes</span>
          </div>
          <div className="p-3 bg-blue-50 text-blue-600 rounded-2xl">
            <DollarSign className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl shadow-xs border border-stone-100 flex items-center justify-between">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-stone-400">Ticket Médio</span>
            <p className="text-2xl font-black text-purple-600 mt-1">{formatCurrency(metrics.avgSpent)}</p>
            <span className="text-[11px] text-stone-500 font-medium">Por cliente pagante</span>
          </div>
          <div className="p-3 bg-purple-50 text-purple-600 rounded-2xl">
            <Award className="w-6 h-6" />
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white p-4 rounded-2xl shadow-xs border border-stone-100 space-y-3">
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          {/* Search Box */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
            <input
              type="text"
              placeholder="Buscar por nome, CPF/CNPJ, WhatsApp, email, produto consumido ou tags..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-sm focus:bg-white focus:ring-2 focus:ring-orange-500 focus:outline-none transition-all"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-600 p-1"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Filters & Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className={`px-3 py-2 border rounded-xl text-xs font-black transition-all cursor-pointer bg-stone-50 text-stone-700 border-stone-200`}
            >
              <option value="all">Todos os Status ({customers.length})</option>
              <option value="pending">🟡 Pendentes de Aprovação ({pendingCount})</option>
              <option value="approved">🟢 Aprovados / Ativos ({approvedCount})</option>
              <option value="rejected">🔴 Reprovados / Inativos ({rejectedCount})</option>
            </select>

            <select
              value={selectedSource}
              onChange={(e) => setSelectedSource(e.target.value)}
              className="px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs font-semibold text-stone-700 focus:outline-none focus:ring-2 focus:ring-orange-500"
            >
              <option value="all">Todas as Origens</option>
              <option value="bluefocus_erp">BlueFocus ERP</option>
              <option value="orders">Com Pedidos Realizados</option>
              <option value="leads">Apenas Leads (Sem compras)</option>
              <option value="instore">Retirada / Presencial</option>
              <option value="popup_novidades">Popup de Novidades</option>
              <option value="manual">Cadastro Manual</option>
            </select>

            {allTags.length > 0 && (
              <select
                value={selectedTag}
                onChange={(e) => setSelectedTag(e.target.value)}
                className="px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs font-semibold text-stone-700 focus:outline-none focus:ring-2 focus:ring-orange-500"
              >
                <option value="all">Todas as Tags</option>
                {allTags.map(tag => (
                  <option key={tag} value={tag}>Tag: {tag}</option>
                ))}
              </select>
            )}

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="px-3 py-2 bg-stone-50 border border-stone-200 rounded-xl text-xs font-semibold text-stone-700 focus:outline-none focus:ring-2 focus:ring-orange-500"
            >
              <option value="recent">Mais Recentes</option>
              <option value="spent">Maior Valor Gasto</option>
              <option value="orders">Mais Pedidos</option>
              <option value="name">Nome (A-Z)</option>
            </select>

            <button
              type="button"
              onClick={handleCopyPhoneNumbers}
              className="flex items-center gap-1.5 px-3 py-2 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-xl text-xs font-bold transition-colors cursor-pointer"
              title="Copiar lista de telefones/WhatsApp para lista de transmissão"
            >
              {copiedNumbers ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedNumbers ? 'Copiados!' : 'Copiar Telefones'}</span>
            </button>

            <button
              type="button"
              onClick={handleExportCSV}
              className="flex items-center gap-1.5 px-3 py-2 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-xl text-xs font-bold transition-colors cursor-pointer"
              title="Exportar planilha em Excel / CSV"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Exportar CSV</span>
            </button>
          </div>
        </div>
      </div>

      {/* Customers List Table */}
      <div className="bg-white rounded-2xl shadow-xs border border-stone-100 overflow-hidden">
        {filteredCustomers.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <div className="w-12 h-12 bg-orange-100 text-orange-600 rounded-full flex items-center justify-center mx-auto">
              <Users className="w-6 h-6" />
            </div>
            <h3 className="text-base font-bold text-stone-800">Nenhum cliente ou lead encontrado</h3>
            <p className="text-xs text-stone-500 max-w-sm mx-auto">
              {searchTerm || selectedTag !== 'all' || selectedSource !== 'all'
                ? 'Tente remover os filtros de busca para visualizar os registros.'
                : 'Quando clientes realizarem pedidos ou preencherem o cadastro de novidades, eles aparecerão aqui automaticamente.'}
            </p>
            <div className="pt-2 flex flex-wrap justify-center gap-2">
              {onSyncBlueFocusCustomers && (
                <button
                  type="button"
                  onClick={() => {
                    localStorage.setItem('bluefocus_cliente_carga_numero', '0');
                    localStorage.setItem('bluefocus_cliente_carga_sequencia', '0');
                    localStorage.setItem('bluefocus_start_pessoa_id', '0');
                    localStorage.setItem('bluefocus_tipo_atualizacao_cliente', 'C');
                    onSyncBlueFocusCustomers({
                      cargaNumero: 0,
                      cargaSequencia: 0,
                      startPessoaId: 0,
                      tipoAtualizacao: 'C'
                    });
                  }}
                  disabled={isSyncingERP}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncingERP ? 'animate-spin' : ''}`} />
                  <span>Sincronizar Clientes do BlueFocus ERP</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleSyncFromOrders}
                className="px-4 py-2 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-xl text-xs font-bold"
              >
                Sincronizar Pedidos Existentes
              </button>
              <button
                type="button"
                onClick={() => handleOpenModal()}
                className="px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-xs font-bold"
              >
                Cadastrar Manualmente
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-stone-50 border-b border-stone-100 text-[11px] font-bold uppercase tracking-wider text-stone-500">
                  <th className="py-3.5 px-4">Cliente / CNPJ-CPF</th>
                  <th className="py-3.5 px-4 text-center whitespace-nowrap">Data Registro</th>
                  <th className="py-3.5 px-4">Contato (WhatsApp)</th>
                  <th className="py-3.5 px-4">Meta Mensal (META) & Consumo</th>
                  <th className="py-3.5 px-4">Origem & Status</th>
                  <th className="py-3.5 px-4 text-right">Ações & Aprovação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 text-sm">
                {paginatedCustomers.map(customer => {
                  const consumption = getCustomerConsumption(customer);
                  const hasOrders = consumption.totalOrders > 0;
                  const formattedPhone = customer.phone;
                  const tagsList = Array.isArray(customer.tags) 
                    ? customer.tags 
                    : typeof customer.tags === 'string' ? [customer.tags] : [];

                  const topItems = consumption.topProducts.slice(0, 2);
                  const goalValue = Number(customer.monthlyGoal) || 0;
                  const monthlySpent = consumption.currentMonthSpent || 0;
                  const goalPercent = goalValue > 0 ? Math.min(100, Math.round((monthlySpent / goalValue) * 100)) : 0;
                  const cleanDocDigits = String(customer.cpf || '').replace(/\D/g, '');
                  const loginPassPreview = cleanDocDigits.length >= 5 ? cleanDocDigits.slice(0, 5) : (customer.password || '---');

                  return (
                    <tr key={customer.id} className={`hover:bg-stone-50/70 transition-colors group ${customer.status === 'pending' ? 'bg-amber-50/40' : ''}`}>
                      {/* Name & Avatar */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <div className={`w-9 h-9 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${
                            customer.status === 'pending'
                              ? 'bg-amber-500 text-white shadow-xs'
                              : hasOrders
                              ? 'bg-orange-500 text-white shadow-xs'
                              : 'bg-stone-200 text-stone-700'
                          }`}>
                            {customer.name ? customer.name.charAt(0).toUpperCase() : '?'}
                          </div>
                          <div>
                            <div className="font-bold text-stone-800 flex items-center gap-1.5 flex-wrap">
                              <span>{customer.name || 'Sem Nome'}</span>
                              {customer.externalId && (
                                <span className="text-[10px] bg-blue-100 text-blue-800 font-black px-1.5 py-0.2 rounded-md">
                                  ERP #{customer.externalId}
                                </span>
                              )}
                              {customer.status === 'pending' && (
                                <span className="text-[10px] bg-amber-100 text-amber-900 border border-amber-300 font-black px-2 py-0.5 rounded-md">
                                  🟡 Pendente de Aprovação
                                </span>
                              )}
                              {customer.status === 'rejected' && (
                                <span className="text-[10px] bg-red-100 text-red-800 border border-red-300 font-bold px-1.5 py-0.2 rounded-md">
                                  🔴 Reprovado
                                </span>
                              )}
                              {hasOrders && (
                                <span className="text-[10px] bg-orange-100 text-orange-800 font-black px-1.5 py-0.2 rounded-md">
                                  Comprador
                                </span>
                              )}
                            </div>
                            {customer.cpf ? (
                              <div className="flex items-center gap-2 mt-0.5">
                                <span className="text-[11px] text-stone-600 font-mono font-bold">
                                  CNPJ/CPF: {customer.cpf}
                                </span>
                                <span className="text-[10px] bg-stone-100 text-stone-700 px-1.5 py-0.2 rounded font-mono border border-stone-200">
                                  Senha: {loginPassPreview}
                                </span>
                              </div>
                            ) : (
                              <p className="text-[10px] text-amber-600 font-semibold mt-0.5">
                                Sem CNPJ/CPF cadastrado
                              </p>
                            )}
                            {customer.address && (
                              <p className="text-xs text-stone-400 flex items-center gap-1 mt-0.5 max-w-xs truncate" title={customer.address}>
                                <MapPin className="w-3 h-3 shrink-0 text-stone-400" />
                                <span>{customer.address}</span>
                              </p>
                            )}
                            {customer.notes && (
                              <p className="text-[11px] text-stone-500 italic mt-0.5">
                                "{customer.notes}"
                              </p>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Registration Date */}
                      <td className="py-3.5 px-4 text-center">
                        <div className="flex flex-col items-center gap-0.5">
                          <span className="text-xs font-bold text-stone-700 whitespace-nowrap">
                            {customer.createdAt ? new Date(customer.createdAt).toLocaleDateString('pt-BR') : '---'}
                          </span>
                          <span className="text-[10px] text-stone-400 font-medium">
                            {customer.createdAt ? new Date(customer.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''}
                          </span>
                        </div>
                      </td>

                      {/* Contact Info */}
                      <td className="py-3.5 px-4">
                        <div className="space-y-1">
                          <a
                            href={getWhatsAppLink(customer.phone, customer.name)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1 rounded-lg transition-colors"
                            title="Conversar diretamente no WhatsApp"
                          >
                            <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
                            <span>{formattedPhone}</span>
                          </a>
                          {customer.email && (
                            <div className="text-xs text-stone-500 flex items-center gap-1">
                              <Mail className="w-3 h-3 text-stone-400" />
                              <span className="truncate max-w-[180px]">{customer.email}</span>
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Customer Monthly Goal (META) & Consumption */}
                      <td className="py-3.5 px-4 min-w-[230px]">
                        <div className="space-y-2">
                          {/* Monthly Goal Progress Block */}
                          {goalValue > 0 ? (
                            <div className="bg-stone-50 border border-stone-200 rounded-xl p-2.5 space-y-1.5">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="font-black text-stone-700 uppercase tracking-tight">
                                  🎯 Meta do Mês: {formatCurrency(goalValue)}
                                </span>
                                <span className={`font-black px-1.5 py-0.2 rounded ${
                                  goalPercent >= 100
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-orange-100 text-orange-800'
                                }`}>
                                  {goalPercent}%
                                </span>
                              </div>
                              <div className="w-full bg-stone-200 h-2 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all duration-500 ${
                                    goalPercent >= 100
                                      ? 'bg-emerald-500'
                                      : 'bg-gradient-to-r from-orange-500 to-amber-500'
                                  }`}
                                  style={{ width: `${Math.min(100, goalPercent)}%` }}
                                />
                              </div>
                              <div className="flex items-center justify-between text-[10px] text-stone-500 font-semibold">
                                <span>Comprado no mês: <strong className="text-stone-800">{formatCurrency(monthlySpent)}</strong></span>
                                <button
                                  type="button"
                                  onClick={() => handleOpenModal(customer)}
                                  className="text-orange-600 hover:underline font-bold cursor-pointer"
                                >
                                  Alterar Meta
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between bg-stone-50 border border-dashed border-stone-200 rounded-xl px-2.5 py-1.5 text-[11px]">
                              <span className="text-stone-500 font-medium">
                                Meta em branco (Compra livre) • Mês: <strong className="text-stone-700">{formatCurrency(monthlySpent)}</strong>
                              </span>
                              <button
                                type="button"
                                onClick={() => handleOpenModal(customer)}
                                className="ml-2 text-[10px] font-black text-orange-600 hover:text-orange-700 hover:underline cursor-pointer shrink-0"
                              >
                                + Definir Meta
                              </button>
                            </div>
                          )}

                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-stone-800">
                              Total: {consumption.totalOrders} {consumption.totalOrders === 1 ? 'pedido' : 'pedidos'}
                            </span>
                            <span className="text-xs text-stone-300">•</span>
                            <span className="text-xs font-black text-emerald-600">
                              {formatCurrency(consumption.totalSpent)}
                            </span>
                          </div>

                          {/* Top Consumed Products Badges */}
                          {topItems.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {topItems.map((item, idx) => (
                                <span 
                                  key={idx} 
                                  className="inline-flex items-center gap-1 text-[11px] bg-amber-50 border border-amber-200 text-amber-900 font-semibold px-2 py-0.5 rounded-lg shadow-2xs"
                                  title={`${item.name} - Pedido ${item.quantity} vezes (${formatCurrency(item.totalSpent)})`}
                                >
                                  <Flame className="w-3 h-3 text-amber-600 shrink-0" />
                                  <span className="max-w-[130px] truncate">{item.name}</span>
                                  <span className="text-amber-700 font-black">({item.quantity}x)</span>
                                </span>
                              ))}

                              <button
                                type="button"
                                onClick={() => handleOpenConsumptionProfile(customer)}
                                className="inline-flex items-center gap-1 text-[10px] font-bold text-orange-600 hover:text-orange-700 hover:underline cursor-pointer ml-1"
                                title="Ver análise detalhada de consumo e gerar oferta personalizada"
                              >
                                <span>Ver mais ({consumption.topProducts.length})</span>
                                <ChevronRight className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Source & Tags */}
                      <td className="py-3.5 px-4">
                        <div className="space-y-1.5">
                          <div>
                            <span className={`inline-block text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md ${
                              customer.source === 'bluefocus_erp'
                                ? 'bg-blue-100 text-blue-800 border border-blue-200'
                                : customer.source === 'cadastro_cliente'
                                ? 'bg-amber-100 text-amber-900 border border-amber-200'
                                : (customer.source === 'instore' || customer.source === 'pedido_loja' || customer.source === 'dine_in')
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-stone-100 text-stone-700'
                            }`}>
                              {customer.source === 'bluefocus_erp' ? 'BlueFocus ERP' :
                               customer.source === 'cadastro_cliente' ? 'Novo Cadastro App' :
                               (customer.source === 'instore' || customer.source === 'pedido_loja' || customer.source === 'dine_in') ? 'Retirada' :
                               'Manual / Sistema'}
                            </span>
                            {customer.pagamentoAPrazo && (
                              <span className="inline-block text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-purple-100 text-purple-900 border border-purple-300 ml-1">
                                📋 À Prazo
                              </span>
                            )}
                          </div>
                          {tagsList.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {tagsList.map((tag, idx) => (
                                <span key={idx} className="text-[10px] bg-stone-100 text-stone-600 px-1.5 py-0.5 rounded font-medium">
                                  #{tag}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          {customer.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleApproveCustomer(customer)}
                                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-black text-xs transition-colors cursor-pointer flex items-center gap-1 shadow-xs"
                                title="Aprovar cadastro e liberar login"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Aprovar</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRejectCustomer(customer)}
                                className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-xl font-black text-xs transition-colors cursor-pointer flex items-center gap-1 shadow-xs"
                                title="Reprovar cadastro"
                              >
                                <X className="w-3.5 h-3.5" />
                                <span>Reprovar</span>
                              </button>
                            </>
                          )}

                          {customer.status === 'rejected' && (
                            <button
                              type="button"
                              onClick={() => handleApproveCustomer(customer)}
                              className="px-2.5 py-1.5 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded-xl font-bold text-xs transition-colors cursor-pointer"
                              title="Reconsiderar e aprovar cliente"
                            >
                              Aprovar
                            </button>
                          )}

                          {/* Dedicated Consumption Intelligence & Targeted Offer Button */}
                          <button
                            type="button"
                            onClick={() => handleOpenConsumptionProfile(customer)}
                            className="flex items-center gap-1 px-2.5 py-1.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white rounded-xl font-bold text-xs shadow-xs transition-transform active:scale-95 cursor-pointer"
                            title="Ver o que o cliente mais consumiu e disparar oferta direcionada no WhatsApp"
                          >
                            <Gift className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Oferta Direcionada</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleOpenModal(customer)}
                            className="p-2 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-xl transition-colors cursor-pointer"
                            title="Editar Dados e Meta Mensal do Cliente"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDelete(customer.id, customer.name)}
                            className="p-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-xl transition-colors cursor-pointer"
                            title="Excluir Cliente"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        {filteredCustomers.length > 0 && (
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-5 py-3.5 border-t border-stone-100 bg-stone-50/70">
            <div className="text-xs text-stone-500 font-medium">
              Mostrando <span className="font-bold text-stone-800">{Math.min((safeCurrentPage - 1) * itemsPerPage + 1, filteredCustomers.length)}</span> a <span className="font-bold text-stone-800">{Math.min(safeCurrentPage * itemsPerPage, filteredCustomers.length)}</span> de <span className="font-bold text-stone-800">{filteredCustomers.length}</span> clientes
            </div>

            {totalPages > 1 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  disabled={safeCurrentPage === 1}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-xl border border-stone-200 bg-white text-xs font-semibold text-stone-700 hover:bg-stone-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Anterior</span>
                </button>

                <div className="flex items-center gap-1">
                  {Array.from({ length: totalPages }, (_, i) => i + 1)
                    .filter(page => {
                      return (
                        page === 1 ||
                        page === totalPages ||
                        Math.abs(page - safeCurrentPage) <= 1
                      );
                    })
                    .reduce<(number | string)[]>((acc, page, index, arr) => {
                      if (index > 0 && page - (arr[index - 1] as number) > 1) {
                        acc.push(`ellipsis-${page}`);
                      }
                      acc.push(page);
                      return acc;
                    }, [])
                    .map(item => {
                      if (typeof item === 'string') {
                        return (
                          <span key={item} className="px-1.5 text-stone-400 text-xs font-bold select-none">
                            ...
                          </span>
                        );
                      }
                      const isActive = item === safeCurrentPage;
                      return (
                        <button
                          key={item}
                          type="button"
                          onClick={() => setCurrentPage(item)}
                          className={`w-8 h-8 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-orange-600 text-white shadow-xs'
                              : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-100'
                          }`}
                        >
                          {item}
                        </button>
                      );
                    })}
                </div>

                <button
                  type="button"
                  onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                  disabled={safeCurrentPage === totalPages}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-xl border border-stone-200 bg-white text-xs font-semibold text-stone-700 hover:bg-stone-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <span>Próximo</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Consumption Intelligence & Targeted WhatsApp Offer Modal */}
      {selectedProfileCustomer && (() => {
        const profile = getCustomerConsumption(selectedProfileCustomer);
        const hasHistory = profile.topProducts.length > 0;
        const maxQty = profile.topProducts.length > 0 ? profile.topProducts[0].quantity : 1;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
            <div className="bg-white w-full max-w-2xl rounded-3xl shadow-2xl border border-stone-200 overflow-hidden flex flex-col max-h-[90vh]">
              {/* Modal Header */}
              <div className="p-6 bg-gradient-to-r from-stone-900 via-stone-800 to-orange-950 text-white flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="p-3 bg-gradient-to-br from-amber-400 to-orange-600 text-stone-950 rounded-2xl shadow-inner font-black">
                    <TrendingUp className="w-6 h-6 text-white" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-bold text-lg text-white">
                        Perfil de Consumo: {selectedProfileCustomer.name || 'Cliente'}
                      </h3>
                      {profile.totalOrders > 2 && (
                        <span className="bg-amber-400/20 text-amber-300 border border-amber-400/40 text-[10px] font-black px-2 py-0.5 rounded-full">
                          ★ Cliente Fiel
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-stone-300 flex items-center gap-2 mt-0.5">
                      <span>WhatsApp: {selectedProfileCustomer.phone}</span>
                      {selectedProfileCustomer.address && <span>• {selectedProfileCustomer.address}</span>}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedProfileCustomer(null)}
                  className="p-2 hover:bg-white/10 rounded-full text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-6 overflow-y-auto space-y-6 flex-1 text-stone-800">
                {/* Stats row */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="bg-stone-50 p-3.5 rounded-2xl border border-stone-200">
                    <span className="text-[10px] font-bold uppercase text-stone-400 block">Total Pedidos</span>
                    <span className="text-lg font-black text-stone-800">{profile.totalOrders}</span>
                  </div>
                  <div className="bg-emerald-50 p-3.5 rounded-2xl border border-emerald-200">
                    <span className="text-[10px] font-bold uppercase text-emerald-700 block">Total Gasto</span>
                    <span className="text-lg font-black text-emerald-700">{formatCurrency(profile.totalSpent)}</span>
                  </div>
                  <div className="bg-purple-50 p-3.5 rounded-2xl border border-purple-200">
                    <span className="text-[10px] font-bold uppercase text-purple-700 block">Ticket Médio</span>
                    <span className="text-lg font-black text-purple-700">
                      {formatCurrency(profile.totalOrders > 0 ? profile.totalSpent / profile.totalOrders : 0)}
                    </span>
                  </div>
                  <div className="bg-amber-50 p-3.5 rounded-2xl border border-amber-200">
                    <span className="text-[10px] font-bold uppercase text-amber-700 block">Itens Comprados</span>
                    <span className="text-lg font-black text-amber-800">{profile.totalItemsOrdered} itens</span>
                  </div>
                </div>

                {/* Ranking of Most Consumed Products */}
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <h4 className="text-sm font-black text-stone-800 flex items-center gap-1.5 uppercase tracking-wide">
                      <Flame className="w-4 h-4 text-orange-600" />
                      <span>Produtos Mais Consumidos pelo Cliente</span>
                    </h4>
                    {profile.favoriteCategoryName && (
                      <span className="text-[11px] bg-stone-100 text-stone-700 font-bold px-2 py-0.5 rounded-full">
                        Categoria Favorita: {profile.favoriteCategoryName}
                      </span>
                    )}
                  </div>

                  {hasHistory ? (
                    <div className="space-y-2.5 bg-stone-50 p-4 rounded-2xl border border-stone-200">
                      {profile.topProducts.map((prod, index) => {
                        const pct = Math.round((prod.quantity / maxQty) * 100);
                        return (
                          <div key={prod.productId} className="space-y-1">
                            <div className="flex items-center justify-between text-xs font-bold text-stone-800">
                              <div className="flex items-center gap-2">
                                <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black ${
                                  index === 0 ? 'bg-amber-500 text-white' : index === 1 ? 'bg-stone-300 text-stone-800' : 'bg-stone-200 text-stone-600'
                                }`}>
                                  {index + 1}
                                </span>
                                <span>{prod.name}</span>
                              </div>
                              <div className="flex items-center gap-3">
                                <span className="text-stone-500 font-medium">{formatCurrency(prod.totalSpent)}</span>
                                <span className="bg-amber-100 text-amber-900 px-2 py-0.5 rounded-md font-black">
                                  {prod.quantity}x
                                </span>
                              </div>
                            </div>
                            <div className="w-full bg-stone-200 rounded-full h-2 overflow-hidden">
                              <div 
                                className="bg-gradient-to-r from-amber-500 to-orange-500 h-2 rounded-full transition-all" 
                                style={{ width: `${Math.max(pct, 5)}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-4 bg-stone-50 rounded-2xl border border-dashed border-stone-300 text-center space-y-1 text-xs text-stone-500">
                      <p className="font-bold text-stone-700">Este cliente ainda não realizou pedidos registrados.</p>
                      <p>Envie uma oferta de boas-vindas ou convite especial para realizar o primeiro pedido!</p>
                    </div>
                  )}
                </div>

                {/* Personalized WhatsApp Offer Generator */}
                <div className="bg-gradient-to-br from-emerald-50 to-teal-50/50 p-5 rounded-2xl border border-emerald-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-black text-emerald-950 flex items-center gap-2 uppercase tracking-wide">
                      <Gift className="w-4 h-4 text-emerald-600" />
                      <span>Gerador de Oferta Personalizada no WhatsApp</span>
                    </h4>
                    <span className="text-[10px] bg-emerald-200/60 text-emerald-800 font-bold px-2 py-0.5 rounded-full">
                      1-Clique para Enviar
                    </span>
                  </div>

                  <p className="text-xs text-emerald-800">
                    O sistema analisou os itens favoritos e gerou mensagens prontas para você fechar novas vendas com este cliente:
                  </p>

                  {/* Template selector chips */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => handleSelectOfferTemplate('favorito')}
                      className={`p-2 rounded-xl text-xs font-bold border transition-all text-left cursor-pointer ${
                        selectedOfferTemplate === 'favorito'
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                          : 'bg-white text-emerald-900 border-emerald-200 hover:bg-emerald-100/50'
                      }`}
                    >
                      🥖 Fornada do Favorito
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectOfferTemplate('categoria')}
                      className={`p-2 rounded-xl text-xs font-bold border transition-all text-left cursor-pointer ${
                        selectedOfferTemplate === 'categoria'
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                          : 'bg-white text-emerald-900 border-emerald-200 hover:bg-emerald-100/50'
                      }`}
                    >
                      🥐 Novidade da Categoria
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectOfferTemplate('saudades')}
                      className={`p-2 rounded-xl text-xs font-bold border transition-all text-left cursor-pointer ${
                        selectedOfferTemplate === 'saudades'
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                          : 'bg-white text-emerald-900 border-emerald-200 hover:bg-emerald-100/50'
                      }`}
                    >
                      ☕ Saudades & Retorno
                    </button>
                  </div>

                  {/* Message editor */}
                  <textarea
                    rows={4}
                    value={customOfferText}
                    onChange={(e) => setCustomOfferText(e.target.value)}
                    className="w-full p-3 bg-white border border-emerald-300 rounded-xl text-xs text-stone-800 focus:outline-none focus:ring-2 focus:ring-emerald-500 font-sans leading-relaxed"
                  />

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(customOfferText);
                        setCopiedOfferText(true);
                        setTimeout(() => setCopiedOfferText(false), 2500);
                      }}
                      className="px-3 py-2 bg-white hover:bg-stone-50 border border-emerald-300 text-emerald-800 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedOfferText ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedOfferText ? 'Mensagem Copiada!' : 'Copiar Texto'}</span>
                    </button>

                    <a
                      href={getWhatsAppLink(selectedProfileCustomer.phone, selectedProfileCustomer.name, customOfferText)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-sm transition-transform active:scale-95"
                    >
                      <Send className="w-4 h-4" />
                      <span>Abrir no WhatsApp e Enviar</span>
                    </a>
                  </div>
                </div>

                {/* Historical Orders breakdown */}
                {profile.matchedOrders.length > 0 && (
                  <div className="space-y-3">
                    <h4 className="text-sm font-black text-stone-800 flex items-center gap-1.5 uppercase tracking-wide">
                      <ShoppingBag className="w-4 h-4 text-stone-600" />
                      <span>Histórico de Pedidos Realizados ({profile.matchedOrders.length})</span>
                    </h4>

                    <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                      {profile.matchedOrders.map((ord, idx) => {
                        const items = Array.isArray(ord.items) ? ord.items : [];
                        return (
                          <div key={ord.id || idx} className="p-3 bg-stone-50 border border-stone-200 rounded-xl space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-bold text-stone-800">
                                Pedido #{ord.id?.slice(-5) || idx + 1} • {new Date(ord.createdAt).toLocaleDateString('pt-BR')} {new Date(ord.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                              </span>
                              <span className="font-black text-emerald-700">{formatCurrency(ord.total)}</span>
                            </div>
                            <div className="text-[11px] text-stone-600 flex flex-wrap gap-1">
                              {items.map((it: any, itIdx: number) => (
                                <span key={itIdx} className="bg-white border border-stone-200 px-1.5 py-0.5 rounded text-stone-700">
                                  {it.quantity}x {it.name}
                                </span>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Modal Footer */}
              <div className="p-4 bg-stone-50 border-t border-stone-200 flex justify-end">
                <button
                  type="button"
                  onClick={() => setSelectedProfileCustomer(null)}
                  className="px-5 py-2 bg-stone-200 hover:bg-stone-300 text-stone-800 rounded-xl text-xs font-bold cursor-pointer"
                >
                  Fechar Análise
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Marketing / WhatsApp Broadcast Modal */}
      {showMarketingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white w-full max-w-xl rounded-3xl shadow-2xl border border-stone-200 overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-6 bg-gradient-to-r from-emerald-700 to-emerald-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-white/20 text-white rounded-2xl">
                  <Sparkles className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="font-bold text-lg text-white">Ações de Marketing no WhatsApp</h3>
                  <p className="text-xs text-emerald-100">Envio de promoções e comunicados para seus clientes</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMarketingModal(false)}
                className="p-2 hover:bg-white/10 rounded-full text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 flex-1">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-stone-700 mb-1">
                  Modelos Prontos de Mensagem
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPromoMessageTemplate('ola_cliente');
                      setCustomPromoText(`Olá {nome}! 🥟\nPassando para avisar que o cardápio da ${storeInfo.name || 'BALBEC - REVENDA'} está cheio de delícias fresquinhas esperando por você hoje!\n\nConfira e faça seu pedido direto pelo link:\n${window.location.origin}`);
                    }}
                    className={`p-2.5 text-xs font-bold rounded-xl border text-left transition-all ${
                      promoMessageTemplate === 'ola_cliente' 
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800' 
                        : 'border-stone-200 text-stone-700 hover:bg-stone-50'
                    }`}
                  >
                    ✨ Cardápio do Dia
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPromoMessageTemplate('cupom_especial');
                      setCustomPromoText(`Oi {nome}! 🥐\nTemos uma surpresa especial para você na ${storeInfo.name || 'BALBEC - REVENDA'} hoje!\nUse nosso cardápio online e saboreie nossos produtos artesanais quentinhos.\n\nAcesse agora:\n${window.location.origin}`);
                    }}
                    className={`p-2.5 text-xs font-bold rounded-xl border text-left transition-all ${
                      promoMessageTemplate === 'cupom_especial' 
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800' 
                        : 'border-stone-200 text-stone-700 hover:bg-stone-50'
                    }`}
                  >
                    🎁 Promoção Especial
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPromoMessageTemplate('saudades');
                      setCustomPromoText(`Olá {nome}! ☕\nSentimos sua falta na ${storeInfo.name || 'BALBEC - REVENDA'}!\nQue tal salgados quentinhos ou um pedido especial hoje?\n\nFaça seu pedido em segundos pelo link:\n${window.location.origin}`);
                    }}
                    className={`p-2.5 text-xs font-bold rounded-xl border text-left transition-all ${
                      promoMessageTemplate === 'saudades' 
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800' 
                        : 'border-stone-200 text-stone-700 hover:bg-stone-50'
                    }`}
                  >
                    💌 Sentimos sua Falta
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-stone-700 mb-1">
                  Mensagem Personalizada (Use {"{nome}"} para inserir o nome do cliente)
                </label>
                <textarea
                  rows={5}
                  value={customPromoText}
                  onChange={(e) => setCustomPromoText(e.target.value)}
                  className="w-full p-3 bg-stone-50 border border-stone-200 rounded-xl text-xs focus:bg-white focus:ring-2 focus:ring-emerald-500 focus:outline-none leading-relaxed font-sans"
                />
              </div>

              <div className="p-3 bg-stone-50 rounded-xl border border-stone-200 space-y-1">
                <span className="text-[11px] font-bold text-stone-600 uppercase tracking-wider block">Prévia da Mensagem:</span>
                <p className="text-xs text-stone-800 whitespace-pre-line bg-white p-3 rounded-lg border border-stone-200 font-sans">
                  {customPromoText.replace('{nome}', 'Maria')}
                </p>
              </div>

              <div className="pt-2">
                <p className="text-[11px] text-stone-500">
                  Dica: Para disparar individualmente com o nome personalizado, use o botão verde de WhatsApp ao lado de cada cliente na tabela.
                </p>
              </div>
            </div>

            <div className="p-4 bg-stone-50 border-t border-stone-200 flex items-center justify-between">
              <button
                type="button"
                onClick={handleCopyPhoneNumbers}
                className="px-3.5 py-2 bg-white hover:bg-stone-100 border border-stone-200 text-stone-700 rounded-xl font-bold text-xs flex items-center gap-1.5"
              >
                {copiedNumbers ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedNumbers ? 'Telefones Copiados!' : 'Copiar Lista de Telefones'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowMarketingModal(false)}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs"
              >
                Concluir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Customer / Lead Create & Edit Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-stone-200 overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-6 bg-gradient-to-r from-orange-600 to-amber-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-white/20 text-white rounded-2xl">
                  <UserCheck className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="font-bold text-lg text-white">
                    {editingCustomer ? 'Editar Cliente / Lead' : 'Novo Cliente / Lead'}
                  </h3>
                  <p className="text-xs text-orange-100">Preencha os dados do contato</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-2 hover:bg-white/10 rounded-full text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveCustomer} className="p-6 overflow-y-auto space-y-4 flex-1">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-stone-700 mb-1">
                  Nome Completo / Razão Social *
                </label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="Ex: João da Silva / Padaria Central"
                  className="w-full p-2.5 bg-stone-50 border border-stone-200 rounded-xl text-sm focus:bg-white focus:ring-2 focus:ring-orange-500 focus:outline-none font-bold"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-stone-700 mb-1">
                  CNPJ ou CPF (Usuário de Login) *
                </label>
                <input
                  type="text"
                  value={formCpf}
                  onChange={(e) => setFormCpf(e.target.value)}
                  placeholder="Ex: 12.345.678/0001-90 ou 123.456.789-00"
                  className="w-full p-2.5 bg-stone-50 border border-stone-200 rounded-xl text-sm font-mono focus:bg-white focus:ring-2 focus:ring-orange-500 focus:outline-none"
                />
                {formCpf.replace(/\D/g, '').length >= 5 && (
                  <p className="text-[11px] text-emerald-700 font-bold mt-1">
                    🔑 Senha de acesso do cliente (5 primeiros dígitos): <span className="font-mono bg-emerald-100 px-1.5 py-0.5 rounded">{formCpf.replace(/\D/g, '').slice(0, 5)}</span>
                  </p>
                )}
              </div>

              <div className="p-3.5 bg-orange-50/70 border border-orange-200 rounded-2xl space-y-1.5">
                <label className="block text-xs font-black uppercase tracking-wider text-orange-900">
                  🎯 META Mensal de Compras (R$)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={formMonthlyGoal}
                  onChange={(e) => setFormMonthlyGoal(e.target.value)}
                  placeholder="Deixe em branco para compra livre sem meta (Ex: 1500.00)"
                  className="w-full p-2.5 bg-white border border-orange-300 rounded-xl text-sm font-bold text-stone-900 focus:ring-2 focus:ring-orange-500 focus:outline-none"
                />
                <p className="text-[11px] text-orange-800 leading-relaxed">
                  Conforme o cliente for comprando no mês, o percentual crescerá até atingir <strong>100%</strong>. Se deixar em branco, o cliente comprará normalmente sem meta.
                </p>
              </div>

              <div className="p-3.5 bg-amber-50/80 border border-amber-300 rounded-2xl flex items-center gap-3">
                <input
                  type="checkbox"
                  id="form-pagamento-a-prazo"
                  checked={formPagamentoAPrazo}
                  onChange={(e) => setFormPagamentoAPrazo(e.target.checked)}
                  className="w-5 h-5 text-orange-600 rounded focus:ring-orange-500 cursor-pointer"
                />
                <label htmlFor="form-pagamento-a-prazo" className="text-xs font-black text-amber-950 cursor-pointer select-none">
                  📋 PAGAMENTO À PRAZO (Exclusivo - Desativa demais formas de pagamento para este cliente)
                </label>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-stone-700 mb-1">
                  Status de Acesso do Cliente
                </label>
                <select
                  value={formStatus}
                  onChange={(e) => setFormStatus(e.target.value as any)}
                  className="w-full p-2.5 bg-stone-50 border border-stone-200 rounded-xl text-sm font-bold focus:bg-white focus:ring-2 focus:ring-orange-500 focus:outline-none"
                >
                  <option value="approved">🟢 Aprovado (Liberado para Login e Pedidos)</option>
                  <option value="pending">🟡 Pendente (Aguardando Aprovação do Administrador)</option>
                  <option value="rejected">🔴 Reprovado (Acesso Bloqueado)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-stone-700 mb-1">
                  WhatsApp / Telefone *
                </label>
                <input
                  type="text"
                  required
                  value={formPhone}
                  onChange={(e) => setFormPhone(e.target.value)}
                  placeholder="Ex: (34) 98765-4321"
                  className="w-full p-2.5 bg-stone-50 border border-stone-200 rounded-xl text-sm focus:bg-white focus:ring-2 focus:ring-orange-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-stone-700 mb-1">
                  E-mail (Opcional)
                </label>
                <input
                  type="email"
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  placeholder="Ex: cliente@email.com"
                  className="w-full p-2.5 bg-stone-50 border border-stone-200 rounded-xl text-sm focus:bg-white focus:ring-2 focus:ring-orange-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-stone-700 mb-1">
                  Endereço (Opcional)
                </label>
                <input
                  type="text"
                  value={formAddress}
                  onChange={(e) => setFormAddress(e.target.value)}
                  placeholder="Ex: Rua das Flores, 123 - Centro"
                  className="w-full p-2.5 bg-stone-50 border border-stone-200 rounded-xl text-sm focus:bg-white focus:ring-2 focus:ring-orange-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-stone-700 mb-1">
                  Tags (separadas por vírgula)
                </label>
                <input
                  type="text"
                  value={formTags}
                  onChange={(e) => setFormTags(e.target.value)}
                  placeholder="Ex: Revenda, Atacado, Frequente"
                  className="w-full p-2.5 bg-stone-50 border border-stone-200 rounded-xl text-sm focus:bg-white focus:ring-2 focus:ring-orange-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-stone-700 mb-1">
                  Observações Internas (Opcional)
                </label>
                <textarea
                  rows={2}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="Observações sobre o cliente..."
                  className="w-full p-2.5 bg-stone-50 border border-stone-200 rounded-xl text-sm focus:bg-white focus:ring-2 focus:ring-orange-500 focus:outline-none"
                />
              </div>

              <div className="pt-3 border-t border-stone-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  disabled={isSaving}
                  className="px-4 py-2 text-stone-600 hover:bg-stone-100 rounded-xl font-semibold text-xs disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2.5 bg-orange-600 hover:bg-orange-700 text-white rounded-xl font-bold text-xs flex items-center gap-2 shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {isSaving ? 'Salvando...' : editingCustomer ? 'Salvar Alterações' : 'Cadastrar Cliente'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Acerto Diário • Vendas à Prazo */}
      {isTermSettlementModalOpen && (
        <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
          <div className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full p-6 space-y-4 max-h-[92vh] flex flex-col">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-stone-200">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center font-black text-xl shadow-xs">
                  📋
                </div>
                <div>
                  <h3 className="text-lg font-black text-stone-900 uppercase">Acerto Diário • Vendas à Prazo</h3>
                  <p className="text-xs text-stone-500">
                    Controle de quitação de pedidos faturados agrupados por sub-cliente / departamento
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsTermSettlementModalOpen(false);
                  setSelectedOrderIds([]);
                }}
                className="w-9 h-9 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-600 flex items-center justify-center font-bold text-sm cursor-pointer transition-colors"
                title="Fechar"
              >
                ✕
              </button>
            </div>

            {/* Notification/Feedback Banner */}
            {settlementFeedbackMsg && (
              <div
                className={`p-3 rounded-xl text-xs font-bold flex items-center justify-between gap-2 shadow-xs animate-in fade-in ${
                  settlementFeedbackMsg.type === 'success'
                    ? 'bg-emerald-50 border border-emerald-300 text-emerald-900'
                    : 'bg-red-50 border border-red-300 text-red-900'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span>{settlementFeedbackMsg.type === 'success' ? '✅' : '⚠️'}</span>
                  <span>{settlementFeedbackMsg.text}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSettlementFeedbackMsg(null)}
                  className="text-stone-400 hover:text-stone-600 text-xs cursor-pointer font-bold"
                >
                  ✕
                </button>
              </div>
            )}

            {/* Filters and Stats Toolbar */}
            <div className="bg-stone-50 p-3.5 rounded-2xl border border-stone-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* Period Filter */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-bold text-stone-600 mr-1">Período:</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSettlementDateFilter('today');
                      setSelectedOrderIds([]);
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      settlementDateFilter === 'today'
                        ? 'bg-purple-600 text-white shadow-xs'
                        : 'bg-white text-stone-700 border border-stone-300 hover:bg-stone-100'
                    }`}
                  >
                    📅 Apenas Hoje
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSettlementDateFilter('all');
                      setSelectedOrderIds([]);
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      settlementDateFilter === 'all'
                        ? 'bg-purple-600 text-white shadow-xs'
                        : 'bg-white text-stone-700 border border-stone-300 hover:bg-stone-100'
                    }`}
                  >
                    📂 Todos ({allTermOrders.length})
                  </button>
                </div>

                {/* Status Filter */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-bold text-stone-600 mr-1">Status:</span>
                  <button
                    type="button"
                    onClick={() => setSettlementStatusFilter('all')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      settlementStatusFilter === 'all'
                        ? 'bg-stone-900 text-white shadow-xs'
                        : 'bg-white text-stone-700 border border-stone-300 hover:bg-stone-100'
                    }`}
                  >
                    📋 Todos ({dateScopedStats.totalCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettlementStatusFilter('pending')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      settlementStatusFilter === 'pending'
                        ? 'bg-amber-600 text-white shadow-xs'
                        : 'bg-white text-amber-800 border border-amber-300 hover:bg-amber-50'
                    }`}
                  >
                    ⏳ Pendentes ({dateScopedStats.pendingCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettlementStatusFilter('paid')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      settlementStatusFilter === 'paid'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'bg-white text-emerald-800 border border-emerald-300 hover:bg-emerald-50'
                    }`}
                  >
                    ✅ Pagos ({dateScopedStats.paidCount})
                  </button>
                </div>
              </div>

              {/* Amounts Summary Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 border-t border-stone-200 text-xs">
                <div className="bg-white px-3 py-2 rounded-xl border border-stone-200 flex items-center justify-between">
                  <span className="text-stone-500 font-bold">Total do Período:</span>
                  <span className="font-black text-stone-900">{formatPrintBRL(dateScopedStats.totalSum)}</span>
                </div>
                <div className="bg-amber-50 px-3 py-2 rounded-xl border border-amber-200 flex items-center justify-between">
                  <span className="text-amber-800 font-bold">⏳ A Pagar (Pendente):</span>
                  <span className="font-black text-amber-900">{formatPrintBRL(dateScopedStats.pendingSum)}</span>
                </div>
                <div className="bg-emerald-50 px-3 py-2 rounded-xl border border-emerald-200 flex items-center justify-between">
                  <span className="text-emerald-800 font-bold">✅ Já Quitado:</span>
                  <span className="font-black text-emerald-900">{formatPrintBRL(dateScopedStats.paidSum)}</span>
                </div>
              </div>
            </div>

            {/* Batch Selection Action Bar (Appears when items are selected) */}
            {selectedOrderIds.length > 0 ? (
              <div className="bg-emerald-600 text-white rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg animate-in fade-in">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-xl bg-white/20 flex items-center justify-center font-black text-sm">
                    ✓
                  </div>
                  <div>
                    <div className="text-xs font-black uppercase tracking-wider">
                      {selectedOrderIds.length} {selectedOrderIds.length === 1 ? 'pedido selecionado' : 'pedidos selecionados'}
                    </div>
                    <div className="text-xs text-emerald-100">
                      Valor total dos selecionados: <strong className="text-white text-sm">{formatPrintBRL(selectedOrdersTotal)}</strong>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isUpdatingOrderPayment === 'batch'}
                    onClick={() => handleBatchMarkPaid()}
                    className="px-4 py-2 bg-white text-emerald-800 hover:bg-emerald-50 active:scale-95 disabled:opacity-50 rounded-xl font-black text-xs shadow-md flex items-center gap-2 cursor-pointer transition-all"
                  >
                    {isUpdatingOrderPayment === 'batch' ? (
                      <span>⏳ Processando...</span>
                    ) : (
                      <>
                        <span>💰 Marcar Selecionados como PAGO ({selectedOrderIds.length})</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedOrderIds([])}
                    className="px-3 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-bold text-xs cursor-pointer transition-colors"
                  >
                    Desmarcar
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSelectAllPending}
                    disabled={dateScopedStats.pendingCount === 0}
                    className="px-3 py-1.5 bg-stone-100 hover:bg-stone-200 disabled:opacity-40 text-stone-700 font-bold rounded-xl text-xs cursor-pointer transition-colors flex items-center gap-1.5"
                  >
                    <span>☑️ Selecionar Todos os Pendentes ({dateScopedStats.pendingCount})</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSelectAllVisible}
                    disabled={termOrders.length === 0}
                    className="px-3 py-1.5 bg-stone-100 hover:bg-stone-200 disabled:opacity-40 text-stone-700 font-bold rounded-xl text-xs cursor-pointer transition-colors"
                  >
                    <span>Selecionar Todos da Tela ({termOrders.length})</span>
                  </button>
                </div>
                <div className="text-stone-400 text-xs">
                  Marque as caixas para pagar múltiplos pedidos de uma só vez
                </div>
              </div>
            )}

            {/* List of Sub-Customers & Orders */}
            <div className="flex-1 overflow-y-auto space-y-3.5 pr-1">
              {termOrdersBySubCustomer.length === 0 ? (
                <div className="text-center py-14 bg-stone-50 rounded-2xl border border-stone-200 text-stone-500 text-sm font-medium">
                  Nenhum pedido à prazo encontrado para o filtro selecionado.
                </div>
              ) : (
                termOrdersBySubCustomer.map((entry, idx) => {
                  const groupOrderIds = entry.orders.map(o => String(o.id).trim());
                  const allInGroupSelected = groupOrderIds.length > 0 && groupOrderIds.every(id => selectedOrderIds.includes(id));
                  const someInGroupSelected = groupOrderIds.some(id => selectedOrderIds.includes(id));

                  return (
                    <div key={idx} className="bg-stone-50 border border-stone-200 rounded-2xl p-4 space-y-3 shadow-xs">
                      {/* Sub-Customer Header */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-stone-200">
                        <div className="flex items-start gap-2.5">
                          <input
                            type="checkbox"
                            checked={allInGroupSelected}
                            ref={el => {
                              if (el) el.indeterminate = someInGroupSelected && !allInGroupSelected;
                            }}
                            onChange={() => toggleSelectSubCustomerOrders(entry.orders)}
                            className="mt-1 w-4 h-4 rounded text-purple-600 focus:ring-purple-500 cursor-pointer"
                            title="Selecionar todos os pedidos deste sub-cliente"
                          />
                          <div>
                            <div className="text-sm font-black text-stone-900 uppercase flex flex-wrap items-center gap-2">
                              <span>👤 Sub-Cliente: <strong className="text-purple-700">{entry.subCustomer}</strong></span>
                              {entry.pendingCount > 0 ? (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300">
                                  {entry.pendingCount} a pagar
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                                  100% quitado
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-stone-500">
                              Cliente Principal: <span className="font-bold text-stone-700">{entry.customerName}</span> • {entry.orders.length} pedido(s)
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3">
                          <div className="text-right">
                            {entry.pendingAmount > 0 ? (
                              <>
                                <div className="text-[10px] text-amber-700 font-bold uppercase tracking-wider">A ACERTAR</div>
                                <div className="text-base font-black text-amber-700">{formatPrintBRL(entry.pendingAmount)}</div>
                                {entry.paidAmount > 0 && (
                                  <div className="text-[10px] text-emerald-700 font-bold">Já quitado: {formatPrintBRL(entry.paidAmount)}</div>
                                )}
                              </>
                            ) : (
                              <>
                                <div className="text-[10px] text-emerald-700 font-bold uppercase tracking-wider">QUITADO</div>
                                <div className="text-base font-black text-emerald-700">{formatPrintBRL(entry.paidAmount)}</div>
                              </>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => handlePrintSubCustomerStatement(entry)}
                            className="flex items-center gap-1.5 px-3 py-2 bg-stone-900 hover:bg-black text-white font-bold rounded-xl text-xs shadow-xs cursor-pointer transition-colors"
                            title="Imprimir cupom de acerto somente para este sub-cliente"
                          >
                            <span>🖨️ Imprimir Acerto</span>
                          </button>
                        </div>
                      </div>

                      {/* Orders List inside Sub-Customer */}
                      <div className="space-y-1.5">
                        {entry.orders.map(ord => {
                          const cleanId = String(ord.id).trim();
                          const num = cleanId.slice(-4).padStart(4, '0');
                          const dateStr = ord.createdAt ? new Date(ord.createdAt).toLocaleDateString('pt-BR') : '';
                          const time = ord.createdAt ? new Date(ord.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '--:--';
                          const itemsList = Array.isArray(ord.items) ? ord.items.map(i => `${i.quantity}x ${i.name}`).join(', ') : '';
                          const paid = isOrderPaid(ord);
                          const isSelected = selectedOrderIds.includes(cleanId);
                          const isMutatingThis = isUpdatingOrderPayment === cleanId;

                          return (
                            <div
                              key={ord.id}
                              className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs p-2.5 rounded-xl border transition-all ${
                                isSelected
                                  ? 'bg-purple-50/80 border-purple-300 ring-1 ring-purple-300'
                                  : paid
                                  ? 'bg-emerald-50/40 border-emerald-200/70'
                                  : 'bg-white border-stone-200 hover:border-stone-300'
                              }`}
                            >
                              <div className="flex items-center gap-2.5 flex-1 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={() => toggleSelectOrder(cleanId)}
                                  className="w-4 h-4 rounded text-purple-600 focus:ring-purple-500 cursor-pointer shrink-0"
                                  title="Marcar para ação em lote"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-bold text-stone-900">Pedido #{num}</span>
                                    <span className="text-stone-400">•</span>
                                    <span className="text-stone-600">{dateStr} {time}</span>
                                    {paid ? (
                                      <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                                        ✓ PAGO
                                      </span>
                                    ) : (
                                      <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300">
                                        ⏳ A PAGAR
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-stone-500 truncate max-w-lg mt-0.5" title={itemsList}>
                                    {itemsList}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pt-1 sm:pt-0 border-t sm:border-t-0 border-stone-100">
                                <div className="font-black text-stone-900 text-sm">
                                  {formatPrintBRL(Number(ord.total) || 0)}
                                </div>

                                {/* Individual PAGO button / Desfazer toggle */}
                                {!paid ? (
                                  <button
                                    type="button"
                                    disabled={isMutatingThis}
                                    onClick={() => handleToggleOrderPayment(ord, true)}
                                    className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-black text-xs rounded-xl shadow-xs transition-all flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                    title="Marcar este pedido individual como PAGO"
                                  >
                                    {isMutatingThis ? (
                                      <span>⏳...</span>
                                    ) : (
                                      <>
                                        <span>💰 PAGO</span>
                                      </>
                                    )}
                                  </button>
                                ) : (
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-emerald-700 font-bold text-xs flex items-center gap-0.5">
                                      ✓ Pago
                                    </span>
                                    <button
                                      type="button"
                                      disabled={isMutatingThis}
                                      onClick={() => handleToggleOrderPayment(ord, false)}
                                      className="px-2 py-1 bg-stone-100 hover:bg-stone-200 text-stone-500 hover:text-stone-800 font-semibold text-[10px] rounded-lg transition-colors cursor-pointer"
                                      title="Desfazer e marcar como pendente novamente"
                                    >
                                      {isMutatingThis ? '...' : 'Desfazer'}
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Modal Footer */}
            <div className="pt-3 border-t border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="bg-purple-50 border border-purple-200 rounded-xl px-3.5 py-2 flex flex-wrap items-center gap-3">
                <div>
                  <span className="text-xs font-bold text-purple-800">Total em Aberto ({allOpenTermOrders.length} ped.): </span>
                  <span className="text-sm font-black text-purple-900">{formatPrintBRL(allOpenTermGrandTotal)}</span>
                </div>
                {dateScopedStats.pendingCount > 0 && (
                  <div className="text-xs text-amber-800 font-bold">
                    (Saldo a receber hoje: <strong className="font-black">{formatPrintBRL(dateScopedStats.pendingSum)}</strong>)
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                {settlementDateFilter === 'today' && termOrders.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handlePrintConsolidatedTermStatement('today')}
                    className="flex items-center gap-1.5 px-4 py-2.5 bg-stone-100 hover:bg-stone-200 text-stone-800 border border-stone-300 rounded-xl font-bold text-xs cursor-pointer transition-all"
                    title="Imprimir resumo consolidado das vendas à prazo de hoje"
                  >
                    <span>🖨️ Imprimir Resumo de Hoje</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={allOpenTermOrders.length === 0}
                  onClick={() => handlePrintConsolidatedTermStatement('all_open')}
                  className="flex items-center gap-1.5 px-4 py-2.5 bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white rounded-xl font-black text-xs shadow-sm cursor-pointer transition-all"
                  title="Imprimir resumo completo de todas as vendas à prazo com detalhamento"
                >
                  <span>🖨️ Imprimir Resumo Geral</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsTermSettlementModalOpen(false);
                    setSelectedOrderIds([]);
                  }}
                  className="px-5 py-2.5 bg-stone-800 hover:bg-stone-900 text-white rounded-xl font-bold text-xs cursor-pointer transition-colors"
                >
                  Fechar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CustomersTab;
