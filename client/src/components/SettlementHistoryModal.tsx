import { useEffect, useRef } from 'react';
import { X, History, ArrowRight } from 'lucide-react';
import type { SettlementLogEntry } from '../../../shared/types';
import { keepTabInside } from '../lib/focusTrap';

function formatDate(timestamp: number): string {
  return new Date(timestamp * 1000).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface SettlementHistoryModalProps {
  settlements: SettlementLogEntry[];
  onClose: () => void;
}

export function SettlementHistoryModal({ settlements, onClose }: SettlementHistoryModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      keepTabInside(event, dialogRef.current);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Focus moves into the dialog and goes back to the opener on close.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    document.body.classList.add('modal-open');
    dialogRef.current?.focus();
    return () => {
      document.body.classList.remove('modal-open');
      opener?.focus();
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0b153c80] backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Withdrawals"
        className="bg-surface border-2 border-[var(--outline)] rounded-2xl w-full max-w-lg max-h-[80vh] flex flex-col shadow-[0_6px_0_var(--shadow)]"
      >
        {/* Header */}
        <div className="p-6 pb-2 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <div className="w-10 h-10 rounded-xl bg-surface flex items-center justify-center">
              <History className="w-5 h-5 text-muted" />
            </div>
            <h2 className="modal-title">Withdrawals</h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="grid h-11 w-11 place-items-center text-muted hover:text-ink hover:bg-sunken rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto overscroll-contain">
          {settlements.length === 0 ? (
            <div className="text-center py-12">
              <div className="w-16 h-16 bg-surface rounded-full flex items-center justify-center mx-auto mb-4">
                <History className="w-8 h-8 text-muted" />
              </div>
              <h3 className="text-ink font-medium mb-1">No withdrawals yet</h3>
              <p className="text-muted text-sm max-w-xs mx-auto">
                They show up here after your first one.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {settlements.map((s) => (
                <div
                  key={s.id}
                  className={`bg-surface border rounded-xl p-4 transition-colors ${
                    s.status === 'success'
                      ? 'border-success/25 hover:border-success/25'
                      : s.status === 'failed'
                        ? 'border-danger/25 hover:border-danger/25'
                        : 'border-line hover:border-line'
                  }`}
                >
                  <div className="flex items-start justify-between">
                    <div className="flex flex-col gap-1.5 max-w-[65%]">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`text-[10px] uppercase tracking-wider font-bold px-2 py-0.5 rounded-full ${
                            s.status === 'success'
                              ? 'bg-success-soft text-success border border-success/25'
                              : s.status === 'failed'
                                ? 'bg-danger-soft text-danger border border-danger/25'
                                : 'bg-sunken text-muted border border-line'
                          }`}
                        >
                          {s.status === 'success'
                            ? 'Sent'
                            : s.status === 'failed'
                              ? 'Failed'
                              : 'Skipped'}
                        </span>
                        <span className="text-xs text-muted font-mono">
                          {formatDate(s.createdAt)}
                        </span>
                      </div>

                      {s.lnAddress && s.status === 'success' && (
                        <div className="flex items-center gap-1.5" title={s.lnAddress}>
                          <ArrowRight className="w-3.5 h-3.5 text-muted shrink-0" />
                          <span className="text-xs font-mono text-muted truncate">
                            {s.lnAddress}
                          </span>
                        </div>
                      )}
                      {s.error && (
                        <p className="text-danger text-xs mt-1 bg-danger-soft p-1.5 rounded border border-danger/25 wrap-anywhere">
                          Error: {s.error}
                        </p>
                      )}
                    </div>

                    <div className="text-right min-w-[35%] pl-2">
                      {s.netSats && s.status === 'success' ? (
                        <>
                          <div className="text-sm font-bold text-success whitespace-nowrap">
                            {s.netSats.toLocaleString()} sats
                          </div>
                          <div className="text-xs text-muted mt-0.5 whitespace-nowrap">
                            Fee: {s.feeSats} sats
                          </div>
                        </>
                      ) : s.amountSats ? (
                        <div className="text-sm text-muted whitespace-nowrap">
                          {s.amountSats.toLocaleString()} sats
                        </div>
                      ) : (
                        <div className="text-sm text-muted">-</div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
