import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Banknote, Camera, CameraOff, CheckCircle2, KeyRound, QrCode } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/features/auth/AuthContext';
import { Card } from '@/components/ui/Card';
import { Badge, OrderStatusBadge, PaymentStatusBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/States';
import { formatDateTimeIst, formatInr, formatQty } from '@/lib/money';
import { toFriendlyError } from '@/lib/errors';
import type { Bill, Order, UnitType } from '@/types/database';

interface VerifiedPickupResult {
  order: Order;
  customer: {
    id: string;
    full_name: string;
    phone: string | null;
  };
  items: Array<{
    product_id: string;
    name: string;
    variant: string;
    quantity: number;
    unit: UnitType;
    unit_price_paise: number;
    line_total_paise: number;
  }>;
}

export function PickupVerifyPage() {
  const { shop } = useAuth();
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verified, setVerified] = useState<VerifiedPickupResult | null>(null);
  const [completedInfo, setCompletedInfo] = useState<{ order: Order; bill: Bill } | null>(null);
  const [cashCollectedFirst, setCashCollectedFirst] = useState(false);

  const scannerRef = useRef<Html5Qrcode | null>(null);

  useEffect(() => {
    return () => {
      if (scannerRef.current?.isScanning) {
        scannerRef.current.stop().catch(() => {});
      }
    };
  }, []);

  async function verifyCode(inputCode: string) {
    if (!shop || !inputCode.trim()) return;
    setVerifying(true);
    setError(null);
    setVerified(null);
    setCompletedInfo(null);
    setCashCollectedFirst(false);

    const { data, error: rpcErr } = await supabase.rpc('verify_pickup', {
      p_shop_id: shop.id,
      p_code: inputCode.trim(),
    });
    setVerifying(false);

    if (rpcErr) {
      setError(toFriendlyError(rpcErr));
      return;
    }

    setVerified(data as VerifiedPickupResult);
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void verifyCode(code);
  }

  async function startCamera() {
    setCameraError(null);
    try {
      const scanner = new Html5Qrcode('dukaandaar-qr-reader');
      scannerRef.current = scanner;
      setScanning(true);

      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        (decodedText) => {
          setCode(decodedText);
          void stopCamera();
          void verifyCode(decodedText);
        },
        () => {
          // Ignore per-frame decode misses
        }
      );
    } catch {
      setScanning(false);
      setCameraError('Camera access is unavailable or denied. Enter the 6-digit PIN or token manually below.');
    }
  }

  async function stopCamera() {
    if (scannerRef.current?.isScanning) {
      try {
        await scannerRef.current.stop();
      } catch {
        // Ignore
      }
    }
    setScanning(false);
  }

  async function handleConfirmCash() {
    if (!verified) return;
    setCompleting(true);
    setError(null);
    const { error: rpcErr } = await supabase.rpc('confirm_cash_payment', {
      p_order_id: verified.order.id,
    });
    setCompleting(false);
    if (rpcErr) {
      setError(toFriendlyError(rpcErr));
      return;
    }
    setCashCollectedFirst(true);
    setVerified({
      ...verified,
      order: { ...verified.order, payment_status: 'paid' },
    });
  }

  async function handleCompletePickup() {
    if (!verified || completing) return;
    setCompleting(true);
    setError(null);

    const { data, error: rpcErr } = await supabase.rpc('complete_pickup', {
      p_order_id: verified.order.id,
    });
    setCompleting(false);

    if (rpcErr) {
      setError(toFriendlyError(rpcErr));
      return;
    }

    setCompletedInfo(data as { order: Order; bill: Bill });
    setVerified(null);
    setCode('');
  }

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <div>
        <h1 className="text-xl font-bold text-[#252D38]">Pickup Verification</h1>
        <p className="text-sm text-[#4F5C6A]">
          Scan the customer&rsquo;s pickup QR or enter their 6-digit PIN to verify and hand over the order.
        </p>
      </div>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#252D38] flex items-center gap-2">
            <QrCode className="w-4 h-4 text-[#AD3B24]" aria-hidden="true" />
            QR scanner or PIN entry
          </h2>

          {scanning ? (
            <Button type="button" variant="danger" size="sm" onClick={stopCamera}>
              <CameraOff className="w-3.5 h-3.5" aria-hidden="true" />
              Stop camera
            </Button>
          ) : (
            <Button type="button" variant="secondary" size="sm" onClick={startCamera}>
              <Camera className="w-3.5 h-3.5" aria-hidden="true" />
              Scan QR with camera
            </Button>
          )}
        </div>

        <div id="dukaandaar-qr-reader" className={scanning ? 'rounded-[8px] overflow-hidden border border-[#C9D2DC]' : 'hidden'} />

        {cameraError && (
          <div className="rounded-[8px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
            {cameraError}
          </div>
        )}

        <form onSubmit={handleFormSubmit} className="flex gap-2">
          <div className="relative flex-1">
            <KeyRound className="w-4 h-4 text-[#4F5C6A] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Enter 6-digit PIN or paste QR token..."
              className="input-field w-full pl-9 pr-3 py-2 text-sm"
            />
          </div>
          <Button type="submit" loading={verifying} disabled={!code.trim()}>
            Verify
          </Button>
        </form>
      </Card>

      {error && <ErrorState message={error} />}

      {completedInfo && (
        <Card className="border-[#A7F3D0] bg-[#ECFDF3] space-y-2">
          <div className="flex items-center gap-2 text-sm font-bold text-[#065F46]">
            <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
            Pickup completed! Bill #{completedInfo.bill.bill_number} generated.
          </div>
          <p className="text-xs text-[#065F46]">
            Order #{completedInfo.order.id.slice(0, 8)} marked picked up, reserved stock converted to physical sale, and payment settled ({formatInr(completedInfo.bill.total_paise)}).
          </p>
        </Card>
      )}

      {verified && (
        <Card className="border-[#AD3B24] space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold text-[#252D38]">
                  Order #{verified.order.id.slice(0, 8)}
                </h2>
                <OrderStatusBadge status={verified.order.status} />
                <PaymentStatusBadge
                  status={verified.order.payment_status}
                  isDemo={verified.order.payment_method === 'online_simulated'}
                />
              </div>
              <p className="text-xs text-[#4F5C6A] mt-1">
                Customer: <strong className="text-[#252D38]">{verified.customer.full_name}</strong>
                {verified.customer.phone ? ` (${verified.customer.phone})` : ''} • Deadline:{' '}
                {formatDateTimeIst(verified.order.pickup_deadline)}
              </p>
            </div>
            <Badge tone="coral">{formatInr(verified.order.total_paise)}</Badge>
          </div>

          <div className="rounded-[8px] bg-[#F0F3F6] p-3 space-y-1.5 text-xs">
            {verified.items.map((it) => (
              <div key={it.product_id} className="flex justify-between">
                <span className="text-[#252D38]">
                  {it.name} {it.variant ? `(${it.variant})` : ''} × {formatQty(it.quantity, it.unit)}
                </span>
                <span className="font-semibold text-[#252D38]">{formatInr(it.line_total_paise)}</span>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {verified.order.payment_method === 'pay_at_shop' &&
              verified.order.payment_status === 'unpaid' &&
              !cashCollectedFirst && (
                <Button type="button" variant="secondary" size="sm" loading={completing} onClick={handleConfirmCash}>
                  <Banknote className="w-4 h-4" aria-hidden="true" />
                  Record cash collected ({formatInr(verified.order.total_paise)})
                </Button>
              )}

            <Button type="button" size="lg" loading={completing} onClick={handleCompletePickup} className="ml-auto">
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              Confirm pickup & generate bill
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
