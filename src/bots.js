// Lightweight class-aware bot AI. Bots use the same movement, weapons and nav
// graph as the player; there is no hidden aim-assist other than a small, honest
// aim jitter and reaction delay.

import * as THREE from 'three';
import { BUILDABLES, CLASSES, CLASS_ORDER, TEAMS, WEAPONS } from './config.js';
import { classHeightMult } from './actors.js';

const SENSE = { scout: 30, soldier: 38, pyro: 19, demoman: 36, heavy: 31, engineer: 22, medic: 25, sniper: 85, spy: 24 };
const PREF_RANGE = { scout: 22, soldier: 32, pyro: 6.5, demoman: 30, heavy: 27, engineer: 17, medic: 20, sniper: 70, spy: 24 };
const FIRE_RANGE = { scout: 28, soldier: 37, pyro: 6.8, demoman: 33, heavy: 30, engineer: 18, medic: 24, sniper: 70, spy: 24 };

function opposite(team) {
  return team === 'red' ? 'blue' : 'red';
}

function prefix(team) {
  return team === 'red' ? 'r' : 'b';
}

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

function weaponHasAmmo(def, st) {
  if (!def || !st) return false;
  if (def.type === 'beam' || def.type === 'melee' || def.type === 'sapper') return true;
  if (def.type === 'minigun' || def.type === 'flame') return st.clip > 0;
  return (st.clip || 0) + (st.reserve || 0) > 0;
}

export class BotController {
  constructor(match, actor) {
    this.match = match;
    this.actor = actor;
    this.role = (actor.cls === 'engineer' || actor.cls === 'sniper') ? 'defend' : actor.cls === 'medic' ? 'heal' : 'attack';
    this.sense = SENSE[actor.cls] || 30;
    this.fireRange = FIRE_RANGE[actor.cls] || 25;
    this.rolePrefix = prefix(actor.team);
    this.enemyPrefix = prefix(opposite(actor.team));
    this.offenseNode = `${this.enemyPrefix}_flag`;
    this.spawnNode = `${this.rolePrefix}_spawn`;
    this.homeNode = `${this.rolePrefix}_flag`;
    this.hash = hashStr(actor.id);
    this.retriever = this.hash % 2 === 0;
    this.goalId = null;
    this.path = null;
    this.pathIndex = 0;
    this.atGoal = false;
    this.atPost = false;
    this.target = null;
    this.targetVisible = false;
    this.healTarget = null;
    this.aimedThisFrame = false;
    this.lastPos = actor.pos.clone();
    this.lastStuckPos = actor.pos.clone();
    this.stuckCount = 0;
    this.stuckCheckAt = 0;
    this.nextScan = 0;
    this.nextThink = 0;
    this.nextEngAction = 0;
    this.nextBuildTry = 0;
    this.nextUpgradeTry = 0;
    this.nextUberAt = 0;
    this.nextZoomAt = 0;
    this.nextWeaponCheck = 0;
    this.nextDisguiseAt = 0;
    this.nextJumpAt = 0;
    this.nextStuckJumpAt = 0;
    this.lastAttackAt = -99;
    this.targetSeenAt = 0;
    this.spyTunnel = false;
    this.rampTopNodeId = `${this.rolePrefix}_ramp_top_l`;
    this.kothMode = match.gameMode === 'koth';
    if (this.kothMode) {
      const nodes = match.level.kothPointNodes?.length ? match.level.kothPointNodes : ['koth_point'];
      this.offenseNode = nodes[this.hash % nodes.length];
      this.homeNode = nodes[0];
    }
    this.aimJitterYaw = 0;
    this.aimJitterPitch = 0;
    this.jitterAt = 0;
    this.engineerNodes = { sentry: this.spawnNode, dispenser: this.spawnNode };
    this.sniperNode = `${this.rolePrefix}_battle_deck_${this.hash % 2 ? 'l' : 'r'}`;
    this.needRepath = false;
    this.sniperMode = 'smg';
    this.wasDead = true;
    this.lastWorldNode = null;
  }

  onSpawn() {
    const a = this.actor;
    const nav = this.match.level.nav;
    this.target = null;
    this.healTarget = null;
    this.path = null;
    this.pathIndex = 0;
    this.goalId = null;
    this.atGoal = false;
    this.atPost = false;
    this.lastPos.copy(a.pos);
    this.lastStuckPos.copy(a.pos);
    this.stuckCount = 0;
    this.nextScan = 0;
    this.nextThink = 0;
    this.nextEngAction = this.match.time + 0.5;
    this.nextBuildTry = this.match.time + 0.5;
    this.nextUpgradeTry = this.match.time + 1.5;
    this.nextUberAt = this.match.time + 1;
    this.nextZoomAt = 0;
    this.nextWeaponCheck = 0;
    this.nextDisguiseAt = 0;
    this.nextJumpAt = this.match.time + 1.2;
    this.lastAttackAt = -99;
    this.targetSeenAt = 0;
    this.spyTunnel = false;
    this.rampTopNodeId = `${this.rolePrefix}_ramp_top_l`;
    this.aimJitterYaw = 0;
    this.aimJitterPitch = 0;
    this.jitterAt = 0;
    this.sniperMode = 'smg';
    // Stand in the intel basement; it is within build range of both defensive
    // engineering spots and has a proper basement-level nav node.
    this.engineerNodes = {
      sentry: `${this.rolePrefix}_court_mid`,
      dispenser: `${this.rolePrefix}_court_mid`,
    };
    if (a.cls === 'spy') {
      this.tryDisguise();
    }
  }

  onDeath() {
    this.target = null;
    this.path = null;
    this.atGoal = false;
    this.atPost = false;
    this.actor.ctrlFire = false;
    this.actor.wishX = 0;
    this.actor.wishZ = 0;
  }

  update(dt) {
    const a = this.actor;
    const m = this.match;
    const now = m.time;
    a.ctrlFire = false;
    if (!a.alive) return;

    // Teleporter / large displacement: the old path is meaningless.
    if (this.lastPos.distanceToSquared(a.pos) > 9) {
      this.path = null;
      this.goalId = null;
      this.atGoal = false;
      this.atPost = false;
      this.needRepath = true;
    }
    this.lastPos.copy(a.pos);
    this.aimedThisFrame = false;

    if (a.cls === 'engineer') a.metal = Math.min(200, a.metal + dt * 7.5);
    if (now >= this.nextScan) {
      this.nextScan = now + 0.28 + this.hash % 7 * 0.01;
      this.scanForTarget(now);
      this.rollJitter(now);
    }
    if (now >= this.nextThink) {
      this.nextThink = now + 0.34;
      this.think(now);
    }

    let stop = false;
    if (a.cls === 'medic') stop = this.updateMedic(dt, now);
    else if (a.cls === 'spy') this.updateSpy(dt, now);
    else if (a.cls === 'sniper') this.updateSniper(dt, now);
    else {
      this.manageFightingWeapon(now);
      this.updateStandard(dt, now);
    }
    if (a.cls === 'engineer') this.updateEngineer(dt, now);

    // A human needs a moment to react to a new target. Bots do too.
    if (a.ctrlFire && this.target && now - this.targetSeenAt < 0.26) a.ctrlFire = false;

    if (stop) {
      a.wishX = 0; a.wishZ = 0;
    } else {
      this.followPath(dt, now);
    }

    // Look in the direction of travel when not aiming at a target.
    if (!this.aimedThisFrame) {
      if (Math.abs(a.wishX) + Math.abs(a.wishZ) > 0.01) {
        const targetYaw = Math.atan2(-a.wishX, -a.wishZ);
        const d = Math.atan2(Math.sin(targetYaw - a.yaw), Math.cos(targetYaw - a.yaw));
        a.yaw += d * Math.min(1, dt * 10);
      }
      a.pitch *= Math.max(0, 1 - dt * 5);
    }

    // Scout hop, mostly for character and to make them slightly harder to hit.
    if (a.cls === 'scout' && a.onGround && now >= this.nextJumpAt && this.target && a.wishX * a.wishX + a.wishZ * a.wishZ > 0.1) {
      a.wantJump = true;
      this.nextJumpAt = now + 1.8 + Math.random() * 2.2;
    }
  }

  // ---------------------------------------------------------------------------
  // Perception and aiming
  // ---------------------------------------------------------------------------

  rollJitter(now) {
    const j = this.actor.cls === 'sniper' ? 0.013 : this.actor.cls === 'heavy' ? 0.06 : this.actor.cls === 'medic' ? 0.022 : 0.048;
    this.aimJitterYaw = (Math.random() * 2 - 1) * j;
    this.aimJitterPitch = (Math.random() * 2 - 1) * j * 0.75;
    this.jitterAt = now;
  }

  eyeVec() {
    const p = this.actor.pos;
    return new THREE.Vector3(p.x, p.y + this.actor.eyeHeight, p.z);
  }

  centerVec(actor) {
    return new THREE.Vector3(actor.pos.x, actor.pos.y + actor.height * 0.58, actor.pos.z);
  }

  canSeeEnemy(enemy) {
    if (!enemy.alive || enemy.team === this.actor.team) return false;
    const eye = this.eyeVec();
    const c = this.centerVec(enemy);
    const d = eye.distanceTo(c);
    if (d > this.sense) return false;
    const carryingFlag = !!enemy.carryingFlag;
    if (!carryingFlag) {
      if (enemy.cloak && d > 1.7) return false;
      if (enemy.cls === 'spy' && enemy.disguise && d > 2.6) return false;
    }
    return this.match.hasLineOfSight(eye, c, d);
  }

  scanForTarget(now) {
    const a = this.actor;
    let best = null, bestScore = Infinity;
    for (const enemy of this.match.actorList) {
      if (!this.canSeeEnemy(enemy)) continue;
      const dx = enemy.pos.x - a.pos.x, dz = enemy.pos.z - a.pos.z;
      const d = Math.hypot(dx, dz, enemy.pos.y - a.pos.y);
      let score = d;
      if (enemy.carryingFlag) score -= 7;
      if (a.cls === 'sniper' && d < 14) score += 6;
      if (score < bestScore) { bestScore = score; best = enemy; }
    }
    if (best !== this.target) this.targetSeenAt = now;
    this.target = best;
    this.targetVisible = !!best;
    if (a.cls === 'medic') this.selectHealTarget(now);
  }

  selectHealTarget(now) {
    const a = this.actor;
    let best = null, bestScore = Infinity;
    for (const ally of this.match.actorList) {
      if (ally === a || ally.team !== a.team || !ally.alive) continue;
      const d = a.pos.distanceTo(ally.pos);
      if (d > 34) continue;
      const hpRatio = ally.hp / (ally.maxHp * 1.5);
      let score = hpRatio * 2 + d * 0.012;
      if (ally.cls === 'medic') score += 0.45;
      if (ally.cls === 'heavy') score -= 0.2;
      if (ally.cls === 'soldier' || ally.cls === 'demoman') score -= 0.08;
      if (ally.isLocal) score -= 0.12;
      if (score < bestScore) { bestScore = score; best = ally; }
    }
    // Keep the current target for a moment unless it died; avoids beam flicker.
    if (this.healTarget && (!this.healTarget.alive || this.healTarget === a)) this.healTarget = null;
    if (best && (!this.healTarget || best.hp / best.maxHp < this.healTarget.hp / this.healTarget.maxHp - 0.15)) this.healTarget = best;
    if (!this.healTarget) this.healTarget = best;
  }

  aimAtPoint(point, extraLead = 0) {
    const a = this.actor;
    const ex = a.pos.x, ey = a.pos.y + a.eyeHeight, ez = a.pos.z;
    const dx = point.x - ex, dz = point.z - ez, dy = point.y - ey;
    const horiz = Math.hypot(dx, dz);
    let pointY = point.y;
    const def = a.currentWeapon;
    const target = this.target;
    // Projectile lead against moving targets. Human proxies get a little less
    // lead because their velocity is interpolated.
    if ((def.type === 'projectile' || def.type === 'sniper') && target && target.vel) {
      const travel = def.type === 'projectile' ? horiz / (def.speed || 26) : 0;
      const lead = travel * 0.65;
      point.x += target.vel.x * lead;
      point.z += target.vel.z * lead;
    }
    const tx = point.x - ex, tz = point.z - ez;
    let yaw = Math.atan2(-tx, -tz);
    let pitch = Math.atan2(pointY - ey, Math.hypot(tx, tz));
    if (def.type === 'projectile' && def.projectile === 'grenade') {
      const v = def.speed || 26;
      const g = def.gravity || 14;
      const x = Math.hypot(tx, tz);
      const y = pointY - ey;
      const disc = v ** 4 - g * (g * x * x + 2 * y * v * v);
      if (disc >= 0 && x > 0.2) {
        const ang = Math.atan((v * v - Math.sqrt(disc)) / (g * x));
        pitch = ang;
      }
    }
    a.yaw = yaw + this.aimJitterYaw;
    a.pitch = clamp(pitch + this.aimJitterPitch, -1.35, 1.35);
  }

  aimAtActor(actor, head = false) {
    const p = new THREE.Vector3(actor.pos.x, actor.pos.y + actor.height * 0.58, actor.pos.z);
    if (head) {
      const mult = classHeightMult(actor.cls);
      p.y = actor.pos.y + actor.height - 0.17 * mult;
    }
    this.aimAtPoint(p);
    this.aimedThisFrame = true;
  }

  // ---------------------------------------------------------------------------
  // Decisions and navigation
  // ---------------------------------------------------------------------------

  think(now) {
    const a = this.actor;
    if (a.cls === 'medic') this.selectHealTarget(now);
    this.chooseGoal(now);
  }

  chooseGoal(now) {
    const m = this.match;
    const a = this.actor;
    const nav = m.level.nav;
    let desired = null;

    // A player-issued team order overrides normal role goals. Bot AI still
    // fights, heals and builds, but its movement destination follows the order.
    const order = typeof m.getBotOrder === 'function' ? m.getBotOrder(a.team) : null;
    if (order) {
      if (order.type === 'attack') {
        desired = this.offenseNode;
      } else if (order.type === 'defend') {
        desired = this.homeNode;
      } else if (order.type === 'follow') {
        const leader = m.getActor(order.issuerId);
        if (leader) {
          const node = nav.nearest(leader.pos.x, leader.pos.y, leader.pos.z);
          desired = node?.id || null;
        }
      }
      if (desired) {
        if (desired !== this.goalId || this.needRepath) this.setPath(desired);
        return;
      }
    }

    if (a.cls === 'engineer') {
      const owned = [...m.buildingSystem.buildings.values()].filter((b) => b.ownerId === a.id);
      const hasSentry = owned.some((b) => b.type === 'sentry');
      const hasDispenser = owned.some((b) => b.type === 'dispenser');
      if (!hasSentry) desired = this.engineerNodes.sentry;
      else if (!hasDispenser) desired = this.engineerNodes.dispenser;
      else desired = this.engineerNodes.sentry;
    } else if (a.cls === 'sniper') {
      desired = this.sniperNode;
    } else if (a.cls === 'medic') {
      if (this.healTarget && this.healTarget.alive) {
        const n = nav.nearest(this.healTarget.pos.x, this.healTarget.pos.y, this.healTarget.pos.z);
        desired = n.id;
      } else desired = `${this.rolePrefix}_court_back`;
    } else if (a.cls === 'spy' && !a.carryingFlag && !this.spyTunnel) {
      const node = nav.nodes.get(this.rampTopNodeId);
      if (node) {
        const dx = node.x - a.pos.x, dz = node.z - a.pos.z;
        if (dx * dx + dz * dz < 1.4 * 1.4 && Math.abs(node.y - a.pos.y) < 1.3) this.spyTunnel = true;
      }
      desired = this.spyTunnel ? null : this.rampTopNodeId;
    } else if (m.gameMode === 'koth') {
      desired = this.offenseNode;
    } else if (a.carryingFlag) {
      desired = this.homeNode;
    } else {
      const ownFlag = m.flags[a.team];
      if (this.retriever && ownFlag && ownFlag.state !== 'home') {
        if (ownFlag.state === 'carried') {
          const carrier = m.getActor(ownFlag.carrierId);
          if (carrier) desired = nav.nearest(carrier.pos.x, carrier.pos.y, carrier.pos.z).id;
        } else if (ownFlag.state === 'dropped') {
          desired = nav.nearest(ownFlag.pos.x, ownFlag.pos.y, ownFlag.pos.z).id;
        }
      }
      if (!desired) desired = this.offenseNode;
    }
    if (!desired) return;
    if (desired !== this.goalId || this.needRepath) {
      this.setPath(desired);
    }
  }

  setPath(goalId) {
    const a = this.actor;
    const nav = this.match.level.nav;
    const start = nav.nearest(a.pos.x, a.pos.y, a.pos.z);
    this.goalId = goalId;
    this.needRepath = false;
    this.path = nav.findPath(start.id, goalId);
    this.pathIndex = this.path && this.path.length > 1 ? 1 : 0;
    this.atGoal = !this.path || this.path.length <= 1;
    if (a.cls === 'sniper') this.atPost = false;
  }

  followPath(dt, now) {
    const a = this.actor;
    if (!this.path || !this.path.length) {
      a.wishX = 0; a.wishZ = 0;
      return;
    }
    const nav = this.path;
    while (this.pathIndex < nav.length - 1) {
      const n = nav[this.pathIndex];
      const dx = n.x - a.pos.x, dz = n.z - a.pos.z;
      if (dx * dx + dz * dz < 0.62 * 0.62 && Math.abs(n.y - a.pos.y) < 1.45) {
        this.pathIndex++;
      } else break;
    }
    const node = nav[this.pathIndex];
    if (!node) { a.wishX = 0; a.wishZ = 0; return; }
    if (this.pathIndex >= nav.length - 1) {
      const dx = node.x - a.pos.x, dz = node.z - a.pos.z;
      if (dx * dx + dz * dz < 0.48 * 0.48) {
        this.atGoal = true;
        a.wishX = 0; a.wishZ = 0;
        if (a.cls === 'sniper') this.atPost = true;
        return;
      }
    }
    this.atGoal = false;
    const dx = node.x - a.pos.x, dz = node.z - a.pos.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.001) { a.wishX = 0; a.wishZ = 0; return; }
    a.wishX = dx / len;
    a.wishZ = dz / len;

    // Stuck detection. If a bot hasn't moved while pushing toward its next
    // waypoint, try a jump and recalculate the route.
    if (now >= this.stuckCheckAt) {
      this.stuckCheckAt = now + 0.55;
      const moved = this.lastStuckPos.distanceTo(a.pos);
      if (moved < 0.2) {
        this.stuckCount++;
        if (this.stuckCount >= 2) {
          this.needRepath = true;
          if (a.onGround && now >= this.nextStuckJumpAt) {
            a.wantJump = true;
            this.nextStuckJumpAt = now + 0.9;
          }
        }
      } else {
        this.stuckCount = 0;
      }
      this.lastStuckPos.copy(a.pos);
    }
  }

  // ---------------------------------------------------------------------------
  // Weapon helpers and standard classes
  // ---------------------------------------------------------------------------

  trySelect(index, now) {
    const a = this.actor;
    if (index < 0 || index >= a.classDef.weapons.length) return false;
    if (a.weaponIndex === index) return true;
    if (now < (a.nextWeaponAt || 0)) return false;
    this.match.selectWeapon(a, index);
    return true;
  }

  manageFightingWeapon(now) {
    const a = this.actor;
    if (now < this.nextWeaponCheck) return;
    this.nextWeaponCheck = now + 0.5;
    const weapons = a.classDef.weapons;
    let desired = 0;
    for (let i = 0; i < weapons.length; i++) {
      if (weaponHasAmmo(WEAPONS[weapons[i]], a.ammo[weapons[i]])) { desired = i; break; }
    }
    if (desired !== a.weaponIndex) this.trySelect(desired, now);
  }

  updateStandard(dt, now) {
    const a = this.actor;
    const target = this.target;
    if (!target) return;
    this.aimAtActor(target, a.cls === 'sniper');
    const dist = Math.hypot(target.pos.x - a.pos.x, target.pos.z - a.pos.z);
    const def = a.currentWeapon;
    let range = def.type === 'flame' ? def.range : def.type === 'melee' ? def.range : Math.min(def.range || 40, this.fireRange + 8);
    if (def.type === 'minigun') range = this.fireRange + 3;
    if (dist <= range && this.canSeeEnemy(target)) {
      if (!(a.cls === 'soldier' || a.cls === 'demoman') || dist > 2.4) a.ctrlFire = true;
    }
  }

  updateEngineer(dt, now) {
    const a = this.actor;
    const m = this.match;
    const bs = m.buildingSystem;
    const target = this.target;
    this.manageFightingWeapon(now);
    if (target && this.canSeeEnemy(target)) {
      const def = a.currentWeapon;
      if (def.type !== 'melee' && a.weaponIndex !== 2) {
        const dist = a.pos.distanceTo(target.pos);
        if (dist < 20) { this.aimAtActor(target); a.ctrlFire = true; }
      }
    }
    if (!bs || now < this.nextEngAction) return;
    this.nextEngAction = now + 0.55;
    const owned = [...bs.buildings.values()].filter((b) => b.ownerId === a.id);
    const sentry = owned.find((b) => b.type === 'sentry');
    const dispenser = owned.find((b) => b.type === 'dispenser');

    if (!sentry) this.tryBotBuild('sentry', 2, now);
    if (!dispenser) this.tryBotBuild('dispenser', 3, now);

    // Remove sappers and repair damaged equipment first. Upgrades only when both
    // core buildings exist and are healthy.
    const needRepair = owned.filter((b) => b.sapped || b.built < 1 || b.hp < b.maxHp);
    if (needRepair.length) {
      for (const b of needRepair) {
        if (Math.hypot(a.pos.x - b.x, a.pos.z - b.z) < 8.5) bs.wrenchAttack(a, b);
      }
      return;
    }
    if (sentry && dispenser && now >= this.nextUpgradeTry) {
      this.nextUpgradeTry = now + 1.1;
      for (const b of [sentry, dispenser]) {
        if (b.level < 3 && Math.hypot(a.pos.x - b.x, a.pos.z - b.z) < 8.5) bs.wrenchAttack(a, b);
      }
    }
  }

  tryBotBuild(type, spotIndex, now) {
    const a = this.actor;
    const m = this.match;
    const bs = m.buildingSystem;
    if (!bs || now < this.nextBuildTry) return;
    this.nextBuildTry = now + 0.9;
    if (bs.countOwned(a.id, type) >= 1) return;
    if (a.metal < BUILDABLES[type].cost) return;
    const spot = m.level.engineerSpots[a.team]?.[spotIndex];
    if (!spot) return;
    if (Math.hypot(a.pos.x - spot.x, a.pos.z - spot.z) > 9.0) return;
    if (!bs.canPlace(a, type, spot.x, spot.z, spot.y)) return;
    bs.requestBuild(a, type, spot.x, spot.y, spot.z, a.yaw);
  }

  // ---------------------------------------------------------------------------
  // Sniper, Medic and Spy behaviours
  // ---------------------------------------------------------------------------

  updateSniper(dt, now) {
    const a = this.actor;
    const target = this.target;
    if (!this.atPost) {
      // On the way to the battlement, use the SMG. The rifle is for the post.
      if (a.weaponIndex !== 1) this.trySelect(1, now);
      if (target && a.weaponIndex === 1) {
        this.aimAtActor(target);
        if (a.pos.distanceTo(target.pos) < 22) a.ctrlFire = true;
      }
      return;
    }
    if (!target) {
      if (a.weaponIndex !== 0) this.trySelect(0, now);
      return;
    }
    const dist = a.pos.distanceTo(target.pos);
    if (dist < 13) {
      if (a.weaponIndex !== 1) this.trySelect(1, now);
      if (a.weaponIndex === 1) {
        this.aimAtActor(target);
        a.ctrlFire = true;
      }
      return;
    }
    if (a.weaponIndex !== 0) this.trySelect(0, now);
    if (a.weaponIndex !== 0) return;
    this.aimAtActor(target, true);
    if (!a.zoom && now >= this.nextZoomAt) {
      this.nextZoomAt = now + 0.55;
      this.match.alternateFire(a);
    }
    if (a.zoom && a.sniperCharge >= 0.55 && this.canSeeEnemy(target)) a.ctrlFire = true;
  }

  updateMedic(dt, now) {
    const a = this.actor;
    if (a.weaponIndex !== 1) this.trySelect(1, now);
    const ally = this.healTarget;
    let stop = false;
    if (ally && ally.alive) {
      this.aimAtActor(ally);
      const d = a.pos.distanceTo(ally.pos);
      if (d <= 12 && this.match.hasLineOfSight(this.eyeVec(), this.centerVec(ally), d)) stop = true;
    }
    if (a.uberCharge >= 100 && now >= this.nextUberAt && this.target && this.canSeeEnemy(this.target)) {
      const d = a.pos.distanceTo(this.target.pos);
      if (d < 18) {
        this.nextUberAt = now + 3;
        this.match.alternateFire(a);
      }
    }
    return stop;
  }

  spyNearestBuilding() {
    const a = this.actor;
    const bs = this.match.buildingSystem;
    if (!bs) return null;
    let best = null, bestD = 3.6 * 3.6;
    for (const b of bs.buildings.values()) {
      if (b.team === a.team || b.sapped) continue;
      const dx = b.x - a.pos.x, dz = b.z - a.pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD && Math.abs(b.y - a.pos.y) < 2.5) { best = b; bestD = d2; }
    }
    return best;
  }

  updateSpy(dt, now) {
    const a = this.actor;
    const m = this.match;
    const target = this.target;
    const b = this.spyNearestBuilding();
    let action = null;
    if (target && this.target && m.isBackstab(a, target) && a.pos.distanceTo(target.pos) < 2.2) {
      action = 'knife';
    } else if (b) {
      action = 'sapper';
    } else if (!a.disguise && target && this.canSeeEnemy(target) && a.pos.distanceTo(target.pos) < 24) {
      action = 'revolver';
    }

    if (action === 'knife') {
      if (this.trySelect(2, now) && a.weaponIndex === 2) {
        this.aimAtActor(target);
        if (a.pos.distanceTo(target.pos) < 2.15) {
          a.ctrlFire = true; this.lastAttackAt = now;
        }
      }
    } else if (action === 'sapper') {
      if (this.trySelect(1, now) && a.weaponIndex === 1) {
        const p = new THREE.Vector3(b.x, b.y + 0.55, b.z);
        this.aimAtPoint(p);
        this.aimedThisFrame = true;
        a.ctrlFire = true;
        this.lastAttackAt = now;
      }
    } else if (action === 'revolver') {
      if (this.trySelect(0, now) && a.weaponIndex === 0) {
        this.aimAtActor(target);
        a.ctrlFire = true;
        this.lastAttackAt = now;
      }
    } else {
      // Stay in disguise. If things have been quiet, refresh the disguise.
      if (!a.disguise && now >= this.nextDisguiseAt && now - a.lastDamageTime > 3.5 && now - this.lastAttackAt > 3.5) {
        this.nextDisguiseAt = now + 2.5;
        this.tryDisguise();
      }
    }
    // If the revolver is equipped but we're no longer attacking, don't switch
    // back manually: the disguise is gone, and staying armed is fine.
  }

  tryDisguise() {
    const a = this.actor;
    if (a.cls !== 'spy') return;
    if (a.disguise) return;
    const enemy = opposite(a.team);
    const choices = CLASS_ORDER.filter((c) => c !== 'spy' || Math.random() < 0.15);
    const cls = choices[Math.floor(Math.random() * choices.length)] || 'soldier';
    a.disguise = { team: enemy, cls };
    if (a.alive) this.match.sfx('sapper', { pos: a.pos, volume: 0.18, id: 'disguise' + a.id });
  }
}
