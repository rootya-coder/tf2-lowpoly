// Shared combat actor for the local player, bots and network proxies.

import * as THREE from 'three';
import { CLASSES, WEAPONS, TEAMS } from './config.js';
import { CharacterModel } from './characters.js';

export const HEIGHT_STAND = 1.8;
export const HEIGHT_CROUCH = 1.2;
export const EYE_STAND = 1.62;
export const EYE_CROUCH = 1.02;
export const ACTOR_RADIUS = 0.38;
export const GRAVITY = 18.0;

export function classHeightMult(cls) {
  return cls === 'heavy' ? 1.06 : cls === 'scout' ? 0.96 : 1.0;
}

export class Actor {
  constructor(match, opts) {
    this.match = match;
    this.id = opts.id;
    this.name = opts.name || 'Боец';
    this.team = opts.team;
    this.cls = opts.cls;
    this.isLocal = !!opts.isLocal;
    this.isBot = !!opts.isBot;
    this.isRemote = !!opts.isRemote;

    this.pos = new THREE.Vector3(opts.x || 0, opts.y || 0, opts.z || 0);
    this.vel = new THREE.Vector3();
    this.yaw = opts.yaw || 0;
    this.pitch = 0;
    this.targetPos = this.pos.clone();
    this.targetYaw = this.yaw;
    this.targetPitch = 0;
    this.targetAlive = false;

    this.alive = false;
    this.hp = 100;
    this.maxHp = CLASSES[this.cls].hp;
    this.crouch = false;
    this.inWater = false;
    this.bobPhase = 0;

    this.weaponIndex = 0;
    this.ammo = {};
    this.nextFire = 0;
    this.nextWeaponAt = 0;
    this.reloadLeft = 0;
    this.reloadWeapon = null;
    this.spin = 0;
    this.zoom = false;
    this.sniperCharge = 0;
    this.uberCharge = 0;
    this.uberTimer = 0;
    this.healTargetId = null;
    this.afterburnTime = 0;
    this.afterburnDps = 0;
    this.afterburnOwner = null;
    this.cloak = false;
    this.cloakMeter = 100;
    this.disguise = null;
    this.metal = 200;
    this.spyMenuOpen = false;
    this.buildMenuOpen = false;
    this.buildSelection = 0;
    this.pendingClass = this.cls;
    this.stats = {
      kills: 0, deaths: 0, captures: 0,
      shots: 0, hits: 0, damage: 0, healing: 0,
      dominations: 0, revenges: 0, streak: 0, bestStreak: 0,
    };
    this.lastHealTime = -99;
    this.lastDamageTime = -99;
    this.lastAttacker = null;
    this.respawnAt = 0;
    this.deathYaw = this.yaw;
    this.deathPos = this.pos.clone();
    this.turretYaw = this.yaw;
    this.stepTimer = 0;
    this.wasMoving = false;
    this.walkSpeed = 0;

    // AI
    this.bot = null;
    this.ctrlFire = false;
    this.ctrlAlt = false;
    this.wishX = 0;
    this.wishZ = 0;
    this.wantJump = false;
    this.botMoveSpeed = 1;

    // vehicle for scout double jump
    this.jumpsUsed = 0;
    this.groundTime = 0;

    this.character = new CharacterModel(this.cls, this.team);
    this.character.root.visible = false;
    match.group.add(this.character.root);
    this.refreshCharacter();
  }

  get classDef() {
    return CLASSES[this.cls];
  }

  get heightMult() {
    return classHeightMult(this.cls);
  }

  get height() {
    return (this.crouch ? HEIGHT_CROUCH : HEIGHT_STAND) * this.heightMult;
  }

  get eyeHeight() {
    return (this.crouch ? EYE_CROUCH : EYE_STAND) * this.heightMult;
  }

  get eyePos() {
    return new THREE.Vector3(this.pos.x, this.pos.y + this.eyeHeight, this.pos.z);
  }

  get score() {
    return this.stats.kills + this.stats.captures * 3 + (this.stats.dominations || 0) + (this.stats.revenges || 0);
  }

  get currentWeaponId() {
    return this.classDef.weapons[this.weaponIndex] || this.classDef.weapons[0];
  }

  get currentWeapon() {
    return WEAPONS[this.currentWeaponId];
  }

  resetAmmo() {
    this.ammo = {};
    for (const wid of this.classDef.weapons) {
      const def = WEAPONS[wid];
      if (!def) continue;
      if (def.type === 'minigun' || def.type === 'flame') {
        this.ammo[wid] = { clip: def.maxAmmo || 200, reserve: 0, infiniteReserve: false };
      } else if (def.type === 'beam' || def.type === 'melee' || def.type === 'sapper') {
        this.ammo[wid] = { clip: 0, reserve: 0, infiniteReserve: true };
      } else {
        this.ammo[wid] = { clip: def.mag || 0, reserve: def.reserve || 0, infiniteReserve: false };
      }
    }
  }

  resetForSpawn(isRespawn = false) {
    const def = CLASSES[this.cls];
    this.maxHp = def.hp;
    this.hp = def.hp;
    this.alive = true;
    this.crouch = false;
    this.vel.set(0, 0, 0);
    this.weaponIndex = 0;
    this.nextFire = 0;
    this.nextWeaponAt = 0;
    this.reloadLeft = 0;
    this.reloadWeapon = null;
    this.spin = 0;
    this.zoom = false;
    this.sniperCharge = 0;
    this.healTargetId = null;
    this.afterburnTime = 0;
    this.afterburnDps = 0;
    this.afterburnOwner = null;
    this.cloak = false;
    this.cloakMeter = 100;
    this.disguise = null;
    this.metal = 200;
    this.spyMenuOpen = false;
    this.buildMenuOpen = false;
    this.buildSelection = 0;
    this.pendingClass = this.cls;
    this.lastHealTime = -99;
    this.lastDamageTime = -99;
    this.jumpsUsed = 0;
    this.inWater = false;
    this.wasMoving = false;
    this.stepTimer = 0;
    this.walkSpeed = 0;
    if (!isRespawn) {
      // Keep long-term stats across respawns, this flag is only for future use.
    }
    this.uberCharge = 0;
    this.uberTimer = 0;
    this.targetAlive = true;
    this.resetAmmo();
    this.character.root.visible = true;
    this.character.dead = false;
    this.character.setWeapon(this.currentWeaponId);
    this.syncCharacterTransform();
  }

  setClass(cls) {
    this.cls = cls;
    this.weaponIndex = 0;
    this.weaponIndex = Math.min(this.weaponIndex, CLASSES[cls].weapons.length - 1);
    this.maxHp = CLASSES[cls].hp;
    this.hp = this.alive ? Math.min(this.hp, this.maxHp) : this.maxHp;
    this.character.setAppearance(cls, this.team);
    this.character.setWeapon(CLASSES[cls].weapons[0]);
    this.refreshCharacter();
    this.resetAmmo();
  }

  setTeam(team) {
    this.team = team;
  }

  refreshCharacter() {
    // Team/class may have changed via disguise, proxy sync, etc.
    this.character.setAppearance(this.appearanceClass || this.cls, this.appearanceTeam || this.team);
    this.character.setWeapon(this.currentWeaponId);
    this.syncCharacterTransform();
  }

  syncCharacterTransform() {
    const root = this.character.root;
    root.position.copy(this.pos);
    root.rotation.y = this.yaw;
  }

  /**
   * Apply the network/UI appearance choice for this actor from the viewpoint of
   * `viewerTeam`. Enemy teams see a disguised spy as their own class; cloaked
   * enemies are hidden by the caller with actor.character.root.visible.
   */
  updateAppearanceFor(viewerTeam) {
    let cls = this.cls;
    let team = this.team;
    if (this.cls === 'spy' && this.disguise && !this.carryingFlag && viewerTeam !== this.team && this.disguise.team === viewerTeam) {
      cls = this.disguise.cls;
      team = this.disguise.team;
    }
    this.appearanceClass = cls;
    this.appearanceTeam = team;
    if (this.character.lastClass !== cls || this.character.lastTeam !== team) {
      this.character.setAppearance(cls, team);
      this.character.setWeapon(this.currentWeaponId);
    }
  }

  dispose() {
    this.match.group.remove(this.character.root);
    this.character.dispose();
  }
}

// ---------------------------------------------------------------------------
// Ray helpers (plain math, no Three.js object churn)
// ---------------------------------------------------------------------------

export function raySphere(ox, oy, oz, dx, dy, dz, cx, cy, cz, r, maxT) {
  const ocx = ox - cx, ocy = oy - cy, ocz = oz - cz;
  const b = ocx * dx + ocy * dy + ocz * dz;
  const c = ocx * ocx + ocy * ocy + ocz * ocz - r * r;
  const h = b * b - c;
  if (h < 0) return null;
  const t = -b - Math.sqrt(h);
  if (t >= 0 && t < maxT) return t;
  return null;
}

export function rayCapsule(ox, oy, oz, dx, dy, dz, ax, ay, az, bx, by, bz, r, maxT) {
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const oax = ox - ax, oay = oy - ay, oaz = oz - az;
  const baba = bax * bax + bay * bay + baz * baz;
  const bard = bax * dx + bay * dy + baz * dz;
  const baoa = bax * oax + bay * oay + baz * oaz;
  const rdoa = dx * oax + dy * oay + dz * oaz;
  const oaoa = oax * oax + oay * oay + oaz * oaz;
  const a = baba - bard * bard;
  const b = baba * rdoa - baoa * bard;
  const c = baba * oaoa - baoa * baoa - r * r * baba;
  let h = b * b - a * c;
  if (h >= 0) {
    if (Math.abs(a) < 1e-9) {
      const t = c / b; // degenerate ray parallel to capsule axis
      if (t >= 0 && t < maxT) return t;
      return null;
    }
    const t = (-b - Math.sqrt(h)) / a;
    const y = baoa + t * bard;
    if (y > 0 && y < baba) {
      if (t >= 0 && t < maxT) return t;
    } else {
      const [ocx, ocy, ocz] = y <= 0 ? [oax, oay, oaz] : [ox - bx, oy - by, oz - bz];
      const b2 = dx * ocx + dy * ocy + dz * ocz;
      const c2 = ocx * ocx + ocy * ocy + ocz * ocz - r * r;
      h = b2 * b2 - c2;
      if (h > 0) {
        const t2 = -b2 - Math.sqrt(h);
        if (t2 >= 0 && t2 < maxT) return t2;
      }
    }
  }
  return null;
}

export function rayCylinder(ox, oy, oz, dx, dy, dz, cx, cz, baseY, radius, height, maxT) {
  // Infinite-ish vertical cylinder test, bounded by baseY..baseY+height. Good for sentries/poles.
  const a = dx * dx + dz * dz;
  if (a < 1e-8) return null;
  const fx = ox - cx, fz = oz - cz;
  const b = 2 * (fx * dx + fz * dz);
  const c = fx * fx + fz * fz - radius * radius;
  const h = b * b - 4 * a * c;
  if (h < 0) return null;
  const t = (-b - Math.sqrt(h)) / (2 * a);
  if (t < 0 || t >= maxT) return null;
  const y = oy + dy * t;
  if (y >= baseY && y <= baseY + height) return t;
  const t2 = (-b + Math.sqrt(h)) / (2 * a);
  if (t2 >= 0 && t2 < maxT) {
    const y2 = oy + dy * t2;
    if (y2 >= baseY && y2 <= baseY + height) return t2;
  }
  return null;
}
