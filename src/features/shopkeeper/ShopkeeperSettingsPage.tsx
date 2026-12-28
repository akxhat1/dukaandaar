import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Plus, Save, ShieldCheck } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/features/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { QrCodeDisplay } from '@/components/ui/QrCodeDisplay';
import { ErrorState, LoadingState } from '@/components/ui/States';
import { formatDateTimeIst, formatInr, formatTimeIst } from '@/lib/money';
import { toFriendlyError } from '@/lib/errors';
import type { NoShowLedgerRow, PickupSlotAvailability, Profile } from '@/types/database';

interface LedgerWithCustomer extends NoShowLedgerRow {
  customer?: Pick<Profile, 'id' | 'full_name' | 'phone'>;
}

export function ShopkeeperSettingsPage() {
  const { shop, shopSettings, refreshAuthData } = useAuth();

  const [name, setName] = useState(shop?.name ?? '');
  const [description, setDescription] = useState(shop?.description ?? '');
  const [category, setCategory] = useState(shop?.category ?? 'Kirana');
  const [locality, setLocality] = useState(shop?.locality ?? '');
  const [address, setAddress] = useState(shop?.address ?? '');
  const [phone, setPhone] = useState(shop?.phone ?? '');
  const [openTime, setOpenTime] = useState(shop?.opening_hours?.open ?? '07:00');
  const [closeTime, setCloseTime] = useState(shop?.opening_hours?.close ?? '22:00');
  const [isActive, setIsActive] = useState(shop?.is_active ?? true);

  const [avgPrep, setAvgPrep] = useState(shopSettings?.avg_prep_minutes ?? 15);
  const [maxSlot, setMaxSlot] = useState(shopSettings?.max_orders_per_slot ?? 10);
  const [deadlineMins, setDeadlineMins] = useState(shopSettings?.pickup_deadline_minutes ?? 120);
  const [taxPercent, setTaxPercent] = useState(shopSettings?.tax_percent ?? 0);
  const [fineEnabled, setFineEnabled] = useState(shopSettings?.no_show_fine_enabled ?? false);
  const [fineThreshold, setFineThreshold] = useState(shopSettings?.no_show_threshold ?? 3);
  const [fineAmountRs, setFineAmountRs] = useState((shopSettings?.no_show_fine_amount_paise ?? 0) / 100);
  const [advanceDiscount, setAdvanceDiscount] = useState(shopSettings?.advance_discount_percent ?? 0);

  const [slots, setSlots] = useState<PickupSlotAvailability[]>([]);
  const [ledger, setLedger] = useState<LedgerWithCustomer[]>([]);
  const [newSlotTime, setNewSlotTime] = useState('');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadExtra = useCallback(async () => {
    if (!shop) return;
    setLoading(true);
    try {
      const [{ data: slotData }, { data: ledgerData }] = await Promise.all([
        supabase
          .from('pickup_slot_availability')
          .select('*')
          .eq('shop_id', shop.id)
          .order('starts_at', { ascending: true }),
        supabase
          .from('no_show_ledger')
          .select('*, customer:profiles(id, full_name, phone)')
          .eq('shop_id', shop.id)
          .order('created_at', { ascending: false })
          .limit(30),
      ]);
      setSlots((slotData as PickupSlotAvailability[]) ?? []);
      setLedger((ledgerData as LedgerWithCustomer[]) ?? []);
    } catch (err) {
      setError(toFriendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [shop]);

  useEffect(() => {
    loadExtra();
  }, [loadExtra]);

  async function handleSaveAll(e: FormEvent) {
    e.preventDefault();
    if (!shop) return;
    setSaving(true);
    setError(null);
    setNotice(null);

    try {
      const [{ error: sErr }, { error: stErr }] = await Promise.all([
        supabase
          .from('shops')
          .update({
            name: name.trim(),
            description: description.trim(),
            category: category.trim(),
            locality: locality.trim(),
            address: address.trim(),
            phone: phone.trim(),
            opening_hours: {
              open: openTime,
              close: closeTime,
              days: shop.opening_hours?.days ?? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
            },
            is_active: isActive,
          })
          .eq('id', shop.id),
        supabase
          .from('shop_settings')
          .update({
            avg_prep_minutes: Number(avgPrep),
            max_orders_per_slot: Number(maxSlot),
            pickup_deadline_minutes: Number(deadlineMins),
            tax_percent: Number(taxPercent),
            no_show_fine_enabled: fineEnabled,
            no_show_threshold: Number(fineThreshold),
            no_show_fine_amount_paise: Math.max(0, Math.round(Number(fineAmountRs) * 100)),
            advance_discount_percent: Number(advanceDiscount),
            updated_at: new Date().toISOString(),
          })
          .eq('shop_id', shop.id),
      ]);

      if (sErr) throw sErr;
      if (stErr) throw stErr;

      await refreshAuthData();
      setNotice('Shop profile and policies saved.');
      loadExtra();
    } catch (err) {
      setError(toFriendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleAddSlot() {
    if (!shop || !newSlotTime) return;
    setError(null);
    const { error: iErr } = await supabase.from('pickup_slots').insert({
      shop_id: shop.id,
      starts_at: new Date(newSlotTime).toISOString(),
      capacity: Number(maxSlot),
    });
    if (iErr) {
      setError(toFriendlyError(iErr));
      return;
    }
    setNewSlotTime('');
    setNotice('Pickup slot added.');
    loadExtra();
  }

  async function handleWaiveFine(customerId: string) {
    if (!shop) return;
    setError(null);
    const { error: rpcErr } = await supabase.rpc('waive_customer_fine', {
      p_shop_id: shop.id,
      p_customer_id: customerId,
    });
    if (rpcErr) {
      setError(toFriendlyError(rpcErr));
      return;
    }
    setNotice('Customer no-show fine waived.');
    loadExtra();
  }

  if (!shop) return null;

  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <h1 className="text-xl font-bold text-[#252D38]">Shop Settings</h1>
        <p className="text-sm text-[#4F5C6A]">
          Manage your shop profile, pickup slots, no-show policy, and advance payment discount.
        </p>
      </div>

      {error && <ErrorState message={error} onRetry={loadExtra} />}
      {notice && (
        <div className="rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF3] px-3 py-2 text-xs text-[#065F46]">
          {notice}
        </div>
      )}

      <div className="grid md:grid-cols-3 gap-4">
        <Card className="md:col-span-2">
          <form onSubmit={handleSaveAll} className="space-y-4">
            <h2 className="text-sm font-semibold text-[#252D38]">Profile & hours</h2>
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#252D38] mb-1">Shop name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="input-field w-full px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#252D38] mb-1">Category</label>
                <input
                  type="text"
                  required
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="input-field w-full px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#252D38] mb-1">Locality</label>
                <input
                  type="text"
                  required
                  value={locality}
                  onChange={(e) => setLocality(e.target.value)}
                  className="input-field w-full px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#252D38] mb-1">Phone</label>
                <input
                  type="text"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="input-field w-full px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#252D38] mb-1">Address</label>
              <input
                type="text"
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="input-field w-full px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#252D38] mb-1">Description</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="input-field w-full px-3 py-2 text-sm"
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-[#4F5C6A] mb-1">Opens</label>
                <input
                  type="time"
                  value={openTime}
                  onChange={(e) => setOpenTime(e.target.value)}
                  className="input-field w-full px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-[#4F5C6A] mb-1">Closes</label>
                <input
                  type="time"
                  value={closeTime}
                  onChange={(e) => setCloseTime(e.target.value)}
                  className="input-field w-full px-3 py-1.5 text-sm"
                />
              </div>
              <div className="flex items-end pb-1">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-[#252D38] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                  />
                  Shop active
                </label>
              </div>
            </div>

            <div className="pt-3 border-t border-[#C9D2DC] space-y-3">
              <h2 className="text-sm font-semibold text-[#252D38]">Order & pricing policies</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-[#4F5C6A] mb-1">Avg prep (min)</label>
                  <input
                    type="number"
                    min={1}
                    max={240}
                    value={avgPrep}
                    onChange={(e) => setAvgPrep(Number(e.target.value))}
                    className="input-field w-full px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#4F5C6A] mb-1">Max orders / slot</label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={maxSlot}
                    onChange={(e) => setMaxSlot(Number(e.target.value))}
                    className="input-field w-full px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#4F5C6A] mb-1">Pickup deadline (min)</label>
                  <input
                    type="number"
                    min={15}
                    max={1440}
                    value={deadlineMins}
                    onChange={(e) => setDeadlineMins(Number(e.target.value))}
                    className="input-field w-full px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#4F5C6A] mb-1">Tax (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step="0.5"
                    value={taxPercent}
                    onChange={(e) => setTaxPercent(Number(e.target.value))}
                    className="input-field w-full px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#4F5C6A] mb-1">Advance pay discount (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step="0.5"
                    value={advanceDiscount}
                    onChange={(e) => setAdvanceDiscount(Number(e.target.value))}
                    className="input-field w-full px-3 py-1.5 text-sm"
                  />
                </div>
              </div>

              <div className="rounded-[8px] border border-[#C9D2DC] p-3 space-y-2.5">
                <label className="flex items-center gap-2 text-xs font-semibold text-[#252D38] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={fineEnabled}
                    onChange={(e) => setFineEnabled(e.target.checked)}
                  />
                  Enable no-show fines for repeated missed pickups
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#4F5C6A] mb-1">Missed pickups threshold</label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      disabled={!fineEnabled}
                      value={fineThreshold}
                      onChange={(e) => setFineThreshold(Number(e.target.value))}
                      className="input-field w-full px-3 py-1.5 text-sm disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#4F5C6A] mb-1">Fine amount (Rs.)</label>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      disabled={!fineEnabled}
                      value={fineAmountRs}
                      onChange={(e) => setFineAmountRs(Number(e.target.value))}
                      className="input-field w-full px-3 py-1.5 text-sm disabled:opacity-50"
                    />
                  </div>
                </div>
              </div>
            </div>

            <Button type="submit" loading={saving}>
              <Save className="w-4 h-4" aria-hidden="true" />
              Save settings
            </Button>
          </form>
        </Card>

        <Card className="flex flex-col items-center justify-center">
          <h2 className="text-sm font-semibold text-[#252D38] mb-3">Storefront QR</h2>
          <QrCodeDisplay
            value={`${window.location.origin}/shop/${shop.slug}`}
            label={`/shop/${shop.slug}`}
            downloadName={`${shop.slug}-storefront-qr.png`}
          />
        </Card>
      </div>

      {/* Pickup slots */}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#252D38]">Pickup slots</h2>
          <div className="flex items-center gap-2">
            <input
              type="datetime-local"
              value={newSlotTime}
              onChange={(e) => setNewSlotTime(e.target.value)}
              className="input-field px-2.5 py-1.5 text-xs"
            />
            <Button type="button" variant="secondary" size="sm" disabled={!newSlotTime} onClick={handleAddSlot}>
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Add slot
            </Button>
          </div>
        </div>
        {loading ? (
          <LoadingState label="Loading slots..." />
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            {slots.map((s) => (
              <div key={s.id} className="p-2 rounded-[8px] border border-[#C9D2DC] flex justify-between">
                <span className="font-medium text-[#252D38]">{formatTimeIst(s.starts_at)}</span>
                <span className="text-[#4F5C6A]">
                  {s.booked_count}/{s.effective_capacity}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* No-show ledger */}
      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#252D38]">No-show ledger</h2>
          <Badge tone="neutral">
            Current fine: {fineEnabled ? formatInr(Math.round(fineAmountRs * 100)) : 'Disabled'}
          </Badge>
        </div>
        {ledger.length === 0 ? (
          <p className="text-xs text-[#4F5C6A]">No missed pickups recorded at your shop.</p>
        ) : (
          <div className="divide-y divide-[#C9D2DC] text-xs">
            {ledger.map((row) => (
              <div key={row.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-[#252D38]">
                    {row.customer?.full_name ?? row.customer_id.slice(0, 8)}
                  </span>
                  <span className="text-[#4F5C6A] ml-2">
                    Order #{row.order_id.slice(0, 8)} • {formatDateTimeIst(row.created_at)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {row.is_waived ? (
                    <Badge tone="success">Waived</Badge>
                  ) : row.settled_by_order_id ? (
                    <Badge tone="neutral">Settled</Badge>
                  ) : (
                    <>
                      <Badge tone="danger">Active</Badge>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => handleWaiveFine(row.customer_id)}
                      >
                        <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        Waive fine
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
