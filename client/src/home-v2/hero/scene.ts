import * as THREE from 'three';

/**
 * Home v2 hero: a floating cut-paper island in a deep violet sky. The squirrel
 * lives by a tree with a hollow. Click (or drop a real file) and a sealed file
 * falls; the squirrel runs, carries it to the hollow and stashes it. Paper
 * buyers then walk up and pay, and coins fly to the sats counter.
 *
 * Plain three.js, no post-processing. Everything is built from a few
 * primitives plus paper textures, so the chunk stays small.
 */

export interface HeroStats {
  stashed: number;
  sats: number;
}

export interface HeroScene {
  dropFile: (name?: string, at?: { x: number; y: number }) => void;
  setPointer: (x: number, y: number) => void;
  setScroll: (progress: number) => void;
  /** Screen position (px, relative to canvas) of a file's label, for DOM tags. */
  onLabels: (cb: (labels: { id: number; name: string; x: number; y: number }[]) => void) => void;
  onStats: (cb: (s: HeroStats) => void) => void;
  onCoin: (cb: (from: { x: number; y: number }) => void) => void;
  dispose: () => void;
}

const C = {
  space: 0x1b1240,
  forest: 0x1f3327,
  green: 0x2f4a37,
  sage: 0x9db08f,
  acid: 0xc8f031,
  manila: 0xf2cf5b,
  tan: 0xd9a15c,
  bone: 0xf2f3ea,
  violet: 0x5b3fc4,
  lilac: 0xc6b3ea,
  ink: 0x141a15,
};

const PRICE = 2100;
const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** Fibrous paper grain, used as a bump/roughness map on every paper surface. */
function paperTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = '#808080';
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 2600; i++) {
    const v = 110 + Math.random() * 40;
    g.strokeStyle = `rgba(${v},${v},${v},0.35)`;
    g.lineWidth = Math.random() * 1.2;
    const x = Math.random() * size;
    const y = Math.random() * size;
    const a = Math.random() * Math.PI;
    const l = 2 + Math.random() * 9;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Nudges vertices so cut-paper shapes look hand cut, not machined. */
function jitter(geo: THREE.BufferGeometry, amount: number) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    p.setXYZ(
      i,
      p.getX(i) + rand(-amount, amount),
      p.getY(i) + rand(-amount * 0.4, amount * 0.4),
      p.getZ(i) + rand(-amount, amount)
    );
  }
  geo.computeVertexNormals();
  return geo;
}

export function createHeroScene(
  canvas: HTMLCanvasElement,
  opts: { mobile: boolean; reducedMotion: boolean }
): HeroScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, opts.mobile ? 1.5 : 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = !opts.mobile;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(C.space, 18, 42);

  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
  const camBase = new THREE.Vector3(0, 5.2, 21);
  const lookAt = new THREE.Vector3(0, 0.6, 0);

  // ---------- light
  // Warm key from the front-left, violet rim from behind, low fill, for depth.
  scene.add(new THREE.HemisphereLight(0xe8dcff, 0x2a1f55, 0.85));
  const sun = new THREE.DirectionalLight(0xffd9a0, 2.9);
  sun.position.set(-6, 10, 7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -7;
  sun.shadow.camera.right = 7;
  sun.shadow.camera.top = 7;
  sun.shadow.camera.bottom = -7;
  sun.shadow.radius = 4;
  sun.shadow.bias = -0.0015;
  scene.add(sun);
  const rim = new THREE.PointLight(C.acid, 14, 14, 2);
  rim.position.set(5, 2, -3);
  scene.add(rim);
  const back = new THREE.DirectionalLight(0x8b6bff, 2.4);
  back.position.set(3, 6, -10);
  scene.add(back);
  const hollowGlow = new THREE.PointLight(C.manila, 0, 4, 2);
  scene.add(hollowGlow);

  const grain = paperTexture();
  const paper = (color: number, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
    new THREE.MeshStandardMaterial({
      color,
      roughness: 0.92,
      metalness: 0,
      bumpMap: grain,
      bumpScale: 0.6,
      flatShading: true,
      ...extra,
    });
  const disposables: { dispose: () => void }[] = [grain];
  const track = <T extends { dispose: () => void }>(x: T) => {
    disposables.push(x);
    return x;
  };

  // ---------- stars
  let starPos = new Float32Array(0);
  const starGeo = track(new THREE.BufferGeometry());
  {
    const n = opts.mobile ? 260 : 600;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const r = rand(20, 38);
      const th = rand(0, Math.PI * 2);
      const ph = rand(0.1, Math.PI * 0.62);
      pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
      pos[i * 3 + 1] = r * Math.cos(ph) - 4;
      pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th) - 12;
    }
    starPos = pos;
    starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = track(
      new THREE.PointsMaterial({ color: C.lilac, size: 0.09, transparent: true, opacity: 0.85 })
    );
    scene.add(new THREE.Points(starGeo, mat));
  }

  const pebbles: THREE.Object3D[] = [];

  // ---------- island
  const world = new THREE.Group();
  scene.add(world);
  const ISLAND_R = 4.6;
  {
    const top = new THREE.Mesh(
      track(jitter(new THREE.CylinderGeometry(ISLAND_R, ISLAND_R * 0.94, 0.42, 22, 1), 0.03)),
      track(paper(C.acid, { flatShading: false }))
    );
    top.receiveShadow = true;
    top.position.y = -0.21;
    world.add(top);
    // Paper strata under the grass.
    const layers = [
      { r: ISLAND_R * 0.95, h: 0.5, c: C.sage },
      { r: ISLAND_R * 0.86, h: 0.55, c: C.tan },
      { r: ISLAND_R * 0.74, h: 0.6, c: C.green },
    ];
    let y = -0.42;
    for (const l of layers) {
      const m = new THREE.Mesh(
        track(jitter(new THREE.CylinderGeometry(l.r, l.r * 0.9, l.h, 10, 1), 0.1)),
        track(paper(l.c))
      );
      y -= l.h / 2;
      m.position.y = y;
      y -= l.h / 2;
      m.rotation.y = rand(0, 1);
      world.add(m);
    }
    // Rock underside in paper strata, lit from below by the violet sky.
    const rockMat = track(
      paper(0x6a5a9c, { emissive: new THREE.Color(C.violet), emissiveIntensity: 0.18 })
    );
    const root = new THREE.Mesh(
      track(jitter(new THREE.ConeGeometry(ISLAND_R * 0.64, 2.6, 9, 2), 0.18)),
      rockMat
    );
    root.rotation.x = Math.PI;
    root.position.y = y - 1.3;
    world.add(root);
    // Dangling roots.
    const rootMat = track(paper(C.tan));
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + rand(-0.4, 0.4);
      const r = rand(0.8, ISLAND_R * 0.6);
      const len = rand(0.8, 2.2);
      // A curled root: a thin tube along a wavy curve hanging from the rock.
      const x0 = Math.cos(a) * r;
      const z0 = Math.sin(a) * r;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(x0, y + 0.2, z0),
        new THREE.Vector3(x0 + rand(-0.3, 0.3), y - len * 0.4, z0 + rand(-0.3, 0.3)),
        new THREE.Vector3(x0 + rand(-0.4, 0.4), y - len * 0.8, z0 + rand(-0.4, 0.4)),
        new THREE.Vector3(x0 + rand(-0.2, 0.6), y - len, z0 + rand(-0.2, 0.6)),
      ]);
      const m = new THREE.Mesh(track(new THREE.TubeGeometry(curve, 20, 0.09, 6)), rootMat);
      world.add(m);
    }
    const pebbleGeo = track(new THREE.DodecahedronGeometry(0.28, 0));
    // Pebbles hang under the island; they hide if they would sit on the hint.
    for (let i = 0; i < 5; i++) {
      const m = new THREE.Mesh(pebbleGeo, rockMat);
      const a = rand(0, Math.PI * 2);
      m.position.set(
        Math.cos(a) * rand(2.5, 3.5),
        y - rand(1.2, 2.8),
        Math.sin(a) * rand(2.5, 3.5)
      );
      m.scale.setScalar(rand(0.6, 1.3));
      world.add(m);
      pebbles.push(m);
    }
  }

  // Soft violet glow under the island and blob shadows under the characters.
  const radial = (inner: string, outer: string) => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, inner);
    grd.addColorStop(1, outer);
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    return track(new THREE.CanvasTexture(c));
  };
  {
    const glow = new THREE.Sprite(
      track(
        new THREE.SpriteMaterial({
          map: radial('rgba(150,110,255,0.55)', 'rgba(150,110,255,0)'),
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      )
    );
    glow.scale.set(13, 9, 1);
    glow.position.set(0, -2.6, -1.5);
    world.add(glow);
  }
  const blobMat = track(
    new THREE.MeshBasicMaterial({
      map: radial('rgba(20,26,21,0.45)', 'rgba(20,26,21,0)'),
      transparent: true,
      depthWrite: false,
    })
  );
  const blobGeo = track(new THREE.PlaneGeometry(1, 1));
  const makeBlob = (w: number, d: number) => {
    const m = new THREE.Mesh(blobGeo, blobMat);
    m.rotation.x = -Math.PI / 2;
    m.scale.set(w, d, 1);
    m.position.y = 0.02;
    world.add(m);
    return m;
  };

  // ---------- tree with a hollow
  const TREE = new THREE.Vector3(-1.6, 0, -1.2);
  const HOLLOW = new THREE.Vector3(TREE.x + 0.28, 1.25, TREE.z + 0.52);
  {
    const trunk = new THREE.Mesh(
      track(jitter(new THREE.CylinderGeometry(0.42, 0.62, 2.6, 8), 0.04)),
      track(paper(C.tan))
    );
    trunk.position.set(TREE.x, 1.3, TREE.z);
    trunk.castShadow = true;
    world.add(trunk);
    const hollow = new THREE.Mesh(
      track(new THREE.CircleGeometry(0.24, 14)),
      track(new THREE.MeshBasicMaterial({ color: C.ink }))
    );
    hollow.position.copy(HOLLOW);
    hollow.lookAt(HOLLOW.clone().add(new THREE.Vector3(0.45, 0, 1)));
    hollow.scale.y = 1.35;
    world.add(hollow);
    hollowGlow.position.copy(HOLLOW).add(new THREE.Vector3(0.2, 0, 0.4));
    const crowns = [
      { r: 1.6, h: 1.7, y: 2.9, c: C.green },
      { r: 1.25, h: 1.5, y: 3.75, c: C.forest },
      { r: 0.85, h: 1.2, y: 4.5, c: C.green },
    ];
    for (const k of crowns) {
      const m = new THREE.Mesh(
        track(jitter(new THREE.ConeGeometry(k.r, k.h, 8, 1), 0.07)),
        track(paper(k.c))
      );
      m.position.set(TREE.x, k.y, TREE.z);
      m.rotation.y = rand(0, 1);
      m.castShadow = true;
      world.add(m);
    }
  }
  // Grass tufts and two small pines for scale.
  {
    const tuftGeo = track(new THREE.ConeGeometry(0.07, 0.26, 4));
    const tuftMat = track(paper(0x8fbf3a));
    for (let i = 0; i < (opts.mobile ? 14 : 26); i++) {
      const a = rand(0, Math.PI * 2);
      const r = rand(1.2, ISLAND_R - 0.3);
      const m = new THREE.Mesh(tuftGeo, tuftMat);
      m.position.set(Math.cos(a) * r, 0.1, Math.sin(a) * r);
      m.rotation.z = rand(-0.3, 0.3);
      world.add(m);
    }
    for (const [x, z, s] of [
      [3.1, -1.9, 0.8],
      [2.4, -2.9, 0.6],
    ]) {
      const g = new THREE.Group();
      for (let k = 0; k < 2; k++) {
        const cone = new THREE.Mesh(
          track(new THREE.ConeGeometry(0.7 - k * 0.2, 1.1, 7)),
          track(paper(k ? C.forest : C.green))
        );
        cone.position.y = 0.8 + k * 0.55;
        cone.castShadow = true;
        g.add(cone);
      }
      g.position.set(x, 0, z);
      g.scale.setScalar(s);
      world.add(g);
    }
  }

  // ---------- floating sats coins and sealed stashes around the island
  const floaters: { obj: THREE.Object3D; base: THREE.Vector3; phase: number; spin: number }[] = [];
  // Sats coins: a thick manila disc with a violet lightning bolt on each face.
  const coinGeo = track(new THREE.CylinderGeometry(0.34, 0.34, 0.09, 28));
  const coinMat = track(
    paper(C.manila, {
      flatShading: false,
      emissive: new THREE.Color(C.manila),
      emissiveIntensity: 0.3,
      bumpScale: 0.3,
    })
  );
  const bolt = new THREE.Shape();
  bolt.moveTo(0.05, 0.22);
  bolt.lineTo(-0.11, -0.02);
  bolt.lineTo(0.0, -0.02);
  bolt.lineTo(-0.05, -0.22);
  bolt.lineTo(0.12, 0.04);
  bolt.lineTo(0.01, 0.04);
  bolt.closePath();
  const boltGeo = track(new THREE.ExtrudeGeometry(bolt, { depth: 0.02, bevelEnabled: false }));
  const boltMat = track(paper(C.violet, { flatShading: false }));
  const makeCoin = () => {
    const g = new THREE.Group();
    const disc = new THREE.Mesh(coinGeo, coinMat);
    disc.rotation.x = Math.PI / 2;
    disc.castShadow = true;
    g.add(disc);
    const front = new THREE.Mesh(boltGeo, boltMat);
    front.position.z = 0.045;
    const back = new THREE.Mesh(boltGeo, boltMat);
    back.position.z = -0.045;
    back.rotation.y = Math.PI;
    g.add(front, back);
    return g;
  };
  const envGeo = track(new THREE.BoxGeometry(0.9, 0.6, 0.05));
  const envMat = track(paper(C.bone, { flatShading: false }));
  const sealGeo = track(new THREE.CylinderGeometry(0.12, 0.12, 0.03, 14));
  const sealMat = track(paper(C.green, { flatShading: false }));
  const makeEnvelope = () => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(envGeo, envMat);
    body.castShadow = true;
    g.add(body);
    const seal = new THREE.Mesh(sealGeo, sealMat);
    seal.rotation.x = Math.PI / 2;
    seal.position.z = 0.04;
    g.add(seal);
    return g;
  };
  {
    const count = opts.mobile ? 7 : 12;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + rand(-0.2, 0.2);
      const isCoin = i % 3 !== 0;
      const obj = isCoin ? makeCoin() : makeEnvelope();
      const r = rand(5.6, 7.4);
      const base = new THREE.Vector3(Math.cos(a) * r, rand(-1.2, 3.4), Math.sin(a) * r - 1);
      obj.position.copy(base);
      obj.rotation.set(rand(0, 6), rand(0, 6), rand(0, 6));
      obj.scale.setScalar(isCoin ? rand(0.8, 1.15) : rand(0.55, 0.75));
      scene.add(obj);
      floaters.push({ obj, base, phase: rand(0, 6), spin: rand(0.2, 0.6) });
    }
  }

  // ---------- paper cut-outs (squirrel rig, buyers) from webp art
  const loader = new THREE.TextureLoader();
  const cutout = (src: string, w: number, h: number) => {
    const tex = loader.load(src);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const mat = track(
      new THREE.MeshStandardMaterial({
        map: tex,
        transparent: true,
        alphaTest: 0.5,
        roughness: 0.95,
        side: THREE.DoubleSide,
        emissiveMap: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.45,
      })
    );
    disposables.push(tex);
    const mesh = new THREE.Mesh(track(new THREE.PlaneGeometry(w, h)), mat);
    mesh.castShadow = true;
    // A darker card behind each cut-out reads as paper thickness and a rim.
    const edge = new THREE.Mesh(
      mesh.geometry,
      track(
        new THREE.MeshBasicMaterial({
          map: tex,
          color: 0xe8e1cc,
          transparent: true,
          alphaTest: 0.5,
          side: THREE.DoubleSide,
        })
      )
    );
    // An even light rim all round, like the white core of thick cut card.
    edge.position.set(0, 0, -0.02);
    edge.scale.setScalar(1.035);
    mesh.add(edge);
    mesh.customDepthMaterial = track(
      new THREE.MeshDepthMaterial({
        depthPacking: THREE.RGBADepthPacking,
        map: tex,
        alphaTest: 0.5,
      })
    );
    return mesh;
  };

  // Squirrel: the brand paper squirrel itself, one cut-out per pose (holding
  // its acorn, nibbling, crouched to run, waving), swapped by what it is doing.
  const squirrel = new THREE.Group();
  const POSE_W = 2.0;
  const POSE_H = 2.105;
  const poses = [0, 1, 2, 3].map((i) => {
    const m = cutout(`/art/v2/sq-pose-${i}.webp`, POSE_W, POSE_H);
    m.position.y = POSE_H / 2;
    m.visible = i === 0;
    squirrel.add(m);
    return m;
  });
  let pose = 0;
  const showPose = (i: number) => {
    if (i === pose) return;
    poses[pose].visible = false;
    poses[i].visible = true;
    pose = i;
  };
  // Where a carried file sits: at its paws.
  const carry = new THREE.Group();
  carry.position.set(0.4, 0.66, 0.06);
  squirrel.add(carry);
  const SQ = 1.4;
  squirrel.scale.setScalar(SQ);
  squirrel.position.set(0.8, 0, 2.2);
  world.add(squirrel);
  const squirrelBlob = makeBlob(1, 1); // sized every frame by the hop

  // Buyers: paper people who walk to the tree and pay for stashed files.
  const buyerPool: {
    mesh: THREE.Mesh;
    t: number;
    active: boolean;
    paid: boolean;
    from: THREE.Vector3;
    blob: THREE.Mesh;
  }[] = [];
  for (let i = 0; i < 4; i++) {
    const mesh = cutout('/art/v2/buyer.webp', 1.2, 1.25);
    mesh.visible = false;
    world.add(mesh);
    buyerPool.push({
      mesh,
      t: 0,
      active: false,
      paid: false,
      from: new THREE.Vector3(),
      blob: makeBlob(1.1, 0.5),
    });
  }

  // ---------- falling files and the squirrel's errands
  interface Drop {
    id: number;
    name: string;
    obj: THREE.Group;
    vel: THREE.Vector3;
    state: 'falling' | 'waiting' | 'carried' | 'stashing';
    t: number;
  }
  const drops: Drop[] = [];
  let nextId = 1;
  let stats: HeroStats = { stashed: 0, sats: 0 };
  let statsCb: (s: HeroStats) => void = () => {};
  let labelsCb: (l: { id: number; name: string; x: number; y: number }[]) => void = () => {};
  let coinCb: (from: { x: number; y: number }) => void = () => {};

  const raycaster = new THREE.Raycaster();
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const tmpV = new THREE.Vector3();
  const tmpV2 = new THREE.Vector3();

  const dropFile = (name = 'field-notes.txt', at?: { x: number; y: number }) => {
    // Keep drops in the back half, so running never brings the squirrel close to the camera.
    let target = new THREE.Vector3(rand(-1.5, 2.8), 0, rand(-0.5, 1.4));
    if (at) {
      const ndc = new THREE.Vector2(
        (at.x / canvas.clientWidth) * 2 - 1,
        -(at.y / canvas.clientHeight) * 2 + 1
      );
      raycaster.setFromCamera(ndc, camera);
      const hit = raycaster.ray.intersectPlane(ground, tmpV);
      if (hit) {
        world.worldToLocal(hit);
        if (Math.hypot(hit.x, hit.z) < ISLAND_R - 0.6) target = hit.clone();
        target.z = Math.min(target.z, 1.6);
      }
    }
    // Keep drops in front of the tree, so the squirrel never runs through the trunk.
    if (target.z < TREE.z + 1.1 && Math.abs(target.x - TREE.x) < 1.8) target.z = TREE.z + 1.1;
    const obj = makeEnvelope();
    // Start under the header and grow in, so a file never slides in over the nav.
    obj.scale.setScalar(0.01);
    obj.position.set(target.x, 4.6, target.z);
    obj.rotation.set(rand(-1, 1), rand(-1, 1), rand(-1, 1));
    world.add(obj);
    drops.push({
      id: nextId++,
      name,
      obj,
      vel: new THREE.Vector3(0, 0, 0),
      state: 'falling',
      t: 0,
    });
    // Too many files lying around: clear the oldest one still waiting.
    if (drops.length > 6) {
      const old = drops.find((d) => d.state === 'waiting');
      if (old) {
        world.remove(old.obj);
        drops.splice(drops.indexOf(old), 1);
      }
    }
  };

  // Squirrel brain: idle, or run to the oldest waiting file, carry it to the hollow.
  let errand: Drop | null = null;
  let mode: 'idle' | 'toFile' | 'toTree' | 'stash' = 'idle';
  let hop = 0;
  let wave = 0;
  const stashFrom = new THREE.Vector3();
  const HOME = new THREE.Vector3(TREE.x + 2.0, 0, TREE.z + 3.0);

  const moveSquirrel = (to: THREE.Vector3, dt: number, speed: number) => {
    tmpV.copy(to).sub(squirrel.position);
    tmpV.y = 0;
    const d = tmpV.length();
    if (d < 0.08) return true;
    tmpV.normalize().multiplyScalar(Math.min(d, speed * dt));
    squirrel.position.add(tmpV);
    // Face the way it runs (the art faces +x).
    squirrel.scale.x = tmpV.x < 0 ? -SQ : SQ;
    hop += dt * 14;
    return false;
  };

  const startBuyer = () => {
    const b = buyerPool.find((p) => !p.active);
    if (!b) return;
    const a = rand(2.4, 3.4);
    b.from.set(Math.cos(a) * (ISLAND_R - 0.4), 0, Math.sin(a) * (ISLAND_R - 0.4));
    b.mesh.position.copy(b.from);
    b.mesh.visible = true;
    b.active = true;
    b.paid = false;
    b.t = 0;
  };

  // ---------- pointer, scroll, resize
  const project = (v: THREE.Vector3) => {
    tmpV2.copy(v).project(camera);
    return {
      x: (tmpV2.x * 0.5 + 0.5) * canvas.clientWidth,
      y: (-tmpV2.y * 0.5 + 0.5) * canvas.clientHeight,
    };
  };
  const pointer = new THREE.Vector2(0, 0);
  const pointerS = new THREE.Vector2(0, 0);
  let scroll = 0;
  const WORLD_Y = -0.9;
  const resize = () => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Narrow screens: pull back so the whole island fits under the headline.
    // Narrow or portrait screens stack the text above the island.
    const stacked = w < 1000 || w / h < 1.1;
    camera.fov = stacked ? 40 : 32;
    camBase.z = stacked ? 25 : 21;
    // Desktop: push the island into the right half, clear of the headline.
    if (!stacked) camera.setViewOffset(w, h, -w * 0.24, 0, w, h);
    // Phone: push the island into the lower part, under the text.
    else camera.setViewOffset(w, h, 0, -h * 0.25, w, h);
    camera.updateProjectionMatrix();
    keepOffText();
  };

  // Stars, floaters and pebbles never sit on the header, the headline or the hint.
  const keepOffText = () => {
    const c = canvas.getBoundingClientRect();
    const boxes = ['.site-header', '.v2-hero-copy', '.v2-hint', '.v2-hud']
      .map((q) => document.querySelector(q)?.getBoundingClientRect())
      .filter((r): r is DOMRect => !!r && r.width > 0);
    camera.position.copy(camBase);
    camera.lookAt(lookAt.x, lookAt.y + WORLD_Y, lookAt.z);
    camera.updateMatrixWorld();
    world.position.y = WORLD_Y;
    world.updateMatrixWorld(true);
    // Near pieces swing more as the camera follows the pointer, so give them more room.
    const onText = (v: THREE.Vector3, pad: number) => {
      const p = project(v);
      const x = p.x + c.left;
      const y = p.y + c.top;
      return boxes.some(
        (b) => x > b.left - pad && x < b.right + pad && y > b.top - pad && y < b.bottom + pad
      );
    };
    const kept: number[] = [];
    for (let i = 0; i < starPos.length; i += 3) {
      tmpV.set(starPos[i], starPos[i + 1], starPos[i + 2]);
      if (!onText(tmpV, 24)) kept.push(starPos[i], starPos[i + 1], starPos[i + 2]);
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(kept), 3));
    for (const f of floaters) f.obj.visible = !onText(f.base, 90);
    for (const m of pebbles) m.visible = !onText(m.getWorldPosition(tmpV), 40);
  };
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();
  // The headline box settles once the fonts load.
  document.fonts?.ready.then(keepOffText);

  // ---------- loop
  const clock = new THREE.Clock();
  let raf = 0;
  let visible = true;
  let idleSince = 0;
  let autoDropped = 0;
  const io = new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible && !raf) {
      clock.getDelta();
      raf = requestAnimationFrame(frame);
    }
  });
  io.observe(canvas);

  function frame() {
    raf = 0;
    if (!visible) return;
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;
    const still = opts.reducedMotion;

    // Camera: drift toward the pointer, sink a little on scroll.
    pointerS.lerp(pointer, 1 - Math.pow(0.002, dt));
    camera.position.set(
      camBase.x + pointerS.x * 1.1,
      camBase.y + pointerS.y * 0.6 - scroll * 2.5,
      camBase.z + scroll * 3
    );
    camera.lookAt(lookAt.x, lookAt.y + WORLD_Y, lookAt.z);
    if (!still) world.rotation.y = Math.sin(t * 0.15) * 0.08 + pointerS.x * 0.12;
    world.position.y = WORLD_Y + (still ? 0 : Math.sin(t * 0.8) * 0.08);

    for (const f of floaters) {
      f.obj.position.set(
        f.base.x,
        f.base.y + Math.sin(t * 0.7 + f.phase) * (still ? 0 : 0.35),
        f.base.z
      );
      if (!still) {
        f.obj.rotation.y += f.spin * dt;
        f.obj.rotation.x += f.spin * 0.4 * dt;
      }
    }

    // Auto-play when nobody has clicked for a while, so the island is alive.
    idleSince += dt;
    if (!still && idleSince > (autoDropped ? 7 : 1.6) && mode === 'idle') {
      const names = ['field-notes.txt', 'beat-pack.zip', 'recipe.pdf', 'icons.fig'];
      dropFile(names[autoDropped++ % names.length]);
      idleSince = 0;
    }

    // Files fall and bounce.
    for (const d of drops) {
      if (d.state === 'falling') {
        d.t += dt;
        d.obj.scale.setScalar(0.6 * Math.min(1, d.t / 0.25));
        d.vel.y -= 18 * dt;
        d.obj.position.addScaledVector(d.vel, dt);
        d.obj.rotation.x *= 0.96;
        d.obj.rotation.z *= 0.96;
        if (d.obj.position.y < 0.2) {
          d.obj.position.y = 0.2;
          if (Math.abs(d.vel.y) > 2) d.vel.y *= -0.35;
          else {
            d.state = 'waiting';
            // Lean toward the camera, never lying edge-on.
            d.obj.rotation.set(-0.45, rand(-0.3, 0.3), rand(-0.15, 0.15));
          }
        }
      }
    }

    // Squirrel errands.
    if (mode === 'idle') {
      const next = drops.find((d) => d.state === 'waiting');
      if (next) {
        errand = next;
        mode = 'toFile';
      } else moveSquirrel(HOME, dt, 2.2);
    }
    if (mode === 'toFile' && errand) {
      if (moveSquirrel(errand.obj.position, dt, 4.2)) {
        errand.state = 'carried';
        world.remove(errand.obj);
        carry.add(errand.obj);
        errand.obj.position.set(0, 0, 0);
        errand.obj.rotation.set(0, 0, 0.15);
        errand.obj.scale.setScalar(0.45);
        mode = 'toTree';
      }
    }
    if (mode === 'toTree' && errand) {
      // Stand beside the trunk, clear of it, so the hollow stays in view.
      if (moveSquirrel(tmpV.set(TREE.x + 2.3, 0, TREE.z + 1.1), dt, 3.6)) {
        mode = 'stash';
        squirrel.scale.x = -SQ; // face the hollow
        squirrel.updateMatrixWorld(true);
        carry.getWorldPosition(stashFrom);
        world.worldToLocal(stashFrom);
        carry.remove(errand.obj);
        world.add(errand.obj);
        errand.obj.position.copy(stashFrom);
        errand.obj.scale.setScalar(0.45 * SQ);
        errand.state = 'stashing';
        errand.t = 0;
      }
    }
    if (mode === 'stash' && errand) {
      errand.t += dt;
      const k = Math.min(errand.t / 0.6, 1);
      errand.obj.position.lerpVectors(stashFrom, HOLLOW, k);
      errand.obj.position.y += Math.sin(k * Math.PI) * 0.4;
      errand.obj.scale.setScalar(0.45 * SQ * (1 - k * 0.9));
      if (k >= 1) {
        world.remove(errand.obj);
        drops.splice(drops.indexOf(errand), 1);
        stats = { stashed: stats.stashed + 1, sats: stats.sats };
        statsCb(stats);
        hollowGlow.intensity = 6;
        wave = 1.8;
        startBuyer();
        errand = null;
        mode = 'idle';
      }
    }
    hollowGlow.intensity *= Math.pow(0.08, dt);

    // Buyers walk to the tree, pay, then walk off.
    for (const b of buyerPool) {
      if (!b.active) continue;
      b.t += dt;
      const target = tmpV.set(TREE.x - 1.5, 0, TREE.z + 1.5);
      const goingBack = b.t > 3.2;
      const k = goingBack ? Math.min((b.t - 3.2) / 2.2, 1) : Math.min(b.t / 2.2, 1);
      if (goingBack) b.mesh.position.lerpVectors(target, b.from, k);
      else b.mesh.position.lerpVectors(b.from, target, k);
      b.mesh.position.y = 0.62 + Math.abs(Math.sin(b.t * 9)) * (k < 1 ? 0.08 : 0);
      b.blob.position.x = b.mesh.position.x;
      b.blob.position.z = b.mesh.position.z;
      b.mesh.scale.x = goingBack ? -1 : 1;
      if (!b.paid && b.t > 2.4) {
        b.paid = true;
        stats = { stashed: stats.stashed, sats: stats.sats + PRICE };
        statsCb(stats);
        const p = b.mesh.getWorldPosition(tmpV2);
        coinCb(project(p.clone().add(new THREE.Vector3(0, 1.5, 0))));
      }
      if (goingBack && k >= 1) {
        b.active = false;
        b.mesh.visible = false;
      }
    }

    // Squirrel body language: hop and squash while running, breathe and lean when idle.
    const running = mode === 'toFile' || mode === 'toTree';
    squirrel.position.y = running ? Math.abs(Math.sin(hop)) * 0.22 : 0;
    squirrelBlob.position.set(squirrel.position.x, 0.02, squirrel.position.z + 0.1);
    squirrelBlob.scale.setScalar(1 - squirrel.position.y * 0.8);
    squirrelBlob.scale.y *= 0.4;
    // Pose: crouch to run, wave after a stash, otherwise hold the acorn and nibble now and then.
    wave = Math.max(0, wave - dt);
    showPose(running ? 2 : wave > 0 ? 3 : !still && t % 5 > 4.1 ? 1 : 0);
    // Breathe, squash on each landing, lean into the run, tip toward the cursor when idle.
    const land = running ? Math.max(0, Math.cos(hop)) : 0;
    poses[pose].scale.set(
      1 + land * 0.06,
      (still ? 1 : 1 + Math.sin(t * 2.4) * 0.015) - land * 0.07,
      1
    );
    const facing = Math.sign(squirrel.scale.x);
    squirrel.rotation.z = (running ? -0.14 : still ? 0 : -pointerS.x * 0.05) * facing;
    // The cut-outs always face the camera, so the tail never turns edge-on.
    squirrel.rotation.y = -world.rotation.y;
    for (const b of buyerPool) {
      b.mesh.rotation.y = -world.rotation.y;
      b.blob.visible = b.mesh.visible;
    }

    // DOM labels for dropped files.
    labelsCb(
      drops
        .filter((d) => d.state === 'falling' || d.state === 'waiting' || d.state === 'carried')
        .map((d) => {
          const p = d.obj
            .getWorldPosition(tmpV2)
            .clone()
            .add(new THREE.Vector3(0, 0.5, 0));
          return { id: d.id, name: d.name, ...project(p) };
        })
    );

    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);

  return {
    dropFile: (name, at) => {
      idleSince = 0;
      dropFile(name, at);
    },
    setPointer: (x, y) => pointer.set(x, y),
    setScroll: (p) => {
      scroll = p;
    },
    onLabels: (cb) => {
      labelsCb = cb;
    },
    onStats: (cb) => {
      statsCb = cb;
    },
    onCoin: (cb) => {
      coinCb = cb;
    },
    dispose: () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
    },
  };
}
