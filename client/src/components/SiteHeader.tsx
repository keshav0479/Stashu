import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { hasIdentity } from '../lib/identity';
import { PixelIcon } from './PixelIcon';
import './header.css';

export function Brand() {
  const { pathname } = useLocation();
  const home = pathname === '/';
  return (
    <Link to={home ? '#top' : '/'} reloadDocument={home} className="brand" aria-label="Stashu home">
      <img src="/art/valley/avatar.webp" alt="" width={50} height={50} />
      Stashu
    </Link>
  );
}

function ThemeToggle() {
  const [night, setNight] = useState(() => document.documentElement.dataset.theme === 'night');
  const label = night ? 'Switch to day' : 'Switch to night';
  const theme = night ? 'day' : 'night';

  useEffect(() => {
    const color = getComputedStyle(document.documentElement).getPropertyValue('--sky').trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
  }, [night]);

  function applyTheme() {
    document.documentElement.dataset.theme = theme;
    setNight(!night);
    try {
      localStorage.setItem('stashu_theme', theme);
    } catch {
      // The switch still works for this visit when storage is unavailable.
    }
  }

  function toggle(event: MouseEvent<HTMLButtonElement>) {
    if (
      !document.startViewTransition ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      applyTheme();
      return;
    }
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    document.documentElement.style.setProperty(
      '--theme-origin',
      `${left + width / 2}px ${top + height / 2}px`
    );
    document.startViewTransition(applyTheme);
  }

  return (
    <button
      type="button"
      className="theme-toggle"
      onPointerEnter={() => {
        new Image().src = `/art/valley/${theme}.webp`;
      }}
      onClick={toggle}
      aria-label={label}
      title={label}
    >
      <PixelIcon name={night ? 'sun' : 'moon'} size={22} />
    </button>
  );
}

function HomeNavigation() {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (!menu.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
        toggle.current?.focus();
      }
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div className="nav-wrap" ref={menu}>
      <button
        ref={toggle}
        type="button"
        aria-label={open ? 'Close menu' : 'Open menu'}
        className="menu-toggle"
        aria-controls="main-nav"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <PixelIcon name={open ? 'close' : 'menu'} />
      </button>
      <nav
        id="main-nav"
        className="main-nav"
        aria-label="Main navigation"
        onClick={() => setOpen(false)}
      >
        <a href="#how-it-works">How it works</a>
        <a href="#faq">FAQ</a>
        <a href="#stash-run">
          <PixelIcon name="gamepad" size={21} /> Play
        </a>
      </nav>
    </div>
  );
}

export function SiteHeader({
  compact = false,
  bare = false,
}: {
  compact?: boolean;
  /** Leave out account links during recovery setup. */
  bare?: boolean;
}) {
  const { pathname } = useLocation();
  const onBuyerPage = pathname.startsWith('/s/') || pathname.startsWith('/p/');
  const account = hasIdentity()
    ? { to: '/dashboard', label: 'Your stashes' }
    : onBuyerPage
      ? { to: '/sell', label: 'Sell a file' }
      : { to: '/restore', label: 'Restore' };
  return (
    <header className={`site-header${compact ? ' is-compact' : ''}`}>
      {!compact && (
        <a href="#main-content" className="skip-link">
          Skip to content
        </a>
      )}
      <div className="site-header-inner page-width">
        <Brand />
        {!compact && <HomeNavigation />}
        <div className="header-actions">
          <ThemeToggle />
          {!bare && pathname !== account.to && (
            <Link className="nav-account" to={account.to}>
              <PixelIcon name={account.to === '/restore' ? 'key' : 'arrow'} size={17} />
              {account.label}
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
