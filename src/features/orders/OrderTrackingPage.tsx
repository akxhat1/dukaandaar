import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, Clock, CreditCard, FileDown, KeyRound, XCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Card } from '@/components/ui/Card';
import { Badge, OrderStatusBadge, PaymentStatusBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { QrCodeDisplay } from '@/components/ui/QrCodeDisplay';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { formatDateTimeIst, formatInr, formatQty } from '@/lib/money';
import { toFriendlyError } from '@/lib/errors';
import { downloadPickupReceiptPdf } from '@/features/storage/pdf';
import type { Bill, Order, OrderItem, Payment, Product, Shop } from '@/types/database';

interface OrderItemWithProduct extends OrderItem {
  product?: Pick<Product, 'id' | 'name' | 'name_hi' | 'variant' | 'unit'>;
}

export function OrderTrackingPage() {
  const { id } = useParams<{ id: string }>();

  const [order, setOrder] = useState<Order | null>(null);
  const [shop, setShop] = useState<Shop | null>(null);
  const [items, setItems] = useState<OrderItemWithProduct[]>([]);
  const [bill, setBill] = useState<Bill | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [queueEstimate, setQueueEstimate] = useState<{
    active_queue_count: number;
    estimated_wait_minutes: number;
  } | null>(null);

  const [pickupCredentials, setPickupCredentials] = useState<{ token: string; pin: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [simPayState, setSimPayState] = useState<'idle' | 'processing' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);

  const loadOrder = useCallback(async () => {
    if (!id) return;
    setError(null);
    try {
      const { data: orderData, error: oErr } = await supabase
        .from('orders')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (oErr) throw oErr;
      if (!orderData) {
        setOrder(null);
        setLoading(false);
        return;
      }

      const typedOrder = orderData as Order;
      setOrder(typedOrder);

      const [
        { data: shopData },
        { data: itemsData },
        { data: billData },
        { data: payData },
        { data: estData },
      ] = await Promise.all([
        supabase.from('shops').select('*').eq('id', typedOrder.shop_id).maybeSingle(),
        supabase
          .from('order_items')
          .select('*, product:products(id, name, name_hi, variant, unit)')
          .eq('order_id', typedOrder.id),
        supabase.from('bills').select('*').eq('order_id', typedOrder.id).maybeSingle(),
        supabase.from('payments').select('*').eq('order_id', typedOrder.id).order('created_at', { ascending: false }),
        supabase.rpc('get_shop_queue_estimate', { p_shop_id: typedOrder.shop_id }),
      ]);

      setShop((shopData as Shop | null) ?? null);
      setItems((itemsData as OrderItemWithProduct[]) ?? []);
      setBill((billData as Bill | null) ?? null);
      setPayments((payData as Payment[]) ?? []);
      setQueueEstimate(
        (estData as { active_queue_count: number; estimated_wait_minutes: number } | null) ?? null
      );

      // Load token/PIN stored at placement time, or fallback PIN from customer notification body
      const cached = sessionStorage.getItem(`dukaandaar_pickup_${typedOrder.id}`);
      if (cached) {
        setPickupCredentials(JSON.parse(cached) as { token: string; pin: string });
      } else {
        const { data: notif } = await supabase
          .from('notifications')
          .select('body')
          .eq('order_id', typedOrder.id)
          .ilike('body', '%Pickup PIN:%')
          .limit(1)
          .maybeSingle();
        if (notif?.body) {
          const match = notif.body.match(/Pickup PIN:\s*(\d{6})/);
          if (match) {
            setPickupCredentials({ token: '', pin: match[1] });
          }
        }
      }
    } catch (err) {
      setError(toFriendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadOrder();
  }, [loadOrder]);

  useEffect(() => {
    if (!order) return;
    const channel = supabase
      .channel(`order-track:${order.id}:${order.shop_id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders', filter: `shop_id=eq.${order.shop_id}` },
        () => {
          loadOrder();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [order?.id, order?.shop_id, loadOrder]);

  async function handleCancel() {
    if (!order || actionLoading) return;
    setActionLoading(true);
    setError(null);
    const { error: rpcErr } = await supabase.rpc('cancel_order', { p_order_id: order.id });
    setActionLoading(false);
    if (rpcErr) {
      setError(toFriendlyError(rpcErr));
      return;
    }
    loadOrder();
  }

  async function handleSimulatedPayment(outcome: 'succeeded' | 'failed') {
    if (!order || actionLoading) return;
    setActionLoading(true);
    setSimPayState('processing');
    setError(null);
    const { error: rpcErr } = await supabase.rpc('process_simulated_payment', {
      p_order_id: order.id,
      p_outcome: outcome,
    });
    setActionLoading(false);
    setSimPayState('done');
    if (rpcErr) {
      setError(toFriendlyError(rpcErr));
      return;
    }
    loadOrder();
  }

  if (loading) return <LoadingState label="Loading order details..." />;
  if (error && !order) return <ErrorState message={error} onRetry={loadOrder} />;
  if (!order) {
    return (
      <EmptyState
        title="Order not found"
        description="This order does not exist or belongs to another account."
        action={
          <Link to="/orders">
            <Button variant="secondary" size="sm">Back to orders</Button>
          </Link>
        }
      />
    );
  }

  const isActive = ['pending_confirmation', 'accepted', 'preparing', 'ready_for_pickup'].includes(order.status);
  const canShowQr = ['accepted', 'preparing', 'ready_for_pickup'].includes(order.status);
  const msToDeadline = new Date(order.pickup_deadline).getTime() - Date.now();
  const deadlineNear = isActive && msToDeadline > 0 && msToDeadline <= 30 * 60 * 1000;

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-bold text-[#252D38]">Order #{order.id.slice(0, 8)}</h1>
            <OrderStatusBadge status={order.status} />
            <PaymentStatusBadge
              status={order.payment_status}
              isDemo={order.payment_method === 'online_simulated'}
            />
          </div>
          {shop && (
            <p className="text-sm text-[#4F5C6A] mt-0.5">
              From{' '}
              <Link to={`/shop/${shop.slug}`} className="font-semibold text-[#AD3B24] hover:underline">
                {shop.name}
              </Link>{' '}
              • Placed {formatDateTimeIst(order.created_at)}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2">
          {shop && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() =>
                downloadPickupReceiptPdf({
                  shop,
                  order,
                  items,
                  bill,
                  pickupToken: pickupCredentials?.token,
                  pickupPin: pickupCredentials?.pin,
                })
              }
            >
              <FileDown className="w-4 h-4" aria-hidden="true" />
              Receipt PDF
            </Button>
          )}

          {isActive && (
            <Button type="button" variant="danger" size="sm" loading={actionLoading} onClick={handleCancel}>
              <XCircle className="w-4 h-4" aria-hidden="true" />
              Cancel order
            </Button>
          )}
        </div>
      </div>

      {error && <ErrorState message={error} onRetry={loadOrder} />}

      {deadlineNear && (
        <div className="rounded-[10px] border border-[#FDE68A] bg-[#FFFBEB] px-4 py-2.5 text-xs font-medium text-[#92400E] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          Pickup reminder: Your pickup deadline is near ({formatDateTimeIst(order.pickup_deadline)}). Collect soon to avoid auto-expiry.
        </div>
      )}

      {/* Estimated wait & Pickup PIN/QR */}
      <div className="grid sm:grid-cols-2 gap-4">
        <Card className="space-y-2">
          <h2 className="text-sm font-semibold text-[#252D38] flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#AD3B24]" aria-hidden="true" />
            Status & Timing
          </h2>
          <p className="text-xs text-[#4F5C6A]">
            Pickup deadline: <strong className="text-[#252D38]">{formatDateTimeIst(order.pickup_deadline)}</strong>
          </p>
          {isActive && queueEstimate && (
            <div className="rounded-[8px] bg-[#F0F3F6] px-3 py-2 text-xs text-[#252D38] flex items-center justify-between">
              <span>Wait time (estimate)</span>
              <Badge tone="coral">~{queueEstimate.estimated_wait_minutes} min estimate</Badge>
            </div>
          )}
          <div className="pt-2">
            <div className="text-xs font-medium text-[#4F5C6A] mb-1">Your Pickup PIN</div>
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-[8px] bg-[#FCE5DE] border border-[#F4C4B6] text-base font-bold tracking-widest text-[#AD3B24]">
              <KeyRound className="w-4 h-4" aria-hidden="true" />
              {pickupCredentials?.pin ?? 'Check notification'}
            </div>
            <p className="text-[11px] text-[#4F5C6A] mt-1">
              {canShowQr
                ? 'Show your QR or 6-digit PIN at the counter when picking up.'
                : 'Your pickup QR unlocks once the shopkeeper accepts your order.'}
            </p>
          </div>
        </Card>

        <Card className="flex flex-col items-center justify-center min-h-[180px]">
          {canShowQr && pickupCredentials?.token ? (
            <QrCodeDisplay
              value={pickupCredentials.token}
              size={150}
              label="Show this QR to the shopkeeper"
            />
          ) : (
            <div className="text-center text-xs text-[#4F5C6A] px-4">
              {order.status === 'pending_confirmation'
                ? 'Waiting for shopkeeper acceptance before displaying the pickup QR.'
                : order.status === 'picked_up'
                  ? 'Order picked up. Pickup token marked used.'
                  : order.status === 'cancelled' || order.status === 'expired'
                    ? `Order ${order.status}. Pickup code is no longer valid.`
                    : 'Use your 6-digit PIN above at the counter.'}
            </div>
          )}
        </Card>
      </div>

      {/* Simulated Online Payment */}
      {order.payment_method === 'online_simulated' && order.payment_status !== 'paid' && isActive && (
        <Card className="border-[#FDE68A] bg-[#FFFBEB]/60 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#92400E]" aria-hidden="true" />
              <span className="text-sm font-semibold text-[#252D38]">
                DEMO PAYMENT. No real money is moved.
              </span>
            </div>
            <Badge tone="warning">DEMO</Badge>
          </div>
          <p className="text-xs text-[#4F5C6A]">
            Simulate an advance online payment of <strong>{formatInr(order.total_paise)}</strong>.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              loading={simPayState === 'processing'}
              onClick={() => handleSimulatedPayment('succeeded')}
            >
              Simulate Payment Success (DEMO)
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={simPayState === 'processing'}
              onClick={() => handleSimulatedPayment('failed')}
            >
              Simulate Failure (DEMO)
            </Button>
          </div>
        </Card>
      )}

      {payments.length > 0 && (
        <Card className="space-y-2">
          <h2 className="text-sm font-semibold text-[#252D38]">Payment attempts</h2>
          <div className="space-y-1.5">
            {payments.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 text-xs border border-[#C9D2DC] rounded-[8px] px-3 py-2">
                <span className="font-mono text-[#252D38]">
                  {p.reference} {p.is_demo ? '(DEMO)' : ''}
                </span>
                <span className="text-[#4F5C6A]">
                  {formatInr(p.amount_paise)} • {p.status === 'refunded_demo' ? 'Refund (demo)' : p.status}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Order items & totals */}
      <Card className="space-y-3">
        <h2 className="text-sm font-semibold text-[#252D38]">Items</h2>
        <div className="divide-y divide-[#C9D2DC]">
          {items.map((it) => (
            <div key={it.id} className="py-2 flex items-center justify-between text-sm">
              <div>
                <span className="font-medium text-[#252D38]">
                  {it.product?.name ?? 'Product'} {it.product?.variant ? `(${it.product.variant})` : ''}
                </span>
                <span className="text-xs text-[#4F5C6A] ml-2">
                  {formatQty(it.quantity, it.unit)} × {formatInr(it.unit_price_paise)}
                </span>
              </div>
              <span className="font-semibold text-[#252D38]">{formatInr(it.line_total_paise)}</span>
            </div>
          ))}
        </div>

        <div className="pt-2 border-t border-[#C9D2DC] space-y-1 text-xs">
          <div className="flex justify-between text-[#4F5C6A]">
            <span>Subtotal</span>
            <span>{formatInr(order.subtotal_paise)}</span>
          </div>
          {order.tax_paise > 0 && (
            <div className="flex justify-between text-[#4F5C6A]">
              <span>Tax</span>
              <span>{formatInr(order.tax_paise)}</span>
            </div>
          )}
          {order.discount_paise > 0 && (
            <div className="flex justify-between text-[#065F46]">
              <span>Advance discount</span>
              <span>-{formatInr(order.discount_paise)}</span>
            </div>
          )}
          {order.fine_paise > 0 && (
            <div className="flex justify-between text-[#991B1B]">
              <span>No-show fine</span>
              <span>{formatInr(order.fine_paise)}</span>
            </div>
          )}
          <div className="flex justify-between text-sm font-bold text-[#252D38] pt-1">
            <span>Total</span>
            <span>{formatInr(order.total_paise)}</span>
          </div>
        </div>
      </Card>
    </div>
  );
}
