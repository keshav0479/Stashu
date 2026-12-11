import { useEffect, useRef, useState, type CSSProperties, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Zap } from 'lucide-react';
import type { HeroScene, HeroStats } from './scene';
import { KineticTitle } from './KineticTitle';
import './hero-v2.css';

function hasWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

interface Coin {
  id: number;
  x: number;
  y: number;
}

/**
 * Home v2 hero: chunky kinetic headline over a live 3D paper island. Click the
 * island (or drop a real file on it) and the squirrel stashes the file; paper
 * buyers then pay and the sats counter climbs.
 */
export function HeroV2() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const counterRef = useRef<HTMLSpanElement>(null);
  const sceneRef = useRef<HeroScene | null>(null);
  const [ready, setReady] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [stats, setStats] = useState<HeroStats>({ stashed: 0, sats: 0 });
  const [labels, setLabels] = useState<{ id: number; name: string; x: number; y: number }[]>([]);
  const [coins, setCoins] = useState<Coin[]>([]);
  const [dragging, setDragging] = useState(false);
  const coinId = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!hasWebGL()) {
      setFallback(true);
      return;
    }
    let disposed = false;
    const mobile = window.matchMedia('(max-width: 700px), (pointer: coarse)').matches;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // three.js loads only for this page, and only once the headline has painted
    // and the browser is idle, so it never delays the first screen.
    const start = () =>
      import('./scene').then(({ createHeroScene }) => {
        if (disposed) return;
        const s = createHeroScene(canvas, { mobile, reducedMotion });
        sceneRef.current = s;
        s.onStats(setStats);
        s.onLabels((l) =>
          setLabels((prev) =>
            prev.length === l.length &&
            prev.every(
              (p, i) =>
                p.id === l[i].id && Math.abs(p.x - l[i].x) < 0.5 && Math.abs(p.y - l[i].y) < 0.5
            )
              ? prev
              : l
          )
        );
        s.onCoin((from) => {
          const id = ++coinId.current;
          setCoins((c) => [...c, { id, ...from }]);
          window.setTimeout(() => setCoins((c) => c.filter((k) => k.id !== id)), 1100);
        });
        setReady(true);
      });
    const idle = window.requestIdleCallback
      ? window.requestIdleCallback(() => void start(), { timeout: 1200 })
      : window.setTimeout(() => void start(), 200);
    return () => {
      disposed = true;
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onScroll = () =>
      sceneRef.current?.setScroll(Math.min(1, window.scrollY / window.innerHeight));
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    const p = local(e);
    sceneRef.current?.dropFile(file?.name, { x: p.x, y: p.y });
  };

  // Where the counter sits, so coins can fly to it.
  const target = counterRef.current?.getBoundingClientRect();
  const canvasRect = canvasRef.current?.getBoundingClientRect();

  return (
    <section
      className={`v2-hero ${ready ? 'is-ready' : ''} ${dragging ? 'is-dragging' : ''}`}
      aria-labelledby="v2-title"
      onPointerMove={(e) => {
        const p = local(e);
        const nx = (p.x / p.w) * 2 - 1;
        const ny = -((p.y / p.h) * 2 - 1);
        sceneRef.current?.setPointer(nx, ny);
        e.currentTarget.style.setProperty('--mx', nx.toFixed(3));
        e.currentTarget.style.setProperty('--my', ny.toFixed(3));
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      {/* Depth: soft coins far behind the island and big blurred ones in front. */}
      <div className="v2-depth is-back" aria-hidden="true">
        <img src="/art/coin.webp" alt="" style={{ left: '58%', top: '18%', width: 46 }} />
        <img src="/art/coin.webp" alt="" style={{ left: '90%', top: '58%', width: 34 }} />
      </div>
      {fallback ? (
        <img className="v2-still" src="/art/v2/hero-still.webp" alt="" />
      ) : (
        <canvas
          ref={canvasRef}
          className="v2-canvas"
          aria-label="A paper island where the Stashu squirrel stashes files. Click it to drop a file."
          role="img"
          onClick={(e) => {
            const p = local(e);
            sceneRef.current?.dropFile(undefined, { x: p.x, y: p.y });
          }}
        />
      )}

      <div className="v2-depth is-front" aria-hidden="true">
        <img src="/art/coin.webp" alt="" style={{ left: '1%', top: '92%', width: 96 }} />
        <img src="/art/coin.webp" alt="" style={{ left: '97%', top: '34%', width: 72 }} />
      </div>

      <div className="v2-hero-copy page-width">
        <KineticTitle id="v2-title" lines={['Stash files.', 'Stack sats.']} />
        <p className="v2-hero-sub">
          Sell any file with one link. Buyers pay in sats, with Lightning or Cashu.
        </p>
        <div className="v2-hero-actions">
          <Link to="/sell" className="btn-primary">
            Sell a file <ArrowUpRight size={20} />
          </Link>
        </div>
      </div>

      <div className="v2-hud" aria-live="polite">
        <span>
          <b>{stats.stashed}</b> stashed
        </span>
        <span className="v2-hud-sats">
          <Zap size={16} fill="currentColor" aria-hidden="true" />
          <b ref={counterRef}>{stats.sats.toLocaleString()}</b> sats
        </span>
      </div>
      <p className="v2-hint" aria-hidden="true">
        Click the island, or drag a file onto it
      </p>

      <div className="v2-labels" aria-hidden="true">
        {labels.map((l) => (
          <span key={l.id} className="v2-file-label" style={{ left: l.x, top: l.y }}>
            {l.name}
          </span>
        ))}
        {coins.map((c) => {
          const dx =
            target && canvasRect ? target.left + target.width / 2 - canvasRect.left - c.x : 0;
          const dy =
            target && canvasRect ? target.top + target.height / 2 - canvasRect.top - c.y : -200;
          return (
            <span
              key={c.id}
              className="v2-coin"
              style={{ left: c.x, top: c.y, '--dx': `${dx}px`, '--dy': `${dy}px` } as CSSProperties}
            >
              +2,100
            </span>
          );
        })}
      </div>
    </section>
  );
}
