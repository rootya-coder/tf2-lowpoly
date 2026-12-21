// Original low-poly "Two Forts" map: geometry, collision and bot navigation.
// Everything here is built procedurally from boxes and simple polygons.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TEAMS, CLASS_ORDER } from './config.js';

export const MAP_NAMES = {
  twoforts: 'Два форта',
  koth: 'Перевал',
};

export const MAP = {
  halfX: 34,
  halfZ: 62,
  riverHalfZ: 14,
  waterY: -2.0,
  riverBedY: -3.8,
  tunnelY: -6.4,
  tunnelCeilY: -4.25,
  baseFront: 22,
  baseDepth: 34,
  baseRear: 56,
  baseHalf: 16,
  spawnY: 0,
  basementY: -2.6,
  basementCeilY: -0.42,
  battlementY: 4.8,
  // Safety net / death zone well below the lowest real floor (tunnel at -6.4).
  killY: -10.0,
  bridgeHalf: 3.3,
  flagZ: 52,
};

const EPS = 1e-4;

const MATERIALS = {
  wall: 0xd1bfa1,
  wallLight: 0xdfcfb5,
  wallDark: 0xb6a181,
  stone: 0x8e8576,
  stoneLight: 0xa99d89,
  stoneDark: 0x655d51,
  wood: 0x6d5237,
  woodLight: 0x876746,
  woodDark: 0x493625,
  roof_red: 0x8c4238,
  roof_blue: 0x33536f,
  banner_red: 0xb13f34,
  banner_blue: 0x346197,
  metal: 0x5b6260,
  metalDark: 0x343a39,
  window: 0x28323c,
  windowLit: 0xffd18a,
  cream: 0xdcd2bf,
  hay: 0xc5a45b,
  grass: 0x6f7c4e,
  grassDark: 0x5a6743,
  grassLight: 0x7d8959,
  path: 0xa89472,
  dirt: 0x7a654b,
  riverBed: 0x4d5048,
  sewer: 0x474b46,
  sewerDark: 0x343834,
  tower: 0xa89b85,
  mountain: 0x6e7680,
  mountainFar: 0x87909a,
  glowWarm: 0xffc776,
  glowGreen: 0x9ed38a,
  cloud: 0xf3e3cf,
  rock: 0x807b70,
  trunk: 0x5b4630,
  leaf: 0x546b40,
  leafLight: 0x6e8250,
  leafDark: 0x425837,
  wheat: 0xc6a650,
  snow: 0xe3e5df,
  snowDark: 0xb8c3c3,
  ice: 0x9bbcc4,
  red: 0xb74c3f,
  blue: 0x3c6fa6,
};

const BASIC_MATERIALS = new Set(['glowWarm', 'glowGreen', 'windowLit', 'cloud']);
const NO_SHADOW_MATERIALS = new Set(['grass', 'grassDark', 'grassLight', 'path', 'dirt', 'cloud', 'wheat', 'riverBed']);
// Thin overlays that sit on top of structural surfaces (paths, dirt, snow
// dustings, banners, windows). They get a stronger negative polygon offset than
// the floor_* materials underneath, so the floor can never poke through them at
// grazing angles or at a distance (which looked like flickering ground).
const OVERLAY_MATERIALS = new Set(['path', 'dirt', 'snow']);

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sorted(a, b) {
  return a <= b ? [a, b] : [b, a];
}

function teamPrefix(sign) {
  return sign > 0 ? 'r' : 'b';
}

function laneKey(sign) {
  return sign > 0 ? 'p' : 'm';
}

// ---------------------------------------------------------------------------
// Navigation graph
// ---------------------------------------------------------------------------

export class NavGraph {
  constructor() {
    this.nodes = new Map();
    this.adj = new Map();
  }

  add(id, x, y, z, type = 'path', extra = {}) {
    if (this.nodes.has(id)) throw new Error(`Duplicate nav node: ${id}`);
    const node = { id, x, y, z, type, ...extra };
    this.nodes.set(id, node);
    this.adj.set(id, []);
    return node;
  }

  edge(a, b) {
    if (!this.nodes.has(a) || !this.nodes.has(b) || a === b) return;
    const na = this.nodes.get(a), nb = this.nodes.get(b);
    const d = Math.hypot(na.x - nb.x, na.y - nb.y, na.z - nb.z);
    if (!this.adj.get(a).some((e) => e.to === b)) this.adj.get(a).push({ to: b, d });
    if (!this.adj.get(b).some((e) => e.to === a)) this.adj.get(b).push({ to: a, d });
  }

  chain(ids) {
    for (let i = 0; i < ids.length - 1; i++) this.edge(ids[i], ids[i + 1]);
  }

  nearest(x, y, z, filter = null) {
    let best = null;
    let bestD = Infinity;
    for (const n of this.nodes.values()) {
      if (filter && !filter(n)) continue;
      const d = (n.x - x) ** 2 + (n.y - y) ** 2 * 1.5 + (n.z - z) ** 2;
      if (d < bestD) { bestD = d; best = n; }
    }
    return best;
  }

  byType(type) {
    return [...this.nodes.values()].filter((n) => n.type === type);
  }

  findPath(startId, endId) {
    if (!this.nodes.has(startId) || !this.nodes.has(endId)) return null;
    if (startId === endId) return [this.nodes.get(startId)];
    const open = new Map([[startId, this.nodes.get(startId)]]);
    const came = new Map();
    const g = new Map([[startId, 0]]);
    const f = new Map([[startId, this.h(startId, endId)]]);
    const closed = new Set();

    while (open.size) {
      let current = null;
      let currentF = Infinity;
      for (const [id, node] of open) {
        const v = f.get(id) ?? Infinity;
        if (v < currentF) { currentF = v; current = id; }
      }
      if (current === endId) {
        const path = [this.nodes.get(current)];
        let c = current;
        while (came.has(c)) {
          c = came.get(c);
          path.push(this.nodes.get(c));
        }
        return path.reverse();
      }
      open.delete(current);
      closed.add(current);
      for (const { to, d } of this.adj.get(current) || []) {
        if (closed.has(to)) continue;
        const tentive = (g.get(current) ?? Infinity) + d;
        if (tentive < (g.get(to) ?? Infinity)) {
          came.set(to, current);
          g.set(to, tentive);
          f.set(to, tentive + this.h(to, endId));
          open.set(to, this.nodes.get(to));
        }
      }
    }
    return null;
  }

  h(a, b) {
    const na = this.nodes.get(a), nb = this.nodes.get(b);
    return Math.hypot(na.x - nb.x, na.y - nb.y, na.z - nb.z);
  }
}

// ---------------------------------------------------------------------------
// Level
// ---------------------------------------------------------------------------

export class Level {
  constructor(scene, mapId = 'twoforts') {
    this.scene = scene;
    this.mapId = mapId === 'koth' ? 'koth' : 'twoforts';
    this.root = new THREE.Group();
    this.root.name = this.mapId === 'koth' ? 'MountainPass' : 'TwoForts';
    scene.add(this.root);

    this.floors = [];
    this.ceilings = [];
    this.walls = [];
    this.occluders = [];
    this.ramps = [];
    this.batches = new Map();
    this.materials = {};
    this.clock = 0;
    this.waveTimer = 0;
    this.spawnRooms = {};
    this.kothPoint = null;
    this.kothPointNodes = [];

    this.spawnPoints = { blue: [], red: [] };
    this.flagHomes = {};
    this.captureZones = {};
    this.pickups = [];
    this.lights = [];
    this.sniperSpots = { blue: [], red: [] };
    this.engineerSpots = { blue: [], red: [] };
    this.healthSpots = [];
    this.ammoSpots = [];
    this.nav = new NavGraph();

    this.buildEnvironment();
    if (this.mapId === 'koth') {
      this.buildArenaMap();
      this.buildArenaNav();
      this.buildArenaPickups();
    } else {
      this.buildGround();
      this.buildRiverAndBridge();
      this.buildBases();
      this.buildTunnel();
      this.buildNav();
      this.buildBounds();
      this.buildPickups();
    }
    this.finalizeStatic();
  }

  // ---- materials and visual batches ------------------------------------------

  getMaterial(name) {
    if (this.materials[name]) return this.materials[name];
    const isFloor = name.startsWith('floor_');
    const base = isFloor ? name.slice(6) : name;
    const color = MATERIALS[base] ?? MATERIALS[name] ?? 0xff00ff;
    let mat;
    if (BASIC_MATERIALS.has(base)) {
      mat = new THREE.MeshBasicMaterial({ color, fog: base !== 'cloud', toneMapped: base !== 'cloud' });
    } else {
      mat = new THREE.MeshStandardMaterial({ color, roughness: 0.93, metalness: 0.0, flatShading: true });
    }
    // Floor decoration (path/dirt slabs, thresholds and floor boxes) sits on
    // top of structural geometry. Pulling floor materials a fraction toward
    // the camera resolves coplanar overlaps with wall tops (the old
    // battlement roof flicker) without moving collision surfaces.
    if (isFloor) {
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = -1;
      mat.polygonOffsetUnits = -1;
    } else if (OVERLAY_MATERIALS.has(base)) {
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = -2;
      mat.polygonOffsetUnits = -3;
    }
    mat.name = name;
    this.materials[name] = mat;
    return mat;
  }

  addGeo(name, geometry, matrix = null) {
    let g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    if (!g.getAttribute('uv')) {
      const count = g.getAttribute('position').count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (matrix) g.applyMatrix4(matrix);
    const arr = this.batches.get(name) || [];
    arr.push(g);
    this.batches.set(name, arr);
  }

  addOrientedBox(name, w, h, d, x, y, z, rz = 0, ry = 0) {
    const g = new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, rz));
    m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
    this.addGeo(name, g, m);
  }

  boxVisual(x0, x1, y0, y1, z0, z1, name) {
    const [ax, bx] = sorted(x0, x1), [ay, by] = sorted(y0, y1), [az, bz] = sorted(z0, z1);
    const g = new THREE.BoxGeometry(bx - ax, by - ay, bz - az);
    g.translate((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
    this.addGeo(name, g);
  }

  addOcc(x0, x1, y0, y1, z0, z1, tag = '') {
    const [ax, bx] = sorted(x0, x1), [ay, by] = sorted(y0, y1), [az, bz] = sorted(z0, z1);
    this.occluders.push({ x0: ax, x1: bx, y0: ay, y1: by, z0: az, z1: bz, tag });
  }

  addFloorBox(x0, x1, z0, z1, top, material = 'stone', thickness = 0.5, opts = {}) {
    const { collide = true, occlude = true, visual = true } = opts;
    [x0, x1] = sorted(x0, x1);
    [z0, z1] = sorted(z0, z1);
    if (collide) this.floors.push({ kind: 'box', x0, x1, z0, z1, top });
    if (occlude) this.addOcc(x0, x1, top - thickness, top, z0, z1, 'floor');
    if (visual) this.boxVisual(x0, x1, top - thickness, top, z0, z1, `floor_${material}`);
  }

  addCeilingBox(x0, x1, z0, z1, bottom, material = 'stoneDark', thickness = 0.35, opts = {}) {
    const { collide = true, occlude = true, visual = true } = opts;
    [x0, x1] = sorted(x0, x1);
    [z0, z1] = sorted(z0, z1);
    if (collide) this.ceilings.push({ x0, x1, z0, z1, bottom });
    if (occlude) this.addOcc(x0, x1, bottom, bottom + thickness, z0, z1, 'ceiling');
    if (visual) this.boxVisual(x0, x1, bottom, bottom + thickness, z0, z1, material);
  }

  addWallBox(x0, x1, y0, y1, z0, z1, material = 'wall', opts = {}) {
    const { collide = true, occlude = true, visual = true } = opts;
    [x0, x1] = sorted(x0, x1);
    [y0, y1] = sorted(y0, y1);
    [z0, z1] = sorted(z0, z1);
    if (collide) this.walls.push({ x0, x1, y0, y1, z0, z1 });
    if (occlude) this.addOcc(x0, x1, y0, y1, z0, z1, 'wall');
    if (visual) this.boxVisual(x0, x1, y0, y1, z0, z1, material);
  }

  addCeilingOnly(x0, x1, z0, z1, bottom) {
    this.ceilings.push({ x0, x1, z0, z1, bottom });
  }

  addRamp({ x0, x1, z0, z1, y0, y1, baseY, material = 'wood', steps = true, support = true, occlude = true }) {
    if (z0 === z1) return;
    [x0, x1] = sorted(x0, x1);
    if (z0 > z1) {
      [z0, z1] = [z1, z0];
      [y0, y1] = [y1, y0];
    }
    this.floors.push({ kind: 'ramp', x0, x1, z0, z1, y0, y1 });
    this.ramps.push({ x0, x1, z0, z1, y0, y1 });
    const yMax = Math.max(y0, y1);
    if (occlude) this.addOcc(x0, x1, baseY, yMax, z0, z1, 'ramp');
    if (steps) {
      const rise = Math.abs(y1 - y0);
      const count = Math.max(1, Math.ceil(rise / 0.24));
      const dz = (z1 - z0) / count;
      const dy = (y1 - y0) / count;
      for (let i = 0; i < count; i++) {
        const za = z0 + dz * i;
        const zb = z0 + dz * (i + 1);
        // The last step of an ascending ramp would otherwise have its top
        // exactly coplanar with the destination floor (e.g. the KotH plateau).
        // Tuck that visual step a couple of centimetres under the landing
        // surface; the walk surface stays the smooth ramp collider.
        const top = y0 + dy * (i + 1) - (i === count - 1 && y1 > y0 ? 0.02 : 0);
        if (top > baseY + 0.02) {
          const geo = new THREE.BoxGeometry(x1 - x0, top - baseY, Math.abs(zb - za) + 0.0001);
          geo.translate((x0 + x1) / 2, (baseY + top) / 2, (za + zb) / 2);
          this.addGeo(`floor_${material}`, geo);
        }
      }
    }
    if (support) {
      const segs = Math.max(1, Math.ceil(Math.abs(z1 - z0) / 0.9));
      const dz = (z1 - z0) / segs;
      for (let i = 0; i < segs; i++) {
        const za = z0 + dz * i;
        const zb = z0 + dz * (i + 1);
        const ha = y0 + (y1 - y0) * ((za - z0) / (z1 - z0));
        const hb = y0 + (y1 - y0) * ((zb - z0) / (z1 - z0));
        const top = Math.min(ha, hb) - 0.16;
        if (top > baseY + 0.03) {
          // `ramp: true` lets resolveCircle skip these under-ramp support
          // walls while the actor is actually walking on the ramp surface.
          // Without that, steep ramps (water stairs, battlement stairs) pushed
          // the walker out at each segment seam and climbing required jumping.
          this.walls.push({ x0, x1, y0: baseY, y1: top, z0: Math.min(za, zb), z1: Math.max(za, zb), ramp: true });
        }
      }
    }
  }

  rampHeight(r, z) {
    const t = Math.max(0, Math.min(1, (z - r.z0) / (r.z1 - r.z0)));
    return r.y0 + (r.y1 - r.y0) * t;
  }

  rampSurfaceAt(x, z, maxY = Infinity) {
    let best = -Infinity;
    for (const r of this.ramps) {
      if (x < r.x0 - EPS || x > r.x1 + EPS || z < r.z0 - EPS || z > r.z1 + EPS) continue;
      const h = this.rampHeight(r, z);
      if (h <= maxY + EPS && h > best) best = h;
    }
    return best === -Infinity ? null : best;
  }

  // ---- collision queries ------------------------------------------------------

  floorHeightAt(x, z, maxY = Infinity) {
    let best = -Infinity;
    for (const f of this.floors) {
      if (x < f.x0 - EPS || x > f.x1 + EPS || z < f.z0 - EPS || z > f.z1 + EPS) continue;
      const top = f.kind === 'ramp' ? this.rampHeight(f, z) : f.top;
      if (top <= maxY + EPS && top > best) best = top;
    }
    return best === -Infinity ? null : best;
  }

  ceilingAt(x, z, aboveY = -Infinity) {
    let best = Infinity;
    for (const c of this.ceilings) {
      if (x < c.x0 - EPS || x > c.x1 + EPS || z < c.z0 - EPS || z > c.z1 + EPS) continue;
      if (c.bottom > aboveY && c.bottom < best) best = c.bottom;
    }
    return best === Infinity ? null : best;
  }

  resolveCircle(x, z, feet, height, radius) {
    // `feet` belongs to the position before this step; remember it so ramp
    // support walls are tested against the surface the actor is standing on.
    const refX = x, refZ = z;
    let px = x, pz = z;
    const head = feet + height;
    for (let pass = 0; pass < 2; pass++) {
      for (const w of this.walls) {
        if (w.ramp) {
          // Support walls are only a barrier for actors below the ramp wedge.
          // A walker on the ramp (feet on its surface) must pass over seams.
          // Feet are sampled at the start of the step, so use the ramp height
          // there rather than at the already moved candidate position (which
          // is higher up a steep slope by up to speed*dt).
          const surf = this.rampSurfaceAt(refX, refZ, feet + 0.6) ?? this.rampSurfaceAt(px, pz, feet + 0.6);
          if (surf !== null && feet >= surf - 0.3) continue;
        }
        if (feet >= w.y1 - 0.02 || head <= w.y0 + 0.02) continue;
        const cx = Math.max(w.x0, Math.min(px, w.x1));
        const cz = Math.max(w.z0, Math.min(pz, w.z1));
        let dx = px - cx, dz = pz - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= radius * radius) continue;
        if (d2 > 1e-9) {
          const d = Math.sqrt(d2);
          const push = radius - d;
          px += (dx / d) * push;
          pz += (dz / d) * push;
        } else {
          const left = px - w.x0, right = w.x1 - px, front = pz - w.z0, back = w.z1 - pz;
          const min = Math.min(left, right, front, back);
          if (min === left) px = w.x0 - radius;
          else if (min === right) px = w.x1 + radius;
          else if (min === front) pz = w.z0 - radius;
          else pz = w.z1 + radius;
        }
      }
    }
    return { x: px, z: pz };
  }

  isInWater(x, z, feet) {
    if (this.mapId === 'koth') return false;
    return Math.abs(x) <= MAP.halfX && Math.abs(z) <= MAP.riverHalfZ && feet < MAP.waterY - 0.1;
  }

  isInSpawnRoom(team, x, z, y = 0) {
    if (this.mapId === 'koth') {
      const r = this.spawnRooms[team];
      if (!r) return false;
      return x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1 && y >= -0.4 && y <= 4.0;
    }
    const s = TEAMS[team].sign;
    return Math.abs(y) < 1.1 && Math.abs(x) <= MAP.baseHalf - 0.2 && z * s >= 47.2 && z * s <= 55.8;
  }

  isInBase(team, x, z) {
    if (this.mapId === 'koth') {
      const s = TEAMS[team].sign;
      return z * s >= 18;
    }
    const s = TEAMS[team].sign;
    const zz = z * s;
    return Math.abs(x) <= MAP.baseHalf && zz >= MAP.baseFront && zz <= MAP.baseRear;
  }

  // Ray against all static occluders. dir must be normalized.
  raycast(origin, dir, maxDist = 200) {
    let best = maxDist;
    let hit = null;
    const dx = dir.x, dy = dir.y, dz = dir.z;
    const ox = origin.x, oy = origin.y, oz = origin.z;
    for (const b of this.occluders) {
      let tmin = 0, tmax = best;
      let nAxis = -1, nSign = 0;
      let miss = false;
      if (Math.abs(dx) < 1e-8) {
        if (ox < b.x0 || ox > b.x1) miss = true;
      } else {
        const inv = 1 / dx;
        let t1 = (b.x0 - ox) * inv, t2 = (b.x1 - ox) * inv;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        if (t1 > tmin) { tmin = t1; nAxis = 0; nSign = dx > 0 ? -1 : 1; }
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) miss = true;
      }
      if (!miss) {
        if (Math.abs(dy) < 1e-8) {
          if (oy < b.y0 || oy > b.y1) miss = true;
        } else {
          const inv = 1 / dy;
          let t1 = (b.y0 - oy) * inv, t2 = (b.y1 - oy) * inv;
          if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
          if (t1 > tmin) { tmin = t1; nAxis = 1; nSign = dy > 0 ? -1 : 1; }
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) miss = true;
        }
      }
      if (!miss) {
        if (Math.abs(dz) < 1e-8) {
          if (oz < b.z0 || oz > b.z1) miss = true;
        } else {
          const inv = 1 / dz;
          let t1 = (b.z0 - oz) * inv, t2 = (b.z1 - oz) * inv;
          if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
          if (t1 > tmin) { tmin = t1; nAxis = 2; nSign = dz > 0 ? -1 : 1; }
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) miss = true;
        }
      }
      if (!miss && tmin >= 0 && tmin < best) {
        best = tmin;
        const nx = nAxis === 0 ? nSign : 0;
        const ny = nAxis === 1 ? nSign : 0;
        const nz = nAxis === 2 ? nSign : 0;
        hit = { distance: tmin, normal: new THREE.Vector3(nx, ny, nz), occluder: b };
      }
    }
    return hit;
  }

  // ---- map construction --------------------------------------------------------

  buildEnvironment() {
    const cold = this.mapId === 'koth';
    const skyGeo = new THREE.SphereGeometry(460, 28, 18);
    const pos = skyGeo.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);
    const cTop = new THREE.Color(cold ? 0x36597b : 0x496f98);
    const cMid = new THREE.Color(cold ? 0xaebcc4 : 0xe7b58e);
    const cLow = new THREE.Color(cold ? 0xd7d9d4 : 0xdccbb0);
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const h = pos.getY(i) / 460;
      if (h > 0.1) tmp.copy(cMid).lerp(cTop, Math.min(1, (h - 0.1) / 0.6));
      else tmp.copy(cLow).lerp(cMid, Math.min(1, (h + 0.25) / 0.35));
      colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b;
    }
    skyGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const sky = new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({
      vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
    }));
    sky.renderOrder = -10;
    sky.name = 'Sky';
    this.root.add(sky);

    const sun = new THREE.Mesh(
      new THREE.SphereGeometry(14, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0xffe7b8, fog: false, toneMapped: false }),
    );
    sun.position.set(-240, 300, -190);
    sun.name = 'SunDisc';
    this.root.add(sun);

    this.fog = new THREE.Fog(cold ? 0xc2ccd0 : 0xddc4a4, cold ? 82 : 95, cold ? 300 : 320);
    this.scene.fog = this.fog;

    const hemi = new THREE.HemisphereLight(cold ? 0xdce8ff : 0xcfe4ff, cold ? 0x7c8a82 : 0x6b5a43, cold ? 1.25 : 1.15);
    this.root.add(hemi);

    const sunLight = new THREE.DirectionalLight(cold ? 0xffe9d2 : 0xffdfb7, cold ? 2.25 : 2.35);
    sunLight.position.set(-85, 115, -55);
    sunLight.target.position.set(0, 0, 0);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.left = -76;
    sunLight.shadow.camera.right = 76;
    sunLight.shadow.camera.top = 92;
    sunLight.shadow.camera.bottom = -92;
    sunLight.shadow.camera.near = 1;
    sunLight.shadow.camera.far = 320;
    sunLight.shadow.bias = -0.00035;
    sunLight.shadow.normalBias = 0.035;
    this.root.add(sunLight, sunLight.target);
    this.sunLight = sunLight;

    // Outer terrain with a hole under the playable map.
    const shape = new THREE.Shape();
    shape.moveTo(-300, -300); shape.lineTo(300, -300); shape.lineTo(300, 300); shape.lineTo(-300, 300); shape.closePath();
    const hole = new THREE.Path();
    hole.moveTo(-36, -64); hole.lineTo(36, -64); hole.lineTo(36, 64); hole.lineTo(-36, 64); hole.closePath();
    shape.holes.push(hole);
    const terrainGeo = new THREE.ShapeGeometry(shape);
    terrainGeo.rotateX(-Math.PI / 2);
    const terrain = new THREE.Mesh(terrainGeo, new THREE.MeshStandardMaterial({ color: cold ? 0x7b8882 : 0x68734c, roughness: 1 }));
    terrain.position.y = -0.28;
    terrain.receiveShadow = true;
    this.root.add(terrain);

    this.buildScenery();
    this.buildClouds();
  }

  buildScenery() {
    const rand = rng(1337);
    const addTree = (x, z, scale = 1, kind = 0) => {
      const h = (2.8 + rand() * 1.8) * scale;
      const trunkG = new THREE.CylinderGeometry(0.18 * scale, 0.28 * scale, h, 6);
      trunkG.translate(x, h / 2 - 0.25, z);
      this.addGeo('trunk', trunkG);
      if (kind % 2 === 0) {
        for (let k = 0; k < 3; k++) {
          const rad = (1.55 - k * 0.34) * scale;
          const hh = (1.7 - k * 0.18) * scale;
          const g = new THREE.ConeGeometry(rad, hh, 7);
          g.translate(x, h + k * 0.85 * scale + hh / 2 - 0.25, z);
          this.addGeo(k === 0 ? 'leaf' : k === 1 ? 'leafLight' : 'leafDark', g);
        }
      } else {
        const g = new THREE.IcosahedronGeometry(1.42 * scale, 0);
        g.scale(1.05, 1.15, 1.05);
        g.translate(x, h + 0.55 * scale, z);
        this.addGeo('leafLight', g);
        const g2 = new THREE.IcosahedronGeometry(0.95 * scale, 0);
        g2.translate(x + 0.5 * scale, h + 1.05 * scale, z - 0.25 * scale);
        this.addGeo('leaf', g2);
      }
    };

    // Trees are strictly outside the playable fence.
    for (let i = 0; i < 64; i++) {
      const side = i % 4;
      let x, z;
      if (side === 0) { x = (rand() * 2 - 1) * 100; z = -70 - rand() * 50; }
      else if (side === 1) { x = (rand() * 2 - 1) * 100; z = 70 + rand() * 50; }
      else if (side === 2) { x = -42 - rand() * 55; z = (rand() * 2 - 1) * 100; }
      else { x = 42 + rand() * 55; z = (rand() * 2 - 1) * 100; }
      addTree(x, z, 0.8 + rand() * 0.9, i);
    }
    // A few closer trees framing the map.
    [
      [-41, -30, 1.2, 0], [-44, 12, 0.95, 1], [-40, 42, 1.05, 0], [42, -36, 1.1, 1],
      [45, 6, 0.95, 0], [43, 44, 1.2, 0], [-30, -72, 1.15, 0], [19, -72, 1.05, 1],
      [34, 70, 1.15, 1], [-12, 72, 1.0, 0],
    ].forEach(([x, z, s, k]) => addTree(x, z, s, k));

    // Mountain silhouettes far behind the fields.
    const mrand = rng(4242);
    for (let i = 0; i < 20; i++) {
      const ang = (i / 20) * Math.PI * 2 + mrand() * 0.16;
      const dist = 215 + mrand() * 85;
      const x = Math.cos(ang) * dist;
      const z = Math.sin(ang) * dist;
      const h = 32 + mrand() * 60;
      const rad = 36 + mrand() * 35;
      const g = new THREE.ConeGeometry(rad, h, 5 + Math.floor(mrand() * 3));
      g.translate(x, h / 2 - 2, z);
      this.addGeo(i % 3 === 0 ? 'mountainFar' : 'mountain', g);
    }

    // Rocks and wheat patches outside the fence.
    for (let i = 0; i < 26; i++) {
      const ang = mrand() * Math.PI * 2;
      const dist = 48 + mrand() * 48;
      const x = Math.cos(ang) * dist;
      const z = Math.sin(ang) * dist * 1.45;
      if (Math.abs(x) < 37 && Math.abs(z) < 67) continue;
      const s = 0.45 + mrand() * 1.25;
      const g = new THREE.DodecahedronGeometry(s, 0);
      g.scale(1.2, 0.78, 1);
      g.rotateY(mrand() * 6);
      g.translate(x, s * 0.32 - 0.15, z);
      this.addGeo('rock', g);
    }
    // Flat harvest fields.
    const fields = [
      [68, -30, 36, 27, 0.25], [-71, 33, 42, 25, -0.14], [58, 56, 34, 24, 0.1], [-68, -43, 30, 20, 0.2],
    ];
    for (const [x, z, w, d, ry] of fields) {
      const g = new THREE.BoxGeometry(w, 0.1, d);
      const m = new THREE.Matrix4().makeRotationY(ry);
      m.setPosition(x, 0.02, z);
      this.addGeo('wheat', g, m);
      for (let i = 0; i < 14; i++) {
        const bx = x + (mrand() - 0.5) * w * 0.84;
        const bz = z + (mrand() - 0.5) * d * 0.84;
        const h = 1.1 + mrand() * 1.1;
        const bg = new THREE.ConeGeometry(0.38, h, 4);
        bg.translate(bx, h / 2, bz);
        this.addGeo('hay', bg);
      }
    }

    // Low stone field fences.
    for (let i = -4; i <= 4; i++) {
      this.boxVisual(i * 19 + 7.5, i * 19 + 18.5, 0, 1.15, 85, 85.6, 'stone');
      this.boxVisual(i * 21 - 10, i * 21 + 10, 0, 1.0, -86, -85.4, 'stone');
    }

    // Interior ground dressing: grass tufts and small rocks.
    const gr = rng(199);
    for (let i = 0; i < 140; i++) {
      const s = i % 2 ? 1 : -1;
      const band = i % 3;
      let x, z;
      if (band === 0) { x = (gr() * 2 - 1) * 32; z = s * (15 + gr() * 6); }
      else if (band === 1) { x = s * (18 + gr() * 14); z = s * (24 + gr() * 28); }
      else { x = (gr() * 2 - 1) * 30; z = s * (57.5 + gr() * 3.5); }
      if (Math.abs(x) < 16.8 && z * s > 21 && z * s < 56.8) continue;
      if (x * s > 16.2 && x * s < 22.4 && z * s > 17 && z * s < 22.8) continue;
      if (Math.abs(x) < 5 && Math.abs(z) > 30 && Math.abs(z) < 48) continue;
      const h = 0.15 + gr() * 0.3;
      const g = new THREE.ConeGeometry(0.15 + gr() * 0.25, h, 3);
      g.translate(x, h / 2 + 0.01, z);
      this.addGeo(gr() > 0.5 ? 'grassLight' : 'grass', g);
    }

    // Market crates near the gate approaches, off the central walking line.
    for (const s of [1, -1]) {
      for (const side of [-1, 1]) {
        const x = side * 13.5;
        const z = s * 16.1;
        this.addWallBox(x - 0.55, x + 0.55, 0, 1.1, z - 0.55, z + 0.55, 'wood');
        this.boxVisual(x - 0.62, x + 0.62, 1.1, 1.22, z - 0.62, z + 0.62, 'woodDark');
        this.addOcc(x - 0.62, x + 0.62, 1.1, 1.22, z - 0.62, z + 0.62, 'crate_lid');
      }
    }
  }

  buildClouds() {
    const r = rng(7331);
    this.cloudGroup = new THREE.Group();
    // Soft cumulus puffs made of overlapping rounded low-poly blobs. Earlier
    // versions used a few large flattened icosahedra which read as dark flying
    // saucers against the sky. Keep them bright with a touch of self-illumination
    // so the shaded undersides stay cloud-coloured on both maps.
    const cloudColor = this.mapId === 'koth' ? 0xf4f7fa : 0xfff1de;
    const mat = new THREE.MeshStandardMaterial({
      color: cloudColor, emissive: this.mapId === 'koth' ? 0xb9c6d2 : 0xd6b999, emissiveIntensity: 0.42,
      roughness: 1, metalness: 0, flatShading: true, fog: false, transparent: true, opacity: 0.9,
    });
    for (let i = 0; i < 9; i++) {
      const c = new THREE.Group();
      const parts = 6 + Math.floor(r() * 3);
      for (let j = 0; j < parts; j++) {
        const mid = 1 - Math.abs(j - (parts - 1) / 2) / ((parts - 1) / 2);
        const rad = 2.6 + r() * 2.4 + mid * 2.2;
        const g = new THREE.IcosahedronGeometry(rad, 1);
        g.scale(1.12, 0.8, 1.0);
        const m = new THREE.Mesh(g, mat);
        const spreadX = (j - (parts - 1) / 2) * 3.3;
        m.position.set(spreadX + (r() - 0.5) * 1.6, mid * 2.4 + r() * 1.6, (r() - 0.5) * 4.2);
        m.rotation.set(r() * 0.5, r() * Math.PI, r() * 0.3);
        c.add(m);
      }
      c.position.set(-180 + r() * 360, 58 + r() * 22, -170 + r() * 340);
      c.userData.speed = 0.35 + r() * 0.4;
      this.cloudGroup.add(c);
    }
    this.root.add(this.cloudGroup);
  }

  buildGround() {
    // Walkable ground outside the two forts. The base interiors have their own
    // floor slabs, so here we only tile the open air parts of the valley.
    this.addFloorBox(-MAP.halfX, MAP.halfX, MAP.riverHalfZ, MAP.baseFront, 0, 'grass', 0.8);
    this.addFloorBox(-MAP.halfX, MAP.halfX, -MAP.baseFront, -MAP.riverHalfZ, 0, 'grass', 0.8);
    for (const S of [-1, 1]) {
      this.addFloorBox(16.5, MAP.halfX, S * MAP.baseFront, S * MAP.baseRear, 0, 'grass', 0.8);
      this.addFloorBox(-MAP.halfX, -16.5, S * MAP.baseFront, S * MAP.baseRear, 0, 'grass', 0.8);
      this.addFloorBox(-MAP.halfX, MAP.halfX, S * MAP.baseRear, S * MAP.halfZ, 0, 'grass', 0.8);
    }

    // Worn paths. These sit 2.5 cm above the ground and are visual only.
    const path = (x0, x1, z0, z1) => this.boxVisual(x0, x1, 0.0, 0.025, z0, z1, 'path');
    path(-2.5, 2.5, 14, 30);
    path(-2.4, 2.4, 30, 47);
    for (const S of [-1, 1]) {
      // Approach from the side lanes toward the bridgehead.
      path(16.5, 30, S * 15.2, S * 18.8);
      path(-30, -16.5, S * 15.2, S * 18.8);
      // Back lane behind the fort, useful if a scout flanks all the way around.
      path(-30, 30, S * 57, S * 59.2);
    }
    // Small dirt patches to break up the large grass surfaces.
    const r = rng(51);
    for (let i = 0; i < 22; i++) {
      const S = i % 2 ? 1 : -1;
      const x = (r() * 2 - 1) * 30;
      const z = S * (24 + r() * 28);
      if (Math.abs(x) < 17) continue;
      const w = 0.8 + r() * 2.2, d = 0.8 + r() * 2.0;
      this.boxVisual(x - w / 2, x + w / 2, 0.0, 0.018, z - d / 2, z + d / 2, 'dirt');
    }
  }

  buildRiverAndBridge() {
    // River bed.
    this.addFloorBox(-34, 34, -14, 14, MAP.riverBedY, 'riverBed', 0.3, { shadow: true });
    // Water is built in finalizeStatic to keep material handling tidy.
    // Banks with gaps for the two escape stairs on each side.
    const gap = 5;
    const bankSegments = [[-34, -27], [-22, 22], [27, 34]];
    for (const s of [-1, 1]) {
      const z0 = s * 14 - 0.33, z1 = s * 14 + 0.33;
      for (const [xa, xb] of bankSegments) {
        // Top kept 3 cm below the grass lip so the stone bank wall and the
        // grass floor no longer expose two coplanar top faces at y=0.
        this.addWallBox(xa, xb, MAP.riverBedY - 0.1, -0.03, z0, z1, 'stoneDark');
      }
      for (const side of [-1, 1]) {
        const x0 = side * 24.5 - 2.5, x1 = side * 24.5 + 2.5;
        if (s > 0) this.addRamp({ x0, x1, z0: 10.4, z1: 14.05, y0: MAP.riverBedY, y1: 0, baseY: MAP.riverBedY - 0.05, material: 'stone', support: true });
        else this.addRamp({ x0, x1, z0: -10.4, z1: -14.05, y0: MAP.riverBedY, y1: 0, baseY: MAP.riverBedY - 0.05, material: 'stone', support: true });
        // Flanking retaining walls close the sloped support wedges. Without them
        // a player could walk under a river stair from the riverbed and fall
        // through the gap between the ramp underside and the bank.
        const rz0 = Math.min(s * 10.4, s * 14.05), rz1 = Math.max(s * 10.4, s * 14.05);
        for (const wx of [x0, x1 - 0.3]) {
          this.addWallBox(wx, wx + 0.3, MAP.riverBedY - 0.1, 0, rz0, rz1, 'stoneDark');
        }
        // low handrail posts on both sides of the water stairs
        for (const s2 of [-1, 1]) {
          const xx = side * 24.5 + s2 * 2.55;
          for (let k = 0; k < 4; k++) {
            const zz = s * (10.8 + k * 0.95);
            const yy = MAP.riverBedY + (0 - MAP.riverBedY) * (k * 0.95 + 0.35) / 3.65;
            const post = new THREE.BoxGeometry(0.13, 1.0, 0.13);
            post.translate(xx, yy + 0.5, zz);
            this.addGeo('woodDark', post);
          }
        }
      }
    }
    // Careful: four gaps (2 per team side) were cut by the bank segment list for x=+-24.5.
    // Rebuild the banks around those wide staircase openings instead of leaving unused slabs.
    // (The boxes above already skip x in the openings; the middle segment is the broad bank wall.)

    // Bridge deck.
    this.addFloorBox(-MAP.bridgeHalf, MAP.bridgeHalf, -14, 14, 0, 'wood', 0.35);
    // Stone supports under the bridge.
    for (const z of [-8.5, 8.5]) {
      for (const x of [-2.5, 2.5]) {
        this.addWallBox(x - 0.42, x + 0.42, MAP.riverBedY, -0.35, z - 0.5, z + 0.5, 'stoneDark');
      }
      this.boxVisual(-3.0, 3.0, -0.9, -0.55, z - 0.28, z + 0.28, 'woodDark');
    }
    // Railroad-style railings with posts.
    const railMat = 'woodDark';
    for (const side of [-1, 1]) {
      this.addWallBox(side * 3.15 - 0.1, side * 3.15 + 0.1, 0, 1.08, -14, 14, railMat);
      for (let z = -13; z <= 13; z += 2.6) {
        const post = new THREE.BoxGeometry(0.26, 1.5, 0.26);
        post.translate(side * 3.15, 0.75, z);
        this.addGeo('wood', post);
      }
    }
    // Crates as mid-bridge cover.
    for (const [x, z] of [[-2.15, -4.4], [2.15, 4.4]]) {
      this.addWallBox(x - 0.62, x + 0.62, 0, 1.12, z - 0.62, z + 0.62, 'wood');
      this.boxVisual(x - 0.68, x + 0.68, 1.12, 1.26, z - 0.68, z + 0.68, 'hay');
    }
    // Lantern posts at both bridgeheads.
    for (const s of [1, -1]) {
      for (const side of [-1, 1]) {
        this.lanternPost(side * 4.4, 0, s * 15.2, 2.4, 'glowWarm');
      }
    }
  }

  lanternPost(x, y, z, h, glowMat) {
    const post = new THREE.CylinderGeometry(0.08, 0.11, h, 6);
    post.translate(x, y + h / 2, z);
    this.addGeo('woodDark', post);
    const lamp = new THREE.BoxGeometry(0.34, 0.42, 0.34);
    lamp.translate(x, y + h + 0.08, z);
    this.addGeo(glowMat, lamp);
    const cap = new THREE.ConeGeometry(0.3, 0.24, 4);
    cap.rotateY(Math.PI / 4);
    cap.translate(x, y + h + 0.4, z);
    this.addGeo('metalDark', cap);
  }

  buildBases() {
    for (const team of ['red', 'blue']) this.buildBase(TEAMS[team].sign);
  }

  buildBase(S) {
    const zFront = S * 22, z30 = S * 30, z34 = S * 34, z39 = S * 39, z47 = S * 47, z56 = S * 56;
    const zr = (a, b) => (a <= b ? [a, b] : [b, a]);
    const team = S > 0 ? 'red' : 'blue';
    const roof = S > 0 ? 'roof_red' : 'roof_blue';
    const banner = S > 0 ? 'banner_red' : 'banner_blue';

    // ------------------------------------------------------------------ floors
    this.addFloorBox(-2.5, 2.5, zr(S * 22, z30)[0], zr(S * 22, z30)[1], 0, 'path', 0.4);
    this.addFloorBox(-12, 12, zr(z30, z47)[0], zr(z30, z47)[1], 0, 'stone', 0.4);
    this.addFloorBox(12, 16.5, zr(z30, z39)[0], zr(z30, z39)[1], 0, 'stone', 0.4);
    this.addFloorBox(-16.5, -12, zr(z30, z39)[0], zr(z30, z39)[1], 0, 'stone', 0.4);
    this.addFloorBox(-16.5, 16.5, zr(z47, z56)[0], zr(z47, z56)[1], 0, 'woodLight', 0.4);
    this.addFloorBox(-16.5, 16.5, zr(z34, z56)[0], zr(z34, z56)[1], MAP.basementY, 'stoneDark', 0.3);
    this.addFloorBox(-16.5, 16.5, zr(S * 22, z30)[0], zr(S * 22, z30)[1], MAP.battlementY, 'stone', 0.4);

    // stairs down to the basement (both sides)
    for (const side of [-1, 1]) {
      this.addRamp({
        x0: side * 12.2, x1: side * 16.4, z0: z39, z1: z47, y0: 0, y1: MAP.basementY,
        baseY: MAP.basementY, material: 'wood', support: true,
      });
      // ceiling hole is intentional; a handrail sits between court and the well
      this.addWallBox(side * 12.05 - 0.1, side * 12.05 + 0.1, 0, 1.1, Math.min(z39, z47) + 0.6, Math.max(z39, z47), 'woodDark');
      this.addRamp({
        x0: side * 7.8, x1: side * 10.2, z0: S * 38, z1: z30, y0: 0, y1: MAP.battlementY,
        baseY: 0, material: 'wood', support: true,
      });
      // Top landing where the stairs meet the battlement. Without it the ramp
      // reached y=4.8 only at z=30 (inside the gatehouse shoulder wall), so the
      // walker collided with that wall while still about 20 cm below its top.
      this.addFloorBox(side * 7.8, side * 10.2, S * 30, S * 30.8, MAP.battlementY, 'wood', 0.3);
      // Battlement stair railings: slim posts.
      for (let k = 0; k < 7; k++) {
        const z = S * (30.4 + k * 1.15);
        const y = MAP.battlementY - (MAP.battlementY * (k * 1.15 + 0.4) / 7.6);
        const post = new THREE.BoxGeometry(0.12, 1.0, 0.12);
        post.translate(side * 10.08, y + 0.5, z);
        this.addGeo('woodDark', post);
      }
    }

    // --------------------------------------------------------------- ceilings
    // Basement ceiling has openings for the tall side stairwells.
    this.addCeilingBox(-16.5, 16.5, Math.min(z34, z39), Math.max(z34, z39), MAP.basementCeilY, 'stoneDark', 0.4);
    this.addCeilingBox(-12, 12, Math.min(z39, z47), Math.max(z39, z47), MAP.basementCeilY, 'stoneDark', 0.4);
    this.addCeilingBox(-16.5, 16.5, Math.min(z47, z56), Math.max(z47, z56), MAP.basementCeilY, 'stoneDark', 0.4);
    this.addCeilingOnly(-2.5, 2.5, Math.min(S * 22, z30), Math.max(S * 22, z30), 4.4);
    // Spawn roof underside.
    this.addCeilingBox(-16.5, 16.5, Math.min(z47, z56), Math.max(z47, z56), 5.2, 'woodDark', 0.3);

    // ------------------------------------------------- structural perimeter walls
    // Gatehouse shoulders (solid).
    // Shoulders stop at the underside of the battlement slab (4.8 - 0.4).
    // Previously they reached 4.76 and overlapped the slab's front/side faces
    // (two different materials on the same plane => flickering band).
    this.addWallBox(-16.5, -2.5, 0, MAP.battlementY - 0.4, Math.min(zFront, z30), Math.max(zFront, z30), 'wall');
    this.addWallBox(2.5, 16.5, 0, MAP.battlementY - 0.4, Math.min(zFront, z30), Math.max(zFront, z30), 'wall');
    // Gate lintel.
    this.addWallBox(-2.5, 2.5, 3.5, MAP.battlementY - 0.04, Math.min(S * 22, S * 22 + 0.45), Math.max(S * 22, S * 22 + 0.45), 'stone');
    // Front parapet of the battlement.
    this.addWallBox(-16.5, 16.5, MAP.battlementY, MAP.battlementY + 1.15, Math.min(S * 22, S * 22 + 0.42), Math.max(S * 22, S * 22 + 0.42), 'stone');
    // Side parapets.
    for (const side of [-1, 1]) {
      this.addWallBox(side * 16.2 - 0.25, side * 16.2 + 0.25, MAP.battlementY, MAP.battlementY + 1.15, Math.min(zFront, z30), Math.max(zFront, z30), 'stone');
    }
    // Rear parapet with gaps for the two stairs.
    for (const [a, b] of [[-16.5, -10.2], [-7.8, 7.8], [10.2, 16.5]]) {
      const za = S * 30, zb = S * 30.4;
      this.addWallBox(a, b, MAP.battlementY, MAP.battlementY + 1.1, Math.min(za, zb), Math.max(za, zb), 'stone');
    }

    // Basement perimeter (below ground).
    // The retaining wall must meet the ground-floor slabs, not overlap them:
    // under the side halls and the spawn house it stops at the slab underside
    // (-0.4); only the stairwell opening (z 39..47) keeps the full wall up to
    // y=0. Stacking wall / slab / upper wall removes coplanar tops at y=0.
    for (const side of [-1, 1]) {
      const wx0 = side * 16.25 - 0.25, wx1 = side * 16.25 + 0.25;
      const low = MAP.basementY - 0.15;
      this.addWallBox(wx0, wx1, low, -0.4, Math.min(S * 34, S * 39), Math.max(S * 34, S * 39), 'stoneDark');
      this.addWallBox(wx0, wx1, low, 0, Math.min(S * 39, S * 47), Math.max(S * 39, S * 47), 'stoneDark');
      this.addWallBox(wx0, wx1, low, -0.4, Math.min(S * 47, S * 56), Math.max(S * 47, S * 56), 'stoneDark');
    }
    this.addWallBox(-16.5, 16.5, MAP.basementY - 0.15, 0, Math.min(z56, z56 + 0.5), Math.max(z56, z56 + 0.5), 'stoneDark');
    for (const [a, b] of [[-16.5, -9.6], [-6.4, 6.4], [9.6, 16.5]]) {
      this.addWallBox(a, b, MAP.basementY - 0.15, MAP.basementCeilY, Math.min(z34, z34 + 0.5), Math.max(z34, z34 + 0.5), 'stoneDark');
    }

    // Outer walls above ground with the two postern doors (at local L=35..37).
    for (const side of [-1, 1]) {
      const x = side * 16.25;
      for (const [l0, l1] of [[30, 35], [37, 56]]) {
        this.addWallBox(x - 0.25, x + 0.25, 0, 5.2, S * l0, S * l1, 'wall');
      }
      this.addWallBox(x - 0.25, x + 0.25, 3.1, 5.2, S * 35, S * 37, 'wall');
      // wood trim framing the postern
      for (const L of [34.82, 37.18]) {
        const post = new THREE.BoxGeometry(0.2, 3.25, 0.2);
        post.translate(side * 16.56, 1.62, S * L);
        this.addGeo('woodDark', post);
      }
      for (const [l0, l1] of [[35.1, 36.9]]) {
        const ground = new THREE.BoxGeometry(0.26, 0.1, 1.8);
        ground.translate(side * 16.48, 3.06, S * ((l0 + l1) / 2));
        this.addGeo('woodDark', ground);
      }
    }
    // Rear wall (spawn house back).
    this.addWallBox(-16.5, 16.5, MAP.basementY - 0.15, 5.2, Math.min(z56, z56 + 0.5), Math.max(z56, z56 + 0.5), 'wall');
    // Spawn house front wall with large door.
    for (const [a, b] of [[-16.5, -4], [4, 16.5]]) {
      this.addWallBox(a, b, 0, 5.2, Math.min(z47, z47 + 0.4), Math.max(z47, z47 + 0.4), 'wall');
    }
    this.addWallBox(-4, 4, 3.15, 5.2, Math.min(z47, z47 + 0.4), Math.max(z47, z47 + 0.4), 'wall');
    // Frame and doorposts.
    for (const xx of [-4.15, 4.15]) {
      const post = new THREE.BoxGeometry(0.24, 3.2, 0.24);
      post.translate(xx, 1.6, z47 + S * 0.45);
      this.addGeo('woodDark', post);
    }

    // --------------------------------------------------------------- stairwells
    // Exterior wall missing piece where the stair top meets the side lane is fine.
    // A decorative low wall around the stairwell (already added above for the court side).

    // ----------------------------------------------------------------- dressing
    // Roof of the spawn house: two sloped panels and a ridge.
    const eaveY = 5.55, ridgeY = 9.7;
    const halfW = 17.25, eave = S > 0 ? 47 : -56.5;
    const length = 11.2;
    const angle = Math.atan2(ridgeY - eaveY, halfW);
    // Shorten each panel by 8cm so the two slopes meet under the ridge beam
    // instead of overlapping and shimmering at the ridge line.
    const panelLen = Math.hypot(halfW, ridgeY - eaveY) - 0.08;
    this.addOrientedBox(roof, panelLen, 0.28, length, halfW / 2, (eaveY + ridgeY) / 2, S * 51.5, -angle, 0);
    this.addOrientedBox(roof, panelLen, 0.28, length, -halfW / 2, (eaveY + ridgeY) / 2, S * 51.5, angle, 0);
    this.boxVisual(-0.18, 0.18, ridgeY - 0.05, ridgeY + 0.2, S * 46, S * 57, 'woodDark');
    // Gable triangles (simple wedge prisms approximated with thin rotated strips).
    for (const zz of [S * 47.05, S * 56.15]) {
      for (let i = 0; i < 6; i++) {
        const w = 16.4 * (1 - i / 6);
        const y = 5.5 + i * 0.72;
        this.boxVisual(-w / 2, w / 2, y, y + 0.73, zz - 0.08, zz + 0.08, 'woodDark');
      }
    }

    // Gatehouse corner towers.
    for (const side of [-1, 1]) {
      const tx = side * 19.75, tz = S * 20;
      const tw = 2.3;
      this.addWallBox(tx - tw, tx + tw, 0, 9.0, tz - tw, tz + tw, 'tower');
      // stone bands
      for (const y of [2.4, 5.0, 7.7]) this.boxVisual(tx - tw - 0.12, tx + tw + 0.12, y, y + 0.3, tz - tw - 0.12, tz + tw + 0.12, 'stoneDark');
      const pyramid = new THREE.ConeGeometry(tw * 1.6, 3.6, 4);
      pyramid.rotateY(Math.PI / 4);
      pyramid.translate(tx, 10.8, tz);
      this.addGeo(roof, pyramid);
      // tower windows
      for (const wy of [3.2, 6.1]) {
        const wg = new THREE.BoxGeometry(0.5, 0.9, 0.12);
        wg.translate(tx, wy, tz + S * (tw + 0.02));
        this.addGeo('window', wg);
      }
      // banner on tower front
      const ban = new THREE.BoxGeometry(1.0, 1.9, 0.08);
      ban.translate(tx, 6.9, tz + S * (tw + 0.1));
      this.addGeo(banner, ban);
      const emblem = new THREE.BoxGeometry(0.38, 0.28, 0.05);
      emblem.translate(tx, 7.1, tz + S * (tw + 0.16));
      this.addGeo('cream', emblem);
      const handle = new THREE.TorusGeometry(0.13, 0.04, 4, 8, Math.PI);
      handle.rotateX(Math.PI / 2);
      handle.translate(tx, 7.33, tz + S * (tw + 0.16));
      this.addGeo('cream', handle);
    }

    // Banners beside the gate.
    // These sit 2-3 cm in FRONT of the gatehouse facade, toward the arena.
    // (Previously their centres used +S*22.06, i.e. they were buried inside the
    // 2.5..16.5 shoulder wall and could only show through via depth bias.)
    for (const side of [-1, 1]) {
      const bx = side * 8.4;
      const g = new THREE.BoxGeometry(2.25, 3.0, 0.08);
      g.translate(bx, 2.35, S * 21.94);
      this.addGeo(banner, g);
      const trim = new THREE.BoxGeometry(2.45, 0.16, 0.12);
      trim.translate(bx, 3.92, S * 21.93);
      this.addGeo('woodDark', trim);
      const emblem2 = new THREE.BoxGeometry(0.82, 0.62, 0.06);
      emblem2.translate(bx, 2.4, S * 21.885);
      this.addGeo('cream', emblem2);
      const handle2 = new THREE.TorusGeometry(0.28, 0.07, 4, 8, Math.PI);
      handle2.rotateX(Math.PI / 2);
      handle2.translate(bx, 2.86, S * 21.885);
      this.addGeo('cream', handle2);
    }

    // Crenels along the outer walls.
    for (const side of [-1, 1]) {
      for (let z = 31.5; z <= 55; z += 3.2) {
        // Start 4 cm above the outer wall / spawn-roof underside (y=5.2):
        // coplanar bottoms of wallLight crenels and the woodDark roof soffit
        // flickered from inside the spawn house.
        this.boxVisual(side * 16.25 - 0.33, side * 16.25 + 0.33, 5.24, 5.85, S * z - 0.6, S * z + 0.6, 'wallLight');
      }
    }
    // Wooden beams / half-timber accents on courtyard-facing outer walls.
    for (const side of [-1, 1]) {
      for (const y of [1.2, 3.1]) {
        this.boxVisual(side * 16.6 - 0.06, side * 16.6 + 0.06, y, y + 0.18, S * 30.5, S * 56, 'woodDark');
      }
    }
    // A few warm windows on the courtyard walls.
    for (const side of [-1, 1]) {
      for (const [L, lit] of [[19, true], [23, false], [31, true], [33, false]]) {
        const z = S * (22 + L);
        const win = new THREE.BoxGeometry(0.1, 1.0, 0.75);
        win.translate(side * 16.48, 2.25, z);
        this.addGeo(lit ? 'windowLit' : 'window', win);
      }
    }
    // Basement lanterns and intel-room dressing.
    for (const [x, y, z] of [[-15.7, 1.0, 49.5], [15.7, 1.0, 49.5], [0, 2.0, 55.5]]) {
      const g = new THREE.BoxGeometry(0.3, 0.4, 0.3);
      g.translate(x, y, S * z);
      this.addGeo('glowWarm', g);
    }
    this.lanternPost(S * 0 + 5.4, 0, S * 44.5, 2.2, 'glowWarm');
    this.lanternPost(-5.4, 0, S * 44.5, 2.2, 'glowWarm');

    // Intel desk and team pedestal.
    const deskZ = S * 52.7;
    this.boxVisual(-2.0, 2.0, MAP.basementY, MAP.basementY + 0.85, deskZ - 0.45, deskZ + 0.45, 'wood');
    this.boxVisual(-2.15, 2.15, MAP.basementY + 0.85, MAP.basementY + 1.0, deskZ - 0.55, deskZ + 0.55, 'woodDark');
    this.boxVisual(-0.65, 0.65, MAP.basementY, MAP.basementY + 0.42, S * 51.7 - 0.5, S * 51.7 + 0.5, 'stoneLight');
    this.addWallBox(-2.05, 2.05, MAP.basementY, MAP.basementY + 1.0, S * 52.15, S * 53.25, 'wood', { collide: false, occlude: false, visual: false });
    this.addOcc(-2.05, 2.05, MAP.basementY, MAP.basementY + 0.9, S * 52.15, S * 53.25, 'desk');

    // Resupply lockers in the spawn room.
    for (const x of [-7.5, -3.75, 0, 3.75, 7.5]) {
      this.boxVisual(x - 1.5, x + 1.5, 0, 2.25, S * 55.95 - 0.35, S * 55.95 + 0.15, 'metal');
      this.boxVisual(x - 1.2, x + 1.2, 1.4, 1.75, S * 55.95 - 0.42, S * 55.95 - 0.33, 'glowWarm');
    }
    this.lanternPost(0, 0, S * 48.6, 2.3, 'glowWarm');
    this.lanternPost(-12.5, 0, S * 50.5, 2.3, 'glowWarm');
    this.lanternPost(12.5, 0, S * 50.5, 2.3, 'glowWarm');

    // Small lit windows on the gatehouse.
    // Real geometry in front of the facade: x=±11.2 and ±13.8 leave the banner
    // strip (|x| 7.275..9.525) clear. They used to be buried at x=±7/±12.
    for (const side of [-1, 1]) {
      for (const x of [side * 11.2, side * 13.8]) {
        const g = new THREE.BoxGeometry(0.9, 0.8, 0.1);
        g.translate(x, 3.1, S * 21.96);
        this.addGeo('window', g);
      }
    }

    // Team-colored interior glow lights (basement) — a small number, no shadows.
    const intelLight = new THREE.PointLight(S > 0 ? 0xffb07a : 0x95c2ff, 13, 16, 2);
    intelLight.position.set(0, -0.9, S * 50.5);
    this.root.add(intelLight);
    this.lights.push({ light: intelLight, base: 13, phase: S * 1.7 });

    // Spawn points and flag data. Every spawn faces the doorway in the middle
    // of the front wall instead of staring into the wall beside it.
    const doorX = 0, doorZ = S * 46.2;
    for (const x of [-8, 0, 8]) {
      for (const z of [S * 50, S * 52.4, S * 54.3]) {
        const yaw = Math.atan2(-(doorX - x), -(doorZ - z));
        this.spawnPoints[team].push({ x, y: 0, z, yaw });
      }
    }
    this.flagHomes[team] = new THREE.Vector3(0, MAP.basementY, S * 51.7);
    this.captureZones[team] = { x: 0, y: MAP.basementY, z: S * 51.7, r: 3.4 };
    this.engineerSpots[team] = [
      new THREE.Vector3(-4.6, MAP.basementY, S * 49.2),
      new THREE.Vector3(5.6, MAP.basementY, S * 48.3),
      new THREE.Vector3(-4.5, 0, S * 35.5),
      new THREE.Vector3(6.5, 0, S * 41.5),
      new THREE.Vector3(-11.3, MAP.battlementY, S * 27.4),
    ];
    this.sniperSpots[team] = [
      new THREE.Vector3(-6.2, MAP.battlementY, S * 24.4),
      new THREE.Vector3(5.8, MAP.battlementY, S * 24.4),
      new THREE.Vector3(0, MAP.battlementY, S * 23.9),
    ];
  }

  buildTunnel() {
    const yT = MAP.tunnelY;
    const yC = MAP.tunnelCeilY;

    // Two underground lanes run along Z and connect both basements.
    for (const lane of [-1, 1]) {
      const xa = lane * 8 - 1.6;
      const xb = lane * 8 + 1.6;
      const xInner = lane * 6.4;
      const xOuter = lane * 9.6;
      const innerW0 = Math.min(xInner, xInner - lane * 0.4);
      const innerW1 = Math.max(xInner, xInner - lane * 0.4);
      const outerW0 = Math.min(xOuter, xOuter + lane * 0.4);
      const outerW1 = Math.max(xOuter, xOuter + lane * 0.4);

      // Under-river floor.
      this.addFloorBox(xa, xb, -22, 22, yT, 'sewer', 0.3);

      // Long walls of the under-river lane.
      this.addWallBox(outerW0, outerW1, yT - 0.35, yC + 0.6, -22, 22, 'sewerDark');
      this.addWallBox(innerW0, innerW1, yT - 0.35, yC + 0.6, -22, -3.3, 'sewerDark');
      this.addWallBox(innerW0, innerW1, yT - 0.35, yC + 0.6, 3.3, 22, 'sewerDark');

      // Walls along the ramps up into each basement.
      for (const S of [-1, 1]) {
        this.addWallBox(outerW0, outerW1, yT - 0.4, 0, S * 22, S * 34, 'sewerDark');
        this.addWallBox(innerW0, innerW1, yT - 0.4, 0, S * 22, S * 34, 'sewerDark');
      }
    }

    // Central pump room, linking the two lanes.
    this.addFloorBox(-6.4, 6.4, -3.3, 3.3, yT, 'sewer', 0.3);
    for (const side of [-1, 1]) {
      this.addWallBox(-6.8, 6.8, yT - 0.35, yC + 0.6, side * 3.3 - 0.35, side * 3.3 + 0.35, 'sewerDark');
    }

    // Under-river ceiling (one slab across both lanes and the pump room).
    this.addCeilingBox(-9.6, 9.6, -22, 22, yC, 'sewerDark', 0.35);

    // Architectural ribs and lamps.
    for (const z of [-18, -10, 10, 18]) {
      for (const x of [-8, 8]) {
        this.boxVisual(x - 1.9, x + 1.9, yC, yC + 0.35, z - 0.25, z + 0.25, 'stoneDark');
        this.boxVisual(x - 1.86, x - 1.62, yT, yC, z - 0.22, z + 0.22, 'stoneDark');
        this.boxVisual(x + 1.62, x + 1.86, yT, yC, z - 0.22, z + 0.22, 'stoneDark');
      }
    }
    for (const z of [-18, -6, 6, 18]) {
      for (const x of [-9.55, 9.55]) {
        const g = new THREE.BoxGeometry(0.22, 0.32, 0.22);
        g.translate(x, -5.15, z);
        this.addGeo('glowGreen', g);
      }
    }
    // Hanging lamp above the pump room.
    this.boxVisual(-0.08, 0.08, yC - 0.3, yC, -0.08, 0.08, 'sewerDark');
    const lamp = new THREE.BoxGeometry(0.5, 0.2, 0.5);
    lamp.translate(0, yC - 0.4, 0);
    this.addGeo('glowGreen', lamp);

    // Ramps between the basements and the under-river tunnel.
    for (const S of [-1, 1]) {
      for (const lane of [-1, 1]) {
        const xa = lane * 8 - 1.6;
        const xb = lane * 8 + 1.6;
        this.addRamp({
          x0: xa, x1: xb, z0: S * 34, z1: S * 22, y0: MAP.basementY, y1: yT,
          baseY: yT - 0.3, material: 'sewer', support: true,
        });
        // Sloped ceiling segments above the ramp.
        for (let i = 0; i < 8; i++) {
          const zHigh = S * (22 + i * 1.5);
          const zLow = S * (22 + (i + 1) * 1.5);
          const absZ = Math.abs((zHigh + zLow) / 2);
          const floorY = yT + (absZ - 22) * (3.8 / 12);
          this.addCeilingBox(xa - 0.05, xb + 0.05, zHigh, zLow, floorY + 2.2, 'sewerDark', 0.25);
        }
      }
    }

    const tunnelLight = new THREE.PointLight(0x9fcd89, 12, 18, 2);
    tunnelLight.position.set(0, -4.75, 0);
    this.root.add(tunnelLight);
    this.lights.push({ light: tunnelLight, base: 12, phase: 2.9 });
  }

  // ---------------------------------------------------------------------------
  // Second map: Mountain Pass (King of the Hill arena)
  // ---------------------------------------------------------------------------

  buildArenaMap() {
    // Snow field covering the playable bowl (and the terrain cut-out edge).
    this.addFloorBox(-36, 36, -64, 64, 0, 'snow', 0.8);

    // Trampled paths from both spawns toward the hill and the side decks.
    for (const S of [-1, 1]) {
      const z0 = Math.min(S * 31.8, S * 15);
      const z1 = Math.max(S * 31.8, S * 15);
      this.boxVisual(-3.0, 3.0, 0, 0.026, z0, z1, 'path');
      const cz0 = Math.min(S * 27.0, S * 29.2);
      const cz1 = Math.max(S * 27.0, S * 29.2);
      this.boxVisual(-10.5, 10.5, 0, 0.021, cz0, cz1, 'path');
      for (const side of [-1, 1]) {
        const x = side * 20;
        this.boxVisual(x - 1.7, x + 1.7, 0, 0.021, Math.min(S * 25.5, S * 29), Math.max(S * 25.5, S * 29), 'path');
      }
    }

    // High invisible fences keep rockets and jumpers inside the playable bowl,
    // while the visible stone walls stay low enough to show the mountain sky.
    for (const side of [-1, 1]) {
      this.addWallBox(side * 28, side * 29, 0, 28, -45, 45, 'stoneDark', { visual: false });
      this.addWallBox(-29, 29, 0, 28, side * 44, side * 45, 'stoneDark', { visual: false });
      this.addWallBox(side * 28, side * 28.8, 0, 5.7, -44, 44, 'stoneDark');
      this.addWallBox(-28.8, 28.8, 0, 5.7, side * 44, side * 44.8, 'stoneDark');
      // Snow-covered crowns on the cliff walls.
      this.boxVisual(side * 27.7, side * 29.1, 5.7, 6.04, -44, 44, 'snow');
      this.boxVisual(-29.1, 29.1, 5.7, 6.04, side * 43.7, side * 45.1, 'snow');
      // Simple stone crenellations.
      for (let z = -40; z <= 40; z += 8) {
        this.boxVisual(side * 28.0, side * 28.8, 6.04, 6.9, z - 1.2, z + 1.2, 'stone');
      }
      for (let x = -26; x <= 26; x += 8) {
        this.boxVisual(x - 1.2, x + 1.2, 6.04, 6.9, side * 44.0, side * 44.8, 'stone');
      }
    }

    // Central hill plateau.
    this.addFloorBox(-9, 9, -9, 9, 2.2, 'stoneLight', 2.2);
    this.boxVisual(-7.6, 7.6, 2.21, 2.226, -7.6, 7.6, 'snow');
    // North and south ramps.
    this.addRamp({ x0: -4, x1: 4, z0: 8, z1: 15, y0: 2.2, y1: 0, baseY: 0, material: 'stone' });
    this.addRamp({ x0: -4, x1: 4, z0: -15, z1: -8, y0: 0, y1: 2.2, baseY: 0, material: 'stone' });
    // East and west stairways (eight solid steps each) so the hill can be
    // flanked without forcing every push through the same ramps.
    const stepH = 2.2 / 9;
    for (const side of [-1, 1]) {
      for (let i = 0; i < 8; i++) {
        const xa = 9 + i * 0.8;
        const xb = xa + 0.8;
        const top = 2.2 - (i + 1) * stepH;
        this.addFloorBox(side * xa, side * xb, -3, 3, top, 'stone', top);
      }
    }

    // Side sniper decks and their ramps, one per team on each side.
    for (const team of ['blue', 'red']) {
      const S = TEAMS[team].sign;
      const p = teamPrefix(S);
      const yaw = S > 0 ? 0 : Math.PI;
      const zFront = S * 31.8;
      const zBack = S * 44;
      const zMin = Math.min(zBack, zFront);
      const zMax = Math.max(zBack, zFront);

      // Spawn building: side walls, front wall with a central doorway, and a
      // snow-covered roof. The rear side uses the mountain wall.
      this.addWallBox(-11.5, -11, 0, 4.1, zMin, zMax, 'wall');
      this.addWallBox(11, 11.5, 0, 4.1, zMin, zMax, 'wall');
      const f0 = Math.min(S * 31.8, S * 32.2);
      const f1 = Math.max(S * 31.8, S * 32.2);
      // Butt the front wall against the inside faces of the side walls (x=±11).
      // Extending it to ±11.5 made wallDark and wall share the corner faces
      // (inside and outside) causing visible z-fighting at the spawn corners.
      this.addWallBox(-11, -3, 0, 4.1, f0, f1, 'wallDark');
      this.addWallBox(3, 11, 0, 4.1, f0, f1, 'wallDark');
      this.addWallBox(-3, 3, 3.0, 4.1, f0, f1, 'wallDark');
      this.addCeilingBox(-11.5, 11.5, zMin, zMax, 4.1, 'snow', 0.35);
      // Team-colored door frame and banners facing the arena.
      const bannerMat = team === 'red' ? 'banner_red' : 'banner_blue';
      const bzA = S * 31.79;
      const bzB = S * 31.73;
      const bz0 = Math.min(bzA, bzB);
      const bz1 = Math.max(bzA, bzB);
      this.boxVisual(-10, -8.2, 1.3, 3.4, bz0, bz1, bannerMat);
      this.boxVisual(8.2, 10, 1.3, 3.4, bz0, bz1, bannerMat);
      this.boxVisual(-3.5, -3.0, 0, 3.0, bz0, bz1, bannerMat);
      this.boxVisual(3.0, 3.5, 0, 3.0, bz0, bz1, bannerMat);
      this.boxVisual(-1.5, 1.5, 3.35, 3.95, bz0, bz1, bannerMat);
      // Warm interior lamp.
      const lamp = new THREE.PointLight(team === 'blue' ? 0x9dbfff : 0xffb391, 3.2, 15, 2);
      lamp.position.set(0, 3.4, S * 37.5);
      this.root.add(lamp);
      this.lights.push({ light: lamp, base: 3.2, phase: S * 1.4 });
      // Spawn points and resupply room. All of them face the central doorway
      // (x in [-3; 3]) rather than the side wall next to their column.
      const doorX = 0, doorZ = S * 32.0;
      for (const x of [-7, 0, 7]) {
        for (const zAbs of [36.4, 39.1, 41.7]) {
          const z = S * zAbs;
          const yaw = Math.atan2(-(doorX - x), -(doorZ - z));
          this.spawnPoints[team].push({ x, y: 0, z, yaw });
        }
      }
      this.spawnRooms[team] = { x0: -11, x1: 11, z0: Math.min(S * 32.2, S * 43.8), z1: Math.max(S * 32.2, S * 43.8) };

      // Engineer and sniper reference spots used by bot AI.
      this.engineerSpots[team] = [
        new THREE.Vector3(-5, 0, S * 28.8),
        new THREE.Vector3(5, 0, S * 28.8),
        new THREE.Vector3(-5, 0, S * 24),
        new THREE.Vector3(5, 0, S * 24),
        new THREE.Vector3(0, 0, S * 21),
      ];
      this.sniperSpots[team] = [
        new THREE.Vector3(-20, 2.4, S * 16),
        new THREE.Vector3(20, 2.4, S * 16),
        new THREE.Vector3(0, 2.2, 0),
      ];

      // Two elevated sniper decks per team.
      for (const side of [-1, 1]) {
        const x = side * 20;
        const zTop = S * 18;
        const zLow = S * 14;
        const zRampBottom = S * 26;
        this.addFloorBox(x - 2, x + 2, Math.min(zTop, zLow), Math.max(zTop, zLow), 2.4, 'woodLight', 2.4);
        this.addRamp({ x0: x - 2, x1: x + 2, z0: zTop, z1: zRampBottom, y0: 2.4, y1: 0, baseY: 0, material: 'wood' });
        // Snow dusting on the deck; the deck stays open toward both the ramp and the hill.
        this.boxVisual(x - 1.8, x + 1.8, 2.41, 2.425, Math.min(zTop, zLow) + 0.2, Math.max(zTop, zLow) - 0.2, 'snow');
      }
    }

    // Crate and stone cover: plateau corners plus ground positions on the
    // approach lanes. Keep nav node corridors clear.
    const crate = (x, z, y, size, material) => this.addWallBox(
      x - size / 2, x + size / 2, y, y + size, z - size / 2, z + size / 2, material,
    );
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        crate(sx * 7.1, sz * 7.1, 2.2, 1.2, 'wood');
        crate(sx * 14, sz * 10, 0, 1.8, 'stoneDark');
      }
    }

    // Koth point data for Match.
    this.kothPoint = { x: 0, y: 2.2, z: 0, r: 6.3 };
  }

  buildArenaNav() {
    const nav = this.nav;
    const add = (id, x, y, z, type = 'path') => nav.add(id, x, y, z, type);

    // Central hill and its four approaches.
    add('koth_point', 0, 2.2, 0, 'point');
    add('koth_center_n', 0, 2.2, 5, 'point');
    add('koth_center_s', 0, 2.2, -5, 'point');
    add('koth_center_l', -5, 2.2, 0, 'point');
    add('koth_center_r', 5, 2.2, 0, 'point');
    for (const id of ['koth_center_n', 'koth_center_s', 'koth_center_l', 'koth_center_r']) nav.edge('koth_point', id);
    nav.edge('koth_center_n', 'koth_center_l');
    nav.edge('koth_center_n', 'koth_center_r');
    nav.edge('koth_center_s', 'koth_center_l');
    nav.edge('koth_center_s', 'koth_center_r');

    add('koth_ramp_n_top', 0, 2.2, 8, 'ramp');
    add('koth_ramp_n_mid', 0, 1.1, 11.5, 'ramp');
    add('koth_ramp_n_bot', 0, 0, 15, 'ramp');
    add('koth_ramp_s_top', 0, 2.2, -8, 'ramp');
    add('koth_ramp_s_mid', 0, 1.1, -11.5, 'ramp');
    add('koth_ramp_s_bot', 0, 0, -15, 'ramp');
    nav.chain(['koth_ramp_n_bot', 'koth_ramp_n_mid', 'koth_ramp_n_top']);
    nav.chain(['koth_ramp_s_bot', 'koth_ramp_s_mid', 'koth_ramp_s_top']);
    nav.edge('koth_ramp_n_top', 'koth_center_n');
    nav.edge('koth_ramp_s_top', 'koth_center_s');

    // Side stairs nav nodes (visual stairs are usable by people; bots can also
    // route over them when following a player who took the flank).
    add('koth_stair_e_top', 9.7, 1.96, 0, 'path');
    add('koth_stair_e_mid', 12.1, 0.98, 0, 'path');
    add('koth_stair_e_bot', 15.2, 0, 0, 'path');
    add('koth_stair_w_top', -9.7, 1.96, 0, 'path');
    add('koth_stair_w_mid', -12.1, 0.98, 0, 'path');
    add('koth_stair_w_bot', -15.2, 0, 0, 'path');
    nav.chain(['koth_center_r', 'koth_stair_e_top', 'koth_stair_e_mid', 'koth_stair_e_bot']);
    nav.chain(['koth_center_l', 'koth_stair_w_top', 'koth_stair_w_mid', 'koth_stair_w_bot']);

    for (const team of ['blue', 'red']) {
      const S = TEAMS[team].sign;
      const p = teamPrefix(S);
      const z = (v) => S * v;
      const n = (name, x, y, zz, type = 'path') => {
        add(`${p}_${name}`, x, y, zz, type);
        return `${p}_${name}`;
      };
      const spL = n('spawn_l', -7, 0, z(38), 'spawn');
      const spM = n('spawn', 0, 0, z(38), 'spawn');
      const spR = n('spawn_r', 7, 0, z(38), 'spawn');
      const spDoor = n('spawn_door', 0, 0, z(31), 'spawn');
      nav.chain([spL, spM, spR]);
      nav.edge(spL, spDoor);
      nav.edge(spM, spDoor);
      nav.edge(spR, spDoor);

      const courtBack = n('court_back', 0, 0, z(29.5), 'court');
      const courtMid = n('court_mid', 0, 0, z(24), 'court');
      const courtL = n('court_l', -11, 0, z(28), 'court');
      const courtR = n('court_r', 11, 0, z(28), 'court');
      const approach = n('approach', 0, 0, z(19), 'path');
      nav.chain([spDoor, courtBack, courtMid, approach]);
      nav.edge(courtBack, courtL);
      nav.edge(courtBack, courtR);
      nav.edge(courtL, courtMid);
      nav.edge(courtR, courtMid);
      nav.edge(approach, S > 0 ? 'koth_ramp_n_bot' : 'koth_ramp_s_bot');

      // Elevated sniper decks.
      for (const side of [-1, 1]) {
        const key = side > 0 ? 'r' : 'l';
        const bot = n(`deck_${key}_bot`, side * 20, 0, z(26));
        const mid = n(`deck_${key}_mid`, side * 20, 1.2, z(22));
        const top = n(`battle_deck_${key}`, side * 20, 2.4, z(16), 'spot');
        nav.chain([bot, mid, top]);
        nav.edge(side > 0 ? courtR : courtL, bot);
      }

      // Bot reference nodes that do not need to be physically on the point.
      add(`${p}_ramp_top_l`, -4, 2.2, z(9), 'spot');
      nav.edge(`${p}_ramp_top_l`, S > 0 ? 'koth_ramp_n_top' : 'koth_ramp_s_top');
      nav.edge(`${p}_ramp_top_l`, S > 0 ? 'koth_center_n' : 'koth_center_s');
    }

    this.kothPointNodes = ['koth_center_l', 'koth_center_r', 'koth_center_n', 'koth_center_s', 'koth_point'];
  }

  buildArenaPickups() {
    const add = (kind, size, x, y, z) => {
      this.pickups.push({
        id: `pickup_${kind}_${size}_${this.pickups.length}`,
        kind, size, x, y, z, respawn: 0,
      });
    };
    add('health', 'small', 0, 0, -19);
    add('ammo', 'small', 0, 0, 19);
    add('health', 'small', -20, 2.4, -16);
    add('ammo', 'small', 20, 2.4, 16);
    add('health', 'small', -20, 2.4, 16);
    add('ammo', 'small', 20, 2.4, -16);
    add('health', 'medium', -16, 0, -8);
    add('ammo', 'medium', 16, 0, 8);
    add('health', 'medium', -8, 0, -29);
    add('ammo', 'medium', 8, 0, 29);
  }

  buildBounds() {
    // Invisible high fences at the playable edge plus a visible low stone wall.
    this.addWallBox(-34.5, -34, 0, 28, -63, 63, 'stoneDark', { visual: false, collide: true });
    this.addWallBox(34, 34.5, 0, 28, -63, 63, 'stoneDark', { visual: false, collide: true });
    this.addWallBox(-34.5, 34.5, 0, 28, -63, -62, 'stoneDark', { visual: false, collide: true });
    this.addWallBox(-34.5, 34.5, 0, 28, 62, 63, 'stoneDark', { visual: false, collide: true });
    for (const side of [-1, 1]) {
      for (let z = -60; z <= 60; z += 3.2) {
        this.boxVisual(side * 34.02, side * 34.35, 0, 1.55, z - 1.35, z + 1.35, 'stone');
      }
      for (let x = -32; x <= 32; x += 3.2) {
        this.boxVisual(x - 1.35, x + 1.35, 0, 1.55, side * 62.02, side * 62.35, 'stone');
      }
    }
  }

  buildPickups() {
    const add = (kind, size, x, z, hintY = null) => {
      const y = hintY ?? this.floorHeightAt(x, z, 4);
      this.pickups.push({
        id: `pickup_${kind}_${size}_${this.pickups.length}`,
        kind, size, x, y: y === null ? 0 : y, z, respawn: 0,
      });
    };
    add('health', 'medium', 0, 0, MAP.tunnelY);
    add('ammo', 'medium', -8, -12, MAP.tunnelY);
    add('ammo', 'medium', 8, 12, MAP.tunnelY);
    add('health', 'small', 0, 8, 0);
    add('ammo', 'small', 0, -8, 0);
    for (const S of [-1, 1]) {
      add('health', 'medium', -4.7, S * 49.4, MAP.basementY);
      add('ammo', 'medium', 4.7, S * 49.4, MAP.basementY);
      add('health', 'small', 13.2, S * 33.4, 0);
      add('ammo', 'small', -13.2, S * 33.4, 0);
    }
    add('health', 'large', 0, 52, 0);
    add('ammo', 'large', 0, -52, 0);
  }

  // -----------------------------------------------------------------------------
  // Navigation
  // -----------------------------------------------------------------------------

  buildNav() {
    const nav = this.nav;
    const add = (id, x, y, z, type = 'path') => nav.add(id, x, y, z, type);

    // Shared bridge.
    add('bridge_b_end', 0, 0, -15, 'bridge');
    add('bridge_b_mid', 0, 0, -8, 'bridge');
    add('bridge_center', 0, 0, 0, 'bridge');
    add('bridge_r_mid', 0, 0, 8, 'bridge');
    add('bridge_r_end', 0, 0, 15, 'bridge');
    nav.chain(['bridge_b_end', 'bridge_b_mid', 'bridge_center', 'bridge_r_mid', 'bridge_r_end']);

    // Shared under-river tunnel lanes.
    const tunnelZ = [-22, -14, -6, 0, 6, 14, 22];
    for (const lane of [-1, 1]) {
      const key = lane > 0 ? 'r' : 'l';
      for (const z of tunnelZ) {
        add(`tunnel_${key}_${laneKey(z)}${Math.abs(z)}`, lane * 8, MAP.tunnelY, z, 'tunnel');
      }
      const ids = tunnelZ.map((z) => `tunnel_${key}_${laneKey(z)}${Math.abs(z)}`);
      nav.chain(ids);
    }
    add('tunnel_chamber', 0, MAP.tunnelY, 0, 'tunnel');
    for (const key of ['l', 'r']) nav.edge('tunnel_chamber', `tunnel_${key}_${laneKey(0)}0`);

    for (const team of ['red', 'blue']) {
      const S = TEAMS[team].sign;
      const p = teamPrefix(S);
      const z = (L) => S * (22 + L);
      const n = (name, x, y, zz, type = 'path') => {
        add(`${p}_${name}`, x, y, zz, type);
        return `${p}_${name}`;
      };

      // spawn
      const spMid = n('spawn', 0, 0, z(30), 'spawn');
      const spL = n('spawn_l', -7.5, 0, z(29), 'spawn');
      const spR = n('spawn_r', 7.5, 0, z(29), 'spawn');
      const spDoor = n('spawn_door', 0, 0, z(25.4), 'spawn');
      nav.chain([spL, spMid, spR]);
      nav.edge(spMid, spDoor);
      nav.edge(spL, spDoor);
      nav.edge(spR, spDoor);

      // courtyard and gate
      const courtBack = n('court_back', 0, 0, z(23), 'court');
      const courtMid = n('court_mid', 0, 0, z(16), 'court');
      const courtLeft = n('court_l', -11, 0, z(17), 'court');
      const courtRight = n('court_r', 11, 0, z(17), 'court');
      const courtFront = n('court_front', 0, 0, z(10), 'court');
      const gateIn = n('gate_in', 0, 0, z(9), 'gate');
      const gateMid = n('gate_mid', 0, 0, z(4), 'gate');
      const gateOut = n('gate_out', 0, 0, z(-1.5), 'gate');
      nav.chain([spDoor, courtBack, courtMid, courtFront, gateIn, gateMid, gateOut]);
      nav.chain([courtBack, courtLeft, courtMid, courtRight]);
      nav.edge(spDoor, courtLeft);
      nav.edge(spDoor, courtRight);

      // side interior, postern doors and side lanes
      const sideInL = n('side_in_l', -14, 0, z(14), 'side');
      const sideInR = n('side_in_r', 14, 0, z(14), 'side');
      const sideOutL = n('side_out_l', -20.5, 0, z(14), 'side');
      const sideOutR = n('side_out_r', 20.5, 0, z(14), 'side');
      const sideMidL = n('side_mid_l', -25, 0, z(6), 'side');
      const sideMidR = n('side_mid_r', 25, 0, z(6), 'side');
      const towerL = n('tower_l', -24.5, 0, z(-5), 'side');
      const towerR = n('tower_r', 24.5, 0, z(-5), 'side');
      const bankL = n('bank_l', -10.5, 0, z(-5), 'bank');
      const bankR = n('bank_r', 10.5, 0, z(-5), 'bank');
      const bridgeHead = n('bridge_head', 0, 0, z(-7), 'bridge');
      nav.chain([sideInL, sideOutL, sideMidL, towerL, bankL]);
      nav.chain([sideInR, sideOutR, sideMidR, towerR, bankR]);
      nav.edge(sideInL, courtLeft);
      nav.edge(sideInR, courtRight);
      nav.edge(gateOut, bridgeHead);
      nav.edge(bankL, bridgeHead);
      nav.edge(bankR, bridgeHead);
      // gate out is at z = -1.5 from base. For red that is +20.5, for blue -20.5.
      nav.edge(gateOut, `bridge_${S > 0 ? 'r' : 'b'}_end`);

      // battlement stairs and deck
      for (const side of [-1, 1]) {
        const key = side > 0 ? 'r' : 'l';
        const bBot = n(`battle_bot_${key}`, side * 9, 0, z(16.4), 'battle');
        const bMid = n(`battle_mid_${key}`, side * 9, 2.45, z(12), 'battle');
        const bTop = n(`battle_top_${key}`, side * 9, MAP.battlementY, z(8), 'battle');
        const bDeck = n(`battle_deck_${key}`, side * 10, MAP.battlementY, z(5.2), 'battle');
        nav.chain([side > 0 ? courtRight : courtLeft, bBot, bMid, bTop, bDeck]);
      }
      const deckL = `${p}_battle_deck_l`, deckR = `${p}_battle_deck_r`;
      const deckMid = n('battle_deck_mid', 0, MAP.battlementY, z(4), 'battle');
      nav.edge(deckL, deckMid);
      nav.edge(deckR, deckMid);

      // basement stairs
      for (const side of [-1, 1]) {
        const key = side > 0 ? 'r' : 'l';
        const top = n(`b_stair_top_${key}`, side * 14.1, 0, z(17), 'basement');
        const mid = n(`b_stair_mid_${key}`, side * 14.1, -1.35, z(21), 'basement');
        const bot = n(`b_stair_bot_${key}`, side * 14.1, MAP.basementY, z(25), 'basement');
        const sideNode = side > 0 ? sideInR : sideInL;
        nav.edge(sideNode, top);
        nav.edge(side > 0 ? courtRight : courtLeft, top);
        nav.chain([top, mid, bot]);
      }
      const stBotL = `${p}_b_stair_bot_l`, stBotR = `${p}_b_stair_bot_r`;
      const bsCenter = n('basement_center', 0, MAP.basementY, z(23.2), 'basement');
      nav.edge(stBotL, bsCenter);
      nav.edge(stBotR, bsCenter);
      const intelFront = n('intel_front', 0, MAP.basementY, z(28.2), 'basement');
      const flag = n('flag', 0, MAP.basementY, z(30), 'flag');
      nav.chain([bsCenter, intelFront, flag]);
      // ladder-like extra ways from the side stair bottoms directly to the intel table area.
      nav.edge(stBotL, intelFront);
      nav.edge(stBotR, intelFront);

      // tunnel ramp mouth inside the basement
      for (const side of [-1, 1]) {
        const key = side > 0 ? 'r' : 'l';
        const rampTop = n(`ramp_top_${key}`, side * 8, MAP.basementY, z(12.2), 'basement');
        const rampMid = n(`ramp_mid_${key}`, side * 8, -4.5, S * 28, 'tunnel');
        const rampBot = n(`ramp_bot_${key}`, side * 8, MAP.tunnelY, S * 22, 'tunnel');
        nav.edge(bsCenter, rampTop);
        nav.edge(intelFront, rampTop);
        nav.edge(stBotL, rampTop);
        nav.edge(stBotR, rampTop);
        nav.chain([rampTop, rampMid, rampBot]);
        nav.edge(rampBot, `tunnel_${key}_${laneKey(S * 22)}${Math.abs(S * 22)}`);
      }

      // Sniper and engineer reference spots are plain nodes for AI convenience.
      n('sniper_spot', S * 0, MAP.battlementY, z(2.2), 'spot');
      nav.edge(`${p}_sniper_spot`, deckMid);
      nav.edge(`${p}_sniper_spot`, deckL);
      nav.edge(`${p}_sniper_spot`, deckR);
    }
  }

  // ---- finalization and runtime ------------------------------------------------

  finalizeStatic() {
    for (const [name, geos] of this.batches) {
      if (!geos.length) continue;
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      const base = name.startsWith('floor_') ? name.slice(6) : name;
      const mesh = new THREE.Mesh(merged, this.getMaterial(name));
      mesh.name = `static_${name}`;
      mesh.castShadow = !NO_SHADOW_MATERIALS.has(base) && !BASIC_MATERIALS.has(base);
      mesh.receiveShadow = !BASIC_MATERIALS.has(base);
      this.root.add(mesh);
    }
    this.batches.clear();
    if (this.mapId === 'koth') return;

    // Water.
    const nx = 34, nz = 14;
    const positions = [];
    const indices = [];
    const width = 68, depth = 28;
    for (let iz = 0; iz <= nz; iz++) {
      for (let ix = 0; ix <= nx; ix++) {
        positions.push(-width / 2 + (ix / nx) * width, 0, -depth / 2 + (iz / nz) * depth);
      }
    }
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const a = iz * (nx + 1) + ix;
        const b = a + 1;
        const c = a + nx + 1;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    const waterGeo = new THREE.BufferGeometry();
    waterGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    waterGeo.setIndex(indices);
    waterGeo.computeVertexNormals();
    this.waterBase = Float32Array.from(positions);
    this.water = new THREE.Mesh(waterGeo, new THREE.MeshPhongMaterial({
      color: 0x3f7678, specular: 0xcbeee1, shininess: 95, transparent: true, opacity: 0.82,
      flatShading: true, depthWrite: false, side: THREE.DoubleSide,
    }));
    this.water.position.y = MAP.waterY;
    this.water.receiveShadow = true;
    this.water.renderOrder = 2;
    this.water.name = 'Water';
    this.root.add(this.water);

    // Track wave vertices.
    this.waterVerts = [];
    for (let i = 0; i < this.waterBase.length; i += 3) {
      this.waterVerts.push({ x: this.waterBase[i], z: this.waterBase[i + 2], idx: i });
    }
  }

  update(dt) {
    this.clock += dt;
    // water waves
    this.waveTimer += dt;
    if (this.water && this.waveTimer > 0.08) {
      this.waveTimer = 0;
      const pos = this.water.geometry.getAttribute('position');
      for (const v of this.waterVerts) {
        const y = Math.sin(v.x * 0.16 + this.clock * 1.15) * 0.055 + Math.sin(v.z * 0.2 - this.clock * 0.9) * 0.04;
        pos.setY(v.idx / 3, y);
      }
      pos.needsUpdate = true;
      this.water.geometry.computeVertexNormals();
    }
    // Clouds drift and wrap.
    if (this.cloudGroup) {
      for (const c of this.cloudGroup.children) {
        c.position.x += (c.userData.speed || 0.4) * dt;
        if (c.position.x > 190) c.position.x = -190;
      }
    }
    // Flicker tiny lantern lights slightly.
    for (const l of this.lights) {
      l.light.intensity = l.base * (0.9 + 0.1 * Math.sin(this.clock * 2.3 + l.phase));
    }
  }

  dispose() {
    this.scene.remove(this.root);
    this.root.traverse((o) => {
      if (o.isMesh) {
        o.geometry?.dispose();
        if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.());
        else o.material?.dispose?.();
      }
    });
    // THREE keeps each shadow-casting light's render target (2048² colour +
    // depth texture here) in WebGL memory until it is explicitly disposed.
    // Removing the level root is not enough, so switching CTF <-> KotH on the
    // landing used to leak two textures per click.
    const sun = this.sunLight;
    if (sun) {
      if (sun.shadow) {
        sun.shadow.map?.dispose?.();
        sun.shadow.map = null;
        sun.shadow.mapPass?.dispose?.();
        sun.shadow.mapPass = null;
      }
      sun.dispose?.();
    }
    this.sunLight = null;
    if (this.scene.fog === this.fog) this.scene.fog = null;
    this.lights = [];
  }
}
