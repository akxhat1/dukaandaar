import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import { formatDateTimeIst, formatQty, formatRsAscii } from '@/lib/money';
import type { Bill, Order, OrderItem, Product, Shop } from '@/types/database';

function toAsciiReceiptText(input: string): string {
  // jsPDF default Helvetica does not support Devanagari or the ₹ glyph
  return input
    .replace(/₹/g, 'Rs. ')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface ReceiptLineInput {
  name: string;
  variant?: string;
  quantity: number;
  unit: string;
  unit_price_paise: number;
  line_total_paise: number;
}

export interface CounterReceiptData {
  shop: Pick<Shop, 'name' | 'address' | 'phone'>;
  bill: Bill;
  items: ReceiptLineInput[];
}

export interface PickupReceiptData {
  shop: Pick<Shop, 'name' | 'address' | 'phone'>;
  order: Order;
  items: Array<OrderItem & { product?: Pick<Product, 'name' | 'variant' | 'unit'> }>;
  bill?: Bill | null;
  pickupToken?: string | null;
  pickupPin?: string | null;
}

export function downloadCounterReceiptPdf(data: CounterReceiptData): void {
  // A5 portrait: 148 x 210 mm
  const doc = new jsPDF({ unit: 'mm', format: 'a5', orientation: 'portrait' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 12;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('DukaanDaar - Counter Receipt', pageWidth / 2, y, { align: 'center' });
  y += 6;

  doc.setFontSize(11);
  doc.text(toAsciiReceiptText(data.shop.name), pageWidth / 2, y, { align: 'center' });
  y += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const addrLines = doc.splitTextToSize(toAsciiReceiptText(`${data.shop.address} | ${data.shop.phone}`), pageWidth - 20);
  doc.text(addrLines, pageWidth / 2, y, { align: 'center' });
  y += addrLines.length * 4 + 2;

  doc.line(10, y, pageWidth - 10, y);
  y += 5;

  doc.setFontSize(9);
  doc.text(`Bill #: ${data.bill.bill_number}`, 10, y);
  doc.text(`IST: ${toAsciiReceiptText(formatDateTimeIst(data.bill.created_at))}`, pageWidth - 10, y, { align: 'right' });
  y += 5;

  const payLabel =
    data.bill.payment_method === 'online_simulated'
      ? `Online (Demo) - ${data.bill.payment_status}`
      : `Pay at shop - ${data.bill.payment_status}`;
  doc.text(`Payment: ${toAsciiReceiptText(payLabel)}`, 10, y);
  y += 5;

  doc.line(10, y, pageWidth - 10, y);
  y += 5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('Item', 10, y);
  doc.text('Qty', 82, y, { align: 'right' });
  doc.text('Rate', 108, y, { align: 'right' });
  doc.text('Total', pageWidth - 10, y, { align: 'right' });
  y += 4;
  doc.setFont('helvetica', 'normal');

  for (const item of data.items) {
    if (y > 185) {
      doc.addPage();
      y = 14;
    }
    const label = toAsciiReceiptText(item.variant ? `${item.name} (${item.variant})` : item.name);
    const wrapped = doc.splitTextToSize(label, 58);
    doc.text(wrapped, 10, y);
    doc.text(toAsciiReceiptText(formatQty(item.quantity, item.unit)), 82, y, { align: 'right' });
    doc.text(formatRsAscii(item.unit_price_paise), 108, y, { align: 'right' });
    doc.text(formatRsAscii(item.line_total_paise), pageWidth - 10, y, { align: 'right' });
    y += Math.max(5, wrapped.length * 4 + 1);
  }

  y += 2;
  doc.line(10, y, pageWidth - 10, y);
  y += 5;

  doc.text('Subtotal:', 95, y, { align: 'right' });
  doc.text(formatRsAscii(data.bill.subtotal_paise), pageWidth - 10, y, { align: 'right' });
  y += 4.5;

  if (data.bill.tax_paise > 0) {
    doc.text('Tax:', 95, y, { align: 'right' });
    doc.text(formatRsAscii(data.bill.tax_paise), pageWidth - 10, y, { align: 'right' });
    y += 4.5;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('Total:', 95, y, { align: 'right' });
  doc.text(formatRsAscii(data.bill.total_paise), pageWidth - 10, y, { align: 'right' });

  doc.save(`dukaandaar-bill-${data.bill.bill_number}.pdf`);
}

export async function downloadPickupReceiptPdf(data: PickupReceiptData): Promise<void> {
  // A4 portrait
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 16;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('DukaanDaar - Customer Pickup Receipt', 15, y);
  y += 7;

  doc.setFontSize(12);
  doc.text(toAsciiReceiptText(data.shop.name), 15, y);
  y += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(toAsciiReceiptText(`${data.shop.address} | Phone: ${data.shop.phone}`), 15, y);
  y += 7;

  doc.line(15, y, pageWidth - 15, y);
  y += 7;

  const billNo = data.bill ? `#${data.bill.bill_number}` : 'Pending pickup completion';
  doc.text(`Order Ref: ${data.order.id}`, 15, y);
  y += 5;
  doc.text(`Bill Number: ${billNo}`, 15, y);
  doc.text(`Date (IST): ${toAsciiReceiptText(formatDateTimeIst(data.bill?.created_at ?? data.order.created_at))}`, pageWidth - 15, y, { align: 'right' });
  y += 5;

  const paymentMethodLabel =
    data.order.payment_method === 'online_simulated' ? 'Online (Simulated DEMO)' : 'Pay at shop';
  const paymentStatusLabel =
    data.order.payment_status === 'paid' && data.order.payment_method === 'online_simulated'
      ? 'Paid (demo)'
      : data.order.payment_status === 'refunded_demo'
        ? 'Refund (demo)'
        : data.order.payment_status;
  doc.text(`Payment: ${paymentMethodLabel} | Status: ${paymentStatusLabel}`, 15, y);
  y += 7;

  doc.line(15, y, pageWidth - 15, y);
  y += 6;

  doc.setFont('helvetica', 'bold');
  doc.text('Item', 15, y);
  doc.text('Qty', 120, y, { align: 'right' });
  doc.text('Unit Price', 155, y, { align: 'right' });
  doc.text('Line Total', pageWidth - 15, y, { align: 'right' });
  y += 5;
  doc.setFont('helvetica', 'normal');

  for (const item of data.items) {
    const name = item.product?.name ?? 'Product';
    const variant = item.product?.variant ? ` (${item.product.variant})` : '';
    const lineLabel = toAsciiReceiptText(`${name}${variant}`);
    doc.text(doc.splitTextToSize(lineLabel, 85), 15, y);
    doc.text(toAsciiReceiptText(formatQty(item.quantity, item.unit)), 120, y, { align: 'right' });
    doc.text(formatRsAscii(item.unit_price_paise), 155, y, { align: 'right' });
    doc.text(formatRsAscii(item.line_total_paise), pageWidth - 15, y, { align: 'right' });
    y += 6;
  }

  y += 3;
  doc.line(15, y, pageWidth - 15, y);
  y += 6;

  const summaryX = 145;
  doc.text('Subtotal:', summaryX, y, { align: 'right' });
  doc.text(formatRsAscii(data.order.subtotal_paise), pageWidth - 15, y, { align: 'right' });
  y += 5;

  if (data.order.tax_paise > 0) {
    doc.text('Tax:', summaryX, y, { align: 'right' });
    doc.text(formatRsAscii(data.order.tax_paise), pageWidth - 15, y, { align: 'right' });
    y += 5;
  }
  if (data.order.discount_paise > 0) {
    doc.text('Advance Discount:', summaryX, y, { align: 'right' });
    doc.text(`-${formatRsAscii(data.order.discount_paise)}`, pageWidth - 15, y, { align: 'right' });
    y += 5;
  }
  if (data.order.fine_paise > 0) {
    doc.text('No-show Fine:', summaryX, y, { align: 'right' });
    doc.text(formatRsAscii(data.order.fine_paise), pageWidth - 15, y, { align: 'right' });
    y += 5;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Total:', summaryX, y, { align: 'right' });
  doc.text(formatRsAscii(data.order.total_paise), pageWidth - 15, y, { align: 'right' });
  y += 10;

  // Include pickup QR and PIN on receipts for orders not yet collected
  if (data.order.status !== 'picked_up' && data.order.status !== 'cancelled' && data.order.status !== 'expired') {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('Pickup Verification (Show at counter)', 15, y);
    y += 6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    if (data.pickupPin) {
      doc.text(`Pickup PIN: ${data.pickupPin}`, 15, y);
      y += 6;
    }
    if (data.pickupToken) {
      try {
        const qrDataUrl = await QRCode.toDataURL(data.pickupToken, { width: 240, margin: 1 });
        doc.addImage(qrDataUrl, 'PNG', 15, y, 42, 42);
      } catch {
        // Ignore QR image failure
      }
    }
  }

  doc.save(`dukaandaar-pickup-${data.order.id.slice(0, 8)}.pdf`);
}
