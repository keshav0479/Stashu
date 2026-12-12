import { useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { PixelIcon } from '../components/PixelIcon';
import './stash-run.css';
import { copyToClipboard } from '../lib/clipboard';

const ROUND = 20;
const COUNT = 2.1;
const GO = 0.6;
const SAT = 21;
const ENV_EVERY = 105;
const MAX_ITEMS = 32;
const MAX_BITS = 320;
const MAX_FLOATS = 16;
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
  const C = {
    ink: '#121c3b',
    cream: '#fffdf1',
    orange: '#ffac35',
    blue: '#a4dbff',
    violet: '#332774',
    gold: '#ffda4b',
  };
  const display = '"Jersey 10", monospace';
  const bitColors = [C.gold, C.cream, C.blue, C.orange];
  const envColors = [C.cream, C.blue, C.cream];

  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reduced = mq.matches;
  const onMq = () => {
    reduced = mq.matches;
  };
  mq.addEventListener('change', onMq);

  const squirrel = loadImage('/art/valley/runner.webp');
  const coin = loadImage('/art/valley/coin.webp');
  const envelope = loadImage('/art/valley/letter.webp');
  const goldenFile = loadImage('/art/valley/folder.webp');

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
  // Keep confetti moving briefly after a round ends.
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
  let jump = 0;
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
  const idleX = () => Math.max(sqW * 0.8, W * 0.2);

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
    sqH = Math.min(W * 0.27, H * 0.295, 242);
    sqW = sqH;
    coinSize = Math.ceil(r * 2.55);
    envW = r * 3.5;
    envH = envW * 0.67;
    const hud = Math.round(Math.max(24, Math.min(36, W * 0.045)));
    hudPx = hud;
    smallPx = Math.max(20, Math.round(hud * 0.75));
    stampPx = Math.round(Math.max(22, Math.min(44, W * 0.05)));
    fontHud = `400 ${hudPx}px ${display}`;
    fontSmall = `400 ${smallPx}px ${display}`;
    fontBig = `400 ${Math.round(Math.min(H * 0.42, W * 0.36, 200))}px ${display}`;
    fontFloat = `400 ${Math.max(26, Math.round(r * 1.5))}px ${display}`;
    fontStamp = `400 ${stampPx}px ${display}`;
    if (!sx || phase === 'start' || phase === 'end') {
      sx = idleX();
      sTarget = sx;
    }
    sx = Math.min(Math.max(sx, sqW / 2), W - sqW / 2);
    sTarget = Math.min(Math.max(sTarget, sqW / 2), W - sqW / 2);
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
    jump = 0;
    left = right = false;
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
    const vx = (sx - sPrev) / Math.max(dt, 0.001);
    if (vx > 30) facing = 1;
    else if (vx < -30) facing = -1;
    jump = Math.max(0, jump - dt);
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
    // The golden file always drops at the 8 second mark.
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
    const handX = sx + facing * sqW * 0.07;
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
      b.color = Math.random() < 0.5 ? C.gold : C.orange;
    });
  };

  const catchItem = (it: Item) => {
    jump = 0.3;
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

  // Score and time labels.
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
    ctx.fillStyle = C.gold;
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
    // The static landscape lives behind the transparent canvas.
    ctx.clearRect(0, 0, W, H);

    // Coin pile grows on the ground as the score climbs.
    const stash = Math.min(PILE_MAX, Math.floor(score / SAT));
    if (stash > 0 && phase !== 'start' && coin.naturalWidth) {
      const ps = pileD * 1.25;
      // Sits behind everything; fades back when the squirrel stands on it.
      ctx.globalAlpha = pileAlpha;
      for (let i = 0; i < stash; i++) {
        const p = pile[i];
        const pop = i === stash - 1 && !reduced ? 1 + pilePop * 0.6 : 1;
        const c = Math.cos(p.rot) * pop;
        const s = Math.sin(p.rot) * pop;
        ctx.setTransform(dpr * c, dpr * s, -dpr * s, dpr * c, dpr * (p.x + ox), dpr * (p.y + oy));
        ctx.drawImage(coin, -ps / 2, -ps / 2, ps, ps);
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
        const sprite = it.gold ? goldenFile : envelope;
        if (sprite.naturalWidth) ctx.drawImage(sprite, -envW / 2, -envW / 2, envW, envW);
      } else if (coin.naturalWidth)
        ctx.drawImage(coin, -coinSize / 2, -coinSize / 2, coinSize, coinSize);
    }
    ctx.globalAlpha = 1;

    // Two frames of the run cycle, a standing pose, and a short jump on a catch.
    const moving = Math.abs(sx - sPrev) > (dt || 0.016) * 120;
    const running = moving && phase === 'play' && !reduced;
    const pose = phase === 'end' || jump > 0 ? 3 : running ? 1 + (Math.floor(clock * 10) % 2) : 0;
    const t = jump / 0.3;
    const height = reduced ? 0 : 4 * t * (1 - t) * sqH * 0.25;
    ctx.setTransform(dpr * facing, 0, 0, dpr, dpr * (sx + ox), dpr * (groundY + oy));
    ctx.fillStyle = '#0c093877';
    ctx.fillRect(-sqW * 0.36, 0, sqW * 0.72, sqH * 0.05);
    if (squirrel.naturalWidth) {
      const size = squirrel.naturalWidth / 2;
      ctx.drawImage(
        squirrel,
        (pose % 2) * size,
        Math.floor(pose / 2) * size,
        size,
        size,
        -sqW / 2,
        -sqH * 0.92 - height,
        sqW,
        sqH
      );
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
      ctx.fillStyle = C.gold;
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
      ctx.fillStyle = C.cream;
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
    chip(`${score} sats`, pad, pad, hudH, C.gold, false);
    chip(String(Math.ceil(timeLeft)), W - pad, pad, hudH, timeLeft <= 5 ? C.orange : C.cream, true);
    if (combo >= 2) {
      ctx.font = fontSmall;
      const h = smallPx * 1.7;
      const pop = reduced ? 1 : 1 + comboPop * 0.25;
      ctx.setTransform(dpr * pop, 0, 0, dpr * pop, dpr * pad, dpr * (pad + hudH + 12));
      chip(`${combo}x combo`, 0, 0, h, C.blue, false);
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
    if (!paused && (active() || bits.some((bit) => bit.on))) raf = requestAnimationFrame(loop);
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
    jump = 0;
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
      inView = (entries[0]?.intersectionRatio ?? 1) >= 0.35;
      setPausedState();
    },
    { threshold: 0.35 }
  );
  io.observe(frame);

  const ro = new ResizeObserver(() => resize());
  ro.observe(frame);
  const onImg = () => {
    draw(0);
  };
  squirrel.addEventListener('load', onImg);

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
      if (!active() || paused) return;
      if (isLeft) left = down;
      else if (isRight) right = down;
      if (isLeft || isRight || k === ' ' || k === 'ArrowUp' || k === 'ArrowDown')
        e.preventDefault();
    },
    pointer(e: PointerEvent) {
      if (!active() || paused) return;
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

      void audio?.close();
      audio = null;
    },
  };
}

export function StashRun() {
  const [phase, setPhase] = useState<Phase>('start');
  const [result, setResult] = useState({ sats: 0, files: 0 });
  const [sound, setSound] = useState(false);
  const [paused, setPaused] = useState(false);
  const [copied, setCopied] = useState<boolean | null>(null);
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
    setCopied(null);
    setLive('Round starting. Catch coins and files for 20 seconds.');
    frameRef.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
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
  };

  return (
    <div
      ref={frameRef}
      className={`sr-frame${phase === 'play' ? ' is-playing' : ''}`}
      tabIndex={phase === 'play' ? 0 : -1}
      role="group"
      aria-label="Stash Run. Move with the arrow keys, A and D, the mouse or touch."
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget && (e.key === ' ' || e.key === 'Enter')) return;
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
        aria-label="Stashu catching falling coins and files"
      />
      {phase === 'start' && (
        <div className="sr-overlay sr-intro">
          <h2>
            Stash <span>Run</span>
          </h2>
          <p>Catch as many coins and files as you can in 20 seconds.</p>
          <button type="button" className="btn-primary" onClick={start}>
            <PixelIcon name="gamepad" size={24} /> Play game
          </button>
          <p className="sr-hint">
            <kbd>←</kbd> <kbd>→</kbd> or drag to move
          </p>
          <img className="sr-chest" alt="" src="/art/valley/chest.webp" width={144} />
        </div>
      )}
      {phase === 'end' && (
        <div className="sr-overlay sr-end">
          <h2>
            <span>{result.sats.toLocaleString('en-US')}</span> sats
          </h2>
          <p>
            {result.files} {result.files === 1 ? 'file' : 'files'} sold
          </p>
          <div className="sr-actions">
            <button type="button" className="btn-secondary" onClick={copy}>
              {copied === null ? 'Copy score' : copied ? 'Copied!' : 'Copy failed'}
            </button>
            <button ref={againRef} type="button" className="btn-primary" onClick={start}>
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
        onPointerMove={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {sound ? <Volume2 size={19} /> : <VolumeX size={19} />} Sound {sound ? 'on' : 'off'}
      </button>
      <p className="sr-only" aria-live="polite">
        {live}
      </p>
    </div>
  );
}
