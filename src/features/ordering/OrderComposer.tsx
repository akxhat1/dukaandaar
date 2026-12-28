import { useState, type ChangeEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Camera, Check, Plus, ShoppingCart, Sparkles } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/features/auth/AuthContext';
import { useCart, type CartLine } from '@/features/cart/CartContext';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { VoiceInputBar } from './VoiceInputBar';
import { formatInr, formatQty } from '@/lib/money';
import { toFriendlyError } from '@/lib/errors';
import type { AIParseItem, AIParseResponse, InventoryAvailable, Product, Shop } from '@/types/database';

interface DraftLine {
  key: string;
  rawText: string;
  productId: string | null;
  candidateIds: string[];
  quantity: number;
  clarificationQuestion: string | null;
}

export function OrderComposer({
  shop,
  products,
  availMap,
  autoFocusVoice = false,
}: {
  shop: Shop;
  products: Product[];
  availMap: Record<string, InventoryAvailable>;
  autoFocusVoice?: boolean;
}) {
  const { user } = useAuth();
  const { setDraftCart } = useCart();
  const navigate = useNavigate();

  const [inputText, setInputText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [draftLines, setDraftLines] = useState<DraftLine[]>([]);
  const [ambiguities, setAmbiguities] = useState<string[]>([]);
  const [showManualPicker, setShowManualPicker] = useState(false);
  const [manualProductId, setManualProductId] = useState<string>('');
  const [manualQty, setManualQty] = useState<string>('1');
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [speechSummary, setSpeechSummary] = useState<string | null>(null);

  const productById = new Map(products.map((p) => [p.id, p]));

  async function resolvePreviousOrderAtShop() {
    if (!user) return;
    setParsing(true);
    setParseError(null);
    setStatusNote(null);
    try {
      const { data: lastOrder, error: oErr } = await supabase
        .from('orders')
        .select('id')
        .eq('customer_id', user.id)
        .eq('shop_id', shop.id)
        .eq('status', 'picked_up')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (oErr) throw oErr;
      if (!lastOrder) {
        setParseError('No completed previous order found at this shop.');
        return;
      }

      const { data: items, error: iErr } = await supabase
        .from('order_items')
        .select('product_id, quantity')
        .eq('order_id', lastOrder.id);

      if (iErr) throw iErr;

      const resolved: DraftLine[] = (items ?? []).map((it, idx) => ({
        key: `reorder-${idx}`,
        rawText: 'Previous order item',
        productId: it.product_id,
        candidateIds: [],
        quantity: Number(it.quantity),
        clarificationQuestion: null,
      }));
      setDraftLines(resolved);
      const msg = `Loaded ${resolved.length} item(s) from your most recent completed order at ${shop.name}. Review stock below.`;
      setStatusNote(msg);
      setSpeechSummary(msg);
    } catch (err) {
      setParseError(toFriendlyError(err));
    } finally {
      setParsing(false);
    }
  }

  function applyAiResponse(res: AIParseResponse) {
    if (res.reorder_requested) {
      void resolvePreviousOrderAtShop();
      return;
    }

    if (res.intent === 'unknown' || res.items.length === 0) {
      setParseError(
        res.fallback_reason === 'gemini_unavailable'
          ? 'AI parser is currently unavailable (missing or unreachable Gemini service). Use the manual product picker below.'
          : res.ambiguities[0] ?? 'Could not match items automatically. Use the manual product picker below.'
      );
      setShowManualPicker(true);
      setDraftLines([]);
      setAmbiguities(res.ambiguities ?? []);
      return;
    }

    const lines: DraftLine[] = res.items.map((item: AIParseItem, idx: number) => ({
      key: `ai-${idx}-${Date.now()}`,
      rawText: item.raw_text,
      productId: item.matched_product_id,
      candidateIds: item.candidate_product_ids ?? [],
      quantity: item.quantity && item.quantity > 0 ? item.quantity : 1,
      clarificationQuestion: item.clarification_question,
    }));

    setDraftLines(lines);
    setAmbiguities(res.ambiguities ?? []);
    const matchedCount = lines.filter((l) => l.productId).length;
    const summary = `Draft ready with ${matchedCount} matched item(s). Review prices and available stock before moving to cart.`;
    setStatusNote(summary);
    setSpeechSummary(summary);
  }

  async function handleParseText(text: string) {
    setParsing(true);
    setParseError(null);
    setStatusNote(null);
    setAmbiguities([]);

    try {
      const productSummary = products.map((p) => ({
        id: p.id,
        name: p.name,
        name_hi: p.name_hi,
        variant: p.variant,
        unit: p.unit,
      }));

      const { data, error } = await supabase.functions.invoke<AIParseResponse>('parse-order', {
        body: {
          text,
          shop_id: shop.id,
          mode: 'order',
          products: productSummary,
        },
      });

      if (error || !data) {
        setParseError(
          'AI order parsing service is unavailable right now. Use the manual product picker below.'
        );
        setShowManualPicker(true);
        return;
      }

      applyAiResponse(data);
    } catch {
      setParseError(
        'AI order parsing service is unavailable right now. Use the manual product picker below.'
      );
      setShowManualPicker(true);
    } finally {
      setParsing(false);
    }
  }

  async function handleImageUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setParseError('Please choose a list photo smaller than 4 MB.');
      return;
    }

    setParsing(true);
    setParseError(null);
    setStatusNote(null);

    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result ?? '');
          const comma = result.indexOf(',');
          resolve(comma >= 0 ? result.slice(comma + 1) : result);
        };
        reader.onerror = () => reject(new Error('Could not read file'));
        reader.readAsDataURL(file);
      });

      const productSummary = products.map((p) => ({
        id: p.id,
        name: p.name,
        name_hi: p.name_hi,
        variant: p.variant,
        unit: p.unit,
      }));

      const { data, error } = await supabase.functions.invoke<AIParseResponse>('parse-image', {
        body: {
          image_base64: base64,
          mime_type: file.type || 'image/jpeg',
          shop_id: shop.id,
          products: productSummary,
        },
      });

      if (error || !data) {
        setParseError('Handwritten list reader is unavailable right now. Use manual selection below.');
        setShowManualPicker(true);
        return;
      }

      applyAiResponse(data);
    } catch (err) {
      setParseError(toFriendlyError(err));
      setShowManualPicker(true);
    } finally {
      setParsing(false);
    }
  }

  function updateLine(key: string, patch: Partial<DraftLine>) {
    setDraftLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function removeLine(key: string) {
    setDraftLines((prev) => prev.filter((l) => l.key !== key));
  }

  function handleAddManualLine() {
    const prod = productById.get(manualProductId);
    const qty = Number(manualQty);
    if (!prod || !Number.isFinite(qty) || qty <= 0) return;

    setDraftLines((prev) => {
      const existing = prev.find((l) => l.productId === prod.id);
      if (existing) {
        return prev.map((l) =>
          l.productId === prod.id ? { ...l, quantity: Number((l.quantity + qty).toFixed(3)) } : l
        );
      }
      return [
        ...prev,
        {
          key: `manual-${Date.now()}`,
          rawText: prod.name,
          productId: prod.id,
          candidateIds: [],
          quantity: qty,
          clarificationQuestion: null,
        },
      ];
    });
    setManualProductId('');
    setManualQty('1');
  }

  function moveDraftToCart() {
    const validLines: CartLine[] = [];
    for (const line of draftLines) {
      if (!line.productId) continue;
      const prod = productById.get(line.productId);
      if (!prod) continue;
      const avail = availMap[prod.id]?.available_qty ?? 0;
      if (avail <= 0) continue;
      const safeQty = Math.min(line.quantity, avail);
      if (safeQty > 0) {
        validLines.push({ product: prod, quantity: safeQty });
      }
    }

    if (validLines.length === 0) {
      setParseError('Select at least one in-stock product before opening checkout.');
      return;
    }

    setDraftCart(shop, validLines);
    navigate('/cart');
  }

  // Compute preview estimate (explicitly labelled "estimated until confirmed")
  const estimatedSubtotalPaise = draftLines.reduce((sum, l) => {
    if (!l.productId) return sum;
    const prod = productById.get(l.productId);
    const avail = availMap[l.productId]?.available_qty ?? 0;
    if (!prod || avail <= 0) return sum;
    return sum + Math.round(prod.price_paise * Math.min(l.quantity, avail));
  }, 0);

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h2 className="text-base font-semibold text-[#252D38] flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#AD3B24]" aria-hidden="true" />
            Order by voice, text, or list photo
          </h2>
          <p className="text-xs text-[#4F5C6A]">
            Say or type items in English, Hindi, or Hinglish (e.g. &ldquo;5 kilo atta aur 2 litre tel&rdquo; or &ldquo;pichli baar wala order&rdquo;).
          </p>
        </div>

        <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border border-[#C9D2DC] bg-white text-xs font-medium text-[#252D38] hover:bg-[#F0F3F6] cursor-pointer">
          <Camera className="w-3.5 h-3.5 text-[#AD3B24]" aria-hidden="true" />
          Upload list photo
          <input type="file" accept="image/*" onChange={handleImageUpload} className="sr-only" />
        </label>
      </div>

      <VoiceInputBar
        value={inputText}
        onChange={setInputText}
        onSubmit={handleParseText}
        placeholder='e.g. "5 kilo atta aur 2 litre tel" or "1 kg chini, 2 packet biscuit"'
        submitLabel="Draft cart"
        loading={parsing}
        autoFocusVoice={autoFocusVoice}
        speechReplyText={speechSummary}
      />

      {parseError && (
        <div className="mt-3 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="flex-1">
            <p>{parseError}</p>
            <button
              type="button"
              onClick={() => setShowManualPicker(true)}
              className="mt-1 font-semibold underline cursor-pointer"
            >
              Open manual product picker
            </button>
          </div>
        </div>
      )}

      {statusNote && (
        <div className="mt-3 rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF3] px-3 py-2 text-xs text-[#065F46]">
          {statusNote}
        </div>
      )}

      {ambiguities.length > 0 && (
        <div className="mt-3 rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
          {ambiguities.join(' ')}
        </div>
      )}

      {draftLines.length > 0 && (
        <div className="mt-4 pt-4 border-t border-[#C9D2DC] space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#252D38]">AI Draft Cart</h3>
            <Badge tone="neutral">Estimated until confirmed</Badge>
          </div>

          <div className="space-y-2.5">
            {draftLines.map((line) => {
              const prod = line.productId ? productById.get(line.productId) : undefined;
              const avail = prod ? availMap[prod.id]?.available_qty ?? 0 : 0;
              const isUnavailable = Boolean(prod && avail <= 0);
              const exceedsStock = Boolean(prod && avail > 0 && line.quantity > avail);

              // Suggest in-stock alternatives if unavailable or unmatched
              const alternatives = products.filter(
                (p) =>
                  p.id !== prod?.id &&
                  (availMap[p.id]?.available_qty ?? 0) > 0 &&
                  (prod ? p.category_id === prod.category_id || p.name === prod.name : true)
              );

              return (
                <div key={line.key} className="rounded-[10px] border border-[#C9D2DC] bg-[#F0F3F6]/60 p-3 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-xs text-[#4F5C6A]">Heard/typed: &ldquo;{line.rawText}&rdquo;</p>
                      {prod ? (
                        <p className="text-sm font-semibold text-[#252D38]">
                          {prod.name} {prod.variant ? `(${prod.variant})` : ''} — {formatInr(prod.price_paise)} / {prod.unit}
                        </p>
                      ) : (
                        <p className="text-sm font-semibold text-[#92400E]">
                          {line.clarificationQuestion ?? 'Choose matching product'}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {prod && (
                        <input
                          type="number"
                          min={0.1}
                          max={999}
                          step="any"
                          aria-label={`Quantity for ${prod.name}`}
                          value={line.quantity}
                          onChange={(e) => updateLine(line.key, { quantity: Number(e.target.value) })}
                          className="input-field w-20 px-2 py-1 text-xs"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => removeLine(line.key)}
                        className="text-xs text-[#991B1B] hover:underline cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  </div>

                  {/* Candidate choices for ambiguous items */}
                  {!prod && line.candidateIds.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {line.candidateIds.map((cid) => {
                        const cand = productById.get(cid);
                        if (!cand) return null;
                        const cAvail = availMap[cid]?.available_qty ?? 0;
                        return (
                          <button
                            key={cid}
                            type="button"
                            onClick={() => updateLine(line.key, { productId: cid })}
                            className="px-2.5 py-1 rounded-[6px] border border-[#AD3B24] bg-white text-xs font-medium text-[#252D38] hover:bg-[#FCE5DE] cursor-pointer"
                          >
                            {cand.name} ({cand.variant}) • {formatInr(cand.price_paise)} • {formatQty(cAvail, cand.unit)} left
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Unmatched fallback picker */}
                  {!prod && line.candidateIds.length === 0 && (
                    <select
                      value=""
                      onChange={(e) => updateLine(line.key, { productId: e.target.value || null })}
                      className="input-field w-full px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Select matching product manually...</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} {p.variant ? `(${p.variant})` : ''} — {formatInr(p.price_paise)} ({formatQty(availMap[p.id]?.available_qty ?? 0, p.unit)} avail)
                        </option>
                      ))}
                    </select>
                  )}

                  {prod && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className={isUnavailable ? 'text-[#991B1B] font-medium' : 'text-[#4F5C6A]'}>
                        {isUnavailable
                          ? 'Currently out of stock'
                          : `Available: ${formatQty(avail, prod.unit)} • Line estimate: ${formatInr(
                              Math.round(prod.price_paise * Math.min(line.quantity, avail))
                            )}`}
                      </span>
                      {exceedsStock && (
                        <button
                          type="button"
                          onClick={() => updateLine(line.key, { quantity: avail })}
                          className="font-medium text-[#AD3B24] hover:underline cursor-pointer"
                        >
                          Adjust to max available ({avail})
                        </button>
                      )}
                    </div>
                  )}

                  {isUnavailable && alternatives.length > 0 && (
                    <div className="pt-1 space-y-1">
                      <p className="text-[11px] font-medium text-[#4F5C6A]">Alternatives in stock:</p>
                      <div className="flex flex-wrap gap-1.5">
                        {alternatives.slice(0, 3).map((alt) => (
                          <button
                            key={alt.id}
                            type="button"
                            onClick={() => updateLine(line.key, { productId: alt.id, quantity: 1 })}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-[6px] border border-[#C9D2DC] bg-white text-xs text-[#252D38] hover:border-[#AD3B24] cursor-pointer"
                          >
                            <Check className="w-3 h-3 text-[#AD3B24]" />
                            Use this: {alt.name} ({alt.variant}) • {formatInr(alt.price_paise)}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div>
              <div className="text-sm font-semibold text-[#252D38]">
                Estimated subtotal: {formatInr(estimatedSubtotalPaise)}
              </div>
              <div className="text-[11px] text-[#4F5C6A]">
                Final total and stock reservation are computed by the database at checkout.
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => setShowManualPicker((v) => !v)}>
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Add item
              </Button>
              <Button type="button" size="sm" onClick={moveDraftToCart}>
                <ShoppingCart className="w-3.5 h-3.5" aria-hidden="true" />
                Continue to checkout
              </Button>
            </div>
          </div>
        </div>
      )}

      {(showManualPicker || draftLines.length === 0) && (
        <div className="mt-3 pt-3 border-t border-[#C9D2DC] flex flex-wrap items-center gap-2">
          <select
            aria-label="Pick product manually"
            value={manualProductId}
            onChange={(e) => setManualProductId(e.target.value)}
            className="input-field flex-1 min-w-[200px] px-2.5 py-1.5 text-xs"
          >
            <option value="">Manual picker: choose a product...</option>
            {products
              .filter((p) => (availMap[p.id]?.available_qty ?? 0) > 0)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.variant ? `(${p.variant})` : ''} — {formatInr(p.price_paise)} ({formatQty(availMap[p.id]?.available_qty ?? 0, p.unit)} avail)
                </option>
              ))}
          </select>
          <input
            type="number"
            min={0.1}
            max={999}
            step="any"
            aria-label="Manual quantity"
            value={manualQty}
            onChange={(e) => setManualQty(e.target.value)}
            className="input-field w-20 px-2.5 py-1.5 text-xs"
          />
          <Button type="button" variant="secondary" size="sm" disabled={!manualProductId} onClick={handleAddManualLine}>
            Add to draft
          </Button>
        </div>
      )}
    </Card>
  );
}
