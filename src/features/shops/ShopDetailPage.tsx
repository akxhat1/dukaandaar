import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Clock, MapPin, Phone, Plus, QrCode, Search, ShoppingCart, Store, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useCart } from '@/features/cart/CartContext';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { QrCodeDisplay } from '@/components/ui/QrCodeDisplay';
import { formatInr, formatQty } from '@/lib/money';
import { formatOpeningHours, isShopOpenNow } from '@/lib/shopHours';
import { toFriendlyError } from '@/lib/errors';
import { OrderComposer } from '@/features/ordering/OrderComposer';
import type { Category, InventoryAvailable, Product, Shop } from '@/types/database';

export function ShopDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const autoFocusVoice = searchParams.get('voice') === '1';

  const { cart, addOrUpdateItem } = useCart();

  const [shop, setShop] = useState<Shop | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [availMap, setAvailMap] = useState<Record<string, InventoryAvailable>>({});
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showQr, setShowQr] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadShop = useCallback(async () => {
    if (!slug) return;
    setLoading(true);
    setError(null);
    try {
      const { data: shopData, error: sErr } = await supabase
        .from('shops')
        .select('*')
        .eq('slug', slug)
        .maybeSingle();

      if (sErr) throw sErr;
      if (!shopData) {
        setShop(null);
        setLoading(false);
        return;
      }

      const typedShop = shopData as Shop;
      setShop(typedShop);

      const [{ data: catData, error: cErr }, { data: prodData, error: pErr }, { data: availData, error: aErr }] =
        await Promise.all([
          supabase.from('categories').select('*').eq('shop_id', typedShop.id).order('name'),
          supabase
            .from('products')
            .select('*')
            .eq('shop_id', typedShop.id)
            .eq('is_archived', false)
            .order('name'),
          supabase.from('inventory_available').select('*').eq('shop_id', typedShop.id),
        ]);

      if (cErr) throw cErr;
      if (pErr) throw pErr;
      if (aErr) throw aErr;

      setCategories((catData as Category[]) ?? []);
      setProducts((prodData as Product[]) ?? []);
      const map: Record<string, InventoryAvailable> = {};
      for (const row of (availData as InventoryAvailable[]) ?? []) {
        map[row.product_id] = row;
      }
      setAvailMap(map);
    } catch (err) {
      setError(toFriendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    loadShop();
  }, [loadShop]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCategory !== 'all' && p.category_id !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.name_hi?.toLowerCase().includes(q) ?? false) ||
        p.variant.toLowerCase().includes(q)
      );
    });
  }, [products, selectedCategory, searchQuery]);

  if (loading) return <LoadingState label="Loading shop catalogue..." />;
  if (error) return <ErrorState message={error} onRetry={loadShop} />;
  if (!shop) {
    return (
      <EmptyState
        title="Shop not found"
        description="This shop link may be invalid or no longer active."
        action={
          <Link to="/shops">
            <Button variant="secondary" size="sm">Browse shops</Button>
          </Link>
        }
      />
    );
  }

  const openNow = isShopOpenNow(shop.opening_hours);
  const shopUrl = `${window.location.origin}/shop/${shop.slug}`;
  const cartQtyFor = (productId: string) =>
    cart.shopId === shop.id ? cart.lines.find((l) => l.product.id === productId)?.quantity ?? 0 : 0;

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-12 h-12 rounded-[10px] bg-[#FCE5DE] text-[#AD3B24] flex items-center justify-center shrink-0">
              {shop.logo_url ? (
                <img src={shop.logo_url} alt={shop.name} className="w-full h-full object-cover rounded-[10px]" />
              ) : (
                <Store className="w-6 h-6" aria-hidden="true" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold text-[#252D38]">{shop.name}</h1>
                <Badge tone={openNow ? 'success' : 'neutral'}>
                  {openNow ? 'Open now' : 'Closed'}
                </Badge>
                <Badge tone="coral">{shop.category}</Badge>
              </div>
              {shop.description && (
                <p className="text-sm text-[#4F5C6A] mt-1">{shop.description}</p>
              )}
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#4F5C6A] mt-2">
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                  {shop.address}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                  {shop.phone}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                  {formatOpeningHours(shop.opening_hours)}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button type="button" variant="secondary" size="sm" onClick={() => setShowQr((v) => !v)}>
              <QrCode className="w-4 h-4" aria-hidden="true" />
              Shop QR
            </Button>
            {cart.shopId === shop.id && cart.lines.length > 0 && (
              <Link to="/cart">
                <Button size="sm">
                  <ShoppingCart className="w-4 h-4" aria-hidden="true" />
                  View cart ({cart.lines.length})
                </Button>
              </Link>
            )}
          </div>
        </div>

        {showQr && (
          <div className="mt-4 pt-4 border-t border-[#C9D2DC] flex flex-col items-center">
            <div className="w-full flex justify-end">
              <button
                type="button"
                onClick={() => setShowQr(false)}
                className="text-xs text-[#4F5C6A] hover:text-[#252D38] inline-flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" /> Close
              </button>
            </div>
            <QrCodeDisplay
              value={shopUrl}
              label={`Scan to open ${shop.name}`}
              downloadName={`${shop.slug}-qr.png`}
            />
          </div>
        )}
      </Card>

      {/* AI Text & Voice Ordering */}
      <OrderComposer
        shop={shop}
        products={products}
        availMap={availMap}
        autoFocusVoice={autoFocusVoice}
      />

      {/* Catalogue */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[#252D38]">Catalogue ({filteredProducts.length})</h2>
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-[#4F5C6A] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search products or Hindi names..."
              className="input-field w-full pl-9 pr-3 py-1.5 text-sm"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`px-3 py-1 rounded-full text-xs font-medium border cursor-pointer ${
              selectedCategory === 'all'
                ? 'bg-[#FCE5DE] border-[#AD3B24] text-[#AD3B24]'
                : 'bg-white border-[#C9D2DC] text-[#4F5C6A]'
            }`}
          >
            All
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategory(cat.id)}
              className={`px-3 py-1 rounded-full text-xs font-medium border cursor-pointer ${
                selectedCategory === cat.id
                  ? 'bg-[#FCE5DE] border-[#AD3B24] text-[#AD3B24]'
                  : 'bg-white border-[#C9D2DC] text-[#4F5C6A]'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>

        {filteredProducts.length === 0 ? (
          <EmptyState
            title="No products match"
            description="Try searching with a different keyword or select another category."
          />
        ) : (
          <div className="grid sm:grid-cols-2 gap-3">
            {filteredProducts.map((prod) => {
              const avail = availMap[prod.id];
              const availQty = avail?.available_qty ?? 0;
              const inStock = availQty > 0;
              const inCartQty = cartQtyFor(prod.id);

              return (
                <Card key={prod.id} padding="sm" className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-semibold text-[#252D38]">
                        {prod.name}
                        {prod.variant ? ` (${prod.variant})` : ''}
                      </h3>
                      {!inStock && <Badge tone="danger">Out of stock</Badge>}
                      {inStock && avail?.is_low_stock && <Badge tone="warning">Low stock</Badge>}
                    </div>
                    {prod.name_hi && (
                      <p className="text-xs text-[#4F5C6A]">{prod.name_hi}</p>
                    )}
                    <div className="flex items-center gap-2 mt-1 text-xs">
                      <span className="font-semibold text-[#252D38]">
                        {formatInr(prod.price_paise)} / {prod.unit}
                      </span>
                      <span className="text-[#4F5C6A]">
                        • {formatQty(availQty, prod.unit)} available
                      </span>
                    </div>
                  </div>

                  <div className="shrink-0">
                    {inCartQty > 0 ? (
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => addOrUpdateItem(shop, prod, Math.max(0, inCartQty - 1))}
                        >
                          -
                        </Button>
                        <span className="text-xs font-semibold w-8 text-center">{inCartQty}</span>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={inCartQty + 1 > availQty}
                          onClick={() => addOrUpdateItem(shop, prod, Math.min(availQty, inCartQty + 1))}
                        >
                          +
                        </Button>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={!inStock}
                        onClick={() => addOrUpdateItem(shop, prod, 1)}
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        Add
                      </Button>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
