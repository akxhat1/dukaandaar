import { MessageCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/Badge';
import { formatDateTimeIst } from '@/lib/money';
import type { NotificationItem } from '@/types/database';

/**
 * Simulated WhatsApp channel interface (replaceable with WhatsApp Business API adapter).
 */
export interface NotificationSender {
  sendOrderUpdate: (recipientId: string, orderId: string, body: string) => Promise<void>;
}

export function WhatsAppSimulatedPanel({
  messages,
  onNavigate,
}: {
  messages: NotificationItem[];
  onNavigate?: () => void;
}) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between px-3 py-2 rounded-[8px] bg-[#ECFDF3] border border-[#A7F3D0]">
        <div className="flex items-center gap-2">
          <MessageCircle className="w-4 h-4 text-[#065F46]" aria-hidden="true" />
          <div>
            <p className="text-xs font-semibold text-[#065F46]">DukaanDaar (simulated)</p>
            <p className="text-[11px] text-[#065F46]">Demo preview — no WhatsApp messages are sent</p>
          </div>
        </div>
        <Badge tone="warning">Simulated. Not sent.</Badge>
      </div>

      {messages.length === 0 ? (
        <p className="text-xs text-[#4F5C6A] py-6 text-center">
          No simulated WhatsApp updates yet. Place an order to preview messages here.
        </p>
      ) : (
        <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className="rounded-[10px] border border-[#C9D2DC] bg-[#F0F3F6] p-2.5 text-xs space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#252D38]">DukaanDaar (simulated)</span>
                <Badge tone="neutral">Simulated. Not sent.</Badge>
              </div>
              <p className="text-[#252D38] leading-relaxed">{msg.body}</p>
              <div className="flex items-center justify-between text-[11px] text-[#4F5C6A]">
                <span>{formatDateTimeIst(msg.created_at)}</span>
                {msg.order_id && (
                  <Link
                    to={`/orders/${msg.order_id}`}
                    onClick={onNavigate}
                    className="font-medium text-[#AD3B24] hover:underline"
                  >
                    View order
                  </Link>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
