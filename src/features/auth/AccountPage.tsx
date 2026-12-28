import { useState, type FormEvent } from 'react';
import { LogOut, UserCheck } from 'lucide-react';
import { useAuth } from './AuthContext';
import { supabase } from '@/lib/supabase';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { toFriendlyError } from '@/lib/errors';

export function AccountPage() {
  const { user, profile, refreshAuthData, signOut } = useAuth();
  const [fullName, setFullName] = useState(profile?.full_name ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    if (fullName.trim().length < 1) {
      setStatus({ type: 'err', text: 'Full name cannot be empty.' });
      return;
    }

    setSaving(true);
    setStatus(null);
    const { error } = await supabase
      .from('profiles')
      .update({ full_name: fullName.trim(), phone: phone.trim() || null })
      .eq('id', user.id);
    setSaving(false);

    if (error) {
      setStatus({ type: 'err', text: toFriendlyError(error) });
      return;
    }

    await refreshAuthData();
    setStatus({ type: 'ok', text: 'Profile updated.' });
  }

  return (
    <div className="max-w-xl mx-auto space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-[#252D38]">Account</h1>
          <p className="text-sm text-[#4F5C6A]">Manage your profile details</p>
        </div>
        <Badge tone="coral">{profile?.role ?? 'user'}</Badge>
      </div>

      <Card>
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#4F5C6A] mb-1">Email</label>
            <input
              type="text"
              disabled
              value={user?.email ?? ''}
              className="input-field w-full px-3 py-2 text-sm bg-[#F0F3F6] text-[#4F5C6A]"
            />
          </div>

          <div>
            <label htmlFor="acc-name" className="block text-xs font-medium text-[#252D38] mb-1">
              Full name
            </label>
            <input
              id="acc-name"
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="input-field w-full px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="acc-phone" className="block text-xs font-medium text-[#252D38] mb-1">
              Phone
            </label>
            <input
              id="acc-phone"
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98XXXXXXXX"
              className="input-field w-full px-3 py-2 text-sm"
            />
          </div>

          {status && (
            <div
              className={`rounded-[8px] px-3 py-2 text-xs border ${
                status.type === 'ok'
                  ? 'bg-[#ECFDF3] border-[#A7F3D0] text-[#065F46]'
                  : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
              }`}
            >
              {status.text}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <Button type="submit" loading={saving}>
              <UserCheck className="w-4 h-4" aria-hidden="true" />
              Save changes
            </Button>

            <Button type="button" variant="secondary" onClick={signOut}>
              <LogOut className="w-4 h-4" aria-hidden="true" />
              Sign out
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
