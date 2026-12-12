import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Copy,
  Settings,
  Zap,
  History,
  Link as LinkIcon,
  QrCode,
  Store,
  Plus,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { getDashboard, getSettings, getSettlements, toggleStashVisibility } from '../lib/api';
import { getPublicKeyHex, getOrCreateIdentity, hasIdentity } from '../lib/identity';
import { useToast } from './useToast';
import { copyToClipboard } from '../lib/clipboard';
import { WithdrawModal } from './WithdrawModal';
import { SettlementHistoryModal } from './SettlementHistoryModal';
import { SiteHeader } from './SiteHeader';
import { StatePage } from './StatePage';
import { EmptyFolderArt, StateArt } from './art';
import './pages.css';
import type {
  DashboardResponse,
  SellerStashStats,
  SettlementLogEntry,
} from '../../../shared/types';

type LoadingState = 'loading' | 'ready' | 'error' | 'no-identity';

/** Keep long totals on a single line. DM Sans tabular digits take about 0.6em each. */
function Figure({ value }: { value: number }) {
  const text = value.toLocaleString();
  return <span style={{ fontSize: `min(1em, ${150 / text.length}cqi)` }}>{text}</span>;
}

export function DashboardPage() {
  const [state, setState] = useState<LoadingState>(() =>
    hasIdentity() ? 'loading' : 'no-identity'
  );
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showWithdraw, setShowWithdraw] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [settlements, setSettlements] = useState<SettlementLogEntry[]>([]);
  const [autoPayoutActive, setAutoPayoutActive] = useState<boolean | null>(null);
  const [qrFor, setQrFor] = useState<string | null>(null);
  const toast = useToast();

  useEffect(() => {
    if (!hasIdentity()) return;

    let cancelled = false;
    const loadDashboard = async () => {
      try {
        const pubkey = getPublicKeyHex();
        const dashboardData = await getDashboard(pubkey);
        if (!cancelled) {
          setData(dashboardData);
          setState('ready');
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Couldn’t load your stashes.');
          setState('error');
        }
      }
    };

    async function loadSettlements() {
      try {
        const pubkey = getPublicKeyHex();
        const result = await getSettlements(pubkey);
        setSettlements(result);
      } catch {
        // Settlement history is optional, don't block on errors
      }
    }

    loadDashboard();
    loadSettlements();
    // Only feeds the payout nudge, so a failure just leaves it hidden.
    (async () => {
      try {
        const settings = await getSettings(getPublicKeyHex());
        if (!cancelled) {
          setAutoPayoutActive(
            settings.lnAddress.trim() !== '' && settings.autoWithdrawThreshold > 0
          );
        }
      } catch {
        // leaves the nudge hidden
      }
    })();

    // Poll for updates every 30 seconds
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadDashboard();
        loadSettlements();
      }
    }, 30_000);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  const refreshDashboard = async () => {
    try {
      const pubkey = getPublicKeyHex();
      const dashboardData = await getDashboard(pubkey);
      setData(dashboardData);
    } catch {
      // silently fail on refresh
    }
  };

  const copyAllTokens = async () => {
    if (!data?.earnings.tokens.length) return;

    // Join all tokens with newlines for easy pasting
    const allTokens = data.earnings.tokens.join('\n\n');
    const success = await copyToClipboard(allTokens);

    if (success) {
      toast.showToast(
        `Copied ${data.earnings.tokens.length} Cashu ${data.earnings.tokens.length === 1 ? 'token' : 'tokens'}`,
        'success'
      );
    } else {
      toast.showToast('Couldn’t copy the tokens', 'error');
    }
  };

  const formatDate = (timestamp: number): string => {
    return new Date(timestamp * 1000).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  if (state === 'no-identity') {
    return (
      <StatePage
        art={<EmptyFolderArt />}
        title="No stashes in this browser."
        actions={
          <>
            <Link to="/sell" className="btn-primary">
              Create a stash
            </Link>
            <Link to="/restore" className="text-link">
              I have a recovery key
            </Link>
          </>
        }
      >
        <p>Create one, or restore with your recovery key.</p>
      </StatePage>
    );
  }

  if (state === 'loading') {
    return (
      <div className="page">
        <SiteHeader compact />
        <main className="page-main" aria-busy="true">
          <div className="skeleton h-3 w-24 mb-4" />
          <div className="skeleton h-12 w-64 mb-10" />
          <div className="skeleton h-32 w-full mb-14" />
          {[1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-16 w-full mb-3" style={{ opacity: 1 - i * 0.25 }} />
          ))}
        </main>
      </div>
    );
  }

  if (state === 'error') {
    return (
      <StatePage
        art={<StateArt kind="lost" />}
        title="Your stashes didn’t load."
        actions={
          <button onClick={() => window.location.reload()} className="btn-primary">
            Try again
          </button>
        }
      >
        <p>{error}</p>
      </StatePage>
    );
  }

  const hasEarnings = data && data.earnings.totalSats > 0;
  const hasStashes = data && data.stashes.length > 0;

  // Calculate Gross Revenue (sum of all stash earnings)
  const totalRevenue = data?.stashes.reduce((sum, s) => sum + s.totalEarned, 0) || 0;
  // Current Balance (unclaimed)
  const availableBalance = data?.earnings.totalSats || 0;

  return (
    <div className="page">
      <SiteHeader compact />
      <main className="page-main">
        <div className="page-head">
          <div>
            <h1 className="page-title">Your stashes</h1>
          </div>
          <div className="flex items-center gap-2">
            {data?.storefrontEnabled && (
              <button
                onClick={async () => {
                  const { npub } = getOrCreateIdentity();
                  const url = `${window.location.origin}/p/${npub}`;
                  const success = await copyToClipboard(url);
                  if (success) {
                    toast.showToast('Storefront link copied', 'success');
                  } else {
                    toast.showToast('Couldn’t copy the link', 'error');
                  }
                }}
                className="icon-button"
                title="Copy storefront link"
                aria-label="Copy storefront link"
              >
                <LinkIcon className="w-5 h-5" />
              </button>
            )}
            <Link to="/settings" className="icon-button" title="Settings" aria-label="Settings">
              <Settings className="w-5 h-5" />
            </Link>
            {hasStashes && (
              <Link to="/sell" className="btn-primary">
                <Plus className="h-4 w-4" />
                New stash
              </Link>
            )}
          </div>
        </div>

        <section className="ledger" aria-label="Earnings">
          <div className="ledger-cell">
            <img alt="" src="/art/valley/sats.webp" width={86} height={86} />
            <p className="ledger-label">
              Total earned
              <button
                onClick={() => setShowHistory(true)}
                className="p-1 -my-1 rounded hover:text-brand transition-colors"
                title="Withdrawals"
                aria-label="Withdrawals"
              >
                <History className="w-4 h-4" />
              </button>
            </p>
            <p className="ledger-value">
              <Figure value={totalRevenue} />
              <small>sats</small>
            </p>
          </div>
          <div className="ledger-cell">
            <img alt="" src="/art/valley/chest.webp" width={86} height={86} />
            <p className="ledger-label">Ready to withdraw</p>
            <p className="ledger-value">
              <Figure value={availableBalance} />
              <small>sats</small>
            </p>
            {hasEarnings && (
              <p className="text-xs mt-1 text-muted">
                {data!.earnings.tokens.length} unclaimed{' '}
                {data!.earnings.tokens.length === 1 ? 'token' : 'tokens'}
              </p>
            )}
          </div>
          {(availableBalance > 0 || data!.earnings.tokens.length > 0) && (
            <div className="ledger-actions">
              {availableBalance > 0 && (
                <button onClick={() => setShowWithdraw(true)} className="btn-primary">
                  <Zap className="w-4 h-4" />
                  Withdraw
                </button>
              )}
              {data!.earnings.tokens.length > 0 && (
                <button onClick={copyAllTokens} className="btn-quiet">
                  <Copy className="w-4 h-4" />
                  Copy tokens
                </button>
              )}
            </div>
          )}
        </section>
        <p className="ledger-note">
          This server holds your earnings until you withdraw them.{' '}
          <a
            href="https://github.com/keshav0479/Stashu#security-model"
            target="_blank"
            rel="noopener noreferrer"
          >
            Security model
          </a>
          {autoPayoutActive === false && (
            <Link to="/settings" className="ledger-nudge">
              Get paid automatically
            </Link>
          )}
        </p>

        {!hasStashes ? (
          <div className="empty-box">
            <EmptyFolderArt />
            <h2>Nothing stashed yet.</h2>
            <p>Your files and their sales will show up here.</p>
            <Link to="/sell" className="btn-primary">
              <Plus className="h-4 w-4" />
              Create your first stash
            </Link>
          </div>
        ) : (
          <div className="stash-grid">
            {data!.stashes.map((stash: SellerStashStats) => {
              const url = `${window.location.origin}/s/${stash.id}`;
              const showQr = qrFor === stash.id;
              return (
                <article key={stash.id} className="stash-card">
                  <div className="stash-card-top">
                    <img src="/art/valley/folder.webp" alt="" />
                    <div className="min-w-0">
                      <h2 title={stash.title}>{stash.title}</h2>
                      <p className="stash-row-meta">
                        {formatDate(stash.createdAt)} · {stash.priceSats.toLocaleString()}{' '}
                        {stash.priceSats === 1 ? 'sat' : 'sats'}
                      </p>
                    </div>
                  </div>

                  {showQr ? (
                    <div className="stash-qr">
                      <QRCodeSVG value={url} size={148} level="M" title="Stash link QR code" />
                      <p>Scan to open this stash.</p>
                    </div>
                  ) : (
                    <dl className="stash-stats">
                      <div>
                        <dt>Sales</dt>
                        <dd>
                          <Figure value={stash.unlockCount} />
                        </dd>
                      </div>
                      <div>
                        <dt>Earned</dt>
                        <dd>
                          <Figure value={stash.totalEarned} />
                        </dd>
                      </div>
                    </dl>
                  )}

                  <div className="stash-card-actions">
                    <button
                      onClick={async () => {
                        const success = await copyToClipboard(url);
                        if (success) {
                          toast.showToast('Link copied', 'success');
                        } else {
                          toast.showToast('Couldn’t copy the link', 'error');
                        }
                      }}
                      className="btn-quiet flex-1"
                      aria-label={`Copy link to ${stash.title}`}
                    >
                      <LinkIcon className="w-4 h-4" />
                      Copy link
                    </button>
                    <button
                      onClick={() => setQrFor(showQr ? null : stash.id)}
                      aria-pressed={showQr}
                      className={`icon-button ${showQr ? 'is-on' : ''}`}
                      title="Show QR code"
                      aria-label={`Show QR code for ${stash.title}`}
                    >
                      <QrCode className="w-5 h-5" />
                    </button>
                    <button
                      onClick={async () => {
                        const newValue = !stash.showInStorefront;
                        try {
                          await toggleStashVisibility(stash.id, newValue);
                          stash.showInStorefront = newValue;
                          setData({ ...data! });
                          toast.showToast(
                            newValue ? 'Shown in storefront' : 'Hidden from storefront',
                            'success'
                          );
                        } catch {
                          toast.showToast('Couldn’t update. Try again.', 'error');
                        }
                      }}
                      disabled={!data!.storefrontEnabled}
                      className={`icon-button ${
                        data!.storefrontEnabled && stash.showInStorefront ? 'is-on' : ''
                      }`}
                      title={
                        !data!.storefrontEnabled
                          ? 'Turn on your storefront in Settings first'
                          : stash.showInStorefront
                            ? 'In storefront. Click to hide.'
                            : 'Not in storefront. Click to show.'
                      }
                      aria-label={`${stash.showInStorefront ? 'Hide' : 'Show'} ${stash.title} in storefront`}
                    >
                      <Store className="w-5 h-5" />
                    </button>
                    <Link
                      to={`/s/${stash.id}`}
                      className="icon-button"
                      title="Open buyer page"
                      aria-label={`Open buyer page for ${stash.title}`}
                    >
                      <ArrowUpRight className="w-5 h-5" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Settlement History Modal */}
      {showHistory && (
        <SettlementHistoryModal settlements={settlements} onClose={() => setShowHistory(false)} />
      )}

      {/* Withdraw Modal */}
      {showWithdraw && data && (
        <WithdrawModal
          totalSats={data.earnings.totalSats}
          onClose={() => setShowWithdraw(false)}
          onSuccess={refreshDashboard}
        />
      )}
    </div>
  );
}
