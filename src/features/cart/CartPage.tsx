import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Clock, CreditCard, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useCart } from './CartContext';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/States';
import { formatInr, formatQty, formatTimeIst } from '@/lib/money';
import { toFriendlyError } from '@/lib/errors';
import type {
  InventoryAvailable,
  PaymentMethod,
  PickupSlotAvailability,
  Product,
  ShopSettings,
} from '@/types/database';

interface FineStatus {
  unwaived_count: number;
  fine_applies: boolean;
  fine_amount_paise: number;
  threshold: number;
}

export function CartPage() {
  const { cart, updateQty, removeItem, clearCart } = useCart();
  const navigate = useNavigate();

  const [slots, setSlots] = useState<PickupSlotAvailability[]>([]);
  const [settings, setSettings] = useState<ShopSettings | null>(null);
  const [freshProducts, setFreshProducts] = useState<Record<string, Product>>({});
  const [availMap, setAvailMap] = useState<Record<string, InventoryAvailable>>({});
  const [fineStatus, setFineStatus] = useState<FineStatus | null>(null);

  const [selectedSlotId, setSelectedSlotId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pay_at_shop');
  const [acceptFine, setAcceptFine] = useState(false);
  const [priceOrStockChangedMsg, setPriceOrStockChangedMsg] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const [loading, setLoading] = useState(true);
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadCheckoutState = useCallback(async () => {
    if (!cart.shopId || cart.lines.length === 0) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const productIds = cart.lines.map((l) => l.product.id);
      const [
        { data: slotData, error: slErr },
        { data: setData, error: stErr },
        { data: prodData, error: pErr },
        { data: invData, error: iErr },
        { data: fineData, error: fErr },
      ] = await Promise.all([
        supabase
          .from('pickup_slot_availability')
          .select('*')
          .eq('shop_id', cart.shopId)
          .gt('remaining_capacity', 0)
          .gte('starts_at', new Date(Date.now() - 30 * 60 * 1000).toISOString())
          .order('starts_at', { ascending: true }),
        supabase.from('shop_settings').select('*').eq('shop_id', cart.shopId).maybeSingle(),
        supabase.from('products').select('*').in('id', productIds),
        supabase.from('inventory_available').select('*').in('product_id', productIds),
        supabase.rpc('get_customer_fine_status', { p_shop_id: cart.shopId }),
      ]);

      if (slErr) throw slErr;
      if (stErr) throw stErr;
      if (pErr) throw pErr;
      if (iErr) throw iErr;
      if (fErr) throw fErr;

      const slotList = (slotData as PickupSlotAvailability[]) ?? [];
      setSlots(slotList);
      if (slotList.length > 0 && !slotList.some((s) => s.id === selectedSlotId)) {
        setSelectedSlotId(slotList[0].id);
      }

      setSettings((setData as ShopSettings | null) ?? null);
      setFineStatus((fineData as FineStatus | null) ?? null);

      const pMap: Record<string, Product> = {};
      for (const p of (prodData as Product[]) ?? []) pMap[p.id] = p;
      setFreshProducts(pMap);

      const aMap: Record<string, InventoryAvailable> = {};
      for (const a of (invData as InventoryAvailable[]) ?? []) aMap[a.product_id] = a;
      setAvailMap(aMap);

      // Detect price or stock changes since item was added to cart
      const changes: string[] = [];
      for (const line of cart.lines) {
        const latest = pMap[line.product.id];
        const avail = aMap[line.product.id]?.available_qty ?? 0;
        if (latest && latest.price_paise !== line.product.price_paise) {
          changes.push(`${latest.name} price updated to ${formatInr(latest.price_paise)}`);
        }
        if (line.quantity > avail) {
          changes.push(`${line.product.name} only has ${formatQty(avail, line.product.unit)} available`);
        }
      }
      setPriceOrStockChangedMsg(changes.length > 0 ? changes.join('; ') : null);
    } catch (err) {
      setError(toFriendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [cart.shopId, cart.lines, selectedSlotId]);

  useEffect(() => {
    loadCheckoutState();
  }, [loadCheckoutState]);

  if (!cart.shopId || cart.lines.length === 0) {
    return (
      <EmptyState
        title="Your cart is empty"
        description="Browse a local shop and add products or speak your list to build an order."
        action={
          <Link to="/shops">
            <Button size="sm">Discover shops</Button>
          </Link>
        }
      />
    );
  }

  // Server-checked preview values
  const subtotalPaise = cart.lines.reduce((sum, line) => {
    const prod = freshProducts[line.product.id] ?? line.product;
    return sum + Math.round(prod.price_paise * line.quantity);
  }, 0);
  const taxPaise = settings ? Math.round(subtotalPaise * (settings.tax_percent / 100)) : 0;
  const discountPaise =
    settings && paymentMethod === 'online_simulated' && settings.advance_discount_percent > 0
      ? Math.round(subtotalPaise * (settings.advance_discount_percent / 100))
      : 0;
  const finePaise = fineStatus?.fine_applies ? fineStatus.fine_amount_paise : 0;
  const totalPreviewPaise = Math.max(0, subtotalPaise + taxPaise + finePaise - discountPaise);

  const hasStockShortage = cart.lines.some((line) => {
    const avail = availMap[line.product.id]?.available_qty ?? 0;
    return line.quantity > avail || avail <= 0;
  });

  const needsFineConsent = Boolean(fineStatus?.fine_applies && !acceptFine);

  async function handleConfirmOrder() {
    if (placing || !cart.shopId || !selectedSlotId) return;
    setPlacing(true);
    setError(null);

    try {
      const payloadLines = cart.lines.map((l) => ({
        product_id: l.product.id,
        quantity: l.quantity,
      }));

      const { data, error: rpcErr } = await supabase.rpc('place_order', {
        p_shop_id: cart.shopId,
        p_lines: payloadLines,
        p_pickup_slot_id: selectedSlotId,
        p_payment_method: paymentMethod,
        p_idempotency_key: idempotencyKey,
        p_accept_fine: acceptFine,
      });

      if (rpcErr) throw rpcErr;

      const res = data as {
        order: { id: string };
        pickup_token?: string;
        pickup_pin?: string;
      };

      if (res.pickup_token || res.pickup_pin) {
        sessionStorage.setItem(
          `dukaandaar_pickup_${res.order.id}`,
          JSON.stringify({
            token: res.pickup_token ?? '',
            pin: res.pickup_pin ?? '',
          })
        );
      }

      clearCart();
      setIdempotencyKey(crypto.randomUUID());
      navigate(`/orders/${res.order.id}`, { replace: true });
    } catch (err) {
      setError(toFriendlyError(err));
      await loadCheckoutState();
    } finally {
      setPlacing(false);
    }
  }

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-[#252D38]">Cart & Checkout</h1>
          <p className="text-sm text-[#4F5C6A]">
            Ordering from{' '}
            <Link to={`/shop/${cart.shopSlug}`} className="font-semibold text-[#AD3B24] hover:underline">
              {cart.shopName}
            </Link>
          </p>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={clearCart}>
          <Trash2 className="w-4 h-4" aria-hidden="true" />
          Clear cart
        </Button>
      </div>

      {loading && <LoadingState label="Checking live prices, stock, and pickup slots..." />}
      {error && <ErrorState message={error} onRetry={loadCheckoutState} />}

      {priceOrStockChangedMsg && (
        <div className="rounded-[10px] border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#92400E] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <strong>Updated from server:</strong> {priceOrStockChangedMsg}. Review quantities below before confirming.
          </div>
        </div>
      )}

      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#252D38]">Items</h2>
          <Badge tone="neutral">Estimated until confirmed</Badge>
        </div>

        <div className="divide-y divide-[#C9D2DC]">
          {cart.lines.map((line) => {
            const prod = freshProducts[line.product.id] ?? line.product;
            const avail = availMap[line.product.id]?.available_qty ?? 0;
            const lineTotal = Math.round(prod.price_paise * line.quantity);
            const shortage = line.quantity > avail;

            return (
              <div key={line.product.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#252D38]">
                    {prod.name} {prod.variant ? `(${prod.variant})` : ''}
                  </div>
                  <div className="text-xs text-[#4F5C6A]">
                    {formatInr(prod.price_paise)} / {prod.unit} •{' '}
                    <span className={shortage ? 'text-[#991B1B] font-semibold' : ''}>
                      {formatQty(avail, prod.unit)} available
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => updateQty(line.product.id, Math.max(0, Number((line.quantity - 1).toFixed(3))))}
                    >
                      -
                    </Button>
                    <input
                      type="number"
                      min={0.1}
                      max={999}
                      step="any"
                      aria-label={`Quantity for ${prod.name}`}
                      value={line.quantity}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val) && val > 0) updateQty(line.product.id, val);
                      }}
                      className="input-field w-16 px-2 py-1 text-xs text-center"
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => updateQty(line.product.id, Number((line.quantity + 1).toFixed(3)))}
                    >
                      +
                    </Button>
                  </div>

                  <div className="w-20 text-right text-sm font-semibold text-[#252D38]">
                    {formatInr(lineTotal)}
                  </div>

                  <button
                    type="button"
                    onClick={() => removeItem(line.product.id)}
                    aria-label={`Remove ${prod.name}`}
                    className="text-xs text-[#991B1B] hover:underline cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <div className="grid sm:grid-cols-2 gap-4">
        <Card className="space-y-3">
          <h2 className="text-sm font-semibold text-[#252D38] flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#AD3B24]" aria-hidden="true" />
            Pickup slot
          </h2>
          {slots.length === 0 ? (
            <p className="text-xs text-[#991B1B]">No pickup slots with capacity remaining today.</p>
          ) : (
            <div className="space-y-1.5 max-h-52 overflow-y-auto">
              {slots.map((slot) => (
                <label
                  key={slot.id}
                  className={`flex items-center justify-between px-3 py-2 rounded-[8px] border text-xs cursor-pointer ${
                    selectedSlotId === slot.id
                      ? 'border-[#AD3B24] bg-[#FCE5DE]'
                      : 'border-[#C9D2DC] bg-white'
                  }`}
                >
                  <span className="flex items-center gap-2 font-medium text-[#252D38]">
                    <input
                      type="radio"
                      name="pickup-slot"
                      value={slot.id}
                      checked={selectedSlotId === slot.id}
                      onChange={() => setSelectedSlotId(slot.id)}
                    />
                    {formatTimeIst(slot.starts_at)}
                  </span>
                  <span className="text-[#4F5C6A]">{slot.remaining_capacity} left</span>
                </label>
              ))}
            </div>
          )}
        </Card>

        <Card className="space-y-3">
          <h2 className="text-sm font-semibold text-[#252D38] flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-[#AD3B24]" aria-hidden="true" />
            Payment method
          </h2>

          <div className="space-y-2">
            <label
              className={`flex items-start gap-2.5 p-3 rounded-[8px] border text-xs cursor-pointer ${
                paymentMethod === 'pay_at_shop'
                  ? 'border-[#AD3B24] bg-[#FCE5DE]'
                  : 'border-[#C9D2DC] bg-white'
              }`}
            >
              <input
                type="radio"
                name="pay-method"
                checked={paymentMethod === 'pay_at_shop'}
                onChange={() => setPaymentMethod('pay_at_shop')}
                className="mt-0.5"
              />
              <div>
                <div className="font-semibold text-[#252D38]">Pay at shop</div>
                <div className="text-[#4F5C6A]">Pay cash or UPI directly at the counter on pickup.</div>
              </div>
            </label>

            <label
              className={`flex items-start gap-2.5 p-3 rounded-[8px] border text-xs cursor-pointer ${
                paymentMethod === 'online_simulated'
                  ? 'border-[#AD3B24] bg-[#FCE5DE]'
                  : 'border-[#C9D2DC] bg-white'
              }`}
            >
              <input
                type="radio"
                name="pay-method"
                checked={paymentMethod === 'online_simulated'}
                onChange={() => setPaymentMethod('online_simulated')}
                className="mt-0.5"
              />
              <div>
                <div className="font-semibold text-[#252D38] flex items-center gap-1.5">
                  Online payment <Badge tone="warning">DEMO</Badge>
                </div>
                <div className="text-[#4F5C6A]">
                  Simulated demo checkout (no real money).
                  {settings && settings.advance_discount_percent > 0
                    ? ` Includes ${settings.advance_discount_percent}% advance discount.`
                    : ''}
                </div>
              </div>
            </label>
          </div>
        </Card>
      </div>

      <Card className="space-y-2.5">
        <div className="flex items-center justify-between text-sm">
          <span className="text-[#4F5C6A]">Estimated subtotal</span>
          <span className="font-medium text-[#252D38]">{formatInr(subtotalPaise)}</span>
        </div>
        {taxPaise > 0 && (
          <div className="flex items-center justify-between text-sm">
            <span className="text-[#4F5C6A]">Tax ({settings?.tax_percent}%)</span>
            <span className="font-medium text-[#252D38]">{formatInr(taxPaise)}</span>
          </div>
        )}
        {discountPaise > 0 && (
          <div className="flex items-center justify-between text-sm text-[#065F46]">
            <span>Advance payment discount ({settings?.advance_discount_percent}%)</span>
            <span>-{formatInr(discountPaise)}</span>
          </div>
        )}
        {fineStatus?.fine_applies && (
          <div className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] p-3 space-y-2">
            <div className="flex items-center justify-between text-sm font-semibold text-[#991B1B]">
              <span>No-show fine ({fineStatus.unwaived_count} missed pickups)</span>
              <span>{formatInr(finePaise)}</span>
            </div>
            <label className="flex items-center gap-2 text-xs text-[#252D38] cursor-pointer">
              <input
                type="checkbox"
                checked={acceptFine}
                onChange={(e) => setAcceptFine(e.target.checked)}
              />
              I understand this fine will apply
            </label>
          </div>
        )}

        <div className="pt-2 border-t border-[#C9D2DC] flex items-center justify-between">
          <div>
            <div className="text-base font-bold text-[#252D38]">
              Estimated total: {formatInr(totalPreviewPaise)}
            </div>
            <div className="text-[11px] text-[#4F5C6A]">
              Exact total is calculated and locked by the database when confirmed.
            </div>
          </div>

          <Button
            type="button"
            size="lg"
            loading={placing}
            disabled={placing || loading || !selectedSlotId || hasStockShortage || needsFineConsent}
            onClick={handleConfirmOrder}
          >
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            Confirm order
          </Button>
        </div>
      </Card>
    </div>
  );
}
