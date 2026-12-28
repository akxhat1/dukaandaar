import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { LoadingState } from '@/components/ui/States';
import type { UserRole } from '@/types/database';

export function ProtectedRoute({
  children,
  allowedRole,
  requireShop = true,
}: {
  children: ReactNode;
  allowedRole?: UserRole;
  requireShop?: boolean;
}) {
  const { user, profile, shop, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-sm w-full">
          <LoadingState label="Checking your session..." />
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (!profile) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-sm w-full">
          <LoadingState label="Loading your profile..." />
        </div>
      </div>
    );
  }

  if (allowedRole && profile.role !== allowedRole) {
    if (profile.role === 'shopkeeper') {
      return <Navigate to={shop ? '/shopkeeper' : '/shopkeeper/setup'} replace />;
    }
    return <Navigate to="/" replace />;
  }

  if (profile.role === 'shopkeeper' && requireShop && !shop && location.pathname !== '/shopkeeper/setup') {
    return <Navigate to="/shopkeeper/setup" replace />;
  }

  return <>{children}</>;
}
