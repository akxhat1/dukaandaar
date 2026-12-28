import { useCallback, useEffect, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/features/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { ErrorState, LoadingState } from '@/components/ui/States';
import { formatDateTimeIst, formatInr, formatQty } from '@/lib/money';
import { toFriendlyError } from '@/lib/errors';
import type { InventoryMovement, MovementType, Product, ShopAnalytics } from '@/types/database';

const MOVEMENT_FILTERS: Array<{ value: '' | MovementType; label: string }> = [
  { value: '', label: 'All movements' },
  { value: 'sale_counter', label: 'Counter sales' },
  { value: 'sale_pickup', label: 'Pickup sales' },
  { value: 'reserve', label: 'Reservations' },
  { value: 'cancel_release', label: 'Cancel releases' },
  { value: 'expiry_release', label: 'Expiry releases' },
  { value: 'adjustment_add', label: 'Restocks' },
  { value: 'adjustment_remove', label: 'Manual reductions' },
];

export function ShopkeeperAnalyticsPage() {
  const { shop } = useAuth();
  const [analytics, setAnalytics] = useState<ShopAnalytics | null>(null);
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [products, setProducts] = useState<Record<string, Product>>({});
  const [movementType, setMovementType] = useState<'' | MovementType>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAnalytics = useCallback(async () => {
    if (!shop) return;
    setLoading(true);
    setError(null);
    try {
      let movQuery = supabase
        .from('inventory_movements')
        .select('*')
        .eq('shop_id', shop.id)
        .order('created_at', { ascending: false })
        .limit(80);
      if (movementType) {
        movQuery = movQuery.eq('type', movementType);
      }

      const [{ data: aData, error: aErr }, { data: mData, error: mErr }, { data: pData, error: pErr }] =
        await Promise.all([
          supabase.rpc('get_shop_analytics', { p_shop_id: shop.id }),
          movQuery,
          supabase.from('products').select('*').eq('shop_id', shop.id),
        ]);

      if (aErr) throw aErr;
      if (mErr) throw mErr;
      if (pErr) throw pErr;

      setAnalytics(aData as ShopAnalytics);
      setMovements((mData as InventoryMovement[]) ?? []);
      const map: Record<string, Product> = {};
      for (const p of (pData as Product[]) ?? []) map[p.id] = p;
      setProducts(map);
    } catch (err) {
      setError(toFriendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [shop, movementType]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  if (loading) return <LoadingState label="Computing analytics from database..." />;
  if (error) return <ErrorState message={error} onRetry={loadAnalytics} />;
  if (!analytics) return null;

  const maxDaySales = Math.max(1, ...analytics.daily_series.map((d) => d.total_paise));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-[#252D38] flex items-center gap-2">
          <BarChart3 className="w-5 h-5 text-[#AD3B24]" aria-hidden="true" />
          Shop Analytics
        </h1>
        <p className="text-sm text-[#4F5C6A]">
          All metrics computed server-side from completed bills and orders only.
        </p>
      </div>

      {/* Completed sales KPIs */}
      <div className="grid sm:grid-cols-3 gap-3">
        <Card>
          <div className="text-xs text-[#4F5C6A]">Today (IST completed sales)</div>
          <div className="text-2xl font-bold text-[#252D38] mt-1">
            {formatInr(analytics.sales.daily_paise)}
          </div>
        </Card>
        <Card>
          <div className="text-xs text-[#4F5C6A]">Last 7 days (completed sales)</div>
          <div className="text-2xl font-bold text-[#252D38] mt-1">
            {formatInr(analytics.sales.weekly_paise)}
          </div>
        </Card>
        <Card>
          <div className="text-xs text-[#4F5C6A]">Last 30 days (completed sales)</div>
          <div className="text-2xl font-bold text-[#252D38] mt-1">
            {formatInr(analytics.sales.monthly_paise)}
          </div>
        </Card>
      </div>

      {/* 7-day completed sales chart (real SQL daily_series) */}
      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#252D38]">7-day completed sales trend (IST)</h2>
          <Badge tone="neutral">Bills only</Badge>
        </div>
        <div className="grid grid-cols-7 gap-2 items-end h-36 pt-4">
          {analytics.daily_series.map((d) => {
            const pct = Math.max(4, Math.round((d.total_paise / maxDaySales) * 100));
            return (
              <div key={d.day} className="flex flex-col items-center gap-1 h-full justify-end">
                <span className="text-[10px] font-medium text-[#4F5C6A]">
                  {d.total_paise > 0 ? formatInr(d.total_paise) : '—'}
                </span>
                <div
                  style={{ height: `${pct}%` }}
                  className="w-full max-w-[36px] rounded-t-[6px] bg-[#AD3B24]"
                  title={`${d.label}: ${formatInr(d.total_paise)} (${d.bill_count} bills)`}
                />
                <span className="text-[10px] text-[#4F5C6A]">{d.label}</span>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Orders & Payment collection (counted separately) */}
      <div className="grid md:grid-cols-2 gap-4">
        <Card className="space-y-2.5">
          <h2 className="text-sm font-semibold text-[#252D38]">Order lifecycle summary</h2>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="p-2.5 rounded-[8px] bg-[#F0F3F6]">
              <div className="text-[#4F5C6A]">Total orders</div>
              <div className="text-lg font-bold text-[#252D38]">{analytics.orders.total}</div>
            </div>
            <div className="p-2.5 rounded-[8px] bg-[#ECFDF3]">
              <div className="text-[#065F46]">Completed (picked up)</div>
              <div className="text-lg font-bold text-[#065F46]">{analytics.orders.completed}</div>
            </div>
            <div className="p-2.5 rounded-[8px] bg-[#F0F3F6]">
              <div className="text-[#4F5C6A]">Cancelled</div>
              <div className="text-lg font-bold text-[#252D38]">{analytics.orders.cancelled}</div>
            </div>
            <div className="p-2.5 rounded-[8px] bg-[#FEF2F2]">
              <div className="text-[#991B1B]">Expired (no-show)</div>
              <div className="text-lg font-bold text-[#991B1B]">{analytics.orders.expired}</div>
            </div>
          </div>
        </Card>

        <Card className="space-y-2.5">
          <h2 className="text-sm font-semibold text-[#252D38]">Payment collection breakdown</h2>
          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between p-3 rounded-[8px] border border-[#C9D2DC]">
              <div>
                <div className="font-semibold text-[#252D38]">Cash / Pay at shop</div>
                <div className="text-[#4F5C6A]">{analytics.payments.cash_count} completed bills</div>
              </div>
              <div className="text-base font-bold text-[#252D38]">
                {formatInr(analytics.payments.cash_paise)}
              </div>
            </div>

            <div className="flex items-center justify-between p-3 rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB]/50">
              <div>
                <div className="font-semibold text-[#252D38] flex items-center gap-1.5">
                  Online simulated <Badge tone="warning">Demo</Badge>
                </div>
                <div className="text-[#4F5C6A]">{analytics.payments.demo_online_count} simulated demo bills</div>
              </div>
              <div className="text-base font-bold text-[#252D38]">
                {formatInr(analytics.payments.demo_online_paise)}
              </div>
            </div>
          </div>
        </Card>
      </div>

      {/* Top products & Low stock */}
      <div className="grid md:grid-cols-2 gap-4">
        <Card className="space-y-2.5">
          <h2 className="text-sm font-semibold text-[#252D38]">Top-selling products (by quantity)</h2>
          {analytics.top_products.length === 0 ? (
            <p className="text-xs text-[#4F5C6A]">No completed sales yet.</p>
          ) : (
            <div className="divide-y divide-[#C9D2DC] text-xs">
              {analytics.top_products.map((tp) => (
                <div key={tp.product_id} className="py-2 flex items-center justify-between">
                  <div>
                    <span className="font-semibold text-[#252D38]">
                      {tp.name} {tp.variant ? `(${tp.variant})` : ''}
                    </span>
                    <span className="text-[#4F5C6A] ml-2">{formatQty(tp.total_qty, tp.unit)}</span>
                  </div>
                  <span className="font-semibold text-[#252D38]">{formatInr(tp.total_paise)}</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="space-y-2.5">
          <h2 className="text-sm font-semibold text-[#252D38]">
            Low-stock products ({analytics.low_stock_count})
          </h2>
          {analytics.low_stock_items.length === 0 ? (
            <p className="text-xs text-[#4F5C6A]">All active products are above threshold.</p>
          ) : (
            <div className="divide-y divide-[#C9D2DC] text-xs">
              {analytics.low_stock_items.map((item) => (
                <div key={item.product_id} className="py-2 flex items-center justify-between">
                  <span className="font-medium text-[#252D38]">
                    {item.name} {item.variant ? `(${item.variant})` : ''}
                  </span>
                  <Badge tone={item.available_qty <= 0 ? 'danger' : 'warning'}>
                    {formatQty(item.available_qty, item.unit)} avail
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Inventory movement history with filter */}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#252D38]">Inventory movement history</h2>
          <select
            aria-label="Filter movement type"
            value={movementType}
            onChange={(e) => setMovementType(e.target.value as '' | MovementType)}
            className="input-field px-3 py-1.5 text-xs"
          >
            {MOVEMENT_FILTERS.map((f) => (
              <option key={f.label} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>

        {movements.length === 0 ? (
          <p className="text-xs text-[#4F5C6A]">No movements matching this filter.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-[#C9D2DC] text-[#4F5C6A]">
                  <th className="py-1.5 pr-3">Time (IST)</th>
                  <th className="py-1.5 pr-3">Product</th>
                  <th className="py-1.5 pr-3">Type</th>
                  <th className="py-1.5 pr-3">Physical</th>
                  <th className="py-1.5 pr-3">Reserved</th>
                  <th className="py-1.5">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#C9D2DC]">
                {movements.map((m) => {
                  const p = products[m.product_id];
                  return (
                    <tr key={m.id}>
                      <td className="py-1.5 pr-3 whitespace-nowrap text-[#4F5C6A]">
                        {formatDateTimeIst(m.created_at)}
                      </td>
                      <td className="py-1.5 pr-3 font-medium text-[#252D38]">
                        {p ? `${p.name} ${p.variant ? `(${p.variant})` : ''}` : m.product_id.slice(0, 8)}
                      </td>
                      <td className="py-1.5 pr-3">
                        <Badge tone="neutral">{m.type}</Badge>
                      </td>
                      <td className="py-1.5 pr-3 font-mono">{m.qty_change_physical}</td>
                      <td className="py-1.5 pr-3 font-mono">{m.qty_change_reserved}</td>
                      <td className="py-1.5 text-[#4F5C6A]">{m.note}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
