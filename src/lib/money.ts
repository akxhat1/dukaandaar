import type { UnitType } from '@/types/database';

/**
 * Display formatting only — never used for authoritative financial or stock storage.
 */
export function formatInr(paise: number): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rupees);
}

/**
 * ASCII-safe currency formatting for jsPDF (default Helvetica font lacks the ₹ glyph).
 */
export function formatRsAscii(paise: number): string {
  const rupees = (paise / 100).toFixed(2);
  return `Rs. ${rupees}`;
}

export function formatQty(qty: number, unit?: UnitType | string): string {
  const clean = Number.isInteger(qty) ? String(qty) : Number(qty.toFixed(3)).toString();
  return unit ? `${clean} ${unit}` : clean;
}

export function formatDateTimeIst(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}

export function formatTimeIst(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso));
}
