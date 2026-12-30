import { createPortal } from 'react-dom';
import { AlertCircle, Check } from 'lucide-react';
import { useTralo } from '../../store/TraloContext';
import { cn } from '../../lib/utils';

export function ToastHost() {
  const { toast } = useTralo();
  if (!toast || typeof document === 'undefined') return null;

  const isDanger = toast.tone === 'danger';
  const isSuccess = toast.tone === 'success';

  return createPortal(
    <div
      className="no-print pointer-events-none fixed inset-x-0 z-[90] flex justify-center px-4"
      style={{ top: 'calc(env(safe-area-inset-top, 0px) + 14px)' }}
    >
      <div
        role="status"
        aria-live="polite"
        key={toast.id}
        className="animate-pop flex max-w-full items-center gap-2 rounded-full border border-line bg-elevated px-4 py-2 text-[13px] font-medium leading-5 text-ink"
      >
        {isDanger ? (
          <AlertCircle size={15} strokeWidth={1.5} className="shrink-0 text-danger" aria-hidden="true" />
        ) : (
          <Check
            size={15}
            strokeWidth={1.5}
            className={cn('shrink-0', isSuccess ? 'text-success' : 'text-muted')}
            aria-hidden="true"
          />
        )}
        <span className="truncate">{toast.text}</span>
      </div>
    </div>,
    document.body,
  );
}
