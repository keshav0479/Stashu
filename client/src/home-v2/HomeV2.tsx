import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { SiteHeader } from '../components/SiteHeader';
import { Mascot } from '../components/art';
import { HeroV2 } from './hero/HeroV2';
import { HowV2 } from './HowV2';
import { lazy, Suspense } from 'react';

// The game sits below the fold: load it after the rest of the page.
const StashRun = lazy(() => import('./StashRun').then((m) => ({ default: m.StashRun })));
import './tokens.css';
import './home-v2.css';

const TAPE = ['Seal it', 'Share one link', 'Get paid in sats', 'Lightning or Cashu', 'No account'];

/** The lime tape that runs between sections, like the tape you rip lower down. */
function TapeBand({ flip = false }: { flip?: boolean }) {
  const words = [...TAPE, ...TAPE, ...TAPE, ...TAPE];
  return (
    <div className={`v2-tape ${flip ? 'is-flip' : ''}`} aria-hidden="true">
      <div className="v2-tape-strip">
        <div className="v2-tape-track">
          {words.map((w, i) => (
            <span key={i}>{w}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The home page: a playful, game-like tour of Stashu. */
export default function HomeV2() {
  return (
    <div className="home-v2">
      <SiteHeader />
      <main id="main-content">
        <HeroV2 />
        <HowV2 />
        <TapeBand />
        <Suspense fallback={<div className="sr-loading" />}>
          <StashRun />
        </Suspense>
        <TapeBand flip />
        <section className="v2-finale" aria-labelledby="v2-finale-title">
          <div className="page-width v2-finale-inner">
            <h2 id="v2-finale-title">
              Got a file?
              <br />
              Sell it.
            </h2>
            <Link to="/sell" className="btn-primary is-dark">
              Sell a file <ArrowUpRight size={20} />
            </Link>
          </div>
          <Mascot className="v2-finale-squirrel" />
        </section>
      </main>
      <footer className="v2-footer">
        <div className="page-width v2-footer-inner">
          <Link className="brand" to="/" aria-label="Stashu home">
            <img className="brand-mark" src="/art/logo-badge.webp" alt="" width={38} height={38} />
            <span>
              stashu<span className="brand-dot">.</span>
            </span>
          </Link>
          <div>
            <a
              href="https://github.com/keshav0479/Stashu"
              target="_blank"
              rel="noopener noreferrer"
            >
              Open source <ArrowUpRight size={13} />
            </a>
            <a
              href="https://github.com/keshav0479/Stashu#security-model"
              target="_blank"
              rel="noopener noreferrer"
            >
              Security model <ArrowUpRight size={13} />
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
