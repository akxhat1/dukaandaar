import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Banknote, CheckCircle2, QrCode, XCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/features/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { Badge, OrderStatusBadge, PaymentStatusBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { formatDateTimeIst, formatInr, formatQty } from '@/lib/money';
import { toFriendlyError } from '@/lib/errors';
import type { Order, OrderItem, OrderStatus, Product, Profile } from '@/types/database';

interface ShopOrderRow extends Order {
  customer?: Pick<Profile, 'id' | 'full_name' | 'phone'>;
  items?: Array<OrderItem & { product?: Pick<Product, 'name' | 'variant' | 'unit'> }>;
}

const STATUS_TABS: Array<{ key: string; label: string }> = [
  { key: 'active', label: 'Active Queue' },
  { key: 'pending_confirmation', label: 'Pending' },
  { key: 'accepted', label: 'Accepted' },
  { key: 'preparing', label: 'Preparing' },
  { key: 'ready_for_pickup', label: 'Ready' },
  { key: 'picked_up', label: 'Picked up' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'expired', label: 'Expired' },
];

const NEXT_STATUS_ACTION: Partial<Record<OrderStatus, { next: OrderStatus; label: string }>> = {
  pending_confirmation: { next: 'accepted', label: 'Accept order' },
  accepted: { next: 'preparing', label: 'Start preparing' },
  preparing: { next: 'ready_for_pickup', label: 'Mark ready for pickup' },
};

export function ShopkeeperOrdersPage() {
  const { shop } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('status') ?? 'active';

  const [orders, setOrders] = useState<ShopOrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    if (!shop) return;
    setError(null);
    try {
      const { data, error: fetchErr } = await supabase
        .from('orders')
        .select(
          '*, customer:profiles(id, full_name, phone), items:order_items(*, product:products(name, variant, unit))'
        )
        .eq('shop_id', shop.id)
        .order('created_at', { ascending: false })
        .limit(100);

      if (fetchErr) throw fetchErr;
      setOrders((data as ShopOrderRow[]) ?? []);
    } catch (err) {
      setError(toFriendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [shop]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  useEffect(() => {
    if (!shop) return;
    const ch = supabase
      .channel(`shop-orders:${shop.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `shop_id=eq.${shop.id}` }, loadOrders)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [shop, loadOrders]);

  async function advanceStatus(orderId: string, nextStatus: OrderStatus) {
    setBusyId(orderId);
    setError(null);
    const { error: rpcErr } = await supabase.rpc('set_order_status', {
      p_order_id: orderId,
      p_status: nextStatus,
    });
    setBusyId(null);
    if (rpcErr) {
      setError(toFriendlyError(rpcErr));
      return;
    }
    loadOrders();
  }

  async function handleCancel(orderId: string) {
    setBusyId(orderId);
    setError(null);
    const { error: rpcErr } = await supabase.rpc('cancel_order', { p_order_id: orderId });
    setBusyId(null);
    if (rpcErr) {
      setError(toFriendlyError(rpcErr));
      return;
    }
    loadOrders();
  }

  async function handleCashConfirm(orderId: string) {
    setBusyId(orderId);
    setError(null);
    const { error: rpcErr } = await supabase.rpc('confirm_cash_payment', { p_order_id: orderId });
    setBusyId(null);
    if (rpcErr) {
      setError(toFriendlyError(rpcErr));
      return;
    }
    loadOrders();
  }

  const filtered = orders.filter((o) => {
    if (activeTab === 'active') {
      return ['pending_confirmation', 'accepted', 'preparing', 'ready_for_pickup'].includes(o.status);
    }
    return o.status === activeTab;
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-[#252D38]">Queue & Orders</h1>
          <p className="text-sm text-[#4F5C6A]">Accept incoming orders, track preparation, and manage cash payments.</p>
        </div>
        <Link to="/shopkeeper/pickup">
          <Button size="sm">
            <QrCode className="w-4 h-4" aria-hidden="true" />
            Pickup QR / PIN verify
          </Button>
        </Link>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {STATUS_TABS.map((t) => {
          const count =
            t.key === 'active'
              ? orders.filter((o) =>
                  ['pending_confirmation', 'accepted', 'preparing', 'ready_for_pickup'].includes(o.status)
                ).length
              : orders.filter((o) => o.status === t.key).length;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setSearchParams(t.key === 'active' ? {} : { status: t.key })}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer ${
                activeTab === t.key
                  ? 'bg-[#FCE5DE] border-[#AD3B24] text-[#AD3B24]'
                  : 'bg-white border-[#C9D2DC] text-[#4F5C6A]'
              }`}
            >
              {t.label} ({count})
            </button>
          );
        })}
      </div>

      {loading && <LoadingState label="Loading orders..." />}
      {error && <ErrorState message={error} onRetry={loadOrders} />}

      {!loading && filtered.length === 0 && (
        <EmptyState
          title="No orders in this view"
          description="Orders matching this status will appear here in real time."
        />
      )}

      <div className="space-y-3">
        {filtered.map((order) => {
          const nextAction = NEXT_STATUS_ACTION[order.status];
          const isFinal = ['picked_up', 'cancelled', 'expired'].includes(order.status);
          const canCollectCash =
            order.payment_method === 'pay_at_shop' &&
            order.payment_status === 'unpaid' &&
            !['cancelled', 'expired'].includes(order.status);

          return (
            <Card key={order.id} className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-[#252D38]">Order #{order.id.slice(0, 8)}</span>
                    <OrderStatusBadge status={order.status} />
                    <PaymentStatusBadge
                      status={order.payment_status}
                      isDemo={order.payment_method === 'online_simulated'}
                    />
                    <Badge tone="neutral">
                      {order.payment_method === 'online_simulated' ? 'Online (DEMO)' : 'Pay at shop'}
                    </Badge>
                  </div>
                  <p className="text-xs text-[#4F5C6A] mt-1">
                    Customer: <strong className="text-[#252D38]">{order.customer?.full_name ?? 'Customer'}</strong>
                    {order.customer?.phone ? ` (${order.customer.phone})` : ''} • Deadline:{' '}
                    {formatDateTimeIst(order.pickup_deadline)}
                  </p>
                </div>

                <div className="text-right">
                  <div className="text-base font-bold text-[#252D38]">{formatInr(order.total_paise)}</div>
                  <div className="text-[11px] text-[#4F5C6A]">{formatDateTimeIst(order.created_at)}</div>
                </div>
              </div>

              {order.items && order.items.length > 0 && (
                <div className="rounded-[8px] bg-[#F0F3F6] px-3 py-2 text-xs space-y-1">
                  {order.items.map((it) => (
                    <div key={it.id} className="flex justify-between gap-2">
                      <span className="text-[#252D38]">
                        {it.product?.name ?? 'Product'} {it.product?.variant ? `(${it.product.variant})` : ''} ×{' '}
                        {formatQty(it.quantity, it.unit)}
                      </span>
                      <span className="font-medium text-[#252D38]">{formatInr(it.line_total_paise)}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {nextAction && (
                  <Button
                    type="button"
                    size="sm"
                    loading={busyId === order.id}
                    onClick={() => advanceStatus(order.id, nextAction.next)}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    {nextAction.label}
                  </Button>
                )}

                {order.status === 'ready_for_pickup' && (
                  <Link to="/shopkeeper/pickup">
                    <Button type="button" size="sm">
                      <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                      Verify QR / PIN to complete
                    </Button>
                  </Link>
                )}

                {canCollectCash && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={busyId === order.id}
                    onClick={() => handleCashConfirm(order.id)}
                  >
                    <Banknote className="w-3.5 h-3.5" aria-hidden="true" />
                    Confirm cash collected
                  </Button>
                )}

                {!isFinal && (
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    loading={busyId === order.id}
                    onClick={() => handleCancel(order.id)}
                  >
                    <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    Cancel order
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
