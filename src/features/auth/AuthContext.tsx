import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import type { Profile, Shop, ShopSettings } from '@/types/database';

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  shop: Shop | null;
  shopSettings: ShopSettings | null;
  loading: boolean;
  refreshAuthData: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [shop, setShop] = useState<Shop | null>(null);
  const [shopSettings, setShopSettings] = useState<ShopSettings | null>(null);
  const [loading, setLoading] = useState(true);

  const loadUserDetails = useCallback(async (userId: string) => {
    const { data: prof } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    const typedProfile = (prof as Profile | null) ?? null;
    setProfile(typedProfile);

    if (typedProfile?.role === 'shopkeeper') {
      const { data: membership } = await supabase
        .from('shop_members')
        .select('shop_id')
        .eq('profile_id', userId)
        .limit(1)
        .maybeSingle();

      if (membership?.shop_id) {
        const [{ data: shopData }, { data: settingsData }] = await Promise.all([
          supabase.from('shops').select('*').eq('id', membership.shop_id).maybeSingle(),
          supabase.from('shop_settings').select('*').eq('shop_id', membership.shop_id).maybeSingle(),
        ]);
        setShop((shopData as Shop | null) ?? null);
        setShopSettings((settingsData as ShopSettings | null) ?? null);
      } else {
        setShop(null);
        setShopSettings(null);
      }
    } else {
      setShop(null);
      setShopSettings(null);
    }
  }, []);

  const refreshAuthData = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    setSession(data.session);
    if (data.session?.user) {
      await loadUserDetails(data.session.user.id);
    } else {
      setProfile(null);
      setShop(null);
      setShopSettings(null);
    }
  }, [loadUserDetails]);

  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      if (data.session?.user) {
        await loadUserDetails(data.session.user.id);
      }
      if (mounted) setLoading(false);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (nextSession?.user) {
        loadUserDetails(nextSession.user.id).finally(() => {
          if (mounted) setLoading(false);
        });
      } else {
        setProfile(null);
        setShop(null);
        setShopSettings(null);
        if (mounted) setLoading(false);
      }
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [loadUserDetails]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setSession(null);
    setProfile(null);
    setShop(null);
    setShopSettings(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? null,
        profile,
        shop,
        shopSettings,
        loading,
        refreshAuthData,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
