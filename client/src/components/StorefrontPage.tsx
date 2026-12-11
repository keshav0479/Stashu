import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { SiteHeader } from './SiteHeader';
import { StatePage } from './StatePage';
import { EmptyFolderArt, StateArt } from './art';
import './pages.css';
import { decode } from 'nostr-tools/nip19';
import { getSellerStorefront } from '../lib/api';
import type { StashPublicInfo } from '../../../shared/types';

type LoadingState = 'loading' | 'ready' | 'error' | 'not-enabled' | 'not-found';

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Decode npub to hex pubkey. Returns null if invalid. */
function npubToHex(npub: string): string | null {
  try {
    const decoded = decode(npub);
    if (decoded.type !== 'npub') return null;
    return decoded.data as string;
  } catch {
    return null;
  }
}

export function StorefrontPage() {
  const { npub } = useParams<{ npub: string }>();
  const [state, setState] = useState<LoadingState>('loading');
  const [stashes, setStashes] = useState<StashPublicInfo[]>([]);
  const [error, setError] = useState<string | null>(null);

  const hexPubkey = npub ? npubToHex(npub) : null;

  useEffect(() => {
    if (!hexPubkey) {
      // Defer state update to avoid synchronous setState in effect body
      const id = requestAnimationFrame(() => setState('not-found'));
      return () => cancelAnimationFrame(id);
    }

    let cancelled = false;

    getSellerStorefront(hexPubkey)
      .then((data) => {
        if (!cancelled) {
          setStashes(data);
          setState('ready');
        }
      })
      .catch((err) => {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : 'Couldn’t load the storefront.';
          if (msg === 'Storefront is not enabled') {
            setState('not-enabled');
          } else if (msg === 'Seller not found') {
            setState('not-found');
          } else {
            setError(msg);
            setState('error');
          }
        }
      });

    return () => {
      cancelled = true;
    };
  }, [hexPubkey]);

  if (state === 'loading') {
    return (
      <div className="page">
        <SiteHeader compact />
        <main className="page-main" aria-busy="true">
          <div className="skeleton h-3 w-24 mb-4" />
          <div className="skeleton h-12 w-56 mb-10" />
          <div className="shop-grid">
            {[1, 2, 3].map((i) => (
              <div key={i} className="skeleton h-64" style={{ opacity: 1 - i * 0.25 }} />
            ))}
          </div>
        </main>
      </div>
    );
  }

  // Seller not found (invalid npub or never used Stashu)
  if (state === 'not-found') {
    return (
      <StatePage
        art={<StateArt kind="lost" />}
        title="We can’t find this seller."
        actions={
          <Link to="/" className="btn-primary">
            Go home
          </Link>
        }
      >
        <p>The link may be wrong, or this seller has never used Stashu.</p>
      </StatePage>
    );
  }

  if (state === 'not-enabled') {
    return (
      <StatePage
        art={<StateArt kind="closed" />}
        title="This storefront is closed."
        actions={
          <Link to="/" className="btn-primary">
            Go home
          </Link>
        }
      />
    );
  }

  if (state === 'error') {
    return (
      <StatePage
        art={<StateArt kind="lost" />}
        title="The storefront didn’t load."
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

  // Short npub for display
  const shortNpub = npub ? `${npub.slice(0, 10)}…${npub.slice(-4)}` : '';

  return (
    <div className="page">
      <SiteHeader compact />
      <main className="page-main">
        <div className="page-head">
          <div className="seller-plate">
            <span className="seller-avatar" aria-hidden="true">
              <img src="/art/sticker.webp" alt="" />
              <img src="/art/acorn.webp" alt="" />
            </span>
            <div>
              <h1 className="page-title">Stashes</h1>
              <p className="npub-chip" title={npub}>
                <span className="sr-only">Seller </span>
                {shortNpub}
              </p>
            </div>
          </div>
        </div>

        {stashes.length === 0 ? (
          <div className="empty-box">
            <EmptyFolderArt />
            <h2>Nothing for sale yet.</h2>
          </div>
        ) : (
          <div className="shop-grid">
            {stashes.map((stash) => (
              <Link key={stash.id} to={`/s/${stash.id}`} className="shop-card">
                <div className="shop-card-cover">
                  {stash.previewUrl ? (
                    <img src={stash.previewUrl} alt="" />
                  ) : (
                    <StateArt kind="locked" />
                  )}
                </div>
                <div className="shop-card-body">
                  <h2>{stash.title}</h2>
                  {stash.description && (
                    <p className="text-muted text-sm mt-1 line-clamp-2">{stash.description}</p>
                  )}
                  <div className="shop-card-foot">
                    <span>
                      <strong>{stash.priceSats.toLocaleString()}</strong>{' '}
                      {stash.priceSats === 1 ? 'sat' : 'sats'}
                    </span>
                    <span>{formatFileSize(stash.fileSize)}</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
