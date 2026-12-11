import { useEffect, useId, useRef, useState } from 'react';
import './stash-run.css';
import { copyToClipboard } from '../lib/clipboard';

const ROUND = 20;
const COUNT = 2.1;
const GO = 0.6;
const SAT = 21;
const ENV_EVERY = 105;
const MAX_ITEMS = 32;
const MAX_BITS = 320;
const MAX_TWINKLE = 18;
// Parallax margin each side of the far and near layers.
const PM = 32;
const MAX_FLOATS = 16;
const SPRITE_W = 320;
const SPRITE_H = 343;
const LAND_FADE = 0.45;
const GOLD_BONUS = 210;
const PILE_ROWS = 8;
const PILE_MAX = (PILE_ROWS * (PILE_ROWS + 1)) / 2;

type Phase = 'start' | 'play' | 'end';
type EnginePhase = 'start' | 'count' | 'play' | 'end';

interface Item {
  on: boolean;
  env: boolean;
  gold: boolean;
  landed: number;
  x: number;
  baseX: number;
  y: number;
  vy: number;
  phase: number;
  amp: number;
  freq: number;
  rot: number;
}
interface Bit {
  on: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  size: number;
  life: number;
  max: number;
  color: string;
  flutter: boolean;
}
interface Float {
  on: boolean;
  x: number;
  y: number;
  life: number;
  text: string;
}

interface EngineCallbacks {
  onEnd: (sats: number, files: number) => void;
  onPause: (paused: boolean) => void;
}

interface Engine {
  start: () => void;
  setSound: (on: boolean) => void;
  key: (e: KeyboardEvent, down: boolean) => void;
  pointer: (e: PointerEvent) => void;
  destroy: () => void;
}

// Small deterministic random source, so layouts stay put across resizes.
function seeded(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

function loadImage(src: string): HTMLImageElement {
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
  return img;
}

function createEngine(canvas: HTMLCanvasElement, frame: HTMLElement, cb: EngineCallbacks): Engine {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  const css = getComputedStyle(frame);
  const tok = (n: string) => css.getPropertyValue(`--v2-${n}`).trim();
  const C = {
    ink: tok('ink'),
    forest: tok('forest'),
    bone: tok('bone'),
    manila: tok('manila'),
    tan: tok('tan'),
    violet: tok('violet'),
    space: tok('space'),
    lilac: tok('lilac'),
    acid: tok('acid'),
  };
  const display = tok('display') || 'system-ui, sans-serif';
  const bitColors = [C.acid, C.manila, C.bone, C.lilac, C.tan];
  const envColors = [C.manila, C.bone, C.tan, C.bone];

  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reduced = mq.matches;
  const onMq = () => {
    reduced = mq.matches;
  };
  mq.addEventListener('change', onMq);

  const squirrel = loadImage('/art/squirrel-poses.webp');
  const envImg = loadImage('/art/envelope.webp');

  // Sizes in CSS px.
  let W = 0;
  let H = 0;
  let dpr = 1;
  let groundY = 0;
  let r = 18;
  let sqH = 100;
  let sqW = 93;
  let coinSize = 0;
  let envW = 0;
  let envH = 0;
  let fontHud = '';
  let hudPx = 18;
  let smallPx = 15;
  let stampPx = 22;
  let fontSmall = '';
  let fontBig = '';
  let fontFloat = '';
  let fontStamp = '';

  const sky = document.createElement('canvas');
  const clouds = document.createElement('canvas');
  const hills = document.createElement('canvas');
  const starSprite = document.createElement('canvas');
  const twinkle = Array.from({ length: MAX_TWINKLE }, () => ({ x: 0, y: 0, s: 0, ph: 0, sp: 0 }));
  const coinSprite = document.createElement('canvas');
  const envSprite = document.createElement('canvas');
  const goldSprite = document.createElement('canvas');
  const pileSprite = document.createElement('canvas');

  const items: Item[] = Array.from({ length: MAX_ITEMS }, () => ({
    on: false,
    env: false,
    gold: false,
    landed: 0,
    x: 0,
    baseX: 0,
    y: 0,
    vy: 0,
    phase: 0,
    amp: 0,
    freq: 0,
    rot: 0,
  }));
  const bits: Bit[] = Array.from({ length: MAX_BITS }, () => ({
    on: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    rot: 0,
    vr: 0,
    size: 0,
    life: 0,
    max: 1,
    color: '',
    flutter: false,
  }));
  const floats: Float[] = Array.from({ length: MAX_FLOATS }, () => ({
    on: false,
    x: 0,
    y: 0,
    life: 0,
    text: '+21',
  }));
  const stamp = { on: false, x: 0, y: 0, life: 0, max: 1, text: 'File sold!' };
  // Nut stash pile on the ground: fixed slots, filled bottom row first.
  const pile = Array.from({ length: PILE_MAX }, () => ({ x: 0, y: 0, rot: 0 }));
  let pileX = 0;
  let pileD = 0;
  let pilePop = 0;
  let pileAlpha = 1;
  let goldAt = 0;
  let goldDone = false;
  let glitterT = 0;

  let phase: EnginePhase = 'start';
  let raf = 0;
  let last = 0;
  let clock = 0;
  // Ambient time drives drift and twinkle, even on the start and end screens.
  let amb = 0;
  let countT = 0;
  let timeLeft = ROUND;
  let score = 0;
  let files = 0;
  let nextEnvAt = ENV_EVERY;
  let envQueued = 0;
  let spawnIn = 0.4;
  let shake = 0;
  let shakeAmp = 0;
  // Squash spring: positive = squashed, negative = stretched.
  let sq = 0;
  let sqV = 0;
  let nibble = 0;
  let combo = 0;
  let comboPop = 0;
  let sx = 0;
  let sTarget = 0;
  let sPrev = 0;
  let facing = 1;
  let left = false;
  let right = false;
  let hidden = document.hidden;
  let inView = true;
  let paused = false;

  // Sound: tiny synth, created on first unmute.
  let audio: AudioContext | null = null;
  let soundOn = false;
  const blip = (
    freq: number,
    dur: number,
    type: OscillatorType,
    vol: number,
    delay = 0,
    slide = 1.5
  ) => {
    if (!soundOn || !audio) return;
    const t0 = audio.currentTime + delay;
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    o.frequency.exponentialRampToValueAtTime(freq * slide, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(audio.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  };

  const rand = (a: number, b: number) => a + Math.random() * (b - a);
  const idleX = () => Math.max(sqW * 0.6, W * 0.16);

  const layer = (c: HTMLCanvasElement, w: number) => {
    c.width = Math.round(w * dpr);
    c.height = Math.round(H * dpr);
    const g = c.getContext('2d');
    g?.setTransform(dpr, 0, 0, dpr, 0, 0);
    return g;
  };

  const starPath = (b: CanvasRenderingContext2D, x: number, y: number, s: number) => {
    b.beginPath();
    b.moveTo(x, y - s);
    b.lineTo(x + s * 0.3, y - s * 0.3);
    b.lineTo(x + s, y);
    b.lineTo(x + s * 0.3, y + s * 0.3);
    b.lineTo(x, y + s);
    b.lineTo(x - s * 0.3, y + s * 0.3);
    b.lineTo(x - s, y);
    b.lineTo(x - s * 0.3, y - s * 0.3);
    b.closePath();
  };

  // Three paper layers: far sky with stars, mid drifting clouds, near hills.
  const buildBg = () => {
    const rnd = seeded(7);
    const SW = W + PM * 2;

    const b = layer(sky, SW);
    if (b) {
      b.fillStyle = C.space;
      b.fillRect(0, 0, SW, H);
      const glow = b.createRadialGradient(
        SW * 0.7,
        H * 0.15,
        0,
        SW * 0.7,
        H * 0.15,
        Math.max(SW, H) * 0.6
      );
      glow.addColorStop(0, C.violet);
      glow.addColorStop(1, C.space);
      b.globalAlpha = 0.55;
      b.fillStyle = glow;
      b.fillRect(0, 0, SW, H);
      b.fillStyle = C.lilac;
      const count = Math.round((SW * H) / 9000);
      for (let i = 0; i < count; i++) {
        b.globalAlpha = 0.25 + rnd() * 0.4;
        starPath(b, rnd() * SW, rnd() * H * 0.6, 1.5 + rnd() * 3);
        b.fill();
      }
      b.globalAlpha = 1;
    }

    // Twinkling stars are drawn live from one small sprite.
    const ss = 16;
    starSprite.width = Math.round(ss * dpr);
    starSprite.height = starSprite.width;
    const t = starSprite.getContext('2d');
    if (t) {
      t.setTransform(dpr, 0, 0, dpr, 0, 0);
      t.fillStyle = C.bone;
      starPath(t, ss / 2, ss / 2, ss / 2);
      t.fill();
    }
    for (const tw of twinkle) {
      tw.x = rnd() * SW;
      tw.y = rnd() * H * 0.5;
      tw.s = 5 + rnd() * 6;
      tw.ph = rnd() * Math.PI * 2;
      tw.sp = 1.2 + rnd() * 2.2;
    }

    // Clouds tile horizontally so they can drift forever.
    const c = layer(clouds, W);
    if (c) {
      c.clearRect(0, 0, W, H);
      const n = Math.max(3, Math.round(W / 260));
      for (let i = 0; i < n; i++) {
        const cx = ((i + 0.3 + rnd() * 0.4) / n) * W;
        const cy = H * (0.14 + rnd() * 0.3);
        const cw = W * (0.1 + rnd() * 0.07);
        const ch = cw * 0.32;
        for (const dx of [-W, 0, W]) {
          c.save();
          c.shadowColor = 'rgba(0,0,0,0.25)';
          c.shadowBlur = 10;
          c.shadowOffsetY = 4;
          c.globalAlpha = 0.5;
          c.fillStyle = i % 2 ? C.lilac : C.violet;
          c.beginPath();
          c.ellipse(cx + dx, cy, cw * 0.5, ch * 0.5, 0, 0, Math.PI * 2);
          c.ellipse(cx + dx - cw * 0.22, cy - ch * 0.25, cw * 0.26, ch * 0.45, 0, 0, Math.PI * 2);
          c.ellipse(cx + dx + cw * 0.18, cy - ch * 0.35, cw * 0.22, ch * 0.5, 0, 0, Math.PI * 2);
          c.fill();
          c.restore();
        }
      }
    }

    const h = layer(hills, SW);
    if (h) {
      h.clearRect(0, 0, SW, H);
      // One cut-paper band: filled below the edge y(x), with a soft shadow.
      const band = (
        y: (x: number) => number,
        step: number,
        color: string,
        blur: number,
        off: number,
        alpha: number
      ) => {
        h.save();
        h.shadowColor = `rgba(0,0,0,${alpha})`;
        h.shadowBlur = blur;
        h.shadowOffsetY = off;
        h.fillStyle = color;
        h.beginPath();
        h.moveTo(0, H);
        for (let x = 0; x <= SW + step; x += step) h.lineTo(x, y(x));
        h.lineTo(SW, H);
        h.closePath();
        h.fill();
        h.restore();
      };
      const hill = (base: number, amp: number, waves: number, shift: number) => (x: number) =>
        base -
        Math.sin((x / SW) * Math.PI * waves + shift) * amp -
        Math.sin((x / SW) * 17 + shift) * amp * 0.12;
      band(hill(H * 0.66, H * 0.07, 2.2, 0.6), 10, C.violet, 14, -3, 0.28);
      band(hill(H * 0.76, H * 0.05, 3.1, 2.1), 10, C.lilac, 14, -3, 0.28);
      // Ground strip, slightly torn on top.
      band(
        (x) => groundY + (Math.sin(x * 1.7) * 2 + Math.sin(x * 0.31) * 1.5),
        14,
        C.manila,
        12,
        -2,
        0.3
      );
    }
  };

  // Crisp vector sats coin: paper rim, bright face, bold lightning bolt.
  const buildCoin = () => {
    coinSize = Math.ceil(r * 2 + 16);
    paintCoin(coinSprite, coinSize, true);
    paintCoin(pileSprite, coinSize, false);
  };

  const paintCoin = (target: HTMLCanvasElement, size: number, glowRing: boolean) => {
    target.width = Math.ceil(size * dpr);
    target.height = target.width;
    const n = target.getContext('2d');
    if (!n) return;
    n.setTransform(dpr, 0, 0, dpr, 0, 0);
    const c = size / 2;
    const fy = c - r * 0.04;
    n.clearRect(0, 0, size, size);
    if (glowRing) {
      // Glow: soft acid disc plus a bright rim so it reads on violet.
      n.globalAlpha = 0.22;
      n.fillStyle = C.acid;
      n.beginPath();
      n.arc(c, c, r + 7, 0, Math.PI * 2);
      n.fill();
      n.globalAlpha = 0.9;
      n.strokeStyle = C.acid;
      n.lineWidth = 2;
      n.beginPath();
      n.arc(c, c, r + 5, 0, Math.PI * 2);
      n.stroke();
      n.globalAlpha = 1;
    }
    n.fillStyle = C.tan;
    n.beginPath();
    n.arc(c, c + r * 0.12, r, 0, Math.PI * 2);
    n.fill();
    n.fillStyle = C.manila;
    n.beginPath();
    n.arc(c, fy, r, 0, Math.PI * 2);
    n.fill();
    n.lineWidth = Math.max(1.5, r * 0.07);
    n.strokeStyle = C.tan;
    n.beginPath();
    n.arc(c, fy, r * 0.78, 0, Math.PI * 2);
    n.stroke();
    const s = r / 10;
    n.fillStyle = C.forest;
    n.beginPath();
    n.moveTo(c + 1.5 * s, fy - 7 * s);
    n.lineTo(c - 4 * s, fy + 1 * s);
    n.lineTo(c - 0.2 * s, fy + 1 * s);
    n.lineTo(c - 1.6 * s, fy + 7 * s);
    n.lineTo(c + 4.2 * s, fy - 1.4 * s);
    n.lineTo(c + 0.4 * s, fy - 1.4 * s);
    n.closePath();
    n.fill();
    n.globalAlpha = 0.45;
    n.strokeStyle = C.bone;
    n.lineWidth = Math.max(1.5, r * 0.09);
    n.lineCap = 'round';
    n.beginPath();
    n.arc(c, fy, r * 0.88, Math.PI * 1.1, Math.PI * 1.45);
    n.stroke();
    n.globalAlpha = 1;
  };

  const paintEnv = (target: HTMLCanvasElement, gold: boolean) => {
    const ew = Math.ceil(envW * 1.5);
    const eh = Math.ceil(envH * 1.8);
    target.width = Math.ceil(ew * dpr);
    target.height = Math.ceil(eh * dpr);
    const e = target.getContext('2d');
    if (!e) return;
    e.setTransform(dpr, 0, 0, dpr, 0, 0);
    const glow = e.createRadialGradient(ew / 2, eh / 2, envH * 0.3, ew / 2, eh / 2, ew / 2);
    glow.addColorStop(0, gold ? C.manila : C.lilac);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    e.globalAlpha = gold ? 0.95 : 0.7;
    e.fillStyle = glow;
    e.fillRect(0, 0, ew, eh);
    e.globalAlpha = 1;
    const x = (ew - envW) / 2;
    const y = (eh - envH) / 2;
    if (envImg.complete && envImg.naturalWidth) e.drawImage(envImg, x, y, envW, envH);
    else {
      e.fillStyle = C.bone;
      e.fillRect(x, y, envW, envH);
    }
    if (gold) {
      // Tint only the paper, keeping the folds and the seal readable.
      e.globalCompositeOperation = 'source-atop';
      e.globalAlpha = 0.55;
      e.fillStyle = C.manila;
      e.fillRect(x, y, envW, envH);
      e.globalCompositeOperation = 'source-over';
      e.globalAlpha = 1;
      e.lineWidth = 3;
      e.strokeStyle = C.acid;
      e.strokeRect(x + 1.5, y + 1.5, envW - 3, envH - 3);
    }
  };

  const buildEnv = () => {
    envW = r * 3.6;
    envH = envW * (501 / 760);
    paintEnv(envSprite, false);
    paintEnv(goldSprite, true);
  };

  const buildPile = () => {
    pileD = r * 1.05;
    pileX = W - Math.max(pileD * 4.5, W * 0.12);
    let i = 0;
    const rnd = seeded(11);
    for (let row = 0; row < PILE_ROWS; row++) {
      const n = PILE_ROWS - row;
      for (let k = 0; k < n; k++) {
        pile[i].x = pileX + (k - (n - 1) / 2) * pileD + (rnd() - 0.5) * pileD * 0.2;
        pile[i].y = groundY + 2 - row * pileD * 0.55 - pileD * 0.3;
        pile[i].rot = (rnd() - 0.5) * 0.8;
        i++;
      }
    }
  };

  const resize = () => {
    const rect = frame.getBoundingClientRect();
    W = Math.max(1, Math.round(rect.width));
    H = Math.max(1, Math.round(rect.height));
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    groundY = H * 0.86;
    const u = Math.min(W, H * 1.4) / 700;
    r = Math.max(17, Math.min(30, 26 * u));
    // Bigger on desktop; on phones keep it from eating the play width.
    sqH = W >= 600 ? Math.min(200, H * 0.37) : Math.max(70, Math.min(130, H * 0.25));
    sqW = sqH * (SPRITE_W / SPRITE_H);
    const hud = Math.round(Math.max(18, Math.min(30, W * 0.035)));
    hudPx = hud;
    smallPx = Math.max(15, Math.round(hud * 0.68));
    stampPx = Math.round(Math.max(22, Math.min(44, W * 0.05)));
    fontHud = `800 ${hudPx}px ${display}`;
    fontSmall = `800 ${smallPx}px ${display}`;
    fontBig = `800 ${Math.round(Math.min(H * 0.42, 200))}px ${display}`;
    fontFloat = `800 ${Math.max(18, Math.round(r * 1.2))}px ${display}`;
    fontStamp = `800 ${stampPx}px ${display}`;
    if (!sx || phase === 'start' || phase === 'end') {
      sx = idleX();
      sTarget = sx;
    }
    sx = Math.min(Math.max(sx, sqW / 2), W - sqW / 2);
    sTarget = Math.min(Math.max(sTarget, sqW / 2), W - sqW / 2);
    buildBg();
    buildCoin();
    buildEnv();
    buildPile();
    draw(0);
  };

  const pace = () => 1 + Math.min(0.5, files * 0.08);

  const spawn = (env: boolean, gold = false) => {
    for (const it of items) {
      if (it.on) continue;
      it.on = true;
      it.env = env;
      it.gold = gold;
      it.landed = 0;
      const margin = env ? envW : r * 2;
      it.baseX = env ? rand(W * 0.25, W * 0.75) : rand(margin, W - margin);
      it.x = it.baseX;
      // Start fully above the frame; it slides and fades in.
      it.y = -(env ? envH * 0.9 : r * 1.6) - 24;
      const fast = Math.random() < 0.35;
      const u = H / 520;
      it.vy = (env ? rand(95, 120) * u : (fast ? rand(250, 320) : rand(130, 190)) * u) * pace();
      it.phase = rand(0, Math.PI * 2);
      it.amp = env ? rand(12, 24) : rand(4, 28);
      it.freq = rand(1.4, 2.8);
      it.rot = 0;
      return;
    }
  };

  // Turn on up to n idle bits from the pool and let init place each one.
  const emit = (n: number, flutter: boolean, init: (b: Bit) => void) => {
    for (const b of bits) {
      if (n <= 0) break;
      if (b.on) continue;
      n--;
      b.on = true;
      b.flutter = flutter;
      b.rot = rand(0, Math.PI);
      init(b);
      b.life = b.max;
    }
  };

  const pick = (list: string[]) => list[Math.floor(rand(0, list.length))];

  const burst = (x: number, y: number, count: number, palette: string[], big: boolean) => {
    emit(reduced ? Math.ceil(count / 3) : count, false, (b) => {
      b.x = x;
      b.y = y;
      const a = rand(0, Math.PI * 2);
      const sp = rand(120, big ? 520 : 340);
      b.vx = Math.cos(a) * sp;
      b.vy = Math.sin(a) * sp - (big ? 220 : 160);
      b.vr = rand(-10, 10);
      b.size = big ? rand(7, 16) : rand(4, 9);
      b.max = rand(0.5, big ? 1.1 : 0.8);
      b.color = pick(palette);
    });
  };

  const addFloat = (x: number, y: number, text: string) => {
    for (const f of floats) {
      if (f.on) continue;
      f.on = true;
      f.x = x;
      f.y = y;
      f.text = text;
      f.life = 0.8;
      return;
    }
  };

  const clearFx = () => {
    for (const it of items) it.on = false;
    for (const b of bits) b.on = false;
    for (const f of floats) f.on = false;
    stamp.on = false;
    shake = 0;
  };

  const reset = () => {
    clearFx();
    clock = 0;
    countT = COUNT;
    timeLeft = ROUND;
    score = 0;
    files = 0;
    nextEnvAt = ENV_EVERY;
    envQueued = 0;
    spawnIn = 0.3;
    goldAt = 8;
    goldDone = false;
    pilePop = 0;
    sq = 0;
    sqV = 0;
    nibble = 0;
    combo = 0;
    comboPop = 0;
    sPrev = sx;
  };

  const startShake = (time: number, amp: number) => {
    if (reduced || time < shake) return;
    shake = time;
    shakeAmp = amp;
  };

  const moveSquirrel = (dt: number) => {
    if (left !== right) sTarget += (right ? 1 : -1) * W * 1.3 * dt;
    sTarget = Math.min(Math.max(sTarget, sqW / 2), W - sqW / 2);
    sPrev = sx;
    sx += (sTarget - sx) * Math.min(1, dt * 16);
    const vx = (sx - sPrev) / dt;
    if (vx > 30) facing = 1;
    else if (vx < -30) facing = -1;
    // Underdamped spring: a catch squashes, then it overshoots into a stretch.
    sqV += (-320 * sq - 13 * sqV) * dt;
    sq += sqV * dt;
    nibble = Math.max(0, nibble - dt);
    comboPop = Math.max(0, comboPop - dt * 4);
    pilePop = Math.max(0, pilePop - dt * 5);
    const onPile = Math.abs(sx - pileX) < sqW * 0.5 + pileD * 4.5;
    pileAlpha += ((onPile ? 0.3 : 1) - pileAlpha) * Math.min(1, dt * 10);
  };

  const update = (dt: number) => {
    shake = Math.max(0, shake - dt);
    moveSquirrel(dt);
    if (phase === 'count') {
      const before = Math.ceil(countT / (COUNT / 3));
      countT -= dt;
      if (countT <= 0) {
        phase = 'play';
        clock = 0;
        blip(880, 0.16, 'square', 0.06, 0, 1);
      } else if (Math.ceil(countT / (COUNT / 3)) !== before) {
        blip(440, 0.08, 'square', 0.05, 0, 1);
      }
      return;
    }
    clock += dt;
    timeLeft -= dt;
    if (timeLeft <= 0) {
      timeLeft = 0;
      end();
      return;
    }
    const progress = 1 - timeLeft / ROUND;
    // The golden envelope always drops at the 8 second mark.
    if (!goldDone && clock >= goldAt) {
      goldDone = true;
      spawn(true, true);
    }
    spawnIn -= dt;
    if (spawnIn <= 0) {
      let envActive = false;
      for (const it of items) if (it.on && it.env && !it.landed) envActive = true;
      if (envQueued > 0 && !envActive) {
        envQueued--;
        spawn(true);
      } else spawn(false);
      spawnIn = (rand(0.3, 0.6) * (1 - 0.3 * progress)) / pace();
    }

    const top = groundY - sqH;
    const handX = sx + facing * sqW * 0.12;
    for (const it of items) {
      if (!it.on) continue;
      if (it.landed > 0) {
        it.landed -= dt;
        if (it.landed <= 0) it.on = false;
        continue;
      }
      const half = it.env ? envH * 0.5 : r;
      it.y += it.vy * dt;
      if (it.gold && !reduced) {
        glitterT -= dt;
        if (glitterT <= 0) {
          glitterT = 0.04;
          glitter(it.x + rand(-envW * 0.5, envW * 0.5), it.y + rand(-envH * 0.4, envH * 0.4));
        }
      }
      const sway = Math.sin(it.phase + clock * it.freq);
      it.x = it.baseX + sway * it.amp;
      it.rot = sway * (it.env ? 0.18 : 0.3);
      const halfW = it.env ? envW * 0.7 : r * 0.8;
      if (
        Math.abs(it.x - handX) < sqW * 0.45 + halfW &&
        it.y + half > top + sqH * 0.12 &&
        it.y - half < top + sqH * 0.72
      ) {
        it.on = false;
        catchItem(it);
        continue;
      }
      // Missed: settle on the ground line, then fade out.
      if (it.y + half >= groundY + 6) {
        it.y = groundY + 6 - half;
        it.rot *= 0.3;
        it.landed = LAND_FADE;
        combo = 0;
        startShake(0.12, 4);
        burst(it.x, groundY + 4, 4, bitColors, false);
        blip(140, 0.1, 'triangle', 0.07, 0, 0.6);
      }
    }

    updateBits(dt);
    for (const f of floats) {
      if (!f.on) continue;
      f.life -= dt;
      if (f.life <= 0) f.on = false;
      else if (!reduced) f.y -= 70 * dt;
    }
    if (stamp.on) {
      stamp.life -= dt;
      if (stamp.life <= 0) stamp.on = false;
    }
  };

  const updateBits = (dt: number) => {
    for (const b of bits) {
      if (!b.on) continue;
      b.life -= dt;
      if (b.life <= 0) {
        b.on = false;
        continue;
      }
      if (b.flutter) {
        // Paper confetti: light, swaying, with drag.
        b.vy += 260 * dt;
        b.vy *= 0.98;
        b.x += (b.vx + Math.sin(amb * 5 + b.rot) * 40) * dt;
      } else {
        b.vy += 900 * dt;
        b.vx *= 0.985;
        b.x += b.vx * dt;
      }
      b.y += b.vy * dt;
      b.rot += b.vr * dt;
    }
  };

  // Paper confetti raining from the top of the stage.
  const confetti = (count: number) => {
    emit(reduced ? Math.ceil(count / 4) : count, true, (b) => {
      b.x = rand(0, W);
      b.y = rand(-30, H * 0.25);
      b.vx = rand(-30, 30);
      b.vy = rand(60, 200);
      b.vr = rand(-6, 6);
      b.size = rand(7, 13);
      b.max = rand(2, 3.2);
      b.color = pick(bitColors);
    });
  };

  const glitter = (x: number, y: number) => {
    emit(1, true, (b) => {
      b.x = x;
      b.y = y;
      b.vx = rand(-20, 20);
      b.vy = rand(-40, 10);
      b.vr = rand(-8, 8);
      b.size = rand(3, 6);
      b.max = rand(0.4, 0.7);
      b.color = Math.random() < 0.5 ? C.acid : C.manila;
    });
  };

  const catchItem = (it: Item) => {
    sq = 1;
    sqV = 0;
    nibble = 0.3;
    if (it.gold) {
      files++;
      score += GOLD_BONUS;
      queueEnvelopes();
      burst(it.x, it.y, 70, bitColors, true);
      confetti(70);
      addFloat(it.x, it.y - envH, '+210');
      stamp.text = 'Golden file! +210';
      stamp.on = true;
      stamp.life = stamp.max = 1.5;
      stamp.x = W / 2;
      stamp.y = H * 0.38;
      pilePop = 1;
      startShake(0.45, 9);
      for (let i = 0; i < 5; i++) blip(523 * 1.26 ** i, 0.16, 'triangle', 0.1, i * 0.06, 1.1);
      return;
    }
    if (it.env) {
      files++;
      burst(it.x, it.y, 34, envColors, true);
      stamp.text = 'File sold!';
      stamp.on = true;
      stamp.life = stamp.max = 1.2;
      stamp.x = Math.min(Math.max(it.x, W * 0.25), W * 0.75);
      stamp.y = H * 0.38;
      startShake(0.3, 6);
      confetti(36);
      blip(523, 0.18, 'triangle', 0.12);
      blip(659, 0.18, 'triangle', 0.1, 0.07);
      blip(784, 0.3, 'triangle', 0.1, 0.14, 1.2);
      return;
    }
    score += SAT;
    combo = Math.min(combo + 1, 10);
    comboPop = 1;
    burst(it.x, it.y, 12, bitColors, false);
    addFloat(it.x, it.y - r, '+21');
    pilePop = 1;
    blip(520 + combo * 55, 0.09, 'square', 0.05);
    queueEnvelopes();
  };

  const queueEnvelopes = () => {
    while (score >= nextEnvAt) {
      envQueued++;
      nextEnvAt += ENV_EVERY;
    }
  };

  // Paper chip with an offset ink shadow. Uses the current font.
  const chip = (
    text: string,
    x: number,
    y: number,
    h: number,
    fill: string,
    alignRight: boolean
  ) => {
    const pad = h * 0.45;
    const w = ctx.measureText(text).width + pad * 2;
    const x0 = alignRight ? x - w : x;
    ctx.fillStyle = C.ink;
    ctx.fillRect(x0 + 4, y + 5, w, h);
    ctx.fillStyle = fill;
    ctx.fillRect(x0, y, w, h);
    ctx.fillStyle = C.ink;
    ctx.textAlign = 'left';
    ctx.fillText(text, x0 + pad, y + h / 2 + 1);
  };

  // Big centre label; t runs 0..1 over its life.
  const bigText = (text: string, t: number) => {
    ctx.font = fontBig;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const sc = reduced ? 1 : t < 0.2 ? 1.5 - (t / 0.2) * 0.5 : 1 - (t - 0.2) * 0.12;
    ctx.setTransform(dpr * sc, 0, 0, dpr * sc, dpr * (W / 2), dpr * (H * 0.42));
    ctx.globalAlpha = t > 0.75 ? Math.max(0, (1 - t) * 4) : 1;
    ctx.fillStyle = C.ink;
    ctx.fillText(text, 6, 8);
    ctx.fillStyle = C.acid;
    ctx.fillText(text, 0, 0);
    ctx.globalAlpha = 1;
  };

  const draw = (dt: number) => {
    if (!W) return;
    let ox = 0;
    let oy = 0;
    if (shake > 0) {
      const k = Math.min(1, shake * 8) * shakeAmp;
      ox = rand(-k, k);
      oy = rand(-k, k);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    // Parallax: layers slide against the squirrel by depth, clouds also drift.
    const cam = reduced ? 0 : (sx - W / 2) / (W / 2 || 1);
    ctx.drawImage(sky, -PM - cam * 6 + ox, oy, W + PM * 2, H);
    if (!reduced) {
      for (const tw of twinkle) {
        const a = Math.sin(amb * tw.sp + tw.ph);
        if (a <= 0) continue;
        ctx.globalAlpha = a * a * 0.9;
        const x = tw.x - PM - cam * 6 + ox;
        ctx.drawImage(starSprite, x - tw.s / 2, tw.y - tw.s / 2 + oy, tw.s, tw.s);
      }
      ctx.globalAlpha = 1;
    }
    const drift = reduced ? 0 : (amb * 9) % W;
    const cx = -drift - cam * 14 + ox;
    ctx.drawImage(clouds, cx, oy, W, H);
    ctx.drawImage(clouds, cx + W, oy, W, H);
    if (cx > 0) ctx.drawImage(clouds, cx - W, oy, W, H);
    ctx.drawImage(hills, -PM - cam * 24 + ox, oy, W + PM * 2, H);

    // Nut stash pile grows on the ground as the score climbs.
    const stash = Math.min(PILE_MAX, Math.floor(score / SAT));
    if (stash > 0 && phase !== 'start') {
      const ps = pileD * 1.25;
      // Sits behind everything; fades back when the squirrel stands on it.
      ctx.globalAlpha = pileAlpha;
      for (let i = 0; i < stash; i++) {
        const p = pile[i];
        const pop = i === stash - 1 && !reduced ? 1 + pilePop * 0.6 : 1;
        const c = Math.cos(p.rot) * pop;
        const s = Math.sin(p.rot) * pop;
        ctx.setTransform(dpr * c, dpr * s, -dpr * s, dpr * c, dpr * (p.x + ox), dpr * (p.y + oy));
        ctx.drawImage(pileSprite, -ps / 2, -ps / 2, ps, ps);
      }
      ctx.globalAlpha = 1;
    }

    // Falling things; missed ones sit on the ground and fade.
    for (const it of items) {
      if (!it.on) continue;
      const c = Math.cos(it.rot);
      const s = Math.sin(it.rot);
      let flat = 1;
      const half = it.env ? envH * 0.5 : r;
      // Fade in while sliding down past the top edge.
      ctx.globalAlpha = Math.max(0, Math.min(1, (it.y + half) / (H * 0.14)));
      if (it.landed > 0) {
        const t = it.landed / LAND_FADE;
        ctx.globalAlpha = t;
        flat = reduced ? 1 : 0.75 + t * 0.25;
      }
      ctx.setTransform(
        dpr * c,
        dpr * s,
        -dpr * s * flat,
        dpr * c * flat,
        dpr * (it.x + ox),
        dpr * (it.y + oy)
      );
      if (it.env) {
        const spr = it.gold ? goldSprite : envSprite;
        const w = spr.width / dpr;
        const h = spr.height / dpr;
        ctx.drawImage(spr, -w / 2, -h / 2, w, h);
        if (it.gold && !reduced) {
          // Four sparkles orbit and twinkle around the golden envelope.
          const a0 = ctx.globalAlpha;
          for (let k = 0; k < 4; k++) {
            const ang = amb * 2.2 + (k * Math.PI) / 2;
            const tw = Math.abs(Math.sin(amb * 6 + k * 1.7));
            const ss = 8 + tw * 10;
            ctx.globalAlpha = a0 * (0.4 + tw * 0.6);
            ctx.drawImage(
              starSprite,
              Math.cos(ang) * envW * 0.62 - ss / 2,
              Math.sin(ang) * envH * 0.75 - ss / 2,
              ss,
              ss
            );
          }
        }
      } else ctx.drawImage(coinSprite, -coinSize / 2, -coinSize / 2, coinSize, coinSize);
    }
    ctx.globalAlpha = 1;

    // Squirrel with a soft paper shadow.
    ctx.setTransform(dpr, 0, 0, dpr, dpr * ox, dpr * oy);
    ctx.globalAlpha = 0.25;
    ctx.fillStyle = C.ink;
    ctx.beginPath();
    ctx.ellipse(sx, groundY + 4, sqW * 0.38 * (1 + sq * 0.15), sqH * 0.05, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    const k = reduced ? 0.4 : 1;
    const sqX = 1 + sq * 0.16 * k;
    const sqY = 1 - sq * 0.2 * k;
    const moving = Math.abs(sx - sPrev) > (dt || 0.016) * 120;
    const bob = moving && !reduced ? Math.abs(Math.sin(clock * 18)) * sqH * 0.04 : 0;
    let frameIdx = 0;
    if (phase === 'start' || phase === 'end') frameIdx = 3;
    else if (nibble > 0) frameIdx = 1;
    else if (moving) frameIdx = 2;
    ctx.setTransform(
      dpr * facing * sqX,
      0,
      0,
      dpr * sqY,
      dpr * (sx + ox),
      dpr * (groundY + 6 + oy - bob)
    );
    if (squirrel.complete && squirrel.naturalWidth) {
      ctx.drawImage(squirrel, frameIdx * SPRITE_W, 0, SPRITE_W, SPRITE_H, -sqW / 2, -sqH, sqW, sqH);
    }

    // Paper bits.
    for (const b of bits) {
      if (!b.on) continue;
      const c = Math.cos(b.rot);
      const s = Math.sin(b.rot);
      ctx.setTransform(dpr * c, dpr * s, -dpr * s, dpr * c, dpr * (b.x + ox), dpr * (b.y + oy));
      ctx.globalAlpha = Math.min(1, (b.life / b.max) * 2);
      ctx.fillStyle = b.color;
      ctx.fillRect(-b.size / 2, -b.size * 0.35, b.size, b.size * 0.7);
    }
    ctx.globalAlpha = 1;

    // +21 labels.
    ctx.font = fontFloat;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const f of floats) {
      if (!f.on) continue;
      const t = 1 - f.life / 0.8;
      const pop = reduced
        ? 1
        : t < 0.15
          ? 0.6 + (t / 0.15) * 0.7
          : 1.3 - Math.min(0.3, (t - 0.15) * 1.2);
      ctx.setTransform(dpr * pop, 0, 0, dpr * pop, dpr * (f.x + ox), dpr * (f.y + oy));
      ctx.globalAlpha = Math.min(1, f.life * 3);
      ctx.lineWidth = 5;
      ctx.strokeStyle = C.ink;
      ctx.strokeText(f.text, 0, 0);
      ctx.fillStyle = C.acid;
      ctx.fillText(f.text, 0, 0);
    }
    ctx.globalAlpha = 1;

    // File sold stamp.
    if (stamp.on) {
      const t = 1 - stamp.life / stamp.max;
      const sc = reduced ? 1 : t < 0.12 ? 1.8 - (t / 0.12) * 0.8 : 1;
      const rot = -0.16;
      const c = Math.cos(rot) * sc;
      const s = Math.sin(rot) * sc;
      ctx.setTransform(
        dpr * c,
        dpr * s,
        -dpr * s,
        dpr * c,
        dpr * (stamp.x + ox),
        dpr * (stamp.y + oy)
      );
      ctx.globalAlpha = Math.min(1, stamp.life * 3);
      ctx.font = fontStamp;
      ctx.textAlign = 'center';
      const tw = ctx.measureText(stamp.text).width;
      const pw = tw + 36;
      const ph = stampPx * 1.6;
      ctx.fillStyle = C.ink;
      ctx.fillRect(-pw / 2 + 5, -ph / 2 + 6, pw, ph);
      ctx.fillStyle = C.bone;
      ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
      ctx.strokeStyle = C.violet;
      ctx.lineWidth = 4;
      ctx.strokeRect(-pw / 2 + 7, -ph / 2 + 7, pw - 14, ph - 14);
      ctx.fillStyle = C.violet;
      ctx.fillText(stamp.text, 0, 2);
      ctx.globalAlpha = 1;
    }

    if (phase !== 'play' && phase !== 'count') return;

    if (phase === 'count') {
      const step = COUNT / 3;
      const n = Math.max(1, Math.ceil(countT / step));
      bigText(String(n), 1 - (countT - (n - 1) * step) / step);
    } else if (clock < GO) bigText('Go!', clock / GO);
    else if (timeLeft <= 3) {
      const frac = timeLeft - Math.floor(timeLeft);
      bigText(String(Math.ceil(timeLeft)), 1 - frac);
    }

    // HUD.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = fontHud;
    ctx.textBaseline = 'middle';
    const pad = Math.max(10, W * 0.018);
    const hudH = hudPx * 1.7;
    chip(`${score} sats`, pad, pad, hudH, C.acid, false);
    chip(String(Math.ceil(timeLeft)), W - pad, pad, hudH, timeLeft <= 5 ? C.manila : C.bone, true);
    if (combo >= 2) {
      ctx.font = fontSmall;
      const h = smallPx * 1.7;
      const pop = reduced ? 1 : 1 + comboPop * 0.25;
      ctx.setTransform(dpr * pop, 0, 0, dpr * pop, dpr * pad, dpr * (pad + hudH + 12));
      chip(`${combo}x combo`, 0, 0, h, C.lilac, false);
    }
  };

  const active = () => phase === 'play' || phase === 'count';

  const loop = (now: number) => {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    amb += dt;
    if (active()) update(dt);
    else {
      updateBits(dt);
      shake = Math.max(0, shake - dt);
    }
    draw(dt);
    // Idle screens keep drifting unless reduced motion is on.
    if (!paused && (active() || !reduced)) raf = requestAnimationFrame(loop);
  };
  const run = () => {
    if (raf || paused) return;
    last = performance.now();
    raf = requestAnimationFrame(loop);
  };

  const end = () => {
    phase = 'end';
    clearFx();
    sx = idleX();
    sTarget = sx;
    facing = 1;
    sq = 0;
    sqV = 0;
    combo = 0;
    pileAlpha = 1;
    blip(392, 0.12, 'triangle', 0.1, 0, 1);
    blip(523, 0.12, 'triangle', 0.1, 0.1, 1);
    blip(784, 0.28, 'triangle', 0.1, 0.2, 1);
    confetti(80);
    cb.onEnd(score, files);
  };

  const setPausedState = () => {
    const p = hidden || !inView;
    if (p === paused) return;
    paused = p;
    if (active()) cb.onPause(p);
    if (p) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      left = right = false;
    } else run();
  };
  const onVis = () => {
    hidden = document.hidden;
    setPausedState();
  };
  document.addEventListener('visibilitychange', onVis);
  const io = new IntersectionObserver(
    (entries) => {
      inView = entries[0]?.isIntersecting ?? true;
      setPausedState();
    },
    { threshold: 0.35 }
  );
  io.observe(frame);

  const ro = new ResizeObserver(() => resize());
  ro.observe(frame);
  const onImg = () => {
    buildEnv();
    draw(0);
  };
  squirrel.addEventListener('load', onImg);
  envImg.addEventListener('load', onImg);
  document.fonts?.ready.then(() => draw(0));
  resize();
  run();

  return {
    start() {
      reset();
      phase = 'count';
      if (paused) cb.onPause(true);
      run();
    },
    setSound(on: boolean) {
      soundOn = on;
      if (on && !audio) {
        const AC = window.AudioContext;
        if (AC) audio = new AC();
      }
      if (on && audio?.state === 'suspended') void audio.resume();
      if (on) blip(660, 0.08, 'square', 0.05);
    },
    key(e: KeyboardEvent, down: boolean) {
      const k = e.key;
      const isLeft = k === 'ArrowLeft' || k === 'a' || k === 'A';
      const isRight = k === 'ArrowRight' || k === 'd' || k === 'D';
      if (!active()) return;
      if (isLeft) left = down;
      else if (isRight) right = down;
      if (isLeft || isRight || k === ' ' || k === 'ArrowUp' || k === 'ArrowDown')
        e.preventDefault();
    },
    pointer(e: PointerEvent) {
      if (!active()) return;
      const rect = canvas.getBoundingClientRect();
      sTarget = ((e.clientX - rect.left) / rect.width) * W;
    },
    destroy() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      mq.removeEventListener('change', onMq);
      squirrel.removeEventListener('load', onImg);
      envImg.removeEventListener('load', onImg);
      void audio?.close();
      audio = null;
    },
  };
}

export function StashRun() {
  const uid = useId();
  const [phase, setPhase] = useState<Phase>('start');
  const [result, setResult] = useState({ sats: 0, files: 0 });
  const [sound, setSound] = useState(false);
  const [paused, setPaused] = useState(false);
  const [copied, setCopied] = useState(false);
  const [live, setLive] = useState('');
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const againRef = useRef<HTMLButtonElement>(null);
  const engRef = useRef<Engine | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const frame = frameRef.current;
    if (!canvas || !frame) return;
    const eng = createEngine(canvas, frame, {
      onEnd: (sats, files) => {
        setResult({ sats, files });
        setPhase('end');
        setPaused(false);
        setLive(
          `Round over. You stashed ${sats} sats and sold ${files} ${files === 1 ? 'file' : 'files'}.`
        );
      },
      onPause: setPaused,
    });
    engRef.current = eng;
    return () => {
      eng.destroy();
      engRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (phase === 'end') againRef.current?.focus({ preventScroll: true });
  }, [phase]);

  const start = () => {
    setPhase('play');
    setCopied(false);
    setLive('');
    engRef.current?.start();
    frameRef.current?.focus({ preventScroll: true });
  };

  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    engRef.current?.setSound(next);
  };

  const copy = async () => {
    const ok = await copyToClipboard(`I stashed ${result.sats} sats on Stashu`);
    setCopied(ok);
    if (ok) window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <section className="sr" id="stash-run" aria-labelledby={`${uid}-t`}>
      <div className="sr-wrap">
        <header className="sr-head">
          <h2 id={`${uid}-t`} className="sr-headline">
            Stash run
          </h2>
          <p className="sr-lede">Catch falling sats. Every 105 sats sells a file.</p>
        </header>
        <div
          ref={frameRef}
          className={`sr-frame${phase === 'play' ? ' is-playing' : ''}`}
          tabIndex={0}
          aria-label="Stash run. Move the squirrel with the arrow keys, A and D, the mouse or touch."
          onKeyDown={(e) => {
            if (
              phase !== 'play' &&
              e.target === e.currentTarget &&
              (e.key === 'Enter' || e.key === ' ')
            ) {
              e.preventDefault();
              start();
              return;
            }
            if (e.target !== e.currentTarget && (e.key === 'Enter' || e.key === ' ')) return;
            engRef.current?.key(e.nativeEvent, true);
          }}
          onKeyUp={(e) => engRef.current?.key(e.nativeEvent, false)}
          onPointerMove={(e) => engRef.current?.pointer(e.nativeEvent)}
          onPointerDown={(e) => engRef.current?.pointer(e.nativeEvent)}
        >
          <canvas
            ref={canvasRef}
            className="sr-canvas"
            role="img"
            aria-label="A paper squirrel catching falling sats coins and sealed envelopes"
          />

          {phase === 'start' && (
            <div className="sr-overlay sr-intro">
              <p className="sr-sub">Catch the sats</p>
              <button type="button" className="sr-btn sr-btn-go sr-btn-big" onClick={start}>
                Start
              </button>
              <p className="sr-hint">← → or drag</p>
            </div>
          )}

          {phase === 'end' && (
            <div className="sr-overlay sr-end">
              <p className="sr-score">
                <span className="sr-score-n">{result.sats.toLocaleString('en-US')}</span> sats
              </p>
              <p className="sr-files">
                {result.files} {result.files === 1 ? 'file' : 'files'} sold
              </p>
              <div className="sr-actions">
                <button type="button" className="sr-btn sr-btn-ghost" onClick={copy}>
                  {copied ? 'Copied!' : 'Copy score'}
                </button>
                <button ref={againRef} type="button" className="sr-btn sr-btn-go" onClick={start}>
                  Play again
                </button>
              </div>
            </div>
          )}

          {phase === 'play' && paused && <p className="sr-paused">Paused</p>}
          <button
            type="button"
            className="sr-sound"
            aria-pressed={sound}
            onClick={toggleSound}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
              {sound ? (
                <path className="sr-wave" d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />
              ) : (
                <path className="sr-wave" d="M16 9.5l5 5M21 9.5l-5 5" />
              )}
            </svg>
            Sound
          </button>
        </div>

        <p className="sr-live" aria-live="polite">
          {live}
        </p>
      </div>
    </section>
  );
}
