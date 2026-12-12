import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUp, ArrowUpRight, Download, Plus, X } from 'lucide-react';
import { SiteHeader, Brand } from '../components/SiteHeader';
import { PixelIcon } from '../components/PixelIcon';
import { Hero } from './Hero';
import './home.css';

const StashRun = lazy(() => import('./StashRun').then((m) => ({ default: m.StashRun })));
const repo = 'https://github.com/keshav0479/Stashu';

const steps = [
  {
    icon: 'folder',
    title: 'Stash a file',
    text: 'Choose a file and set a price in sats. Your browser encrypts the file before uploading it.',
  },
  {
    icon: 'letter',
    title: 'Share the link',
    text: 'Send your stash to one person or post the link anywhere. Buyers can open it without an account.',
  },
  {
    icon: 'sats',
    title: 'Get paid',
    text: 'Buyers pay with Lightning or Cashu to unlock the download. Your earnings appear in your dashboard.',
  },
];

const questions = [
  {
    title: 'What can I sell?',
    text: 'Any file up to 50 MB, from an illustration to a sample pack or ebook. To sell several files together, put them in a ZIP first.',
  },
  {
    title: 'What are sats?',
    text: 'Sats are small units of bitcoin. One bitcoin is 100 million sats. You set the price in sats, and buyers can pay with a Lightning wallet or a Cashu token.',
  },
  {
    title: 'Do I need an account?',
    text: 'No email or password. Stashu creates a seller key in your browser when you start selling. Save the recovery key somewhere private. You’ll need it to restore access on another device.',
  },
  {
    title: 'Can people preview a file before paying?',
    text: 'For text files you can share a free excerpt. Your buyer can read it before paying, and their browser checks it against the file when they unlock it. Leave the sample off to keep all the contents private.',
  },
  {
    title: 'How do I get my earnings?',
    text: 'Open Your stashes to withdraw over Lightning or copy your Cashu tokens. You can also set a Lightning address for automatic payouts in Settings. Stashu holds your earnings until they’re withdrawn.',
  },
];

function Arcade() {
  const section = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setNear(true);
          observer.disconnect();
        }
      },
      { rootMargin: '640px' }
    );
    observer.observe(section.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <section ref={section} className="arcade" id="stash-run" aria-label="Stash Run mini-game">
      {near && (
        <Suspense fallback={<p role="status">Loading Stash Run…</p>}>
          <StashRun />
        </Suspense>
      )}
    </section>
  );
}

function Demo({ dialog }: { dialog: React.RefObject<HTMLDialogElement | null> }) {
  const [unlocked, setUnlocked] = useState(false);
  const download = useRef<HTMLAnchorElement>(null);
  const night = document.documentElement.dataset.theme === 'night';
  return (
    <dialog
      ref={dialog}
      aria-labelledby="demo-title"
      className="demo"
      onClose={() => setUnlocked(false)}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
    >
      <div className="demo-inner">
        <button
          type="button"
          className="demo-close"
          aria-label="Close demo"
          onClick={() => dialog.current?.close()}
        >
          <X />
        </button>
        <div className="demo-preview">
          <img
            src={`/art/valley/${unlocked ? 'chest' : 'folder'}.webp`}
            alt=""
            width={132}
            key={String(unlocked)}
          />
        </div>
        <div className="demo-body">
          <p className="demo-tag">Buyer demo</p>
          <h2 id="demo-title">Stash Valley</h2>
          <p className="demo-caption">Desktop wallpaper · WebP</p>
          <p className="demo-status" role="status">
            {unlocked
              ? 'Unlocked! The wallpaper is yours to keep.'
              : 'Try the buyer experience with 21 demo sats. No wallet or real payment needed.'}
          </p>
          {unlocked ? (
            <a
              ref={download}
              className="btn-primary"
              href={`/art/valley/${night ? 'night' : 'day'}.webp`}
              download="stash-valley.webp"
            >
              <Download size={18} /> Download wallpaper
            </a>
          ) : (
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                setUnlocked(true);
                requestAnimationFrame(() => download.current?.focus({ preventScroll: true }));
              }}
            >
              <img width="30" height="30" src="/art/valley/coin.webp" alt="" /> Pay 21 demo sats
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}

export default function Home({ onDropFile }: { onDropFile: (file: File) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <div className="home" id="top">
      <SiteHeader />
      <main id="main-content">
        <Hero onDropFile={onDropFile} onDemo={() => dialog.current?.showModal()} />
        <section className="how" id="how-it-works" aria-labelledby="how-title">
          <div className="page-width">
            <h2 id="how-title">How it works</h2>
            <ol className="steps">
              {steps.map(({ icon, title, text }, index) => (
                <li key={title}>
                  {index < steps.length - 1 && (
                    <svg className="step-trail" aria-hidden="true" viewBox="0 0 204 56" fill="none">
                      <path
                        d="M3 43Q96 -26 193 38"
                        stroke="currentColor"
                        strokeWidth="4"
                        strokeDasharray="7 9"
                      />
                      <path d="M177 42h15V27h5v20h-20z" fill="currentColor" />
                    </svg>
                  )}
                  <div className="step-art">
                    <img
                      width="138"
                      height="138"
                      src={`/art/valley/${icon}.webp`}
                      alt=""
                      loading="lazy"
                    />
                  </div>
                  <h3>
                    <span>{index + 1}</span>
                    {title}
                  </h3>
                  <p>{text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>
        <section className="questions" id="faq" aria-labelledby="faq-title">
          <div className="faq-inner page-width">
            <div>
              <h2 id="faq-title">FAQ</h2>
              <img width="142" height="142" loading="lazy" alt="" src="/art/valley/sign.webp" />
            </div>
            <div className="faq-list">
              {questions.map(({ title, text }) => (
                <details key={title}>
                  <summary>
                    {title}
                    <Plus strokeWidth={2.5} aria-hidden="true" />
                  </summary>
                  <p>{text}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
        <Arcade />
        <section className="finale" aria-labelledby="finale-title">
          <picture>
            <source media="(max-width: 680px)" srcSet="/art/valley/sunset-mobile.webp" />
            <img src="/art/valley/sunset.webp" alt="" loading="lazy" width={1983} height={793} />
          </picture>
          <h2 id="finale-title">Ready to stash?</h2>
          <Link to="/sell" className="btn-primary">
            Sell a file <PixelIcon name="arrow" />
          </Link>
        </section>
      </main>
      <footer className="home-footer">
        <div className="page-width">
          <Brand />
          <a href={repo} target="_blank" rel="noopener noreferrer">
            GitHub <ArrowUpRight size={15} />
          </a>
          <a href={`${repo}#security-model`} target="_blank" rel="noopener noreferrer">
            Security model <ArrowUpRight size={15} />
          </a>
          <a href="#top" aria-label="Back to top">
            <ArrowUp size={20} />
          </a>
        </div>
      </footer>
      <Demo dialog={dialog} />
    </div>
  );
}
