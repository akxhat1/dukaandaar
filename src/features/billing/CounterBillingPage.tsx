import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, FileDown, Mic, Plus, Printer, Search, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/features/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ErrorState, LoadingState } from '@/components/ui/States';
import { VoiceInputBar } from '@/features/ordering/VoiceInputBar';
import { downloadCounterReceiptPdf, type ReceiptLineInput } from '@/features/storage/pdf';
import { formatDateTimeIst, formatInr, formatQty } from '@/lib/money';
import { toFriendlyError } from '@/lib/errors';
import type { AIParseResponse, Bill, InventoryRow, PaymentMethod, Product } from '@/types/database';

interface ProductWithStock extends Product {
  inventory?: InventoryRow;
}

interface BillDraftLine {
  product: ProductWithStock;
  quantity: number;
}

export function CounterBillingPage() {
  const { shop, shopSettings } = useAuth();
  const [searchParams] = useSearchParams();
  const autoFocusVoice = searchParams.get('voice') === '1';

  const [products, setProducts] = useState<ProductWithStock[]>([]);
  const [recentBills, setRecentBills] = useState<Bill[]>([]);
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<BillDraftLine[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pay_at_shop');

  const [voiceText, setVoiceText] = useState('');
  const [voiceParsing, setVoiceParsing] = useState(false);
  const [voiceMessage, setVoiceMessage] = useState<string | null>(null);
  const [speechSummary, setSpeechSummary] = useState<string | null>(null);

  const [lastBillResult, setLastBillResult] = useState<{
    bill: Bill;
    items: ReceiptLineInput[];
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!shop) return;
    setError(null);
    try {
      const [{ data: pData, error: pErr }, { data: iData, error: iErr }, { data: bData, error: bErr }] =
        await Promise.all([
          supabase.from('products').select('*').eq('shop_id', shop.id).eq('is_archived', false).order('name'),
          supabase.from('inventory').select('*'),
          supabase.from('bills').select('*').eq('shop_id', shop.id).order('created_at', { ascending: false }).limit(12),
        ]);
      if (pErr) throw pErr;
      if (iErr) throw iErr;
      if (bErr) throw bErr;

      const invMap = new Map<string, InventoryRow>();
      for (const r of (iData as InventoryRow[]) ?? []) invMap.set(r.product_id, r);
      setProducts(((pData as Product[]) ?? []).map((p) => ({ ...p, inventory: invMap.get(p.id) })));
      setRecentBills((bData as Bill[]) ?? []);
    } catch (err) {
      setError(toFriendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [shop]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  function availableOf(p: ProductWithStock): number {
    return Math.max(0, (p.inventory?.physical_qty ?? 0) - (p.inventory?.reserved_qty ?? 0));
  }

  function addProductToDraft(p: ProductWithStock, qty = 1) {
    const avail = availableOf(p);
    if (avail <= 0) return;
    setDraft((prev) => {
      const existing = prev.find((l) => l.product.id === p.id);
      if (existing) {
        return prev.map((l) =>
          l.product.id === p.id ? { ...l, quantity: Math.min(avail, Number((l.quantity + qty).toFixed(3))) } : l
        );
      }
      return [...prev, { product: p, quantity: Math.min(avail, qty) }];
    });
  }

  function updateDraftQty(productId: string, qty: number) {
    if (qty <= 0 || Number.isNaN(qty)) {
      setDraft((prev) => prev.filter((l) => l.product.id !== productId));
      return;
    }
    setDraft((prev) => prev.map((l) => (l.product.id === productId ? { ...l, quantity: qty } : l)));
  }

  async function handleVoiceBill(text: string) {
    if (!shop) return;
    setVoiceParsing(true);
    setVoiceMessage(null);
    setError(null);

    try {
      const summary = products.map((p) => ({
        id: p.id,
        name: p.name,
        name_hi: p.name_hi,
        variant: p.variant,
        unit: p.unit,
      }));
      const { data, error: fnErr } = await supabase.functions.invoke<AIParseResponse>('parse-order', {
        body: { text, shop_id: shop.id, mode: 'bill', products: summary },
      });

      if (fnErr || !data || data.intent === 'unknown' || data.items.length === 0) {
        setVoiceMessage(
          data?.fallback_reason === 'gemini_unavailable'
            ? 'AI voice parser unavailable (missing Gemini key). Search and add items manually on the left.'
            : data?.ambiguities?.[0] ?? 'Could not match items cleanly. Add products manually on the left.'
        );
        return;
      }

      const prodMap = new Map(products.map((p) => [p.id, p]));
      const nextDraft: BillDraftLine[] = [];
      const notes: string[] = [];

      for (const item of data.items) {
        if (!item.matched_product_id) {
          notes.push(`Needs choice for "${item.raw_text}"`);
          continue;
        }
        const prod = prodMap.get(item.matched_product_id);
        if (!prod) continue;
        const avail = availableOf(prod);
        if (avail <= 0) {
          notes.push(`${prod.name} is out of stock`);
          continue;
        }
        const qty = Math.min(avail, item.quantity && item.quantity > 0 ? item.quantity : 1);
        const existing = nextDraft.find((d) => d.product.id === prod.id);
        if (existing) {
          existing.quantity = Math.min(avail, Number((existing.quantity + qty).toFixed(3)));
        } else {
          nextDraft.push({ product: prod, quantity: qty });
        }
      }

      setDraft(nextDraft);
      const summaryText = `Draft bill prepared with ${nextDraft.length} item(s).${notes.length ? ` Note: ${notes.join('; ')}` : ''}`;
      setVoiceMessage(summaryText);
      setSpeechSummary(summaryText);
    } catch {
      setVoiceMessage('AI billing service unavailable right now. Add products manually.');
    } finally {
      setVoiceParsing(false);
    }
  }

  async function handleConfirmBill() {
    if (!shop || draft.length === 0 || confirming) return;
    setConfirming(true);
    setError(null);
    try {
      const { data, error: rpcErr } = await supabase.rpc('counter_sale', {
        p_shop_id: shop.id,
        p_lines: draft.map((d) => ({ product_id: d.product.id, quantity: d.quantity })),
        p_payment_method: paymentMethod,
      });
      if (rpcErr) throw rpcErr;

      const res = data as { bill: Bill };
      const receiptItems: ReceiptLineInput[] = draft.map((d) => ({
        name: d.product.name,
        variant: d.product.variant,
        quantity: d.quantity,
        unit: d.product.unit,
        unit_price_paise: d.product.price_paise,
        line_total_paise: Math.round(d.product.price_paise * d.quantity),
      }));

      setLastBillResult({ bill: res.bill, items: receiptItems });
      setDraft([]);
      setVoiceText('');
      setVoiceMessage(null);
      await loadData();
    } catch (err) {
      setError(toFriendlyError(err));
    } finally {
      setConfirming(false);
    }
  }

  const filteredProducts = products.filter((p) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      p.name.toLowerCase().includes(q) ||
      (p.name_hi?.toLowerCase().includes(q) ?? false) ||
      p.variant.toLowerCase().includes(q)
    );
  });

  const subtotalPreview = draft.reduce((sum, l) => sum + Math.round(l.product.price_paise * l.quantity), 0);
  const taxPreview = shopSettings ? Math.round(subtotalPreview * (shopSettings.tax_percent / 100)) : 0;
  const totalPreview = subtotalPreview + taxPreview;

  if (loading) return <LoadingState label="Loading counter billing..." />;

  return (
    <div className="space-y-5">
      <div className="no-print">
        <h1 className="text-xl font-bold text-[#252D38]">Counter Billing</h1>
        <p className="text-sm text-[#4F5C6A]">
          Speak or pick items for walk-in customers. Stock deducts only when you confirm the bill.
        </p>
      </div>

      {error && <ErrorState message={error} onRetry={loadData} />}

      {/* Voice billing bar */}
      <Card className="no-print">
        <div className="flex items-center gap-2 mb-2">
          <Mic className="w-4 h-4 text-[#AD3B24]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#252D38]">Voice counter billing</h2>
        </div>
        <VoiceInputBar
          value={voiceText}
          onChange={setVoiceText}
          onSubmit={handleVoiceBill}
          placeholder='e.g. "5 Dettol, 2 kg chini, 5 kg atta"'
          submitLabel="Draft bill"
          loading={voiceParsing}
          autoFocusVoice={autoFocusVoice}
          speechReplyText={speechSummary}
        />
        {voiceMessage && (
          <div className="mt-2.5 rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
            {voiceMessage}
          </div>
        )}
      </Card>

      {lastBillResult && shop && (
        <Card className="border-[#A7F3D0] bg-[#ECFDF3]/40 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#065F46]">
                Bill #{lastBillResult.bill.bill_number} recorded — {formatInr(lastBillResult.bill.total_paise)}
              </h2>
              <p className="text-xs text-[#4F5C6A]">{formatDateTimeIst(lastBillResult.bill.created_at)}</p>
            </div>
            <div className="flex gap-2 no-print">
              <Button
                type="button"
                size="sm"
                onClick={() =>
                  downloadCounterReceiptPdf({
                    shop,
                    bill: lastBillResult.bill,
                    items: lastBillResult.items,
                  })
                }
              >
                <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
                Download PDF (A5)
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={() => window.print()}>
                <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                Print
              </Button>
            </div>
          </div>

          <div className="bg-white border border-[#C9D2DC] rounded-[8px] p-3 text-xs space-y-1">
            <div className="font-semibold text-[#252D38]">
              {shop.name} — Bill #{lastBillResult.bill.bill_number}
            </div>
            {lastBillResult.items.map((it, idx) => (
              <div key={idx} className="flex justify-between">
                <span>
                  {it.name} {it.variant ? `(${it.variant})` : ''} × {formatQty(it.quantity, it.unit)}
                </span>
                <span>{formatInr(it.line_total_paise)}</span>
              </div>
            ))}
            <div className="pt-1 border-t border-[#C9D2DC] flex justify-between font-bold text-[#252D38]">
              <span>Total</span>
              <span>{formatInr(lastBillResult.bill.total_paise)}</span>
            </div>
          </div>
        </Card>
      )}

      <div className="grid lg:grid-cols-2 gap-4 no-print">
        {/* Product search & add */}
        <Card className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#4F5C6A] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search products to add..."
              className="input-field w-full pl-9 pr-3 py-2 text-sm"
            />
          </div>

          <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
            {filteredProducts.map((p) => {
              const avail = availableOf(p);
              return (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-[8px] border border-[#C9D2DC]"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[#252D38] truncate">
                      {p.name} {p.variant ? `(${p.variant})` : ''}
                    </div>
                    <div className="text-xs text-[#4F5C6A]">
                      {formatInr(p.price_paise)} / {p.unit} • Available: <strong>{avail}</strong>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={avail <= 0}
                    onClick={() => addProductToDraft(p, 1)}
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    Add
                  </Button>
                </div>
              );
            })}
          </div>
        </Card>

        {/* Current bill draft */}
        <Card className="space-y-3 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#252D38]">Draft counter bill</h2>
              <Badge tone="neutral">Not recorded yet</Badge>
            </div>

            {draft.length === 0 ? (
              <p className="text-xs text-[#4F5C6A] py-8 text-center">
                Add products from the left or speak a bill list above.
              </p>
            ) : (
              <div className="divide-y divide-[#C9D2DC]">
                {draft.map((line) => {
                  const avail = availableOf(line.product);
                  return (
                    <div key={line.product.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#252D38]">
                          {line.product.name} {line.product.variant ? `(${line.product.variant})` : ''}
                        </div>
                        <div className="text-xs text-[#4F5C6A]">
                          {formatInr(line.product.price_paise)} • {avail} avail
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0.1}
                          max={avail}
                          step="any"
                          value={line.quantity}
                          onChange={(e) => updateDraftQty(line.product.id, Number(e.target.value))}
                          className="input-field w-16 px-2 py-1 text-xs text-center"
                        />
                        <span className="w-16 text-right text-xs font-semibold text-[#252D38]">
                          {formatInr(Math.round(line.product.price_paise * line.quantity))}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateDraftQty(line.product.id, 0)}
                          aria-label={`Remove ${line.product.name}`}
                          className="text-[#991B1B] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-[#C9D2DC] space-y-3">
            <div className="flex items-center gap-3 text-xs">
              <span className="font-medium text-[#252D38]">Payment:</span>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input
                  type="radio"
                  checked={paymentMethod === 'pay_at_shop'}
                  onChange={() => setPaymentMethod('pay_at_shop')}
                />
                Cash / UPI at counter
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer">
                <input
                  type="radio"
                  checked={paymentMethod === 'online_simulated'}
                  onChange={() => setPaymentMethod('online_simulated')}
                />
                Online (Demo)
              </label>
            </div>

            <div className="text-xs space-y-1">
              <div className="flex justify-between text-[#4F5C6A]">
                <span>Estimated subtotal</span>
                <span>{formatInr(subtotalPreview)}</span>
              </div>
              {taxPreview > 0 && (
                <div className="flex justify-between text-[#4F5C6A]">
                  <span>Estimated tax</span>
                  <span>{formatInr(taxPreview)}</span>
                </div>
              )}
              <div className="flex justify-between text-base font-bold text-[#252D38]">
                <span>Estimated total</span>
                <span>{formatInr(totalPreview)}</span>
              </div>
            </div>

            <Button
              type="button"
              size="lg"
              className="w-full"
              loading={confirming}
              disabled={draft.length === 0 || confirming}
              onClick={handleConfirmBill}
            >
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              Confirm & generate bill
            </Button>
          </div>
        </Card>
      </div>

      {/* Recent counter bills */}
      <Card className="space-y-2 no-print">
        <h2 className="text-sm font-semibold text-[#252D38]">Recent bills</h2>
        {recentBills.length === 0 ? (
          <p className="text-xs text-[#4F5C6A]">No bills generated yet.</p>
        ) : (
          <div className="divide-y divide-[#C9D2DC]">
            {recentBills.map((b) => (
              <div key={b.id} className="py-2 flex items-center justify-between text-xs">
                <div>
                  <span className="font-semibold text-[#252D38]">Bill #{b.bill_number}</span>
                  <span className="text-[#4F5C6A] ml-2">
                    ({b.source}) • {formatDateTimeIst(b.created_at)}
                  </span>
                </div>
                <span className="font-semibold text-[#252D38]">{formatInr(b.total_paise)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
