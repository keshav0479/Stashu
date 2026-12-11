import { useEffect, useRef, useState } from 'react';
import { Mascot } from '../components/art';
import './how-v2.css';

const steps = [
  { title: 'Seal your file', body: 'It is encrypted in your browser.' },
  { title: 'Share one link', body: 'Post it anywhere. Buyers need no account.' },
  { title: 'Get paid in sats', body: 'They pay with Lightning or Cashu.' },
  { title: 'They get the file', body: 'It opens in their browser.' },
];

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** 0 before `a`, 1 after `b`, eased in between. */
const span = (p: number, a: number, b: number) => {
  const t = clamp01((p - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const inside = (p: number, a: number, b: number) => p > a && p < b;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** A thrown arc between two stage points (percent of width / height). */
const arc = (x0: number, y0: number, x1: number, y1: number, t: number, lift = 14) => ({
  x: lerp(x0, x1, t),
  y: lerp(y0, y1, t) + Math.sin(t * Math.PI) * lift,
});

/**
 * How it works as a scroll story. The seller walks up and hands the sealed
 * file to the squirrel, then walks back with empty hands. The link flies out
 * and a buyer follows it in, pays, and the coin goes to the seller. A copy of
 * the file lands in the buyer's hands and opens. Scroll scrubs every step.
 */
export function HowV2() {
  const sectionRef = useRef<HTMLElement>(null);
  const [p, setP] = useState(0);
  const [still] = useState(
    () =>
      typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches
  );

  // Load every pose up front so swapping what they hold never flashes blank.
  useEffect(() => {
    for (const n of [
      'seller',
      'seller-empty',
      'seller-coin',
      'buyer',
      'buyer-empty',
      'buyer-file',
    ]) {
      new Image().src = `/art/v2/hw-${n}.webp`;
    }
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 760px)');
    const onMq = () => setNarrow(mq.matches);
    mq.addEventListener('change', onMq);
    if (still) return () => mq.removeEventListener('change', onMq);
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const el = sectionRef.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const total = r.height - window.innerHeight;
        setP(clamp01(-r.top / Math.max(1, total)));
      });
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      cancelAnimationFrame(raf);
      mq.removeEventListener('change', onMq);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [still]);

  const t = still ? 1 : p;

  // Where people stand (left edge, % of the stage) and how wide they are.
  const W = narrow ? 32 : 21;
  const sellerNear = narrow ? 3 : 20;
  const sellerHome = narrow ? 3 : 4;
  const buyerStop = narrow ? 66 : 59;
  const sellerX =
    t < 0.3
      ? lerp(-W - 6, sellerNear, span(t, 0.01, 0.12))
      : lerp(sellerNear, sellerHome, span(t, 0.3, 0.4));
  const buyerX = lerp(108, buyerStop, span(t, 0.3, 0.42));
  const sellerWalking = inside(t, 0.01, 0.12) || inside(t, 0.3, 0.4);
  const buyerWalking = inside(t, 0.3, 0.42);
  const sellerBack = inside(t, 0.3, 0.4);

  // What each one holds.
  const sellerArt = t < 0.2 ? 'seller' : t < 0.7 ? 'seller-empty' : 'seller-coin';
  const buyerArt = t < 0.52 ? 'buyer' : t < 0.76 ? 'buyer-empty' : 'buyer-file';

  // Hands sit a bit above the middle of each character.
  const handY = narrow ? 56 : 35;
  const sellerHand = sellerX + W * 0.5;
  const buyerHand = buyerX + W * 0.5;
  const nest = { x: 50, y: narrow ? 66 : 52 };

  const seal = span(t, 0.12, 0.18);
  const handOver = span(t, 0.2, 0.27);
  const link = span(t, 0.42, 0.5);
  const pay = span(t, 0.52, 0.6);
  const payOut = span(t, 0.6, 0.7);
  const give = span(t, 0.7, 0.76);
  const open = span(t, 0.8, 0.88);
  const step = t < 0.3 ? 0 : t < 0.51 ? 1 : t < 0.76 ? 2 : 3;

  const fileIn = arc(sellerHand, handY, nest.x, nest.y, handOver);
  const linkPos = arc(nest.x, nest.y + 4, buyerHand, handY + 18, link, 12);
  const coinIn = arc(buyerHand, handY + 6, nest.x, nest.y, pay);
  const coinOut = arc(nest.x, nest.y, sellerHand + W * 0.2, handY + 6, payOut, 26);
  const fileOut = arc(nest.x, nest.y, buyerHand, handY, give);

  return (
    <section
      ref={sectionRef}
      className={`hw ${still ? 'is-still' : ''}`}
      id="how-it-works"
      aria-labelledby="hw-title"
    >
      <div className="hw-sticky">
        <div className="hw-head page-width">
          <h2 id="hw-title" className="hw-title">
            How it <span>works</span>
          </h2>
          <ol className="hw-steps">
            {steps.map((s, i) => (
              <li key={s.title} className={i === step ? 'is-on' : i < step ? 'is-done' : ''}>
                <span className="hw-n">{i + 1}</span>
                <span className="hw-step-text">
                  <b>{s.title}</b>
                  <small>{s.body}</small>
                </span>
              </li>
            ))}
          </ol>
        </div>

        <div className="hw-stage" aria-hidden="true">
          <div className="hw-hill" />
          <div
            className={`hw-middle ${inside(t, 0.26, 0.31) || inside(t, 0.59, 0.64) ? 'is-catch' : ''} ${inside(t, 0.6, 0.76) ? 'is-pass' : ''}`}
          >
            <span className="hw-stump" />
            <Mascot className="hw-squirrel" />
          </div>
          <div
            className={`hw-walker ${sellerWalking ? 'is-walking' : ''} ${sellerBack ? 'is-back' : ''} ${t > 0.72 && t < 0.82 ? 'is-cheer' : ''}`}
            style={{ left: `${sellerX}%` }}
          >
            <img src={`/art/v2/hw-${sellerArt}.webp`} alt="" />
            <span className="hw-sats" style={{ opacity: inside(t, 0.7, 0.86) ? 1 : 0 }}>
              +2,100 sats
            </span>
            {t < 0.2 && (
              <img
                className="hw-seal-lock"
                src="/art/lock.webp"
                alt=""
                style={{ scale: String(seal) }}
              />
            )}
          </div>
          <div
            className={`hw-walker hw-buyer is-left ${buyerWalking ? 'is-walking' : ''} ${t > 0.88 ? 'is-cheer' : ''}`}
            style={{ left: `${buyerX}%` }}
          >
            <img src={`/art/v2/hw-${buyerArt}.webp`} alt="" />
            {buyerArt === 'buyer-file' && (
              <span
                className="hw-sheet"
                style={{ opacity: open, translate: `-50% ${lerp(30, -40, open)}%` }}
              />
            )}
          </div>

          {/* The sealed file going from the seller to the squirrel. */}
          <img
            className="hw-item hw-file"
            src="/art/envelope.webp"
            alt=""
            style={{
              left: `${fileIn.x}%`,
              bottom: `${fileIn.y}%`,
              opacity: handOver > 0 && handOver < 1 ? 1 : 0,
              rotate: `${handOver * 200}deg`,
            }}
          />

          {/* The share link flying out into the world. */}
          <span
            className="hw-item hw-link"
            style={{
              left: `${linkPos.x}%`,
              bottom: `${linkPos.y}%`,
              opacity: link > 0 && link < 1 ? 1 : 0,
            }}
          >
            stashu.dev/s/a1b2
          </span>

          {/* Sats: buyer to the squirrel, then on to the seller. */}
          <img
            className="hw-item hw-coin"
            src="/art/coin.webp"
            alt=""
            style={{
              left: `${pay < 1 ? coinIn.x : coinOut.x}%`,
              bottom: `${pay < 1 ? coinIn.y : coinOut.y}%`,
              opacity: pay > 0 && payOut < 1 ? 1 : 0,
              rotate: `${(pay + payOut) * 540}deg`,
            }}
          />

          {/* A copy of the file for the buyer. */}
          <img
            className="hw-item hw-file"
            src="/art/envelope.webp"
            alt=""
            style={{
              left: `${fileOut.x}%`,
              bottom: `${fileOut.y}%`,
              opacity: give > 0 && give < 1 ? 1 : 0,
            }}
          />
        </div>
      </div>
    </section>
  );
}
