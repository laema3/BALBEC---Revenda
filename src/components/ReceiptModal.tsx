import React, { useMemo, useState } from 'react';
import { Order, StoreInfo } from '../store/useStore';
import { getFullReceiptHTML, printReceipt, getActiveOrderPrinter, resolveItemCode, resolveAddonCode, resolveOrderModality, stripCodeFromReceiptText, cleanReceiptItemDescription, formatScheduledDateForReceipt } from '../utils/printer';
import { getOrderPaymentBreakdown, sharePixReceipt } from '../utils/paymentStatusHelper';
import { Printer, X, Copy, Check, ExternalLink, Loader2, Share2, Paperclip } from 'lucide-react';
import { PixReceiptViewerModal } from './PixReceiptViewerModal';

interface ReceiptModalProps {
  order: Order | null;
  storeInfo: StoreInfo;
  onClose: () => void;
  onPrinted?: (orderId: string) => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({ order, storeInfo, onClose, onPrinted }) => {
  const [copied, setCopied] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [isSharingPix, setIsSharingPix] = useState(false);
  const [showReceiptViewer, setShowReceiptViewer] = useState(false);

  if (!order) return null;

  const paymentBreakdown = getOrderPaymentBreakdown(order);

  const activePrinter = getActiveOrderPrinter(storeInfo);
  const modalityText = resolveOrderModality(order);

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value || 0);
  };

  const customerNameStr = order.customerName ? order.customerName.trim().toUpperCase() : 'CLIENTE';
  const orderNumber = order.id ? String(order.id).slice(-4).padStart(4, '0') : '0001';
  const storeName = (storeInfo?.name || 'BALBEC - REVENDA').toUpperCase();
  const orderDate = order.createdAt ? new Date(order.createdAt).toLocaleString('pt-BR') : new Date().toLocaleString('pt-BR');
  const items = Array.isArray(order.items) ? order.items : [];

  const rawItems = Array.isArray(order.items)
    ? order.items
    : (() => {
        if (typeof (order as any).items === 'string' && (order as any).items.trim() !== '') {
          try {
            const parsed = JSON.parse((order as any).items);
            return Array.isArray(parsed) ? parsed : [];
          } catch {
            return [];
          }
        }
        return [];
      })();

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
  } else if (order.type === 'kiosk') {
    customerDisplayText = 'CLIENTE: TOTEM / AUTOATENDIMENTO';
  } else if (order.tableNumber) {
    customerDisplayText = `CLIENTE: MESA ${order.tableNumber}`;
  } else {
    customerDisplayText = 'CLIENTE: BALCÃO / RETIRADA';
  }

  const rawScheduledTime = (order.scheduledTime || (order as any).scheduled_time || (order as any).scheduleTime || '').toString().trim();
  const pickupTimeMatch = rawScheduledTime.match(/retirada\s+[àa]s\s+(\d{1,2}:\d{2})/i) || rawScheduledTime.match(/(\d{1,2}:\d{2})/);
  const scheduledTime = pickupTimeMatch ? pickupTimeMatch[1] : rawScheduledTime;
  const scheduledDateLabel = formatScheduledDateForReceipt(order);
  const scheduledDay = (order.scheduledDay || (order as any).scheduled_day || order.scheduledDate || (order as any).scheduled_date || '').toString().trim();

  const receiptBlobUrl = useMemo(() => {
    const html = getFullReceiptHTML(order, storeInfo, true);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    return URL.createObjectURL(blob);
  }, [order, storeInfo]);

  const handlePrint = async () => {
    setIsPrinting(true);
    try {
      onPrinted?.(order.id);
      await printReceipt(order, storeInfo);
    } catch (e) {
      console.warn('Erro ao disparar impressão:', e);
    } finally {
      setTimeout(() => setIsPrinting(false), 1200);
    }
  };

  const handleCopyText = () => {
    const text = `
*${storeName}*
------------------------------
*${customerDisplayText}*
${(order.termPaymentSubCustomer || (order as any).term_payment_sub_customer) ? `*SUB-CLIENTE: ${String(order.termPaymentSubCustomer || (order as any).term_payment_sub_customer).trim().toUpperCase()}*\n` : ''}*PEDIDO #${orderNumber}*
${scheduledDateLabel ? `*DATA AGENDADA: 📅 ${scheduledDateLabel}*\n` : ''}${scheduledTime ? `*HORÁRIO RETIRADA: ⏰ ${scheduledTime}*\n` : ''}${order.customerPhone ? `Tel: ${order.customerPhone}` : ''}
Tipo: ${order.type === 'kiosk' ? 'Totem Autoatendimento' : (order.tableNumber ? `Consumo Loja (Mesa ${order.tableNumber})` : 'Retirada no Balcão')}${scheduledTime ? ` (Retirada: ${scheduledDateLabel || scheduledDay ? (scheduledDateLabel || scheduledDay) + ' ' : ''}às ${scheduledTime})` : ''}
------------------------------
${items.map(item => {
  const itemCode = resolveItemCode(item);
  const cleanName = stripCodeFromReceiptText(item.name || '', itemCode) || item.name || '';
  const cleanDesc = cleanReceiptItemDescription(item.description, item.name, itemCode);
  const prepStr = item.prepLabel ? `\n   * OPÇÃO: ${String(item.prepLabel).trim().toUpperCase()}` : '';
  const descStr = cleanDesc ? `\n   ${cleanDesc}` : '';
  const flavorStr = item.flavor ? `\n   • Sabor: ${stripCodeFromReceiptText(item.flavor.name, resolveAddonCode(item.flavor)) || item.flavor.name}` : '';
  const addonsStr = item.addons && item.addons.length > 0 
    ? '\n   ' + item.addons.map(a => `+ ${stripCodeFromReceiptText(a.name, resolveAddonCode(a)) || a.name}`).join('\n   ')
    : '';
  return `${item.quantity || 1}x ${cleanName} - ${formatCurrency(((item.price || 0) + (item.flavor?.price || 0) + (item.addons?.reduce((s, a) => s + (a.price || 0), 0) || 0)) * (item.quantity || 1))}${prepStr}${descStr}${flavorStr}${addonsStr}`;
}).join('\n')}
------------------------------
*TOTAL : ${formatCurrency(order.total || 0)}*
${paymentBreakdown.splits.length > 1
  ? `Formas de Pagamento:\n${paymentBreakdown.splits.map(s => `  • ${s.method}: ${formatCurrency(s.amount)}`).join('\n')}`
  : `Pagamento: ${order.paymentMethod || 'Não informado'}`}
Status Cobrança: ${paymentBreakdown.receiptLine}
------------------------------
    `.trim();

    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
      <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header do Modal */}
        <div className="p-4 bg-stone-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-sm sm:text-base">
            <Printer className="w-5 h-5 text-orange-400" />
            <span>Cupom do Pedido #{orderNumber}</span>
          </div>
          <button
            onClick={onClose}
            className="text-stone-400 hover:text-white p-1 rounded-lg hover:bg-stone-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Indicador de Impressora Configurada no Sistema */}
        <div className="bg-amber-50 px-4 py-2.5 border-b border-amber-200/80 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <Printer className="w-4 h-4 text-orange-600 shrink-0" />
            <span className="text-stone-700 font-medium truncate">
              Impressora: <strong className="text-stone-900 font-bold">{activePrinter.name}</strong>
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <span className="bg-amber-100 text-amber-800 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider border border-amber-200">
              Térmica / EscPos
            </span>
          </div>
        </div>

        {/* Visualização de Uma Via Exata e Limpa */}
        <div className="p-4 overflow-y-auto bg-stone-100 flex justify-center">
          <div className="bg-white p-4 shadow-sm border border-stone-200 w-full max-w-[280px] font-mono text-xs text-stone-900 leading-relaxed rounded-sm">

            
            {/* PEDIDO E CLIENTE EM DESTAQUE (FUNDO PRETO / TEXTO BRANCO, FONTE 20% MENOR) */}
            <div className="bg-black text-white p-2 my-2 text-center rounded space-y-1">
              <div className="font-black text-[11px] tracking-wider">
                PEDIDO #{orderNumber}
              </div>
              <div className="font-black text-[10px] uppercase tracking-wide break-words border-t border-stone-700 pt-1">
                {customerDisplayText}
              </div>
              {order.tableNumber && (
                <div className="font-black text-[10px] uppercase tracking-wider text-amber-300">
                  🍽️ MESA {order.tableNumber}
                </div>
              )}
            </div>

            {(order.termPaymentSubCustomer || (order as any).term_payment_sub_customer) ? (
              <div className="bg-black text-white py-2 px-2.5 my-2 text-center rounded border border-black">
                <div className="text-[9px] font-bold uppercase tracking-widest text-white/90">
                  SUB-CLIENTE
                </div>
                <div className="text-[13px] font-black uppercase tracking-wide text-white break-words mt-0.5">
                  {String(order.termPaymentSubCustomer || (order as any).term_payment_sub_customer).trim().toUpperCase()}
                </div>
              </div>
            ) : null}

            {/* DATA AGENDADA + HORÁRIO DE RETIRADA */}
            {(scheduledDateLabel || scheduledTime) ? (
              <div className="bg-black text-white py-1.5 px-2 my-1.5 text-center rounded space-y-1 border border-stone-800">
                {scheduledDateLabel ? (
                  <div className={scheduledTime ? 'pb-1 border-b border-dashed border-white/40' : ''}>
                    <div className="text-[8px] font-black uppercase tracking-wider text-amber-300">
                      DATA AGENDADA
                    </div>
                    <div className="text-[13px] font-black tracking-wider text-white">
                      {scheduledDateLabel}
                    </div>
                  </div>
                ) : null}
                {scheduledTime ? (
                  <div>
                    <div className="text-[8px] font-black uppercase tracking-wider text-amber-300">
                      HORÁRIO RETIRADA
                    </div>
                    <div className="text-[14px] font-black tracking-wider text-white">
                      {scheduledTime}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {order.customerPhone && <div className="text-center text-[11px]">Tel: {order.customerPhone}</div>}

            <div className="text-center text-[11px] font-bold mt-0.5">
              {order.type === 'kiosk' ? 'Tipo: Retirada no Balcão (Totem)' : (order.tableNumber ? `Tipo: Consumo no Local (Mesa ${order.tableNumber})` : 'Tipo: Retirada no Balcão')}
              {scheduledTime ? ` (às ${scheduledTime})` : ''}
            </div>

            <div className="border-t border-dashed border-black my-2"></div>

            <div className="space-y-1.5">
              {(() => {
                let totalItemsQuantity = 0;
                return items.map((item, idx) => {
                  const q = item.quantity || 1;
                  totalItemsQuantity += q;
                  const itemCode = resolveItemCode(item);
                  const cleanName = stripCodeFromReceiptText(item.name || '', itemCode) || item.name || '';
                  const cleanDesc = cleanReceiptItemDescription(item.description, item.name, itemCode);
                  return (
                  <div key={idx}>
                    <div className="flex justify-between items-start font-bold">
                      <span className="break-words pr-2">{q}x {cleanName}</span>
                      <span className="whitespace-nowrap">{formatCurrency(((item.price || 0) + (item.flavor?.price || 0) + (item.addons?.reduce((s, a) => s + (a.price || 0), 0) || 0)) * q)}</span>
                    </div>
                    {item.prepLabel && (
                      <div className="text-[11px] font-bold text-stone-900 mt-0.5">
                        * OPÇÃO: {String(item.prepLabel).trim().toUpperCase()}
                      </div>
                    )}
                    {cleanDesc && (
                      <div className="text-[10px] pl-2 text-stone-600 font-light italic leading-tight mt-0.5">
                        {cleanDesc}
                      </div>
                    )}
                    {item.flavor && (
                      <div className="text-[10px] pl-2 text-stone-700">
                        • Sabor: <span className="font-semibold">{stripCodeFromReceiptText(item.flavor.name, resolveAddonCode(item.flavor)) || item.flavor.name}</span>
                      </div>
                    )}
                    {item.addons && item.addons.length > 0 && (
                      <div className="text-[10px] pl-2 text-stone-700 space-y-0.5 mt-0.5">
                        {item.addons.map((a, aIdx) => (
                          <div key={aIdx}>
                            + <span>{stripCodeFromReceiptText(a.name, resolveAddonCode(a)) || a.name}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {idx < items.length - 1 && (
                      <div className="border-t border-dashed border-stone-300 my-2"></div>
                    )}
                  </div>
                  );
                });
              })()}
            </div>

            <div className="border-t-2 border-black my-2.5 pt-2 text-center font-black text-[12px] uppercase">
              QTDE TOTAL DE SALGADOS: {items.reduce((sum, i) => sum + (Number(i.quantity) || 1), 0)}
            </div>

            <div className="border-t border-dashed border-black my-2"></div>

            <div className="flex justify-between items-center font-bold text-sm">
              <span>TOTAL :</span>
              <span>{formatCurrency(order.total || 0)}</span>
            </div>

            {paymentBreakdown.splits.length > 1 ? (
              <div className="mt-1.5 border-t border-dashed border-stone-400 pt-1 text-[11px] space-y-0.5">
                <div className="text-center font-black uppercase text-[10px]">Formas de Pagamento:</div>
                {paymentBreakdown.splits.map((s, sIdx) => (
                  <div key={sIdx} className="flex justify-between items-center gap-2">
                    <span className="truncate">• {s.method}</span>
                    <span className="font-bold whitespace-nowrap">{formatCurrency(s.amount)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center text-[11px] font-bold mt-1">
                Pagamento: {order.paymentMethod || 'Não informado'}
              </div>
            )}
            <div className="mt-1.5 border border-black p-1.5 text-center text-[10px] font-black uppercase bg-stone-50">
              {paymentBreakdown.receiptLine}
            </div>

            {order.notes && order.notes.trim() !== '' && (
              <div className="mt-2 bg-amber-50 border border-amber-300 p-2 rounded text-[11px] text-amber-900 font-bold text-left">
                <div className="text-[10px] uppercase text-amber-800 font-black mb-0.5">📝 OBSERVAÇÕES FINAIS:</div>
                <div className="font-medium whitespace-pre-wrap">{order.notes.trim()}</div>
              </div>
            )}

            <div className="border-t-2 border-black my-2"></div>
            <div className="text-center font-bold text-[10px]">*** OBRIGADO PELA PREFERÊNCIA ***</div>

            <div className="text-center font-bold text-xs mt-2 text-stone-500">
              ✂ - - - - - - - - - - - - ✂
            </div>
          </div>
        </div>

        {/* Rodapé e Ações */}
        <div className="p-3 bg-white border-t border-stone-200 space-y-2">
          {order.pixReceiptUrl && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 text-emerald-900 font-bold truncate">
                <Paperclip className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="truncate">Comprovante Pix Anexado</span>
              </div>
              <button
                type="button"
                onClick={() => setShowReceiptViewer(true)}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-black text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Ver Comprovante</span>
              </button>
            </div>
          )}
          {shareFeedback && (
            <div className="text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 text-center">
              {shareFeedback}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyText}
              className="bg-stone-100 text-stone-700 hover:bg-stone-200 py-2.5 px-3 rounded-xl font-medium text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              title="Copiar texto do pedido para colar no WhatsApp"
            >
              {copied ? <Check className="w-4 h-4 text-green-600" /> : <Copy className="w-4 h-4" />}
              <span>{copied ? 'Copiado!' : 'Copiar'}</span>
            </button>

            {paymentBreakdown.isPix && (
              <button
                type="button"
                disabled={isSharingPix}
                onClick={async () => {
                  setIsSharingPix(true);
                  try {
                    const res = await sharePixReceipt(order, storeInfo);
                    setShareFeedback(res.message);
                    setTimeout(() => setShareFeedback(null), 5000);
                  } finally {
                    setIsSharingPix(false);
                  }
                }}
                className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white py-2.5 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 shadow-xs"
              >
                <Share2 className="w-4 h-4" />
                <span>{isSharingPix ? 'Gerando...' : 'Compartilhar Comprovante Pix'}</span>
              </button>
            )}

            <a
              href={receiptBlobUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => onPrinted?.(order.id)}
              className="bg-stone-100 hover:bg-stone-200 text-stone-600 p-2.5 rounded-xl flex items-center justify-center transition-colors cursor-pointer"
              title="Abrir em Nova Aba"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
          </div>
        </div>
      </div>
      {showReceiptViewer && order.pixReceiptUrl && (
        <PixReceiptViewerModal
          receiptUrl={order.pixReceiptUrl}
          orderId={order.id}
          customerName={order.customerName}
          confirmedBy={order.paymentConfirmedBy}
          onClose={() => setShowReceiptViewer(false)}
        />
      )}
    </div>
  );
};
