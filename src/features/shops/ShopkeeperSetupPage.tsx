import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Store } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/features/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { toFriendlyError } from '@/lib/errors';

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const ALL_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function ShopkeeperSetupPage() {
  const { shop, refreshAuthData } = useAuth();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [category, setCategory] = useState('Kirana');
  const [locality, setLocality] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [description, setDescription] = useState('');
  const [openTime, setOpenTime] = useState('07:00');
  const [closeTime, setCloseTime] = useState('22:00');
  const [days, setDays] = useState<string[]>(ALL_DAYS);
  const [avgPrep, setAvgPrep] = useState(15);
  const [maxPerSlot, setMaxPerSlot] = useState(10);
  const [deadlineMins, setDeadlineMins] = useState(120);
  const [taxPercent, setTaxPercent] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (shop) {
    return <Navigate to="/shopkeeper" replace />;
  }

  function toggleDay(day: string) {
    setDays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const finalSlug = slugify(slug || name);
    if (name.trim().length < 2 || !finalSlug) {
      setError('Enter a valid shop name.');
      return;
    }
    if (locality.trim().length < 2 || address.trim().length < 4 || phone.trim().length < 6) {
      setError('Please complete locality, full address, and contact phone.');
      return;
    }

    setSubmitting(true);
    const { error: rpcError } = await supabase.rpc('create_shop_with_setup', {
      p_name: name.trim(),
      p_slug: finalSlug,
      p_description: description.trim(),
      p_category: category.trim(),
      p_locality: locality.trim(),
      p_address: address.trim(),
      p_phone: phone.trim(),
      p_opening_hours: { open: openTime, close: closeTime, days },
      p_avg_prep_minutes: Number(avgPrep),
      p_max_orders_per_slot: Number(maxPerSlot),
      p_pickup_deadline_minutes: Number(deadlineMins),
      p_tax_percent: Number(taxPercent),
      p_no_show_fine_enabled: false,
      p_no_show_threshold: 3,
      p_no_show_fine_amount_paise: 0,
      p_advance_discount_percent: 0,
    });
    setSubmitting(false);

    if (rpcError) {
      setError(toFriendlyError(rpcError));
      return;
    }

    await refreshAuthData();
    navigate('/shopkeeper', { replace: true });
  }

  return (
    <main className="min-h-screen bg-[#F0F3F6] py-8 px-4">
      <div className="max-w-2xl mx-auto space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-[10px] bg-[#AD3B24] text-white flex items-center justify-center">
            <Store className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-[#252D38]">Set up your shop</h1>
            <p className="text-sm text-[#4F5C6A]">
              Create your storefront, pickup slots, and store timings.
            </p>
          </div>
        </div>

        <Card padding="lg">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="shop-name" className="block text-xs font-medium text-[#252D38] mb-1">
                  Shop name
                </label>
                <input
                  id="shop-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (!slugEdited) setSlug(slugify(e.target.value));
                  }}
                  placeholder="e.g. Sharma Kirana Store"
                  className="input-field w-full px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label htmlFor="shop-slug" className="block text-xs font-medium text-[#252D38] mb-1">
                  Store URL slug
                </label>
                <input
                  id="shop-slug"
                  type="text"
                  required
                  value={slug}
                  onChange={(e) => {
                    setSlugEdited(true);
                    setSlug(slugify(e.target.value));
                  }}
                  placeholder="sharma-kirana-store"
                  className="input-field w-full px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label htmlFor="shop-category" className="block text-xs font-medium text-[#252D38] mb-1">
                  Category
                </label>
                <select
                  id="shop-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="input-field w-full px-3 py-2 text-sm"
                >
                  <option value="Kirana">Kirana</option>
                  <option value="Dairy">Dairy</option>
                  <option value="Grocer">Grocer</option>
                  <option value="Bakery">Bakery</option>
                  <option value="Pharmacy">Pharmacy</option>
                </select>
              </div>

              <div>
                <label htmlFor="shop-locality" className="block text-xs font-medium text-[#252D38] mb-1">
                  Locality / Neighbourhood
                </label>
                <input
                  id="shop-locality"
                  type="text"
                  required
                  value={locality}
                  onChange={(e) => setLocality(e.target.value)}
                  placeholder="e.g. Indiranagar"
                  className="input-field w-full px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div>
              <label htmlFor="shop-address" className="block text-xs font-medium text-[#252D38] mb-1">
                Full address
              </label>
              <input
                id="shop-address"
                type="text"
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Shop no., street, landmark, city"
                className="input-field w-full px-3 py-2 text-sm"
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="shop-phone" className="block text-xs font-medium text-[#252D38] mb-1">
                  Contact phone
                </label>
                <input
                  id="shop-phone"
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98XXXXXXXX"
                  className="input-field w-full px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label htmlFor="shop-desc" className="block text-xs font-medium text-[#252D38] mb-1">
                  Short description
                </label>
                <input
                  id="shop-desc"
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Daily groceries, grains, and staples"
                  className="input-field w-full px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-[#C9D2DC]">
              <h2 className="text-sm font-semibold text-[#252D38] mb-2">Opening hours</h2>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="open-time" className="block text-xs text-[#4F5C6A] mb-1">Opens at</label>
                  <input
                    id="open-time"
                    type="time"
                    value={openTime}
                    onChange={(e) => setOpenTime(e.target.value)}
                    className="input-field w-full px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="close-time" className="block text-xs text-[#4F5C6A] mb-1">Closes at</label>
                  <input
                    id="close-time"
                    type="time"
                    value={closeTime}
                    onChange={(e) => setCloseTime(e.target.value)}
                    className="input-field w-full px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5 mt-2.5">
                {ALL_DAYS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => toggleDay(d)}
                    className={`px-2.5 py-1 rounded-[6px] text-xs font-medium border cursor-pointer ${
                      days.includes(d)
                        ? 'bg-[#FCE5DE] border-[#AD3B24] text-[#AD3B24]'
                        : 'bg-white border-[#C9D2DC] text-[#4F5C6A]'
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-2 border-t border-[#C9D2DC] grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label htmlFor="avg-prep" className="block text-xs text-[#4F5C6A] mb-1">Prep time (min)</label>
                <input
                  id="avg-prep"
                  type="number"
                  min={5}
                  max={180}
                  value={avgPrep}
                  onChange={(e) => setAvgPrep(Number(e.target.value))}
                  className="input-field w-full px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="slot-cap" className="block text-xs text-[#4F5C6A] mb-1">Orders / slot</label>
                <input
                  id="slot-cap"
                  type="number"
                  min={1}
                  max={200}
                  value={maxPerSlot}
                  onChange={(e) => setMaxPerSlot(Number(e.target.value))}
                  className="input-field w-full px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="deadline" className="block text-xs text-[#4F5C6A] mb-1">Deadline (min)</label>
                <input
                  id="deadline"
                  type="number"
                  min={15}
                  max={1440}
                  value={deadlineMins}
                  onChange={(e) => setDeadlineMins(Number(e.target.value))}
                  className="input-field w-full px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="tax" className="block text-xs text-[#4F5C6A] mb-1">Tax (%)</label>
                <input
                  id="tax"
                  type="number"
                  min={0}
                  max={50}
                  step="0.5"
                  value={taxPercent}
                  onChange={(e) => setTaxPercent(Number(e.target.value))}
                  className="input-field w-full px-3 py-2 text-sm"
                />
              </div>
            </div>

            {error && (
              <div className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]" role="alert">
                {error}
              </div>
            )}

            <Button type="submit" loading={submitting} size="lg" className="w-full">
              Launch my shop
            </Button>
          </form>
        </Card>
      </div>
    </main>
  );
}
