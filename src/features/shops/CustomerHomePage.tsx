import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, MapPin, Mic, Search, Store } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/features/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { Badge, OrderStatusBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { formatDateTimeIst, formatInr } from '@/lib/money';
import { isShopOpenNow } from '@/lib/shopHours';
import { toFriendlyError } from '@/lib/errors';
import type { Order, Shop } from '@/types/database';

interface RecentOrderRow extends Order {
  shop?: Pick<Shop, 'id' | 'name' | 'slug'>;
}

const CATEGORIES = ['All', 'Kirana', 'Dairy', 'Grocer'];

export function CustomerHomePage() {
  const { user, profile } = useAuth();
  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  const [shops, setShops] = useState<Shop[]>([]);
  const [recentOrders, setRecentOrders] = useState<RecentOrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const [{ data: shopsData, error: sErr }, { data: ordersData, error: oErr }] = await Promise.all([
        supabase.from('shops').select('*').eq('is_active', true).order('created_at', { ascending: true }).limit(12),
        supabase
          .from('orders')
          .select('*, shop:shops(id, name, slug)')
          .eq('customer_id', user.id)
          .order('created_at', { ascending: false })
          .limit(5),
      ]);

      if (sErr) throw sErr;
      if (oErr) throw oErr;

      setShops((shopsData as Shop[]) ?? []);
      setRecentOrders((ordersData as RecentOrderRow[]) ?? []);
    } catch (err) {
      setError(toFriendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    const q = query.trim();
    navigate(q ? `/shops?q=${encodeURIComponent(q)}` : '/shops');
  }

  const recentShopIds = Array.from(new Set(recentOrders.map((o) => o.shop_id)));
  const recentShops = recentShopIds
    .map((id) => shops.find((s) => s.id === id))
    .filter((s): s is Shop => Boolean(s));

  const quickVoiceShop = recentShops[0] ?? shops[0] ?? null;

  return (
    <div className="space-y-6">
      <Card padding="lg">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-[#252D38]">
              Namaste, {profile?.full_name?.split(' ')[0] ?? 'there'}
            </h1>
            <p className="text-sm text-[#4F5C6A] mt-0.5">
              Order ahead from trusted neighbourhood stores and collect when ready.
            </p>
          </div>
          {quickVoiceShop && (
            <Button
              type="button"
              onClick={() => navigate(`/shop/${quickVoiceShop.slug}?voice=1`)}
              className="shrink-0"
            >
              <Mic className="w-4 h-4" aria-hidden="true" />
              Bol ke order karo
            </Button>
          )}
        </div>

        <form onSubmit={handleSearch} className="mt-4 flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#4F5C6A] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search shops, localities (Indiranagar), or categories..."
              className="input-field w-full pl-9 pr-3 py-2 text-sm"
            />
          </div>
          <Button type="submit" variant="secondary">
            Search
          </Button>
        </form>

        <div className="flex flex-wrap gap-2 mt-3">
          {CATEGORIES.map((cat) => (
            <Link
              key={cat}
              to={cat === 'All' ? '/shops' : `/shops?category=${encodeURIComponent(cat)}`}
              className="px-3 py-1 rounded-full text-xs font-medium bg-[#F0F3F6] text-[#252D38] border border-[#C9D2DC] hover:bg-[#FCE5DE] hover:border-[#AD3B24] hover:text-[#AD3B24]"
            >
              {cat}
            </Link>
          ))}
        </div>
      </Card>

      {loading && <LoadingState label="Loading nearby shops and orders..." />}
      {error && <ErrorState message={error} onRetry={loadData} />}

      {!loading && !error && (
        <>
          {recentShops.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="text-sm font-semibold text-[#252D38]">Recent shops</h2>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {recentShops.map((shop) => (
                  <ShopSummaryCard key={shop.id} shop={shop} />
                ))}
              </div>
            </section>
          )}

          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#252D38]">Trusted local shops</h2>
              <Link to="/shops" className="text-xs font-medium text-[#AD3B24] hover:underline inline-flex items-center gap-1">
                Browse all
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>
            {shops.length === 0 ? (
              <EmptyState
                title="No active shops found"
                description="Shops in your area will appear here once shopkeepers open their storefronts."
              />
            ) : (
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {shops.map((shop) => (
                  <ShopSummaryCard key={shop.id} shop={shop} />
                ))}
              </div>
            )}
          </section>

          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#252D38]">Recent orders</h2>
              <Link to="/orders" className="text-xs font-medium text-[#AD3B24] hover:underline inline-flex items-center gap-1">
                All orders
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>
            {recentOrders.length === 0 ? (
              <EmptyState
                title="No orders placed yet"
                description="Pick a shop above and type or speak your shopping list to place your first pickup order."
              />
            ) : (
              <div className="space-y-2.5">
                {recentOrders.map((order) => (
                  <Card key={order.id} padding="sm" className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-[#252D38]">
                          {order.shop?.name ?? 'Shop'}
                        </span>
                        <OrderStatusBadge status={order.status} />
                      </div>
                      <p className="text-xs text-[#4F5C6A] mt-0.5">
                        {formatDateTimeIst(order.created_at)} • {formatInr(order.total_paise)}
                      </p>
                    </div>
                    <Link to={`/orders/${order.id}`}>
                      <Button variant="secondary" size="sm">Track order</Button>
                    </Link>
                  </Card>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export function ShopSummaryCard({ shop }: { shop: Shop }) {
  const openNow = isShopOpenNow(shop.opening_hours);
  return (
    <Link to={`/shop/${shop.slug}`} className="block group">
      <Card className="h-full flex flex-col justify-between group-hover:border-[#AD3B24]">
        <div>
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-[8px] bg-[#FCE5DE] text-[#AD3B24] flex items-center justify-center shrink-0">
                <Store className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[#252D38] truncate group-hover:text-[#AD3B24]">
                  {shop.name}
                </h3>
                <p className="text-xs text-[#4F5C6A] flex items-center gap-1 truncate">
                  <MapPin className="w-3 h-3 shrink-0" aria-hidden="true" />
                  {shop.locality}
                </p>
              </div>
            </div>
            <Badge tone={openNow ? 'success' : 'neutral'}>
              {openNow ? 'Open now' : 'Closed'}
            </Badge>
          </div>

          {shop.description && (
            <p className="text-xs text-[#4F5C6A] mt-2.5 line-clamp-2">{shop.description}</p>
          )}
        </div>

        <div className="flex items-center justify-between mt-3 pt-2.5 border-t border-[#C9D2DC] text-xs">
          <Badge tone="neutral">{shop.category}</Badge>
          <span className="font-medium text-[#AD3B24]">Open store &rarr;</span>
        </div>
      </Card>
    </Link>
  );
}
