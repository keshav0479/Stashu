import { Link, useLocation } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { hasIdentity } from '../lib/identity';

export function SiteHeader({
  compact = false,
  bare = false,
}: {
  compact?: boolean;
  /** Logo only: for steps the visitor should finish before leaving. */
  bare?: boolean;
}) {
  const { pathname } = useLocation();
  const onBuyerPage = pathname.startsWith('/s/') || pathname.startsWith('/p/');
  const account = hasIdentity()
    ? { to: '/dashboard', label: 'Your stashes' }
    : onBuyerPage
      ? { to: '/', label: 'Sell a file' }
      : { to: '/restore', label: 'Restore' };
  return (
    <header className="site-header page-width">
      <Link to="/" className="brand" aria-label="Stashu home">
        <img className="brand-mark" src="/art/logo-badge.webp" alt="" width={38} height={38} />
        <span>
          stashu<span className="brand-dot">.</span>
        </span>
      </Link>
      {!compact && (
        <nav className="main-nav" aria-label="Main navigation">
          <a href="#how-it-works">How it works</a>
          <a href="#stash-run">Play</a>
        </nav>
      )}
      {!bare && pathname !== account.to && (
        <Link className="nav-account" to={account.to}>
          {account.label}
          <ArrowUpRight size={17} />
        </Link>
      )}
    </header>
  );
}
