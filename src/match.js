// Core match simulation: actors, movement, weapons, flags, pickups and online hooks.

import * as THREE from 'three';
import {
  TEAMS, TEAM_KEYS, ENEMY_TEAM, CLASSES, CLASS_ORDER, WEAPONS, BUILDABLES, BUILD_MENU, MATCH, BOT_NAMES,
} from './config.js';
import {
  Actor, ACTOR_RADIUS, EYE_STAND, GRAVITY, HEIGHT_STAND, classHeightMult,
  raySphere, rayCapsule,
} from './actors.js';
import { CharacterModel, BuildingModel, createFlagModel, createPickupModel, createIntelMarkerModel, createWeaponModel } from './characters.js';
import { Effects } from './effects.js';
import { InputState } from './input.js';
import { BotController } from './bots.js';
import { BuildingSystem } from './buildings.js';
import { MAP } from './map.js';

const CAPTURE_RETURN_TIME = 45;
const BASE_FOV = 68;
const VIEWMODEL_FOV = 52;
const AMMO_PICKUP_FRACTION = { small: 0.25, medium: 0.5, large: 1.0 };
const HEALTH_PICKUP_AMOUNT = { small: 25, medium: 50, large: 100 };
// Engineer metal is capped at 200. Like stock TF2, ammo boxes also restore
// 20% / 50% / 100% of max metal (40 / 100 / 200) when picked up by an Engineer.
const METAL_MAX = 200;
const AMMO_PICKUP_METAL = { small: 40, medium: 100, large: 200 };
// An Engineer credited with a kill immediately salvages 100 metal for the team.
const KILL_METAL_REWARD = 100;
const SPAWN_SAFE_TIME = 1.0;
const CHAT_MAX_LENGTH = 160;
const BOT_ORDER_MS = 60000;
const DOMINATION_KILLS = 4;

// Per-weapon first-person placement. The weapon models are authored with the
// grip at the origin and the muzzle pointing down -Z.
const VIEW_OFFSETS = {
  scattergun: { x: 0.27, y: -0.25, z: -0.4, ry: 0.03, scale: 0.95 },
  pistol: { x: 0.25, y: -0.22, z: -0.35, ry: 0.02, scale: 0.95 },
  bat: { x: 0.3, y: -0.22, z: -0.28, rx: 0.12, ry: 0.42, rz: 0.28, scale: 0.9 },
  rocket: { x: 0.27, y: -0.26, z: -0.38, ry: 0.02, scale: 0.92 },
  shotgun: { x: 0.27, y: -0.25, z: -0.38, ry: 0.03, scale: 0.95 },
  shovel: { x: 0.3, y: -0.22, z: -0.28, rx: 0.1, ry: 0.38, rz: 0.24, scale: 0.9 },
  flame: { x: 0.27, y: -0.25, z: -0.37, ry: 0.02, scale: 0.92 },
  axe: { x: 0.3, y: -0.23, z: -0.3, rx: 0.08, ry: 0.36, rz: 0.24, scale: 0.88 },
  grenade: { x: 0.27, y: -0.25, z: -0.37, ry: 0.02, scale: 0.92 },
  sticky: { x: 0.27, y: -0.25, z: -0.37, ry: 0.02, scale: 0.92 },
  bottle: { x: 0.3, y: -0.22, z: -0.3, rx: 0.12, ry: 0.45, rz: 0.28, scale: 0.9 },
  minigun: { x: 0.22, y: -0.3, z: -0.38, ry: 0.03, scale: 0.88 },
  fists: { x: 0.0, y: -0.3, z: -0.36, scale: 0.95 },
  syringe: { x: 0.27, y: -0.24, z: -0.38, ry: 0.02, scale: 0.94 },
  medigun: { x: 0.27, y: -0.25, z: -0.38, ry: 0.02, scale: 0.94 },
  bonesaw: { x: 0.3, y: -0.22, z: -0.3, rx: 0.1, ry: 0.36, rz: 0.22, scale: 0.9 },
  sniper: { x: 0.25, y: -0.24, z: -0.34, ry: 0.03, scale: 0.92 },
  smg: { x: 0.26, y: -0.23, z: -0.36, ry: 0.02, scale: 0.95 },
  kukri: { x: 0.3, y: -0.22, z: -0.29, rx: 0.1, ry: 0.4, rz: 0.22, scale: 0.88 },
  revolver: { x: 0.26, y: -0.23, z: -0.35, ry: 0.02, scale: 0.95 },
  sapper: { x: 0.26, y: -0.24, z: -0.36, ry: 0.03, scale: 0.95 },
  knife: { x: 0.3, y: -0.22, z: -0.29, rx: 0.08, ry: 0.36, rz: 0.2, scale: 0.9 },
  wrench: { x: 0.3, y: -0.23, z: -0.29, rx: 0.08, ry: 0.34, rz: 0.22, scale: 0.9 },
};

const SHOT_COLORS = {
  scattergun: 0xffd28a, pistol: 0xffd28a, shotgun: 0xffd28a, smg: 0xffd28a, sniper: 0xfff1bc,
  revolver: 0xffd28a, minigun: 0xffcf82, rocket: 0xffb05e, grenade: 0xffb05e, sticky: 0xffc56e,
  syringe: 0x8fe0a2,
};

function opposite(team) {
  return team === 'red' ? 'blue' : 'red';
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function damp(current, target, lambda, dt) {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

function lowLevel(v) {
  return v;
}

export class Match {
  constructor(opts) {
    this.level = opts.level;
    this.scene = opts.scene;
    this.camera = opts.camera;
    this.renderer = opts.renderer;
    this.audio = opts.audio;
    this.input = opts.input || new InputState();
    this.settings = opts.settings || { sensitivity: 0.0024, fov: BASE_FOV, volume: 0.65 };
    this.gameMode = opts.gameMode === 'koth' ? 'koth' : 'ctf';
    this.koth = null;
    this.kothModel = null;
    this.kothVisual = null;
    this.online = opts.online || null; // {net, mode:'host'|'client', roomCode}
    this.isOnline = !!this.online;
    this.isHost = !this.online || this.online.mode === 'host';
    this.isClient = !!this.online && this.online.mode === 'client';
    this.authority = this.isHost;
    this.net = this.online?.net || null;
    this.selfId = this.isOnline ? this.net.selfId : 'local';
    this.roomCode = this.online?.roomCode || '';

    this.group = new THREE.Group();
    this.group.name = 'MatchDynamic';
    this.scene.add(this.group);

    this.listeners = {};
    this.effects = new Effects(this.scene);
    this.effects.camera = this.camera;
    this.time = 0;
    this.phase = 'playing';
    this.winner = null;
    this.scores = { blue: 0, red: 0 };

    this.actorMap = new Map();
    this.actorList = [];
    this.bots = [];
    this.botSeq = 0;
    this.remoteSeen = new Map();

    this.flags = {};
    this.botOrders = { blue: null, red: null };
    this.pairKills = new Map();
    this.dominationPairs = new Set();
    this.flagModels = {};
    this.flagMarkers = {};
    this.pickups = [];
    this.projectiles = new Map();
    this.projectileSeq = 0;
    this.beams = new Map();
    this.ghost = null;
    this.ghostValidity = false;
    this.ghostType = 'sentry';
    this.buildMenuOpen = false;
    this.buildSelection = 0;
    this.spyMenuOpen = false;

    this.worldSendTimer = 0;
    this.stateSendTimer = 0;
    this.botSyncTimer = 0;
    this.worldWatch = 0;
    this.netAlive = true;
    this.disposed = false;
    this.lastWorldAt = 0;
    this.lastStateAt = 0;
    this.endedAt = 0;
    this.roundEndEmitted = false;
    this.pv = new THREE.Vector3();
    this._tmp1 = new THREE.Vector3();
    this._tmp2 = new THREE.Vector3();
    this._tmp3 = new THREE.Vector3();

    this.vmRecoil = 0;
    this.vmRaise = 0;
    this.vmBobPhase = 0;
    this.vmWeaponId = '';
    this.vmSwayX = 0;
    this.vmSwayY = 0;
    this.shake = 0;
    this.cameraBob = 0;
    this.scoped = false;
    this.wasLocalAlive = false;
    this.firingForSights = false;

    this.initViewmodel();
    this.buildingSystem = new BuildingSystem(this);
    if (this.gameMode === 'koth') this.initKoth();
    else this.initFlags();
    this.initPickups();

    // local human
    this.local = this.createActor({
      id: this.selfId, name: opts.local.name, team: opts.local.team, cls: opts.local.cls, isLocal: true,
    });
    this.spawnLocal(opts.local.cls, { initial: true });

    this.botBudget = { teamSize: MATCH.targetTeamSize };

    if (this.isHost) {
      this.ensureBots(true);
    }
    this.setupNetwork();
    this.emit('localSpawned', { actor: this.local, initial: true });
    for (const team of TEAM_KEYS) if (this.isClient) this.scores[team] = 0;
    this.lastWorldAt = performance.now();
  }

  // ---------------------------------------------------------------------------
  // Events, audio and small helpers
  // ---------------------------------------------------------------------------

  on(event, fn) {
    (this.listeners[event] ||= []).push(fn);
    return () => {
      const arr = this.listeners[event] || [];
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    };
  }

  emit(event, payload) {
    const arr = this.listeners[event];
    if (!arr) return;
    for (const fn of arr) fn(payload);
  }

  sfx(name, { pos = null, id = null, volume = 1, delay = 0, farGain = 1 } = {}) {
    if (!this.audio) return;
    this.audio.play(name, { pos, id, volume, delay, farGain });
  }

  getActor(id) {
    return this.actorMap.get(id) || null;
  }

  addActor(actor) {
    this.actorMap.set(actor.id, actor);
    this.actorList.push(actor);
    return actor;
  }

  removeActor(actor, { keepLocal = false } = {}) {
    if (!actor) return;
    if (actor.id === this.selfId && keepLocal) return;
    if (this.flags && this.authority) {
      for (const flag of Object.values(this.flags)) {
        if (flag.carrierId === actor.id) this.dropFlag(flag, actor);
      }
    }
    if (this.authority) this.buildingSystem?.removeBuildingsByOwner(actor.id);
    this.actorMap.delete(actor.id);
    const i = this.actorList.indexOf(actor);
    if (i >= 0) this.actorList.splice(i, 1);
    const bi = this.bots.indexOf(actor);
    if (bi >= 0) this.bots.splice(bi, 1);
    actor.dispose?.();
  }

  // ---------------------------------------------------------------------------
  // Spawning and roster management
  // ---------------------------------------------------------------------------

  pickSpawn(team, { forLocal = false } = {}) {
    const points = this.level.spawnPoints[team];
    if (!points?.length) return { x: 0, y: 0, z: team === 'red' ? 52 : -52, yaw: team === 'red' ? 0 : Math.PI };
    // Score free spawn points by clearance so freshly spawned players and bots
    // do not stack into a single column at the doorway (which used to put a
    // teammate's back right in front of the local camera).
    const scored = points.map((p) => {
      let clear = 99;
      let ahead = 99;
      // How much open space is directly in front of this point (for the local
      // player's first view, teammate backs at the crosshair are unpleasant).
      const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
      const blockedAhead = (ax, az) => {
        const dx = ax - p.x, dz = az - p.z;
        const proj = dx * fx + dz * fz;
        const lat = Math.abs(dx * fz - dz * fx);
        // Wide enough to count the slot straight ahead in the same side
        // column from the second row (lateral ≈1.9 m because the side columns
        // face the central doorway diagonally), so those rows are not treated
        // as "clear in front" while the front-row slot is still empty.
        return proj > 0.35 && proj < 7.5 && lat < 2.2;
      };
      for (const a of this.actorList) {
        if (!a.alive) continue;
        const d = Math.hypot(a.pos.x - p.x, a.pos.z - p.z);
        clear = Math.min(clear, d);
        if (forLocal && blockedAhead(a.pos.x, a.pos.z)) ahead = Math.min(ahead, d);
      }
      // Also avoid choosing a point that has another spawn slot directly in
      // front: bots filling that slot would walk into the local player's view.
      if (forLocal) {
        for (const q of points) {
          if (q === p) continue;
          if (blockedAhead(q.x, q.z)) {
            ahead = Math.min(ahead, Math.hypot(q.x - p.x, q.z - p.z));
          }
        }
      }
      return { p, clear, ahead };
    });
    if (forLocal) {
      // Prefer a point with clear space in front; among equally clear front-row
      // points stay off the centre column so bots cannot queue up behind the
      // crosshair on their way through the single doorway.
      // Never pick a slot already occupied by a bot/player (clear >= 1.3).
      const free = scored.filter((s) => s.clear >= 1.3);
      const pool = free.length ? free : scored;
      const bestAhead = Math.max(...pool.map((s) => s.ahead));
      const open = pool.filter((s) => s.ahead >= bestAhead - 0.01);
      const sideBest = Math.max(...open.map((s) => Math.abs(s.p.x)));
      const top = open.filter((s) => Math.abs(Math.abs(s.p.x) - sideBest) < 0.01);
      return top[Math.floor(Math.random() * top.length)].p;
    }
    const free = scored.filter((s) => s.clear >= 1.3);
    const pool = free.length ? free : scored;
    const best = Math.max(...pool.map((s) => s.clear));
    const top = pool.filter((s) => s.clear >= best - 0.9);
    return top[Math.floor(Math.random() * top.length)].p;
  }

  spawnLocal(cls, { initial = false } = {}) {
    const actor = this.local;
    const oldClass = actor.cls;
    cls = cls || actor.cls;
    if (cls !== actor.cls) {
      if (this.authority) this.buildingSystem?.removeBuildingsByOwner(actor.id);
      actor.cls = cls;
      actor.weaponIndex = 0;
      actor.character.setAppearance(cls, actor.team);
      actor.character.setWeapon(CLASSES[cls].weapons[0]);
    }
    actor.pendingClass = cls;
    const sp = this.pickSpawn(actor.team, { forLocal: true });
    actor.pos.set(sp.x, sp.y + 0.02, sp.z);
    actor.vel.set(0, 0, 0);
    actor.yaw = sp.yaw;
    actor.pitch = 0;
    actor.onGround = true;
    actor.crouch = false;
    actor.character.root.visible = false;
    actor.resetForSpawn(!initial);
    actor.spawnedAt = this.time;
    actor.safeUntil = this.time + SPAWN_SAFE_TIME;
    actor.character.root.visible = false;
    this.buildMenuOpen = false;
    this.spyMenuOpen = false;
    actor.buildMenuOpen = false;
    actor.spyMenuOpen = false;
    actor.afterburnTime = 0;
    this.setViewModelForWeapon(actor.currentWeaponId, true);
    this.vmRaise = 0.0;
    this.vmRecoil = 0;
    this.effects.ring(actor.pos.clone().add(new THREE.Vector3(0, 0.1, 0)), TEAMS[actor.team].color, 1.2, 0.5);
    this.sfx('teleport', { volume: 0.35 });
    if (!initial) {
      this.botsDirty = true;
      this.botSyncTimer = 0;
    }
    this.updateActorVisibility();
  }

  createActor({ id, name, team, cls, isLocal = false, isBot = false, isRemote = false }) {
    if (this.actorMap.has(id)) return this.actorMap.get(id);
    const actor = new Actor(this, { id, name, team, cls, isLocal, isBot, isRemote });
    actor.team = team;
    actor.isLocal = isLocal;
    actor.isBot = isBot;
    actor.isRemote = isRemote;
    this.addActor(actor);
    return actor;
  }

  createBot(team, cls, { name, level = null } = {}) {
    const classIdx = CLASS_ORDER.indexOf(cls);
    const used = new Set(this.actorList.filter((a) => a.isBot && a.team === team).map((a) => a.name));
    let nm = name || BOT_NAMES[team][classIdx % BOT_NAMES[team].length];
    if (used.has(nm)) nm = `${nm} ${this.botSeq}`;
    const bot = this.createActor({
      id: `bot:${team}:${cls}:${++this.botSeq}`,
      name: nm, team, cls, isBot: true,
    });
    bot.bot = new BotController(this, bot);
    const sp = this.pickSpawn(team);
    bot.pos.set(sp.x, sp.y + 0.02, sp.z);
    bot.yaw = sp.yaw;
    bot.alive = false;
    bot.character.root.visible = false;
    this.bots.push(bot);
    this.spawnBot(bot);
    return bot;
  }

  spawnBot(bot) {
    const def = CLASSES[bot.cls];
    const sp = this.pickSpawn(bot.team);
    bot.pos.set(sp.x, sp.y + 0.02, sp.z);
    bot.vel.set(0, 0, 0);
    bot.yaw = sp.yaw;
    bot.pitch = 0;
    bot.onGround = true;
    bot.crouch = false;
    bot.afterburnTime = 0;
    bot.afterburnDps = 0;
    bot.character.setAppearance(bot.cls, bot.team);
    bot.character.setWeapon(CLASSES[bot.cls].weapons[0]);
    bot.resetForSpawn(true);
    bot.spawnedAt = this.time;
    bot.safeUntil = this.time + SPAWN_SAFE_TIME;
    if (bot.bot) bot.bot.onSpawn();
    this.effects.ring(bot.pos.clone().add(new THREE.Vector3(0, 0.1, 0)), TEAMS[bot.team].color, 0.9, 0.45);
    this.updateActorVisibility();
  }

  humansOnTeam(team) {
    return this.actorList.filter((a) => !a.isBot && a.team === team && (a.isLocal || a.isRemote));
  }

  /**
   * Keep exactly targetTeamSize slots per team, filling all classes that are not
   * already represented by a human with one bot per class.
   */
  ensureBots(force = false) {
    if (!this.authority) return;
    if (!force && this.time < this.botSyncTimer) return;
    this.botSyncTimer = this.time + 0.35;
    const target = this.botBudget.teamSize;
    for (const team of TEAM_KEYS) {
      const humans = this.humansOnTeam(team);
      const humanClasses = new Set(humans.map((h) => h.cls));
      const desired = Math.max(0, target - humans.length);
      const botsHere = this.bots.filter((b) => b.team === team);
      const kept = [];
      for (const bot of botsHere) {
        if (humanClasses.has(bot.cls)) {
          this.removeActor(bot);
        } else {
          kept.push(bot);
        }
      }
      while (kept.length > desired) {
        const bot = kept.pop();
        this.removeActor(bot);
      }
      const haveClasses = new Set(kept.map((b) => b.cls));
      if (kept.length < desired) {
        for (const cls of CLASS_ORDER) {
          if (kept.length >= desired) break;
          if (humanClasses.has(cls) || haveClasses.has(cls)) continue;
          const bot = this.createBot(team, cls);
          kept.push(bot);
          haveClasses.add(cls);
        }
        // In theory every slot is covered above. This fallback handles odd custom team sizes.
        while (kept.length < desired) {
          const cls = CLASS_ORDER.find((c) => !humanClasses.has(c) && !haveClasses.has(c)) || CLASS_ORDER[0];
          const bot = this.createBot(team, cls);
          kept.push(bot);
          haveClasses.add(cls);
        }
      }
    }
    this.bots = this.actorList.filter((a) => a.isBot).slice();
  }

  // ---------------------------------------------------------------------------
  // Pickups, flags
  // ---------------------------------------------------------------------------

  initFlags() {
    for (const team of TEAM_KEYS) {
      const home = this.level.flagHomes[team].clone();
      this.flags[team] = {
        team, state: 'home', pos: home.clone().add(new THREE.Vector3(0, 0.35, 0)),
        home: home.clone(), carrierId: null, dropTime: 0, dropPos: home.clone(), bob: Math.random() * 6,
      };
      const model = createFlagModel(team);
      this.group.add(model);
      this.flagModels[team] = model;
      const marker = createIntelMarkerModel(team);
      marker.position.copy(home).add(new THREE.Vector3(0, 0.06, 0));
      this.group.add(marker);
      this.flagMarkers[team] = marker;
    }
  }

  initKoth() {
    const p = this.level.kothPoint || { x: 0, y: 0, z: 0, r: 6.3 };
    this.kothPoint = p;
    this.koth = {
      owner: null,
      capturingTeam: null,
      progress: 0,
      contested: false,
      accum: { blue: 0, red: 0 },
    };
    const group = new THREE.Group();
    group.name = 'KothPoint';
    group.position.set(p.x, p.y + 0.012, p.z);
    const baseMat = new THREE.MeshStandardMaterial({ color: 0x343a39, roughness: 0.82, metalness: 0.25, flatShading: true });
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xe2c07a, transparent: true, opacity: 0.9 });
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xe2c07a, transparent: true, opacity: 0.16, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0xe2c07a, emissive: 0xe2c07a, emissiveIntensity: 1.1, roughness: 0.45, metalness: 0.1, flatShading: true,
    });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 2.05, 0.18, 12), baseMat);
    base.position.y = 0.09;
    base.receiveShadow = true;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.075, 4, 20), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.25;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.42, 1.42, 5.8, 18, 1, true), beamMat);
    beam.position.y = 3.05;
    beam.renderOrder = 2;
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.5, 0), coreMat);
    core.position.y = 2.15;
    group.add(base, ring, beam, core);
    this.kothModel = group;
    this.kothVisual = { group, ring, ringMat, beam, beamMat, core, coreMat };
    this.group.add(group);
  }

  initPickups() {
    this.pickupMeshes = [];
    for (const spec of this.level.pickups) {
      const model = createPickupModel(spec.kind, spec.size);
      this.group.add(model);
      const p = { ...spec, x: spec.x, y: spec.y, z: spec.z, active: true, respawnAt: 0, model, phase: Math.random() * 6 };
      this.pickups.push(p);
      this.pickupMeshes.push(model);
    }
  }

  updateKoth(dt) {
    if (!this.authority || this.phase !== 'playing' || !this.koth || !this.kothPoint) return;
    const p = this.kothPoint;
    const state = this.koth;
    const counts = { blue: 0, red: 0 };
    for (const a of this.actorList) {
      if (!a.alive) continue;
      const dx = a.pos.x - p.x, dz = a.pos.z - p.z;
      if (dx * dx + dz * dz > p.r * p.r) continue;
      if (a.pos.y < p.y - 0.9 || a.pos.y > p.y + 2.8) continue;
      counts[a.team]++;
    }
    const contested = counts.blue > 0 && counts.red > 0;
    state.contested = contested;
    const capTeam = !contested && counts.blue > 0 && counts.red === 0 ? 'blue'
      : !contested && counts.red > 0 && counts.blue === 0 ? 'red' : null;
    if (capTeam && state.owner !== capTeam) {
      if (state.capturingTeam !== capTeam) {
        state.capturingTeam = capTeam;
        state.progress = 0;
      }
      state.progress = Math.min(1, state.progress + dt / MATCH.kothCaptureTime);
      if (state.progress >= 1) {
        state.owner = capTeam;
        state.capturingTeam = null;
        state.progress = 0;
        this.notifyKothCapture(capTeam);
      }
    } else if (!contested && capTeam && capTeam === state.owner) {
      // The owner is standing on the point: wipe any partial enemy capture.
      state.capturingTeam = null;
      state.progress = 0;
    } else if (!contested && !capTeam) {
      if (state.capturingTeam) {
        state.progress = Math.max(0, state.progress - dt * 0.45 / MATCH.kothCaptureTime);
        if (state.progress <= 0) state.capturingTeam = null;
      }
    }
    if (state.owner) {
      state.accum[state.owner] += dt;
      const whole = Math.floor(state.accum[state.owner]);
      if (whole >= 1) {
        state.accum[state.owner] -= whole;
        this.scores[state.owner] += whole;
        if (this.scores[state.owner] >= MATCH.kothScoreLimit) this.endRound(state.owner);
      }
    }
  }

  notifyKothCapture(team) {
    if (!TEAMS[team]) return;
    this.emit('announce', {
      text: `${TEAMS[team].name} захватили контрольную точку!`,
      tone: team,
      big: true,
    });
    this.sfx('capture', { volume: 0.85 });
    // Credit the local player when they were standing on the point for the
    // capture. Remote players credit themselves on their own clients.
    const local = this.local;
    if (local?.alive && local.team === team && this.kothPoint) {
      const p = this.kothPoint;
      const dx = local.pos.x - p.x, dz = local.pos.z - p.z;
      if (dx * dx + dz * dz <= p.r * p.r) {
        local.stats.captures = (local.stats.captures || 0) + 1;
      }
    }
  }

  updateKothVisual(dt) {
    const v = this.kothVisual;
    if (!v) return;
    const owner = this.koth?.owner || null;
    const cap = this.koth?.capturingTeam || null;
    const color = owner ? TEAMS[owner].color : cap ? TEAMS[cap].color : 0xe2c07a;
    v.ringMat.color.setHex(color);
    v.beamMat.color.setHex(color);
    v.coreMat.color.setHex(color);
    v.coreMat.emissive.setHex(color);
    v.ring.rotation.z += dt * 0.9;
    v.core.rotation.y += dt * 1.4;
    v.core.rotation.x = Math.sin(this.time * 1.7) * 0.25;
    v.core.position.y = 2.15 + Math.sin(this.time * 2.3) * 0.14;
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 3.2);
    v.beamMat.opacity = owner ? 0.16 + pulse * 0.07 : cap ? 0.08 + pulse * 0.04 : 0.05 + pulse * 0.02;
  }

  updateFlags(dt) {
    if (!this.authority || this.phase !== 'playing') return;
    for (const team of TEAM_KEYS) {
      const flag = this.flags[team];
      flag.bob += dt;
      if (flag.state === 'home') {
        flag.pos.copy(flag.home).add(new THREE.Vector3(0, 0.35, 0));
        let picker = null;
        for (const a of this.actorList) {
          if (!a.alive || a.team === team) continue;
          if (!this.actorNearFlag(a, flag)) continue;
          if (this.actorCarryingFlag(a)) continue;
          picker = a; break;
        }
        if (picker) this.pickupFlag(flag, picker);
      } else if (flag.state === 'carried') {
        const carrier = this.getActor(flag.carrierId);
        if (!carrier) {
          flag.state = 'dropped'; flag.dropTime = this.time; flag.carrierId = null;
          flag.pos.copy(flag.home).add(new THREE.Vector3(0, 0.35, 0));
          this.emitFlagFx({ event: 'drop', team, actorId: null });
          continue;
        }
        if (!carrier.alive) {
          this.dropFlag(flag, carrier);
          continue;
        }
        flag.pos.copy(carrier.pos).add(new THREE.Vector3(0, 1.35 * carrier.heightMult, 0));
        // Capture when bringing the enemy intel to the carrier's own intel room
        // while the carrier's own intel is at home.
        if (carrier.team !== team) {
          const ownFlag = this.flags[carrier.team];
          const zone = this.level.captureZones[carrier.team];
          const dx = carrier.pos.x - zone.x, dz = carrier.pos.z - zone.z;
          const dy = carrier.pos.y - zone.y;
          if (ownFlag.state === 'home' && dx * dx + dz * dz <= zone.r * zone.r && Math.abs(dy) < 2.0) {
            this.captureFlag(flag, carrier);
          }
        }
      } else if (flag.state === 'dropped') {
        if (flag.dropTime && this.time - flag.dropTime > CAPTURE_RETURN_TIME) {
          this.returnFlag(flag, null);
          continue;
        }
        let picker = null, returner = null;
        for (const a of this.actorList) {
          if (!a.alive) continue;
          if (a.team === team) { if (this.actorNearDroppedFlag(a, flag)) returner = a; }
          else if (!this.actorCarryingFlag(a) && this.actorNearDroppedFlag(a, flag)) picker = a;
        }
        if (picker) this.pickupFlag(flag, picker);
        else if (returner) this.returnFlag(flag, returner);
      }
      if (flag.state === 'carried') {
        const carrier = this.getActor(flag.carrierId);
        if (carrier) carrier.carryingFlag = team;
      }
    }
    for (const flag of Object.values(this.flags)) {
      if (flag.carrierId) {
        const carrier = this.getActor(flag.carrierId);
        if (carrier) carrier.carryingFlag = flag.team;
      }
    }
  }

  actorCarryingFlag(actor) {
    for (const flag of Object.values(this.flags)) {
      if (flag.state === 'carried' && flag.carrierId === actor.id) return flag;
    }
    return null;
  }

  actorNearFlag(actor, flag) {
    const dx = actor.pos.x - flag.home.x, dz = actor.pos.z - flag.home.z, dy = actor.pos.y - flag.home.y;
    return dx * dx + dz * dz < 1.8 * 1.8 && Math.abs(dy) < 1.8;
  }

  actorNearDroppedFlag(actor, flag) {
    const dx = actor.pos.x - flag.pos.x, dz = actor.pos.z - flag.pos.z, dy = actor.pos.y - flag.pos.y;
    return dx * dx + dz * dz < 1.8 * 1.8 && Math.abs(dy) < 1.8;
  }

  pickupFlag(flag, actor) {
    flag.state = 'carried';
    flag.carrierId = actor.id;
    actor.carryingFlag = flag.team;
    if (actor.cls === 'spy') { actor.cloak = false; actor.disguise = null; }
    this.emitFlagFx({ event: 'pickup', team: flag.team, actorId: actor.id });
  }

  dropFlag(flag, actor) {
    flag.state = 'dropped';
    flag.dropTime = this.time;
    flag.dropPos.copy(actor?.pos || flag.pos);
    flag.pos.copy(flag.dropPos).add(new THREE.Vector3(0, 0.25, 0));
    if (actor) actor.carryingFlag = null;
    flag.carrierId = null;
    this.emitFlagFx({ event: 'drop', team: flag.team, actorId: actor?.id || null });
  }

  returnFlag(flag, actor) {
    flag.state = 'home';
    flag.carrierId = null;
    flag.dropTime = 0;
    flag.pos.copy(flag.home).add(new THREE.Vector3(0, 0.35, 0));
    if (actor) actor.carryingFlag = null;
    this.emitFlagFx({ event: 'return', team: flag.team, actorId: actor?.id || null });
  }

  captureFlag(flag, carrier) {
    const team = carrier.team;
    flag.state = 'home';
    flag.carrierId = null;
    flag.dropTime = 0;
    flag.pos.copy(flag.home).add(new THREE.Vector3(0, 0.35, 0));
    carrier.carryingFlag = null;
    this.scores[team] += 1;
    carrier.stats.captures += 1;
    if (carrier.isRemote) this.sendDirect(carrier.id, { type: 'capture' });
    this.emitFlagFx({ event: 'capture', team: flag.team, actorId: carrier.id, scoringTeam: team, scores: { ...this.scores } });
    this.effects.ring(carrier.pos.clone().add(new THREE.Vector3(0, 0.1, 0)), TEAMS[team].color, 4, 0.8);
    if (this.scores[team] >= MATCH.capturesToWin) this.endRound(team);
  }

  emitFlagFx(payload) {
    const fx = { type: 'flag', ...payload };
    this.applyFlagFx(fx, { local: true });
    if (this.authority && this.isOnline) this.net?.sendFx({ ...fx, from: this.selfId });
  }

  applyFlagFx(fx, { local = false } = {}) {
    const flag = this.flags[fx.team];
    if (!flag) return;
    if (fx.event === 'drop' && fx.actorId === null && !this.authority) {
      // the host will send the exact position in the next world snapshot
    }
    if (fx.scores) this.scores = { ...fx.scores };
    const actor = fx.actorId ? this.getActor(fx.actorId) : null;
    if (fx.event === 'pickup') {
      const text = `${TEAMS[actor?.team || opposite(fx.team)].name} забрали разведданные ${TEAMS[fx.team].name.toLowerCase()}!`;
      this.emit('announce', { text, tone: actor?.team || 'neutral' });
      this.sfx('flag', { volume: 0.85 });
    } else if (fx.event === 'drop') {
      this.emit('announce', { text: `Разведданные ${TEAMS[fx.team].name.toLowerCase()} потеряны!`, tone: 'neutral' });
      this.sfx('flag', { volume: 0.55, id: 'drop' });
    } else if (fx.event === 'return') {
      this.emit('announce', { text: `Разведданные ${TEAMS[fx.team].name.toLowerCase()} возвращены на базу.`, tone: fx.team });
      this.sfx('pickup', { volume: 0.5 });
    } else if (fx.event === 'capture') {
      const scoring = fx.scoringTeam || opposite(fx.team);
      this.emit('announce', { text: `${TEAMS[scoring].name} захватили разведданные! Счёт ${this.scores.blue}:${this.scores.red}`, tone: scoring, big: true });
      this.sfx('capture', { volume: 0.9 });
    }
  }

  endRound(winner) {
    if (this.phase !== 'playing') return;
    this.phase = 'ended';
    this.winner = winner;
    this.endedAt = this.time;
    this.roundEndEmitted = true;
    this.sfx(winner === this.local.team ? 'victory' : 'defeat', { volume: 0.9 });
    this.emit('roundEnd', { winner, scores: { ...this.scores } });
    if (this.isHost) this.sendWorldNow();
  }

  // ---------------------------------------------------------------------------
  // Pickups, supplies and health
  // ---------------------------------------------------------------------------

  tryPickupFor(actor) {
    if (!actor.alive) return;
    for (const p of this.pickups) {
      if (!p.active) continue;
      const dx = actor.pos.x - p.x, dz = actor.pos.z - p.z, dy = actor.pos.y - p.y;
      if (dx * dx + dz * dz > 1.35 * 1.35 || Math.abs(dy) > 1.8) continue;
      if (p.kind === 'health') {
        if (actor.hp >= actor.maxHp) continue;
        const amount = HEALTH_PICKUP_AMOUNT[p.size] || 25;
        actor.hp = Math.min(actor.maxHp, actor.hp + amount);
        this.effects.pickupBurst(new THREE.Vector3(p.x, p.y + 0.6, p.z), 0xff927e);
        this.sfx('pickup', { pos: p, volume: 0.65 });
      } else {
        const frac = AMMO_PICKUP_FRACTION[p.size] || 0.25;
        const gainedAmmo = this.restoreAmmo(actor, frac);
        // Engineers salvage metal from ammo boxes together with the ammo.
        // The box is still consumed for its metal when ammo is already full
        // (and only skipped when both ammo and metal are full).
        let gainedMetal = 0;
        if (actor.cls === 'engineer' && actor.metal < METAL_MAX) {
          gainedMetal = Math.min(AMMO_PICKUP_METAL[p.size] || 0, METAL_MAX - actor.metal);
          actor.metal += gainedMetal;
        }
        if (!gainedAmmo && gainedMetal <= 0) continue;
        this.effects.pickupBurst(new THREE.Vector3(p.x, p.y + 0.6, p.z), 0xf0d075);
        this.sfx('pickup', { pos: p, volume: 0.65, id: 'ammo' });
        if (gainedMetal > 0 && actor === this.local) {
          this.emit('notice', { text: `Аммо-ящик: +${gainedMetal} металла`, tone: 'neutral' });
        }
      }
      p.active = false;
      p.respawnAt = this.time + MATCH.pickupRespawn;
      p.model.visible = false;
      break;
    }
  }

  maxAmmoFor(actor, wid) {
    const def = WEAPONS[wid];
    if (!def) return { clip: 0, reserve: 0 };
    if (def.type === 'minigun' || def.type === 'flame') return { clip: def.maxAmmo || 200, reserve: 0 };
    if (def.type === 'beam' || def.type === 'melee' || def.type === 'sapper') return { clip: 0, reserve: 0 };
    return { clip: def.mag || 0, reserve: def.reserve || 0 };
  }

  restoreAmmo(actor, frac) {
    let changed = false;
    for (const wid of actor.classDef.weapons) {
      const st = actor.ammo[wid];
      if (!st) continue;
      const max = this.maxAmmoFor(actor, wid);
      const def = WEAPONS[wid];
      if (def.type === 'minigun' || def.type === 'flame') {
        const add = Math.ceil(max.clip * frac);
        if (st.clip < max.clip) { st.clip = Math.min(max.clip, st.clip + add); changed = true; }
      } else {
        const addR = Math.ceil(max.reserve * frac);
        if (st.reserve < max.reserve) { st.reserve = Math.min(max.reserve, st.reserve + addR); changed = true; }
        if (st.clip < max.clip && frac >= 1) { st.clip = max.clip; changed = true; }
      }
    }
    return changed;
  }

  restoreAllAmmo(actor) {
    for (const wid of actor.classDef.weapons) {
      const st = actor.ammo[wid];
      if (!st) continue;
      const max = this.maxAmmoFor(actor, wid);
      st.clip = max.clip;
      st.reserve = max.reserve;
    }
  }

  isInOwnSpawn(actor) {
    return this.level.isInSpawnRoom(actor.team, actor.pos.x, actor.pos.z, actor.pos.y);
  }

  applyResupply(actor) {
    let changed = false;
    if (actor.hp < actor.maxHp) { actor.hp = actor.maxHp; changed = true; }
    if (actor.metal < 200) { actor.metal = 200; changed = true; }
    if (actor.afterburnTime > 0) { actor.afterburnTime = 0; changed = true; }
    if (!actor.cloak && actor.cloakMeter < 100) { actor.cloakMeter = 100; changed = true; }
    const beforeAmmo = JSON.stringify(actor.ammo);
    this.restoreAllAmmo(actor);
    if (beforeAmmo !== JSON.stringify(actor.ammo)) changed = true;
    if (changed && (!actor.lastResupplyAt || this.time - actor.lastResupplyAt > 0.7)) {
      actor.lastResupplyAt = this.time;
      if (actor.isLocal) this.sfx('pickup', { volume: 0.35, id: 'supply' });
    }
  }

  updatePickups(dt) {
    for (const p of this.pickups) {
      if (!p.active && p.respawnAt && this.time >= p.respawnAt) {
        p.active = true; p.model.visible = true;
      }
      if (p.model.visible) {
        p.phase += dt;
        p.model.position.set(p.x, p.y + 0.16 + Math.sin(p.phase * 1.8) * 0.06, p.z);
        p.model.rotation.y = p.phase * 0.5;
        if (p.model.userData.glow) p.model.userData.glow.rotation.z = p.phase * 0.8;
      }
    }
    // The host/offline simulation lets bots grab pickups; the human client only
    // handles its own local character. This keeps network bandwidth low.
    if (this.authority) {
      for (const a of this.actorList) {
        if (!a.alive || !a.isBot) continue;
        this.tryPickupFor(a);
      }
    }
    if (this.local.alive) this.tryPickupFor(this.local);
  }

  // ---------------------------------------------------------------------------
  // Local input and movement
  // ---------------------------------------------------------------------------

  processLocalInput(dt) {
    const actor = this.local;
    if (!actor) return;
    if (this.phase !== 'playing') {
      this.input.consumeMouse();
      return;
    }
    // mouse look should keep working even while a class menu is open
    const md = this.input.consumeMouse ? this.input.consumeMouse() : { dx: 0, dy: 0 };
    if (actor.alive) {
      const sens = this.settings.sensitivity || 0.0024;
      actor.yaw -= md.dx * sens;
      actor.pitch = clamp(actor.pitch - md.dy * sens, -1.45, 1.45);
      if (actor.yaw > Math.PI) actor.yaw -= Math.PI * 2;
      if (actor.yaw < -Math.PI) actor.yaw += Math.PI * 2;
      if (Math.abs(md.dx) + Math.abs(md.dy) > 0) {
        this.vmSwayX = clamp(this.vmSwayX + md.dx * 0.00035, -0.025, 0.025);
        this.vmSwayY = clamp(this.vmSwayY + md.dy * 0.00035, -0.02, 0.02);
      }
    }

    if (this.input.consume('classMenu')) this.localClassMenuPressed();

    if (this.buildMenuOpen) {
      for (let n = 1; n <= 4; n++) {
        if (this.input.consume(`num${n}`)) {
          this.buildSelection = n - 1;
          actor.buildSelection = n - 1;
          this.sfx('click', { volume: 0.4 });
        }
      }
      if (this.input.consume('altFire')) this.toggleBuildMenu(false);
      if (this.input.consume('fire')) this.confirmBuildPlacement();
    } else if (this.spyMenuOpen) {
      for (let n = 1; n <= 9; n++) {
        if (this.input.consume(`num${n}`)) {
          this.localDisguise(CLASS_ORDER[n - 1]);
          this.spyMenuOpen = false;
          actor.spyMenuOpen = false;
          break;
        }
      }
      if (this.input.consume('altFire') || this.input.consume('fire')) {
        this.spyMenuOpen = false; actor.spyMenuOpen = false;
      }
    } else if (actor.cls === 'engineer' && this.buildingSystem?.getHauled(actor.id)) {
      // Carrying a building: LMB deploys it at the ghost, RMB scraps it.
      // Weapons, reload and the build menu are unavailable until it is placed.
      if (this.input.consume('fire')) this.confirmBuildPlacement();
      if (this.input.consume('altFire')) this.buildingSystem.requestDemolishCarried(actor);
      for (let n = 1; n <= 3; n++) this.input.consume(`num${n}`);
      this.input.consume('reload');
      this.input.consume('wheelUp');
      this.input.consume('wheelDown');
    } else {
      // weapon selection
      for (let n = 1; n <= 3; n++) {
        if (this.input.consume(`num${n}`)) this.selectWeapon(actor, n - 1);
      }
      if (this.input.consume('reload')) this.startReload(actor);
      if (this.input.consume('altFire')) this.localAltPressed();
      if (this.input.consume('wheelUp')) this.cycleWeapon(actor, -1);
      if (this.input.consume('wheelDown')) this.cycleWeapon(actor, 1);
    }

    // Movement is allowed while the engineer/spy menus are open (only firing is
    // intercepted). Dead players don't move.
    if (actor.alive) {
      const forward = (this.input.isDown('forward') ? 1 : 0) - (this.input.isDown('back') ? 1 : 0);
      const strafe = (this.input.isDown('right') ? 1 : 0) - (this.input.isDown('left') ? 1 : 0);
      this.setWishFromYaw(actor, forward, strafe);
      if (this.input.consume('jump')) actor.wantJump = true;
      actor.crouch = this.input.isDown('crouch');
    } else {
      actor.wishX = 0; actor.wishZ = 0; actor.crouch = false;
    }
  }

  setWishFromYaw(actor, forward, strafe) {
    const len = Math.hypot(forward, strafe);
    if (len < 0.001) { actor.wishX = 0; actor.wishZ = 0; return; }
    const f = forward / len, s = strafe / len;
    const sin = Math.sin(actor.yaw), cos = Math.cos(actor.yaw);
    // forward = (-sin yaw, -cos yaw), right = (cos yaw, -sin yaw)
    actor.wishX = -sin * f + cos * s;
    actor.wishZ = -cos * f - sin * s;
  }

  getSpeed(actor) {
    let speed = actor.classDef.speed;
    if (actor.crouch) speed *= 0.42;
    if (actor.inWater) speed *= 0.6;
    if (actor.cls === 'heavy') speed *= 1 - clamp(actor.spin, 0, 1) * 0.36;
    if (actor.zoom) speed *= actor.currentWeapon.scopedSpeed || 0.55;
    if (actor.cls === 'spy' && actor.cloak) speed *= 0.9;
    if (actor.cls === 'engineer' && this.buildingSystem?.getHauled(actor.id)) speed *= 0.9;
    if (actor.hp < actor.maxHp * 0.35) speed *= 0.96;
    return speed;
  }

  /**
   * Shared first-person/bot movement. Horizontal wish direction is set in
   * world space by either input mapping or the bot controller.
   */
  moveActor(actor, dt) {
    if (!actor.alive) return;
    const L = this.level;
    const speed = this.getSpeed(actor);
    const wishLen = Math.hypot(actor.wishX, actor.wishZ);
    const targetX = wishLen > 0.01 ? (actor.wishX / wishLen) * speed : 0;
    const targetZ = wishLen > 0.01 ? (actor.wishZ / wishLen) * speed : 0;
    const accel = actor.onGround ? 14 : 4.2;
    const k = 1 - Math.exp(-accel * dt);
    actor.vel.x += (targetX - actor.vel.x) * k;
    actor.vel.z += (targetZ - actor.vel.z) * k;

    // Jump / Scout double jump
    if (actor.wantJump) {
      actor.wantJump = false;
      if (actor.onGround) {
        actor.vel.y = actor.classDef.jump || 6.4;
        actor.onGround = false;
        actor.jumpsUsed = 1;
        if (actor.isLocal) this.sfx('jump', { volume: 0.35 });
      } else if (actor.cls === 'scout' && actor.jumpsUsed < 2 && actor.jumpsUsed > 0) {
        actor.vel.y = 6.1;
        actor.jumpsUsed = 2;
        if (actor.isLocal) this.sfx('jump', { volume: 0.3, id: 'doublejump' });
      }
    }

    // Gravity is applied after jump logic so takeoff feels immediate.
    actor.vel.y -= GRAVITY * dt;

    // Horizontal move with wall collision. Break large moves into small steps so
    // neither humans nor bots tunnel through thin walls at low frame rates.
    const dx = actor.vel.x * dt, dz = actor.vel.z * dt;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.24));
    const stepX = dx / steps, stepZ = dz / steps;
    const height = actor.height;
    for (let i = 0; i < steps; i++) {
      let nx = actor.pos.x + stepX;
      let nz = actor.pos.z + stepZ;
      const resolved = L.resolveCircle(nx, nz, actor.pos.y, height, ACTOR_RADIUS);
      nx = resolved.x; nz = resolved.z;
      // Check if we would step onto a floor that is too high (a ledge without a
      // wall collider). If so, stop this step; ramps and steps are fine because
      // their height change per frame is tiny.
      const maxStepY = actor.pos.y + (actor.onGround ? 0.42 : 0.12);
      const floorAhead = L.floorHeightAt(nx, nz, maxStepY);
      if (floorAhead !== null && floorAhead > actor.pos.y + 0.44) {
        // blocked by a ledge; try to keep the other axis
        const floorX = L.floorHeightAt(nx, actor.pos.z, maxStepY);
        if (floorX === null || floorX <= actor.pos.y + 0.44) {
          nz = actor.pos.z;
        } else {
          nx = actor.pos.x;
        }
      }
      actor.pos.x = clamp(nx, -33.6, 33.6);
      actor.pos.z = clamp(nz, -61.6, 61.6);
    }

    // Vertical movement and floor snapping.
    const prevFeet = actor.pos.y;
    actor.pos.y += actor.vel.y * dt;
    // A small airborne tolerance (3.5cm) is smaller than the per-frame rise of
    // an uphill ramp at sprint speed. An airborne actor moving up a ramp could
    // then miss the ramp surface and fall through it. Use the normal step
    // height while airborne too; it only affects floors a actor is hovering
    // over, never walls.
    const stepAllowance = 0.42;
    const floor = L.floorHeightAt(actor.pos.x, actor.pos.z, prevFeet + stepAllowance);
    let grounded = false;
    if (floor !== null && actor.pos.y <= floor + 0.001) {
      if (actor.vel.y < -12.5 && !actor.inWater && actor.pos.y < floor + 0.05) {
        const impact = -actor.vel.y;
        const dmg = Math.round((impact - 12) * 6);
        if (dmg > 0 && actor.alive) {
          actor.pos.y = floor;
          actor.vel.y = 0;
          this.applyDamage(actor, dmg, null, { weapon: 'Падение', ignoreUber: true, fall: true });
        }
      }
      if (actor.alive) {
        actor.pos.y = floor;
        actor.vel.y = 0;
        grounded = true;
        actor.jumpsUsed = 0;
      }
    }
    actor.onGround = grounded;

    // Ceilings.
    const ceil = L.ceilingAt(actor.pos.x, actor.pos.z, actor.pos.y + 0.05);
    if (ceil !== null && actor.pos.y + actor.height > ceil) {
      actor.pos.y = ceil - actor.height;
      if (actor.vel.y > 0) actor.vel.y = 0;
    }
    if (!Number.isFinite(actor.pos.y)) actor.pos.y = 0;

    actor.inWater = L.isInWater(actor.pos.x, actor.pos.z, actor.pos.y);
    if (actor.inWater) {
      if (actor.afterburnTime > 0) actor.afterburnTime = 0;
      if (actor.cls === 'pyro' && actor.alive) {
        // underwater flames are extinguished; handled by disabling the flame
        // weapon in tryFire as well
      }
    }
    const planarSpeed = Math.hypot(actor.vel.x, actor.vel.z);
    actor.walkSpeed = planarSpeed;
    // Footsteps are played only for the local player to avoid a noisy wall of
    // synthetic steps from a dozen bots.
    if (actor.isLocal && grounded && planarSpeed > 1.2) {
      actor.stepTimer -= dt * Math.min(1.5, planarSpeed / 5);
      if (actor.stepTimer <= 0) {
        actor.stepTimer = 0.38;
        this.sfx('footstep', { volume: 0.3 });
      }
    }
  }

  updateBurnsAndStatus(dt) {
    for (const actor of this.actorList) {
      if (!actor.alive) continue;
      if (actor.afterburnTime > 0) {
        actor.afterburnTime -= dt;
        actor.afterburnTick = (actor.afterburnTick || 0) + dt;
        if (actor.inWater) actor.afterburnTime = 0;
        else if (actor.afterburnTick >= 0.5) {
          actor.afterburnTick = 0;
          const dmg = actor.afterburnDps * 0.5;
          if (dmg > 0) {
            // Only locally simulated actors tick their own burning damage. Remote
            // humans get burn status through network hit events.
            if (actor.isLocal || (actor.isBot && this.authority)) {
              this.applyDamage(actor, dmg, actor.afterburnOwner, { weapon: 'Ожог', afterburnTick: true, ignoreSpawnSafe: false });
            }
          }
        }
        if (actor.afterburnTime <= 0) {
          actor.afterburnTime = 0; actor.afterburnDps = 0; actor.afterburnOwner = null;
        }
      }
      if (actor.cloak) {
        actor.cloakMeter -= dt * 12.5;
        if (actor.cloakMeter <= 0) { actor.cloakMeter = 0; actor.cloak = false; }
      } else if (actor.cls === 'spy') {
        actor.cloakMeter = Math.min(100, actor.cloakMeter + dt * 8.5);
      }
      if (actor.hp > actor.maxHp) {
        if (this.time - actor.lastHealTime > 1.1) {
          actor.hp = Math.max(actor.maxHp, actor.hp - dt * 5);
        }
      }
    }
  }

  updateSpawnResupply() {
    for (const a of this.actorList) {
      if (!a.alive) continue;
      if (!(a.isLocal || (a.isBot && this.authority))) continue;
      if (this.isInOwnSpawn(a)) this.applyResupply(a);
    }
  }

  // ---------------------------------------------------------------------------
  // Visual camera + viewmodel
  // ---------------------------------------------------------------------------

  initViewmodel() {
    this.vmScene = new THREE.Scene();
    this.vmCamera = new THREE.PerspectiveCamera(VIEWMODEL_FOV, 16 / 9, 0.01, 10);
    this.vmRoot = new THREE.Group();
    this.vmSway = new THREE.Group();
    this.vmRoot.add(this.vmSway);
    this.vmScene.add(this.vmRoot);
    const hemi = new THREE.HemisphereLight(0xfff0da, 0x4b453b, 2.4);
    this.vmScene.add(hemi);
    const dir = new THREE.DirectionalLight(0xffe1bd, 2.1);
    dir.position.set(-1.2, 2.2, 1.6);
    this.vmScene.add(dir);
    const fill = new THREE.DirectionalLight(0x9cb7d6, 0.8);
    fill.position.set(1.6, 0.4, 1.8);
    this.vmScene.add(fill);

    // First-person glove/forearm, shared between stock weapons.
    this.vmArm = new THREE.Group();
    const sleeve = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.32, 0.12),
      new THREE.MeshStandardMaterial({ color: 0x4a433a, roughness: 0.95, flatShading: true }),
    );
    sleeve.position.set(0, -0.17, 0.03);
    sleeve.rotation.set(0.55, 0, -0.18);
    this.vmArm.add(sleeve);
    const glove = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.14, 0.14),
      new THREE.MeshStandardMaterial({ color: 0xbfa07e, roughness: 0.95, flatShading: true }),
    );
    glove.position.set(0, 0.02, -0.01);
    glove.rotation.set(0.2, 0, 0);
    this.vmArm.add(glove);
    this.vmArm.position.set(0.34, -0.53, 0.39);
    this.vmRoot.add(this.vmArm);
    this.vmWeapon = null;
    this.vmWeaponId = '';
  }

  setViewModelForWeapon(id, force = false) {
    if (!this.vmSway) return;
    if (!force && id === this.vmWeaponId) return;
    if (this.vmWeapon) {
      this.vmSway.remove(this.vmWeapon);
      // This viewmodel is owned by the match, not shared, so dispose geometry.
      this.vmWeapon.traverse((o) => { if (o.isMesh) o.geometry?.dispose(); });
    }
    const off = VIEW_OFFSETS[id] || VIEW_OFFSETS.pistol;
    const team = TEAMS[this.local.team];
    const model = createWeaponModel(id, { forViewModel: true, teamColor: team.color });
    model.userData.vmOff = off;
    this.vmWeapon = model;
    this.vmWeaponId = id;
    this.vmSway.add(model);
    this.applyViewModelBase();
    this.vmRaise = 0;
  }

  applyViewModelBase() {
    if (!this.vmWeapon) return;
    const off = this.vmWeapon.userData.vmOff;
    this.vmWeapon.position.set(off.x, off.y, off.z);
    this.vmWeapon.rotation.set(off.rx || 0, off.ry || 0, off.rz || 0);
    this.vmWeapon.scale.setScalar(off.scale ?? 1);
  }

  updateViewModel(dt) {
    if (!this.vmWeapon) return;
    const actor = this.local;
    const alive = actor.alive && this.phase === 'playing';
    this.vmRoot.visible = alive && !actor.zoom && !(actor.cloak && actor.cls === 'spy');
    this.vmArm.visible = alive && !actor.zoom && !(actor.cloak && actor.cls === 'spy') && this.vmWeaponId !== 'fists';
    if (!alive) return;
    this.vmRaise = Math.min(1, this.vmRaise + dt * 3.4);
    this.vmRecoil = Math.max(0, this.vmRecoil - dt * 9);
    this.vmSwayX = damp(this.vmSwayX, 0, 12, dt);
    this.vmSwayY = damp(this.vmSwayY, 0, 12, dt);
    const speed = actor.walkSpeed || 0;
    const moving = actor.onGround && speed > 0.6;
    this.vmBobPhase += dt * (moving ? 5.8 + speed * 1.1 : 1.4);
    const bobAmp = moving ? Math.min(0.018, 0.006 + speed * 0.0018) : 0.0015;
    const bobX = Math.sin(this.vmBobPhase) * bobAmp;
    const bobY = Math.abs(Math.cos(this.vmBobPhase)) * bobAmp * 0.8;
    const rise = (1 - this.vmRaise) * this.vmRaise;
    const rootY = rise * -0.28 - this.vmRecoil * 0.025;
    const rootZ = rise * -0.1 + this.vmRecoil * 0.055;
    this.vmRoot.position.set(0, rootY, 0);
    this.vmRoot.rotation.x = -this.vmRecoil * 0.038 + Math.sin(this.vmBobPhase) * 0.004 * (moving ? 1 : 0.3);
    this.vmRoot.rotation.z = -this.vmSwayX * 0.8 + bobX * 0.9;
    this.vmRoot.rotation.y = -this.vmSwayX * 1.1;
    this.vmSway.position.set(
      -this.vmSwayX * 0.28 + bobX,
      bobY - this.vmSwayY * 0.25 - 0.006,
      rootZ + Math.min(0.1, speed * 0.004),
    );
    if (this.vmWeapon) {
      const base = this.vmWeapon.userData.vmOff;
      this.vmWeapon.position.x = base.x + bobX * 0.3;
    }
    // Arm follows the weapon socket at a fixed offset.
    if (this.vmArm.visible) {
      this.vmArm.position.set(0.34 + bobX * 0.4, -0.53 + bobY * 0.4 + rootY, 0.39 + rootZ);
      this.vmArm.rotation.x = 0.0;
    }
  }

  updateCamera(dt) {
    const actor = this.local;
    const cam = this.camera;
    if (cam.rotation.order !== 'YXZ') cam.rotation.order = 'YXZ';
    if (actor.alive) {
      const eyeY = actor.pos.y + actor.eyeHeight + (actor.crouch ? -0.02 : 0);
      let shakeX = 0, shakeY = 0;
      if (this.shake > 0.0005) {
        shakeX = (Math.random() - 0.5) * this.shake * 0.09;
        shakeY = (Math.random() - 0.5) * this.shake * 0.09;
        this.shake = Math.max(0, this.shake - dt * 2.8);
      }
      // camera bob for local movement
      const moving = actor.onGround && (actor.walkSpeed || 0) > 0.7;
      this.cameraBob += dt * (moving ? 8 + (actor.walkSpeed || 0) : 2);
      const bobY = moving ? Math.sin(this.cameraBob * 2) * 0.022 : 0;
      this.recoilPitch = (this.recoilPitch || 0) * Math.exp(-9.5 * dt);
      if (Math.abs(this.recoilPitch) < 0.0002) this.recoilPitch = 0;
      cam.position.set(actor.pos.x + shakeX, eyeY + bobY + shakeY, actor.pos.z);
      cam.rotation.set(actor.pitch + this.recoilPitch + shakeY * 0.03, actor.yaw + shakeX * 0.03, 0);
      const targetFov = actor.zoom ? actor.currentWeapon.zoomFov || 26 : this.settings.fov || BASE_FOV;
      cam.fov = damp(cam.fov, targetFov, 14, dt);
      cam.updateProjectionMatrix();
    } else {
      // keep the last camera state; the class/respawn overlay covers this view
    }
  }

  emitFx(payload) {
    if (!this.isOnline) return;
    this.net?.sendFx({ ...payload, from: this.selfId });
  }

  applyFx(fx, { relayed = false } = {}) {
    if (!fx || fx.from === this.selfId) return;
    switch (fx.type) {
      case 'shot': this.fxRemoteShot(fx); break;
      case 'explosion': this.fxRemoteExplosion(fx); break;
      case 'flame': this.fxRemoteFlame(fx); break;
      case 'flag': this.applyFlagFx(fx, { local: false }); break;
      case 'death': this.handleRemoteDeathFx(fx); break;
      case 'build': this.sfx('build', { pos: fx, volume: 0.5 }); break;
      case 'uber': this.applyUberFx(fx); break;
      case 'airblast': {
        this.effects.ring(new THREE.Vector3(fx.x, fx.y, fx.z), 0x8fd2dc, 2.4, 0.35, false);
        this.sfx('flame', { x: fx.x, y: fx.y, z: fx.z, volume: 0.4, id: 'airblast' });
        break;
      }
      default: break;
    }
  }

  fxRemoteShot(fx) {
    const weapon = fx.weapon ? WEAPONS[fx.weapon] : null;
    const origin = new THREE.Vector3(fx.ox, fx.oy, fx.oz);
    const end = new THREE.Vector3(fx.ex, fx.ey, fx.ez);
    const color = fx.color ?? SHOT_COLORS[fx.weapon] ?? 0xffd28a;
    this.effects.muzzle(origin, color, 0.09);
    if (fx.tracer !== false) this.effects.tracer(origin, end, color, 0.022, 0.055);
    if (fx.hit) this.effects.impact(end, 0xffd08a, 3);
    this.sfx(fx.weapon || 'pistol', { pos: origin, volume: 0.65, farGain: 0.8 });
  }

  fxRemoteExplosion(fx) {
    const pos = new THREE.Vector3(fx.x, fx.y, fx.z);
    this.effects.explosion(pos, fx.r || 3, fx.color || 0xffb04e);
    this.sfx('explosion', { pos, volume: 0.8 });
    const d = this.local ? this.local.pos.distanceTo(pos) : 99;
    this.shake = Math.min(1.2, this.shake + Math.max(0, 1 - d / 24) * 0.8);
  }

  fxRemoteFlame(fx) {
    const pos = new THREE.Vector3(fx.x, fx.y, fx.z);
    const dir = new THREE.Vector3(fx.dx, fx.dy, fx.dz);
    this.spawnFlameVisual(pos, dir, 0.5, 3);
    // Muffled flame rumble from other Pyros.
    const d = this.local ? this.local.pos.distanceTo(pos) : 99;
    if (d < 22) this.sfx('flame', { pos, volume: 0.4, id: fx.from });
  }

  // ---------------------------------------------------------------------------
  // Main loop
  // ---------------------------------------------------------------------------

  update(dt) {
    if (this.disposed) return;
    dt = clamp(dt, 0.001, 0.05);
    this.time += dt;

    if (this.phase === 'playing') {
      this.processLocalInput(dt);
      this.moveActor(this.local, dt);
      this.updateLocalWeapon(dt);
      if (this.authority) {
        this.updateBots(dt);
        this.updateBotWeapons(dt);
      }
      this.updateBurnsAndStatus(dt);
      this.updateProjectiles(dt);
      if (this.authority) {
        this.buildingSystem?.update(dt);
        if (this.gameMode === 'koth') this.updateKoth(dt);
        else this.updateFlags(dt);
      }
      this.updateSpawnResupply();
      this.updatePickups(dt);
    } else {
      this.local.wishX = 0; this.local.wishZ = 0;
      this.updateBurnVisualsOnly(dt);
    }

    this.updateProxyMotion(dt);
    this.checkVoidFalls();
    this.updateActorVisuals(dt);
    this.updateBeams(dt);
    this.updateFlagsVisuals(dt);
    this.updateKothVisual(dt);
    this.updateGhost(dt);
    // Effects are pooled/timed transient meshes; without this tick tracers,
    // muzzle flashes and debris would stay in the world forever.
    this.effects.update(dt);
    this.updateCamera(dt);
    this.updateViewModel(dt);
    this.updateMeta(dt);
    this.updateNetwork(dt);
    this.updateAudioListener();

    if (this.roundEndEmitted && this.phase === 'ended' && this.time - this.endedAt > 1.1) {
      // nothing to do; overlay logic lives in the UI
    }
    // Let unconsumed edge inputs expire at the end of the frame.
    this.input.endFrame?.();
  }

  updateBurnVisualsOnly(dt) {
    // The round is over; burning damage no longer ticks.
  }

  updateLocalWeapon(dt) {
    const actor = this.local;
    if (!actor.alive) return;
    const hauling = actor.cls === 'engineer' && !!this.buildingSystem?.getHauled(actor.id);
    const firing = this.input.isDown('fire') && !this.buildMenuOpen && !this.spyMenuOpen && !hauling;
    this.simulateWeapon(actor, dt, { firing });
  }

  updateBotWeapons(dt) {
    for (const bot of this.bots) {
      if (!bot.alive) continue;
      this.simulateWeapon(bot, dt, { firing: bot.ctrlFire });
    }
  }

  updateAudioListener() {
    if (!this.audio?.setListener) return;
    const cam = this.camera;
    const pos = new THREE.Vector3().copy(cam.position);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    this.audio.setListener(pos, right);
  }

  updateMeta(dt) {
    // Drop stale client proxies if a browser disappears without saying goodbye.
    // While the relay itself is down nobody's state can arrive, so do not
    // mistake a relay outage for every guest leaving at once: keep their
    // proxies (and skip the "left the game" notice) until the link is back.
    const relayDown = this.isOnline && this.isHost && this.net && !this.net.connected;
    if (this.authority && this.isOnline && !relayDown) {
      for (const a of [...this.actorList]) {
        if (a.isRemote && a.lastNetAt && this.time - a.lastNetAt > 6.5) {
          if (!a.isBot) {
            this.emit('notice', { text: `Игрок ${a.name} покинул игру.`, tone: 'neutral' });
          }
          this.removeActor(a);
          this.botSyncTimer = 0;
        }
      }
    }
    // bots respawn on a timer (host only)
    if (this.authority) {
      for (const bot of this.bots) {
        if (!bot.alive && bot.respawnAt && this.time >= bot.respawnAt) {
          bot.respawnAt = 0;
          this.spawnBot(bot);
        }
      }
    }
    if (this.authority) this.ensureBots();
    // Like Team Fortress 2, the local player respawns automatically when the
    // class timer expires. The class can be changed with 1-9 while the timer
    // runs; no confirm button is required.
    if (this.phase === 'playing' && !this.local.alive && this.time >= this.local.respawnAt) {
      this.localRespawn(this.local.pendingClass || this.local.cls);
    }
    // HUD consumers read fields directly from `local` and the actor list.
  }

  updateNetwork(dt) {
    if (!this.isOnline) return;
    if (!this.net || !this.net.connected) return;
    if (this.isClient) {
      this.stateSendTimer += dt;
      if (this.stateSendTimer >= 1 / 15) {
        this.stateSendTimer = 0;
        this.sendClientState();
      }
      // host watchdog
      if (performance.now() - this.lastWorldAt > 6000 && this.netAlive) {
        this.netAlive = false;
        this.emit('netLost', { reason: 'Хост не отвечает. Комната закрыта или связь потеряна.' });
      }
    } else {
      this.worldSendTimer += dt;
      if (this.worldSendTimer >= 1 / 12) {
        this.worldSendTimer = 0;
        this.sendWorld();
        // Keep the public room-list advertisement's player count current.
        this.net.setLobbyHumans?.(
          this.actorList.filter((a) => !a.isBot).length,
          this.local.cls,
          this.local.team,
        );
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Cleanup
  // ---------------------------------------------------------------------------

  dispose() {
    this.disposed = true;
    this.audio?.play?.('click', {});
    for (const a of this.actorList) a.dispose?.();
    this.actorList.length = 0;
    this.actorMap.clear();
    this.bots.length = 0;
    if (this.kothModel) {
      this.group.remove(this.kothModel);
      this.kothModel.traverse((o) => {
        if (o.isMesh) {
          o.geometry?.dispose();
          o.material?.dispose?.();
        }
      });
      this.kothModel = null;
      this.kothVisual = null;
    }
    for (const model of Object.values(this.flagModels)) {
      this.group.remove(model);
      model.traverse((o) => { if (o.isMesh) o.geometry?.dispose(); });
    }
    for (const marker of Object.values(this.flagMarkers)) {
      this.group.remove(marker);
      marker.traverse((o) => { if (o.isMesh) o.geometry?.dispose(); });
    }
    for (const p of this.pickups) {
      this.group.remove(p.model);
      p.model.traverse((o) => { if (o.isMesh) o.geometry?.dispose(); });
    }
    for (const pr of this.projectiles.values()) {
      this.group.remove(pr.mesh);
      pr.mesh.traverse?.((o) => { if (o.isMesh) o.geometry?.dispose(); });
    }
    this.projectiles.clear();
    for (const beam of this.beams.values()) {
      this.scene.remove(beam.mesh);
      beam.mesh.geometry.dispose();
    }
    this.beams.clear();
    if (this.ghost) {
      this.group.remove(this.ghost);
      this.ghost.traverse((o) => { if (o.isMesh) o.geometry?.dispose(); });
    }
    this.buildingSystem?.dispose?.();
    this.effects?.clear();
    this.scene.remove(this.group);
    if (this.vmScene) {
      this.vmScene.traverse((o) => { if (o.isMesh) o.geometry?.dispose(); });
    }
    this.listeners = {};
    this.scene.remove(this.effects.group);
    this.effects = null;
    if (this.isOnline) {
      this.isOnline = false;
      this.emit('disposed');
    }
  }

  // ---------------------------------------------------------------------------
  // Weapons: selection, reloading and the per-frame trigger pipeline
  // ---------------------------------------------------------------------------

  localClassMenuPressed() {
    const actor = this.local;
    if (!actor.alive || this.phase !== 'playing') return;
    if (actor.cls === 'engineer') {
      if (this.buildingSystem?.getHauled(actor.id)) {
        this.emit('notice', { text: 'Сначала поставьте или разберите постройку.', tone: 'warn' });
        return;
      }
      this.toggleBuildMenu();
    } else if (actor.cls === 'spy') {
      this.spyMenuOpen = !this.spyMenuOpen;
      actor.spyMenuOpen = this.spyMenuOpen;
      this.buildMenuOpen = false;
      actor.buildMenuOpen = false;
      this.sfx('click', { volume: 0.35 });
    }
  }

  toggleBuildMenu(force = null) {
    const actor = this.local;
    if (!actor.alive || actor.cls !== 'engineer') return;
    const next = force === null ? !this.buildMenuOpen : force;
    if (next && this.buildingSystem?.getHauled(actor.id)) {
      this.emit('notice', { text: 'Сначала поставьте или разберите постройку.', tone: 'warn' });
      return;
    }
    this.buildMenuOpen = next;
    actor.buildMenuOpen = next;
    if (next) {
      this.spyMenuOpen = false;
      actor.spyMenuOpen = false;
      this.buildSelection = clamp(this.buildSelection || 0, 0, BUILD_MENU.length - 1);
      actor.buildSelection = this.buildSelection;
    }
    this.sfx('click', { volume: 0.35 });
  }

  localDisguise(cls) {
    const actor = this.local;
    if (!actor.alive || actor.cls !== 'spy') return;
    if (!CLASSES[cls]) return;
    actor.disguise = { team: opposite(actor.team), cls };
    this.spyMenuOpen = false;
    actor.spyMenuOpen = false;
    this.sfx('click', { volume: 0.45 });
  }

  selectWeapon(actor, index) {
    if (!actor.alive) return;
    const weapons = actor.classDef.weapons;
    if (index < 0 || index >= weapons.length) return;
    if (index === actor.weaponIndex) return;
    actor.weaponIndex = index;
    actor.nextWeaponAt = this.time + 0.22;
    actor.reloadLeft = 0;
    actor.reloadWeapon = null;
    actor.zoom = false;
    actor.sniperCharge = 0;
    actor.spin = 0;
    actor.healTargetId = null;
    if (actor.isLocal) {
      this.setViewModelForWeapon(actor.currentWeaponId, false);
      this.vmRaise = 0.0;
      this.vmRecoil = 0.25;
      this.sfx('click', { volume: 0.25 });
    }
  }

  cycleWeapon(actor, direction) {
    if (!actor.alive) return;
    const n = actor.classDef.weapons.length;
    let idx = actor.weaponIndex;
    for (let i = 0; i < n; i++) {
      idx = (idx + direction + n) % n;
      if (idx !== actor.weaponIndex) break;
    }
    this.selectWeapon(actor, idx);
  }

  startReload(actor) {
    if (!actor.alive) return false;
    const wid = actor.currentWeaponId;
    const def = WEAPONS[wid];
    const st = actor.ammo[wid];
    if (!st || !def || !def.mag || def.type === 'minigun' || def.type === 'flame' || def.type === 'beam' || def.type === 'melee') return false;
    if (actor.reloadLeft > 0) return false;
    if (st.clip >= def.mag || st.reserve <= 0) return false;
    actor.reloadLeft = def.reload || 1;
    actor.reloadWeapon = wid;
    actor.zoom = false;
    actor.sniperCharge = 0;
    if (actor.isLocal) this.sfx('click', { volume: 0.22, id: 'reload' });
    return true;
  }

  finishReload(actor) {
    const wid = actor.reloadWeapon || actor.currentWeaponId;
    const def = WEAPONS[wid];
    const st = actor.ammo[wid];
    if (def && st) {
      const need = (def.mag || 0) - st.clip;
      const take = Math.min(need, st.reserve);
      st.clip += take;
      st.reserve -= take;
    }
    actor.reloadLeft = 0;
    actor.reloadWeapon = null;
  }

  simulateWeapon(actor, dt, { firing = false } = {}) {
    if (!actor.alive) {
      actor.spin = 0;
      actor.healTargetId = null;
      return;
    }
    const wid = actor.currentWeaponId;
    const def = WEAPONS[wid];
    const st = actor.ammo[wid];
    if (!def || !st) return;

    if (actor.reloadLeft > 0) {
      actor.reloadLeft -= dt;
      if (actor.reloadLeft <= 0) this.finishReload(actor);
      // A weapon cannot fire while reloading. Spin down heavy while reloading
      // (the minigun doesn't reload, so this mostly matters for other classes).
      if (actor.spin > 0) actor.spin = Math.max(0, actor.spin - dt * 2);
      return;
    }
    if (actor.nextWeaponAt > this.time) return;

    switch (def.type) {
      case 'minigun': {
        if (firing && st.clip > 0 && !actor.inWater) actor.spin = Math.min(1, actor.spin + dt / (def.spinUp || 0.75));
        else actor.spin = Math.max(0, actor.spin - dt * 1.6);
        if (firing && actor.spin >= 0.985) this.tryFire(actor);
        actor.healTargetId = null;
        break;
      }
      case 'flame': {
        actor.spin = Math.max(0, actor.spin - dt * 2);
        actor.healTargetId = null;
        if (firing) this.tryFire(actor);
        break;
      }
      case 'beam': {
        // The Medi Gun is automatic: keep it on the ally under the crosshair.
        actor.spin = 0;
        this.updateMedigun(actor, dt);
        break;
      }
      case 'sniper': {
        actor.spin = 0;
        actor.healTargetId = null;
        if (actor.zoom && actor.reloadLeft <= 0) {
          actor.sniperCharge = Math.min(1, actor.sniperCharge + dt / (def.chargeTime || 2));
        } else if (!actor.zoom) {
          actor.sniperCharge = 0;
        }
        if (firing) this.tryFire(actor);
        break;
      }
      default: {
        actor.spin = Math.max(0, actor.spin - dt * 2);
        actor.healTargetId = null;
        if (firing) this.tryFire(actor);
        break;
      }
    }
  }

  tryFire(actor) {
    if (!actor.alive || this.phase !== 'playing') return false;
    if (this.time < actor.nextFire || this.time < actor.nextWeaponAt) return false;
    if (actor.reloadLeft > 0) return false;
    const wid = actor.currentWeaponId;
    const def = WEAPONS[wid];
    const st = actor.ammo[wid];
    if (!def || !st) return false;

    if (def.type === 'beam') return false;

    if (def.type === 'melee') {
      this.fireMelee(actor, def, wid);
      actor.nextFire = this.time + def.fireDelay;
      return true;
    }

    if (def.type === 'sapper') {
      const did = this.fireSapper(actor, def, wid);
      actor.nextFire = this.time + def.fireDelay;
      return did;
    }

    if (def.type === 'projectile') {
      if (st.clip <= 0) {
        if (st.reserve > 0) this.startReload(actor);
        return false;
      }
      st.clip -= 1;
      actor.stats.shots = (actor.stats.shots || 0) + 1;
      this.fireProjectile(actor, def, wid);
      actor.nextFire = this.time + def.fireDelay;
      this.breakStealth(actor);
      this.afterShot(actor, def, wid, st);
      return true;
    }

    if (def.type === 'flame') {
      if (st.clip <= 0) return false;
      if (actor.inWater) return false;
      const cost = (def.fuelPerSec || 12) * (def.fireDelay || 0.05);
      if (st.clip < cost * 0.25) return false;
      st.clip = Math.max(0, st.clip - cost);
      actor.stats.shots = (actor.stats.shots || 0) + 1;
      this.fireFlame(actor, def, wid);
      actor.nextFire = this.time + def.fireDelay;
      this.breakStealth(actor);
      return true;
    }

    if (def.type === 'minigun') {
      if (st.clip <= 0) return false;
      if (actor.spin < 0.985) return false;
      st.clip -= 1;
      actor.stats.shots = (actor.stats.shots || 0) + 1;
      this.fireHitscan(actor, def, wid, { charge: 0 });
      actor.nextFire = this.time + def.fireDelay;
      this.breakStealth(actor);
      this.afterShot(actor, def, wid, st);
      return true;
    }

    if (def.type === 'sniper') {
      if (st.clip <= 0) {
        if (st.reserve > 0) this.startReload(actor);
        return false;
      }
      st.clip -= 1;
      actor.stats.shots = (actor.stats.shots || 0) + 1;
      const charge = actor.zoom ? actor.sniperCharge : 0;
      this.fireHitscan(actor, def, wid, { charge });
      actor.zoom = false;
      actor.sniperCharge = 0;
      actor.nextFire = this.time + def.fireDelay;
      this.breakStealth(actor);
      this.afterShot(actor, def, wid, st);
      return true;
    }

    // Hitscan weapons (scattergun, pistol, shotgun, SMG, revolver)
    if (st.clip <= 0) {
      if (st.reserve > 0) this.startReload(actor);
      return false;
    }
    st.clip -= 1;
    actor.stats.shots = (actor.stats.shots || 0) + 1;
    this.fireHitscan(actor, def, wid, { charge: 0 });
    actor.nextFire = this.time + def.fireDelay;
    this.breakStealth(actor);
    this.afterShot(actor, def, wid, st);
    return true;
  }

  afterShot(actor, def, wid, st) {
    this.vmRecoil = Math.min(1, this.vmRecoil + (def.type === 'minigun' || def.type === 'flame' ? 0.16 : 0.55));
    actor.hipRecoil = 1;
    if (actor.isLocal) {
      // A tiny camera kick is applied in updateCamera via this.recoilPitch.
      this.recoilPitch = (this.recoilPitch || 0) + (def.type === 'minigun' ? 0.0035 : 0.012);
    }
    if (actor.character && !actor.isLocal) actor.character.triggerRecoil();
    if (def.mag && st && st.clip <= 0 && st.reserve > 0) {
      this.startReload(actor);
    }
  }

  alternateFire(actor) {
    if (!actor.alive || this.phase !== 'playing') return;
    const def = actor.currentWeapon;
    if (def.type === 'sniper') {
      if (actor.nextWeaponAt > this.time) return;
      actor.zoom = !actor.zoom;
      actor.sniperCharge = 0;
      this.sfx('click', { volume: 0.3, id: 'scope' });
    } else if (def.type === 'flame') {
      this.airblast(actor);
    } else if (actor.cls === 'spy') {
      this.toggleCloak(actor);
    } else if (def.type === 'projectile' && def.projectile === 'sticky') {
      this.detonateStickies(actor);
    } else if (def.type === 'beam') {
      this.useUber(actor);
    }
  }

  localAltPressed() {
    const actor = this.local;
    if (actor && actor.alive && actor.cls === 'engineer' && this.buildingSystem) {
      if (this.buildingSystem.getHauled(actor.id)) {
        this.buildingSystem.requestDemolishCarried(actor);
        return;
      }
      // Aim at an own building within arm's reach: RMB packs it up for moving.
      const b = this.buildingSystem.findBuildingInFront(actor, 2.8, 0.12);
      if (b) {
        if (b.team !== actor.team || b.ownerId !== actor.id) {
          this.emit('notice', { text: 'Это чужая постройка.', tone: 'warn' });
          return;
        }
        if (b.sapped) {
          this.emit('notice', { text: 'Постройку глушит сапёр — сначала снимите его.', tone: 'warn' });
          return;
        }
        if (this.buildingSystem.requestHaul(actor, b)) return;
        this.emit('notice', { text: 'Не удалось снять постройку.', tone: 'warn' });
        return;
      }
    }
    this.alternateFire(actor);
  }

  toggleCloak(actor) {
    if (actor.cls !== 'spy' || !actor.alive) return;
    if (actor.cloak) {
      actor.cloak = false;
      return;
    }
    if (actor.cloakMeter < 8) return;
    if (actor.carryingFlag) return;
    actor.cloak = true;
    actor.cloakMeter = Math.max(0, actor.cloakMeter - 0.01);
    if (actor.isLocal) this.sfx('sapper', { volume: 0.28, id: 'cloak' });
  }

  breakStealth(actor) {
    if (actor.cls !== 'spy') return;
    actor.cloak = false;
    if (actor.disguise) actor.disguise = null;
    if (actor.zoom) actor.zoom = false;
  }

  updateMedigun(actor, dt) {
    const def = actor.currentWeapon;
    if (def.type !== 'beam') { actor.healTargetId = null; return; }
    const target = this.findHealTarget(actor);
    const wid = actor.currentWeaponId;
    if (!target) {
      actor.healTargetId = null;
      return;
    }
    actor.healTargetId = target.id;
    target.lastHealTime = this.time;
    const before = target.hp;
    const allowedMax = target.maxHp * 1.5;
    const amount = Math.min(def.healRate * dt, Math.max(0, allowedMax - target.hp));
    if (amount > 0) {
      actor.stats.healing = (actor.stats.healing || 0) + amount;
      this.routeHeal(target, amount, actor);
    }
    if (actor.uberCharge < 100 && actor.uberTimer <= 0) {
      actor.uberCharge = Math.min(100, actor.uberCharge + def.uberRate * dt);
    }
    if (actor.isLocal) {
      this.sfx('medigun', { volume: 0.14, id: 'heal' });
    }
    // Heal sparkles are world-space effects for onlookers. For the healed local
    // player a sparkle spawns right in front of the camera and reads as a huge
    // floating octahedron, so only the beam is shown to them.
    if (target !== this.local && Math.random() < dt * 7) {
      this.effects.healBeamPulse(new THREE.Vector3(target.pos.x, target.pos.y + target.height * 0.65, target.pos.z), TEAMS[actor.team].color);
    }
  }

  findHealTarget(actor) {
    const def = actor.currentWeapon;
    if (!def) return null;
    const eye = this._tmp1.set(actor.pos.x, actor.pos.y + actor.eyeHeight, actor.pos.z);
    const dir = this._tmp2.copy(this.getAimDir(actor, this._tmp3));
    const cosCone = Math.cos(def.cone || 0.2);
    let best = null, bestScore = Infinity;
    for (const a of this.actorList) {
      if (!a.alive || a === actor || a.team !== actor.team) continue;
      const cx = a.pos.x, cy = a.pos.y + a.height * 0.6, cz = a.pos.z;
      const vx = cx - eye.x, vy = cy - eye.y, vz = cz - eye.z;
      const dist = Math.hypot(vx, vy, vz);
      if (dist > (def.range || 14) || dist < 0.05) continue;
      const dot = (vx * dir.x + vy * dir.y + vz * dir.z) / dist;
      if (dot < cosCone) continue;
      if (!this.hasLineOfSight(eye, new THREE.Vector3(cx, cy, cz), dist)) continue;
      // Prefer the teammate closest to the crosshair, then the more injured one.
      const score = (1 - dot) * 100 + (a.hp / a.maxHp) * 2;
      if (score < bestScore) { bestScore = score; best = a; }
    }
    return best;
  }

  useUber(actor) {
    if (actor.uberCharge < 100 || actor.uberTimer > 0) return false;
    const def = actor.currentWeapon;
    if (def.type !== 'beam') return false;
    actor.uberCharge = 0;
    actor.uberTimer = 8;
    const target = actor.healTargetId ? this.getActor(actor.healTargetId) : null;
    if (target) this.routeUber(target, 8, actor);
    const fx = { type: 'uber', x: actor.pos.x, y: actor.pos.y + 1.2, z: actor.pos.z, team: actor.team, targetId: target?.id || null };
    this.sfx('uber', { volume: 0.8 });
    this.applyUberFx(fx);
    if (this.isOnline) this.emitFx(fx);
    return true;
  }

  applyUber(target, duration) {
    if (!target || !target.alive) return;
    target.uberTimer = Math.max(target.uberTimer || 0, duration);
    this.effects.ring(target.pos.clone().add(new THREE.Vector3(0, 0.08, 0)), TEAMS[target.team].color, 2.0, 0.5);
  }

  applyUberFx(fx) {
    if (!fx) return;
    const target = fx.targetId ? this.getActor(fx.targetId) : null;
    const pos = target ? target.pos : new THREE.Vector3(fx.x, fx.y, fx.z);
    this.effects.ring(pos.clone().add(new THREE.Vector3(0, 0.1, 0)), TEAMS[fx.team]?.color || 0xffffff, 2.4, 0.7);
    this.sfx('uber', { pos, volume: 0.7 });
  }

  airblast(actor) {
    if (actor.cls !== 'pyro' || !actor.alive) return;
    if (actor.nextAltAt && this.time < actor.nextAltAt) return;
    const wid = actor.currentWeaponId;
    const def = actor.currentWeapon;
    if (def.type !== 'flame') return;
    const st = actor.ammo[wid];
    if (!st || st.clip < 20) return;
    st.clip -= 20;
    actor.nextAltAt = this.time + 0.8;
    const eye = this._tmp1.set(actor.pos.x, actor.pos.y + actor.eyeHeight, actor.pos.z);
    const dir = this._tmp2.copy(this.getAimDir(actor, this._tmp3));
    const cosCone = Math.cos(0.55);
    const range = 7.0;
    // Push enemies away.
    for (const target of this.actorList) {
      if (!target.alive || target.team === actor.team) continue;
      const tx = target.pos.x - eye.x, ty = target.pos.y + target.height * 0.55 - eye.y, tz = target.pos.z - eye.z;
      const d = Math.hypot(tx, ty, tz);
      if (d > range || d < 0.05) continue;
      const dot = (tx * dir.x + ty * dir.y + tz * dir.z) / d;
      if (dot < cosCone) continue;
      if (!this.hasLineOfSight(eye, new THREE.Vector3(target.pos.x, target.pos.y + target.height * 0.6, target.pos.z), d)) continue;
      const upBoost = target.onGround ? 2.2 : 0.8;
      const knock = new THREE.Vector3(tx / d, 0.55 + upBoost / 8, tz / d).multiplyScalar(9.5);
      this.routeDamage(target, 0, { knock, airblast: true, weaponId: wid, weapon: 'Воздушный толчок' }, this.attackerInfo(actor));
    }
    // Extinguish teammates.
    for (const ally of this.actorList) {
      if (!ally.alive || ally.team !== actor.team) continue;
      const dx = ally.pos.x - eye.x, dz = ally.pos.z - eye.z;
      const d = Math.hypot(dx, dz);
      if (d < range + 1.5 && ally.afterburnTime > 0) {
        ally.afterburnTime = 0; ally.afterburnDps = 0; ally.afterburnOwner = null;
      }
    }
    // Reflect live projectiles. Only projectiles simulated by this browser are
    // reflected; remote-only visual shots are not authoritative here.
    for (const p of this.projectiles.values()) {
      if (p.ownerId === actor.id || p.team === actor.team) continue;
      if (p.def.type !== 'projectile') continue;
      if (p.attached) continue;
      const tx = p.pos.x - eye.x, ty = p.pos.y - eye.y, tz = p.pos.z - eye.z;
      const d = Math.hypot(tx, ty, tz);
      if (d > range || d < 0.05) continue;
      const dot = (tx * dir.x + ty * dir.y + tz * dir.z) / d;
      if (dot < cosCone - 0.1) continue;
      p.ownerId = actor.id;
      p.team = actor.team;
      p.owner = actor;
      const speed = p.vel.length();
      const nx = p.vel.x - 2 * (p.vel.x * dir.x + p.vel.y * dir.y + p.vel.z * dir.z) * dir.x;
      const ny = p.vel.y - 2 * (p.vel.x * dir.x + p.vel.y * dir.y + p.vel.z * dir.z) * dir.y;
      const nz = p.vel.z - 2 * (p.vel.x * dir.x + p.vel.y * dir.y + p.vel.z * dir.z) * dir.z;
      p.vel.set(nx, Math.max(1.5, ny), nz).normalize().multiplyScalar(Math.max(24, speed * 1.12));
      p.reflectedBy = actor.id;
      p.age = Math.min(p.age, 0.2);
    }
    this.breakStealth(actor);
    this.effects.ring(eye.clone().addScaledVector(dir, 2.2), 0x8fd2dc, 2.6, 0.35, false);
    this.sfx('flame', { volume: 0.45, id: 'airblast' });
    if (this.isOnline) this.net?.sendFx({ type: 'airblast', x: actor.pos.x, y: actor.pos.y + 1.2, z: actor.pos.z, team: actor.team, from: actor.id });
  }

  detonateStickies(actor) {
    const owned = [];
    for (const p of this.projectiles.values()) {
      if (p.ownerId === actor.id && p.def.projectile === 'sticky' && p.attached && this.time >= p.armedAt) owned.push(p);
    }
    if (!owned.length) return;
    for (const p of owned) {
      if (!this.projectiles.has(p.id)) continue;
      this.explodeProjectile(p, null);
    }
  }

  // ---------------------------------------------------------------------------
  // Engineer build ghost (the building itself lives in BuildingSystem)
  // ---------------------------------------------------------------------------

  getBuildPlacement() {
    const actor = this.local;
    if (!actor.alive) return null;
    const eye = new THREE.Vector3(actor.pos.x, actor.pos.y + actor.eyeHeight, actor.pos.z);
    const dir = this.getAimDir(actor, new THREE.Vector3());
    const hit = this.level.raycast(eye, dir, 9.5);
    if (!hit || hit.normal.y < 0.55) return null;
    const p = eye.clone().addScaledVector(dir, hit.distance);
    const fy = this.level.floorHeightAt(p.x, p.z, p.y + 0.45);
    if (fy === null || Math.abs(fy - p.y) > 0.8) return null;
    if (this.level.isInWater(p.x, p.z, fy - 0.1)) return null;
    const dx = p.x - actor.pos.x, dz = p.z - actor.pos.z;
    if (dx * dx + dz * dz > 8.5 * 8.5) return null;
    return { x: p.x, y: fy, z: p.z };
  }

  ensureGhost() {
    if (this.ghost) return;
    const root = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: 0x7fe08b, transparent: true, opacity: 0.55, depthWrite: false });
    const matBad = new THREE.MeshBasicMaterial({ color: 0xe86b62, transparent: true, opacity: 0.48, depthWrite: false });
    const sentry = new THREE.Group();
    sentry.add(new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.4, 0.2, 8), mat).translateY(0.1));
    sentry.add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.42, 0.45), mat).translateY(0.5));
    sentry.add(new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.65, 6), mat).rotateX(Math.PI / 2).translateY(0.52).translateZ(-0.4));
    const dispenser = new THREE.Group();
    dispenser.add(new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.8, 0.5), mat).translateY(0.4));
    dispenser.add(new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.4, 8), mat).translateX(-0.18).translateY(0.95).translateZ(0.1));
    dispenser.add(new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.4, 8), mat).translateX(0.18).translateY(0.95).translateZ(0.1));
    const teleport = new THREE.Group();
    teleport.add(new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.58, 0.12, 10), mat).translateY(0.06));
    teleport.add(new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.05, 4, 12), mat).rotateX(Math.PI / 2).translateY(0.18));
    const exit = new THREE.Group();
    exit.add(new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.58, 0.12, 10), mat).translateY(0.06));
    exit.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.4, 0.1), mat).translateX(-0.45).translateY(0.75).translateZ(0.15));
    exit.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.4, 0.1), mat).translateX(0.45).translateY(0.75).translateZ(0.15));
    exit.add(new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.1, 0.12), mat).translateY(1.47).translateZ(0.15));
    root.add(sentry, dispenser, teleport, exit);
    root.userData.parts = { sentry, dispenser, tele_entrance: teleport, tele_exit: exit };
    const meshes = [];
    root.traverse((o) => { if (o.isMesh) meshes.push(o); });
    root.userData.meshes = meshes;
    root.userData.matOk = mat;
    root.userData.matBad = matBad;
    root.visible = false;
    this.group.add(root);
    this.ghost = root;
    this.ghostMeshes = meshes;
  }

  updateGhost() {
    const actor = this.local;
    const hauled = actor.cls === 'engineer' ? this.buildingSystem?.getHauled(actor.id) : null;
    const show = (this.buildMenuOpen || !!hauled) && actor.alive && actor.cls === 'engineer' && this.phase === 'playing';
    if (!show) {
      if (this.ghost) this.ghost.visible = false;
      this.ghostValidity = false;
      return;
    }
    this.ensureGhost();
    const type = hauled ? hauled.type : BUILD_MENU[clamp(this.buildSelection, 0, BUILD_MENU.length - 1)];
    this.ghostType = type;
    const target = this.getBuildPlacement();
    for (const [key, group] of Object.entries(this.ghost.userData.parts)) group.visible = key === type;
    if (!target) {
      this.ghost.visible = false;
      this.ghostValidity = false;
      return;
    }
    const ok = this.buildingSystem.canPlace(actor, type, target.x, target.z) && (!!hauled || actor.metal >= BUILDABLES[type].cost);
    this.ghostValidity = ok;
    this.ghost.visible = true;
    this.ghost.position.set(target.x, target.y + 0.02, target.z);
    this.ghost.rotation.y = actor.yaw;
    const mat = ok ? this.ghost.userData.matOk : this.ghost.userData.matBad;
    for (const m of this.ghostMeshes) m.material = mat;
  }

  confirmBuildPlacement() {
    const actor = this.local;
    if (!actor.alive || actor.cls !== 'engineer') return;
    const hauled = this.buildingSystem?.getHauled(actor.id) || null;
    const type = hauled ? hauled.type : BUILD_MENU[clamp(this.buildSelection, 0, BUILD_MENU.length - 1)];
    const target = this.getBuildPlacement();
    if (!target) { this.sfx('click', { volume: 0.3, id: 'buildfail' }); return; }
    if (!this.buildingSystem.canPlace(actor, type, target.x, target.z)) {
      this.emit('notice', { text: 'Здесь нельзя построить', tone: 'warn' });
      this.sfx('click', { volume: 0.3, id: 'buildfail' });
      return;
    }
    if (hauled) {
      // Relocating an existing building is free: it keeps its level, health and
      // construction progress and does not cost metal again.
      if (this.time < (actor.nextBuildAt || 0)) return;
      actor.nextBuildAt = this.time + 0.35;
      const ok = this.buildingSystem.requestPlaceCarried(actor, target.x, target.y, target.z, actor.yaw);
      if (ok) this.vmRecoil = Math.min(1, this.vmRecoil + 0.3);
      return;
    }
    const cost = BUILDABLES[type].cost;
    if (actor.metal < cost) {
      this.emit('notice', { text: 'Недостаточно металла', tone: 'warn' });
      this.sfx('click', { volume: 0.3, id: 'buildfail' });
      return;
    }
    if (this.time < (actor.nextBuildAt || 0)) return;
    actor.nextBuildAt = this.time + 0.35;
    const ok = this.buildingSystem.requestBuild(actor, type, target.x, target.y, target.z, actor.yaw);
    if (ok) this.vmRecoil = Math.min(1, this.vmRecoil + 0.3);
  }

  updateActorVisibility() {
    // Cheap immediate pass; full appearance/cloak logic runs every frame in
    // updateActorVisuals.
    for (const a of this.actorList) {
      if (a.isLocal) a.character.root.visible = false;
      else a.character.root.visible = a.alive;
    }
  }

  // ---------------------------------------------------------------------------
  // Aim helpers, hitscan and flames
  // ---------------------------------------------------------------------------

  getAimDir(actor, out = new THREE.Vector3()) {
    const cp = Math.cos(actor.pitch), sp = Math.sin(actor.pitch);
    const sy = Math.sin(actor.yaw), cy = Math.cos(actor.yaw);
    return out.set(-sy * cp, sp, -cy * cp);
  }

  getMuzzlePos(actor, dir) {
    const e = actor.pos;
    const rx = Math.cos(actor.yaw), rz = -Math.sin(actor.yaw);
    const fwd = 0.62;
    const right = 0.16;
    const down = 0.11;
    return new THREE.Vector3(
      e.x + dir.x * fwd + rx * right,
      e.y + actor.eyeHeight + dir.y * fwd - down,
      e.z + dir.z * fwd + rz * right,
    );
  }

  randomSpread(dir, spreadDeg) {
    if (!spreadDeg) return dir.clone();
    const angle = Math.random() * Math.PI * 2;
    const mag = Math.tan((spreadDeg * Math.PI) / 180) * Math.sqrt(Math.random());
    const rx = -dir.z, ry = 0, rz = dir.x;
    const rl = Math.hypot(rx, ry, rz) || 1;
    const nx = rx / rl, ny = ry / rl, nz = rz / rl;
    const ux = ny * dir.z - nz * dir.y;
    const uy = nz * dir.x - nx * dir.z;
    const uz = nx * dir.y - ny * dir.x;
    const out = new THREE.Vector3(
      dir.x + nx * Math.cos(angle) * mag + ux * Math.sin(angle) * mag,
      dir.y + ny * Math.cos(angle) * mag + uy * Math.sin(angle) * mag,
      dir.z + nz * Math.cos(angle) * mag + uz * Math.sin(angle) * mag,
    );
    return out.normalize();
  }

  randomCone(dir, maxAngle, minAngle = 0) {
    const phi = Math.random() * Math.PI * 2;
    const theta = minAngle + Math.random() * (maxAngle - minAngle);
    const rx = -dir.z, rz = dir.x;
    const rl = Math.hypot(rx, rz) || 1;
    const nx = rx / rl, nz = rz / rl;
    const ux = -nz * dir.y, uy = nz * dir.x - nx * dir.z, uz = nx * dir.y;
    const s = Math.sin(theta), c = Math.cos(theta);
    return new THREE.Vector3(
      dir.x * c + (nx * Math.cos(phi) + ux * Math.sin(phi)) * s,
      dir.y * c + uy * Math.sin(phi) * s,
      dir.z * c + (nz * Math.cos(phi) + uz * Math.sin(phi)) * s,
    ).normalize();
  }

  damageFalloff(distance, def) {
    if (!def.falloffEnd || distance <= (def.falloffStart || 0)) return 1;
    if (distance >= def.falloffEnd) return def.falloffMin ?? 0.5;
    const t = (distance - (def.falloffStart || 0)) / (def.falloffEnd - (def.falloffStart || 0));
    return 1 + ((def.falloffMin ?? 0.5) - 1) * t;
  }

  hasLineOfSight(from, to, dist = null) {
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    const d = dist ?? Math.hypot(dx, dy, dz);
    if (d < 0.05) return true;
    const inv = 1 / d;
    const hit = this.level.raycast(from, new THREE.Vector3(dx * inv, dy * inv, dz * inv), d);
    return !hit || hit.distance >= d - 0.35;
  }

  rayActorHit(target, origin, dir, maxT = 200) {
    const mult = classHeightMult(target.cls);
    const headY = target.pos.y + target.height - 0.17 * mult;
    const headR = 0.23 * mult;
    const tHead = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z,
      target.pos.x, headY, target.pos.z, headR, maxT);
    const bodyTop = target.pos.y + target.height - 0.3 * mult;
    const bodyBottom = target.pos.y + 0.28 * mult;
    const bodyR = target.cls === 'heavy' ? 0.43 : target.cls === 'scout' ? 0.29 : 0.34;
    const tBody = rayCapsule(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z,
      target.pos.x, bodyBottom, target.pos.z, target.pos.x, bodyTop, target.pos.z, bodyR, maxT);
    if (tHead === null && tBody === null) return null;
    const t = tHead !== null && (tBody === null || tHead <= tBody + 0.03) ? tHead : tBody;
    return { t, head: tHead !== null && (tBody === null || tHead <= tBody + 0.03) };
  }

  rayBuildingHit(b, origin, dir, maxT = 200) {
    const center = new THREE.Vector3(b.x, b.y + 0.6, b.z);
    const radius = b.type === 'tele_entrance' || b.type === 'tele_exit' ? 0.48 : 0.6;
    const t = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, center.x, center.y, center.z, radius, maxT);
    return t === null ? null : { t, point: new THREE.Vector3(origin.x + dir.x * t, origin.y + dir.y * t, origin.z + dir.z * t) };
  }

  findHitscanHit(actor, origin, dir, range) {
    const worldHit = this.level.raycast(origin, dir, range);
    let bestDist = worldHit ? worldHit.distance : range;
    let result = worldHit ? {
      kind: 'world', distance: worldHit.distance,
      point: new THREE.Vector3(origin.x + dir.x * worldHit.distance, origin.y + dir.y * worldHit.distance, origin.z + dir.z * worldHit.distance),
    } : null;
    for (const target of this.actorList) {
      if (target === actor || !target.alive || target.team === actor.team) continue;
      // A little cheap rejection before the capsule test.
      const tx = target.pos.x - origin.x, ty = target.pos.y + 0.9 - origin.y, tz = target.pos.z - origin.z;
      const along = tx * dir.x + ty * dir.y + tz * dir.z;
      if (along < -0.5 || along > bestDist + 1.2) continue;
      const h = this.rayActorHit(target, origin, dir, bestDist);
      if (h && h.t < bestDist) {
        bestDist = h.t;
        result = {
          kind: 'actor', target, distance: h.t, head: h.head,
          point: new THREE.Vector3(origin.x + dir.x * h.t, origin.y + dir.y * h.t, origin.z + dir.z * h.t),
        };
      }
    }
    if (this.buildingSystem) {
      for (const b of this.buildingSystem.buildings.values()) {
        if (b.team === actor.team) continue;
        const h = this.rayBuildingHit(b, origin, dir, bestDist);
        if (h && h.t < bestDist) {
          bestDist = h.t;
          result = { kind: 'building', target: b, distance: h.t, head: false, point: h.point };
        }
      }
    }
    return result;
  }

  fireHitscan(actor, def, wid, { charge = 0 } = {}) {
    const range = def.range || 60;
    const pelletCount = def.pellets || 1;
    const eye = new THREE.Vector3(actor.pos.x, actor.pos.y + actor.eyeHeight, actor.pos.z);
    const dir = this.getAimDir(actor, new THREE.Vector3());
    const muzzle = this.getMuzzlePos(actor, dir);
    const color = SHOT_COLORS[wid] || 0xffd28a;
    const actorHits = new Map();
    const buildingHits = new Map();
    let firstEnd = null;
    let anyHit = false;
    let anyHead = false;
    let firstImpact = null;
    let worldImpacts = 0;
    const soundPos = actor.isLocal ? null : eye;
    const crit = def.type === 'sniper' && charge > 0 ? false : false;
    const base = def.type === 'sniper' ? def.damage + ((def.maxDamage ?? def.damage) - def.damage) * charge : def.damage;

    for (let i = 0; i < pelletCount; i++) {
      const pdir = pelletCount > 1 || def.spread ? this.randomSpread(dir, def.spread || 0) : dir;
      const hit = this.findHitscanHit(actor, eye, pdir, range);
      const end = hit ? hit.point : new THREE.Vector3(eye.x + pdir.x * range, eye.y + pdir.y * range, eye.z + pdir.z * range);
      if (!firstEnd) firstEnd = end;
      this.effects.tracer(muzzle, end, color, pelletCount > 3 ? 0.013 : 0.022, 0.055);
      if (hit) {
        anyHit = true;
        if (hit.kind === 'actor') {
          let dmg = base * this.damageFalloff(hit.distance, def);
          if (hit.head) {
            anyHead = true;
            if (def.type === 'sniper') dmg *= def.headMult || 3;
          }
          const key = hit.target.id;
          const cur = actorHits.get(key) || { target: hit.target, amount: 0, head: false };
          cur.amount += dmg;
          cur.head = cur.head || hit.head;
          actorHits.set(key, cur);
        } else if (hit.kind === 'building') {
          const key = hit.target.id;
          const cur = buildingHits.get(key) || { building: hit.target, amount: 0 };
          cur.amount += base * this.damageFalloff(hit.distance, def);
          buildingHits.set(key, cur);
        } else if (hit.kind === 'world') {
          if (worldImpacts < 2) {
            this.effects.impact(hit.point, 0xffd28a, 3);
            worldImpacts++;
          }
          if (!firstImpact) firstImpact = hit.point;
        }
      }
    }

    this.effects.muzzle(muzzle, color, 0.085);
    this.sfx(def.sound, { pos: soundPos, volume: actor.isLocal ? 0.6 : 0.62, id: actor.id });
    if (actorHits.size || buildingHits.size) actor.stats.hits = (actor.stats.hits || 0) + 1;
    const info = this.attackerInfo(actor);
    const critShot = anyHead && def.type === 'sniper';
    for (const { target, amount, head } of actorHits.values()) {
      this.routeDamage(target, amount, { weaponId: wid, weapon: def.name, headshot: head, crit: critShot }, info);
    }
    for (const { building, amount } of buildingHits.values()) {
      this.routeBuildingDamage(building, amount, info, { weaponId: wid, weapon: def.name });
    }
    if (actor.isLocal && (actorHits.size || buildingHits.size)) {
      this.emit('hit', { crit: critShot, head: anyHead });
      this.sfx('hit', { volume: 0.25 });
    }
    if (this.isOnline) {
      this.emitFx({
        type: 'shot', weapon: wid, ox: muzzle.x, oy: muzzle.y, oz: muzzle.z,
        ex: firstEnd.x, ey: firstEnd.y, ez: firstEnd.z, hit: anyHit, tracer: true, color,
      });
    }
  }

  fireFlame(actor, def, wid) {
    const eye = new THREE.Vector3(actor.pos.x, actor.pos.y + actor.eyeHeight, actor.pos.z);
    const dir = this.getAimDir(actor, new THREE.Vector3());
    const muzzle = this.getMuzzlePos(actor, dir);
    const range = def.range || 6.5;
    const cosCone = Math.cos(def.cone || 0.4);
    const dps = def.dps || 100;
    const tickDamage = dps * (def.fireDelay || 0.05);
    const info = this.attackerInfo(actor);
    const afterburn = def.afterburn ? { dps: def.afterburn.dps, duration: def.afterburn.duration } : null;
    let hitAny = false;
    let hitBuilding = false;
    for (const target of this.actorList) {
      if (!target.alive || target.team === actor.team) continue;
      const tx = target.pos.x - eye.x, ty = target.pos.y + target.height * 0.55 - eye.y, tz = target.pos.z - eye.z;
      const d = Math.hypot(tx, ty, tz);
      if (d > range || d < 0.05) continue;
      if ((tx * dir.x + ty * dir.y + tz * dir.z) / d < cosCone) continue;
      if (!this.hasLineOfSight(eye, new THREE.Vector3(target.pos.x, target.pos.y + target.height * 0.6, target.pos.z), d)) continue;
      this.routeDamage(target, tickDamage, { weaponId: wid, weapon: def.name, afterburn }, info);
      hitAny = true;
    }
    if (this.buildingSystem) {
      for (const b of this.buildingSystem.buildings.values()) {
        if (b.team === actor.team) continue;
        const tx = b.x - eye.x, ty = b.y + 0.55 - eye.y, tz = b.z - eye.z;
        const d = Math.hypot(tx, ty, tz);
        if (d > range || d < 0.05) continue;
        if ((tx * dir.x + ty * dir.y + tz * dir.z) / d < cosCone) continue;
        this.routeBuildingDamage(b, tickDamage, info, { weaponId: wid, weapon: def.name });
        hitBuilding = true;
      }
    }
    if (hitAny || hitBuilding) actor.stats.hits = (actor.stats.hits || 0) + 1;
    this.spawnFlameVisual(muzzle, dir, range, 3);
    this.effects.muzzle(muzzle, 0xff9a48, 0.07);
    const soundPos = actor.isLocal ? null : eye;
    this.sfx('flame', { pos: soundPos, volume: actor.isLocal ? 0.28 : 0.38, id: actor.id });
    if (hitAny && actor.isLocal) this.emit('hit', { crit: false, head: false, flame: true });
    if (this.isOnline && this.time - (actor.flameFxAt || 0) > 0.075) {
      actor.flameFxAt = this.time;
      this.emitFx({
        type: 'flame', x: muzzle.x, y: muzzle.y, z: muzzle.z, dx: dir.x, dy: dir.y, dz: dir.z, team: actor.team,
      });
    }
  }

  spawnFlameVisual(origin, dir, range = 7, count = 3) {
    for (let i = 0; i < count; i++) {
      const dist = 0.6 + Math.random() * Math.min(range, 6.4);
      const lateral = (Math.random() - 0.5) * dist * 0.22;
      const vertical = (Math.random() - 0.5) * dist * 0.17;
      const rx = -dir.z, rz = dir.x;
      const rl = Math.hypot(rx, rz) || 1;
      const nx = rx / rl, nz = rz / rl;
      const ux = -nz * dir.y, uy = nz * dir.x - nx * dir.z, uz = nx * dir.y;
      const pos = new THREE.Vector3(
        origin.x + dir.x * dist + nx * lateral + ux * vertical,
        origin.y + dir.y * dist + uy * vertical + Math.random() * 0.12,
        origin.z + dir.z * dist + nz * lateral + uz * vertical,
      );
      const vel = new THREE.Vector3(dir.x, dir.y + 0.18, dir.z).multiplyScalar(2.2 + Math.random() * 3.2);
      this.effects.flamePuff(pos, Math.random() < 0.3 ? 0xffd76c : 0xff9e45, 0.14 + Math.random() * 0.12, vel);
    }
  }

  // ---------------------------------------------------------------------------
  // Projectiles (rockets, grenades, sticky bombs, syringes)
  // ---------------------------------------------------------------------------

  fireProjectile(actor, def, wid) {
    const eye = new THREE.Vector3(actor.pos.x, actor.pos.y + actor.eyeHeight, actor.pos.z);
    const dir = this.getAimDir(actor, new THREE.Vector3());
    const muzzle = this.getMuzzlePos(actor, dir);
    // Don't spawn the projectile inside a wall directly in front of the player.
    const start = muzzle.clone().addScaledVector(dir, 0.12);
    const close = this.level.raycast(eye, dir, 1.1);
    if (close) start.copy(eye).addScaledVector(dir, Math.max(0.15, close.distance - 0.18));
    this.spawnProjectile(actor, def, wid, start, dir);
    this.effects.muzzle(muzzle, SHOT_COLORS[wid] || 0xffb05e, 0.1);
    const soundPos = actor.isLocal ? null : eye;
    this.sfx(def.sound, { pos: soundPos, volume: actor.isLocal ? 0.66 : 0.68, id: actor.id });
    if (this.isOnline) {
      this.emitFx({
        type: 'shot', weapon: wid, ox: muzzle.x, oy: muzzle.y, oz: muzzle.z,
        ex: muzzle.x + dir.x * 2, ey: muzzle.y + dir.y * 2, ez: muzzle.z + dir.z * 2,
        hit: false, tracer: false, color: SHOT_COLORS[wid] || 0xffb05e,
      });
    }
  }

  spawnProjectile(actor, def, wid, pos, dir) {
    if (this.projectiles.size > 180) return null;
    if (def.projectile === 'sticky') {
      const ownStickies = [...this.projectiles.values()].filter((p) => p.ownerId === actor.id && p.def.projectile === 'sticky');
      if (ownStickies.length >= 8) this.removeProjectile(ownStickies[0]);
    }
    const id = `p:${++this.projectileSeq}`;
    const mesh = this.createProjectileMesh(def.projectile, actor.team);
    mesh.position.copy(pos);
    this.group.add(mesh);
    const speed = def.speed || 25;
    const p = {
      id, ownerId: actor.id, owner: actor, team: actor.team, type: def.projectile, weaponId: wid, def,
      pos: pos.clone(), vel: dir.clone().multiplyScalar(speed).addScaledVector(actor.vel, 0.35),
      gravity: def.gravity || 0, age: 0, attached: false, armedAt: 0, mesh,
      maxLife: def.projectile === 'sticky' ? 30 : def.projectile === 'rocket' ? 6 : def.projectile === 'grenade' ? (def.fuse || 2.2) + 0.5 : 4,
      fuse: def.fuse || 0, trailAt: 0,
    };
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), p.vel.clone().normalize());
    this.projectiles.set(id, p);
    return p;
  }

  createProjectileMesh(type, teamKey) {
    const g = new THREE.Group();
    const teamHex = TEAMS[teamKey].color;
    const metal = new THREE.MeshStandardMaterial({ color: 0x353b3b, roughness: 0.8, metalness: 0.25, flatShading: true });
    const light = new THREE.MeshStandardMaterial({ color: 0x8d9390, roughness: 0.8, metalness: 0.15, flatShading: true });
    const team = new THREE.MeshStandardMaterial({ color: teamHex, roughness: 0.85, flatShading: true });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1e2222, roughness: 0.9, flatShading: true });
    const glow = new THREE.MeshBasicMaterial({ color: type === 'sticky' ? teamHex : 0xffb05e });
    if (type === 'rocket') {
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.08, 0.42, 6), dark);
      body.rotation.x = Math.PI / 2;
      g.add(body);
      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.095, 0.2, 6), team);
      nose.rotation.x = -Math.PI / 2; nose.position.z = -0.31;
      g.add(nose);
      const glowMesh = new THREE.Mesh(new THREE.SphereGeometry(0.075, 5, 4), glow);
      glowMesh.position.z = 0.25;
      g.add(glowMesh);
      for (const a of [0, Math.PI * 0.66, Math.PI * 1.33]) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.17, 0.16), team);
        fin.position.set(Math.cos(a) * 0.075, Math.sin(a) * 0.075, 0.15);
        fin.rotation.z = a;
        g.add(fin);
      }
    } else if (type === 'grenade') {
      const body = new THREE.Mesh(new THREE.IcosahedronGeometry(0.13, 1), metal);
      g.add(body);
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.132, 0.024, 4, 10), team);
      band.rotation.x = Math.PI / 2;
      g.add(band);
      const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.08, 6), light);
      fuse.position.y = 0.15;
      g.add(fuse);
      const spark = new THREE.Mesh(new THREE.OctahedronGeometry(0.04, 0), glow);
      spark.position.y = 0.2;
      g.add(spark);
    } else if (type === 'sticky') {
      const body = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 1), team);
      body.scale.set(1, 0.62, 1);
      g.add(body);
      const eye = new THREE.Mesh(new THREE.OctahedronGeometry(0.06, 0), glow);
      eye.position.y = 0.08;
      g.add(eye);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.022, 4, 10), light);
      ring.rotation.x = Math.PI / 2;
      g.add(ring);
    } else {
      // syringe
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.22, 5), light);
      body.rotation.x = Math.PI / 2;
      g.add(body);
      const needle = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.15, 5), light);
      needle.rotation.x = -Math.PI / 2; needle.position.z = -0.18;
      g.add(needle);
      const liquid = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.031, 0.08, 5), glow);
      liquid.rotation.x = Math.PI / 2; liquid.position.z = 0.04;
      g.add(liquid);
    }
    return g;
  }

  updateProjectiles(dt) {
    if (!this.projectiles.size) return;
    for (const p of [...this.projectiles.values()]) {
      if (!this.projectiles.has(p.id)) continue;
      p.age += dt;
      if (p.attached) {
        this.updateProjectileVisual(p, dt);
        if (p.age >= p.maxLife) this.removeProjectile(p);
        continue;
      }
      if (p.type === 'grenade' && p.age >= (p.def.fuse || 2.2)) {
        this.explodeProjectile(p, null);
        continue;
      }
      if (p.type === 'sticky' && p.age >= p.maxLife) {
        this.removeProjectile(p);
        continue;
      }
      if (p.type === 'rocket' && p.age >= p.maxLife) {
        this.removeProjectile(p);
        continue;
      }
      if (p.type === 'syringe' && p.age >= p.maxLife) {
        this.removeProjectile(p);
        continue;
      }
      if (p.gravity) p.vel.y -= p.gravity * dt;
      const prev = p.pos.clone();
      let vlen = p.vel.length();
      if (vlen < 0.001) { this.removeProjectile(p); continue; }
      const dir = p.vel.clone().multiplyScalar(1 / vlen);
      const dist = vlen * dt;
      let best = null;
      const worldHit = this.level.raycast(prev, dir, dist);
      if (worldHit) {
        best = { kind: 'world', distance: worldHit.distance, point: prev.clone().addScaledVector(dir, worldHit.distance), normal: worldHit.normal };
      }
      if (p.type !== 'sticky') {
        for (const target of this.actorList) {
          if (!target.alive || target.team === p.team) continue;
          const mult = classHeightMult(target.cls);
          const top = target.pos.y + target.height - 0.28 * mult;
          const bot = target.pos.y + 0.25 * mult;
          let t = rayCapsule(prev.x, prev.y, prev.z, dir.x, dir.y, dir.z,
            target.pos.x, bot, target.pos.z, target.pos.x, top, target.pos.z, target.cls === 'heavy' ? 0.46 : 0.36, best?.distance ?? dist);
          const tHead = raySphere(prev.x, prev.y, prev.z, dir.x, dir.y, dir.z, target.pos.x, target.pos.y + target.height - 0.17 * mult, target.pos.z, 0.26 * mult, best?.distance ?? dist);
          if (tHead !== null && (t === null || tHead < t)) t = tHead;
          if (t !== null && t < (best?.distance ?? dist)) {
            best = { kind: 'actor', distance: t, target, point: prev.clone().addScaledVector(dir, t) };
          }
        }
      }
      if (this.buildingSystem) {
        for (const b of this.buildingSystem.buildings.values()) {
          if (b.team === p.team) continue;
          const center = new THREE.Vector3(b.x, b.y + 0.55, b.z);
          const t = raySphere(prev.x, prev.y, prev.z, dir.x, dir.y, dir.z, center.x, center.y, center.z, 0.58, best?.distance ?? dist);
          if (t !== null && t < (best?.distance ?? dist)) {
            best = { kind: 'building', distance: t, target: b, point: prev.clone().addScaledVector(dir, t) };
          }
        }
      }
      if (best) {
        p.pos.copy(best.point);
        if (p.type === 'rocket' || p.type === 'grenade') {
          this.explodeProjectile(p, best);
          continue;
        }
        if (p.type === 'sticky') {
          if (best.kind === 'world' || best.kind === 'building') {
            p.attached = true;
            p.vel.set(0, 0, 0);
            p.pos.addScaledVector(best.normal || new THREE.Vector3(0, 1, 0), 0.1);
            p.armedAt = this.time + (p.def.armTime || 0.8);
            p.mesh.position.copy(p.pos);
            p.mesh.rotation.x = -Math.PI / 2;
          } else {
            // ignore players and keep flying
            p.pos.addScaledVector(p.vel, dt);
          }
          continue;
        }
        if (p.type === 'syringe') {
          if (best.kind === 'actor') {
            this.routeDamage(best.target, p.def.damage, { weaponId: p.weaponId, weapon: p.def.name, projectile: true }, this.attackerInfo(p.owner));
          } else if (best.kind === 'building') {
            this.routeBuildingDamage(best.target, p.def.damage, this.attackerInfo(p.owner), { weaponId: p.weaponId, weapon: p.def.name });
          }
          if (p.owner?.stats) p.owner.stats.hits = (p.owner.stats.hits || 0) + 1;
          this.effects.impact(best.point, 0x9be4ad, 3);
          if (this.isOnline) this.emitFx({ type: 'shot', weapon: p.weaponId, ox: prev.x, oy: prev.y, oz: prev.z, ex: best.point.x, ey: best.point.y, ez: best.point.z, hit: true, tracer: false, color: 0x9be4ad });
          this.removeProjectile(p);
          continue;
        }
      }
      p.pos.addScaledVector(p.vel, dt);
      p.mesh.position.copy(p.pos);
      const vq = p.vel.clone().normalize();
      p.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), vq);
      if ((p.type === 'rocket') && this.time - p.trailAt > 0.035) {
        p.trailAt = this.time;
        this.effects.spawnGlow(p.pos.clone().addScaledVector(vq, 0.28), 0xffb15e, 0.1 + Math.random() * 0.06, 0.22);
      }
      if (p.type === 'sticky' && p.age < 0.2) {
        // no-op, keeps the mesh oriented while flying
      }
    }
  }

  updateProjectileVisual(p, dt) {
    p.mesh.position.copy(p.pos);
    if (p.type === 'sticky') {
      const pulse = 1 + Math.sin(this.time * 8 + p.id.length) * 0.08;
      p.mesh.scale.setScalar(p.armedAt > this.time ? 1 : pulse);
      p.mesh.rotation.y += dt * 0.7;
    }
  }

  explodeProjectile(p, hit) {
    if (!this.projectiles.has(p.id)) return;
    const pos = hit?.point ? hit.point.clone() : p.pos.clone();
    if (p.type === 'rocket' || p.type === 'grenade') pos.addScaledVector(hit?.normal || new THREE.Vector3(0, 0, 0), 0.08);
    const def = p.def;
    const radius = def.splashRadius || 3.4;
    const owner = p.owner && p.owner.alive !== undefined ? p.owner : this.getActor(p.ownerId);
    const info = this.attackerInfo(owner);
    const directTarget = hit && (hit.kind === 'actor' || hit.kind === 'building') ? hit.target : null;
    const color = p.type === 'sticky' ? TEAMS[p.team].color : 0xffb45a;
    // Visuals first so the explosion is visible even if the simulation continues.
    this.effects.explosion(pos, radius, 0xffb45a);
    this.sfx('explosion', { pos: owner?.isLocal ? null : pos, volume: 0.85, id: p.id });
    if (owner?.isLocal || this.local.pos.distanceTo(pos) < 22) {
      const d = this.local.pos.distanceTo(pos);
      this.shake = Math.min(1.2, this.shake + Math.max(0, 1 - d / 24) * 0.8);
    }
    if (this.isOnline) this.emitFx({ type: 'explosion', x: pos.x, y: pos.y, z: pos.z, r: radius, color });
    const attackerTeam = p.team;
    let hitEnemy = false;

    // Actors
    for (const target of this.actorList) {
      if (!target.alive) continue;
      if (target.team === attackerTeam && target !== owner) continue;
      const center = new THREE.Vector3(target.pos.x, target.pos.y + target.height * 0.55, target.pos.z);
      const dist = center.distanceTo(pos);
      const isDirect = directTarget === target;
      if (dist > radius && !isDirect) continue;
      if (!isDirect && target !== owner) {
        if (!this.hasLineOfSight(pos.clone().add(new THREE.Vector3(0, 0.35, 0)), center, dist)) continue;
      }
      const falloff = clamp(1 - dist / radius, 0, 1);
      const splashBase = def.splashDamage ?? def.damage;
      const splash = splashBase * (0.45 + 0.55 * falloff);
      let dmg;
      if (target === owner) {
        dmg = splash * (def.selfFactor ?? 0.35);
      } else {
        dmg = splash + (isDirect ? (def.damage || 0) : 0);
      }
      if (dmg <= 0) continue;
      // Knockback
      let dx = target.pos.x - pos.x, dy = target.pos.y + target.height * 0.55 - pos.y, dz = target.pos.z - pos.z;
      let dl = Math.hypot(dx, dy, dz) || 1;
      dx /= dl; dy /= dl; dz /= dl;
      const basePush = p.type === 'sticky' ? 9.2 : p.type === 'rocket' ? 9.8 : 7.0;
      let strength = basePush * (0.35 + 0.65 * falloff);
      const knock = new THREE.Vector3(dx * strength, Math.max(0, dy) * strength + 1.4 * falloff, dz * strength);
      if (target === owner) {
        knock.y = Math.max(knock.y, (p.type === 'sticky' ? 8.0 : 7.2) * falloff + 2.0);
        knock.x *= 0.35; knock.z *= 0.35;
      }
      this.routeDamage(target, dmg, {
        weaponId: p.weaponId, weapon: def.name, explosive: true, direct: isDirect, knock,
      }, info);
      if (target !== owner) hitEnemy = true;
    }

    // Engineer buildings
    if (this.buildingSystem) {
      for (const b of this.buildingSystem.buildings.values()) {
        if (b.team === attackerTeam) continue;
        const bc = new THREE.Vector3(b.x, b.y + 0.55, b.z);
        const dist = bc.distanceTo(pos);
        const isDirect = directTarget === b;
        if (dist > radius && !isDirect) continue;
        if (!isDirect && !this.hasLineOfSight(pos.clone().add(new THREE.Vector3(0, 0.35, 0)), bc, dist)) continue;
        const falloff = clamp(1 - dist / radius, 0, 1);
        const splashBase = def.splashDamage ?? def.damage;
        this.routeBuildingDamage(b, splashBase * (0.45 + 0.55 * falloff) + (isDirect ? (def.damage || 0) : 0), info, {
          weaponId: p.weaponId, weapon: def.name,
        });
        hitEnemy = true;
      }
    }
    if (hitEnemy && owner?.stats) owner.stats.hits = (owner.stats.hits || 0) + 1;
    this.removeProjectile(p);
  }

  removeProjectile(p) {
    if (!p || !this.projectiles.has(p.id)) return;
    this.projectiles.delete(p.id);
    this.group.remove(p.mesh);
    p.mesh.traverse((o) => {
      if (o.isMesh) {
        o.geometry?.dispose();
        if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose()); else o.material?.dispose();
      }
    });
  }

  clearProjectilesByOwner(ownerId) {
    for (const p of [...this.projectiles.values()]) {
      if (p.ownerId === ownerId) this.removeProjectile(p);
    }
  }

  // ---------------------------------------------------------------------------
  // Melee, Spy sapper and damage routing
  // ---------------------------------------------------------------------------

  isBackstab(attacker, target) {
    if (!attacker || !target) return false;
    const dx = attacker.pos.x - target.pos.x, dz = attacker.pos.z - target.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 2.3 || Math.abs(attacker.pos.y - target.pos.y) > 1.8) return false;
    const fx = -Math.sin(target.yaw), fz = -Math.cos(target.yaw);
    return (dx * fx + dz * fz) / (dist || 1) > 0.35;
  }

  findMeleeTarget(actor, range, minDot = 0.3) {
    const eye = new THREE.Vector3(actor.pos.x, actor.pos.y + actor.eyeHeight, actor.pos.z);
    const dir = this.getAimDir(actor, new THREE.Vector3());
    let best = null, bestScore = Infinity;
    for (const target of this.actorList) {
      if (!target.alive || target.team === actor.team) continue;
      const cy = target.pos.y + target.height * 0.6;
      const vx = target.pos.x - eye.x, vy = cy - eye.y, vz = target.pos.z - eye.z;
      const d = Math.hypot(vx, vy, vz);
      if (d > range + 0.55) continue;
      const dot = (vx * dir.x + vy * dir.y + vz * dir.z) / (d || 1);
      if (dot < minDot) continue;
      const score = d - dot * 0.8;
      if (score < bestScore) { bestScore = score; best = target; }
    }
    return best;
  }

  fireMelee(actor, def, wid) {
    const range = def.range || 2.1;
    const info = this.attackerInfo(actor);
    let didSomething = false;
    // Wrenches interact with Engineer buildings before they hit players.
    if (def.build && this.buildingSystem) {
      const b = this.buildingSystem.findBuildingInFront(actor, range + 0.4, 0.25);
      if (b) {
        if (b.team === actor.team) {
          this.buildingSystem.wrenchAttack(actor, b);
        } else {
          this.routeBuildingDamage(b, def.damage, info, { weaponId: wid, weapon: def.name });
          if (actor.isLocal) this.emit('hit', { crit: false, head: false, building: true });
        }
        didSomething = true;
      }
    }
    if (!didSomething) {
      const target = this.findMeleeTarget(actor, range, 0.28);
      if (target) {
        let dmg = def.damage;
        let backstab = false;
        if (def.backstab && this.isBackstab(actor, target)) {
          dmg = Math.max(9999, target.maxHp + 50);
          backstab = true;
        }
        this.routeDamage(target, dmg, { weaponId: wid, weapon: def.name, backstab, crit: backstab }, info);
        this.effects.impact(new THREE.Vector3(target.pos.x, target.pos.y + target.height * 0.6, target.pos.z), 0xfff0bc, 3);
        if (actor.isLocal) {
          this.emit('hit', { crit: backstab, head: false, melee: true });
          this.sfx('hit', { volume: 0.3 });
        }
        didSomething = true;
      } else if (!def.build && this.buildingSystem) {
        const b = this.buildingSystem.findBuildingInFront(actor, range + 0.4, 0.25);
        if (b && b.team !== actor.team) {
          this.routeBuildingDamage(b, def.damage, info, { weaponId: wid, weapon: def.name });
          didSomething = true;
        }
      }
    }
    const soundPos = actor.isLocal ? null : actor.pos;
    this.sfx(def.sound, { pos: soundPos, volume: 0.45, id: actor.id });
    if (actor.character) actor.character.triggerSwing();
    if (actor.isLocal) this.vmRecoil = Math.min(1, this.vmRecoil + 0.45);
    this.breakStealth(actor);
    return didSomething;
  }

  fireSapper(actor, def, wid) {
    if (!this.buildingSystem) return false;
    const b = this.buildingSystem.findBuildingInFront(actor, def.range || 3.2, 0.35);
    if (!b || b.team === actor.team) return false;
    const ok = this.buildingSystem.requestSap(actor, b);
    if (ok) {
      if (actor.character) actor.character.triggerSwing();
      if (actor.isLocal) {
        this.vmRecoil = Math.min(1, this.vmRecoil + 0.35);
        this.emit('hit', { crit: false, head: false, building: true });
      }
      this.sfx('sapper', { pos: actor.isLocal ? null : actor.pos, volume: 0.5, id: actor.id });
    }
    this.breakStealth(actor);
    return ok;
  }

  attackerInfo(actor) {
    if (!actor) return { id: null, name: 'Мир', cls: null, team: null };
    return { id: actor.id, name: actor.name, cls: actor.cls, team: actor.team };
  }

  // Engineer kill reward: +100 metal right away when the Engineer is credited
  // with a kill (any weapon, wrench or own sentry), clamped to the 200 cap.
  // Called exactly once per kill on the side that owns the killer: offline /
  // host authority in onDeath, and on the killer's own client when a remote
  // death broadcast arrives (handleRemoteDeathFx).
  awardEngineerKillMetal(actor) {
    if (!actor || actor.cls !== 'engineer') return 0;
    const before = Math.max(0, Math.min(METAL_MAX, Number(actor.metal) || 0));
    const gained = Math.max(0, Math.min(KILL_METAL_REWARD, METAL_MAX - before));
    actor.metal = before + gained;
    if (gained > 0 && actor === this.local) {
      this.emit('notice', { text: `Убийство: +${gained} металла`, tone: 'neutral' });
    }
    return gained;
  }

  /**
   * Convert optional damage flags into a network-safe plain object.
   * Vectors are flattened to {x,y,z}; no live actor objects are serialized.
   */
  serializeOpts(opts) {
    if (!opts) return {};
    const out = {};
    for (const key of ['weaponId', 'weapon', 'headshot', 'crit', 'explosive', 'direct', 'backstab', 'afterburn', 'ignoreUber', 'ignoreSpawnSafe', 'fall', 'projectile']) {
      if (opts[key] !== undefined) out[key] = opts[key];
    }
    if (opts.knock) out.knock = { x: opts.knock.x, y: opts.knock.y, z: opts.knock.z };
    return out;
  }

  routeDamage(target, amount, opts, attackerInfo) {
    if (!target) return;
    if (this.phase !== 'playing') return;
    // Attribute damage to the acting player's own stats. Remote hits are
    // counted on the shooter's client and sent as requests; each shot passes
    // through exactly one routeDamage call chain.
    const attacker = attackerInfo?.id ? this.getActor(attackerInfo.id) : null;
    if (attacker && target && attacker !== target && target.team !== attacker.team && amount > 0) {
      const dealt = Math.min(amount, Math.max(0, Number(target.hp) || 0));
      if (dealt > 0) attacker.stats.damage = (attacker.stats.damage || 0) + dealt;
    }
    if (this.isClient) {
      if (target === this.local) {
        this.applyDamage(target, amount, attackerInfo, opts || {});
      } else if (target.isRemote) {
        this.sendClient({
          type: 'hit', targetKind: target.isBot ? 'bot' : 'human', targetId: target.id,
          amount, opts: this.serializeOpts(opts), attacker: attackerInfo,
        });
      }
      return;
    }
    if (target.isRemote) {
      this.sendDirect(target.id, {
        type: 'hit', amount, opts: this.serializeOpts(opts), attacker: attackerInfo,
      });
      return;
    }
    this.applyDamage(target, amount, attackerInfo, opts || {});
  }

  applyDamage(target, amount, attackerInfo, opts = {}) {
    if (!target || !target.alive) return;
    if (this.phase !== 'playing') return;
    if (target.uberTimer > 0 && !opts.ignoreUber) return;
    if (!opts.ignoreSpawnSafe && !opts.afterburnTick && !opts.fall && target.safeUntil && this.time < target.safeUntil) return;
    if (target.isLocal && target.ignoredByDebug) return;

    if (opts.knock) {
      target.vel.x += opts.knock.x;
      target.vel.y += Math.max(0, opts.knock.y);
      target.vel.z += opts.knock.z;
      if (target.onGround) target.onGround = false;
    }
    if (!(amount > 0) && !opts.afterburn) {
      return;
    }
    if (opts.afterburn && opts.afterburn.dps > 0) {
      target.afterburnTime = Math.max(target.afterburnTime || 0, opts.afterburn.duration || 4);
      target.afterburnDps = Math.max(target.afterburnDps || 0, opts.afterburn.dps);
      target.afterburnOwner = attackerInfo || null;
      if (this.time > (target.afterburnTickAt || 0)) target.afterburnTickAt = this.time;
    }
    if (!(amount > 0)) return;

    target.hp -= amount;
    target.lastDamageTime = this.time;
    target.lastAttacker = attackerInfo || null;
    if (target.cls === 'spy' && (target.disguise || target.cloak)) this.breakStealth(target);
    if (target.isLocal) {
      this.emit('hurt', { amount, hp: target.hp, maxHp: target.maxHp });
      this.sfx('hurt', { volume: 0.3 });
      this.shake = Math.min(1.0, this.shake + Math.min(0.4, amount / 140));
    } else if (target.character) {
      target.character.triggerRecoil();
    }
    if (target.hp <= 0) this.onDeath(target, attackerInfo, opts);
  }

  onDeath(target, attackerInfo, opts = {}) {
    if (!target || !target.alive) return;
    target.alive = false;
    target.hp = 0;
    target.stats.deaths = (target.stats.deaths || 0) + 1;
    target.vel?.set(0, 0, 0);
    target.afterburnTime = 0; target.afterburnDps = 0; target.afterburnOwner = null;
    target.reloadLeft = 0; target.zoom = false; target.sniperCharge = 0; target.spin = 0;
    target.healTargetId = null;
    target.spawnedAt = this.time;
    target.character.root.visible = false;
    if (target.isLocal) {
      target.respawnAt = this.time + MATCH.respawnTime;
      target.pendingClass = target.cls;
      target.buildMenuOpen = false;
      target.spyMenuOpen = false;
      target.crouch = false;
      target.zoom = false;
      this.buildMenuOpen = false;
      this.spyMenuOpen = false;
    }
    // A building carried in the Engineer's hands is lost with its owner.
    if (this.authority) this.buildingSystem?.onOwnerDeath?.(target);
    if (target.isBot) {
      target.respawnAt = this.time + MATCH.botRespawnTime;
      target.bot?.onDeath?.();
    }
    this.clearProjectilesByOwner(target.id);

    const killer = attackerInfo?.id ? this.getActor(attackerInfo.id) : null;
    const killerIsHostOwned = killer && (killer.isLocal || (killer.isBot && this.authority));
    if (!this.isOnline) {
      if (killer && killer !== target) {
        killer.stats.kills = (killer.stats.kills || 0) + 1;
        this.awardEngineerKillMetal(killer);
      }
    } else if (this.isAuthority()) {
      if (killer && killer !== target && killerIsHostOwned) {
        killer.stats.kills = (killer.stats.kills || 0) + 1;
        this.awardEngineerKillMetal(killer);
      }
    }
    // Remote clients do not award kills for other players locally; the client
    // who made the kill does so when it receives the death broadcast.

    const weapon = opts.weapon || '—';
    const killEvent = this.registerKillEvent(attackerInfo?.id || null, target.id);
    const feed = {
      killerId: attackerInfo?.id || null,
      killerName: attackerInfo?.name || 'Мир',
      killerCls: attackerInfo?.cls || null,
      killerTeam: attackerInfo?.team || null,
      victimId: target.id, victimName: target.name, victimCls: target.cls, victimTeam: target.team,
      weapon, headshot: !!opts.headshot, crit: !!opts.crit, backstab: !!opts.backstab,
      dominating: killEvent.dominating, domination: killEvent.domination, revenge: killEvent.revenge,
      streak: killEvent.streak,
    };
    this.emit('feed', feed);
    this.announceKillEvent(killEvent, {
      killerId: attackerInfo?.id || null, victimId: target.id,
      killerName: attackerInfo?.name || 'Мир', victimName: target.name,
      killerTeam: attackerInfo?.team || null,
    });
    const soundPos = target.isLocal ? null : target.pos;
    this.sfx('death', { pos: soundPos, volume: 0.55, id: target.id });
    this.effects.ring(target.pos.clone().add(new THREE.Vector3(0, 0.08, 0)), TEAMS[target.team].color, 1.5, 0.5);
    if (this.isOnline) {
      this.emitFx({
        type: 'death', ...feed,
      });
    }
    if (target.isLocal) {
      this.emit('localDied', { actor: target, respawnAt: target.respawnAt });
    }
  }

  handleRemoteDeathFx(fx) {
    if (!fx) return;
    const victim = this.getActor(fx.victimId);
    if (!victim) {
      // The feed can still be useful if the victim proxy was already pruned.
    }
    const killer = fx.killerId ? this.getActor(fx.killerId) : null;
    if (this.isHost) {
      // A client-owned actor died. The host awards kill credit only to its own
      // local player or its bots; remote players keep their own score.
      if (killer && victim && killer !== victim && (killer.isLocal || killer.isBot)) {
        killer.stats.kills = (killer.stats.kills || 0) + 1;
        this.awardEngineerKillMetal(killer);
      }
      if (victim && victim.isRemote) {
        victim.alive = false;
        victim.hp = 0;
        victim.character.root.visible = false;
        victim.zoom = false; victim.spin = 0; victim.healTargetId = null;
        this.buildingSystem?.onOwnerDeath?.(victim);
      }
    } else if (this.isClient) {
      // Local victims do not receive their own broadcast (filtered by client id),
      // so only remote victim proxies need updating here.
      if (victim && victim.id !== this.local.id) {
        victim.alive = false;
        victim.hp = 0;
        victim.character.root.visible = false;
        victim.zoom = false; victim.spin = 0; victim.healTargetId = null;
      }
      if (fx.killerId === this.selfId && fx.victimId !== this.selfId) {
        this.local.stats.kills = (this.local.stats.kills || 0) + 1;
        this.awardEngineerKillMetal(this.local);
      }
    }
    const killEvent = this.registerKillEvent(fx.killerId || null, fx.victimId || null);
    this.emit('feed', {
      killerId: fx.killerId, killerName: fx.killerName, killerCls: fx.killerCls, killerTeam: fx.killerTeam,
      victimId: fx.victimId, victimName: fx.victimName, victimCls: fx.victimCls, victimTeam: fx.victimTeam,
      weapon: fx.weapon || '—', headshot: !!fx.headshot, crit: !!fx.crit, backstab: !!fx.backstab,
      dominating: killEvent.dominating, domination: killEvent.domination, revenge: killEvent.revenge,
      streak: killEvent.streak, remote: true,
    });
    this.announceKillEvent(killEvent, {
      killerId: fx.killerId || null, victimId: fx.victimId || null,
      killerName: fx.killerName || 'Мир', victimName: fx.victimName || 'Боец',
      killerTeam: fx.killerTeam || null,
    });
    if (this.flags) {
      // The host's flag simulation will notice the dead carrier on its next
      // tick; clients learn about the dropped flag from the next world snapshot.
    }
  }

  isAuthority() {
    return this.authority;
  }

  // ---------------------------------------------------------------------------
  // Domination, revenge and kill streaks
  // ---------------------------------------------------------------------------

  registerKillEvent(killerId, victimId) {
    const result = { domination: false, dominating: false, revenge: false, streak: 0 };
    const victim = victimId ? this.getActor(victimId) : null;
    if (victim?.stats) victim.stats.streak = 0;
    if (!killerId || !victimId || killerId === victimId) return result;
    const killer = this.getActor(killerId);
    if (!killer?.stats) return result;
    const killKey = `${killerId}>${victimId}`;
    const reverseKey = `${victimId}>${killerId}`;
    // If the victim was dominating the killer, this kill is revenge and ends
    // that domination. Any unfinished reverse streak is reset as well.
    const wasDominated = this.dominationPairs.has(reverseKey);
    if (wasDominated) this.dominationPairs.delete(reverseKey);
    this.pairKills.delete(reverseKey);
    const count = (this.pairKills.get(killKey) || 0) + 1;
    this.pairKills.set(killKey, count);
    let newDomination = false;
    if (count >= DOMINATION_KILLS && !this.dominationPairs.has(killKey)) {
      this.dominationPairs.add(killKey);
      newDomination = true;
      killer.stats.dominations = (killer.stats.dominations || 0) + 1;
    }
    if (wasDominated) killer.stats.revenges = (killer.stats.revenges || 0) + 1;
    killer.stats.streak = (killer.stats.streak || 0) + 1;
    killer.stats.bestStreak = Math.max(killer.stats.bestStreak || 0, killer.stats.streak);
    result.domination = newDomination;
    result.dominating = this.dominationPairs.has(killKey);
    result.revenge = wasDominated;
    result.streak = killer.stats.streak;
    return result;
  }

  isDominating(actorId) {
    if (!actorId) return false;
    const prefix = `${actorId}>`;
    for (const key of this.dominationPairs) if (key.startsWith(prefix)) return true;
    return false;
  }

  announceKillEvent(event, info) {
    if (!event || (!event.domination && !event.revenge)) return;
    const localId = this.local?.id;
    const involvesLocal = info.killerId === localId || info.victimId === localId;
    const tone = info.killerTeam === 'red' || info.killerTeam === 'blue' ? info.killerTeam : 'neutral';
    if (event.domination) {
      let text;
      if (info.killerId === localId) text = `Вы доминируете: ${info.victimName}`;
      else if (info.victimId === localId) text = `${info.killerName} доминирует над вами`;
      else text = `${info.killerName} доминирует: ${info.victimName}`;
      this.emit('announce', { text, tone, big: involvesLocal });
    }
    if (event.revenge) {
      let text;
      if (info.killerId === localId) text = `Вы отомстили: ${info.victimName}`;
      else if (info.victimId === localId) text = `${info.killerName} отомстил вам`;
      else text = `${info.killerName} отомстил: ${info.victimName}`;
      this.emit('announce', { text, tone, big: involvesLocal });
    }
  }

  // ---------------------------------------------------------------------------
  // Chat and bot orders
  // ---------------------------------------------------------------------------

  sanitizeChatText(text) {
    return String(text ?? '')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, CHAT_MAX_LENGTH);
  }

  sendChat(text, channel = 'team') {
    if (!this.isOnline || !this.net) return false;
    const clean = this.sanitizeChatText(text);
    if (!clean) return false;
    const ch = channel === 'all' ? 'all' : 'team';
    if (this.isClient) {
      if (!this.net.connected) return false;
      this.net.sendClient({ type: 'chat', channel: ch, text: clean });
      return true;
    }
    this.hostHandleChat(this.local, ch, clean);
    return true;
  }

  handleChatEntry(entry) {
    if (!entry || entry.channel !== 'team' && entry.channel !== 'all') return;
    const text = this.sanitizeChatText(entry.text);
    if (!text) return;
    this.emit('chat', {
      type: 'chat',
      from: entry.from || null,
      name: String(entry.name || 'Игрок').slice(0, 32),
      team: entry.team === 'red' || entry.team === 'blue' ? entry.team : null,
      channel: entry.channel,
      text,
      at: Number(entry.at) || this.time,
    });
  }

  hostHandleChat(actor, channel, text) {
    if (!this.authority || !actor) return;
    const clean = this.sanitizeChatText(text);
    if (!clean) return;
    const ch = channel === 'all' ? 'all' : 'team';
    // Rate-limit relayed chat per player. Quick phrases are short, but no
    // command should be able to flood the room's MQTT topic.
    if (this.time - (actor.lastChatAt ?? -99) < 0.25) return;
    actor.lastChatAt = this.time;
    const entry = {
      type: 'chat', from: actor.id, name: actor.name, team: actor.team,
      channel: ch, text: clean, at: Math.round(this.time * 100) / 100,
    };
    if (ch === 'all') {
      this.handleChatEntry(entry);
      this.net?.sendChat(entry);
      return;
    }
    // Team chat is routed only to living humans on the same team; it is not
    // broadcast to the shared topic, so the other team cannot read it.
    if (this.local.team === actor.team) this.handleChatEntry(entry);
    if (this.net) {
      for (const a of this.actorList) {
        if (a.isRemote && !a.isBot && a.team === actor.team) this.sendDirect(a.id, entry);
      }
    }
  }

  getBotOrder(team) {
    const order = this.botOrders?.[team];
    if (!order) return null;
    if (order.until && this.time >= order.until) {
      this.botOrders[team] = null;
      return null;
    }
    if (order.type === 'follow') {
      const leader = this.getActor(order.issuerId);
      if (!leader || !leader.alive) return null;
    }
    return order;
  }

  issueBotOrder(type) {
    if (!['attack', 'defend', 'follow', 'free'].includes(type) || this.phase !== 'playing') return false;
    if (this.isClient) {
      if (!this.net?.connected) return false;
      this.net.sendClient({ type: 'botOrder', order: type });
      return true;
    }
    this.applyBotOrder(this.local, type);
    return true;
  }

  applyBotOrder(actor, type) {
    if (!actor || !['attack', 'defend', 'follow', 'free'].includes(type)) return;
    if (!TEAMS[actor.team]) return;
    if (type === 'free') {
      this.botOrders[actor.team] = null;
    } else {
      this.botOrders[actor.team] = { type, issuerId: actor.id, at: this.time, until: this.time + BOT_ORDER_MS / 1000 };
    }
  }

  // ---------------------------------------------------------------------------
  // Healing, supplies and respawn requests
  // ---------------------------------------------------------------------------

  applyHealDirect(target, amount, cap = 1.5) {
    if (!target || !target.alive) return;
    const max = target.maxHp * cap;
    target.hp = Math.min(max, target.hp + amount);
    if (amount > 0) target.lastHealTime = this.time;
  }

  routeHeal(target, amount, healer) {
    if (!target || !target.alive) return;
    if (this.isClient) {
      if (target === this.local) this.applyHealDirect(target, amount, 1.5);
      else if (target.isRemote) {
        this.sendClient({
          type: 'heal', targetKind: target.isBot ? 'bot' : 'human', targetId: target.id, amount,
        });
      }
      return;
    }
    if (target.isRemote) {
      this.sendDirect(target.id, { type: 'heal', amount });
      return;
    }
    this.applyHealDirect(target, amount, 1.5);
  }

  applySupplyDirect(target, heal, ammoFrac, metal) {
    if (!target || !target.alive) return;
    if (heal > 0 && target.hp < target.maxHp) target.hp = Math.min(target.maxHp, target.hp + heal);
    if (ammoFrac > 0) this.restoreAmmo(target, ammoFrac);
    if (metal > 0 && target.cls === 'engineer') target.metal = Math.min(200, target.metal + metal);
  }

  routeSupply(target, heal, ammoFrac, metal) {
    if (!target || !target.alive) return;
    if (this.isClient) {
      if (target === this.local) this.applySupplyDirect(target, heal, ammoFrac, metal);
      else if (target.isRemote) this.sendClient({ type: 'supply', targetKind: target.isBot ? 'bot' : 'human', targetId: target.id, heal, ammoFrac, metal });
      return;
    }
    if (target.isRemote) {
      this.sendDirect(target.id, { type: 'supply', heal, ammoFrac, metal });
      return;
    }
    this.applySupplyDirect(target, heal, ammoFrac, metal);
  }

  routeBuildingDamage(building, amount, attackerInfo, opts) {
    if (!building || amount <= 0) return;
    if (this.authority) {
      this.buildingSystem?.applyDamage(building, amount, attackerInfo, opts);
    } else {
      this.sendClient({
        type: 'hit', targetKind: 'building', targetId: building.id,
        amount, opts: this.serializeOpts(opts), attacker: attackerInfo,
      });
    }
  }

  routeUber(target, duration, healer) {
    if (!target) return;
    if (this.isClient) {
      if (target === this.local) this.applyUber(target, duration);
      else if (target.isRemote) this.sendClient({ type: 'uberUse', targetKind: target.isBot ? 'bot' : 'human', targetId: target.id, duration });
      return;
    }
    if (target.isRemote) {
      this.sendDirect(target.id, { type: 'uber', duration, healerId: healer?.id || null });
      this.applyUber(target, duration);
      return;
    }
    this.applyUber(target, duration);
  }

  routeTeleport(target, x, y, z, yaw) {
    if (!target) return;
    if (this.isClient) {
      if (target === this.local) this.applyTeleport(x, y, z, yaw);
      else if (target.isRemote) this.sendClient({ type: 'teleport', targetId: target.id, x, y, z, yaw });
      return;
    }
    if (target.isRemote) {
      this.sendDirect(target.id, { type: 'teleport', x, y, z, yaw });
      return;
    }
    this.applyTeleportToActor(target, x, y, z, yaw);
  }

  applyTeleportToActor(target, x, y, z, yaw) {
    if (!target || !target.alive) return;
    target.pos.set(x, y + 0.05, z);
    target.vel.set(0, 0, 0);
    target.yaw = yaw;
    target.onGround = true;
    this.effects.ring(new THREE.Vector3(x, y + 0.06, z), TEAMS[target.team].color, 1.6, 0.5);
    this.sfx('teleport', { pos: target.isLocal ? null : target.pos, volume: 0.55, id: target.id });
    if (target.isLocal) this.recoilPitch = 0;
  }

  applyTeleport(x, y, z, yaw) {
    this.applyTeleportToActor(this.local, x, y, z, yaw);
  }

  setPendingClass(cls) {
    if (!CLASSES[cls]) return;
    this.local.pendingClass = cls;
  }

  localRespawn(cls) {
    const actor = this.local;
    if (actor.alive) return false;
    if (this.phase !== 'playing') return false;
    if (this.time < actor.respawnAt - 0.0001) return false;
    cls = cls && CLASSES[cls] ? cls : actor.pendingClass || actor.cls;
    const changed = cls !== actor.cls;
    if (changed) {
      actor.cls = cls;
      actor.weaponIndex = 0;
      actor.character.setAppearance(cls, actor.team);
      actor.character.setWeapon(CLASSES[cls].weapons[0]);
      if (this.authority) this.buildingSystem?.removeBuildingsByOwner(actor.id);
    }
    this.spawnLocal(cls);
    this.emit('localSpawned', { actor, cls, respawned: true });
    return true;
  }

  localSuicide() {
    const actor = this.local;
    if (!actor.alive || this.phase !== 'playing') return;
    actor.pendingClass = actor.cls;
    this.applyDamage(actor, 999999, null, { weapon: 'Смена класса', ignoreUber: true, ignoreSpawnSafe: true, suicide: true });
  }

  localForceRespawn() {
    const actor = this.local;
    if (actor.alive) return false;
    actor.respawnAt = 0;
    return this.localRespawn(actor.pendingClass || actor.cls);
  }

  // ---------------------------------------------------------------------------
  // Bots, network interpolation and character visuals
  // ---------------------------------------------------------------------------

  updateBots(dt) {
    if (!this.authority) return;
    for (const bot of this.bots) {
      if (!bot.alive) continue;
      bot.bot?.update(dt);
      this.moveActor(bot, dt);
      if (bot.alive) this.tryPickupFor(bot);
    }
  }

  updateProxyMotion(dt) {
    for (const a of this.actorList) {
      if (!a.isRemote) continue;
      if (a.snapNow) {
        a.pos.copy(a.targetPos);
        a.yaw = a.targetYaw;
        a.pitch = a.targetPitch;
        a.snapNow = false;
        a.proxySpeed = 0;
        continue;
      }
      const bx = a.pos.x, bz = a.pos.z;
      const k = 1 - Math.exp(-16 * dt);
      a.pos.x += (a.targetPos.x - a.pos.x) * k;
      a.pos.y += (a.targetPos.y - a.pos.y) * k;
      a.pos.z += (a.targetPos.z - a.pos.z) * k;
      const dyaw = Math.atan2(Math.sin(a.targetYaw - a.yaw), Math.cos(a.targetYaw - a.yaw));
      a.yaw += dyaw * Math.min(1, dt * 16);
      a.pitch += (a.targetPitch - a.pitch) * Math.min(1, dt * 14);
      a.proxySpeed = Math.hypot(a.pos.x - bx, a.pos.z - bz) / Math.max(0.0001, dt);
    }
  }

  checkVoidFalls() {
    if (this.phase !== 'playing') return;
    // Kill zone below the lowest point of the map plus an out-of-bounds guard.
    // This catches holes/tunnels that would otherwise drop an actor forever.
    const killY = MAP.killY;
    const margin = 4;
    for (const a of this.actorList) {
      if (!a.alive) continue;
      const outside = Math.abs(a.pos.x) > MAP.halfX + margin || Math.abs(a.pos.z) > MAP.halfZ + margin;
      if (!(a.pos.y < killY || outside)) continue;
      if (a.isLocal || (a.isBot && this.authority)) {
        this.applyDamage(a, 1000000, null, {
          weapon: 'Падение за пределы карты', ignoreUber: true, ignoreSpawnSafe: true, fall: true, voidFall: true,
        });
      } else if (a.isRemote && this.authority) {
        // The host enforces the same kill plane for connected humans, with a
        // throttle so a laggy state snapshot cannot cause a message storm.
        if (this.time - (a.lastVoidHitAt || -99) >= 1) {
          a.lastVoidHitAt = this.time;
          this.routeDamage(a, 1000000, {
            weaponId: 'void', weapon: 'Падение за пределы карты',
            ignoreUber: true, ignoreSpawnSafe: true, fall: true, voidFall: true,
          }, null);
        }
      }
    }
  }

  updateActorVisuals(dt) {
    const viewerTeam = this.local.team;
    for (const a of this.actorList) {
      const root = a.character.root;
      if (a.isLocal) { root.visible = false; continue; }
      if (!a.alive) { root.visible = false; continue; }
      a.updateAppearanceFor(viewerTeam);
      let shownWeapon = a.currentWeaponId;
      if (a.appearanceClass && a.appearanceClass !== a.cls) {
        const fake = CLASSES[a.appearanceClass];
        if (fake) shownWeapon = fake.weapons[a.weaponIndex] || fake.weapons[0];
      }
      if (a.character.lastWeapon !== shownWeapon) a.character.setWeapon(shownWeapon);
      const hiddenByCloak = a.cloak && a.team !== viewerTeam;
      root.visible = !hiddenByCloak;
      root.position.copy(a.pos);
      root.rotation.y = a.yaw;
      const speed = a.isRemote ? (a.proxySpeed || 0) : Math.hypot(a.vel.x, a.vel.z);
      a.visualSpeed = speed;
      a.character.uber = a.uberTimer > 0;
      a.character.update(dt, { speed, moving: speed > 0.35, pitch: a.pitch });
    }
  }

  updateBeams(dt) {
    const seen = new Set();
    for (const actor of this.actorList) {
      if (!actor.alive || !actor.healTargetId) continue;
      const target = this.getActor(actor.healTargetId);
      if (!target || !target.alive || target.team !== actor.team) continue;
      seen.add(actor.id);
      let entry = this.beams.get(actor.id);
      if (!entry) {
        const geo = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true);
        const mat = new THREE.MeshBasicMaterial({
          color: TEAMS[actor.team].color, transparent: true, opacity: 0.55, depthWrite: false,
          blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.renderOrder = 5;
        this.scene.add(mesh);
        entry = { mesh, mat };
        this.beams.set(actor.id, entry);
      }
      const targetPos = new THREE.Vector3(target.pos.x, target.pos.y + target.height * 0.58, target.pos.z);
      let start;
      if (actor.isLocal) {
        const fwd = this.getAimDir(actor, new THREE.Vector3());
        const rx = Math.cos(actor.yaw), rz = -Math.sin(actor.yaw);
        start = new THREE.Vector3(
          actor.pos.x + fwd.x * 0.36 + rx * 0.15,
          actor.pos.y + actor.eyeHeight + fwd.y * 0.36 - 0.17,
          actor.pos.z + fwd.z * 0.36 + rz * 0.15,
        );
      } else {
        const fwd = this.getAimDir(actor, new THREE.Vector3());
        start = new THREE.Vector3(
          actor.pos.x - Math.sin(actor.yaw) * 0.32,
          actor.pos.y + actor.eyeHeight * 0.78,
          actor.pos.z - Math.cos(actor.yaw) * 0.32,
        );
      }
      const delta = targetPos.clone().sub(start);
      const len = delta.length();
      entry.mesh.visible = true;
      entry.mesh.position.copy(start).addScaledVector(delta, 0.5);
      entry.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.clone().normalize());
      const pulse = 1 + Math.sin(this.time * 22 + actor.id.length) * 0.16;
      entry.mesh.scale.set(0.026 * pulse, len, 0.026 * pulse);
      entry.mat.color.setHex(TEAMS[actor.team].color);
    }
    for (const [id, entry] of this.beams) {
      if (!seen.has(id)) entry.mesh.visible = false;
    }
  }

  updateFlagsVisuals(dt) {
    for (const team of TEAM_KEYS) {
      const flag = this.flags[team];
      const model = this.flagModels[team];
      const marker = this.flagMarkers[team];
      if (!flag || !model) continue;
      flag.bob += dt;
      const carrier = flag.state === 'carried' ? this.getActor(flag.carrierId) : null;
      if (flag.state === 'carried' && carrier && carrier.alive) {
        if (carrier.id === this.selfId) {
          model.visible = false;
        } else {
          model.visible = true;
          const rightX = Math.cos(carrier.yaw), rightZ = -Math.sin(carrier.yaw);
          const backX = Math.sin(carrier.yaw), backZ = Math.cos(carrier.yaw);
          const lift = carrier.height * 0.82;
          model.position.set(
            carrier.pos.x + rightX * 0.3 + backX * 0.15,
            carrier.pos.y + lift + Math.sin(flag.bob * 2.4) * 0.04,
            carrier.pos.z + rightZ * 0.3 + backZ * 0.15,
          );
          model.rotation.y = carrier.yaw;
        }
      } else if (flag.state === 'carried') {
        model.visible = false;
      } else {
        model.visible = true;
        const y = flag.state === 'home' ? flag.pos.y : flag.pos.y;
        model.position.set(flag.pos.x, y + Math.sin(flag.bob * 2.2) * 0.06, flag.pos.z);
        model.rotation.y += dt * 0.8;
      }
      if (model.userData.ring) model.userData.ring.rotation.z += dt * 1.4;
      if (marker) {
        marker.visible = flag.state === 'home';
        if (flag.state === 'home') {
          const s = 1 + Math.sin(flag.bob * 1.7) * 0.06;
          marker.scale.setScalar(s);
          marker.rotation.y += dt * 0.3;
        }
      }
    }
  }

  handleCameraRecoil(dt) {
    if (this.recoilPitch) this.recoilPitch *= Math.exp(-9.5 * dt);
    if (Math.abs(this.recoilPitch || 0) < 0.0002) this.recoilPitch = 0;
  }

  render() {
    const renderer = this.renderer;
    if (!renderer) return;
    renderer.autoClear = true;
    renderer.render(this.scene, this.camera);
    const showVM = this.local.alive && !this.local.zoom && !(this.local.cloak && this.local.cls === 'spy');
    if (showVM && this.vmRoot && this.vmRoot.visible) {
      renderer.autoClear = false;
      renderer.clearDepth();
      renderer.render(this.vmScene, this.vmCamera);
      renderer.autoClear = true;
    }
  }

  resize(width, height) {
    const aspect = width / Math.max(1, height);
    this.vmCamera.aspect = aspect;
    this.vmCamera.updateProjectionMatrix();
  }

  getLocalHud() {
    const a = this.local;
    const wid = a.currentWeaponId;
    const def = WEAPONS[wid];
    const st = a.ammo[wid];
    const team = this.flags[a.team];
    const enemy = this.flags[opposite(a.team)];
    let carrying = null;
    for (const f of Object.values(this.flags)) {
      if (f.state === 'carried' && f.carrierId === a.id) carrying = f.team;
    }
    return {
      actor: a,
      stats: a.stats,
      hp: Math.max(0, Math.ceil(a.hp)), maxHp: a.maxHp,
      cls: a.classDef, clsKey: a.cls, teamKey: a.team,
      weapon: def, weaponId: wid, weaponIndex: a.weaponIndex,
      ammo: st ? { clip: Math.max(0, Math.ceil(st.clip)), reserve: st.reserve, maxClip: def.mag || def.maxAmmo || 0, maxReserve: def.reserve || 0 } : null,
      reload: a.reloadLeft > 0 ? 1 - a.reloadLeft / (def.reload || 1) : 0,
      reloadSeconds: a.reloadLeft,
      uberCharge: a.uberCharge, uberTimer: a.uberTimer,
      metal: a.metal,
      cloak: a.cloak, cloakMeter: a.cloakMeter, disguise: a.disguise,
      spin: a.spin, zoom: a.zoom, sniperCharge: a.sniperCharge,
      carrying, ownFlag: team, enemyFlag: enemy,
      buildMenuOpen: this.buildMenuOpen, buildSelection: this.buildSelection,
      spyMenuOpen: this.spyMenuOpen,
      hauled: a.cls === 'engineer' ? (this.buildingSystem?.getHauled(a.id) || null) : null,
      ghost: this.ghost && this.ghost.visible ? {
        type: this.ghostType, valid: this.ghostValidity,
        x: this.ghost.position.x, y: this.ghost.position.y, z: this.ghost.position.z,
      } : null,
      alive: a.alive, respawnAt: a.respawnAt, pendingClass: a.pendingClass,
      canRespawn: !a.alive && this.phase === 'playing' && this.time >= a.respawnAt - 0.001,
      phase: this.phase, winner: this.winner, scores: this.scores,
      gameMode: this.gameMode, koth: this.koth, kothPoint: this.kothPoint || null,
      time: this.time, scoreLimit: this.gameMode === 'koth' ? MATCH.kothScoreLimit : MATCH.capturesToWin,
    };
  }

  getLocalAppearanceForNameTag() {
    return null;
  }
  // ---------------------------------------------------------------------------
  // Online protocol: state snapshots, world snapshots and direct messages
  // ---------------------------------------------------------------------------

  setupNetwork() {
    if (!this.online || !this.net) return;
    const net = this.net;
    net.onClientMessage = (msg) => this.handleClientMessage(msg);
    net.onWorld = (world) => this.handleWorld(world);
    net.onDirect = (msg) => this.handleDirect(msg);
    net.onChat = (msg) => this.handleChatEntry(msg);
    net.onFx = (fx) => {
      if (!fx || fx.from === this.selfId) return;
      this.applyFx(fx);
    };
    net.onStatus = (status) => {
      if (this.isClient && (status === 'closed' || status === 'disconnected' || status === 'host-ended') && this.netAlive) {
        this.netAlive = false;
        this.emit('netLost', { reason: status === 'host-ended' ? 'Хост закрыл комнату.' : 'Соединение с комнатой потеряно.' });
      }
    };
    if (this.isClient && net.lastWorld) {
      this.handleWorld(net.lastWorld);
    }
  }

  snapshotActor(actor) {
    const r = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
    return {
      id: actor.id, n: actor.name, c: actor.cls, t: actor.team,
      x: r(actor.pos.x), y: r(actor.pos.y), z: r(actor.pos.z),
      yw: r(actor.yaw, 3), pt: r(actor.pitch, 3),
      hp: Math.max(0, Math.round(actor.hp)), mx: actor.maxHp, al: actor.alive ? 1 : 0,
      w: actor.weaponIndex, st: [actor.stats.kills || 0, actor.stats.deaths || 0, actor.stats.captures || 0],
      ub: r(actor.uberTimer, 2), cl: actor.cloak ? 1 : 0, cm: Math.round(actor.cloakMeter),
      dg: actor.disguise ? { c: actor.disguise.cls, t: actor.disguise.team } : null,
      ht: actor.healTargetId || null, mt: Math.round(actor.metal || 0),
    };
  }

  sendClient(payload) {
    if (!this.isOnline || !this.net || !this.net.connected) return;
    this.net.sendClient(payload);
  }

  sendDirect(targetId, payload) {
    if (!this.isOnline || !this.net || !this.net.connected) return;
    this.net.sendDirect(targetId, payload);
  }

  sendClientState() {
    if (!this.isOnline || !this.isClient) return;
    this.sendClient({ type: 'state', a: this.snapshotActor(this.local) });
  }

  serializeFlags() {
    if (this.gameMode === 'koth') return [];
    return TEAM_KEYS.map((team) => {
      const f = this.flags[team];
      return {
        t: team, s: f.state, x: Math.round(f.pos.x * 100) / 100, y: Math.round(f.pos.y * 100) / 100,
        z: Math.round(f.pos.z * 100) / 100, c: f.carrierId || null, dt: f.dropTime ? Math.round(f.dropTime * 100) / 100 : 0,
      };
    });
  }

  sendWorld() {
    if (!this.isOnline || !this.isHost || !this.net || !this.net.connected) return;
    const humans = [];
    for (const a of this.actorList) {
      if (!a.isBot && (a.isLocal || a.isRemote)) humans.push(this.snapshotActor(a));
    }
    const world = {
      type: 'world',
      gameMode: this.gameMode,
      mapId: this.level.mapId || 'twoforts',
      time: Math.round(this.time * 100) / 100,
      phase: this.phase, winner: this.winner, scores: { ...this.scores },
      flags: this.serializeFlags(),
      koth: this.gameMode === 'koth' ? {
        owner: this.koth?.owner || null,
        cap: this.koth?.capturingTeam || null,
        p: Math.round((this.koth?.progress || 0) * 1000) / 1000,
        c: this.koth?.contested ? 1 : 0,
      } : null,
      bots: this.bots.filter((b) => b.alive || b.respawnAt).map((b) => this.snapshotActor(b)),
      humans,
      buildings: this.buildingSystem ? this.buildingSystem.serializeWorld() : [],
      hauled: this.buildingSystem ? this.buildingSystem.serializeHauled() : [],
    };
    this.net.sendWorld(world);
  }

  sendWorldNow() {
    this.sendWorld();
  }

  handleClientMessage(msg) {
    if (!this.authority || !msg) return;
    const fromActor = this.getActor(msg.from);
    if (msg.type === 'chat') {
      if (fromActor) this.hostHandleChat(fromActor, msg.channel, msg.text);
      return;
    }
    if (msg.type === 'botOrder') {
      if (fromActor) this.applyBotOrder(fromActor, msg.order);
      return;
    }
    if (msg.type === 'state') {
      const s = msg.a;
      if (!s || s.id !== msg.from || s.id === this.selfId) return;
      if (String(s.id).startsWith('bot:')) return;
      if (!CLASSES[s.c] || !TEAMS[s.t]) return;
      let actor = this.getActor(s.id);
      if (actor && !actor.isRemote) return;
      if (!actor) {
        const name = String(s.n || 'Игрок').slice(0, 24);
        actor = this.createActor({ id: s.id, name, team: s.t, cls: s.c, isRemote: true });
        actor.snapNow = true;
        this.botSyncTimer = 0;
      }
      this.applyActorSnapshot(actor, s);
      actor.lastNetAt = this.time;
      return;
    }
    if (msg.type === 'hit') {
      const attacker = msg.attacker || this.attackerInfo(fromActor);
      const opts = this.deserializeOpts(msg.opts);
      if (!attacker || !Number.isFinite(msg.amount)) return;
      if (msg.targetKind === 'human') {
        const target = msg.targetId === this.selfId ? this.local : this.getActor(msg.targetId);
        if (!target || (!target.isRemote && target !== this.local)) return;
        if (target.team === attacker.team && target !== fromActor) return;
        if (target.isRemote) {
          this.sendDirect(target.id, { type: 'hit', amount: msg.amount, opts: msg.opts || {}, attacker });
        } else {
          this.applyDamage(target, msg.amount, attacker, opts);
        }
      } else if (msg.targetKind === 'bot') {
        const target = this.getActor(msg.targetId);
        if (!target || !target.isBot || target.isRemote) return;
        if (target.team === attacker.team) return;
        this.applyDamage(target, msg.amount, attacker, opts);
      } else if (msg.targetKind === 'building') {
        const b = this.buildingSystem?.buildings.get(msg.targetId);
        if (!b || b.team === attacker.team) return;
        this.buildingSystem.applyDamage(b, msg.amount, attacker, opts);
      }
      return;
    }
    if (msg.type === 'heal') {
      let target = null;
      if (msg.targetKind === 'human') target = msg.targetId === this.selfId ? this.local : this.getActor(msg.targetId);
      else target = this.getActor(msg.targetId);
      if (!target || !target.alive) return;
      if (target.isRemote) this.sendDirect(target.id, { type: 'heal', amount: msg.amount });
      else this.applyHealDirect(target, msg.amount, 1.5);
      return;
    }
    if (msg.type === 'uberUse') {
      let target = null;
      if (msg.targetKind === 'human') target = msg.targetId === this.selfId ? this.local : this.getActor(msg.targetId);
      else target = this.getActor(msg.targetId);
      if (!target || !target.alive) return;
      if (target.isRemote) this.sendDirect(target.id, { type: 'uber', duration: msg.duration || 8 });
      else this.applyUber(target, msg.duration || 8);
      return;
    }
    if (msg.type === 'extinguish') {
      let target = null;
      if (msg.targetKind === 'human') target = msg.targetId === this.selfId ? this.local : this.getActor(msg.targetId);
      else target = this.getActor(msg.targetId);
      if (!target) return;
      if (target.isRemote) this.sendDirect(target.id, { type: 'extinguish' });
      else { target.afterburnTime = 0; target.afterburnDps = 0; target.afterburnOwner = null; }
      return;
    }
    if (msg.type === 'build' || msg.type === 'wrench' || msg.type === 'sap'
      || msg.type === 'haul' || msg.type === 'demolishCarried' || msg.type === 'placeCarried') {
      this.buildingSystem?.handleClientMessage(msg, fromActor);
      return;
    }
  }

  deserializeOpts(opts) {
    if (!opts) return {};
    const out = { ...opts };
    if (opts.knock) out.knock = new THREE.Vector3(opts.knock.x, opts.knock.y, opts.knock.z);
    return out;
  }

  applyActorSnapshot(actor, s) {
    if (!actor || !s) return;
    const wasAlive = actor.alive;
    const oldClass = actor.cls, oldTeam = actor.team;
    let changed = false;
    if (s.c !== actor.cls || s.t !== actor.team) {
      actor.cls = s.c;
      actor.team = s.t;
      actor.weaponIndex = clamp(s.w || 0, 0, CLASSES[s.c].weapons.length - 1);
      actor.character.setAppearance(s.c, s.t);
      actor.character.setWeapon(actor.currentWeaponId);
      changed = true;
      if (this.authority && oldClass !== s.c) {
        this.buildingSystem?.removeBuildingsByOwner(actor.id);
        this.botSyncTimer = 0;
      }
    }
    if (s.n) actor.name = String(s.n).slice(0, 24);
    actor.maxHp = s.mx || CLASSES[actor.cls].hp;
    actor.alive = !!s.al;
    actor.hp = actor.alive ? Math.max(1, Math.min(s.hp, actor.maxHp)) : 0;
    const wi = clamp(s.w || 0, 0, CLASSES[actor.cls].weapons.length - 1);
    if (wi !== actor.weaponIndex) { actor.weaponIndex = wi; changed = true; }
    actor.uberTimer = s.ub || 0;
    actor.cloak = !!s.cl;
    actor.cloakMeter = s.cm ?? actor.cloakMeter;
    actor.disguise = s.dg && CLASSES[s.dg.c] ? { cls: s.dg.c, team: s.dg.t } : null;
    actor.healTargetId = s.ht || null;
    actor.metal = s.mt ?? actor.metal;
    if (Array.isArray(s.st)) {
      actor.stats.kills = s.st[0] || 0;
      actor.stats.deaths = s.st[1] || 0;
      actor.stats.captures = s.st[2] || 0;
    }
    actor.weaponIndex = wi;
    actor.targetPos.set(s.x, s.y, s.z);
    actor.targetYaw = s.yw || 0;
    actor.targetPitch = s.pt || 0;
    const dist = actor.pos.distanceTo(actor.targetPos);
    if (!actor.snapNow && ((!wasAlive && actor.alive) || dist > 6 || oldTeam !== actor.team || oldClass !== actor.cls)) actor.snapNow = true;
    if (changed && actor.alive) {
      actor.character.setAppearance(actor.cls, actor.team);
      actor.character.setWeapon(actor.currentWeaponId);
    }
    if (wasAlive && !actor.alive) {
      actor.character.root.visible = false;
    }
    if (!wasAlive && actor.alive) {
      this.effects.ring(actor.targetPos.clone().add(new THREE.Vector3(0, 0.1, 0)), TEAMS[actor.team].color, 1.1, 0.45);
    }
  }

  handleWorld(world) {
    if (!world || world.type !== 'world') return;
    this.lastWorldAt = performance.now();
    this.netAlive = true;
    this.scores = { blue: world.scores?.blue || 0, red: world.scores?.red || 0 };
    this.phase = world.phase || 'playing';
    this.winner = world.winner || null;
    if (this.gameMode === 'koth' && this.koth && world.koth) {
      const prevOwner = this.koth.owner || null;
      this.koth.owner = world.koth.owner || null;
      this.koth.capturingTeam = world.koth.cap || null;
      this.koth.progress = Number(world.koth.p) || 0;
      this.koth.contested = !!world.koth.c;
      if (this.koth.owner && this.koth.owner !== prevOwner) this.notifyKothCapture(this.koth.owner);
    }

    for (const f of world.flags || []) {
      const flag = this.flags[f.t];
      if (!flag) continue;
      flag.state = f.s;
      flag.carrierId = f.c || null;
      flag.dropTime = f.dt || 0;
      flag.pos.set(f.x, f.y, f.z);
    }
    this.local.carryingFlag = null;
    for (const actor of this.actorList) actor.carryingFlag = null;
    for (const f of world.flags || []) {
      if (f.c === this.selfId) this.local.carryingFlag = f.t;
      else if (f.c) {
        const carrier = this.getActor(f.c);
        if (carrier) carrier.carryingFlag = f.t;
      }
    }

    const keep = new Set();
    const touched = new Set();
    for (const h of world.humans || []) {
      if (h.id === this.selfId) { keep.add(h.id); continue; }
      let actor = this.getActor(h.id);
      if (!actor) {
        actor = this.createActor({ id: h.id, name: h.n, team: h.t, cls: h.c, isRemote: true });
        actor.snapNow = true;
      }
      if (!actor.isRemote) continue;
      this.applyActorSnapshot(actor, h);
      keep.add(h.id); touched.add(h.id);
    }
    for (const b of world.bots || []) {
      let actor = this.getActor(b.id);
      if (!actor) {
        actor = this.createActor({ id: b.id, name: b.n, team: b.t, cls: b.c, isRemote: true, isBot: true });
        actor.snapNow = true;
      }
      if (!actor.isRemote) continue;
      this.applyActorSnapshot(actor, b);
      keep.add(b.id); touched.add(b.id);
    }
    for (const actor of [...this.actorList]) {
      if (actor.isRemote && !keep.has(actor.id)) this.removeActor(actor);
      else if (actor.isRemote && !touched.has(actor.id) && actor.id !== this.selfId) {
        // Keep local-only extras out of the rendered world.
      }
    }
    this.buildingSystem?.applyWorld(world.buildings || []);
    this.buildingSystem?.applyWorldHauled(world.hauled || []);

    if (this.phase === 'ended' && !this.roundEndEmitted) {
      this.roundEndEmitted = true;
      this.endedAt = this.time;
      this.sfx((this.winner === this.local.team) ? 'victory' : 'defeat', { volume: 0.9 });
      this.emit('roundEnd', { winner: this.winner, scores: { ...this.scores } });
    }
  }

  handleDirect(msg) {
    if (!msg) return;
    if (msg.to && msg.to !== this.selfId) return;
    const local = this.local;
    switch (msg.type) {
      case 'hit': {
        this.applyDamage(local, msg.amount || 0, msg.attacker || null, this.deserializeOpts(msg.opts));
        break;
      }
      case 'heal': {
        this.applyHealDirect(local, msg.amount || 0, 1.5);
        break;
      }
      case 'supply': {
        this.applySupplyDirect(local, msg.heal || 0, msg.ammoFrac || 0, msg.metal || 0);
        break;
      }
      case 'uber': {
        this.applyUber(local, msg.duration || 8);
        break;
      }
      case 'extinguish': {
        local.afterburnTime = 0; local.afterburnDps = 0; local.afterburnOwner = null;
        break;
      }
      case 'teleport': {
        this.applyTeleport(msg.x, msg.y, msg.z, msg.yaw || local.yaw);
        break;
      }
      case 'capture': {
        local.stats.captures = (local.stats.captures || 0) + 1;
        break;
      }
      case 'notice': {
        this.emit('notice', { text: msg.text || '', tone: msg.tone || 'neutral' });
        break;
      }
      case 'chat': {
        this.handleChatEntry(msg);
        break;
      }
      default: break;
    }
  }
}
