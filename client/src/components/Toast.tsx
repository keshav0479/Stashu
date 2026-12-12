import { useState, useCallback, useRef } from 'react';
import { Check, Info, X } from 'lucide-react';
import { ToastContext } from './useToast';

interface Toast {
  id: string;
  message: string;
  type: 'success' | 'error' | 'info';
  exiting?: boolean;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string, type: Toast['type'] = 'info') => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }
    if (exitRef.current) {
      clearTimeout(exitRef.current);
    }

    const id = Math.random().toString(36).slice(2);
    setToast({ id, message, type });

    timeoutRef.current = setTimeout(() => {
      setToast((prev) => (prev ? { ...prev, exiting: true } : null));
      exitRef.current = setTimeout(() => setToast(null), 250);
    }, 3500);
  }, []);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div
        role="status"
        className="fixed bottom-6 inset-x-4 z-50 flex justify-center pointer-events-none"
      >
        {toast && <ToastItem toast={toast} />}
      </div>
    </ToastContext.Provider>
  );
}

function ToastItem({ toast }: { toast: Toast }) {
  const styles = {
    success: {
      shell: 'border-success/25 bg-success-soft text-success',
      icon: 'border-success/25 bg-success-soft text-success',
      Icon: Check,
    },
    error: {
      shell: 'border-danger/25 bg-danger-soft text-danger',
      icon: 'border-danger/25 bg-danger-soft text-danger',
      Icon: X,
    },
    info: {
      shell: 'border-line bg-surface text-ink',
      icon: 'border-line bg-sunken text-ink',
      Icon: Info,
    },
  };
  const { Icon } = styles[toast.type];

  return (
    <div
      className={`${styles[toast.type].shell} ${toast.exiting ? 'toast-exit' : 'toast-enter'}
                  pointer-events-auto flex w-full max-w-sm items-center gap-3
                  rounded-xl border-[1.5px] border-ink! px-4 py-3 shadow-[4px_5px_0_var(--shadow)]`}
    >
      <span
        className={`${styles[toast.type].icon} flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border`}
      >
        <Icon className="h-4 w-4" strokeWidth={2.5} />
      </span>
      <p className="flex-1 text-sm font-semibold leading-snug">{toast.message}</p>
    </div>
  );
}
