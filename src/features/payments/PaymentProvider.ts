import { supabase } from '@/lib/supabase';
import type { Order, Payment } from '@/types/database';

export interface PaymentCreateResult {
  order: Order;
  payment: Payment;
}

/**
 * PaymentProvider interface (Section 12).
 * A real gateway adapter (e.g. Razorpay/Cashfree) can replace SimulatedPaymentProvider without changing UI components.
 */
export interface PaymentProvider {
  readonly isDemo: boolean;
  createPayment(orderId: string, outcome?: 'succeeded' | 'failed'): Promise<PaymentCreateResult>;
  getStatus(orderId: string): Promise<Payment | null>;
  refund(orderId: string): Promise<Order>;
}

export class SimulatedPaymentProvider implements PaymentProvider {
  readonly isDemo = true;

  async createPayment(
    orderId: string,
    outcome: 'succeeded' | 'failed' = 'succeeded'
  ): Promise<PaymentCreateResult> {
    const { data, error } = await supabase.rpc('process_simulated_payment', {
      p_order_id: orderId,
      p_outcome: outcome,
    });
    if (error) throw error;
    return data as PaymentCreateResult;
  }

  async getStatus(orderId: string): Promise<Payment | null> {
    const { data, error } = await supabase
      .from('payments')
      .select('*')
      .eq('order_id', orderId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return (data as Payment | null) ?? null;
  }

  async refund(orderId: string): Promise<Order> {
    const { data, error } = await supabase.rpc('cancel_order', { p_order_id: orderId });
    if (error) throw error;
    return (data as { order: Order }).order;
  }
}

export const paymentProvider: PaymentProvider = new SimulatedPaymentProvider();
