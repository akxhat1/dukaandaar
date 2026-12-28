import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from '@/features/auth/AuthContext';
import { ProtectedRoute } from '@/features/auth/ProtectedRoute';
import { LoginPage } from '@/features/auth/LoginPage';
import { RegisterPage } from '@/features/auth/RegisterPage';
import { AccountPage } from '@/features/auth/AccountPage';
import { CartProvider } from '@/features/cart/CartContext';
import { CustomerLayout, ShopkeeperLayout } from '@/app/Layouts';
import { CustomerHomePage } from '@/features/shops/CustomerHomePage';
import { ShopsDiscoveryPage } from '@/features/shops/ShopsDiscoveryPage';
import { ShopDetailPage } from '@/features/shops/ShopDetailPage';
import { ShopkeeperSetupPage } from '@/features/shops/ShopkeeperSetupPage';
import { CartPage } from '@/features/cart/CartPage';
import { OrdersHistoryPage } from '@/features/orders/OrdersHistoryPage';
import { OrderTrackingPage } from '@/features/orders/OrderTrackingPage';
import { ShopkeeperDashboardPage } from '@/features/shopkeeper/ShopkeeperDashboardPage';
import { ShopkeeperOrdersPage } from '@/features/shopkeeper/ShopkeeperOrdersPage';
import { ShopkeeperInventoryPage } from '@/features/shopkeeper/ShopkeeperInventoryPage';
import { ShopkeeperSettingsPage } from '@/features/shopkeeper/ShopkeeperSettingsPage';
import { CounterBillingPage } from '@/features/billing/CounterBillingPage';
import { PickupVerifyPage } from '@/features/pickup/PickupVerifyPage';
import { ShopkeeperAnalyticsPage } from '@/features/analytics/ShopkeeperAnalyticsPage';

function AccountWithShell() {
  const { profile } = useAuth();
  if (profile?.role === 'shopkeeper') {
    return (
      <ProtectedRoute allowedRole="shopkeeper">
        <ShopkeeperLayout />
      </ProtectedRoute>
    );
  }
  return (
    <ProtectedRoute allowedRole="customer">
      <CustomerLayout />
    </ProtectedRoute>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <CartProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />

            <Route
              path="/shopkeeper/setup"
              element={
                <ProtectedRoute allowedRole="shopkeeper" requireShop={false}>
                  <ShopkeeperSetupPage />
                </ProtectedRoute>
              }
            />

            {/* Customer routes */}
            <Route
              element={
                <ProtectedRoute allowedRole="customer">
                  <CustomerLayout />
                </ProtectedRoute>
              }
            >
              <Route path="/" element={<CustomerHomePage />} />
              <Route path="/shops" element={<ShopsDiscoveryPage />} />
              <Route path="/shop/:slug" element={<ShopDetailPage />} />
              <Route path="/cart" element={<CartPage />} />
              <Route path="/orders" element={<OrdersHistoryPage />} />
              <Route path="/orders/:id" element={<OrderTrackingPage />} />
            </Route>

            {/* Shopkeeper routes */}
            <Route
              path="/shopkeeper"
              element={
                <ProtectedRoute allowedRole="shopkeeper">
                  <ShopkeeperLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<ShopkeeperDashboardPage />} />
              <Route path="orders" element={<ShopkeeperOrdersPage />} />
              <Route path="bill" element={<CounterBillingPage />} />
              <Route path="pickup" element={<PickupVerifyPage />} />
              <Route path="inventory" element={<ShopkeeperInventoryPage />} />
              <Route path="analytics" element={<ShopkeeperAnalyticsPage />} />
              <Route path="settings" element={<ShopkeeperSettingsPage />} />
            </Route>

            {/* Shared authenticated account page */}
            <Route element={<AccountWithShell />}>
              <Route path="/account" element={<AccountPage />} />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </CartProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
