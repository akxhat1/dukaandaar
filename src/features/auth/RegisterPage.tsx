import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ShoppingBag, Store } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { useAuth } from './AuthContext';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { toFriendlyError } from '@/lib/errors';
import type { UserRole } from '@/types/database';

export function RegisterPage() {
  const { user, profile, shop, loading } = useAuth();
  const navigate = useNavigate();

  const [role, setRole] = useState<UserRole>('customer');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!loading && user && profile) {
    if (profile.role === 'shopkeeper') {
      return <Navigate to={shop ? '/shopkeeper' : '/shopkeeper/setup'} replace />;
    }
    return <Navigate to="/" replace />;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!isSupabaseConfigured) {
      setError('Supabase is not configured. Check .env.local for VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY, then restart pnpm dev.');
      return;
    }

    if (fullName.trim().length < 2) {
      setError('Enter your full name.');
      return;
    }
    if (!email.trim()) {
      setError('Enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setSubmitting(true);
    const { data, error: signUpError } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: {
          role,
          full_name: fullName.trim(),
          phone: phone.trim() || null,
        },
      },
    });
    setSubmitting(false);

    if (signUpError) {
      setError(toFriendlyError(signUpError));
      return;
    }

    if (data.session) {
      navigate(role === 'shopkeeper' ? '/shopkeeper/setup' : '/', { replace: true });
    } else {
      setNotice('Account created. Check your email to confirm your address, then sign in.');
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-4 bg-[#F0F3F6]">
      <div className="w-full max-w-md space-y-4">
        <div className="flex items-center gap-2.5 justify-center">
          <div className="w-9 h-9 rounded-[8px] bg-[#AD3B24] text-white flex items-center justify-center">
            <Store className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-[#252D38] leading-tight">DukaanDaar</h1>
            <p className="text-xs text-[#4F5C6A]">Create your customer or shopkeeper account</p>
          </div>
        </div>

        <Card padding="lg">
          <h2 className="text-lg font-semibold text-[#252D38]">Create account</h2>
          <p className="text-sm text-[#4F5C6A] mt-1">Choose how you will use DukaanDaar.</p>

          <form onSubmit={handleSubmit} className="mt-4 space-y-3.5" noValidate>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Account role">
              <button
                type="button"
                onClick={() => setRole('customer')}
                className={`p-3 rounded-[8px] border text-left cursor-pointer ${
                  role === 'customer'
                    ? 'border-[#AD3B24] bg-[#FCE5DE] text-[#252D38]'
                    : 'border-[#C9D2DC] bg-white text-[#4F5C6A]'
                }`}
              >
                <ShoppingBag className="w-4 h-4 mb-1 text-[#AD3B24]" aria-hidden="true" />
                <div className="text-sm font-semibold text-[#252D38]">Customer</div>
                <div className="text-xs text-[#4F5C6A]">Order & pick up</div>
              </button>

              <button
                type="button"
                onClick={() => setRole('shopkeeper')}
                className={`p-3 rounded-[8px] border text-left cursor-pointer ${
                  role === 'shopkeeper'
                    ? 'border-[#AD3B24] bg-[#FCE5DE] text-[#252D38]'
                    : 'border-[#C9D2DC] bg-white text-[#4F5C6A]'
                }`}
              >
                <Store className="w-4 h-4 mb-1 text-[#AD3B24]" aria-hidden="true" />
                <div className="text-sm font-semibold text-[#252D38]">Shopkeeper</div>
                <div className="text-xs text-[#4F5C6A]">Manage shop & bills</div>
              </button>
            </div>

            <div>
              <label htmlFor="reg-name" className="block text-xs font-medium text-[#252D38] mb-1">
                Full name
              </label>
              <input
                id="reg-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Priya Sharma"
                className="input-field w-full px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="reg-phone" className="block text-xs font-medium text-[#252D38] mb-1">
                Phone number (optional)
              </label>
              <input
                id="reg-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98XXXXXXXX"
                className="input-field w-full px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="reg-email" className="block text-xs font-medium text-[#252D38] mb-1">
                Email address
              </label>
              <input
                id="reg-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="input-field w-full px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="reg-password" className="block text-xs font-medium text-[#252D38] mb-1">
                Password
              </label>
              <input
                id="reg-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="input-field w-full px-3 py-2 text-sm"
              />
            </div>

            {error && (
              <div className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]" role="alert">
                {error}
              </div>
            )}

            {notice && (
              <div className="rounded-[8px] border border-[#A7F3D0] bg-[#ECFDF3] px-3 py-2 text-xs text-[#065F46]">
                {notice}
              </div>
            )}

            <Button type="submit" loading={submitting} className="w-full" size="lg">
              Create account
            </Button>
          </form>

          <p className="text-xs text-[#4F5C6A] text-center mt-4">
            Already have an account?{' '}
            <Link to="/login" className="font-semibold text-[#AD3B24] hover:underline">
              Sign in
            </Link>
          </p>
        </Card>
      </div>
    </main>
  );
}
