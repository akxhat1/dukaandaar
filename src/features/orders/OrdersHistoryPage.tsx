import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { RotateCcw } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/features/auth/AuthContext';
import { useCart, type CartLine } from '@/features/cart/CartContext';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { OrderStatusBadge, PaymentStatusBadge } from '@/components/ui/Badge';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { formatDateTimeIst, formatInr } from '@/lib/money';
import { toFriendlyError } from '@/lib/errors';
import type { InventoryAvailable, Order, Product, Shop } from '@/types/database';

interface HistoryOrderRow extends Order {
  shop?: Pick<Shop, 'id' | 'name' | 'slug'>;
}

export function OrdersHistoryPage() {
  const { user } = useAuth();
  const { setDraftCart } = useCart();
  const navigate = useNavigate();

  const [orders, setOrders] = useState<HistoryOrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [reorderingId, setReorderingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const { data, error: fetchErr } = await supabase
        .from('orders')
        .select('*, shop:shops(id, name, slug)')
        .eq('customer_id', user.id)
        .order('created_at', { ascending: false })
        .limit(50);

      if (fetchErr) throw fetchErr;
      setOrders((data as HistoryOrderRow[]) ?? []);
    } catch (err) {
      setError(toFriendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  async function handleReorder(order: HistoryOrderRow) {
    if (!order.shop) return;
    setReorderingId(order.id);
    setError(null);
    try {
      const { data: orderItems, error: oiErr } = await supabase
        .from('order_items')
        .select('product_id, quantity')
        .eq('order_id', order.id);
      if (oiErr) throw oiErr;

      const productIds = (orderItems ?? []).map((i) => i.product_id);
      if (productIds.length === 0) return;

      const [{ data: prods, error: pErr }, { data: inv, error: iErr }] = await Promise.all([
        supabase.from('products').select('*').in('id', productIds).eq('is_archived', false),
        supabase.from('inventory_available').select('*').in('product_id', productIds),
      ]);
      if (pErr) throw pErr;
      if (iErr) throw iErr;

      const prodMap = new Map(((prods as Product[]) ?? []).map((p) => [p.id, p]));
      const availMap = new Map(((inv as InventoryAvailable[]) ?? []).map((a) => [a.product_id, a.available_qty]));

      const cartLines: CartLine[] = [];
      for (const item of orderItems ?? []) {
        const prod = prodMap.get(item.product_id);
        const avail = availMap.get(item.product_id) ?? 0;
        if (prod && avail > 0) {
          cartLines.push({
            product: prod,
            quantity: Math.min(Number(item.quantity), avail),
          });
        }
      }

      if (cartLines.length === 0) {
        setError('None of the items from this order are currently in stock.');
        return;
      }

      setDraftCart(order.shop, cartLines);
      navigate('/cart');
    } catch (err) {
      setError(toFriendlyError(err));
    } finally {
      setReorderingId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-[#252D38]">Your orders</h1>
        <p className="text-sm text-[#4F5C6A]">Track active pickups or reorder past baskets.</p>
      </div>

      {loading && <LoadingState label="Loading your order history..." />}
      {error && <ErrorState message={error} onRetry={loadOrders} />}

      {!loading && orders.length === 0 && (
        <EmptyState
          title="No orders yet"
          description="Explore local shops and place your first pickup order."
          action={
            <Link to="/shops">
              <Button size="sm">Browse shops</Button>
            </Link>
          }
        />
      )}

      <div className="space-y-3">
        {orders.map((order) => (
          <Card key={order.id} className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-semibold text-[#252D38]">
                  {order.shop?.name ?? 'Shop'}
                </span>
                <OrderStatusBadge status={order.status} />
                <PaymentStatusBadge
                  status={order.payment_status}
                  isDemo={order.payment_method === 'online_simulated'}
                />
              </div>
              <p className="text-xs text-[#4F5C6A]">
                #{order.id.slice(0, 8)} • {formatDateTimeIst(order.created_at)} •{' '}
                <strong className="text-[#252D38]">{formatInr(order.total_paise)}</strong>
              </p>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={reorderingId === order.id}
                onClick={() => handleReorder(order)}
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Reorder
              </Button>
              <Link to={`/orders/${order.id}`}>
                <Button size="sm">View</Button>
              </Link>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
