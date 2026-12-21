// Lightweight low-poly visual effects: tracers, muzzle flashes, explosions and debris.

import * as THREE from 'three';

const _matCache = new Map();
function fxMat(color, opacity = 1, additive = true) {
  const key = `${color}|${opacity}|${additive}`;
  if (_matCache.has(key)) return _matCache.get(key);
  const mat = new THREE.MeshBasicMaterial({
    color, transparent: opacity < 1, opacity, depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  mat.fog = false;
  _matCache.set(key, mat);
  return mat;
}

const UNIT_TETRA = new THREE.TetrahedronGeometry(1, 0);
const UNIT_OCTA = new THREE.OctahedronGeometry(1, 0);
const UNIT_CYL = new THREE.CylinderGeometry(1, 1, 1, 4, 1);
const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'Effects';
    scene.add(this.group);
    this.items = [];
    this.pool = [];
    this.activeTracers = 0;
  }

  acquire(geo, mat) {
    const mesh = this.pool.pop() || new THREE.Mesh(geo, mat);
    mesh.geometry = geo;
    mesh.material = mat;
    mesh.visible = true;
    this.group.add(mesh);
    return mesh;
  }

  release(mesh) {
    this.group.remove(mesh);
    if (this.pool.length < 160) this.pool.push(mesh);
    else mesh.geometry = null;
  }

  add(mesh, life, { vel = null, grav = 0, scaleTo = null, fade = true, kind = 'particle', owner = null } = {}) {
    const item = { mesh, life, maxLife: life, vel, grav, scaleTo, fade, kind, owner };
    this.items.push(item);
    return item;
  }

  tracer(from, to, color = 0xffe1a0, width = 0.025, life = 0.075) {
    if (this.activeTracers > 90) return;
    const dist = from.distanceTo(to);
    if (dist < 0.2) return;
    const mesh = this.acquire(UNIT_CYL, fxMat(color, 0.9, true));
    mesh.position.copy(from).add(to).multiplyScalar(0.5);
    _dir.copy(to).sub(from).normalize();
    mesh.quaternion.setFromUnitVectors(_up, _dir);
    mesh.scale.set(width, dist, width);
    mesh.material.depthTest = true;
    mesh.renderOrder = 6;
    this.activeTracers++;
    const item = this.add(mesh, life, { kind: 'tracer', fade: false });
    item.color = color;
    item.width = width;
    item.tracer = true;
  }

  muzzle(pos, color = 0xffd98a, size = 0.1) {
    const mesh = this.acquire(UNIT_OCTA, fxMat(color, 0.95, true));
    mesh.position.copy(pos);
    mesh.scale.setScalar(size);
    mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    this.add(mesh, 0.055, { kind: 'glow', fade: false });
  }

  impact(pos, color = 0xffce86, count = 4) {
    for (let i = 0; i < count; i++) {
      if (this.items.length > 420) return;
      const mesh = this.acquire(UNIT_TETRA, fxMat(color, 0.9, true));
      mesh.position.copy(pos);
      mesh.scale.setScalar(0.035 + Math.random() * 0.055);
      this.add(mesh, 0.25 + Math.random() * 0.2, {
        vel: new THREE.Vector3((Math.random() - 0.5) * 4, 1 + Math.random() * 3, (Math.random() - 0.5) * 4),
        grav: 9, fade: false, kind: 'spark',
      });
    }
  }

  explosion(pos, radius = 3, color = 0xffb04e) {
    // World-space puffs look good from a distance, but an explosion right in
    // front of the local camera used to fill the screen with huge translucent
    // polygons and a white flash. Damp size/opacity/count as the camera gets
    // close and keep smoke/debris from spawning on top of the lens.
    const camPos = this.camera?.position || null;
    const camDist = camPos ? camPos.distanceTo(pos) : Infinity;
    const prox = camPos ? Math.max(0, Math.min(1, (5.0 - camDist) / 5.0)) : 0;
    const visual = 1 - 0.68 * prox;
    const keepAway = (p, minDist) => {
      if (!camPos) return;
      const dx = p.x - camPos.x, dy = p.y - camPos.y, dz = p.z - camPos.z;
      const d = Math.hypot(dx, dy, dz);
      if (d >= minDist) return;
      if (d < 1e-4) { p.set(camPos.x, camPos.y + minDist * 0.15, camPos.z - minDist); return; }
      const k = minDist / d;
      p.set(camPos.x + dx * k, camPos.y + dy * k, camPos.z + dz * k);
    };
    // Core flash
    const flash = this.acquire(UNIT_OCTA, fxMat(0xffd38a, 0.85 * (1 - 0.55 * prox), true));
    flash.position.copy(pos);
    flash.scale.setScalar(radius * 0.28 * visual);
    this.add(flash, 0.22, { scaleTo: radius * 0.8 * visual, kind: 'explosionCore', fade: false });
    // Low-poly debris chunks
    const chunks = Math.max(6, Math.round(16 * (1 - 0.5 * prox)));
    for (let i = 0; i < chunks; i++) {
      if (this.items.length > 460) break;
      const mesh = this.acquire(UNIT_TETRA, fxMat(i % 3 === 0 ? 0x4f493e : color, 0.78 * (1 - 0.35 * prox), false));
      mesh.position.copy(pos).add(new THREE.Vector3((Math.random() - 0.5) * radius * 0.4, Math.random() * 0.3, (Math.random() - 0.5) * radius * 0.4));
      if (prox > 0) keepAway(mesh.position, 0.9);
      mesh.scale.setScalar((0.09 + Math.random() * 0.16) * (1 - 0.4 * prox));
      const a = Math.random() * Math.PI * 2;
      const sp = radius * (0.6 + Math.random() * 1.2) * (1 - 0.45 * prox);
      this.add(mesh, 0.5 + Math.random() * 0.45, {
        vel: new THREE.Vector3(Math.cos(a) * sp, 2 + Math.random() * sp * 0.6, Math.sin(a) * sp),
        grav: 14, fade: true, kind: 'debris',
      });
    }
    // Smoke puffs
    const puffs = Math.max(2, Math.round(5 * (1 - 0.6 * prox)));
    for (let i = 0; i < puffs; i++) {
      if (this.items.length > 470) break;
      const mesh = this.acquire(UNIT_OCTA, fxMat(0x736b5d, 0.34 * (1 - 0.55 * prox), false));
      mesh.position.copy(pos).add(new THREE.Vector3((Math.random() - 0.5) * radius * 0.6, 0.4 + Math.random() * 1.2, (Math.random() - 0.5) * radius * 0.6));
      if (prox > 0) keepAway(mesh.position, 1.4);
      mesh.scale.setScalar(radius * (0.16 + Math.random() * 0.2) * visual);
      this.add(mesh, 0.7 + Math.random() * 0.6, {
        vel: new THREE.Vector3((Math.random() - 0.5) * 0.8, 0.7 + Math.random(), (Math.random() - 0.5) * 0.8),
        scaleTo: mesh.scale.x * 1.5, fade: true, kind: 'smoke',
      });
    }
  }

  ring(pos, color = 0xffffff, radius = 1.5, life = 0.45, flat = true) {
    if (this.items.length > 480) return;
    const geo = new THREE.TorusGeometry(1, 0.06, 4, 20);
    const mat = fxMat(color, 0.75, true);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    mesh.rotation.x = flat ? Math.PI / 2 : 0;
    mesh.scale.setScalar(radius * 0.25);
    this.group.add(mesh);
    this.add(mesh, life, { scaleTo: radius, kind: 'ring', fade: false, owner: 'geometry' });
  }

  healBeamPulse(pos, color = 0x79c9ff) {
    if (this.items.length > 430) return;
    const mesh = this.acquire(UNIT_OCTA, fxMat(color, 0.7, true));
    mesh.position.copy(pos).add(new THREE.Vector3((Math.random() - 0.5) * 0.5, 0.5 + Math.random() * 1.3, (Math.random() - 0.5) * 0.5));
    mesh.scale.setScalar(0.08 + Math.random() * 0.07);
    this.add(mesh, 0.4, { vel: new THREE.Vector3(0, 0.7 + Math.random(), 0), kind: 'healPulse', fade: false });
  }

  spawnGlow(pos, color, size = 0.18, life = 0.4) {
    const mesh = this.acquire(UNIT_OCTA, fxMat(color, 0.65, true));
    mesh.position.copy(pos);
    mesh.scale.setScalar(size);
    this.add(mesh, life, { kind: 'glow', fade: false });
  }

  flamePuff(pos, color = 0xffb34f, size = 0.2, vel = null) {
    if (this.items.length > 420) return;
    const mesh = this.acquire(UNIT_TETRA, fxMat(Math.random() < 0.35 ? 0xffe07a : color, 0.72, true));
    mesh.position.copy(pos);
    mesh.scale.setScalar(size * (0.7 + Math.random() * 0.7));
    mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    this.add(mesh, 0.22 + Math.random() * 0.24, {
      vel: vel ? vel.clone() : new THREE.Vector3((Math.random() - 0.5) * 1.2, 1.4 + Math.random(), (Math.random() - 0.5) * 1.2),
      kind: 'flame', fade: false,
    });
  }

  pickupBurst(pos, color = 0xfff0bd) {
    for (let i = 0; i < 8; i++) {
      const mesh = this.acquire(UNIT_TETRA, fxMat(color, 0.85, true));
      mesh.position.copy(pos);
      mesh.scale.setScalar(0.05);
      const a = (i / 8) * Math.PI * 2;
      this.add(mesh, 0.45, {
        vel: new THREE.Vector3(Math.cos(a) * 1.6, 1.2 + Math.random(), Math.sin(a) * 1.6),
        grav: 4, kind: 'spark', fade: true,
      });
    }
  }

  update(dt) {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.life -= dt;
      const m = it.mesh;
      if (it.vel) {
        m.position.addScaledVector(it.vel, dt);
        if (it.grav) it.vel.y -= it.grav * dt;
      }
      if (it.scaleTo != null && it.maxLife > 0) {
        const t = 1 - Math.max(0, it.life) / it.maxLife;
        const s = it.kind === 'ring' || it.kind === 'explosionCore'
          ? m.scale.x + (it.scaleTo - m.scale.x) * Math.min(1, t * 0.2 + 0.15)
          : m.scale.x + (it.scaleTo - m.scale.x) * Math.min(1, dt * 4);
        m.scale.setScalar(s);
      }
      if (it.kind === 'ring' || it.kind === 'explosionCore') {
        // shrink after peak
      }
      if (it.fade) {
        // Materials are shared between particles; shrink instead of animating
        // their opacity, otherwise every particle using the same material would
        // flash together.
        const k = Math.max(0.001, it.life / it.maxLife);
        if (m.scale.x > 0.01) m.scale.multiplyScalar(0.93 + 0.07 * k);
      }
      if (it.life <= 0) {
        this.items.splice(i, 1);
        if (it.tracer) this.activeTracers = Math.max(0, this.activeTracers - 1);
        if (it.kind === 'ring') {
          this.group.remove(m);
          m.geometry.dispose();
        } else {
          this.release(m);
        }
      }
    }
  }

  clear() {
    for (const it of this.items) {
      if (it.kind === 'ring') {
        this.group.remove(it.mesh);
        it.mesh.geometry.dispose();
      } else {
        this.group.remove(it.mesh);
        if (this.pool.length < 160) this.pool.push(it.mesh);
      }
    }
    this.items.length = 0;
    this.activeTracers = 0;
  }
}
