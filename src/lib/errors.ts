/**
 * Converts Postgres / Edge Function / network errors into plain-language messages.
 * Never exposes raw SQL or stack traces to end users.
 */
export function toFriendlyError(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (import.meta.env.DEV) {
    console.error('[DukaanDaar error]', err);
  }

  const raw =
    typeof err === 'string'
      ? err
      : err && typeof err === 'object' && 'message' in err && typeof (err as { message: unknown }).message === 'string'
        ? (err as { message: string }).message
        : '';

  if (!raw) return fallback;

  if (raw.includes('Failed to fetch') || raw.includes('NetworkError') || raw.includes('network')) {
    return 'Network error reaching Supabase. Check your connection, DNS/VPN, or browser blockers and retry.';
  }

  if (raw.includes('INSUFFICIENT_STOCK')) {
    const jsonStart = raw.indexOf('[');
    if (jsonStart !== -1) {
      try {
        const shortages = JSON.parse(raw.slice(jsonStart)) as Array<{
          name: string;
          requested: number;
          available: number;
        }>;
        const summary = shortages
          .map((s) => `${s.name}: requested ${s.requested}, only ${s.available} available`)
          .join('; ');
        return `Not enough stock — ${summary}.`;
      } catch {
        return 'Some items do not have enough available stock.';
      }
    }
    return 'Some items do not have enough available stock.';
  }

  if (raw.includes('SLOT_FULL')) {
    return 'This pickup slot is now full. Please pick another time slot.';
  }
  if (raw.includes('FINE_ACCEPTANCE_REQUIRED')) {
    return 'A pending no-show fine applies at this shop. Confirm the fine checkbox to place your order.';
  }
  if (raw.includes('ALREADY_USED') || raw.includes('Already used')) {
    return 'Already used — this pickup code was already collected.';
  }
  if (raw.includes('TOKEN_EXPIRED')) {
    return 'This pickup code has expired.';
  }
  if (raw.includes('ORDER_NOT_READY')) {
    return 'This order is not marked ready for pickup yet.';
  }
  if (raw.includes('INVALID_CODE')) {
    return 'No matching pickup order found for this code at your shop.';
  }
  if (raw.includes('RATE_LIMITED')) {
    return 'Too many verification attempts. Please wait a minute before trying again.';
  }
  if (raw.includes('BELOW_RESERVED_STOCK')) {
    return 'Physical stock cannot drop below the quantity already reserved for pending orders.';
  }
  if (raw.includes('INVALID_QUANTITY')) {
    return 'Please enter a valid quantity greater than 0 and up to 999.';
  }
  if (raw.includes('INVALID_STATUS_TRANSITION')) {
    return 'This order cannot move to the selected status.';
  }
  if (raw.includes('FORBIDDEN')) {
    return 'You do not have permission to perform this action.';
  }
  if (raw.includes('UNAUTHORIZED') || raw.includes('JWT')) {
    return 'Your session expired. Please sign in again.';
  }
  if (raw.includes('Invalid login credentials')) {
    return 'Incorrect email or password. Please check and try again.';
  }
  if (raw.includes('User already registered')) {
    return 'An account with this email already exists. Try signing in instead.';
  }

  const colonIdx = raw.indexOf(':');
  if (colonIdx > 0 && colonIdx < 36 && /^[A-Z_]+$/.test(raw.slice(0, colonIdx))) {
    return raw.slice(colonIdx + 1).trim();
  }

  return raw.length > 160 ? fallback : raw;
}
