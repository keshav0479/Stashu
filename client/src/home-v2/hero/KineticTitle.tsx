import { useEffect, useRef } from 'react';

/**
 * Chunky headline whose letters shy away from the cursor and spring back,
 * and hop when tapped. Still for reduced motion; the text stays one real
 * heading for screen readers.
 */
export function KineticTitle({ id, lines }: { id: string; lines: string[] }) {
  const ref = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const letters = [...root.querySelectorAll<HTMLSpanElement>('.kt-letter')];
    const st = letters.map(() => ({ x: 0, y: 0, vx: 0, vy: 0, r: 0, vr: 0, cx: 0, cy: 0 }));
    const measure = () => {
      letters.forEach((el, i) => {
        const b = el.getBoundingClientRect();
        st[i].cx = b.left + b.width / 2 - st[i].x;
        st[i].cy = b.top + b.height / 2 - st[i].y + window.scrollY;
      });
    };
    measure();
    let px = -9999;
    let py = -9999;
    let raf = 0;
    let calm = 0;
    const tick = () => {
      raf = 0;
      let moving = false;
      const radius = Math.max(90, root.getBoundingClientRect().height * 0.45);
      for (let i = 0; i < letters.length; i++) {
        const s = st[i];
        const dx = s.cx + s.x - px;
        const dy = s.cy - window.scrollY + s.y - py;
        const d = Math.hypot(dx, dy);
        if (d < radius && d > 0.01) {
          const f = (1 - d / radius) * 2.6;
          s.vx += (dx / d) * f;
          s.vy += (dy / d) * f;
          s.vr += (dx > 0 ? 1 : -1) * f * 0.35;
        }
        // Spring home, with damping.
        s.vx += -s.x * 0.08;
        s.vy += -s.y * 0.08;
        s.vr += -s.r * 0.08;
        s.vx *= 0.82;
        s.vy *= 0.82;
        s.vr *= 0.82;
        s.x += s.vx;
        s.y += s.vy;
        s.r += s.vr;
        if (Math.abs(s.x) + Math.abs(s.y) + Math.abs(s.r) > 0.05) moving = true;
        letters[i].style.transform =
          `translate(${s.x.toFixed(2)}px, ${s.y.toFixed(2)}px) rotate(${s.r.toFixed(2)}deg)`;
      }
      if (moving || calm-- > 0) raf = requestAnimationFrame(tick);
    };
    const kick = () => {
      calm = 20;
      if (!raf) raf = requestAnimationFrame(tick);
    };
    const onMove = (e: PointerEvent) => {
      px = e.clientX;
      py = e.clientY;
      kick();
    };
    const onLeave = () => {
      px = py = -9999;
      kick();
    };
    const onDown = (e: PointerEvent) => {
      const i = letters.indexOf(e.target as HTMLSpanElement);
      if (i < 0) return;
      st[i].vy -= 16;
      st[i].vr += (Math.random() - 0.5) * 30;
      kick();
    };
    const host = root.closest('section') ?? root;
    host.addEventListener('pointermove', onMove as EventListener);
    host.addEventListener('pointerleave', onLeave);
    root.addEventListener('pointerdown', onDown);
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      host.removeEventListener('pointermove', onMove as EventListener);
      host.removeEventListener('pointerleave', onLeave);
      root.removeEventListener('pointerdown', onDown);
      window.removeEventListener('resize', measure);
    };
  }, []);

  return (
    <h1 id={id} ref={ref} className="kt" aria-label={lines.join(' ')}>
      {lines.map((line, li) => (
        <span key={li} className="kt-line" aria-hidden="true">
          {[...line].map((ch, ci) =>
            ch === ' ' ? (
              <span key={ci} className="kt-space">
                {' '}
              </span>
            ) : (
              <span
                key={ci}
                className="kt-letter"
                style={{ animationDelay: `${(li * 12 + ci) * 28}ms` }}
              >
                {ch}
              </span>
            )
          )}
        </span>
      ))}
    </h1>
  );
}
