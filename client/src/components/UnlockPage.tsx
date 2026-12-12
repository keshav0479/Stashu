import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { useParams, Link } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  Zap,
  Key,
  Copy,
  Check,
  RefreshCw,
  ExternalLink,
  LockOpen,
  Download,
  ShieldAlert,
  ShieldCheck,
  Clock,
} from 'lucide-react';
import { SiteHeader } from './SiteHeader';
import { LoadingPage, StatePage } from './StatePage';
import { FileArt, OpenedArt, StateArt } from './art';
import { StageList } from './StageList';
import './pages.css';
import { pendingTokenKey, useUnlock } from '../lib/useUnlock';
import { createPayInvoice, checkPayStatus } from '../lib/api';
import { verifyGeneratedPreviewBundle } from '../lib/verifiedPreview';
import { STASH_BLOB_FORMAT } from '../lib/stashPackage';
import type { StashProofSecret, TextPreviewMetadata } from '../../../shared/types';

type PayTab = 'lightning' | 'cashu';

function formatWindow(seconds: number): string {
  const days = Math.max(1, Math.round(seconds / 86_400));
  return `${days} day${days === 1 ? '' : 's'}`;
}

function formatDeadline(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function UnlockPage() {
  const { id } = useParams<{ id: string }>();
  const unlock = useUnlock(id || '');
  const [token, setToken] = useState('');
  const [tab, setTab] = useState<PayTab>('lightning');

  // Lightning payment state
  const [invoice, setInvoice] = useState<string | null>(null);
  const [lnLoading, setLnLoading] = useState(false);
  const [lnError, setLnError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showVerificationDetails, setShowVerificationDetails] = useState(false);
  const [proofRootCopied, setProofRootCopied] = useState(false);
  const [timeLeft, setTimeLeft] = useState<number | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const previewVerification = useMemo(
    () => verifyGeneratedPreviewBundle(unlock.stash?.generatedPreview, unlock.stash?.previewProof),
    [unlock.stash?.generatedPreview, unlock.stash?.previewProof]
  );
  const generatedPreview = unlock.stash?.generatedPreview;
  const previewStats = useMemo(() => {
    if (!generatedPreview || generatedPreview.kind !== 'text-peek') {
      return null;
    }

    const metadata = generatedPreview.metadata as TextPreviewMetadata;
    const percent =
      generatedPreview.fileSize > 0
        ? Math.round((metadata.previewBytes / generatedPreview.fileSize) * 1000) / 10
        : 0;

    return {
      bytes: metadata.previewBytes,
      lines: metadata.linesIncluded,
      percent,
    };
  }, [generatedPreview]);
  const previewProofInvalid = previewVerification.state === 'invalid';
  const legacyTextPeek =
    unlock.stash?.generatedPreview?.kind === 'text-peek' &&
    (unlock.stash.blobFormat !== STASH_BLOB_FORMAT ||
      unlock.stash.previewProof?.version !== 'stashu-preview-v2' ||
      unlock.stash.previewProof.sealedBlobSha256 !== unlock.stash.blobSha256);

  useEffect(() => {
    if (id) {
      unlock.loadStash();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, unlock.loadStash]);

  // The server writes this stash's title into <title> for link previews, and
  // nothing else in the app sets document.title — so mirror it here, and put
  // the default back on the way out, or the stash's name would follow the
  // visitor onto every page they navigate to from here.
  const stashTitle = unlock.stash?.title;
  useEffect(() => {
    if (stashTitle === undefined) return;
    document.title = `${stashTitle.trim() || 'Untitled stash'} · Stashu`;
    return () => {
      document.title = 'Stashu: sell a file for sats';
    };
  }, [stashTitle]);

  // A Cashu payment still being checked when the page was left: carry on with
  // the same token instead of asking for a new one.
  const resumed = useRef(false);
  useEffect(() => {
    if (unlock.status !== 'ready' || resumed.current) return;
    resumed.current = true;
    const pending = localStorage.getItem(pendingTokenKey(id || ''));
    if (!pending) return;
    setTab('cashu');
    setToken(pending);
    unlock.submitToken(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlock.status]);

  // After stash loads, try to recover a previous payment via claim token
  const claimAttempted = useRef(false);
  useEffect(() => {
    claimAttempted.current = false;
  }, [id]);
  useEffect(() => {
    if ((unlock.status === 'ready' || unlock.status === 'claiming') && !claimAttempted.current) {
      claimAttempted.current = true;
      unlock.tryClaimToken();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlock.status, unlock.tryClaimToken]);

  // Cleanup polling and timer on unmount
  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  const handleLnUnlock = useCallback(
    (data: {
      secretKey: string;
      blobUrl: string;
      blobSha256?: string;
      fileName?: string;
      claimToken?: string;
      claimExpiresAt?: number;
      previewSecret?: StashProofSecret;
    }) => {
      unlock.submitLightningResult(data);
    },
    [unlock]
  );

  // Helper: start timer + polling for a given invoice session
  const startTimerAndPolling = useCallback(
    (invoiceStr: string, quoteId: string, expiresAt: number) => {
      setInvoice(invoiceStr);

      if (id) {
        sessionStorage.setItem(
          `stashu-invoice-${id}`,
          JSON.stringify({ invoice: invoiceStr, quoteId, expiresAt })
        );
      }

      // Start countdown timer
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = setInterval(() => {
        const remaining = expiresAt - Math.floor(Date.now() / 1000);
        setTimeLeft(remaining > 0 ? remaining : 0);
        if (remaining <= 0) {
          if (pollRef.current) {
            clearInterval(pollRef.current);
            pollRef.current = null;
          }
          if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
          }
          if (id) sessionStorage.removeItem(`stashu-invoice-${id}`);
        }
      }, 1000);

      // Start polling
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = setInterval(async () => {
        try {
          const status = await checkPayStatus(id!, quoteId);
          if (status.paid && status.secretKey && status.blobUrl) {
            if (pollRef.current) clearInterval(pollRef.current);
            if (timerRef.current) clearInterval(timerRef.current);
            pollRef.current = null;
            timerRef.current = null;
            if (id) sessionStorage.removeItem(`stashu-invoice-${id}`);
            handleLnUnlock({
              secretKey: status.secretKey,
              blobUrl: status.blobUrl,
              blobSha256: status.blobSha256,
              fileName: status.fileName,
              claimToken: status.claimToken,
              claimExpiresAt: status.claimExpiresAt,
              previewSecret: status.previewSecret,
            });
          }
        } catch (err) {
          // Terminal server errors (e.g. mint_failed) — stop polling, show error
          if (err instanceof Error && err.message.includes('failed')) {
            if (pollRef.current) clearInterval(pollRef.current);
            if (timerRef.current) clearInterval(timerRef.current);
            pollRef.current = null;
            timerRef.current = null;
            setLnError(err.message);
          }
          // Transient errors (network blip etc.) — silently retry on next poll
        }
      }, 2500);
    },
    [id, handleLnUnlock]
  );

  const createInvoice = useCallback(async () => {
    if (!id) return;
    if (previewProofInvalid) {
      setLnError('We couldn’t check this file, so paying is off.');
      return;
    }
    setLnLoading(true);
    setLnError(null);

    try {
      const result = await createPayInvoice(id);
      startTimerAndPolling(result.invoice, result.quoteId, result.expiresAt);
    } catch (err) {
      setLnError(err instanceof Error ? err.message : 'Couldn’t make an invoice. Try again.');
    } finally {
      setLnLoading(false);
    }
  }, [id, previewProofInvalid, startTimerAndPolling]);

  const startOrResumeInvoice = useCallback(() => {
    if (id) {
      try {
        const saved = sessionStorage.getItem(`stashu-invoice-${id}`);
        if (saved) {
          const parsed = JSON.parse(saved);
          const remaining = parsed.expiresAt - Math.floor(Date.now() / 1000);
          if (remaining > 10) {
            // Resume polling the existing invoice
            startTimerAndPolling(parsed.invoice, parsed.quoteId, parsed.expiresAt);
            return;
          }
          // Expired — clean up
          sessionStorage.removeItem(`stashu-invoice-${id}`);
        }
      } catch {
        // Corrupted storage — ignore
      }
    }

    createInvoice();
  }, [id, createInvoice, startTimerAndPolling]);

  // Auto-create or resume invoice when Lightning tab is active and stash is loaded
  useEffect(() => {
    if (
      tab !== 'lightning' ||
      !unlock.stash ||
      invoice ||
      lnLoading ||
      lnError ||
      unlock.status !== 'ready' ||
      !claimAttempted.current ||
      previewProofInvalid
    ) {
      return;
    }

    // Records the invoice the mint hands back, so the extra render here is intentional.
    startOrResumeInvoice();
  }, [
    tab,
    unlock.stash,
    invoice,
    lnLoading,
    lnError,
    unlock.status,
    startOrResumeInvoice,
    previewProofInvalid,
  ]);

  const refreshInvoice = () => {
    setInvoice(null);
    setTimeLeft(null);
    setLnError(null);
    if (pollRef.current) clearInterval(pollRef.current);
    if (timerRef.current) clearInterval(timerRef.current);
    if (id) sessionStorage.removeItem(`stashu-invoice-${id}`);
    createInvoice();
  };

  const formatCountdown = (seconds: number): string => {
    if (seconds >= 3600) {
      const h = Math.floor(seconds / 3600);
      const m = Math.floor((seconds % 3600) / 60);
      const s = seconds % 60;
      return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const copyInvoice = async () => {
    if (!invoice) return;
    try {
      await navigator.clipboard.writeText(invoice);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback
    }
  };

  const copyProofRoot = async () => {
    const proofRoot = unlock.stash?.previewProof?.root;
    if (!proofRoot) return;

    try {
      await navigator.clipboard.writeText(proofRoot);
      setProofRootCopied(true);
      setTimeout(() => setProofRootCopied(false), 2000);
    } catch {
      // fallback
    }
  };

  const shortHash = (hash: string): string => `${hash.slice(0, 12)}…${hash.slice(-12)}`;

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const busy = unlock.status === 'unlocking' || unlock.status === 'decrypting';
  const unit = unlock.stash?.priceSats === 1 ? 'sat' : 'sats';
  const fileExt = unlock.stash?.fileName.match(/\.([a-z0-9]{1,8})$/i)?.[1];
  const fileType = fileExt ? fileExt.toUpperCase() : '';

  useEffect(() => {
    if (busy) progressRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [busy]);

  if (unlock.status === 'loading') {
    return <LoadingPage label="Loading stash…" />;
  }

  // Checking previous payment via claim token (covers both the API call and file decryption)
  if (unlock.status === 'claiming' || (unlock.status === 'decrypting' && !invoice && !token)) {
    return (
      <LoadingPage
        label={unlock.status === 'claiming' ? 'Checking previous payment…' : 'Unlocking your file…'}
      />
    );
  }

  // Error loading stash
  if (unlock.status === 'error' && !unlock.stash) {
    return (
      <StatePage
        art={<StateArt kind="lost" />}
        title="We can’t open this stash."
        actions={
          <>
            {unlock.error !== 'Stash not found' && (
              <button onClick={() => window.location.reload()} className="btn-primary">
                Try again
              </button>
            )}
            <Link to="/" className="text-link max-[480px]:min-h-11">
              Go home
            </Link>
          </>
        }
      >
        <p>{unlock.error || 'It may have been removed, or the link is wrong.'}</p>
      </StatePage>
    );
  }

  // Success state - file ready to download
  if (unlock.status === 'done') {
    return (
      <StatePage
        art={<OpenedArt />}
        title={
          <>
            Unlocked. <em>It’s yours.</em>
          </>
        }
      >
        <p>{unlock.stash?.title}</p>

        <button onClick={() => unlock.download()} className="btn-primary w-full">
          <Download className="w-5 h-5" />
          Download file
        </button>

        {unlock.claimExpiresAt && (
          <p className="buy-note justify-center">
            <Clock className="h-3.5 w-3.5 shrink-0" />
            You can download it again in this browser until {formatDeadline(unlock.claimExpiresAt)}.
          </p>
        )}
        {unlock.stash?.previewProof && (
          <div className="panel mt-8 p-4 text-left">
            <div className="mb-2 flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-success" />
              <p className="font-semibold text-success">File checked</p>
            </div>
            <p className="text-sm text-muted">
              Your browser checked this is the file the seller sealed.
            </p>
            <button
              type="button"
              onClick={() => setShowVerificationDetails((value) => !value)}
              aria-expanded={showVerificationDetails}
              className="mt-3 text-sm font-medium text-success underline underline-offset-4 max-[480px]:min-h-11"
            >
              {showVerificationDetails ? 'Hide details' : 'Details'}
            </button>

            {showVerificationDetails && (
              <div className="soft-appear mt-4 space-y-3 rounded-lg border border-success/25 bg-paper p-3">
                <div className="grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <p className="text-xs text-muted">Preview proof</p>
                    <p className="font-medium text-success">Verified</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted">Unlocked file</p>
                    <p className="font-medium text-success">Matched</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted">File size</p>
                    <p className="font-medium text-ink">{formatFileSize(unlock.stash.fileSize)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted">Sample</p>
                    <p className="font-medium text-ink">
                      {previewStats
                        ? `${previewStats.lines} line${previewStats.lines === 1 ? '' : 's'} / ${previewStats.percent}%`
                        : 'None'}
                    </p>
                  </div>
                </div>

                <div>
                  <p className="mb-1 text-xs text-muted">Proof root</p>
                  <div className="flex items-center justify-between gap-3">
                    <code className="truncate font-mono text-xs text-ink">
                      {shortHash(unlock.stash.previewProof.root)}
                    </code>
                    <button
                      type="button"
                      onClick={copyProofRoot}
                      className="shrink-0 rounded-md border border-line px-2 py-1 text-xs text-ink transition-colors hover:border-success hover:text-success max-[480px]:min-h-11 max-[480px]:min-w-11"
                    >
                      {proofRootCopied ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>

                {unlock.blobSha256 && (
                  <div>
                    <p className="mb-1 text-xs text-muted">File hash (SHA-256)</p>
                    <code className="block truncate font-mono text-xs text-ink">
                      {shortHash(unlock.blobSha256)}
                    </code>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </StatePage>
    );
  }

  // Re-download window ended — buyer paid before, but the claim token has expired
  if (unlock.status === 'expired') {
    return (
      <StatePage
        art={<StateArt kind="expired" />}
        title="Your download time is over."
        actions={
          <button onClick={() => unlock.payAgain()} className="btn-primary">
            <LockOpen className="w-5 h-5" />
            Pay {unlock.stash?.priceSats.toLocaleString()} {unit} again
          </button>
        }
      >
        {unlock.stash?.title && <p className="mb-0!">{unlock.stash.title}</p>}
        <p>To get the file again, pay once more.</p>
      </StatePage>
    );
  }

  const peekTone =
    previewVerification.state === 'invalid' ? 'is-invalid' : legacyTextPeek ? 'is-warning' : '';

  // Main unlock form
  return (
    <div className="page">
      <SiteHeader compact />
      <main className="page-main buy-layout">
        <div className="min-w-0">
          {previewProofInvalid ? (
            <StateArt className="buy-art" kind="broken" />
          ) : (
            <FileArt className="buy-art" fileName={unlock.stash?.fileName} />
          )}
          <h1 className="page-title">{unlock.stash?.title}</h1>
          {unlock.stash?.description && <p className="page-lede">{unlock.stash.description}</p>}

          {unlock.stash && (
            <p className="buy-line">
              <strong>
                {unlock.stash.priceSats.toLocaleString()}
                <small>{unit}</small>
              </strong>
              <span>{formatFileSize(unlock.stash.fileSize)}</span>
              {fileType && <span>{fileType} file</span>}
            </p>
          )}
          {!previewProofInvalid && (
            <a href="#pay" className="btn-primary pay-jump">
              Pay {unlock.stash?.priceSats.toLocaleString()} {unit}
            </a>
          )}
          {unlock.stash && (
            <p className="buy-note">
              <Clock className="h-3.5 w-3.5 shrink-0" />
              After paying, you can download it again in this browser for{' '}
              {formatWindow(unlock.stash.downloadWindowSeconds)}.
            </p>
          )}

          {unlock.stash?.generatedPreview &&
          previewVerification.state !== 'invalid' &&
          !legacyTextPeek &&
          previewVerification.text === undefined ? (
            <p className="buy-note">No sample. Your browser checks the file after you pay.</p>
          ) : (
            unlock.stash?.generatedPreview && (
              <div className={`peek-card ${peekTone}`}>
                <div
                  className={`peek-card-head ${
                    previewVerification.state === 'invalid'
                      ? 'text-danger'
                      : legacyTextPeek
                        ? 'text-warning'
                        : 'text-success'
                  }`}
                >
                  {previewVerification.state === 'invalid' || legacyTextPeek ? (
                    <ShieldAlert className="w-4 h-4" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  {previewVerification.state === 'invalid'
                    ? 'Can’t check this file'
                    : legacyTextPeek
                      ? 'Older stash'
                      : previewVerification.text !== undefined
                        ? 'Free sample'
                        : 'No sample'}
                </div>

                <div className="peek-card-body">
                  {previewVerification.state === 'invalid' ? (
                    <p className="text-sm text-danger">
                      We couldn’t check this file, so paying is off to protect you. Ask the seller
                      for a new link.
                    </p>
                  ) : previewVerification.text !== undefined ? (
                    <>
                      <pre tabIndex={0}>{previewVerification.text || 'Empty sample'}</pre>
                      {previewStats && (
                        <p className="mt-3 text-xs text-muted">
                          {previewStats.lines} line{previewStats.lines === 1 ? '' : 's'}, about{' '}
                          {previewStats.percent}% of the file. Your browser checked it comes from
                          the locked file.
                        </p>
                      )}
                      {legacyTextPeek && (
                        <p className="mt-3 rounded-lg bg-warning-soft p-3 text-xs text-warning">
                          Older stash: the full file is only checked after you pay.
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-sm text-muted">
                      No sample. Your browser checks the file after you pay.
                    </p>
                  )}
                </div>
              </div>
            )
          )}
        </div>

        <div className="min-w-0">
          {!previewProofInvalid && (
            <div className="panel is-hero buy-pay" id="pay">
              <div className="pay-tabs" role="group" aria-label="Payment method">
                <button
                  type="button"
                  aria-pressed={tab === 'lightning'}
                  disabled={busy}
                  onClick={() => setTab('lightning')}
                >
                  <Zap className="w-4 h-4" />
                  Lightning
                </button>
                <button
                  type="button"
                  aria-pressed={tab === 'cashu'}
                  disabled={busy}
                  onClick={() => setTab('cashu')}
                >
                  <Key className="w-4 h-4" />
                  Cashu
                </button>
              </div>

              {/* Lightning Tab */}
              {tab === 'lightning' && (
                <div>
                  {lnLoading && !invoice && (
                    <div className="py-10">
                      <div className="skeleton mx-auto h-60 w-60" />
                      <p className="pay-waiting" role="status">
                        Creating Lightning invoice…
                      </p>
                    </div>
                  )}

                  {lnError && (
                    <div className="bg-danger-soft border border-danger/25 rounded-lg p-4 mb-4">
                      <p className="text-danger text-sm">{lnError}</p>
                      <button
                        onClick={createInvoice}
                        className="mt-2 text-sm font-medium text-danger underline underline-offset-4"
                      >
                        Try again
                      </button>
                    </div>
                  )}

                  {invoice && (
                    <>
                      {(timeLeft === null || timeLeft > 0) && (
                        <a
                          href={`lightning:${invoice}`}
                          className="pay-qr"
                          aria-label="Open invoice in your Lightning wallet"
                        >
                          <QRCodeSVG
                            title="Lightning invoice QR code"
                            value={invoice.toUpperCase()}
                            size={232}
                            level="M"
                            includeMargin={false}
                          />
                        </a>
                      )}

                      {/* Expiry countdown */}
                      {timeLeft !== null && timeLeft > 0 && (
                        <p className="text-center text-muted text-xs mb-3">
                          Scan with any Lightning wallet. Invoice expires in{' '}
                          <span
                            className={`tabular-nums ${timeLeft < 60 ? 'text-danger font-bold' : ''}`}
                          >
                            {formatCountdown(timeLeft)}
                          </span>
                        </p>
                      )}

                      {/* Expired state */}
                      {timeLeft !== null && timeLeft <= 0 && (
                        <div className="text-center">
                          <p className="text-danger text-sm mb-3">Invoice expired</p>
                          <button onClick={refreshInvoice} className="btn-primary">
                            <RefreshCw className="w-4 h-4" />
                            New invoice
                          </button>
                        </div>
                      )}

                      {/* Not expired — show action buttons */}
                      {(timeLeft === null || timeLeft > 0) && (
                        <>
                          <div className="grid grid-cols-2 gap-2">
                            <a href={`lightning:${invoice}`} className="btn-quiet">
                              <ExternalLink className="w-4 h-4" />
                              Open wallet
                            </a>
                            <button onClick={copyInvoice} className="btn-quiet">
                              {copied ? (
                                <>
                                  <Check className="w-4 h-4 text-success" />
                                  <span className="text-success">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-4 h-4" />
                                  Copy invoice
                                </>
                              )}
                            </button>
                          </div>

                          <p className="pay-waiting" role="status">
                            <i aria-hidden="true" />
                            Waiting for payment…
                          </p>
                          <p className="pay-help">Keep this page open. It unlocks by itself.</p>
                        </>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* Cashu Tab */}
              {tab === 'cashu' && (
                <div>
                  <label htmlFor="cashu-token" className="block text-sm font-medium mb-2">
                    Paste your Cashu token
                  </label>
                  <textarea
                    id="cashu-token"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="cashu…"
                    rows={5}
                    disabled={busy}
                    spellCheck={false}
                    className="input-field font-mono text-sm resize-none disabled:opacity-50"
                  />
                  <p className="text-muted text-xs mt-2 mb-5">
                    It must be worth exactly {unlock.stash?.priceSats.toLocaleString()} {unit}. Get
                    tokens from{' '}
                    <a
                      href="https://nutstash.app"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-brand underline"
                    >
                      Nutstash
                    </a>{' '}
                    or{' '}
                    <a
                      href="https://www.minibits.cash"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-brand underline"
                    >
                      Minibits
                    </a>
                    .
                  </p>

                  <button
                    onClick={() => unlock.submitToken(token)}
                    disabled={!token.trim() || busy}
                    className="btn-primary w-full"
                  >
                    {busy ? 'Paying…' : `Pay ${unlock.stash?.priceSats.toLocaleString()} ${unit}`}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Error Display (shared) */}
          {unlock.error && !previewProofInvalid && (
            <div
              role="alert"
              className="mt-6 bg-danger-soft border border-danger/25 rounded-lg p-4"
            >
              <p className="text-danger text-sm">{unlock.error}</p>
            </div>
          )}

          {/* Progress Display (shared) */}
          {busy && (
            <div ref={progressRef} className="mt-6 bg-surface border border-line rounded-lg p-5">
              <StageList
                stages={['Checking your payment', 'Decrypting in your browser']}
                current={unlock.status === 'unlocking' ? 0 : 1}
              />
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
