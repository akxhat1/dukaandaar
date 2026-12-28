import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Archive, Check, History, Mic, Plus, Search, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/features/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { VoiceInputBar } from '@/features/ordering/VoiceInputBar';
import { formatDateTimeIst, formatInr, formatQty } from '@/lib/money';
import { toFriendlyError } from '@/lib/errors';
import type {
  AIParseResponse,
  Category,
  InventoryMovement,
  InventoryRow,
  Product,
  UnitType,
} from '@/types/database';

interface ProductWithStock extends Product {
  inventory?: InventoryRow;
}

interface ProposedAdjustment {
  key: string;
  rawText: string;
  productId: string;
  fromQty: number;
  toQty: number;
  delta: number;
  reason: string;
}

const UNITS: UnitType[] = ['kg', 'g', 'litre', 'ml', 'packet', 'piece', 'dozen'];

export function ShopkeeperInventoryPage() {
  const { shop } = useAuth();
  const [searchParams] = useSearchParams();
  const initialFilter = searchParams.get('filter') ?? 'all';
  const initialAction = searchParams.get('action');

  const [products, setProducts] = useState<ProductWithStock[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [selectedHistoryProd, setSelectedHistoryProd] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'low' | 'archived'>(
    initialFilter === 'low' ? 'low' : 'all'
  );

  const [showAddForm, setShowAddForm] = useState(initialAction === 'add');
  const [editingProd, setEditingProd] = useState<ProductWithStock | null>(null);

  // Add / Edit form state
  const [fName, setFName] = useState('');
  const [fNameHi, setFNameHi] = useState('');
  const [fVariant, setFVariant] = useState('');
  const [fCategoryId, setFCategoryId] = useState('');
  const [fUnit, setFUnit] = useState<UnitType>('kg');
  const [fPriceRs, setFPriceRs] = useState('');
  const [fInitQty, setFInitQty] = useState('10');
  const [fLowThreshold, setFLowThreshold] = useState('5');

  // Voice inventory state
  const [voiceText, setVoiceText] = useState('');
  const [voiceParsing, setVoiceParsing] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [proposals, setProposals] = useState<ProposedAdjustment[]>([]);

  // Manual adjust modal state
  const [adjustingProd, setAdjustingProd] = useState<ProductWithStock | null>(null);
  const [adjustDelta, setAdjustDelta] = useState('');
  const [adjustReason, setAdjustReason] = useState('');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadInventory = useCallback(async () => {
    if (!shop) return;
    setError(null);
    try {
      const [{ data: prodData, error: pErr }, { data: invData, error: iErr }, { data: catData, error: cErr }, { data: movData, error: mErr }] =
        await Promise.all([
          supabase.from('products').select('*').eq('shop_id', shop.id).order('name'),
          supabase.from('inventory').select('*'),
          supabase.from('categories').select('*').eq('shop_id', shop.id).order('name'),
          supabase
            .from('inventory_movements')
            .select('*')
            .eq('shop_id', shop.id)
            .order('created_at', { ascending: false })
            .limit(60),
        ]);

      if (pErr) throw pErr;
      if (iErr) throw iErr;
      if (cErr) throw cErr;
      if (mErr) throw mErr;

      const invMap = new Map<string, InventoryRow>();
      for (const r of (invData as InventoryRow[]) ?? []) invMap.set(r.product_id, r);

      const merged: ProductWithStock[] = ((prodData as Product[]) ?? []).map((p) => ({
        ...p,
        inventory: invMap.get(p.id),
      }));
      setProducts(merged);
      setCategories((catData as Category[]) ?? []);
      setMovements((movData as InventoryMovement[]) ?? []);
    } catch (err) {
      setError(toFriendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [shop]);

  useEffect(() => {
    loadInventory();
  }, [loadInventory]);

  useEffect(() => {
    if (!shop) return;
    const ch = supabase
      .channel(`shop-inv:${shop.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory' }, loadInventory)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [shop, loadInventory]);

  function openEdit(p: ProductWithStock) {
    setEditingProd(p);
    setShowAddForm(true);
    setFName(p.name);
    setFNameHi(p.name_hi ?? '');
    setFVariant(p.variant);
    setFCategoryId(p.category_id ?? '');
    setFUnit(p.unit);
    setFPriceRs(String(p.price_paise / 100));
    setFInitQty(String(p.inventory?.physical_qty ?? 0));
    setFLowThreshold(String(p.inventory?.low_stock_threshold ?? 5));
  }

  function resetForm() {
    setEditingProd(null);
    setShowAddForm(false);
    setFName('');
    setFNameHi('');
    setFVariant('');
    setFCategoryId('');
    setFUnit('kg');
    setFPriceRs('');
    setFInitQty('10');
    setFLowThreshold('5');
  }

  async function handleSaveProduct(e: FormEvent) {
    e.preventDefault();
    if (!shop) return;
    const pricePaise = Math.round(Number(fPriceRs) * 100);
    if (!fName.trim() || !Number.isFinite(pricePaise) || pricePaise <= 0) {
      setError('Enter a valid product name and positive price.');
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);

    try {
      if (editingProd) {
        const { error: uErr } = await supabase
          .from('products')
          .update({
            name: fName.trim(),
            name_hi: fNameHi.trim() || null,
            variant: fVariant.trim(),
            category_id: fCategoryId || null,
            unit: fUnit,
            price_paise: pricePaise,
          })
          .eq('id', editingProd.id);
        if (uErr) throw uErr;
        setNotice(`Updated ${fName.trim()}.`);
      } else {
        const { error: rpcErr } = await supabase.rpc('create_product_with_inventory', {
          p_shop_id: shop.id,
          p_category_id: fCategoryId || null,
          p_name: fName.trim(),
          p_name_hi: fNameHi.trim() || null,
          p_variant: fVariant.trim(),
          p_unit: fUnit,
          p_price_paise: pricePaise,
          p_initial_qty: Number(fInitQty),
          p_low_stock_threshold: Number(fLowThreshold),
          p_image_url: null,
        });
        if (rpcErr) throw rpcErr;
        setNotice(`Added ${fName.trim()} to catalogue.`);
      }
      resetForm();
      loadInventory();
    } catch (err) {
      setError(toFriendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleArchive(p: ProductWithStock) {
    setError(null);
    const { error: uErr } = await supabase
      .from('products')
      .update({ is_archived: !p.is_archived })
      .eq('id', p.id);
    if (uErr) {
      setError(toFriendlyError(uErr));
      return;
    }
    setNotice(p.is_archived ? `Restored ${p.name}.` : `Archived ${p.name}.`);
    loadInventory();
  }

  async function handleMarkOutOfStock(p: ProductWithStock) {
    const phys = p.inventory?.physical_qty ?? 0;
    const resv = p.inventory?.reserved_qty ?? 0;
    const delta = -(phys - resv);
    if (delta >= 0) return;

    setSaving(true);
    const { error: rpcErr } = await supabase.rpc('adjust_inventory', {
      p_product_id: p.id,
      p_delta: delta,
      p_reason: 'Marked unavailable by shopkeeper',
    });
    setSaving(false);
    if (rpcErr) {
      setError(toFriendlyError(rpcErr));
      return;
    }
    setNotice(`${p.name} marked out of stock.`);
    loadInventory();
  }

  async function handleManualAdjust(e: FormEvent) {
    e.preventDefault();
    if (!adjustingProd) return;
    const delta = Number(adjustDelta);
    if (!Number.isFinite(delta) || delta === 0 || adjustReason.trim().length < 2) {
      setError('Enter a non-zero quantity change and a short reason.');
      return;
    }
    setSaving(true);
    setError(null);
    const { error: rpcErr } = await supabase.rpc('adjust_inventory', {
      p_product_id: adjustingProd.id,
      p_delta: delta,
      p_reason: adjustReason.trim(),
    });
    setSaving(false);
    if (rpcErr) {
      setError(toFriendlyError(rpcErr));
      return;
    }
    setNotice(`Adjusted stock for ${adjustingProd.name}.`);
    setAdjustingProd(null);
    setAdjustDelta('');
    setAdjustReason('');
    loadInventory();
  }

  async function handleParseVoiceCommand(text: string) {
    if (!shop) return;
    setVoiceParsing(true);
    setVoiceError(null);
    setProposals([]);

    try {
      const activeProds = products.filter((p) => !p.is_archived);
      const summary = activeProds.map((p) => ({
        id: p.id,
        name: p.name,
        name_hi: p.name_hi,
        variant: p.variant,
        unit: p.unit,
      }));

      const { data, error: fnErr } = await supabase.functions.invoke<AIParseResponse>('parse-inventory', {
        body: { text, shop_id: shop.id, products: summary },
      });

      if (fnErr || !data || data.intent === 'unknown' || data.items.length === 0) {
        setVoiceError(
          data?.fallback_reason === 'gemini_unavailable'
            ? 'AI inventory parser is unavailable (missing Gemini key). Use the manual Adjust button on each product.'
            : data?.ambiguities?.[0] ?? 'Could not understand that stock command. Use manual Adjust instead.'
        );
        return;
      }

      const prodMap = new Map(activeProds.map((p) => [p.id, p]));
      const built: ProposedAdjustment[] = [];
      for (let i = 0; i < data.items.length; i++) {
        const item = data.items[i];
        if (!item.matched_product_id) continue;
        const prod = prodMap.get(item.matched_product_id);
        if (!prod) continue;
        const currentPhys = prod.inventory?.physical_qty ?? 0;
        const reserved = prod.inventory?.reserved_qty ?? 0;
        const qty = item.quantity ?? 0;

        let target = currentPhys;
        let reason = `Voice update: ${item.raw_text}`;
        if (item.action === 'out_of_stock') {
          target = reserved;
          reason = 'Voice: marked out of stock';
        } else if (item.action === 'add') {
          target = currentPhys + qty;
          reason = `Voice restock (+${qty})`;
        } else if (item.action === 'remove') {
          target = Math.max(reserved, currentPhys - qty);
          reason = `Voice reduction (-${qty})`;
        } else if (item.action === 'set') {
          target = Math.max(reserved, qty);
          reason = `Voice stock count set to ${qty}`;
        }

        const delta = Number((target - currentPhys).toFixed(3));
        if (delta !== 0) {
          built.push({
            key: `prop-${i}`,
            rawText: item.raw_text,
            productId: prod.id,
            fromQty: currentPhys,
            toQty: target,
            delta,
            reason,
          });
        }
      }

      if (built.length === 0) {
        setVoiceError('No stock changes needed or product could not be uniquely matched.');
        return;
      }
      setProposals(built);
    } catch {
      setVoiceError('AI inventory service is unavailable right now. Adjust stock manually below.');
    } finally {
      setVoiceParsing(false);
    }
  }

  async function confirmProposal(prop: ProposedAdjustment) {
    setSaving(true);
    setError(null);
    const { error: rpcErr } = await supabase.rpc('adjust_inventory', {
      p_product_id: prop.productId,
      p_delta: prop.delta,
      p_reason: prop.reason,
    });
    setSaving(false);
    if (rpcErr) {
      setError(toFriendlyError(rpcErr));
      return;
    }
    setProposals((prev) => prev.filter((p) => p.key !== prop.key));
    setNotice('Stock updated and movement recorded.');
    loadInventory();
  }

  const prodMap = new Map(products.map((p) => [p.id, p]));
  const visibleProducts = products.filter((p) => {
    if (filterMode === 'archived' && !p.is_archived) return false;
    if (filterMode !== 'archived' && p.is_archived) return false;
    if (filterMode === 'low') {
      const phys = p.inventory?.physical_qty ?? 0;
      const resv = p.inventory?.reserved_qty ?? 0;
      const thresh = p.inventory?.low_stock_threshold ?? 5;
      if (phys - resv > thresh) return false;
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        p.name.toLowerCase().includes(q) ||
        (p.name_hi?.toLowerCase().includes(q) ?? false) ||
        p.variant.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const shownMovements = selectedHistoryProd
    ? movements.filter((m) => m.product_id === selectedHistoryProd)
    : movements.slice(0, 20);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-[#252D38]">Products & Inventory</h1>
          <p className="text-sm text-[#4F5C6A]">
            Shared stock across counter bills and online pickup reservations.
          </p>
        </div>
        <Button type="button" size="sm" onClick={() => setShowAddForm((v) => !v)}>
          <Plus className="w-4 h-4" aria-hidden="true" />
          {showAddForm ? 'Close form' : 'Add product'}
        </Button>
      </div>

      {/* Voice inventory update */}
      <Card>
        <div className="flex items-center gap-2 mb-2">
          <Mic className="w-4 h-4 text-[#AD3B24]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#252D38]">Voice / text inventory update</h2>
        </div>
        <p className="text-xs text-[#4F5C6A] mb-3">
          Try: &ldquo;Dettol khatam ho gaya&rdquo;, &ldquo;Atta ke 20 kilo aur add kar do&rdquo;, or &ldquo;Chini ka stock 5 kilo bacha hai&rdquo;. Changes apply only after you confirm.
        </p>

        <VoiceInputBar
          value={voiceText}
          onChange={setVoiceText}
          onSubmit={handleParseVoiceCommand}
          placeholder='e.g. "Dettol khatam ho gaya"'
          submitLabel="Preview change"
          loading={voiceParsing}
          autoFocusVoice={initialAction === 'voice'}
        />

        {voiceError && (
          <div className="mt-3 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
            {voiceError}
          </div>
        )}

        {proposals.length > 0 && (
          <div className="mt-3 space-y-2 pt-3 border-t border-[#C9D2DC]">
            <p className="text-xs font-semibold text-[#252D38]">Proposed stock change (confirm to apply):</p>
            {proposals.map((prop) => {
              const p = prodMap.get(prop.productId);
              if (!p) return null;
              return (
                <div key={prop.key} className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-[8px] border border-[#AD3B24] bg-[#FCE5DE]/40">
                  <div className="text-xs space-y-0.5">
                    <div className="font-semibold text-[#252D38]">
                      {p.name} {p.variant ? `(${p.variant})` : ''}
                    </div>
                    <div className="text-[#4F5C6A]">
                      Physical stock: <strong>{formatQty(prop.fromQty, p.unit)}</strong> &rarr;{' '}
                      <strong className="text-[#AD3B24]">{formatQty(prop.toQty, p.unit)}</strong> ({prop.reason})
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button type="button" size="sm" loading={saving} onClick={() => confirmProposal(prop)}>
                      <Check className="w-3.5 h-3.5" />
                      Confirm
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => setProposals((prev) => prev.filter((x) => x.key !== prop.key))}
                    >
                      <X className="w-3.5 h-3.5" />
                      Cancel
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {error && <ErrorState message={error} onRetry={loadInventory} />}
      {notice && (
        <div className="rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF3] px-3 py-2 text-xs text-[#065F46]">
          {notice}
        </div>
      )}

      {/* Add / Edit Product Form */}
      {showAddForm && (
        <Card>
          <h2 className="text-sm font-semibold text-[#252D38] mb-3">
            {editingProd ? `Edit ${editingProd.name}` : 'New product'}
          </h2>
          <form onSubmit={handleSaveProduct} className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#252D38] mb-1">Product name</label>
              <input
                type="text"
                required
                value={fName}
                onChange={(e) => setFName(e.target.value)}
                placeholder="e.g. Atta"
                className="input-field w-full px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#252D38] mb-1">Hindi / Hinglish name</label>
              <input
                type="text"
                value={fNameHi}
                onChange={(e) => setFNameHi(e.target.value)}
                placeholder="e.g. Gehu ka Atta"
                className="input-field w-full px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#252D38] mb-1">Variant / Pack size</label>
              <input
                type="text"
                value={fVariant}
                onChange={(e) => setFVariant(e.target.value)}
                placeholder="e.g. 5 kg"
                className="input-field w-full px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#252D38] mb-1">Category</label>
              <select
                value={fCategoryId}
                onChange={(e) => setFCategoryId(e.target.value)}
                className="input-field w-full px-3 py-2 text-sm"
              >
                <option value="">Uncategorized</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#252D38] mb-1">Unit</label>
              <select
                value={fUnit}
                onChange={(e) => setFUnit(e.target.value as UnitType)}
                className="input-field w-full px-3 py-2 text-sm"
              >
                {UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#252D38] mb-1">Price (Rs.)</label>
              <input
                type="number"
                required
                min={0.5}
                step="0.5"
                value={fPriceRs}
                onChange={(e) => setFPriceRs(e.target.value)}
                placeholder="265"
                className="input-field w-full px-3 py-2 text-sm"
              />
            </div>

            {!editingProd && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[#252D38] mb-1">Opening stock</label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={fInitQty}
                    onChange={(e) => setFInitQty(e.target.value)}
                    className="input-field w-full px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#252D38] mb-1">Low-stock threshold</label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={fLowThreshold}
                    onChange={(e) => setFLowThreshold(e.target.value)}
                    className="input-field w-full px-3 py-2 text-sm"
                  />
                </div>
              </>
            )}

            <div className="sm:col-span-3 flex items-center gap-2 pt-1">
              <Button type="submit" size="sm" loading={saving}>
                {editingProd ? 'Save product' : 'Create product'}
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={resetForm}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Manual Adjust Panel */}
      {adjustingProd && (
        <Card className="border-[#AD3B24]">
          <h2 className="text-sm font-semibold text-[#252D38] mb-2">
            Adjust stock: {adjustingProd.name} ({adjustingProd.variant})
          </h2>
          <p className="text-xs text-[#4F5C6A] mb-3">
            Current physical: {adjustingProd.inventory?.physical_qty ?? 0} • Reserved:{' '}
            {adjustingProd.inventory?.reserved_qty ?? 0}
          </p>
          <form onSubmit={handleManualAdjust} className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs font-medium text-[#252D38] mb-1">
                Quantity delta (+ add / - remove)
              </label>
              <input
                type="number"
                step="any"
                required
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(e.target.value)}
                placeholder="e.g. 10 or -2"
                className="input-field w-36 px-3 py-1.5 text-sm"
              />
            </div>
            <div className="flex-1 min-w-[200px]">
              <label className="block text-xs font-medium text-[#252D38] mb-1">Reason</label>
              <input
                type="text"
                required
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="e.g. Morning restock / Damaged pack"
                className="input-field w-full px-3 py-1.5 text-sm"
              />
            </div>
            <Button type="submit" size="sm" loading={saving}>
              Apply adjustment
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => setAdjustingProd(null)}>
              Cancel
            </Button>
          </form>
        </Card>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1.5">
          {(['all', 'low', 'archived'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setFilterMode(m)}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer ${
                filterMode === m
                  ? 'bg-[#FCE5DE] border-[#AD3B24] text-[#AD3B24]'
                  : 'bg-white border-[#C9D2DC] text-[#4F5C6A]'
              }`}
            >
              {m === 'all' ? 'Active products' : m === 'low' ? 'Low stock' : 'Archived'}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-[#4F5C6A] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter products..."
            className="input-field w-full pl-9 pr-3 py-1.5 text-sm"
          />
        </div>
      </div>

      {loading ? (
        <LoadingState label="Loading inventory..." />
      ) : visibleProducts.length === 0 ? (
        <EmptyState title="No products in this view" description="Add products or adjust your filter." />
      ) : (
        <div className="space-y-2.5">
          {visibleProducts.map((p) => {
            const phys = p.inventory?.physical_qty ?? 0;
            const resv = p.inventory?.reserved_qty ?? 0;
            const avail = Math.max(0, phys - resv);
            const low = avail <= (p.inventory?.low_stock_threshold ?? 5);

            return (
              <Card key={p.id} padding="sm" className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-[#252D38]">
                      {p.name} {p.variant ? `(${p.variant})` : ''}
                    </span>
                    <span className="text-xs font-semibold text-[#AD3B24]">
                      {formatInr(p.price_paise)} / {p.unit}
                    </span>
                    {avail <= 0 && <Badge tone="danger">Unavailable</Badge>}
                    {avail > 0 && low && <Badge tone="warning">Low stock</Badge>}
                  </div>
                  <p className="text-xs text-[#4F5C6A] mt-0.5">
                    Physical: <strong>{phys}</strong> • Reserved: <strong>{resv}</strong> • Available:{' '}
                    <strong>{avail}</strong> {p.unit}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setAdjustingProd(p);
                      setAdjustDelta('');
                      setAdjustReason('');
                    }}
                  >
                    Adjust stock
                  </Button>
                  {avail > 0 && !p.is_archived && (
                    <Button type="button" variant="secondary" size="sm" onClick={() => handleMarkOutOfStock(p)}>
                      Mark unavailable
                    </Button>
                  )}
                  <Button type="button" variant="ghost" size="sm" onClick={() => openEdit(p)}>
                    Edit
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelectedHistoryProd((cur) => (cur === p.id ? null : p.id))}
                  >
                    <History className="w-3.5 h-3.5" aria-hidden="true" />
                    History
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => handleToggleArchive(p)}>
                    <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                    {p.is_archived ? 'Restore' : 'Archive'}
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Movement history */}
      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#252D38]">
            Stock movement ledger
            {selectedHistoryProd && prodMap.get(selectedHistoryProd)
              ? ` — ${prodMap.get(selectedHistoryProd)!.name}`
              : ' (recent)'}
          </h2>
          {selectedHistoryProd && (
            <button
              type="button"
              onClick={() => setSelectedHistoryProd(null)}
              className="text-xs text-[#AD3B24] hover:underline cursor-pointer"
            >
              Show all
            </button>
          )}
        </div>
        {shownMovements.length === 0 ? (
          <p className="text-xs text-[#4F5C6A]">No stock movements recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-[#C9D2DC] text-[#4F5C6A]">
                  <th className="py-1.5 pr-3">When (IST)</th>
                  <th className="py-1.5 pr-3">Product</th>
                  <th className="py-1.5 pr-3">Type</th>
                  <th className="py-1.5 pr-3">Physical</th>
                  <th className="py-1.5 pr-3">Reserved</th>
                  <th className="py-1.5">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#C9D2DC]">
                {shownMovements.map((m) => {
                  const p = prodMap.get(m.product_id);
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
