import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Product, Shop } from '@/types/database';

export interface CartLine {
  product: Product;
  quantity: number;
}

export interface CartState {
  shopId: string | null;
  shopSlug: string | null;
  shopName: string | null;
  lines: CartLine[];
}

interface CartContextValue {
  cart: CartState;
  itemCount: number;
  addOrUpdateItem: (shop: Pick<Shop, 'id' | 'slug' | 'name'>, product: Product, quantity: number) => void;
  setDraftCart: (shop: Pick<Shop, 'id' | 'slug' | 'name'>, lines: CartLine[]) => void;
  updateQty: (productId: string, quantity: number) => void;
  removeItem: (productId: string) => void;
  clearCart: () => void;
}

const STORAGE_KEY = 'dukaandaar_cart_v1';

const EMPTY_CART: CartState = {
  shopId: null,
  shopSlug: null,
  shopName: null,
  lines: [],
};

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<CartState>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return EMPTY_CART;
      const parsed = JSON.parse(raw) as CartState;
      if (parsed && Array.isArray(parsed.lines)) return parsed;
    } catch {
      // Ignore storage error
    }
    return EMPTY_CART;
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cart));
    } catch {
      // Ignore storage error
    }
  }, [cart]);

  const addOrUpdateItem = useCallback(
    (shop: Pick<Shop, 'id' | 'slug' | 'name'>, product: Product, quantity: number) => {
      if (quantity <= 0 || Number.isNaN(quantity)) return;
      setCart((prev) => {
        const sameShop = prev.shopId === shop.id;
        const baseLines = sameShop ? prev.lines : [];
        const existingIdx = baseLines.findIndex((l) => l.product.id === product.id);
        const nextLines =
          existingIdx >= 0
            ? baseLines.map((l, idx) => (idx === existingIdx ? { product, quantity } : l))
            : [...baseLines, { product, quantity }];
        return {
          shopId: shop.id,
          shopSlug: shop.slug,
          shopName: shop.name,
          lines: nextLines,
        };
      });
    },
    []
  );

  const setDraftCart = useCallback(
    (shop: Pick<Shop, 'id' | 'slug' | 'name'>, lines: CartLine[]) => {
      setCart({
        shopId: shop.id,
        shopSlug: shop.slug,
        shopName: shop.name,
        lines: lines.filter((l) => l.quantity > 0),
      });
    },
    []
  );

  const updateQty = useCallback((productId: string, quantity: number) => {
    setCart((prev) => {
      if (quantity <= 0) {
        const filtered = prev.lines.filter((l) => l.product.id !== productId);
        return filtered.length === 0 ? EMPTY_CART : { ...prev, lines: filtered };
      }
      return {
        ...prev,
        lines: prev.lines.map((l) => (l.product.id === productId ? { ...l, quantity } : l)),
      };
    });
  }, []);

  const removeItem = useCallback((productId: string) => {
    setCart((prev) => {
      const filtered = prev.lines.filter((l) => l.product.id !== productId);
      return filtered.length === 0 ? EMPTY_CART : { ...prev, lines: filtered };
    });
  }, []);

  const clearCart = useCallback(() => {
    setCart(EMPTY_CART);
  }, []);

  const itemCount = cart.lines.length;

  return (
    <CartContext.Provider
      value={{ cart, itemCount, addOrUpdateItem, setDraftCart, updateQty, removeItem, clearCart }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used within CartProvider');
  return ctx;
}
