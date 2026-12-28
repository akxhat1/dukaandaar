import { useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import {
  BarChart3,
  Boxes,
  ClipboardList,
  Home,
  LayoutDashboard,
  Menu,
  QrCode,
  Receipt,
  Settings,
  ShoppingCart,
  Store,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '@/features/auth/AuthContext';
import { useCart } from '@/features/cart/CartContext';
import { NotificationBell } from '@/features/notifications/NotificationBell';

function NavItem({
  to,
  icon,
  label,
  end = false,
  onClick,
}: {
  to: string;
  icon: ReactNode;
  label: string;
  end?: boolean;
  onClick?: () => void;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onClick}
      className={({ isActive }) =>
        `flex items-center gap-2.5 px-3 py-2 rounded-[8px] text-sm font-medium ${
          isActive
            ? 'bg-[#FCE5DE] text-[#AD3B24]'
            : 'text-[#4F5C6A] hover:bg-[#F0F3F6] hover:text-[#252D38]'
        }`
      }
    >
      {icon}
      <span>{label}</span>
    </NavLink>
  );
}

export function CustomerLayout() {
  const { itemCount } = useCart();

  return (
    <div className="min-h-screen flex flex-col bg-[#F0F3F6] pb-20 md:pb-0">
      <header className="sticky top-0 z-30 bg-white border-b border-[#C9D2DC] no-print">
        <div className="max-w-5xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <Link to="/" className="flex items-center gap-2 shrink-0">
            <div className="w-8 h-8 rounded-[8px] bg-[#AD3B24] text-white flex items-center justify-center">
              <Store className="w-4 h-4" aria-hidden="true" />
            </div>
            <span className="font-bold text-base text-[#252D38]">DukaanDaar</span>
          </Link>

          <nav className="hidden md:flex items-center gap-1" aria-label="Customer navigation">
            <NavItem to="/" end icon={<Home className="w-4 h-4" />} label="Home" />
            <NavItem to="/shops" icon={<Store className="w-4 h-4" />} label="Shops" />
            <NavItem to="/orders" icon={<ClipboardList className="w-4 h-4" />} label="Orders" />
            <NavItem to="/account" icon={<User className="w-4 h-4" />} label="Account" />
          </nav>

          <div className="flex items-center gap-2">
            <Link
              to="/cart"
              className="relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border border-[#C9D2DC] bg-white text-sm font-medium text-[#252D38] hover:bg-[#F0F3F6]"
            >
              <ShoppingCart className="w-4 h-4 text-[#AD3B24]" aria-hidden="true" />
              <span className="hidden sm:inline">Cart</span>
              {itemCount > 0 && (
                <span className="px-1.5 py-0.5 text-[11px] font-bold rounded-full bg-[#AD3B24] text-white leading-none">
                  {itemCount}
                </span>
              )}
            </Link>
            <NotificationBell />
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 py-5">
        <Outlet />
      </main>

      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-[#C9D2DC] grid grid-cols-5 h-16 no-print"
        aria-label="Mobile navigation"
      >
        <MobileTab to="/" end icon={<Home className="w-5 h-5" />} label="Home" />
        <MobileTab to="/shops" icon={<Store className="w-5 h-5" />} label="Shops" />
        <MobileTab
          to="/cart"
          icon={<ShoppingCart className="w-5 h-5" />}
          label={itemCount > 0 ? `Cart (${itemCount})` : 'Cart'}
        />
        <MobileTab to="/orders" icon={<ClipboardList className="w-5 h-5" />} label="Orders" />
        <MobileTab to="/account" icon={<User className="w-5 h-5" />} label="Account" />
      </nav>
    </div>
  );
}

function MobileTab({
  to,
  icon,
  label,
  end = false,
}: {
  to: string;
  icon: ReactNode;
  label: string;
  end?: boolean;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
          isActive ? 'text-[#AD3B24]' : 'text-[#4F5C6A]'
        }`
      }
    >
      {icon}
      <span>{label}</span>
    </NavLink>
  );
}

export function ShopkeeperLayout() {
  const { shop } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);

  const navLinks = (
    <>
      <NavItem to="/shopkeeper" end icon={<LayoutDashboard className="w-4 h-4" />} label="Dashboard" onClick={() => setMenuOpen(false)} />
      <NavItem to="/shopkeeper/orders" icon={<ClipboardList className="w-4 h-4" />} label="Queue & Orders" onClick={() => setMenuOpen(false)} />
      <NavItem to="/shopkeeper/bill" icon={<Receipt className="w-4 h-4" />} label="Counter Billing" onClick={() => setMenuOpen(false)} />
      <NavItem to="/shopkeeper/inventory" icon={<Boxes className="w-4 h-4" />} label="Inventory" onClick={() => setMenuOpen(false)} />
      <NavItem to="/shopkeeper/pickup" icon={<QrCode className="w-4 h-4" />} label="Pickup Verify" onClick={() => setMenuOpen(false)} />
      <NavItem to="/shopkeeper/analytics" icon={<BarChart3 className="w-4 h-4" />} label="Analytics" onClick={() => setMenuOpen(false)} />
      <NavItem to="/shopkeeper/settings" icon={<Settings className="w-4 h-4" />} label="Shop Settings" onClick={() => setMenuOpen(false)} />
      <NavItem to="/account" icon={<User className="w-4 h-4" />} label="Account" onClick={() => setMenuOpen(false)} />
    </>
  );

  return (
    <div className="min-h-screen flex bg-[#F0F3F6]">
      <aside className="hidden lg:flex lg:flex-col lg:w-60 bg-white border-r border-[#C9D2DC] p-4 shrink-0 no-print">
        <Link to="/shopkeeper" className="flex items-center gap-2.5 px-2 pb-4 border-b border-[#C9D2DC]">
          <div className="w-8 h-8 rounded-[8px] bg-[#AD3B24] text-white flex items-center justify-center">
            <Store className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="font-bold text-sm text-[#252D38] truncate">DukaanDaar</div>
            <div className="text-[11px] text-[#4F5C6A] truncate">{shop?.name ?? 'Shop Console'}</div>
          </div>
        </Link>
        <nav className="mt-4 space-y-1 flex-1" aria-label="Shopkeeper navigation">
          {navLinks}
        </nav>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-white border-b border-[#C9D2DC] px-4 h-14 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Toggle shop menu"
              className="lg:hidden p-2 rounded-[8px] border border-[#C9D2DC] text-[#252D38] cursor-pointer"
            >
              {menuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#252D38] truncate">
                {shop?.name ?? 'Shopkeeper Console'}
              </div>
              {shop && (
                <div className="text-[11px] text-[#4F5C6A] truncate">
                  {shop.locality} • {shop.category}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {shop && (
              <Link
                to={`/shop/${shop.slug}`}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border border-[#C9D2DC] text-xs font-medium text-[#252D38] hover:bg-[#F0F3F6]"
              >
                <Store className="w-3.5 h-3.5 text-[#AD3B24]" aria-hidden="true" />
                View storefront
              </Link>
            )}
            <NotificationBell />
          </div>
        </header>

        {menuOpen && (
          <div className="lg:hidden bg-white border-b border-[#C9D2DC] px-4 py-3 space-y-1 no-print">
            {navLinks}
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 max-w-6xl w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
