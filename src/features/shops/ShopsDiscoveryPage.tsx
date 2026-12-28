import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { ShopSummaryCard } from './CustomerHomePage';
import { toFriendlyError } from '@/lib/errors';
import type { Shop } from '@/types/database';

const PAGE_SIZE = 20;

export function ShopsDiscoveryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [q, setQ] = useState(searchParams.get('q') ?? '');
  const [category, setCategory] = useState(searchParams.get('category') ?? '');
  const [locality, setLocality] = useState(searchParams.get('locality') ?? '');
  const [page, setPage] = useState(0);

  const [shops, setShops] = useState<Shop[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadShops = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let builder = supabase
        .from('shops')
        .select('*')
        .eq('is_active', true)
        .order('name', { ascending: true })
        .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

      if (category) {
        builder = builder.eq('category', category);
      }
      if (locality.trim()) {
        builder = builder.ilike('locality', `%${locality.trim()}%`);
      }
      if (q.trim()) {
        const term = `%${q.trim()}%`;
        builder = builder.or(`name.ilike.${term},locality.ilike.${term},category.ilike.${term}`);
      }

      const { data, error: fetchErr } = await builder;
      if (fetchErr) throw fetchErr;

      const list = (data as Shop[]) ?? [];
      setHasMore(list.length > PAGE_SIZE);
      setShops(list.slice(0, PAGE_SIZE));
    } catch (err) {
      setError(toFriendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [q, category, locality, page]);

  useEffect(() => {
    loadShops();
  }, [loadShops]);

  function updateFilters(nextQ: string, nextCat: string, nextLoc: string) {
    setPage(0);
    setQ(nextQ);
    setCategory(nextCat);
    setLocality(nextLoc);
    const params: Record<string, string> = {};
    if (nextQ.trim()) params.q = nextQ.trim();
    if (nextCat) params.category = nextCat;
    if (nextLoc.trim()) params.locality = nextLoc.trim();
    setSearchParams(params);
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-[#252D38]">Discover shops</h1>
        <p className="text-sm text-[#4F5C6A]">Search kirana stores, dairies, and grocers near you.</p>
      </div>

      <Card padding="sm">
        <div className="grid sm:grid-cols-3 gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-[#4F5C6A] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={q}
              onChange={(e) => updateFilters(e.target.value, category, locality)}
              placeholder="Search name, locality, category"
              className="input-field w-full pl-9 pr-3 py-2 text-sm"
            />
          </div>

          <select
            aria-label="Filter by category"
            value={category}
            onChange={(e) => updateFilters(q, e.target.value, locality)}
            className="input-field w-full px-3 py-2 text-sm"
          >
            <option value="">All categories</option>
            <option value="Kirana">Kirana</option>
            <option value="Dairy">Dairy</option>
            <option value="Grocer">Grocer</option>
            <option value="Bakery">Bakery</option>
            <option value="Pharmacy">Pharmacy</option>
          </select>

          <input
            type="text"
            aria-label="Filter by locality"
            value={locality}
            onChange={(e) => updateFilters(q, category, e.target.value)}
            placeholder="Filter locality (e.g. Indiranagar)"
            className="input-field w-full px-3 py-2 text-sm"
          />
        </div>
      </Card>

      {loading && <LoadingState label="Searching shops..." />}
      {error && <ErrorState message={error} onRetry={loadShops} />}

      {!loading && !error && shops.length === 0 && (
        <EmptyState
          title="No matching shops"
          description="Try clearing your search or choosing another locality."
          action={
            <Button variant="secondary" size="sm" onClick={() => updateFilters('', '', '')}>
              Reset filters
            </Button>
          }
        />
      )}

      {!loading && !error && shops.length > 0 && (
        <>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {shops.map((shop) => (
              <ShopSummaryCard key={shop.id} shop={shop} />
            ))}
          </div>

          {(page > 0 || hasMore) && (
            <div className="flex items-center justify-between pt-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={page === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
              >
                Previous
              </Button>
              <span className="text-xs text-[#4F5C6A]">Page {page + 1}</span>
              <Button
                variant="secondary"
                size="sm"
                disabled={!hasMore}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
