export type UserRole = 'customer' | 'shopkeeper';

export type OrderStatus =
  | 'pending_confirmation'
  | 'accepted'
  | 'preparing'
  | 'ready_for_pickup'
  | 'picked_up'
  | 'cancelled'
  | 'expired';

export type PaymentMethod = 'pay_at_shop' | 'online_simulated';
export type PaymentStatus = 'unpaid' | 'paid' | 'refunded_demo';
export type UnitType = 'kg' | 'g' | 'litre' | 'ml' | 'packet' | 'piece' | 'dozen';

export type MovementType =
  | 'opening'
  | 'reserve'
  | 'release'
  | 'sale_counter'
  | 'sale_pickup'
  | 'adjustment_add'
  | 'adjustment_remove'
  | 'expiry_release'
  | 'cancel_release';

export interface Profile {
  id: string;
  role: UserRole;
  full_name: string;
  phone: string | null;
  created_at: string;
}

export interface OpeningHours {
  open?: string;
  close?: string;
  days?: string[];
}

export interface Shop {
  id: string;
  owner_id: string;
  name: string;
  slug: string;
  description: string;
  category: string;
  locality: string;
  address: string;
  phone: string;
  logo_url: string | null;
  opening_hours: OpeningHours;
  is_active: boolean;
  created_at: string;
}

export interface ShopSettings {
  shop_id: string;
  avg_prep_minutes: number;
  max_orders_per_slot: number;
  pickup_deadline_minutes: number;
  no_show_fine_enabled: boolean;
  no_show_threshold: number;
  no_show_fine_amount_paise: number;
  advance_discount_percent: number;
  tax_percent: number;
  updated_at: string;
}

export interface Category {
  id: string;
  shop_id: string;
  name: string;
}

export interface Product {
  id: string;
  shop_id: string;
  category_id: string | null;
  name: string;
  name_hi: string | null;
  variant: string;
  unit: UnitType;
  price_paise: number;
  image_url: string | null;
  is_archived: boolean;
  created_at: string;
}

export interface InventoryAvailable {
  product_id: string;
  shop_id: string;
  available_qty: number;
  is_in_stock: boolean;
  is_low_stock: boolean;
  updated_at: string;
}

export interface InventoryRow {
  product_id: string;
  physical_qty: number;
  reserved_qty: number;
  low_stock_threshold: number;
  updated_at: string;
}

export interface InventoryMovement {
  id: string;
  shop_id: string;
  product_id: string;
  type: MovementType;
  qty_change_physical: number;
  qty_change_reserved: number;
  reference_type: string;
  reference_id: string | null;
  actor_id: string | null;
  note: string;
  created_at: string;
}

export interface PickupSlotAvailability {
  id: string;
  shop_id: string;
  starts_at: string;
  effective_capacity: number;
  booked_count: number;
  remaining_capacity: number;
}

export interface Order {
  id: string;
  shop_id: string;
  customer_id: string;
  status: OrderStatus;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  pickup_slot_id: string;
  pickup_deadline: string;
  subtotal_paise: number;
  tax_paise: number;
  discount_paise: number;
  fine_paise: number;
  total_paise: number;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
}

export interface OrderItem {
  id: string;
  order_id: string;
  product_id: string;
  quantity: number;
  unit: UnitType;
  unit_price_paise: number;
  line_total_paise: number;
  product?: Pick<Product, 'id' | 'name' | 'name_hi' | 'variant' | 'unit'>;
}

export interface Bill {
  id: string;
  shop_id: string;
  bill_number: number;
  source: 'counter' | 'pickup';
  order_id: string | null;
  subtotal_paise: number;
  tax_paise: number;
  discount_paise: number;
  fine_paise: number;
  total_paise: number;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  created_by: string;
  created_at: string;
}

export interface BillItem {
  id: string;
  bill_id: string;
  product_id: string;
  quantity: number;
  unit: UnitType;
  unit_price_paise: number;
  line_total_paise: number;
}

export interface Payment {
  id: string;
  order_id: string;
  provider: string;
  reference: string;
  amount_paise: number;
  status: 'pending' | 'succeeded' | 'failed' | 'refunded_demo';
  is_demo: boolean;
  created_at: string;
}

export interface NotificationItem {
  id: string;
  recipient_profile_id: string;
  order_id: string | null;
  channel: 'in_app' | 'whatsapp_simulated';
  body: string;
  read_at: string | null;
  created_at: string;
}

export interface NoShowLedgerRow {
  id: string;
  customer_id: string;
  shop_id: string;
  order_id: string;
  is_waived: boolean;
  waived_by: string | null;
  waived_at: string | null;
  settled_by_order_id: string | null;
  created_at: string;
}

export type AIIntent = 'create_order' | 'update_inventory' | 'create_bill' | 'unknown';

export interface AIParseItem {
  raw_text: string;
  matched_product_id: string | null;
  candidate_product_ids: string[];
  quantity: number | null;
  unit: string | null;
  needs_clarification: boolean;
  clarification_question: string | null;
  action?: 'set' | 'add' | 'remove' | 'out_of_stock';
}

export interface AIParseResponse {
  intent: AIIntent;
  items: AIParseItem[];
  ambiguities: string[];
  reorder_requested?: boolean;
  fallback_reason?: string;
}

export interface ShopAnalytics {
  sales: {
    daily_paise: number;
    weekly_paise: number;
    monthly_paise: number;
  };
  orders: {
    total: number;
    completed: number;
    cancelled: number;
    expired: number;
    pending: number;
    preparing: number;
    ready: number;
  };
  payments: {
    demo_online_count: number;
    demo_online_paise: number;
    cash_count: number;
    cash_paise: number;
  };
  low_stock_count: number;
  low_stock_items: Array<{
    product_id: string;
    name: string;
    variant: string;
    unit: UnitType;
    physical_qty: number;
    reserved_qty: number;
    available_qty: number;
    low_stock_threshold: number;
  }>;
  top_products: Array<{
    product_id: string;
    name: string;
    variant: string;
    unit: UnitType;
    total_qty: number;
    total_paise: number;
  }>;
  daily_series: Array<{
    label: string;
    day: string;
    total_paise: number;
    bill_count: number;
  }>;
}
