import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Store } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { useAuth } from './AuthContext';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { toFriendlyError } from '@/lib/errors';

const DEMO_ACCOUNTS = [
  { label: 'Customer (Ananya)', email: 'ananya.customer@dukaandaar.test' },
  { label: 'Customer (Rohan)', email: 'rohan.customer@dukaandaar.test' },
  { label: 'Kirana Shopkeeper', email: 'ramesh.kirana@dukaandaar.test' },
  { label: 'Dairy Shopkeeper', email: 'kavita.dairy@dukaandaar.test' },
];

export function LoginPage() {
  const { user, profile, shop, loading } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!loading && user && profile) {
    if (profile.role === 'shopkeeper') {
      return <Navigate to={shop ? '/shopkeeper' : '/shopkeeper/setup'} replace />;
    }
    return <Navigate to="/" replace />;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!isSupabaseConfigured) {
      setError('Supabase is not configured. Check .env.local for VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY, then restart pnpm dev.');
      return;
    }

    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }

    setSubmitting(true);
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    setSubmitting(false);

    if (signInError) {
      setError(toFriendlyError(signInError));
      return;
    }

    navigate('/', { replace: true });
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
            <p className="text-xs text-[#4F5C6A]">Bol ke order karo. Bol ke dukaan chalao.</p>
          </div>
        </div>

        <Card padding="lg">
          <h2 className="text-lg font-semibold text-[#252D38]">Sign in</h2>
          <p className="text-sm text-[#4F5C6A] mt-1">
            Order from neighbourhood shops or manage your store counter.
          </p>

          <form onSubmit={handleSubmit} className="mt-4 space-y-3.5" noValidate>
            <div>
              <label htmlFor="login-email" className="block text-xs font-medium text-[#252D38] mb-1">
                Email address
              </label>
              <input
                id="login-email"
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
              <label htmlFor="login-password" className="block text-xs font-medium text-[#252D38] mb-1">
                Password
              </label>
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="input-field w-full px-3 py-2 text-sm"
              />
            </div>

            {error && (
              <div className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]" role="alert">
                {error}
              </div>
            )}

            <Button type="submit" loading={submitting} className="w-full" size="lg">
              Sign in
            </Button>
          </form>

          <p className="text-xs text-[#4F5C6A] text-center mt-4">
            New to DukaanDaar?{' '}
            <Link to="/register" className="font-semibold text-[#AD3B24] hover:underline">
              Create an account
            </Link>
          </p>
        </Card>

        <Card padding="sm" className="bg-[#FFFFFF]">
          <p className="text-xs font-medium text-[#4F5C6A] mb-2">
            Quick-fill seeded test account (password: <code className="font-mono text-[#252D38]">DukaanTest@2026</code>)
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.email}
                type="button"
                onClick={() => {
                  setEmail(acc.email);
                  setPassword('DukaanTest@2026');
                  setError(null);
                }}
                className="text-left px-2.5 py-1.5 rounded-[8px] border border-[#C9D2DC] hover:bg-[#F0F3F6] text-xs font-medium text-[#252D38] cursor-pointer"
              >
                {acc.label}
              </button>
            ))}
          </div>
        </Card>
      </div>
    </main>
  );
}
