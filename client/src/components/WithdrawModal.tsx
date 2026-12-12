import { useEffect, useRef, useState } from 'react';
import { Zap, X, AlertTriangle, Check, Loader2 } from 'lucide-react';
import { getWithdrawQuote, executeWithdraw, resolveLnAddress } from '../lib/api';
import { getPublicKeyHex } from '../lib/identity';
import { useToast } from './useToast';
import { keepTabInside } from '../lib/focusTrap';

interface WithdrawModalProps {
  totalSats: number;
  onClose: () => void;
  onSuccess: () => void;
}

type Step = 'input' | 'confirm' | 'processing' | 'done';

export function WithdrawModal({ totalSats, onClose, onSuccess }: WithdrawModalProps) {
  const [step, setStep] = useState<Step>('input');
  const [invoice, setInvoice] = useState('');
  const [resolvedInvoice, setResolvedInvoice] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quote, setQuote] = useState<{
    totalSats: number;
    feeSats: number;
    invoiceAmountSats: number;
  } | null>(null);
  const [result, setResult] = useState<{
    feeSats: number;
    preimage: string;
    destination: string;
  } | null>(null);
  const toast = useToast();
  const dialogRef = useRef<HTMLDivElement>(null);

  const isLnAddress = (input: string) => input.includes('@') && input.includes('.');

  const handleGetQuote = async () => {
    const input = invoice.trim();
    if (!input) {
      setError('Paste a Lightning invoice or address.');
      return;
    }

    setError(null);
    let bolt11 = input;

    if (isLnAddress(input)) {
      // Lightning address flow: two-step resolution
      // Step 1: Resolve for full balance to learn the fee
      setResolving(true);
      try {
        const tempResolved = await resolveLnAddress(input, totalSats);
        const pubkey = getPublicKeyHex();
        const tempQuote = await getWithdrawQuote(pubkey, tempResolved.invoice);

        const netAmount = totalSats - tempQuote.feeSats;
        if (netAmount <= 0) {
          setResolving(false);
          setError(`Not enough to cover the ${tempQuote.feeSats} sat fee.`);
          return;
        }

        // Step 2: Re-resolve for the correct net amount
        const finalResolved = await resolveLnAddress(input, netAmount);
        bolt11 = finalResolved.invoice;
        setResolvedInvoice(bolt11);

        // Get final quote (fee may differ slightly for the smaller amount)
        const finalQuote = await getWithdrawQuote(pubkey, bolt11);
        setQuote(finalQuote);
        setStep('confirm');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Couldn’t reach that Lightning address.');
      } finally {
        setResolving(false);
      }
      return;
    }

    // BOLT11 invoice flow
    if (!input.toLowerCase().startsWith('lnbc')) {
      setError('That’s not a Lightning invoice (lnbc…) or address (you@wallet.com).');
      return;
    }

    setResolving(true);
    try {
      const pubkey = getPublicKeyHex();
      const quoteData = await getWithdrawQuote(pubkey, bolt11);

      // Validate: invoice amount + fee must not exceed balance
      const needed = quoteData.invoiceAmountSats + quoteData.feeSats;
      if (needed > quoteData.totalSats) {
        const maxWithdrawable = quoteData.totalSats - quoteData.feeSats;
        if (maxWithdrawable <= 0) {
          setError(`Not enough to cover the ${quoteData.feeSats} sat fee.`);
        } else {
          setError(
            `With the ${quoteData.feeSats} sat fee, the most you can withdraw is ${maxWithdrawable} sats. Make an invoice for ${maxWithdrawable} or less.`
          );
        }
        return;
      }

      setQuote(quoteData);
      setStep('confirm');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t check the fee. Try again.');
    } finally {
      setResolving(false);
    }
  };

  const handleWithdraw = async () => {
    setStep('processing');
    setError(null);

    try {
      const pubkey = getPublicKeyHex();
      const input = invoice.trim();
      // Use resolved invoice (from Lightning address) if available, otherwise raw input
      const bolt11 = resolvedInvoice || input;
      // If input was an address, pass it. Otherwise undefined.
      const lnAddress = isLnAddress(input) ? input : undefined;

      const withdrawResult = await executeWithdraw(pubkey, bolt11, lnAddress);

      // If no LN address, use truncated invoice as destination
      const destination =
        lnAddress || `${bolt11.substring(0, 12)}...${bolt11.substring(bolt11.length - 12)}`;

      setResult({
        feeSats: withdrawResult.feeSats,
        preimage: withdrawResult.preimage,
        destination,
      });
      setStep('done');
      toast.showToast('Withdrawn', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Withdrawal failed');
      setStep('confirm');
    }
  };

  const handleClose = () => {
    if (step === 'done') {
      onSuccess();
    }
    onClose();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && step !== 'processing') handleClose();
      keepTabInside(event, dialogRef.current);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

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
        if (event.target === event.currentTarget && step !== 'processing') handleClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Withdraw"
        className="bg-surface border-2 border-[var(--outline)] rounded-2xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-6 shadow-[0_6px_0_var(--shadow)]"
      >
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-warning-soft rounded-xl flex items-center justify-center">
              <Zap className="w-5 h-5 text-warning" />
            </div>
            <h2 className="modal-title">Withdraw</h2>
          </div>
          {step !== 'processing' && (
            <button
              onClick={handleClose}
              aria-label="Close"
              className="grid h-11 w-11 place-items-center hover:bg-sunken rounded-lg transition-colors"
            >
              <X className="w-5 h-5 text-muted" />
            </button>
          )}
        </div>

        {/* Step 1: Invoice Input */}
        {step === 'input' && (
          <>
            <div className="bg-surface border border-line rounded-xl p-4 mb-4">
              <p className="text-ink text-sm">
                Available: <strong className="text-brand">{totalSats.toLocaleString()} sats</strong>
              </p>
            </div>

            <label htmlFor="withdraw-invoice" className="block text-sm font-medium text-ink mb-2">
              Lightning invoice or address
            </label>
            <textarea
              id="withdraw-invoice"
              value={invoice}
              onChange={(e) => setInvoice(e.target.value)}
              placeholder="lnbc… or you@wallet.com"
              rows={3}
              className="w-full bg-paper border border-line rounded-xl p-4 text-warning font-mono text-sm placeholder-muted focus:border-warning resize-none mb-4"
            />

            {error && (
              <div className="bg-danger-soft border border-danger/25 rounded-xl p-3 mb-4">
                <p className="text-danger text-sm">{error}</p>
              </div>
            )}

            <button
              onClick={handleGetQuote}
              disabled={!invoice.trim() || resolving}
              className="btn-primary w-full"
            >
              {resolving && isLnAddress(invoice.trim()) ? (
                <span className="flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Checking address…
                </span>
              ) : (
                'Check fee'
              )}
            </button>
          </>
        )}

        {/* Step 2: Confirm */}
        {step === 'confirm' && quote && (
          <>
            <div className="space-y-3 mb-6">
              <div className="flex justify-between items-center py-3 border-b border-line">
                <span className="text-muted">Available balance</span>
                <span className="text-ink font-semibold">
                  {quote.totalSats.toLocaleString()} sats
                </span>
              </div>
              <div className="flex justify-between items-center py-3 border-b border-line">
                <span className="text-muted">Lightning fee (estimate)</span>
                <span className="text-danger font-semibold">−{quote.feeSats} sats</span>
              </div>
              <div className="flex justify-between items-center py-3">
                <span className="text-ink font-medium">You receive</span>
                <span className="text-warning font-bold text-lg">
                  {quote.invoiceAmountSats.toLocaleString()} sats
                </span>
              </div>
              {quote.totalSats - quote.invoiceAmountSats - quote.feeSats > 0 && (
                <div className="flex justify-between items-center py-3 border-t border-line">
                  <span className="text-muted">Stays in your balance (about)</span>
                  <span className="text-ink font-semibold">
                    {(quote.totalSats - quote.invoiceAmountSats - quote.feeSats).toLocaleString()}{' '}
                    sats
                  </span>
                </div>
              )}
            </div>

            {error && (
              <div className="bg-danger-soft border border-danger/25 rounded-xl p-3 mb-4">
                <p className="text-danger text-sm">{error}</p>
              </div>
            )}

            <div className="bg-warning-soft border border-warning/25 rounded-xl p-3 mb-6 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-warning" />
              <p className="text-warning text-sm">
                {resolvedInvoice ? 'This sends your whole balance.' : 'This pays the invoice.'} It
                can’t be undone.
              </p>
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => {
                  setStep('input');
                  setError(null);
                }}
                className="btn-quiet flex-1"
              >
                Back
              </button>
              <button onClick={handleWithdraw} className="btn-primary flex-1">
                <Zap className="w-4 h-4" />
                Withdraw
              </button>
            </div>
          </>
        )}

        {/* Step 3: Processing */}
        {step === 'processing' && (
          <div className="text-center py-8">
            <Loader2 className="w-12 h-12 text-warning animate-spin mx-auto mb-4" />
            <p className="text-ink font-semibold mb-2">Sending…</p>
            <p className="text-muted text-sm">This can take a few seconds. Keep this open.</p>
          </div>
        )}

        {/* Step 4: Done */}
        {step === 'done' && result && (
          <div className="text-center py-4">
            <div className="w-16 h-16 mx-auto mb-4 bg-success-soft rounded-2xl flex items-center justify-center">
              <Check className="w-8 h-8 text-success" />
            </div>
            <h3 className="text-2xl font-bold text-ink mb-2">Sent</h3>
            <p className="text-muted mb-6">The sats are in your Lightning wallet.</p>

            <div className="bg-surface border border-line rounded-xl p-4 mb-6 text-left">
              <div className="text-sm mb-2">
                <span className="text-muted">Sent to</span>
                <p className="text-ink font-mono text-xs break-all mt-1">{result.destination}</p>
              </div>
              <div className="flex justify-between text-sm mb-2">
                <span className="text-muted">Lightning fee</span>
                <span className="text-ink">{result.feeSats} sats</span>
              </div>
              {result.preimage && (
                <div className="text-sm">
                  <span className="text-muted">Payment proof</span>
                  <p className="text-muted font-mono text-xs break-all mt-1">{result.preimage}</p>
                </div>
              )}
            </div>

            <button
              onClick={handleClose}
              className="w-full py-3 bg-success hover:bg-success/90 text-surface rounded-xl font-semibold transition-colors"
            >
              Done
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
