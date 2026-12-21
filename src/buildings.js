// Engineer buildings: placement, construction, repair/upgrade, sentry AI, dispensers and teleporters.

import * as THREE from 'three';
import { BUILDABLES, WEAPONS, TEAMS, CLASSES } from './config.js';
import { BuildingModel } from './characters.js';

const _sapperMat = new THREE.MeshStandardMaterial({ color: 0x323838, roughness: 0.7, metalness: 0.25, flatShading: true });
const _sapperLightMat = new THREE.MeshBasicMaterial({ color: 0xff6a55 });
const _sapperTeamMat = new THREE.MeshStandardMaterial({ color: 0x9f5148, roughness: 0.8, flatShading: true });

function disposeGroup(root) {
  root.traverse((o) => {
    if (o.isMesh) {
      o.geometry?.dispose();
    }
  });
}

export class BuildingSystem {
  constructor(match) {
    this.match = match;
    this.buildings = new Map();
    // Buildings picked up for relocation (Engineer hauling). Keyed by owner id:
    // while carried a building is removed from the world but keeps its level,
    // health and construction progress until it is placed again.
    this.hauled = new Map();
    this.nextId = 1;
    this.root = new THREE.Group();
    this.root.name = 'Buildings';
    match.group.add(this.root);
    this.buildTime = 1.5;
    this.sentryRocketDef = {
      ...WEAPONS.rocket, damage: 55, splashDamage: 30, splashRadius: 2.6, selfFactor: 0,
      name: 'Ракета турели',
    };
  }

  // ---------------------------------------------------------------------------
  // Queries and validation
  // ---------------------------------------------------------------------------

  get(id) {
    return this.buildings.get(id) || null;
  }

  findBuildingInFront(actor, range = 2.4, minDot = 0.25) {
    if (!actor) return null;
    const eye = new THREE.Vector3(actor.pos.x, actor.pos.y + actor.eyeHeight, actor.pos.z);
    const dir = this.match.getAimDir(actor, new THREE.Vector3());
    let best = null, bestScore = Infinity;
    for (const b of this.buildings.values()) {
      const cx = b.x, cy = b.y + 0.55, cz = b.z;
      const vx = cx - eye.x, vy = cy - eye.y, vz = cz - eye.z;
      const d = Math.hypot(vx, vy, vz);
      if (d > range + 0.85) continue;
      const dot = (vx * dir.x + vy * dir.y + vz * dir.z) / (d || 1);
      if (dot < minDot) continue;
      if (Math.abs(b.y - actor.pos.y) > 2.2) continue;
      const score = d - dot * 1.2;
      if (score < bestScore) { bestScore = score; best = b; }
    }
    return best;
  }

  countOwned(ownerId, type) {
    let n = 0;
    for (const b of this.buildings.values()) if (b.ownerId === ownerId && b.type === type) n++;
    return n;
  }

  getHauled(ownerId) {
    return this.hauled.get(ownerId) || null;
  }

  canPlace(actor, type, x, z, y = null) {
    if (!actor || !actor.alive) return false;
    if (!BUILDABLES[type]) return false;
    if (actor.cls !== 'engineer') return false;
    const L = this.match.level;
    const floor = y ?? L.floorHeightAt(x, z, actor.pos.y + 3.2);
    if (floor === null) return false;
    if (Math.abs(floor - actor.pos.y) > 2.4) return false;
    if (Math.hypot(x - actor.pos.x, z - actor.pos.z) > 9.0) return false;
    if (L.isInWater(x, z, floor - 0.1)) return false;
    if (L.isInSpawnRoom('red', x, z, floor) || L.isInSpawnRoom('blue', x, z, floor)) return false;
    if (this.countOwned(actor.id, type) >= 1) return false;
    for (const b of this.buildings.values()) {
      if ((b.x - x) ** 2 + (b.z - z) ** 2 < 1.25 * 1.25 && Math.abs(b.y - floor) < 1.6) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------------------
  // Creation / destruction
  // ---------------------------------------------------------------------------

  requestBuild(actor, type, x, y, z, yaw = 0) {
    if (!actor || !actor.alive || actor.cls !== 'engineer') return false;
    const def = BUILDABLES[type];
    if (!def) return false;
    if (!this.canPlace(actor, type, x, z, y)) return false;
    if (this.match.isClient) {
      if (actor !== this.match.local) return false;
      if (actor.metal < def.cost) return false;
      actor.metal -= def.cost;
      this.match.sendClient({ type: 'build', kind: type, x, y, z, yaw });
      return true;
    }
    if (actor.metal < def.cost) return false;
    actor.metal -= def.cost;
    this.createBuilding(actor, type, x, y, z, yaw);
    return true;
  }

  createBuilding(owner, type, x, y, z, yaw = 0) {
    const def = BUILDABLES[type];
    if (!def) return null;
    const id = `b:${this.nextId++}`;
    const b = {
      id, ownerId: owner.id, ownerName: owner.name, team: owner.team, type,
      x, y, z, yaw, level: 1, maxHp: def.hp[0], hp: def.hp[0],
      built: 0.001, builtAt: this.match.time, sapped: false, sapperHp: 0, sapperOwnerId: null,
      targetId: null, turretYaw: 0, nextScan: 0, nextFire: 0, nextHeal: 0,
      teleCooldown: 0, nextRocket: 0, fireFxAt: 0,
      model: null, sapMesh: null, destroyed: false,
    };
    const model = new BuildingModel(type, b.team, 1);
    model.root.position.set(x, y, z);
    model.root.rotation.y = yaw;
    model.root.scale.setScalar(0.68);
    this.root.add(model.root);
    b.model = model;
    this.buildings.set(id, b);
    this.match.sfx('build', { pos: this.match.local?.isLocal ? null : new THREE.Vector3(x, y + 0.5, z), volume: 0.5 });
    this.match.effects.ring(new THREE.Vector3(x, y + 0.08, z), TEAMS[b.team].color, 1.3, 0.5);
    return b;
  }

  // The entrance and exit of one Engineer's teleporter form a pair: an upgrade
  // bought on either end advances both, and if one end is destroyed the other
  // drops back to level 1 (stock TF2 behaviour).
  telePartner(b) {
    if (!b || (b.type !== 'tele_entrance' && b.type !== 'tele_exit')) return null;
    const otherType = b.type === 'tele_entrance' ? 'tele_exit' : 'tele_entrance';
    for (const o of this.buildings.values()) {
      if (o === b || o.destroyed || o.type !== otherType) continue;
      if (o.ownerId === b.ownerId && o.team === b.team) return o;
    }
    return null;
  }

  // One teleporter end has been destroyed (shot, sapped, scrapped while carried
  // or lost with its owner): the surviving end drops to level 1. If the other
  // end is currently carried by its owner, its hauled record is downgraded too.
  revertTelePartner(b, includeCarried = false) {
    if (!b || (b.type !== 'tele_entrance' && b.type !== 'tele_exit')) return;
    const otherType = b.type === 'tele_entrance' ? 'tele_exit' : 'tele_entrance';
    for (const o of this.buildings.values()) {
      if (o === b || o.destroyed || o.type !== otherType) continue;
      if (o.ownerId !== b.ownerId || o.team !== b.team || o.level <= 1) continue;
      o.level = 1;
      o.maxHp = BUILDABLES[o.type].hp[0];
      o.hp = Math.min(o.hp, o.maxHp);
      o.model?.setLevel(1);
      this.updateModelForBuild(o);
    }
    if (includeCarried) {
      const rec = this.hauled.get(b.ownerId);
      if (rec && rec.team === b.team && rec.type === otherType && rec.level > 1) {
        rec.level = 1;
        rec.maxHp = BUILDABLES[rec.type].hp[0];
        rec.hp = Math.min(rec.hp, rec.maxHp);
      }
    }
  }

  destroyBuilding(b, attackerInfo = null, opts = {}) {
    if (!b || b.destroyed) return;
    b.destroyed = true;
    this.buildings.delete(b.id);
    const pos = new THREE.Vector3(b.x, b.y + 0.55, b.z);
    this.root.remove(b.model.root);
    disposeGroup(b.model.root);
    if (b.sapMesh) { this.root.remove(b.sapMesh); disposeGroup(b.sapMesh); }
    if (!opts.quiet) {
      this.match.effects.explosion(pos, 2.4, 0xffb45a);
      this.match.sfx('explosion', { pos: this.match.local?.isLocal ? null : pos, volume: 0.55, id: b.id });
      if (this.match.isOnline) this.match.emitFx({ type: 'explosion', x: pos.x, y: pos.y, z: pos.z, r: 2.4, color: 0xffb45a });
    }
    this.revertTelePartner(b, true);
  }

  removeBuildingsByOwner(ownerId) {
    for (const b of [...this.buildings.values()]) {
      if (b.ownerId === ownerId) this.destroyBuilding(b, null, { quiet: false });
    }
    const carried = this.hauled.get(ownerId);
    if (carried) {
      this.hauled.delete(ownerId);
      this.destroyHauledRecord(carried);
    }
  }

  // ---------------------------------------------------------------------------
  // Hauling and demolition (right mouse button on an own building).
  // A carried building leaves the world, keeps its stats and is placed back by
  // the Engineer with primary fire. Pressing alt-fire while carrying scrapped
  // it (explodes like a destroyed building). Sapped buildings cannot be moved.
  // ---------------------------------------------------------------------------

  canHaul(actor, b) {
    if (!actor || !actor.alive || actor.cls !== 'engineer') return false;
    if (!b || b.destroyed || !this.buildings.has(b.id)) return false;
    if (b.ownerId !== actor.id || b.team !== actor.team) return false;
    if (b.sapped) return false;
    if (this.hauled.has(actor.id)) return false;
    const dist = Math.hypot(b.x - actor.pos.x, b.z - actor.pos.z);
    if (dist > 3.8) return false;
    if (Math.abs(b.y - actor.pos.y) > 2.6) return false;
    return true;
  }

  notifyOwner(actor, text, tone = 'neutral') {
    if (!actor) return;
    if (actor.isRemote && this.match.isOnline) {
      this.match.sendDirect(actor.id, { type: 'notice', text, tone });
    } else if (actor === this.match.local) {
      this.match.emit('notice', { text, tone });
    }
  }

  requestHaul(actor, b) {
    if (!this.canHaul(actor, b)) return false;
    if (this.match.isClient) {
      if (actor !== this.match.local) return false;
      this.match.sendClient({ type: 'haul', buildingId: b.id });
      return true;
    }
    return this.applyHaul(actor, b);
  }

  applyHaul(actor, b) {
    if (!this.canHaul(actor, b)) return false;
    const def = BUILDABLES[b.type];
    const rec = {
      ownerId: actor.id, ownerName: actor.name, team: b.team, type: b.type,
      level: b.level, maxHp: b.maxHp, hp: b.hp, built: b.built, yaw: b.yaw,
      x: b.x, y: b.y, z: b.z,
    };
    this.buildings.delete(b.id);
    b.destroyed = true;
    this.root.remove(b.model.root);
    disposeGroup(b.model.root);
    b.model = null;
    if (b.sapMesh) { this.root.remove(b.sapMesh); disposeGroup(b.sapMesh); b.sapMesh = null; }
    this.hauled.set(actor.id, rec);
    const pos = new THREE.Vector3(rec.x, rec.y + 0.5, rec.z);
    this.match.effects.ring(pos, TEAMS[rec.team].color, 1.1, 0.35);
    this.match.sfx('pickup', { pos: actor === this.match.local ? null : pos, volume: 0.5, id: 'haul' });
    this.notifyOwner(actor, `Постройка «${def.name}» снята: ЛКМ — поставить, ПКМ — разобрать`);
    return true;
  }

  destroyHauledRecord(rec, { posOverride = null, emitFx = true } = {}) {
    if (!rec) return;
    // Scrapping or losing a carried teleporter end counts as destroying it:
    // the other end (if still placed) drops back to level 1.
    this.revertTelePartner(rec, false);
    const pos = posOverride || new THREE.Vector3(rec.x, rec.y + 0.55, rec.z);
    this.match.effects.explosion(pos, 2.2, 0xffb45a);
    this.match.sfx('explosion', { pos: this.match.local?.isLocal ? null : pos, volume: 0.55, id: `haul:${rec.ownerId}` });
    if (this.match.isOnline && emitFx) {
      this.match.emitFx({ type: 'explosion', x: pos.x, y: pos.y, z: pos.z, r: 2.2, color: 0xffb45a });
    }
  }

  onOwnerDeath(actor) {
    if (!actor) return;
    const rec = this.hauled.get(actor.id);
    if (!rec) return;
    this.hauled.delete(actor.id);
    // The toolbox is lost with its owner: drop it where the Engineer fell.
    this.destroyHauledRecord(rec, { posOverride: new THREE.Vector3(actor.pos.x, actor.pos.y + 0.6, actor.pos.z), emitFx: true });
  }

  requestDemolishCarried(actor) {
    if (!actor || !actor.alive || actor.cls !== 'engineer') return false;
    if (this.match.isClient) {
      if (actor !== this.match.local || !this.hauled.has(actor.id)) return false;
      this.match.sendClient({ type: 'demolishCarried' });
      return true;
    }
    return this.applyDemolishCarried(actor);
  }

  applyDemolishCarried(actor) {
    if (!actor || !actor.alive || actor.cls !== 'engineer') return false;
    const rec = this.hauled.get(actor.id);
    if (!rec) return false;
    this.hauled.delete(actor.id);
    const fwd = 0.9;
    const pos = new THREE.Vector3(
      actor.pos.x - Math.sin(actor.yaw) * fwd,
      actor.pos.y + 0.7,
      actor.pos.z - Math.cos(actor.yaw) * fwd,
    );
    this.destroyHauledRecord(rec, { posOverride: pos });
    this.notifyOwner(actor, `Постройка «${BUILDABLES[rec.type].name}» разобрана.`);
    return true;
  }

  requestPlaceCarried(actor, x, y, z, yaw = 0) {
    if (!actor || !actor.alive || actor.cls !== 'engineer') return false;
    if (this.match.isClient) {
      if (actor !== this.match.local || !this.hauled.has(actor.id)) return false;
      this.match.sendClient({ type: 'placeCarried', x, y, z, yaw });
      return true;
    }
    return this.applyPlaceCarried(actor, { x, y, z, yaw });
  }

  applyPlaceCarried(actor, msg) {
    if (!actor || !actor.alive || actor.cls !== 'engineer' || !msg) return false;
    const rec = this.hauled.get(actor.id);
    if (!rec) return false;
    const x = Number(msg.x), y = Number(msg.y), z = Number(msg.z);
    const yaw = Number.isFinite(Number(msg.yaw)) ? Number(msg.yaw) : actor.yaw;
    if (![x, y, z].every(Number.isFinite)) return false;
    if (Math.hypot(x - actor.pos.x, z - actor.pos.z) > 10.0) return false;
    if (!this.canPlace(actor, rec.type, x, z, y)) return false;
    // Remove the record only after validation succeeded, then restore the
    // building with its saved level/health/progress.
    this.hauled.delete(actor.id);
    const b = this.createBuildingFromHaul(actor, rec, x, y, z, yaw);
    if (!b) {
      this.hauled.set(actor.id, rec);
      return false;
    }
    this.notifyOwner(actor, `Постройка «${BUILDABLES[rec.type].name}» установлена на новом месте.`);
    return true;
  }

  createBuildingFromHaul(owner, rec, x, y, z, yaw = 0) {
    const b = this.createBuilding(owner, rec.type, x, y, z, yaw);
    if (!b) return null;
    const def = BUILDABLES[rec.type];
    b.level = Math.max(1, Math.min(3, Math.round(rec.level || 1)));
    b.maxHp = def.hp[b.level - 1];
    b.hp = Math.max(1, Math.min(b.maxHp, rec.hp || b.maxHp));
    b.built = Math.max(0.001, Math.min(1, rec.built == null ? 1 : rec.built));
    b.yaw = yaw;
    b.turretYaw = 0;
    b.targetId = null;
    b.nextScan = 0; b.nextFire = 0; b.nextHeal = 0; b.nextRocket = 0; b.teleCooldown = 0;
    b.model.setLevel(b.level);
    b.model.root.position.set(x, y, z);
    b.model.root.rotation.y = yaw;
    this.updateModelForBuild(b);
    return b;
  }

  applyDamage(b, amount, attackerInfo = null, opts = {}) {
    if (!b || !this.buildings.has(b.id) || amount <= 0) return;
    b.hp -= amount;
    b.lastHitAt = this.match.time;
    if (b.hp <= 0) {
      this.destroyBuilding(b, attackerInfo, { quiet: false });
    }
  }

  applySap(actor, b) {
    if (!b || b.destroyed || b.sapped) return false;
    if (!actor || actor.cls !== 'spy' || actor.team === b.team || !actor.alive) return false;
    b.sapped = true;
    b.sapperHp = 100;
    b.sapperOwnerId = actor.id;
    b.sapperOwnerName = actor.name;
    b.nextHeal = 0;
    b.targetId = null;
    this.ensureSapperMesh(b);
    this.match.sfx('sapper', { pos: this.match.local?.isLocal ? null : new THREE.Vector3(b.x, b.y + 0.8, b.z), volume: 0.5 });
    return true;
  }

  requestSap(actor, b) {
    if (!actor || !b || actor.cls !== 'spy' || actor.team === b.team || b.sapped || !actor.alive) return false;
    if (this.match.isClient) {
      this.match.sendClient({ type: 'sap', buildingId: b.id });
      return true;
    }
    return this.applySap(actor, b);
  }

  // ---------------------------------------------------------------------------
  // Wrench, repair and upgrades
  // ---------------------------------------------------------------------------

  // Returns the single price for the next upgrade step, or null if the wrench
  // hit must repair instead. Teleporter ends are quoted by the higher end level
  // so a desynchronised pair is brought back together by one purchase.
  getUpgradeInfo(b) {
    if (!b || b.destroyed || b.sapped || b.built < 1 || b.hp < b.maxHp - 0.5 || b.level >= 3) return null;
    const def = BUILDABLES[b.type];
    if (!def) return null;
    const partner = this.telePartner(b);
    if (partner && (partner.sapped || partner.built < 1 || partner.hp < partner.maxHp - 0.5)) return null;
    const baseLevel = partner ? Math.max(b.level, partner.level) : b.level;
    if (baseLevel >= 3) return null;
    const cost = def.upgradeCost[baseLevel];
    if (!(cost > 0)) return null;
    return { cost, nextLevel: baseLevel + 1, partner };
  }

  wrenchAttack(actor, b) {
    if (!actor || !b || !this.buildings.has(b.id)) return false;
    if (actor.cls !== 'engineer' || b.team !== actor.team || !actor.alive) return false;
    if (this.match.isClient) {
      if (actor !== this.match.local) return false;
      let mode = 'repair';
      const info = this.getUpgradeInfo(b);
      if (info && actor.metal >= info.cost) {
        mode = 'upgrade';
        actor.metal -= info.cost;
      }
      this.match.sendClient({ type: 'wrench', buildingId: b.id, mode });
      return true;
    }
    let mode = 'repair';
    const info = this.getUpgradeInfo(b);
    if (info && actor.metal >= info.cost) {
      mode = 'upgrade';
      actor.metal -= info.cost;
    }
    this.applyWrench(b, actor, mode);
    return true;
  }

  applyWrench(b, actor, mode = 'repair') {
    if (!b || !this.buildings.has(b.id)) return;
    if (b.sapped) {
      b.sapperHp -= 50;
      if (b.sapperHp <= 0) {
        b.sapped = false;
        b.sapperHp = 0;
        this.removeSapperMesh(b);
      }
    }
    if (b.built < 1) {
      b.built = Math.min(1, b.built + 0.34);
      this.updateModelForBuild(b);
    }
    // One purchase covers the teleporter pair; a malformed/stale upgrade request
    // falls back to repair instead of granting a free level.
    const upgrade = mode === 'upgrade' && b.built >= 1 ? this.getUpgradeInfo(b) : null;
    if (upgrade) {
      const targets = upgrade.partner ? [b, upgrade.partner] : [b];
      for (const t of targets) {
        const tdef = BUILDABLES[t.type];
        t.level = Math.min(3, Math.max(t.level + 1, upgrade.nextLevel));
        t.maxHp = tdef.hp[t.level - 1];
        t.hp = t.maxHp;
        t.targetId = null;
        t.model?.setLevel(t.level);
        if (t.model) {
          t.model.root.position.set(t.x, t.y, t.z);
          t.model.root.rotation.y = t.yaw;
        }
        this.updateModelForBuild(t);
        this.match.sfx('build', { pos: this.match.local?.isLocal ? null : new THREE.Vector3(t.x, t.y + 0.5, t.z), volume: 0.55, id: t.id });
      }
    } else {
      const heal = 35;
      if (b.hp < b.maxHp) b.hp = Math.min(b.maxHp, b.hp + heal);
    }
    this.updateModelForBuild(b);
  }

  applyClientBuild(actor, msg) {
    if (!actor || !actor.alive || actor.cls !== 'engineer') return;
    if (!BUILDABLES[msg.kind]) return;
    if (Math.hypot(msg.x - actor.pos.x, msg.z - actor.pos.z) > 10) return;
    if (!this.canPlace(actor, msg.kind, msg.x, msg.z, msg.y)) return;
    this.createBuilding(actor, msg.kind, msg.x, msg.y, msg.z, msg.yaw || 0);
  }

  handleClientMessage(msg, actor) {
    if (!this.match.authority || !actor) return;
    if (msg.type === 'build') {
      this.applyClientBuild(actor, msg);
    } else if (msg.type === 'wrench') {
      const b = this.buildings.get(msg.buildingId);
      if (!b || b.team !== actor.team || actor.cls !== 'engineer' || !actor.alive) return;
      if (Math.hypot(b.x - actor.pos.x, b.z - actor.pos.z) > 4.6) return;
      this.applyWrench(b, actor, msg.mode === 'upgrade' ? 'upgrade' : 'repair');
    } else if (msg.type === 'sap') {
      const b = this.buildings.get(msg.buildingId);
      if (!b || actor.cls !== 'spy' || !actor.alive || actor.team === b.team) return;
      if (Math.hypot(b.x - actor.pos.x, b.z - actor.pos.z) > 4.6) return;
      this.applySap(actor, b);
    } else if (msg.type === 'haul') {
      const b = this.buildings.get(msg.buildingId);
      if (!this.applyHaul(actor, b)) this.notifyOwner(actor, 'Не удалось перенести постройку.', 'warn');
    } else if (msg.type === 'demolishCarried') {
      if (!this.applyDemolishCarried(actor)) this.notifyOwner(actor, 'Нечего разбирать.', 'warn');
    } else if (msg.type === 'placeCarried') {
      if (!this.applyPlaceCarried(actor, msg)) this.notifyOwner(actor, 'Здесь нельзя поставить постройку.', 'warn');
    }
  }

  // ---------------------------------------------------------------------------
  // Sapper device and model helpers
  // ---------------------------------------------------------------------------

  ensureSapperMesh(b) {
    if (b.sapMesh) { b.sapMesh.visible = true; return; }
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.2, 0.26), _sapperMat);
    body.position.y = 0.18;
    g.add(body);
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.045, 0.29), new THREE.MeshStandardMaterial({ color: 0x8f3d35, roughness: 0.85, flatShading: true }));
    band.position.y = 0.28;
    g.add(band);
    const light = new THREE.Mesh(new THREE.OctahedronGeometry(0.065, 0), _sapperLightMat);
    light.position.y = 0.36;
    g.add(light);
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.3, 5), _sapperMat);
    ant.position.set(0.08, 0.45, 0.05);
    g.add(ant);
    g.position.set(b.x, b.y + b.model.root.scale.x * 0.75, b.z);
    this.root.add(g);
    b.sapMesh = g;
  }

  removeSapperMesh(b) {
    if (!b.sapMesh) return;
    this.root.remove(b.sapMesh);
    disposeGroup(b.sapMesh);
    b.sapMesh = null;
  }

  updateModelForBuild(b) {
    const scale = 0.68 + 0.32 * Math.min(1, b.built);
    b.model.root.scale.setScalar(scale);
    if (b.model.turret) b.model.turret.rotation.y = b.turretYaw || 0;
    if (b.sapMesh) b.sapMesh.position.set(b.x, b.y + scale * 0.75, b.z);
  }

  // ---------------------------------------------------------------------------
  // Simulation (host) and remote sync
  // ---------------------------------------------------------------------------

  update(dt) {
    if (!this.match.authority) return;
    if (this.match.phase !== 'playing') return;
    for (const b of [...this.buildings.values()]) {
      if (!this.buildings.has(b.id)) continue;
      const def = BUILDABLES[b.type];
      if (b.built < 1) {
        b.built = Math.min(1, b.built + dt / this.buildTime);
        this.updateModelForBuild(b);
      }
      if (b.sapped) {
        b.hp -= dt * 25;
        if (b.hp <= 0) {
          this.destroyBuilding(b, { id: b.sapperOwnerId, name: b.sapperOwnerName, cls: 'spy', team: b.team === 'red' ? 'blue' : 'red' });
          continue;
        }
      }
      if (b.built < 1) continue;
      if (b.type === 'sentry') {
        this.updateSentry(b, dt);
      } else if (b.type === 'dispenser') {
        this.updateDispenser(b, dt);
      } else if (b.type === 'tele_entrance') {
        this.updateTeleporterEntrance(b, dt);
      }
    }
  }

  updateSentry(b, dt) {
    const def = BUILDABLES.sentry;
    const lvl = Math.min(3, b.level) - 1;
    let target = b.targetId ? this.match.getActor(b.targetId) : null;
    if (target && (!target.alive || this.spyHiddenFromSentry(target, b))) target = null;
    if (b.nextScan <= this.match.time) {
      b.nextScan = this.match.time + 0.12;
      target = this.findSentryTarget(b);
      b.targetId = target ? target.id : null;
      if (target) {
        const origin = new THREE.Vector3(b.x, b.y + 0.92, b.z);
        const aim = new THREE.Vector3(target.pos.x, target.pos.y + target.height * 0.58, target.pos.z);
        const dx = aim.x - origin.x, dz = aim.z - origin.z;
        b.turretYaw = Math.atan2(-dx, -dz) - b.yaw;
        b.model.turret.rotation.y = b.turretYaw;
      }
    }
    if (!target) return;
    if (b.model.turret) b.model.turret.rotation.y = b.turretYaw || 0;
    if (b.sapped) return;
    if (this.match.time < b.nextFire) return;
    b.nextFire = this.match.time + def.fireDelay[lvl];
    const origin = new THREE.Vector3(b.x, b.y + 0.92, b.z);
    const aim = new THREE.Vector3(target.pos.x, target.pos.y + target.height * 0.58, target.pos.z);
    const info = {
      id: b.ownerId, name: b.ownerName, cls: 'engineer', team: b.team,
    };
    const dist = origin.distanceTo(aim);
    if (dist <= def.range + 0.6) {
      const hitChance = [0.76, 0.83, 0.9][lvl];
      if (Math.random() < hitChance) {
        this.match.routeDamage(target, def.damage[lvl], { weaponId: 'sentry', weapon: 'Турель', sentry: true }, info);
      }
    }
    // Visual tracer, sent periodically so clients can see the turret firing.
    if (this.match.time - b.fireFxAt > 0.04) {
      b.fireFxAt = this.match.time;
      const spread = new THREE.Vector3(aim.x + (Math.random() - 0.5) * 0.3, aim.y + (Math.random() - 0.5) * 0.3, aim.z + (Math.random() - 0.5) * 0.3);
      this.match.effects.tracer(origin, spread, 0xffc26e, 0.017, 0.055);
      this.match.effects.muzzle(origin, 0xffc26e, 0.07);
      this.match.sfx('minigun', { pos: this.match.local?.isLocal ? null : origin, volume: 0.28, id: 'sentry' + b.id });
      if (this.match.isOnline) {
        this.match.emitFx({
          type: 'shot', weapon: 'minigun', ox: origin.x, oy: origin.y, oz: origin.z,
          ex: spread.x, ey: spread.y, ez: spread.z, hit: false, tracer: true, color: 0xffc26e,
        });
      }
    }
    // A level-3 sentry adds a slow rocket.
    if (b.level >= 3 && this.match.time >= (b.nextRocket || 0)) {
      b.nextRocket = this.match.time + 2.5;
      const owner = this.match.getActor(b.ownerId);
      if (owner) {
        const dir = aim.clone().sub(origin).normalize();
        const p = this.match.spawnProjectile(owner, this.sentryRocketDef, 'rocket', origin.clone().addScaledVector(dir, 0.25), dir);
        if (p) p.ownerId = owner.id;
        this.match.sfx('rocket', { pos: this.match.local?.isLocal ? null : origin, volume: 0.45 });
      }
    }
  }

  spyHiddenFromSentry(spy, b) {
    if (spy.cls !== 'spy') return false;
    const dist = Math.hypot(spy.pos.x - b.x, spy.pos.z - b.z);
    if (spy.cloak && dist > 1.6) return true;
    if (spy.disguise && spy.disguise.team === b.team && dist > 2.4) return true;
    return false;
  }

  findSentryTarget(b) {
    const def = BUILDABLES.sentry;
    const origin = new THREE.Vector3(b.x, b.y + 0.92, b.z);
    let best = null, bestDist = Infinity;
    for (const a of this.match.actorList) {
      if (!a.alive || a.team === b.team) continue;
      if (this.spyHiddenFromSentry(a, b)) continue;
      const center = new THREE.Vector3(a.pos.x, a.pos.y + a.height * 0.58, a.pos.z);
      const d = origin.distanceTo(center);
      if (d > def.range || d > bestDist) continue;
      if (!this.match.hasLineOfSight(origin, center, d)) continue;
      best = a; bestDist = d;
    }
    return best;
  }

  updateDispenser(b, dt) {
    if (b.sapped) return;
    const def = BUILDABLES.dispenser;
    const lvl = Math.min(3, b.level) - 1;
    if (this.match.time < b.nextHeal) return;
    b.nextHeal = this.match.time + 0.5;
    const center = new THREE.Vector3(b.x, b.y + 0.6, b.z);
    const ammo = def.ammoRate[lvl] * 0.5 / 100;
    const metal = def.metalRate[lvl] * 0.5;
    const heal = def.healRate[lvl] * 0.5;
    for (const a of this.match.actorList) {
      if (!a.alive || a.team !== b.team) continue;
      const dx = a.pos.x - b.x, dz = a.pos.z - b.z;
      if (dx * dx + dz * dz > def.range * def.range || Math.abs(a.pos.y - b.y) > 3.5) continue;
      this.match.routeSupply(a, heal, ammo, metal);
      if (a !== this.match.local && Math.random() < 0.4) this.match.effects.healBeamPulse(new THREE.Vector3(a.pos.x, a.pos.y + a.height * 0.6, a.pos.z), 0x9ad4ff);
    }
  }

  updateTeleporterEntrance(b, dt) {
    if (b.sapped || b.teleCooldown > 0) { if (b.teleCooldown > 0) b.teleCooldown -= dt; return; }
    let exit = null;
    for (const other of this.buildings.values()) {
      if (other.type === 'tele_exit' && other.team === b.team && other.ownerId === b.ownerId && other.built >= 1 && !other.sapped) {
        exit = other; break;
      }
    }
    if (!exit) return;
    for (const a of this.match.actorList) {
      if (!a.alive || a.team !== b.team) continue;
      const dx = a.pos.x - b.x, dz = a.pos.z - b.z;
      if (dx * dx + dz * dz > 0.95 * 0.95 || Math.abs(a.pos.y - b.y) > 1.2) continue;
      b.teleCooldown = BUILDABLES.tele_entrance.recharge[Math.min(3, b.level) - 1];
      exit.teleCooldown = b.teleCooldown;
      const tx = exit.x, ty = exit.y, tz = exit.z, yaw = exit.yaw;
      if (a.isRemote) {
        this.match.sendDirect(a.id, { type: 'teleport', x: tx, y: ty, z: tz, yaw });
        a.targetPos.set(tx, ty + 0.05, tz); a.targetYaw = yaw; a.snapNow = true;
      } else {
        this.match.applyTeleportToActor(a, tx, ty, tz, yaw);
      }
      this.match.effects.ring(new THREE.Vector3(b.x, b.y + 0.15, b.z), TEAMS[b.team].color, 1.4, 0.45);
      this.match.sfx('teleport', { pos: this.match.local?.isLocal ? null : new THREE.Vector3(b.x, b.y + 1, b.z), volume: 0.45 });
      break;
    }
  }

  // ---------------------------------------------------------------------------
  // Serialization for online play
  // ---------------------------------------------------------------------------

  serializeWorld() {
    const arr = [];
    for (const b of this.buildings.values()) {
      arr.push({
        id: b.id, ownerId: b.ownerId, ownerName: b.ownerName, team: b.team, type: b.type,
        level: b.level, x: Math.round(b.x * 100) / 100, y: Math.round(b.y * 100) / 100, z: Math.round(b.z * 100) / 100,
        yaw: Math.round(b.yaw * 1000) / 1000, hp: Math.round(b.hp), maxHp: b.maxHp,
        built: Math.round(b.built * 100) / 100, sapped: b.sapped ? 1 : 0,
        ty: Math.round((b.turretYaw || 0) * 1000) / 1000,
      });
    }
    return arr;
  }

  serializeHauled() {
    const arr = [];
    for (const h of this.hauled.values()) {
      arr.push({
        ownerId: h.ownerId, type: h.type, team: h.team, level: h.level,
        hp: Math.round(h.hp), maxHp: h.maxHp, built: Math.round(h.built * 100) / 100,
      });
    }
    return arr;
  }

  // Clients mirror which humans are currently carrying a building so the HUD
  // and placement ghost work the same way as on the host.
  applyWorldHauled(arr) {
    if (!this.match.isClient) return;
    const next = new Map();
    for (const h of arr || []) {
      if (!h || !h.ownerId || !BUILDABLES[h.type]) continue;
      next.set(h.ownerId, {
        ownerId: h.ownerId, type: h.type, team: h.team || '', level: h.level || 1,
        hp: h.hp ?? 1, maxHp: h.maxHp ?? 1, built: h.built ?? 1, yaw: 0,
      });
    }
    this.hauled = next;
  }

  applyWorld(arr) {
    if (!this.match.isClient) return;
    const seen = new Set();
    for (const s of arr) {
      seen.add(s.id);
      let b = this.buildings.get(s.id);
      if (!b) {
        b = {
          id: s.id, ownerId: s.ownerId, ownerName: s.ownerName, team: s.team, type: s.type,
          x: s.x, y: s.y, z: s.z, yaw: s.yaw, level: s.level, maxHp: s.maxHp, hp: s.hp,
          built: s.built, sapped: !!s.sapped, targetYaw: s.ty || 0, turretYaw: s.ty || 0,
          model: new BuildingModel(s.type, s.team, s.level), sapMesh: null, destroyed: false,
        };
        b.model.root.position.set(b.x, b.y, b.z);
        b.model.root.rotation.y = b.yaw;
        this.root.add(b.model.root);
        this.buildings.set(b.id, b);
        this.updateModelForBuild(b);
        this.match.sfx('build', { pos: new THREE.Vector3(b.x, b.y + 0.5, b.z), volume: 0.3 });
      } else {
        if (b.level !== s.level || b.model.type !== s.type) {
          b.level = s.level;
          b.model.setLevel(s.level);
          b.model.root.position.set(b.x, b.y, b.z);
          b.model.root.rotation.y = b.yaw;
        }
        Object.assign(b, {
          ownerId: s.ownerId, ownerName: s.ownerName, team: s.team, x: s.x, y: s.y, z: s.z, yaw: s.yaw,
          maxHp: s.maxHp, hp: s.hp, built: s.built, turretYaw: s.ty || 0,
        });
        b.model.root.position.set(b.x, b.y, b.z);
        b.model.root.rotation.y = b.yaw;
        b.sapped = !!s.sapped;
        if (b.sapped && !b.sapMesh) this.ensureSapperMesh(b);
        if (!b.sapped && b.sapMesh) this.removeSapperMesh(b);
        this.updateModelForBuild(b);
      }
      if (b.model.turret) b.model.turret.rotation.y = s.ty || 0;
      if (b.sapped && !b.sapMesh) this.ensureSapperMesh(b);
      if (b.sapMesh) b.sapMesh.position.set(b.x, b.y + b.model.root.scale.x * 0.75, b.z);
    }
    for (const b of [...this.buildings.values()]) {
      if (!seen.has(b.id)) {
        this.root.remove(b.model.root);
        disposeGroup(b.model.root);
        if (b.sapMesh) { this.root.remove(b.sapMesh); disposeGroup(b.sapMesh); }
        this.buildings.delete(b.id);
      }
    }
  }

  dispose() {
    for (const b of this.buildings.values()) {
      this.root.remove(b.model.root);
      disposeGroup(b.model.root);
      if (b.sapMesh) { this.root.remove(b.sapMesh); disposeGroup(b.sapMesh); }
    }
    this.buildings.clear();
    this.hauled.clear();
    this.match.group.remove(this.root);
    this.root.clear();
  }
}
