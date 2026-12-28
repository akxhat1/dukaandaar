import type { OpeningHours } from '@/types/database';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function isShopOpenNow(hours?: OpeningHours | null): boolean {
  if (!hours || !hours.open || !hours.close) return true;

  const now = new Date();
  const istString = now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' });
  const istDate = new Date(istString);
  const currentDay = DAY_NAMES[istDate.getDay()];

  if (Array.isArray(hours.days) && hours.days.length > 0 && !hours.days.includes(currentDay)) {
    return false;
  }

  const [openH, openM] = hours.open.split(':').map(Number);
  const [closeH, closeM] = hours.close.split(':').map(Number);
  if (Number.isNaN(openH) || Number.isNaN(closeH)) return true;

  const nowMins = istDate.getHours() * 60 + istDate.getMinutes();
  const openMins = openH * 60 + (openM || 0);
  const closeMins = closeH * 60 + (closeM || 0);

  return nowMins >= openMins && nowMins <= closeMins;
}

export function formatOpeningHours(hours?: OpeningHours | null): string {
  if (!hours || !hours.open || !hours.close) return 'Hours not set';
  const days = Array.isArray(hours.days) && hours.days.length > 0 ? hours.days.join(', ') : 'Daily';
  return `${hours.open} – ${hours.close} (${days})`;
}
