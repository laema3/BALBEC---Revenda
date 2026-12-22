import { Express, Request, Response } from 'express';
import net from 'net';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

// Cache em memória do logotipo BALBEC já convertido para bitmap térmico ESC/POS (GS v 0)
let cachedLogoEscPosBuffer: Buffer | null = null;
let logoLoadPromise: Promise<Buffer | null> | null = null;

async function buildLogoEscPosFromPath(logoPath: string, targetWidthPx: number = 256): Promise<Buffer | null> {
  try {
    if (!fs.existsSync(logoPath)) return null;
    const widthAligned = Math.max(64, Math.floor(targetWidthPx / 8) * 8);
    const { data, info } = await sharp(logoPath)
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .resize({ width: widthAligned, fit: 'inside', withoutEnlargement: false })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const width = info.width;
    const height = info.height;
    const widthBytes = Math.ceil(width / 8);
    const rasterData = Buffer.alloc(widthBytes * height, 0);

    for (let y = 0; y < height; y++) {
      for (let bx = 0; bx < widthBytes; bx++) {
        let byteVal = 0;
        for (let bit = 0; bit < 8; bit++) {
          const x = bx * 8 + bit;
          if (x < width) {
            const pixel = data[y * width + x];
            // Pixel escuro vira ponto térmico (bit 1)
            if (pixel < 175) {
              byteVal |= (0x80 >> bit);
            }
          }
        }
        rasterData[y * widthBytes + bx] = byteVal;
      }
    }

    const header = Buffer.from([
      0x1D, 0x76, 0x30, 0x00, // GS v 0 m=0 (Normal)
      widthBytes & 0xFF,
      (widthBytes >> 8) & 0xFF,
      height & 0xFF,
      (height >> 8) & 0xFF
    ]);

    return Buffer.concat([header, rasterData, Buffer.from('\n', 'ascii')]);
  } catch (err) {
    console.warn('[Printer ESC/POS] Falha ao converter logo para bitmap térmico:', err);
    return null;
  }
}

export function preloadReceiptLogoEscPos(): Promise<Buffer | null> {
  if (cachedLogoEscPosBuffer) return Promise.resolve(cachedLogoEscPosBuffer);
  if (!logoLoadPromise) {
    logoLoadPromise = (async () => {
      const candidates = [
        path.join(process.cwd(), 'public', 'balbec-receipt-logo.png'),
        path.join(process.cwd(), 'dist', 'balbec-receipt-logo.png'),
        path.join(process.cwd(), 'public', 'balbec-logo.png'),
        path.join(process.cwd(), 'dist', 'balbec-logo.png')
      ];
      for (const candidate of candidates) {
        const buf = await buildLogoEscPosFromPath(candidate, 256);
        if (buf) {
          cachedLogoEscPosBuffer = buf;
          console.log(`[Printer ESC/POS] Logomarca térmica carregada (${buf.length} bytes) de ${path.basename(candidate)}`);
          return buf;
        }
      }
      return null;
    })();
  }
  return logoLoadPromise;
}

// Pré-carrega o bitmap do logo assim que o servidor iniciar
void preloadReceiptLogoEscPos();

/**
 * Envia um buffer de comandos ESC/POS diretamente para uma impressora térmica de rede
 * via socket TCP (padrão porta 9100 - Raw / JetDirect).
 */
export function sendRawToNetworkPrinter(
  ip: string,
  port: number = 9100,
  rawBuffer: Buffer,
  timeoutMs: number = 3500
): Promise<{ success: boolean; message: string; code?: string }> {
  return new Promise((resolve) => {
    const trimmedIp = (ip || '').trim();
    const targetPort = Number(port) || 9100;

    if (!trimmedIp) {
      return resolve({
        success: false,
        code: 'INVALID_IP',
        message: 'Endereço IP da impressora não informado.'
      });
    }

    const socket = new net.Socket();
    let isResolved = false;

    const cleanup = () => {
      try {
        if (!socket.destroyed) {
          socket.destroy();
        }
      } catch (e) {}
    };

    const isPrivateIp = /^192\.168\.|^10\.|^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(trimmedIp);
    const effectiveTimeout = isPrivateIp ? 1000 : timeoutMs;
    socket.setTimeout(effectiveTimeout);

    socket.on('connect', () => {
      socket.write(rawBuffer, (err) => {
        if (err) {
          if (!isResolved) {
            isResolved = true;
            cleanup();
            resolve({
              success: false,
              code: 'WRITE_ERROR',
              message: `Erro ao enviar dados para a impressora (${trimmedIp}:${targetPort}): ${err.message}`
            });
          }
        } else {
          // Breve delay para garantir o descarregamento do buffer na controladora da impressora
          setTimeout(() => {
            if (!isResolved) {
              isResolved = true;
              cleanup();
              resolve({
                success: true,
                message: `Comando enviado com sucesso para a impressora de rede (${trimmedIp}:${targetPort})!`
              });
            }
          }, 250);
        }
      });
    });

    socket.on('timeout', () => {
      if (!isResolved) {
        isResolved = true;
        cleanup();
        const isPrivateIp = /^192\.168\.|^10\.|^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(trimmedIp);
        const explanation = isPrivateIp
          ? ` Como ${trimmedIp} é um IP da sua rede Wi-Fi/cabo local e o servidor roda na nuvem, mude para a aba "Driver Windows / USB Local" para que seu computador no caixa envie o cupom diretamente para a impressora.`
          : ' Verifique se a impressora está ligada ao cabo de rede e com este IP configurado.';
        resolve({
          success: false,
          code: 'TIMEOUT',
          message: `Tempo limite esgotado (${timeoutMs}ms) ao tentar conectar em ${trimmedIp}:${targetPort}.${explanation}`
        });
      }
    });

    socket.on('error', (err: any) => {
      if (!isResolved) {
        isResolved = true;
        cleanup();
        resolve({
          success: false,
          code: err.code || 'CONNECT_ERROR',
          message: `Falha na conexão com ${trimmedIp}:${targetPort}: ${err.message || 'Host inalcançável'}`
        });
      }
    });

    try {
      socket.connect(targetPort, trimmedIp);
    } catch (err: any) {
      if (!isResolved) {
        isResolved = true;
        cleanup();
        resolve({
          success: false,
          code: 'EXCEPTION',
          message: `Exceção ao conectar com ${trimmedIp}:${targetPort}: ${err.message}`
        });
      }
    }
  });
}

/**
 * Cria comandos ESC/POS básicos para cupom de teste de conexão de rede
 */
function buildTestEscPosBuffer(ip: string, port: number): Buffer {
  const lines: Buffer[] = [];

  // Reset
  lines.push(Buffer.from('\x1B\x40', 'ascii'));
  // Alinhamento centralizado
  lines.push(Buffer.from('\x1B\x61\x01', 'ascii'));
  // Negrito e altura dupla
  lines.push(Buffer.from('\x1B\x45\x01\x1D\x21\x11', 'ascii'));
  lines.push(Buffer.from('BALBEC\n', 'latin1'));
  // Tamanho normal
  lines.push(Buffer.from('\x1D\x21\x00\x1B\x45\x00', 'ascii'));
  lines.push(Buffer.from('*** TESTE DE IMPRESSORA DE REDE ***\n', 'latin1'));
  lines.push(Buffer.from('--------------------------------\n', 'ascii'));
  lines.push(Buffer.from(`IP DA IMPRESSORA: ${ip}\n`, 'latin1'));
  lines.push(Buffer.from(`PORTA RAW TCP: ${port}\n`, 'latin1'));
  lines.push(Buffer.from(`DATA/HORA: ${new Date().toLocaleString('pt-BR')}\n`, 'latin1'));
  lines.push(Buffer.from('STATUS: CONEXAO ESTABELECIDA COM SUCESSO!\n', 'latin1'));
  lines.push(Buffer.from('--------------------------------\n', 'ascii'));
  lines.push(Buffer.from('Esta impressora foi definida como padrao\npara emissao dos pedidos do site.\n', 'latin1'));
  lines.push(Buffer.from('\n\n\n', 'ascii'));
  // Corte parcial / total (GS V 66 0)
  lines.push(Buffer.from('\x1D\x56\x42\x00', 'ascii'));

  return Buffer.concat(lines);
}

function normalizeText(text: string): string {
  if (!text) return '';
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E\n\r]/g, ' ');
}

function stripCodeFromReceiptText(text?: string | null, itemCode?: string | null): string {
  if (!text) return '';
  let result = String(text)
    // Remove [CÓD: 123], (Cód: 123), Cód: 123 •, COD. 123 -, EAN: 789..., REF: 123, Código de barras: ...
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
}

function cleanReceiptItemDescription(
  description?: string | null,
  itemName?: string | null,
  itemCode?: string | null
): string {
  const cleaned = stripCodeFromReceiptText(description, itemCode);
  if (!cleaned) return '';
  const normDesc = normalizeText(cleaned).toLowerCase().replace(/\s+/g, ' ').trim();
  const normName = normalizeText(stripCodeFromReceiptText(itemName, itemCode)).toLowerCase().replace(/\s+/g, ' ').trim();
  if (normName && normDesc === normName) return '';
  return cleaned;
}

function formatScheduledDateForReceipt(order: any): string {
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
}

export type ReceiptViaMode = 'both' | 'cliente' | 'balcao';

export function buildOrderEscPosBuffer(
  order: any,
  storeInfo: any,
  viaMode: ReceiptViaMode = 'both'
): Buffer {
  const lines: Buffer[] = [];
  const orderNumber = order?.id ? String(order.id).slice(-4).padStart(4, '0') : '0001';
  const customerName = order?.customerName ? normalizeText(String(order.customerName).trim().toUpperCase()) : '';

  const formatCurrency = (val: number) => 'R$ ' + (Number(val) || 0).toFixed(2).replace('.', ',');

  const buildVia = (isClient: boolean, isSingleViaPrint: boolean) => {
    let rawItems: any[] = [];
    if (Array.isArray(order?.items)) {
      rawItems = order.items;
    } else if (typeof order?.items === 'string' && order.items.trim() !== '') {
      try {
        const parsed = JSON.parse(order.items);
        if (Array.isArray(parsed)) rawItems = parsed;
      } catch {
        rawItems = [];
      }
    }

    // Reset + Font A padrão (12x24 bem nítida) + espaçamento confortável
    lines.push(Buffer.from('\x1B\x40\x1B\x4D\x00\x1B\x32', 'ascii'));
    // Alinhamento centralizado
    lines.push(Buffer.from('\x1B\x61\x01', 'ascii'));

    // Tag da Via (Font A Negrito)
    if (isClient) {
      lines.push(
        Buffer.from(
          isSingleViaPrint
            ? '\x1B\x45\x01*** VIA CLIENTE ***\x1B\x45\x00\n'
            : '\x1B\x45\x01*** 1a VIA - CLIENTE ***\x1B\x45\x00\n',
          'latin1'
        )
      );
    } else {
      lines.push(
        Buffer.from(
          isSingleViaPrint
            ? '\x1B\x45\x01*** VIA BALCAO ***\x1B\x45\x00\n'
            : '\x1B\x45\x01*** 2a VIA - BALCAO ***\x1B\x45\x00\n',
          'latin1'
        )
      );
    }

    // LOGOMARCA BALBEC EM BITMAP TÉRMICO (GS v 0) — fallback em texto grande se não carregada
    if (cachedLogoEscPosBuffer) {
      lines.push(cachedLogoEscPosBuffer);
    } else {
      lines.push(Buffer.from('\x1B\x45\x01\x1D\x21\x11BALBEC\n\x1D\x21\x00\x1B\x45\x00', 'latin1'));
    }

    lines.push(Buffer.from('==========================================\n', 'ascii'));

    // NÚMERO DO PEDIDO: Font A Negrito 2x2 (grande, preto no branco, super nítido)
    lines.push(Buffer.from('\x1B\x4D\x00\x1B\x45\x01\x1D\x21\x11', 'ascii'));
    lines.push(Buffer.from(`PEDIDO #${orderNumber}\n`, 'latin1'));
    lines.push(Buffer.from('\x1D\x21\x00\x1B\x45\x00', 'ascii'));
    lines.push(Buffer.from('------------------------------------------\n', 'ascii'));

    // NOME DO CLIENTE: Font A Negrito grande (2x2 se curto, 1x2 se longo — sem fundo preto borrado)
    let customerValue = 'RETIRADA BALCAO';
    if (customerName && customerName !== 'CLIENTE' && customerName !== 'CLIENTE TOTEM') {
      customerValue = customerName;
    } else if (order?.type === 'kiosk') {
      customerValue = 'TOTEM / AUTOATENDIMENTO';
    } else if (order?.tableNumber) {
      customerValue = `MESA ${order.tableNumber}`;
    }

    lines.push(Buffer.from('\x1B\x45\x01CLIENTE:\x1B\x45\x00\n', 'latin1'));
    const customerSizeCmd = customerValue.length <= 20 ? '\x1D\x21\x11' : '\x1D\x21\x01';
    lines.push(Buffer.from(`\x1B\x4D\x00\x1B\x45\x01${customerSizeCmd}`, 'ascii'));
    lines.push(Buffer.from(`${customerValue}\n`, 'latin1'));
    lines.push(Buffer.from('\x1D\x21\x00\x1B\x45\x00', 'ascii'));

    // SUB-CLIENTE / DEPARTAMENTO — FUNDO PRETO E TEXTO BRANCO (GS B 1) em Font A Negrito grande para destaque imediato
    const subCust = order?.termPaymentSubCustomer || order?.term_payment_sub_customer;
    if (subCust && String(subCust).trim()) {
      const subValue = normalizeText(String(subCust).trim().toUpperCase());
      const padCenter = (txt: string, width: number) => {
        const t = txt.trim();
        if (t.length >= width) return t.slice(0, width);
        const totalPad = width - t.length;
        const left = Math.floor(totalPad / 2);
        const right = totalPad - left;
        return `${' '.repeat(left)}${t}${' '.repeat(right)}`;
      };
      const wrapWords = (txt: string, maxLen: number): string[] => {
        const words = txt.trim().split(/\s+/).filter(Boolean);
        const out: string[] = [];
        let cur = '';
        for (const w of words) {
          if (!cur) {
            cur = w.length > maxLen ? w.slice(0, maxLen) : w;
          } else if ((cur + ' ' + w).length <= maxLen) {
            cur += ' ' + w;
          } else {
            out.push(cur);
            cur = w.length > maxLen ? w.slice(0, maxLen) : w;
          }
        }
        if (cur) out.push(cur);
        return out.length > 0 ? out : [txt.slice(0, maxLen)];
      };

      // Espaço antes da faixa preta
      lines.push(Buffer.from('\n', 'ascii'));
      // Cabeçalho da faixa: fundo preto + texto branco (Font A negrito normal, 42 colunas)
      lines.push(Buffer.from('\x1B\x4D\x00\x1B\x45\x01\x1D\x21\x00\x1D\x42\x01', 'ascii'));
      lines.push(Buffer.from(`${padCenter('SUB-CLIENTE', 42)}\n`, 'latin1'));

      // Nome do sub-cliente em destaque dentro da faixa preta (texto branco grande)
      if (subValue.length <= 19) {
        lines.push(Buffer.from('\x1B\x4D\x00\x1B\x45\x01\x1D\x21\x11\x1D\x42\x01', 'ascii'));
        lines.push(Buffer.from(`${padCenter(subValue, 21)}\n`, 'latin1'));
      } else {
        const wrapped = wrapWords(subValue, 38);
        lines.push(Buffer.from('\x1B\x4D\x00\x1B\x45\x01\x1D\x21\x01\x1D\x42\x01', 'ascii'));
        for (const line of wrapped) {
          lines.push(Buffer.from(`${padCenter(line, 42)}\n`, 'latin1'));
        }
      }
      // Desliga fundo preto, tamanho grande e negrito
      lines.push(Buffer.from('\x1D\x42\x00\x1D\x21\x00\x1B\x45\x00\n', 'ascii'));
    }

    // Mesa (se houver)
    if (order?.tableNumber) {
      lines.push(Buffer.from('\x1B\x45\x01\x1D\x21\x11', 'ascii'));
      lines.push(Buffer.from(`MESA: ${order.tableNumber}\n`, 'latin1'));
      lines.push(Buffer.from('\x1D\x21\x00\x1B\x45\x00', 'ascii'));
    }

    if (order?.customerPhone) {
      lines.push(Buffer.from(`Tel: ${order.customerPhone}\n`, 'latin1'));
    }

    // DATA AGENDADA + HORÁRIO DE RETIRADA: rótulo em destaque + valor em Font A Negrito 2x2
    const scheduledDateLabel = formatScheduledDateForReceipt(order);
    const rawScheduledTime = String(order?.scheduledTime || order?.scheduled_time || order?.scheduleTime || '').trim();
    const pickupTimeMatch =
      rawScheduledTime.match(/retirada\s+[àa]s\s+(\d{1,2}:\d{2})/i) ||
      rawScheduledTime.match(/(\d{1,2}:\d{2})/);
    const pickupOnlyTime = pickupTimeMatch ? pickupTimeMatch[1] : rawScheduledTime;
    if (scheduledDateLabel || pickupOnlyTime) {
      lines.push(Buffer.from('------------------------------------------\n', 'ascii'));
      if (scheduledDateLabel) {
        const normalizedDate = normalizeText(scheduledDateLabel);
        lines.push(Buffer.from('\x1B\x4D\x00\x1B\x45\x01\x1D\x21\x01', 'ascii'));
        lines.push(Buffer.from('DATA AGENDADA\n', 'latin1'));
        lines.push(Buffer.from(normalizedDate.length <= 21 ? '\x1D\x21\x11' : '\x1D\x21\x01', 'ascii'));
        lines.push(Buffer.from(`${normalizedDate}\n`, 'latin1'));
        lines.push(Buffer.from('\x1D\x21\x00\x1B\x45\x00', 'ascii'));
      }
      if (pickupOnlyTime) {
        lines.push(Buffer.from('\x1B\x4D\x00\x1B\x45\x01\x1D\x21\x01', 'ascii'));
        lines.push(Buffer.from('HORARIO RETIRADA\n', 'latin1'));
        lines.push(Buffer.from('\x1D\x21\x11', 'ascii'));
        lines.push(Buffer.from(`${normalizeText(pickupOnlyTime)}\n`, 'latin1'));
        lines.push(Buffer.from('\x1D\x21\x00\x1B\x45\x00', 'ascii'));
      }
    }

    const canalText = order?.type === 'kiosk'
      ? 'Canal: Totem Autoatendimento'
      : (order?.tableNumber
          ? `Canal: Celular (Mesa ${order.tableNumber})`
          : 'Canal: Celular (QR Code Balcao)');
    lines.push(Buffer.from('------------------------------------------\n', 'ascii'));
    lines.push(Buffer.from(`${canalText}\n`, 'latin1'));
    lines.push(Buffer.from('==========================================\n', 'ascii'));

    // Alinhamento à esquerda para itens
    lines.push(Buffer.from('\x1B\x61\x00', 'ascii'));

    let totalItemsQuantity = 0;

    rawItems.forEach((item: any, itemIdx: number) => {
      const q = Number(item.quantity) || 1;
      totalItemsQuantity += q;

      const itemTotal = ((Number(item.price) || 0) + (Number(item.flavor?.price) || 0) + (item.addons?.reduce((s: number, a: any) => s + (Number(a.price) || 0), 0) || 0)) * q;
      const itemCode = item.externalId || item.code || item.itemCode || '';
      const itemName = normalizeText(stripCodeFromReceiptText(item.name || '', itemCode) || item.name || '');
      const checkbox = !isClient ? '[ ] ' : '';

      lines.push(Buffer.from(`\x1B\x45\x01${checkbox}${q}x ${itemName}\x1B\x45\x00\n`, 'latin1'));
      if (item.prepLabel) {
        const prepText = normalizeText(String(item.prepLabel).trim().toUpperCase());
        // Fundo preto removido: fonte normal em negrito igual à descrição do produto
        lines.push(
          Buffer.from(
            `   * OPCAO: ${prepText}\n`,
            'latin1'
          )
        );
      }

      if (isClient) {
        lines.push(Buffer.from(`   Subtotal: ${formatCurrency(itemTotal)}\n`, 'latin1'));
      }

      const cleanedDesc = cleanReceiptItemDescription(item.description, item.name, itemCode);
      if (cleanedDesc) {
        lines.push(Buffer.from(`   * ${normalizeText(cleanedDesc)}\n`, 'latin1'));
      }

      if (item.flavor) {
        const flavorName = stripCodeFromReceiptText(item.flavor.name || '', item.flavor.externalId || item.flavor.code) || item.flavor.name || '';
        lines.push(Buffer.from(`   * Sabor: ${normalizeText(flavorName)}\n`, 'latin1'));
      }

      if (Array.isArray(item.addons)) {
        item.addons.forEach((a: any) => {
          const addonName = stripCodeFromReceiptText(a.name || '', a.externalId || a.code) || a.name || '';
          lines.push(Buffer.from(`   * + ${normalizeText(addonName)}\n`, 'latin1'));
        });
      }

      // Linha pontilhada separando cada produto do outro
      if (itemIdx < rawItems.length - 1) {
        lines.push(Buffer.from('------------------------------------------\n', 'ascii'));
      }
    });

    lines.push(Buffer.from('==========================================\n', 'ascii'));
    lines.push(Buffer.from(`QTDE TOTAL DE SALGADOS: ${totalItemsQuantity}\n`, 'latin1'));
    lines.push(Buffer.from('==========================================\n', 'ascii'));

    // Na Via Cliente: sai completa com valores, TOTAL, forma de pagamento, observações e campo de assinatura.
    // Na Via Balcão: sai resumida (sem preços, total, forma de pagamento, observações ou assinatura).
    if (isClient) {
      // Alinhamento à direita para Total em destaque (Font A Negrito 2x2)
      lines.push(Buffer.from('\x1B\x61\x02', 'ascii'));
      lines.push(Buffer.from('\x1B\x4D\x00\x1B\x45\x01\x1D\x21\x11', 'ascii'));
      lines.push(Buffer.from(`TOTAL: ${formatCurrency(order?.total || 0)}\n`, 'latin1'));
      lines.push(Buffer.from('\x1D\x21\x00\x1B\x45\x00', 'ascii'));

      // Alinhamento centralizado / formas de pagamento (suporta múltiplas formas)
      const rawPayMethod = String(order?.paymentMethod || 'Balcao').trim();
      const parsedServerSplits: Array<{ method: string; amount: number }> = [];
      if (Array.isArray(order?.paymentSplits) && order.paymentSplits.length > 1) {
        for (const s of order.paymentSplits) {
          if (s && s.method && Number(s.amount) > 0) {
            parsedServerSplits.push({ method: String(s.method).trim(), amount: Number(s.amount) });
          }
        }
      } else if (/^misto(?:\s*\[[^\]]+\])?:/i.test(rawPayMethod)) {
        const body = rawPayMethod.replace(/^misto(?:\s*\[[^\]]+\])?:\s*/i, '').split('|')[0].trim();
        for (const seg of body.split(/\s+\+\s+/)) {
          const m = seg.trim().match(/^(.+?)\s*\(\s*R\$[\s\u00A0]*([\d.,]+)\s*\)\s*$/i);
          if (m) {
            const val = parseFloat(m[2].replace(/\./g, '').replace(',', '.'));
            if (Number.isFinite(val) && val > 0) {
              parsedServerSplits.push({ method: m[1].trim(), amount: val });
            }
          }
        }
      }

      if (parsedServerSplits.length > 1) {
        lines.push(Buffer.from('\x1B\x61\x01', 'ascii'));
        lines.push(Buffer.from('\x1B\x45\x01FORMAS DE PAGAMENTO:\x1B\x45\x00\n', 'latin1'));
        lines.push(Buffer.from('\x1B\x61\x00', 'ascii'));
        for (const sp of parsedServerSplits) {
          lines.push(Buffer.from(` - ${normalizeText(sp.method)}: ${formatCurrency(sp.amount)}\n`, 'latin1'));
        }
        lines.push(Buffer.from('\x1B\x61\x01', 'ascii'));
      } else {
        lines.push(Buffer.from('\x1B\x61\x01', 'ascii'));
        lines.push(Buffer.from(`Pagamento: ${normalizeText(rawPayMethod)}\n`, 'latin1'));
      }

      if (order?.notes && String(order.notes).trim() !== '') {
        lines.push(Buffer.from('\x1B\x61\x00', 'ascii'));
        lines.push(Buffer.from('\x1B\x45\x01OBSERVACOES:\x1B\x45\x00\n', 'latin1'));
        lines.push(Buffer.from(`${normalizeText(String(order.notes).trim())}\n`, 'latin1'));
        lines.push(Buffer.from('\x1B\x61\x01', 'ascii'));
      }

      lines.push(Buffer.from('--------------------------------\n', 'ascii'));
      lines.push(Buffer.from('\x1B\x61\x00', 'ascii'));
      lines.push(Buffer.from('Assinatura: ____________________\n', 'latin1'));
      lines.push(Buffer.from('\x1B\x61\x01', 'ascii'));
      lines.push(Buffer.from('*** OBRIGADO PELA PREFERENCIA ***\n', 'latin1'));
    }

    // Avanço adequado antes do corte para garantir corte limpo
    lines.push(Buffer.from('\n\n\n\n\n', 'ascii'));
    lines.push(Buffer.from('\x1B\x64\x05', 'ascii'));

    // Corte parcial/picote universal (GS V 66 0 e GS V 1)
    lines.push(Buffer.from('\x1D\x56\x42\x00\x1D\x56\x01', 'ascii'));
  };

  if (viaMode === 'cliente') {
    buildVia(true, true);
  } else if (viaMode === 'balcao') {
    buildVia(false, true);
  } else {
    // 1ª Via Cliente
    buildVia(true, false);
    // Espaçamento entre vias
    lines.push(Buffer.from('\n\n', 'ascii'));
    // 2ª Via Balcão
    buildVia(false, false);
  }

  // Comando de Alerta Sonoro / Buzzer ESC/POS (ESC B 5 2 e BEL)
  lines.push(Buffer.from([0x1B, 0x42, 0x05, 0x02, 0x07]));

  // Disparo de pulso de abertura de gaveta na Via Cliente / ambas (não na Via Balcão resumida)
  if (viaMode !== 'balcao') {
    const isCashOrder = /dinheiro|especie|cash/i.test(String(order?.paymentMethod || ''));
    if (isCashOrder || storeInfo?.cashDrawerEnabled || storeInfo?.openDrawerOnAllOrders) {
      lines.push(buildOpenDrawerEscPosBuffer());
    }
  }

  return Buffer.concat(lines);
}

export async function printOrderToNetworkPrinter(
  order: any,
  storeInfo: any
): Promise<{ success: boolean; message: string }> {
  const rawIp = (storeInfo?.networkPrinterIp || '').trim();
  const targetIp = (!rawIp || rawIp === '192.168.1.200' || rawIp === '192.168.0.90') ? '192.168.0.171' : rawIp;
  const targetPort = Number(storeInfo?.networkPrinterPort) || 9100;

  if (!targetIp) {
    return { success: false, message: 'IP da impressora de rede não configurado.' };
  }

  try {
    const escPosBuffer = buildOrderEscPosBuffer(order, storeInfo, 'balcao');
    console.log(`[Printer Network] Enviando pedido #${order?.id} (Via Balcão - ${escPosBuffer.length} bytes) para ${targetIp}:${targetPort}...`);
    return await sendRawToNetworkPrinter(targetIp, targetPort, escPosBuffer, 4000);
  } catch (err: any) {
    console.error(`[Printer Network] Erro ao imprimir pedido #${order?.id}:`, err);
    return { success: false, message: err?.message || 'Erro ao gerar ou enviar cupom' };
  }
}

export function setupPrinterRoutes(app: Express) {
  // Testar conexão direta com IP da impressora
  app.post('/api/printer/test-ip', async (req: Request, res: Response) => {
    try {
      const { ip, port } = req.body || {};
      const targetIp = (ip || '').trim();
      const targetPort = Number(port) || 9100;

      if (!targetIp) {
        return res.status(400).json({
          success: false,
          message: 'Por favor, informe o endereço IP da impressora de rede.'
        });
      }

      console.log(`[Printer Network] Testando conexão com ${targetIp}:${targetPort}...`);
      const testBuffer = buildTestEscPosBuffer(targetIp, targetPort);
      const result = await sendRawToNetworkPrinter(targetIp, targetPort, testBuffer, 4000);

      return res.json(result);
    } catch (err: any) {
      console.error('[Printer Network] Erro no teste de IP:', err);
      return res.status(500).json({
        success: false,
        message: err?.message || 'Erro interno ao tentar conectar na impressora'
      });
    }
  });

  // Imprimir pedido via Socket TCP na impressora de rede
  app.post('/api/printer/network-print', async (req: Request, res: Response) => {
    try {
      const { ip, port, escPosBase64 } = req.body || {};
      const targetIp = (ip || '').trim();
      const targetPort = Number(port) || 9100;

      if (!targetIp) {
        return res.status(400).json({
          success: false,
          message: 'Endereço IP da impressora de rede não fornecido.'
        });
      }

      if (!escPosBase64) {
        return res.status(400).json({
          success: false,
          message: 'Conteúdo ESC/POS em base64 não fornecido.'
        });
      }

      const buffer = Buffer.from(escPosBase64, 'base64');
      console.log(`[Printer Network] Enviando cupom (${buffer.length} bytes) para ${targetIp}:${targetPort}...`);
      const result = await sendRawToNetworkPrinter(targetIp, targetPort, buffer, 4000);

      return res.json(result);
    } catch (err: any) {
      console.error('[Printer Network] Erro ao imprimir via rede:', err);
      return res.status(500).json({
        success: false,
        message: err?.message || 'Erro ao comunicar com a impressora de rede'
      });
    }
  });

  // Disparo de abertura da gaveta de dinheiro (Conector RJ-11 / RJ-12 atrás da impressora)
  app.post('/api/printer/open-drawer', async (req: Request, res: Response) => {
    try {
      const { ip, port } = req.body || {};
      const targetIp = (ip || '192.168.0.171').trim();
      const targetPort = Number(port) || 9100;

      console.log(`[Printer Network] Disparando pulso de abertura de gaveta (RJ-11) para ${targetIp}:${targetPort}...`);
      const drawerBuffer = buildOpenDrawerEscPosBuffer();
      const result = await sendRawToNetworkPrinter(targetIp, targetPort, drawerBuffer, 3000);

      return res.json(result);
    } catch (err: any) {
      console.error('[Printer Network] Erro ao abrir gaveta de dinheiro:', err);
      return res.status(500).json({
        success: false,
        message: err?.message || 'Erro ao enviar comando de abertura para a gaveta'
      });
    }
  });
}

/**
 * Cria buffer ESC/POS com comando universal de abertura de gaveta (Cash Drawer Kick)
 * Gera pulso elétrico no pino 2 e pino 5 do conector RJ-11/RJ-12 da impressora
 */
export function buildOpenDrawerEscPosBuffer(): Buffer {
  return Buffer.from([
    // Inicialização
    0x1B, 0x40,
    // ESC p 0 25 250 (Pino 2: 50ms ON / 500ms OFF)
    0x1B, 0x70, 0x00, 0x19, 0xFA,
    // ESC p 1 25 250 (Pino 5: 50ms ON / 500ms OFF)
    0x1B, 0x70, 0x01, 0x19, 0xFA,
    // BEL (Comando alternativo compatível com Bematech/Daruma/Elgin)
    0x07
  ]);
}
