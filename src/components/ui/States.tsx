import type { ReactNode } from 'react';
import { AlertCircle, Inbox, Loader2, RefreshCw } from 'lucide-react';
import { Card } from './Card';
import { Button } from './Button';

export function LoadingState({ label = 'Loading...' }: { label?: string }) {
  return (
    <Card className="flex items-center justify-center gap-2.5 py-10 text-sm text-[#4F5C6A]">
      <Loader2 className="w-4 h-4 animate-spin text-[#AD3B24]" aria-hidden="true" />
      <span>{label}</span>
    </Card>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <Card className="flex flex-col items-center text-center py-10 px-6">
      <div className="w-10 h-10 rounded-full bg-[#F0F3F6] flex items-center justify-center text-[#4F5C6A] mb-3">
        <Inbox className="w-5 h-5" aria-hidden="true" />
      </div>
      <h3 className="text-sm font-semibold text-[#252D38]">{title}</h3>
      <p className="text-sm text-[#4F5C6A] mt-1 max-w-md">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </Card>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <Card className="border-[#FECACA] bg-[#FEF2F2]">
      <div className="flex items-start gap-3">
        <AlertCircle className="w-5 h-5 text-[#991B1B] shrink-0 mt-0.5" aria-hidden="true" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-[#991B1B]">{message}</p>
          {onRetry && (
            <Button variant="secondary" size="sm" onClick={onRetry} className="mt-3">
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Retry
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}
