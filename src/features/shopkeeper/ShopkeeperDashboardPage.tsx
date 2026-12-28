import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Boxes,
  ClipboardList,
  IndianRupee,
  Mic,
  Plus,
  QrCode,
  Receipt,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/features/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { Badge, OrderStatusBadge, PaymentStatusBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ErrorState, LoadingState } from '@/components/ui/States';
import { formatDateTimeIst, formatInr } from '@/lib/money';
import { toFriendlyError } from '@/lib/errors';
import type { Bill, Order, ShopAnalytics } from '@/types/database';

export function ShopkeeperDashboardPage() {
  const { shop } = useAuth();
  const [analytics, setAnalytics] = useState<ShopAnalytics | null>(null);
  const [queueOrders, setQueueOrders] = useState<Order[]>([]);
  const [recentBills, setRecentBills] = useState<Bill[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    if (!shop) return;
    setError(null);
    try {
      const [{ data: aData, error: aErr }, { data: oData, error: oErr }, { data: bData, error: bErr }] =
        await Promise.all([
          supabase.rpc('get_shop_analytics', { p_shop_id: shop.id }),
          supabase
            .from('orders')
            .select('*')
            .eq('shop_id', shop.id)
            .in('status', ['pending_confirmation', 'accepted', 'preparing', 'ready_for_pickup'])
            .order('created_at', { ascending: true })
            .limit(8),
          supabase
            .from('bills')
            .select('*')
            .eq('shop_id', shop.id)
            .order('created_at', { ascending: false })
            .limit(6),
        ]);

      if (aErr) throw aErr;
      if (oErr) throw oErr;
      if (bErr) throw bErr;

      setAnalytics(aData as ShopAnalytics);
      setQueueOrders((oData as Order[]) ?? []);
      setRecentBills((bData as Bill[]) ?? []);
    } catch (err) {
      setError(toFriendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [shop]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    if (!shop) return;
    const channel = supabase
      .channel(`shop-dash:${shop.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `shop_id=eq.${shop.id}` }, loadDashboard)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bills', filter: `shop_id=eq.${shop.id}` }, loadDashboard)
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [shop, loadDashboard]);

  if (loading) return <LoadingState label="Loading shop dashboard..." />;
  if (error) return <ErrorState message={error} onRetry={loadDashboard} />;
  if (!analytics || !shop) return null;

  const stats = [
    {
      label: "Today's completed sales",
      value: formatInr(analytics.sales.daily_paise),
      to: '/shopkeeper/analytics',
      icon: <IndianRupee className="w-4 h-4 text-[#AD3B24]" />,
      tone: 'coral' as const,
    },
    {
      label: 'Pending orders',
      value: String(analytics.orders.pending),
      to: '/shopkeeper/orders?status=pending_confirmation',
      icon: <ClipboardList className="w-4 h-4 text-[#92400E]" />,
      tone: 'warning' as const,
    },
    {
      label: 'Preparing / Accepted',
      value: String(analytics.orders.preparing),
      to: '/shopkeeper/orders?status=preparing',
      icon: <ClipboardList className="w-4 h-4 text-[#AD3B24]" />,
      tone: 'coral' as const,
    },
    {
      label: 'Ready for pickup',
      value: String(analytics.orders.ready),
      to: '/shopkeeper/orders?status=ready_for_pickup',
      icon: <QrCode className="w-4 h-4 text-[#065F46]" />,
      tone: 'success' as const,
    },
    {
      label: 'Low-stock items',
      value: String(analytics.low_stock_count),
      to: '/shopkeeper/inventory?filter=low',
      icon: <AlertTriangle className="w-4 h-4 text-[#991B1B]" />,
      tone: analytics.low_stock_count > 0 ? ('danger' as const) : ('neutral' as const),
    },
    {
      label: 'Total orders',
      value: String(analytics.orders.total),
      to: '/shopkeeper/orders',
      icon: <ClipboardList className="w-4 h-4 text-[#4F5C6A]" />,
      tone: 'neutral' as const,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#252D38]">Dashboard</h1>
          <p className="text-sm text-[#4F5C6A]">Live overview of orders, bills, and shared stock.</p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link to="/shopkeeper/bill?voice=1">
            <Button size="sm">
              <Mic className="w-4 h-4" aria-hidden="true" />
              Voice billing
            </Button>
          </Link>
          <Link to="/shopkeeper/bill">
            <Button variant="secondary" size="sm">
              <Receipt className="w-4 h-4" aria-hidden="true" />
              Counter bill
            </Button>
          </Link>
          <Link to="/shopkeeper/inventory?action=voice">
            <Button variant="secondary" size="sm">
              <Boxes className="w-4 h-4" aria-hidden="true" />
              Update inventory
            </Button>
          </Link>
          <Link to="/shopkeeper/inventory?action=add">
            <Button variant="secondary" size="sm">
              <Plus className="w-4 h-4" aria-hidden="true" />
              Add product
            </Button>
          </Link>
          <Link to="/shopkeeper/pickup">
            <Button variant="secondary" size="sm">
              <QrCode className="w-4 h-4" aria-hidden="true" />
              Verify pickup
            </Button>
          </Link>
        </div>
      </div>

      {/* Stat cards — every number links to its list */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        {stats.map((s) => (
          <Link key={s.label} to={s.to} className="block group">
            <Card className="group-hover:border-[#AD3B24] h-full">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#4F5C6A]">{s.label}</span>
                {s.icon}
              </div>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-2xl font-bold text-[#252D38]">{s.value}</span>
                <Badge tone={s.tone}>View &rarr;</Badge>
              </div>
            </Card>
          </Link>
        ))}
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        {/* Live queue */}
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#252D38]">Active order queue</h2>
            <Link to="/shopkeeper/orders" className="text-xs font-medium text-[#AD3B24] hover:underline">
              Open queue &rarr;
            </Link>
          </div>
          {queueOrders.length === 0 ? (
            <p className="text-xs text-[#4F5C6A] py-6 text-center">No active pickup orders in queue.</p>
          ) : (
            <div className="space-y-2">
              {queueOrders.map((o) => (
                <Link
                  key={o.id}
                  to="/shopkeeper/orders"
                  className="flex items-center justify-between gap-2 p-2.5 rounded-[8px] border border-[#C9D2DC] hover:border-[#AD3B24]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[#252D38]">#{o.id.slice(0, 8)}</span>
                      <OrderStatusBadge status={o.status} />
                    </div>
                    <p className="text-[11px] text-[#4F5C6A] mt-0.5">
                      Deadline: {formatDateTimeIst(o.pickup_deadline)}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-sm font-semibold text-[#252D38]">{formatInr(o.total_paise)}</div>
                    <div className="text-[11px] text-[#4F5C6A]">
                      {o.payment_method === 'online_simulated' ? 'Online (demo)' : 'Pay at shop'}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </Card>

        {/* Recent transactions (completed bills) */}
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#252D38]">Recent completed bills</h2>
            <Link to="/shopkeeper/analytics" className="text-xs font-medium text-[#AD3B24] hover:underline">
              Analytics &rarr;
            </Link>
          </div>
          {recentBills.length === 0 ? (
            <p className="text-xs text-[#4F5C6A] py-6 text-center">
              No completed bills yet. Complete a counter bill or pickup to record a sale.
            </p>
          ) : (
            <div className="space-y-2">
              {recentBills.map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-[8px] border border-[#C9D2DC]"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[#252D38]">Bill #{b.bill_number}</span>
                      <Badge tone="neutral">{b.source}</Badge>
                      <PaymentStatusBadge
                        status={b.payment_status}
                        isDemo={b.payment_method === 'online_simulated'}
                      />
                    </div>
                    <p className="text-[11px] text-[#4F5C6A] mt-0.5">{formatDateTimeIst(b.created_at)}</p>
                  </div>
                  <span className="text-sm font-semibold text-[#252D38]">{formatInr(b.total_paise)}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
