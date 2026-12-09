import { useEffect, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { CELLS, SIZE, isWall, x, y, type GameMap } from "@quarry/core";
import { terrain, type BoardProps } from "./Board";

/**
 * The heath as a small 3D diorama, drawn with three.js: the same props as the flat board, plus
 * `prowl` (the hounds nose about while their turn goes out) and `sway` (a slow drifting camera,
 * for the landing page). Pieces leap between squares instead of jumping.
 */
export interface Board3DProps extends BoardProps {
  prowl?: boolean;
  sway?: boolean;
  /** The word on the player's piece (fixed when the board is first drawn). */
  youLabel?: string;
}

/** The heath by night: moss, deep thicket and gorse under a moon, on a walnut plinth with brass. */
const COLORS = {
  w: 0x34463a,
  g: 0x1d4a2c,
  y: 0x8f7a36,
  wall: 0x474d52,
  base: 0x15110d,
  brass: 0xc9a15a,
  course: 0xff4f8e,
  scent: 0x58b8f0,
  ok: 0x3fcf74,
  bad: 0xff5a5f,
  ink: 0xe9d6a8,
  gold: 0xe6c27a,
  hounds: [0xa3263a, 0x6b3fc0, 0x23805a],
};
const TILE_H = 0.22;
/** Where the camera looks from (a high three-quarter view from the south) and at. */
const VIEW_DIR = new THREE.Vector3(0, 10.6, 7.6).normalize();
const LOOK_AT = new THREE.Vector3(0, 0, 0.15);

const REDUCED_MOTION =
  typeof window !== "undefined" ? window.matchMedia?.("(prefers-reduced-motion: reduce)") : undefined;

const wx = (c: number) => x(c) - (SIZE - 1) / 2;
const wz = (c: number) => y(c) - (SIZE - 1) / 2;
const hash = (c: number, k = 0) => (((c + 1) * 2654435761 + k * 40503) >>> 0) / 4294967296;

function std(color: number, extra: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, ...extra });
}

function lacquer(color: number, extra: THREE.MeshPhysicalMaterialParameters = {}) {
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.32,
    metalness: 0.05,
    clearcoat: 1,
    clearcoatRoughness: 0.12,
    ...extra,
  });
}

function shadowed<T extends THREE.Object3D>(o: T, cast = true, receive = true): T {
  o.traverse((n) => {
    if ((n as THREE.Mesh).isMesh) {
      n.castShadow = cast;
      n.receiveShadow = receive;
    }
  });
  return o;
}

/** A label drawn on a canvas, as a sprite that always faces the camera. */
function labelSprite(text: string, bg: string): THREE.Sprite {
  const font = "700 30px Cinzel, Georgia, serif";
  const cv = document.createElement("canvas");
  const probe = cv.getContext("2d")!;
  probe.font = font;
  const w = Math.max(128, Math.ceil(probe.measureText(text).width) + 48);
  cv.width = w;
  cv.height = 56;
  const g = cv.getContext("2d")!;
  g.fillStyle = bg;
  g.beginPath();
  g.roundRect(4, 4, w - 8, 48, 24);
  g.fill();
  g.strokeStyle = "rgba(243,217,155,0.85)";
  g.lineWidth = 2;
  g.stroke();
  g.fillStyle = "#fff";
  g.font = font;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, w / 2, 30);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, toneMapped: false }));
  s.scale.set(0.62 * (w / 128), 0.27, 1);
  s.renderOrder = 10;
  return s;
}

/** Diagonal stripes for the scent haze, like the flat board's hatching. */
function stripes(): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 64;
  const g = cv.getContext("2d")!;
  g.fillStyle = "rgba(58,160,216,0.35)";
  g.fillRect(0, 0, 64, 64);
  g.strokeStyle = "rgba(58,160,216,0.95)";
  g.lineWidth = 7;
  for (let i = -64; i < 128; i += 18) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i + 64, 64);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** One of the Royal Hunt: a coloured piece with its emblem in gold on top. */
function houndPiece(i: number): { root: THREE.Group; body: THREE.Group; glow?: THREE.PointLight } {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const coat = lacquer(COLORS.hounds[i]);
  const gold = std(COLORS.gold, { metalness: 1, roughness: 0.26 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.4, 0.1, 32), coat);
  base.position.y = 0.05;
  const trim = new THREE.Mesh(new THREE.TorusGeometry(0.37, 0.025, 8, 40), gold);
  trim.rotation.x = Math.PI / 2;
  trim.position.y = 0.1;
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.27, 0.46, 24), coat);
  torso.position.y = 0.33;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.19, 24, 16), coat);
  head.position.y = 0.66;
  body.add(base, trim, torso, head);

  const top = new THREE.Group();
  top.position.y = 0.84;
  let glow: THREE.PointLight | undefined;
  if (i === 0) {
    // the Baron: a crown
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.16, 0.09, 24, 1, true), gold);
    band.material.side = THREE.DoubleSide;
    top.add(band);
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.15, 8), gold);
      spike.position.set(Math.cos(a) * 0.15, 0.11, Math.sin(a) * 0.15);
      const pearl = new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 8), gold);
      pearl.position.set(Math.cos(a) * 0.15, 0.19, Math.sin(a) * 0.15);
      top.add(spike, pearl);
    }
  } else if (i === 1) {
    // the Duchess: a tiara with a jewel
    const arc = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.03, 8, 28, Math.PI), gold);
    arc.position.y = -0.04;
    const jewel = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.075),
      std(0xd9c2ff, { metalness: 0.2, roughness: 0.1, emissive: 0x6a3fb5, emissiveIntensity: 0.5 }),
    );
    jewel.position.y = 0.17;
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 10), gold);
    l.position.set(-0.11, 0.09, 0);
    const r = l.clone();
    r.position.x = 0.11;
    top.add(arc, jewel, l, r);
  } else {
    // the Warden: a lit lantern
    const capB = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.04, 16), gold);
    capB.position.y = -0.05;
    const flame = new THREE.Mesh(
      new THREE.BoxGeometry(0.15, 0.17, 0.15),
      std(0xffe9a3, { emissive: 0xffc94a, emissiveIntensity: 1.4 }),
    );
    flame.position.y = 0.06;
    const capT = capB.clone();
    capT.position.y = 0.17;
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.015, 8, 20), gold);
    handle.position.y = 0.24;
    glow = new THREE.PointLight(0xffc94a, 1.2, 2.2, 2);
    glow.position.y = 0.06;
    top.add(capB, flame, capT, handle, glow);
  }
  body.add(top);
  shadowed(root);
  return { root, body, glow };
}

/** The Quarry: a turned chess pawn in rose lacquer with a brass collar, a pulse ring and its tag. */
function youPiece(label = "YOU"): { root: THREE.Group; ring: THREE.Mesh } {
  const root = new THREE.Group();
  const lac = lacquer(COLORS.course, { emissive: COLORS.course, emissiveIntensity: 0.12 });
  const brass = std(COLORS.gold, { metalness: 1, roughness: 0.24 });
  // the pawn's silhouette, from the foot up, turned on a lathe
  const profile = [
    [0, 0],
    [0.3, 0],
    [0.31, 0.03],
    [0.29, 0.07],
    [0.24, 0.09],
    [0.25, 0.12],
    [0.2, 0.15],
    [0.15, 0.22],
    [0.115, 0.34],
    [0.1, 0.44],
    [0.16, 0.47],
    [0.165, 0.5],
    [0.1, 0.52],
    [0.09, 0.54],
  ].map(([r, h]) => new THREE.Vector2(r, h));
  const body = new THREE.Mesh(new THREE.LatheGeometry(profile, 40), lac);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 32, 20), lac);
  head.position.y = 0.66;
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.022, 10, 40), brass);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 0.485;
  const foot = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.018, 8, 48), brass);
  foot.rotation.x = Math.PI / 2;
  foot.position.y = 0.05;
  shadowed(body);
  shadowed(head);
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.36, 0.42, 48),
    new THREE.MeshBasicMaterial({ color: COLORS.course, transparent: true, opacity: 0.6, side: THREE.DoubleSide }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.02;
  const glow = new THREE.PointLight(COLORS.course, 0.9, 1.6, 2);
  glow.position.y = 0.35;
  const tag = labelSprite(label, "#d6336f");
  tag.position.y = 1.08;
  root.add(body, head, collar, foot, ring, glow, tag);
  return { root, ring };
}

/**
 * Fixed scenery as one mesh per material and shadow setting: a few draw calls instead of hundreds,
 * drawn twice a frame when shadows are on.
 */
function mergeStatics(meshes: THREE.Mesh[]): THREE.Mesh[] {
  const groups = new Map<string, THREE.Mesh[]>();
  for (const m of meshes) {
    const key = `${(m.material as THREE.Material).uuid}:${m.castShadow}:${m.receiveShadow}`;
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  return [...groups.values()].map((list) => {
    const geos = list.map((m) => {
      m.updateMatrix();
      const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrix);
      g.deleteAttribute("uv");
      return g;
    });
    const merged = new THREE.Mesh(mergeGeometries(geos)!, list[0].material);
    geos.forEach((g) => g.dispose());
    merged.castShadow = list[0].castShadow;
    merged.receiveShadow = list[0].receiveShadow;
    merged.matrixAutoUpdate = false;
    return merged;
  });
}

interface Tween {
  from: THREE.Vector3;
  to: THREE.Vector3;
  t0: number;
  dur: number;
  arc: number;
}

class HeathScene {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
  private hounds: ReturnType<typeof houndPiece>[] = [];
  private houndCells: (number | undefined)[] = [];
  private you: ReturnType<typeof youPiece>;
  private youCell?: number;
  private tweens = new Map<THREE.Object3D, Tween>();
  /** Layers rebuilt whenever their props change. */
  private layers: Record<string, THREE.Group> = {};
  private keys: Record<string, string> = {};
  private targets: THREE.Mesh[] = [];
  private hovered?: THREE.Mesh;
  private stripeTex = stripes();
  private envTex: THREE.Texture;
  private raf = 0;
  private lastFrame = 0;
  /** Something changed that the next frame must draw, shadows included. */
  private dirty = true;
  private visible = true;
  private dist = 15;
  private ro: ResizeObserver;
  private io: IntersectionObserver;
  props: Board3DProps;

  constructor(
    private host: HTMLElement,
    props: Board3DProps,
  ) {
    this.props = props;
    this.you = youPiece(props.youLabel);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    // past 1.5 the extra pixels cost far more than they show on a board this size
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // shadows are redrawn only when a piece moves, not every frame
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    // a soft studio room for the brass and lacquer to reflect, baked once
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environment = this.envTex;
    this.scene.environmentIntensity = 0.3;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.className = "board3d-canvas";

    // moonlight from above, a warm lamp from the south-west, a cool rim from behind
    const hemi = new THREE.HemisphereLight(0xa9bde0, 0x1a140e, 1.25);
    const sun = new THREE.DirectionalLight(0xffdcae, 2.7);
    const rimLight = new THREE.DirectionalLight(0x86a8ff, 1.3);
    rimLight.position.set(3, 6, -8);
    this.scene.add(rimLight);
    sun.position.set(-4, 10, 5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 30 });
    sun.shadow.bias = -0.0004;
    this.scene.add(hemi, sun);

    this.buildTerrain(props.map);
    for (let i = 0; i < 3; i++) {
      const h = houndPiece(i);
      h.root.visible = false;
      this.hounds.push(h);
      this.scene.add(h.root);
    }
    this.you.root.visible = false;
    this.scene.add(this.you.root);
    for (const k of ["possible", "sniff", "covers", "route", "targets", "planned"]) {
      this.layers[k] = new THREE.Group();
      this.scene.add(this.layers[k]);
    }

    const el = this.renderer.domElement;
    el.addEventListener("pointermove", this.onMove);
    el.addEventListener("pointerleave", this.onLeave);
    el.addEventListener("click", this.onClick);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.io = new IntersectionObserver(([e]) => (this.visible = e.isIntersecting));
    this.io.observe(host);
    this.resize();
    this.update(props);
    this.loop();
  }

  private buildTerrain(map: GameMap) {
    // a walnut plinth with a brass inlay and a brass foot
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(SIZE + 0.5, 0.5, SIZE + 0.5),
      lacquer(COLORS.base, { roughness: 0.5, clearcoatRoughness: 0.3 }),
    );
    base.position.y = -TILE_H - 0.25;
    base.receiveShadow = true;
    const brass = std(COLORS.brass, { metalness: 1, roughness: 0.3 });
    const inlay = new THREE.Mesh(new THREE.BoxGeometry(SIZE + 0.54, 0.04, SIZE + 0.54), brass);
    inlay.position.y = -TILE_H - 0.06;
    const rim = new THREE.Mesh(new THREE.BoxGeometry(SIZE + 0.66, 0.1, SIZE + 0.66), brass);
    rim.position.y = -TILE_H - 0.5;
    this.scene.add(base, inlay, rim);

    // every fixed piece of the heath, merged below into one mesh per material
    const statics: THREE.Mesh[] = [];
    const tile = new THREE.BoxGeometry(0.96, TILE_H, 0.96);
    const mats = {
      w: std(COLORS.w, { roughness: 0.9 }),
      g: std(COLORS.g, { roughness: 0.8 }),
      y: std(COLORS.y, { roughness: 0.75 }),
    };
    const shades = [mats.w, std(0x2f4034, { roughness: 0.9 }), std(0x3a4d3e, { roughness: 0.9 })];
    const rock = std(COLORS.wall, { roughness: 0.8, flatShading: true });
    const leaf = std(0x2e5e30, { flatShading: true, roughness: 0.7 });
    const leaf2 = std(0x3f7a3a, { flatShading: true, roughness: 0.7 });
    const bark = std(0x4a3020);
    const flower = std(0xffd27a, { emissive: 0xffb84a, emissiveIntensity: 0.9 });
    for (let c = 0; c < CELLS; c++) {
      const px = wx(c);
      const pz = wz(c);
      if (isWall(map, c)) {
        // a craggy outcrop: a block and a few loose stones on top
        const h = 0.55 + hash(c) * 0.35;
        const block = new THREE.Mesh(new THREE.BoxGeometry(0.98, h, 0.98), rock);
        block.position.set(px, h / 2 - TILE_H, pz);
        statics.push(shadowed(block));
        for (let k = 0; k < 3; k++) {
          const s = 0.14 + hash(c, k) * 0.16;
          const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(s, 0), rock);
          stone.position.set(
            px + (hash(c, k + 3) - 0.5) * 0.55,
            h - TILE_H + s * 0.5,
            pz + (hash(c, k + 6) - 0.5) * 0.55,
          );
          stone.rotation.set(hash(c, k + 9) * 3, hash(c, k + 12) * 3, 0);
          statics.push(shadowed(stone));
        }
        continue;
      }
      const t = terrain(c);
      // the open heath in three close shades, so the board reads as turf rather than a grid
      const m = new THREE.Mesh(tile, t === "w" ? shades[Math.floor(hash(c, 7) * 3)] : mats[t]);
      m.position.set(px, -TILE_H / 2 - hash(c, 1) * 0.03, pz);
      m.receiveShadow = true;
      statics.push(m);
      // a little life in the corners, never in the middle where the pieces stand
      const corner = (k: number): [number, number] => {
        const a = [
          [-0.33, -0.33],
          [0.33, -0.33],
          [-0.33, 0.33],
          [0.33, 0.33],
        ][Math.floor(hash(c, k) * 4)];
        return [px + a[0], pz + a[1]];
      };
      if (t === "g" && hash(c, 2) < 0.7) {
        const [tx, tz] = corner(3);
        const s = 0.7 + hash(c, 4) * 0.5;
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 0.12 * s, 6), bark);
        trunk.position.set(tx, 0.06 * s, tz);
        const crown = new THREE.Mesh(new THREE.ConeGeometry(0.13 * s, 0.34 * s, 7), hash(c, 5) < 0.5 ? leaf : leaf2);
        crown.position.set(tx, 0.12 * s + 0.17 * s, tz);
        statics.push(shadowed(trunk), shadowed(crown));
      } else if (t === "y" && hash(c, 2) < 0.8) {
        for (let k = 0; k < 3; k++) {
          const [fx, fz] = corner(10 + k);
          const f = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 6), flower);
          f.position.set(fx + (hash(c, 20 + k) - 0.5) * 0.12, 0.03, fz + (hash(c, 30 + k) - 0.5) * 0.12);
          statics.push(f);
        }
      }
    }
    this.scene.add(...mergeStatics(statics));
  }

  private clear(layer: string) {
    const g = this.layers[layer];
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | undefined;
      if (mat && !(mat as THREE.MeshBasicMaterial).map?.isTexture) mat.dispose?.();
    });
    g.clear();
  }

  /** Rebuild a layer only when what it shows changed. */
  private layer(name: string, key: string, build: (g: THREE.Group) => void) {
    if (this.keys[name] === key) return;
    this.keys[name] = key;
    this.clear(name);
    build(this.layers[name]);
  }

  update(p: Board3DProps) {
    this.props = p;
    this.dirty = true;
    const now = performance.now();

    // hounds: leap to a new square in an arc
    p.hounds?.forEach((c, i) => {
      const h = this.hounds[i];
      const to = new THREE.Vector3(wx(c), 0, wz(c));
      if (this.houndCells[i] === undefined || !h.root.visible) h.root.position.copy(to);
      else if (this.houndCells[i] !== c)
        this.tweens.set(h.root, { from: h.root.position.clone(), to, t0: now + i * 90, dur: 750, arc: 0.9 });
      h.root.visible = true;
      this.houndCells[i] = c;
    });
    if (!p.hounds) this.hounds.forEach((h) => (h.root.visible = false));

    // the player's own piece: a short hop
    if (p.you === undefined) this.you.root.visible = false;
    else {
      const to = new THREE.Vector3(wx(p.you), 0, wz(p.you));
      if (this.youCell === undefined || !this.you.root.visible) this.you.root.position.copy(to);
      else if (this.youCell !== p.you)
        this.tweens.set(this.you.root, { from: this.you.root.position.clone(), to, t0: now, dur: 420, arc: 0.45 });
      this.you.root.visible = true;
      this.youCell = p.you;
    }

    this.layer("possible", [...(p.possible ?? [])].join(","), (g) => {
      const mat = new THREE.MeshBasicMaterial({
        map: this.stripeTex,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      });
      for (const c of p.possible ?? []) {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), mat);
        m.rotation.x = -Math.PI / 2;
        m.position.set(wx(c), 0.012, wz(c));
        g.add(m);
      }
    });

    this.layer("sniff", p.sniff ? `${p.sniff.hound}:${p.sniff.cell}:${p.sniff.near}` : "", (g) => {
      if (!p.sniff) return;
      const r = p.map.sniffRadius + 0.5;
      const color = p.sniff.near === undefined ? COLORS.scent : p.sniff.near ? COLORS.bad : 0x7a8a96;
      const shape = new THREE.Shape([
        new THREE.Vector2(0, r),
        new THREE.Vector2(r, 0),
        new THREE.Vector2(0, -r),
        new THREE.Vector2(-r, 0),
      ]);
      const fill = new THREE.Mesh(
        new THREE.ShapeGeometry(shape),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.16,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      fill.rotation.x = -Math.PI / 2;
      const edge = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(shape.getPoints().map((v) => new THREE.Vector3(v.x, 0, -v.y))),
        new THREE.LineBasicMaterial({ color }),
      );
      const holder = new THREE.Group();
      holder.add(fill, edge);
      holder.position.set(wx(p.sniff.cell), 0.03, wz(p.sniff.cell));
      holder.userData.pulse = true;
      g.add(holder);
    });

    this.layer("covers", (p.covers ?? []).join(","), (g) => {
      for (const c of p.covers ?? []) {
        const pts = [
          [-0.42, -0.42],
          [0.42, -0.42],
          [0.42, 0.42],
          [-0.42, 0.42],
          [-0.42, -0.42],
        ].map(([a, b]) => new THREE.Vector3(wx(c) + a, 0.03, wz(c) + b));
        const line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(pts),
          new THREE.LineDashedMaterial({ color: COLORS.ink, dashSize: 0.1, gapSize: 0.08 }),
        );
        line.computeLineDistances();
        g.add(line);
      }
    });

    const route = p.drawn === undefined ? p.route : p.route?.slice(0, p.drawn + 1);
    const stops = (route ?? []).flatMap((c, i) => (i === 0 || c !== route![i - 1] ? [{ c, at: i }] : []));
    const isChecked = (at: number) => (typeof p.checked === "number" ? at <= p.checked : !!p.checked);
    this.layer("route", stops.map((s) => `${s.c}${isChecked(s.at) ? "+" : ""}`).join(","), (g) => {
      if (!stops.length) return;
      const course = lacquer(COLORS.course, { emissive: COLORS.course, emissiveIntensity: 0.55 });
      if (stops.length > 1) {
        const path = new THREE.CurvePath<THREE.Vector3>();
        for (let i = 1; i < stops.length; i++)
          path.add(
            new THREE.LineCurve3(
              new THREE.Vector3(wx(stops[i - 1].c), 0.09, wz(stops[i - 1].c)),
              new THREE.Vector3(wx(stops[i].c), 0.09, wz(stops[i].c)),
            ),
          );
        g.add(new THREE.Mesh(new THREE.TubeGeometry(path, stops.length * 12, 0.045, 8, false), course));
      }
      stops.forEach(({ c, at }, i) => {
        if (i === 0) {
          const den = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.32, 3), course);
          den.position.set(wx(c), 0.16, wz(c));
          g.add(shadowed(den));
          return;
        }
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(0.2, 0.035, 8, 32),
          isChecked(at) ? std(COLORS.ok, { roughness: 0.4 }) : course,
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(wx(c), 0.09, wz(c));
        g.add(ring);
      });
    });

    this.layer("targets", (p.targets ?? []).join(","), (g) => {
      this.targets = [];
      for (const c of p.targets ?? []) {
        const m = new THREE.Mesh(
          new THREE.PlaneGeometry(0.86, 0.86),
          new THREE.MeshBasicMaterial({ color: COLORS.course, transparent: true, opacity: 0.28, depthWrite: false }),
        );
        m.rotation.x = -Math.PI / 2;
        m.position.set(wx(c), 0.02, wz(c));
        m.userData.cell = c;
        m.userData.pulse = true;
        this.targets.push(m);
        g.add(m);
      }
      this.hovered = undefined;
    });

    this.layer("planned", p.planned === undefined ? "" : String(p.planned), (g) => {
      if (p.planned === undefined) return;
      const s = new THREE.Mesh(
        new THREE.SphereGeometry(0.12, 16, 12),
        std(COLORS.course, { emissive: COLORS.course, emissiveIntensity: 0.4 }),
      );
      s.position.set(wx(p.planned), 0.14, wz(p.planned));
      g.add(s);
    });
  }

  private pick(e: PointerEvent | MouseEvent): THREE.Mesh | undefined {
    if (!this.targets.length) return undefined;
    const r = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(v, this.camera);
    return ray.intersectObjects(this.targets, false)[0]?.object as THREE.Mesh | undefined;
  }
  private onMove = (e: PointerEvent) => {
    this.hovered = this.pick(e);
    this.renderer.domElement.style.cursor = this.hovered ? "pointer" : "";
  };
  private onLeave = () => {
    this.hovered = undefined;
    this.renderer.domElement.style.cursor = "";
  };
  private onClick = (e: MouseEvent) => {
    const t = this.pick(e);
    if (t) this.props.onCell?.(t.userData.cell as number);
  };

  private resize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight || w;
    this.renderer.setSize(w, h, false);
    this.dirty = true;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.fit();
  }

  /** Back the camera off just far enough that the whole board, rocks included, is in view. */
  private fit() {
    const half = SIZE / 2 + 0.35;
    const corners: THREE.Vector3[] = [];
    for (const cx of [-half, half])
      for (const cz of [-half, half]) for (const cy of [-0.8, 1]) corners.push(new THREE.Vector3(cx, cy, cz));
    let lo = 4;
    let hi = 60;
    for (let i = 0; i < 24; i++) {
      const d = (lo + hi) / 2;
      this.place(d, 0);
      const fits = corners.every((c) => {
        const v = c.clone().project(this.camera);
        return Math.abs(v.x) <= 0.97 && Math.abs(v.y) <= 0.97;
      });
      if (fits) hi = d;
      else lo = d;
    }
    this.dist = hi;
    this.place(hi, 0);
  }

  /** The camera at distance `d` from the board's centre, turned `yaw` radians around it. */
  private place(d: number, yaw: number) {
    const dir = VIEW_DIR.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    this.camera.position.copy(LOOK_AT).addScaledVector(dir, d);
    this.camera.lookAt(LOOK_AT);
    this.camera.updateMatrixWorld();
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    if (!this.visible || document.hidden) return;
    const now = performance.now();
    const t = now / 1000;
    const still = REDUCED_MOTION?.matches ?? false;
    // pieces moving get every frame; the idle shimmer (pulses, the lantern) is drawn at 30 fps,
    // and with reduced motion nothing is drawn until something changes
    const moving = this.tweens.size > 0 || (!still && (!!this.props.prowl || !!this.props.sway));
    if (!moving && !this.dirty && (still || now - this.lastFrame < 33)) return;
    this.lastFrame = now;
    if (moving || this.dirty) this.renderer.shadowMap.needsUpdate = true;
    this.dirty = false;

    for (const [o, tw] of this.tweens) {
      const k = still ? 1 : Math.min(1, Math.max(0, (now - tw.t0) / tw.dur));
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      o.position.lerpVectors(tw.from, tw.to, e);
      o.position.y = Math.sin(Math.PI * k) * tw.arc;
      if (k >= 1) {
        this.tweens.delete(o);
        this.dirty = true;
      }
    }

    this.hounds.forEach((h, i) => {
      const prowl = this.props.prowl && !still;
      const ph = t * 4.2 + i * 1.3;
      h.body.rotation.z = prowl ? Math.sin(ph) * 0.14 : h.body.rotation.z * 0.9;
      h.body.rotation.y = prowl ? Math.sin(ph * 0.5) * 0.5 : h.body.rotation.y * 0.9;
      h.body.position.y = prowl ? Math.abs(Math.sin(ph)) * 0.08 : h.body.position.y * 0.9;
      if (!prowl && Math.abs(h.body.rotation.y) > 0.002) this.dirty = true;
      if (h.glow) h.glow.intensity = 1.1 + Math.sin(t * 9) * 0.15 + Math.sin(t * 23) * 0.08;
    });

    if (!still) {
      const k = (t % 1.8) / 1.8;
      this.you.ring.scale.setScalar(0.85 + k * 0.7);
      (this.you.ring.material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - k);
    }
    for (const name of ["sniff", "targets"])
      this.layers[name].traverse((o) => {
        if (!o.userData.pulse) return;
        const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
        if (name === "targets" && m) m.opacity = o === this.hovered ? 0.62 : 0.24 + Math.sin(t * 3.5) * 0.08;
      });

    if (this.props.sway && !still) this.place(this.dist * 1.04, Math.sin(t * 0.16) * 0.16);
    this.renderer.render(this.scene, this.camera);
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.io.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener("pointermove", this.onMove);
    el.removeEventListener("pointerleave", this.onLeave);
    el.removeEventListener("click", this.onClick);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => x.dispose());
    });
    this.stripeTex.dispose();
    this.envTex.dispose();
    this.renderer.dispose();
    el.remove();
  }
}

export default function Board3D(p: Board3DProps) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<HeathScene>();
  useEffect(() => {
    scene.current = new HeathScene(host.current!, p);
    return () => {
      scene.current?.dispose();
      scene.current = undefined;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    scene.current?.update(p);
  });
  return <div ref={host} className="board3d" role="img" aria-label="The map, in 3D" />;
}
