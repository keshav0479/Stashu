import { useRef, useState, type DragEvent, type PointerEvent, type Ref } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PixelIcon } from '../components/PixelIcon';
import { useToast } from '../components/useToast';
import { fileSizeError } from '../lib/fileSize';
import './hero.css';

function Cloud({ className }: { className: string }) {
  return (
    <svg
      className={`cloud ${className}`}
      viewBox="0 0 85 22"
      aria-hidden="true"
      shapeRendering="crispEdges"
    >
      <path
        fill="currentColor"
        d="M0 17h8v-2h7v-3h3V9h5V7h7v2h4V6h3V3h4V1h11v2h4v3h3v4h7v2h4v3h5v2h10v1H71v2H51v2H29v-2H16v-2H0z"
      />
      <path
        fill="var(--cloud-shade)"
        d="M8 17h11v-2h5v-2h7v2h6v2h5v-3h5v-2h4V9h5V6h3v4h7v2h4v3h5v2h10v1H71v2H51v2H29v-2H16v-2H8z"
      />
      <path fill="currentColor" d="M45 18h9v-2h11v2h-8v1H45zM4 21h12v1H4zM71 21h10v1H71z" />
    </svg>
  );
}

function Valley({ treasure }: { treasure: Ref<HTMLDivElement> }) {
  const [hops, setHops] = useState(0);
  return (
    <div className="valley">
      <div className="horizon" aria-hidden="true" />
      <Cloud className="cloud-west" />
      <Cloud className="cloud-east" />
      <Cloud className="cloud-far" />
      <div className="lookout">
        <div className="squirrel-shadow" />
        <button
          type="button"
          className="squirrel"
          aria-label="Pet the Stashu squirrel"
          onClick={() => setHops(hops + 1)}
        >
          <img
            src="/art/valley/stashu.webp"
            className={hops ? 'hopping' : undefined}
            key={hops}
            alt=""
            width={896}
            height={896}
            draggable={false}
            fetchPriority="high"
          />
          {hops > 0 && (
            <span key={`hearts-${hops}`} className="hearts" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          )}
        </button>
        <div className="treasure" ref={treasure} aria-hidden="true">
          <img className="coin coin-west" src="/art/valley/coin.webp" alt="" draggable={false} />
          <img className="coin coin-high" src="/art/valley/coin.webp" alt="" draggable={false} />
          <img className="coin coin-east" src="/art/valley/coin.webp" alt="" draggable={false} />
          <span className="glints">
            {Array.from({ length: 9 }, (_, i) => (
              <PixelIcon key={i} name="sparkle" />
            ))}
          </span>
        </div>
      </div>
    </div>
  );
}

export function Hero({
  onDropFile,
  onDemo,
}: {
  onDropFile: (file: File) => void;
  onDemo: () => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const [dragging, setDragging] = useState(false);
  const motion = useRef<HTMLDivElement>(null);

  function followPointer(event: PointerEvent) {
    const scene = motion.current;
    if (
      !scene ||
      event.pointerType !== 'mouse' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return;
    const x = event.clientX / window.innerWidth - 0.5;
    const y = event.clientY / window.innerHeight - 0.5;
    scene.style.setProperty('--shift-x', `${x * 26}px`);
    scene.style.setProperty('--shift-y', `${y * 24}px`);
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    const { files } = event.dataTransfer;
    if (!files.length) return;
    const error = files.length > 1 ? 'Drop one file at a time.' : fileSizeError(files[0]);
    if (error) {
      toast.showToast(error, 'error');
      return;
    }
    onDropFile(files[0]);
    navigate('/sell');
  }

  return (
    <section
      className="hero"
      aria-labelledby="hero-title"
      onPointerMove={followPointer}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          setDragging(false);
      }}
      onDrop={onDrop}
    >
      <div className="hero-inner page-width">
        <div className="hero-copy">
          <h1 id="hero-title">
            Stash files.
            <br />
            <span>Stack sats.</span>
          </h1>
          <p>
            Sell any file with a single link. Get paid in bitcoin with Lightning or Cashu. No
            sign-up.
          </p>
          <div className="hero-actions">
            <Link to="/sell" className="btn-primary">
              Sell a file <PixelIcon name="arrow" size={22} />
            </Link>
            <button type="button" className="btn-secondary" onClick={onDemo}>
              <PixelIcon name="play" size={18} /> Try demo
            </button>
          </div>
        </div>
      </div>
      <Valley treasure={motion} />
      {dragging && (
        <div className="hero-drop">
          <img src="/art/valley/folder.webp" alt="" width={120} />
          <strong>Drop a file to start</strong>
          <p>You’ll review the details before uploading.</p>
        </div>
      )}
    </section>
  );
}
