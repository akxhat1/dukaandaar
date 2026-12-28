import type { ReactNode } from 'react';
import type { OrderStatus, PaymentStatus } from '@/types/database';

type BadgeTone = 'neutral' | 'coral' | 'success' | 'warning' | 'danger';

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'bg-[#F0F3F6] text-[#252D38] border-[#C9D2DC]',
  coral: 'bg-[#FCE5DE] text-[#AD3B24] border-[#F4C4B6]',
  success: 'bg-[#ECFDF3] text-[#065F46] border-[#A7F3D0]',
  warning: 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]',
  danger: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]',
};

export function Badge({
  children,
  tone = 'neutral',
  className = '',
}: {
  children: ReactNode;
  tone?: BadgeTone;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-medium rounded-full border ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

const ORDER_STATUS_MAP: Record<OrderStatus, { label: string; tone: BadgeTone }> = {
  pending_confirmation: { label: 'Pending confirmation', tone: 'warning' },
  accepted: { label: 'Accepted', tone: 'coral' },
  preparing: { label: 'Preparing', tone: 'coral' },
  ready_for_pickup: { label: 'Ready for pickup', tone: 'success' },
  picked_up: { label: 'Picked up', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  expired: { label: 'Expired', tone: 'danger' },
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const info = ORDER_STATUS_MAP[status];
  return <Badge tone={info.tone}>{info.label}</Badge>;
}

const PAYMENT_STATUS_MAP: Record<PaymentStatus, { label: string; tone: BadgeTone }> = {
  unpaid: { label: 'Unpaid', tone: 'warning' },
  paid: { label: 'Paid', tone: 'success' },
  refunded_demo: { label: 'Refund (demo)', tone: 'neutral' },
};

export function PaymentStatusBadge({
  status,
  isDemo,
}: {
  status: PaymentStatus;
  isDemo?: boolean;
}) {
  const info = PAYMENT_STATUS_MAP[status];
  const label =
    status === 'paid' && isDemo ? 'Paid (demo)' : info.label;
  return <Badge tone={info.tone}>{label}</Badge>;
}
