// Application shell: boot, menus, match lifecycle, pointer lock, keyboard/mouse input
// and the bridge between the 3D world, UI and online rooms.

import '@fontsource/russo-one/latin-400.css';
import '@fontsource/russo-one/cyrillic-400.css';
import '@fontsource/oswald/latin-400.css';
import '@fontsource/oswald/cyrillic-400.css';
import '@fontsource/oswald/latin-500.css';
import '@fontsource/oswald/cyrillic-500.css';
import '@fontsource/oswald/latin-700.css';
import '@fontsource/oswald/cyrillic-700.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/cyrillic-400.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/cyrillic-600.css';
import './style.css';

import * as THREE from 'three';
import { Level } from './map.js';
import { Match } from './match.js';
import { UI } from './ui.js';
import { InputState } from './input.js';
import { AudioManager } from './audio.js';
import { Network, Lobby, normalizeRoomCode } from './net.js';
import { CLASSES, CLASS_ORDER, TEAMS, GAME_MODES } from './config.js';

const URL_PARAMS = new URLSearchParams(location.search);
const DEBUG_NO_GL = URL_PARAMS.has('nogl');
const DEBUG_NO_LOCK = URL_PARAMS.has('nolock');
const SETTINGS_KEY = 'tf2lp.settings';
const CODE_LEN = 5;
const PROFILE_KEY = 'tf2lp.profile';
const HISTORY_KEY = 'tf2lp.history';
const DEFAULT_SETTINGS = { sensitivity: 0.0024, fov: 68, volume: 0.65 };

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
}
function saveJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
}
function sanitizeNickname(raw) {
  return String(raw || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
}

class App {
  constructor() {
    // Optional custom relay for self-hosters and local tests, e.g.
    // ?relay=wss://my-broker.example/mqtt. Both the host and joiners must use it.
    const relayParam = URL_PARAMS.get('relay');
    this.customRelay = '';
    if (relayParam && /^wss?:\/\//i.test(relayParam)) {
      this.customRelay = relayParam;
      Network.relays = [{ key: 'L', name: 'Свой relay', url: relayParam }];
    }
    this.state = 'boot';
    this.canvas = document.getElementById('viewport');
    this.input = new InputState();
    this.audio = new AudioManager();
    this.ui = new UI();
    const st = loadJSON(SETTINGS_KEY, DEFAULT_SETTINGS);
    this.settings = {
      sensitivity: clamp(Number(st.sensitivity) || DEFAULT_SETTINGS.sensitivity, 0.0008, 0.006),
      fov: clamp(Number(st.fov) || DEFAULT_SETTINGS.fov, 56, 92),
      volume: clamp(Number.isFinite(Number(st.volume)) ? Number(st.volume) : DEFAULT_SETTINGS.volume, 0, 1),
    };
    this.audio.setVolume(this.settings.volume);
    this.ui.setSettings(this.settings);

    this.ui.onSettingsChange = (next) => this.applySettings(next);
    this.ui.onHudPause = () => { try { this.audio.init(); } catch { /* ignore */ } this.openPause(); };
    this.ui.onModalClose = (name) => {
      if (name === 'online') this.stopLobbyListener();
    };
    this.ui.onJoinRoom = (code) => this.joinRoomFromLobby(code);
    this.ui.onModeChange = (mode) => this.onLandingModeChange(mode);
    this.ui.onChatSubmit = () => this.submitChat();
    this.ui.onChatCancel = () => this.closeChat();
    this.ui.onChatToggleChannel = () => this.toggleChatChannel();

    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.level = null;
    this.match = null;
    this.network = null;
    this.lobby = null;
    this.chatOpen = false;
    this.chatChannel = 'team';
    this.radial = null;
    this.currentConfig = null;
    this.isOnline = false;
    this.roomCode = '';

    this.state = 'boot';
    this.paused = false;
    this.controlPaused = false;
    this.netError = false;
    // Online link tracking (see onNetStatus / onNetLost / onNetWorld below).
    // `netLoss` describes the outage that froze the match; only a loss marked
    // recoverable (a transient relay/host hiccup, never "host ended the room")
    // is cleared automatically once fresh world snapshots arrive again.
    this.netLoss = null;
    this.netLinkUp = true;
    this.netOutageNotified = false;
    this._netUnsub = [];
    this.hadLock = false;
    this.expectUnlock = false;
    this.connecting = false;
    this.menuTime = 0;
    this.lastTime = 0;
    this.roundEndTimer = null;
    this.lastHurtAt = 0;
    this.currentRoomPending = false;
    this.audioPrimed = false;

    // Elements used only by the app shell.
    this.els = {
      landing: document.getElementById('landing'),
      nickname: document.getElementById('nickname'),
      nickError: document.getElementById('nick-error'),
      onlineModal: document.getElementById('online-modal'),
      onlineCode: document.getElementById('online-code'),
      onlineCreate: document.getElementById('online-create'),
      onlineJoin: document.getElementById('online-join'),
      onlineNote: document.getElementById('online-note'),
      playOffline: document.getElementById('play-offline'),
      openOnline: document.getElementById('open-online'),
      openSettingsLanding: document.getElementById('open-settings-landing'),
      openHistoryLanding: document.getElementById('open-history-landing'),
      endHistory: document.getElementById('end-history-btn'),
      settings: document.getElementById('settings-modal'),
      loading: document.getElementById('loading'),
      resume: document.getElementById('resume-btn'),
      changeClass: document.getElementById('change-class-btn'),
      pauseSettings: document.getElementById('pause-settings-btn'),
      leave: document.getElementById('leave-btn'),
      endAgain: document.getElementById('end-again-btn'),
      endMenu: document.getElementById('end-menu-btn'),
      netErrorMenu: document.getElementById('net-error-menu-btn'),
    };

    const profile = loadJSON(PROFILE_KEY, { name: '', cls: 'soldier', team: 'blue', gameMode: 'ctf' });
    this.initialGameMode = GAME_MODES[profile.gameMode] ? profile.gameMode : 'ctf';
    this.ui.setLandingState({
      name: sanitizeNickname(profile.name),
      cls: CLASSES[profile.cls] ? profile.cls : 'soldier',
      team: TEAMS[profile.team] ? profile.team : 'blue',
      gameMode: this.initialGameMode,
    });
    this.ui.onSound = (name) => {
      try { this.audio.init(); this.audio.play(name, { volume: 0.22 }); } catch { /* ignore */ }
    };
    // A room code in the URL prefills the join flow. The host's address bar is
    // updated with ?room=XXXXX after creating a room.
    const pendingRoom = normalizeRoomCode(URL_PARAMS.get('room') || '');
    if (pendingRoom.length >= CODE_LEN) {
      this.els.onlineCode.value = pendingRoom;
      this.currentRoomPending = true;
    }

    this.bindPointerEvents();
    this.bindInput();
    this.bindButtons();

    window.__tf2 = this;
    requestAnimationFrame(() => this.initWorld());
  }

  async initWorld() {
    const ui = this.ui;
    try {
      ui.setBootStatus('Собираем два форта…', 0.08);
      await new Promise((r) => requestAnimationFrame(() => r()));
      if (!DEBUG_NO_GL) {
        this.renderer = new THREE.WebGLRenderer({
          canvas: this.canvas, antialias: true, powerPreference: 'high-performance',
        });
        this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
        this.renderer.setSize(window.innerWidth, window.innerHeight, false);
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFShadowMap;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.04;
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      }
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.06, 900);
      this.camera.position.set(48, 27, 66);
      this.camera.lookAt(0, 4, 0);
      ui.setBootStatus('Возводим форты и мост…', 0.28);
      await new Promise((r) => requestAnimationFrame(() => r()));
      this.level = new Level(this.scene, GAME_MODES[this.initialGameMode]?.mapId || 'twoforts');
      ui.setBootStatus('Расставляем разведданные…', 0.78);
      await new Promise((r) => requestAnimationFrame(() => r()));
      ui.setBootStatus('Готово', 1);
    } catch (err) {
      console.error(err);
      ui.setBootStatus('WebGL не запустился. Включите аппаратное ускорение или обновите браузер.', 1);
      const status = document.getElementById('boot-status');
      if (status) status.style.color = '#ef7c69';
      return;
    }
    await new Promise((r) => setTimeout(r, 240));
    ui.hideBoot();
    this.state = 'menu';
    this.ui.showLanding(true);
    this.ui.showHud(false);
    this.lastTime = performance.now();
    if (this.currentRoomPending) {
      // An invite link must not hide the nickname field behind the online modal.
      // The code is already in the join input; tell the player what to do.
      this.els.nickname.focus();
      this.ui.toast(`Вас пригласили в комнату ${this.els.onlineCode.value || '—'}. Введите ник и откройте «Сетевая игра».`, 'neutral');
    }
    requestAnimationFrame((t) => this.loop(t));
  }

  // ---------------------------------------------------------------------------
  // Persistent settings and profile
  // ---------------------------------------------------------------------------

  applySettings(next) {
    this.settings.sensitivity = clamp(Number(next.sensitivity) || this.settings.sensitivity, 0.0008, 0.006);
    this.settings.fov = clamp(Number(next.fov) || this.settings.fov, 56, 92);
    this.settings.volume = clamp(Number.isFinite(Number(next.volume)) ? Number(next.volume) : this.settings.volume, 0, 1);
    this.audio.setVolume(this.settings.volume);
    this.ui.setSettings(this.settings);
    if (this.match) this.match.settings = this.settings;
    saveJSON(SETTINGS_KEY, this.settings);
  }

  readLandingConfig({ alert = true } = {}) {
    const raw = this.ui.getLandingConfig();
    const name = sanitizeNickname(raw.name);
    if (name.length < 2) {
      if (alert) {
        this.ui.showNickError('Введите ник — минимум 2 символа.');
        this.ui.closeModal('online');
        this.stopLobbyListener();
      }
      return null;
    }
    const cls = CLASSES[raw.cls] ? raw.cls : 'soldier';
    const team = TEAMS[raw.team] ? raw.team : 'blue';
    const gameMode = GAME_MODES[raw.gameMode] ? raw.gameMode : 'ctf';
    this.els.nickname.value = name;
    return { name, cls, team, gameMode };
  }

  saveProfile(config) {
    saveJSON(PROFILE_KEY, { name: config.name, cls: config.cls, team: config.team, gameMode: config.gameMode || 'ctf' });
  }

  ensureLevel(gameMode) {
    const mode = GAME_MODES[gameMode] ? gameMode : 'ctf';
    const mapId = GAME_MODES[mode].mapId;
    if (this.level?.mapId === mapId) return;
    if (this.match) return;
    try { this.level?.dispose(); } catch { /* ignore */ }
    this.level = new Level(this.scene, mapId);
  }

  onLandingModeChange(mode) {
    if (this.state !== 'menu' || this.match) return;
    try {
      this.audio.init();
      this.ensureLevel(mode);
      this.initialGameMode = mode;
    } catch (err) {
      console.error(err);
      this.ui.toast('Не удалось построить выбранную карту.', 'warn');
    }
  }

  // ---------------------------------------------------------------------------
  // Match lifecycle
  // ---------------------------------------------------------------------------

  startOffline() {
    if (this.state !== 'menu' || this.connecting) return;
    const config = this.readLandingConfig();
    if (!config) return;
    this.audio.init();
    this.saveProfile(config);
    this.currentConfig = config;
    this.clearRoundEnd();
    this.closeModals();
    this.ui.showLanding(false);
    this.ui.showHud(false);
    this.ui.clearTransient();
    this.updateUrlRoom('');
    try {
      this.startMatch({ mode: 'offline', network: null, config });
    } catch (err) {
      console.error(err);
      this.failToMenu('Не удалось запустить матч. Попробуйте ещё раз.');
    }
  }

  /**
   * @param {{mode:'offline'|'online', network: Network|null, config:{name:string,cls:string,team:string}, roomCode?:string}} opts
   */
  startMatch({ mode, network, config, roomCode = '' }) {
    this.ensureLevel(config.gameMode);
    this.audio.init();
    this.audio.setVolume(this.settings.volume);
    this._detachNetObservers();
    this.network = network || null;
    this.isOnline = mode === 'online' && !!network;
    this.roomCode = roomCode || '';
    this.match = new Match({
      level: this.level, scene: this.scene, camera: this.camera, renderer: this.renderer,
      audio: this.audio, input: this.input, settings: this.settings,
      local: { name: config.name, team: config.team, cls: config.cls },
      gameMode: config.gameMode || 'ctf',
      online: this.isOnline ? { net: network, mode: network.mode, roomCode: this.roomCode } : null,
    });
    this.currentConfig = { ...config };
    this.saveProfile(this.currentConfig);
    this.state = 'playing';
    this.paused = false;
    this.controlPaused = false;
    this.netError = false;
    this.netLoss = null;
    this.netLinkUp = true;
    this.netOutageNotified = false;
    this.hadLock = false;
    this.expectUnlock = false;
    this.roundEndShown = false;
    this.clearRoundEnd();

    const m = this.match;
    m.on('feed', (entry) => this.ui.addFeed(entry, m.selfId));
    m.on('chat', (entry) => this.ui.addChatMessage(entry, m.selfId));
    m.on('announce', (e) => this.ui.announce(e.text, e.tone || 'neutral', e.big));
    m.on('notice', (e) => this.ui.toast(e.text, e.tone || 'neutral'));
    m.on('hit', (e) => this.ui.hitmarker(e));
    m.on('hurt', () => this.ui.hurt());
    m.on('localDied', (e) => this.onLocalDied(m, e));
    m.on('localSpawned', () => this.onLocalSpawned());
    m.on('roundEnd', (e) => this.onRoundEnd(m, e));
    m.on('netLost', (e) => this.onNetLost(e));
    if (this.isOnline) {
      // The browser cannot be forced into pointer lock after an async network
      // handshake, so give the fresh spawn a short grace period for the click.
      m.local.safeUntil = m.time + 7;
      // Extra observers (net.js 'status' / 'world' events) on top of the match's
      // own netLost handler: they let the app shell notify the host about relay
      // hiccups and let a guest leave the frozen "connection lost" state as
      // soon as fresh world snapshots flow again.
      this._attachNetObservers(network, m);
    }

    this.ui.showLanding(false);
    this.ui.showHud(true);
    this.ui.clearChat();
    this.ui.showChat(this.isOnline);
    this.ui.hideDeath();
    this.ui.showPause(false);
    this.ui.showEnd(false);
    this.ui.showNetError(false);
    this.ui.showScoreboard(false);
    this.ui.showEnterOverlay(false);
    this.ui.setRoomInfo(this.roomCode || '');
    this.ui.currentMatch = m;
    this.ui.clearTransient();
    this.ui.closeModal('online');
    this.ui.closeModal('settings');
    this.stopLobbyListener();
    this.ui.setLandingState({
      name: config.name, cls: config.cls, team: config.team, gameMode: config.gameMode,
    });
    this.els.nickname.value = config.name;
    this.currentRoomPending = false;
    document.activeElement?.blur?.();
    this.updateUrlRoom(this.roomCode || '');
    const modeDef = GAME_MODES[config.gameMode] || GAME_MODES.ctf;
    this.ui.announce(modeDef.announce, 'neutral');
    if (!DEBUG_NO_LOCK) this.requestPointerLock();
  }

  disposeMatch() {
    this.clearRoundEnd();
    this._detachNetObservers();
    this.closeChat();
    this.cancelRadial();
    this.ui.showChat(false);
    const net = this.network;
    this.network = null;
    if (net) {
      try { net.close({ announce: net.mode === 'host' }); } catch { /* ignore */ }
    }
    if (this.match) {
      try { this.match.dispose(); } catch (err) { console.warn(err); }
      this.match = null;
    }
    this.ui.currentMatch = null;
    this.isOnline = false;
    this.roomCode = '';
    this.netError = false;
    this.netLoss = null;
    this.netLinkUp = true;
    this.netOutageNotified = false;
    this.paused = false;
    this.controlPaused = false;
    this.input.releaseAll();
  }

  leaveToMenu() {
    if (this.state === 'menu') return;
    this.state = 'menu';
    this.stopLobbyListener();
    this.expectUnlock = true;
    if (document.pointerLockElement === this.canvas) {
      try { document.exitPointerLock(); } catch { /* ignore */ }
    }
    this.ui.showHud(false);
    this.ui.hideDeath();
    this.ui.showPause(false);
    this.ui.showEnd(false);
    this.ui.showNetError(false);
    this.ui.showScoreboard(false);
    this.ui.showEnterOverlay(false);
    this.ui.clearTransient();
    this.ui.closeModal('settings');
    this.ui.closeModal('online');
    this.disposeMatch();
    this.ui.setLandingState({
      name: this.currentConfig?.name || this.els.nickname.value || '',
      cls: this.currentConfig?.cls || this.ui.selectedClass,
      team: this.currentConfig?.team || this.ui.team,
      gameMode: this.currentConfig?.gameMode || 'ctf',
    });
    this.els.nickname.value = this.currentConfig?.name || this.els.nickname.value;
    this.ui.showLanding(true);
    this.updateUrlRoom('');
    this.hadLock = false;
    this.paused = false;
    this.controlPaused = false;
    this.ui.showHud(false);
    this.audio.setListener?.(new THREE.Vector3(0, 20, 0), new THREE.Vector3(1, 0, 0));
    document.activeElement?.blur?.();
  }

  restartOffline() {
    if (!this.match || this.isOnline) return;
    const config = {
      name: this.match.local.name,
      cls: this.match.local.cls,
      team: this.match.local.team,
      gameMode: this.match.gameMode || 'ctf',
    };
    this.clearRoundEnd();
    this.ui.hideDeath();
    this.ui.showEnd(false);
    this.ui.showPause(false);
    this.ui.showNetError(false);
    this.ui.showEnterOverlay(false);
    this.ui.showScoreboard(false);
    const old = this.match;
    this.match = null;
    if (this.network) {
      try { this.network.close({ announce: false }); } catch { /* ignore */ }
      this.network = null;
    }
    try { old.dispose(); } catch (err) { console.warn(err); }
    this.ui.currentMatch = null;
    this.currentConfig = config;
    this.state = 'playing';
    this.saveProfile(config);
    try {
      this.startMatch({ mode: 'offline', network: null, config });
    } catch (err) {
      console.error(err);
      this.failToMenu('Не удалось перезапустить матч.');
    }
  }

  failToMenu(message) {
    this.ui.showLoading(false);
    this.ui.showHud(false);
    this.ui.hideDeath();
    this.ui.showPause(false);
    this.ui.showEnd(false);
    this.ui.showNetError(false);
    this.ui.showEnterOverlay(false);
    this.state = 'menu';
    this.disposeMatch();
    this.ui.showLanding(true);
    this.ui.toast(message, 'warn');
  }

  onLocalDied(match, e) {
    if (!this.match || match !== this.match) return;
    if (match.phase !== 'playing') return;
    this.paused = false;
    this.controlPaused = false;
    this.ui.showPause(false);
    this.ui.showScoreboard(false);
    this.ui.showEnterOverlay(false);
    this.closeChat();
    this.cancelRadial();
    this.input.releaseAll();
    this.ui.showDeath(match, e.actor);
    // Keep pointer lock active so the player respawns without a click. The
    // class can be changed with 1-9 while the respawn timer runs.
    this.audio.play?.('click', { volume: 0.12 });
  }

  onLocalSpawned() {
    this.ui.hideDeath();
    const m = this.match;
    if (!m) return;
    this.currentConfig = { ...(this.currentConfig || {}), cls: m.local.cls, team: m.local.team };
    this.saveProfile(this.currentConfig);
    const pointerLost = !DEBUG_NO_LOCK && document.pointerLockElement !== this.canvas;
    if (pointerLost && m.phase === 'playing' && this.state === 'playing') {
      // Death may have happened while the player had already lost pointer
      // lock (e.g. online pause). Ask for one click to resume mouse control.
      this.ui.showEnterOverlay(true);
      this.input.releaseAll();
      if (!this.isOnline) this.controlPaused = true;
      else m.local.safeUntil = m.time + 4;
    }
  }

  // ---------------------------------------------------------------------------
  // Chat, quick phrases and bot orders
  // ---------------------------------------------------------------------------

  openChat() {
    if (this.chatOpen) return;
    if (!this.isOnline) {
      this.ui.toast('Чат доступен только в сетевой игре.', 'neutral');
      return;
    }
    if (this.state !== 'playing' || !this.match || this.match.phase !== 'playing') return;
    if (this.netError || this.paused || this.controlPaused) return;
    if (!this.match.local.alive) {
      // Dead players keep their respawn timer and class picker, but cannot chat.
      // Say so instead of silently swallowing Enter.
      this.ui.toast('Чат недоступен, пока вы возрождаетесь.', 'neutral');
      return;
    }
    this.cancelRadial();
    this.chatOpen = true;
    this.chatChannel = 'team';
    this.input.releaseAll();
    this.ui.openChatInput('team');
  }

  closeChat() {
    if (!this.chatOpen) return;
    this.chatOpen = false;
    this.chatChannel = 'team';
    this.ui.closeChatInput();
    this.input.releaseAll();
  }

  submitChat() {
    if (!this.chatOpen) return;
    const input = this.ui.els.chatInput;
    const text = input?.value || '';
    const channel = this.chatChannel;
    if (text.trim()) this.match?.sendChat(text, channel);
    this.closeChat();
  }

  toggleChatChannel() {
    if (!this.chatOpen) return;
    this.chatChannel = this.chatChannel === 'team' ? 'all' : 'team';
    this.ui.setChatChannel(this.chatChannel);
  }

  openRadial(kind) {
    if (this.radial || this.chatOpen) return;
    const m = this.match;
    if (this.state !== 'playing' || !m || m.phase !== 'playing' || !m.local.alive) return;
    if (this.paused || this.controlPaused || this.netError) return;
    if (kind === 'chat' && !this.isOnline) {
      this.ui.toast('Быстрые фразы доступны только в сетевой игре.', 'neutral');
      return;
    }
    if (kind === 'bots' && !m.actorList.some((a) => a.isBot && a.team === m.local.team)) {
      this.ui.toast('На вашей команде нет ботов.', 'neutral');
      return;
    }
    const items = kind === 'chat'
      ? [
        { label: 'В АТАКУ!', value: 'В атаку!' },
        { label: 'ШПИОН!', value: 'Шпион!' },
        { label: 'ЛЕЧУ!', value: 'Лечу!' },
        { label: 'НА БАЗУ!', value: 'На базу!' },
      ]
      : [
        { label: 'В АТАКУ', value: 'attack' },
        { label: 'ДЕРЖАТЬ ТОЧКУ', value: 'defend' },
        { label: 'ЗА МНОЙ', value: 'follow' },
        { label: 'СВОБОДНЫЙ БОЙ', value: 'free' },
      ];
    this.radial = {
      kind,
      key: kind === 'chat' ? 'KeyV' : 'KeyZ',
      dx: 0,
      dy: 0,
      selection: -1,
      items,
    };
    this.input.releaseAll();
    this.ui.showRadial({
      title: kind === 'chat' ? 'БЫСТРЫЕ ФРАЗЫ' : 'ПРИКАЗ БОТАМ',
      hint: kind === 'chat'
        ? 'Мышь — выбор · ЛКМ — отправить · V — закрыть'
        : 'Мышь — выбор · ЛКМ — подтвердить · Z — закрыть',
      items: items.map((item) => item.label),
    });
  }

  cancelRadial() {
    if (!this.radial) return;
    this.radial = null;
    this.ui.hideRadial();
    this.input.releaseAll();
  }

  updateRadialFromMouse(dx, dy) {
    const r = this.radial;
    if (!r) return;
    r.dx += dx;
    r.dy += dy;
    const dist = Math.hypot(r.dx, r.dy);
    let next = -1;
    if (dist >= 28) {
      if (Math.abs(r.dx) > Math.abs(r.dy)) next = r.dx > 0 ? 1 : 3;
      else next = r.dy > 0 ? 2 : 0;
    }
    if (next !== r.selection) {
      r.selection = next;
      this.ui.setRadialSelection(next);
    }
  }

  confirmRadial(index = this.radial?.selection) {
    const r = this.radial;
    if (!r) return;
    if (!Number.isInteger(index) || index < 0 || index >= r.items.length) return;
    const item = r.items[index];
    const kind = r.kind;
    this.cancelRadial();
    if (!item) return;
    if (kind === 'chat') {
      if (!this.match?.sendChat(item.value, 'team')) {
        this.ui.toast('Не удалось отправить сообщение.', 'warn');
      }
    } else if (kind === 'bots') {
      const ok = this.match?.issueBotOrder(item.value);
      if (ok) this.ui.toast(`Ботам: ${item.label.toLowerCase()}`, 'neutral');
      else this.ui.toast('Не удалось отдать приказ.', 'warn');
    }
  }

  openHistory() {
    try { this.audio.init(); } catch { /* ignore */ }
    const entries = loadJSON(HISTORY_KEY, []);
    this.ui.showHistory(Array.isArray(entries) ? entries : []);
    this.ui.openModal('history');
  }

  recordMatchHistory(payload) {
    if (!payload || !payload.localStats) return;
    const stats = payload.localStats;
    const entry = {
      at: Date.now(),
      gameMode: payload.gameMode || 'ctf',
      modeName: payload.gameMode === 'koth' ? 'Король горы' : 'Захват разведданных',
      mapName: payload.mapName || 'Два форта',
      result: payload.winner ? (payload.winner === payload.localTeam ? 'win' : 'loss') : 'draw',
      scores: { blue: payload.scores?.blue || 0, red: payload.scores?.red || 0 },
      localTeam: payload.localTeam,
      localCls: payload.localCls,
      online: !!payload.online,
      stats: {
        kills: stats.kills || 0,
        deaths: stats.deaths || 0,
        captures: stats.captures || 0,
        shots: stats.shots || 0,
        hits: stats.hits || 0,
        damage: stats.damage || 0,
        healing: stats.healing || 0,
        dominations: stats.dominations || 0,
        revenges: stats.revenges || 0,
        streak: stats.streak || 0,
        bestStreak: stats.bestStreak || 0,
      },
    };
    const previous = loadJSON(HISTORY_KEY, []);
    const list = Array.isArray(previous) ? previous : [];
    list.unshift(entry);
    saveJSON(HISTORY_KEY, list.slice(0, 8));
  }

  onRoundEnd(match, e) {
    if (!this.match || match !== this.match) return;
    if (this.roundEndTimer) return;
    this.closeChat();
    this.cancelRadial();
    this.input.releaseAll();
    this.ui.showScoreboard(false);
    this.ui.hideDeath();
    this.ui.showPause(false);
    this.ui.showEnterOverlay(false);
    this.paused = false;
    this.controlPaused = false;
    if (document.pointerLockElement === this.canvas) {
      this.expectUnlock = true;
      try { document.exitPointerLock(); } catch { /* ignore */ }
    }
    this.hadLock = false;
    const ls = match.local.stats;
    const payload = {
      winner: e.winner,
      scores: e.scores,
      localTeam: match.local.team,
      localCls: match.local.cls,
      localStats: {
        kills: ls.kills || 0, deaths: ls.deaths || 0, captures: ls.captures || 0,
        shots: ls.shots || 0, hits: ls.hits || 0, damage: ls.damage || 0, healing: ls.healing || 0,
        dominations: ls.dominations || 0, revenges: ls.revenges || 0,
        streak: ls.streak || 0, bestStreak: ls.bestStreak || 0,
      },
      gameMode: match.gameMode || 'ctf',
      mapName: match.level.mapId === 'koth' ? 'Перевал' : 'Два форта',
      players: match.actorList.map((a) => ({
        name: a.name, team: a.team, score: a.score, kills: a.stats.kills || 0, isLocal: a.isLocal,
      })),
      online: this.isOnline,
    };
    this.recordMatchHistory(payload);
    this.roundEndTimer = setTimeout(() => {
      this.roundEndTimer = null;
      if (!this.match || this.match !== match) return;
      this.ui.showHud(false);
      this.ui.showEnterOverlay(false);
      this.ui.showEndSummary(payload);
      this.roundEndShown = true;
    }, 1500);
  }

  clearRoundEnd() {
    if (this.roundEndTimer) {
      clearTimeout(this.roundEndTimer);
      this.roundEndTimer = null;
    }
  }

  onNetLost(e) {
    if (!this.match || this.state !== 'playing') return;
    // A finished match stays on its results screen even if the host closes the room.
    if (this.match.phase === 'ended' || this.roundEndTimer || this.roundEndShown) return;
    const reason = e?.reason || 'Соединение потеряно.';
    // "Хост закрыл комнату" (host-ended) is final: there is nothing to reconnect
    // to. Everything else — the relay closing/going offline, or the host going
    // silent (watchdog) — is treated as a transient outage that may heal itself
    // once fresh world snapshots arrive again.
    const final = this.network?.hostEnded === true || /Хост закрыл комнату/i.test(reason);
    const recoverable = !final && e?.recoverable !== false;
    const displayReason = final ? 'Хост закрыл комнату.' : reason;
    const alreadyFrozen = this.netError;
    const prevLoss = this.netLoss;
    this.netError = true;
    if (alreadyFrozen) {
      // Already frozen on the overlay: never stack toasts or repeat the unlock.
      // A final cause ("Хост закрыл комнату.") is sticky: a late watchdog/close
      // reason (e.g. a failed mqtt reconnect attempt after the end frame had
      // already arrived) must not downgrade the message to a generic one.
      if (prevLoss && !prevLoss.recoverable) {
        this.netLoss = { ...prevLoss, at: performance.now() };
        return;
      }
      this.netLoss = { reason: displayReason, recoverable, at: performance.now() };
      if (!recoverable) this.ui.showNetError(true, displayReason);
      return;
    }
    this.netLoss = { reason: displayReason, recoverable, at: performance.now() };
    this.closeChat();
    this.cancelRadial();
    this.input.releaseAll();
    this.ui.showEnterOverlay(false);
    this.ui.showScoreboard(false);
    this.ui.showPause(false);
    this.ui.hideDeath();
    // The pause overlay was just hidden; don't leave the app logically paused.
    this.paused = false;
    this.controlPaused = false;
    this.ui.showNetError(true, displayReason);
    if (document.pointerLockElement === this.canvas) {
      this.expectUnlock = true;
      try { document.exitPointerLock(); } catch { /* ignore */ }
    }
    this.hadLock = false;
  }

  // ---------------------------------------------------------------------------
  // Online link state: relay loss, reconnect and automatic recovery.
  // net.js emits 'status' and 'world' events in addition to the callbacks that
  // match.js installs (onStatus/onWorld); these observers belong to the shell.
  // ---------------------------------------------------------------------------

  _attachNetObservers(net, match) {
    this._detachNetObservers();
    if (!net || typeof net.on !== 'function') return;
    this._netUnsub = [
      net.on('status', (status) => this.onNetStatus(net, match, status)),
      net.on('world', (world) => this.onNetWorld(net, match, world)),
    ];
  }

  _detachNetObservers() {
    const offs = this._netUnsub || [];
    this._netUnsub = [];
    for (const off of offs) {
      try { off(); } catch { /* ignore */ }
    }
  }

  _netLossNotifiable(match) {
    // Only notify while a live match is actually being played (not on the
    // results screen, in the menu, or after the match was disposed).
    return !!match && this.match === match && this.state === 'playing'
      && match.phase === 'playing' && !match.disposed
      && !this.roundEndTimer && !this.roundEndShown;
  }

  onNetStatus(net, match, status) {
    if (!net || !match || this.network !== net || this.match !== match) return;
    if (status === 'host-ended') {
      // The room is closed for good. If a transient outage was already showing,
      // turn the overlay into the final message; never auto-recover from this.
      if (this.netError) {
        this.netLoss = { reason: 'Хост закрыл комнату.', recoverable: false, at: performance.now() };
        this.ui.showNetError(true, 'Хост закрыл комнату.');
      }
      this.netLinkUp = false;
      return;
    }
    if (status === 'reconnecting' || status === 'disconnected' || status === 'closed') {
      // One outage = one notification. mqtt.js fires close/offline/reconnect
      // repeatedly while retrying; only the first transition counts.
      if (!this.netLinkUp) return;
      this.netLinkUp = false;
      // The host keeps simulating locally; it only needs to know that the relay
      // is gone and that world snapshots are not reaching guests.
      if (match.isHost && !this.netOutageNotified && this._netLossNotifiable(match)) {
        this.netOutageNotified = true;
        this.ui.toast('Связь с relay потеряна. Переподключаемся…', 'warn');
      }
      return;
    }
    if (status === 'connected') {
      const wasDown = !this.netLinkUp;
      this.netLinkUp = true;
      if (!wasDown) return;
      if (match.isHost) {
        // Back on the relay: push a fresh snapshot immediately instead of
        // waiting for the 12 Hz timer / the next simulation tick.
        if (!match.disposed) {
          try { match.sendWorldNow?.(); } catch (err) { console.warn(err); }
        }
        if (this.netOutageNotified) {
          this.netOutageNotified = false;
          if (this._netLossNotifiable(match)) this.ui.toast('Связь восстановлена.', 'neutral');
        }
      }
      // Guest: a relay reconnect alone is not enough (the host may still be
      // offline or the room may be closed); see onNetWorld.
    }
  }

  onNetWorld(net, match, world) {
    if (!net || !match || this.network !== net || this.match !== match) return;
    if (!world || world.type !== 'world') return;
    if (!this.netError) return;
    // Only a transient loss may heal itself. "Хост закрыл комнату" / host-ended
    // stays final even if a late snapshot was already in flight.
    if (net.hostEnded || !this.netLoss || !this.netLoss.recoverable) return;
    this._recoverFromNetLoss(match);
  }

  _recoverFromNetLoss(match) {
    this.netError = false;
    this.netLoss = null;
    this.netLinkUp = true;
    this.netOutageNotified = false;
    this.ui.showNetError(false);
    this.ui.toast('Связь восстановлена.', 'neutral');
    // The overlay released pointer lock; ask for it back. Without a user gesture
    // the browser may refuse, in which case the usual click-to-resume overlay
    // appears (onPointerLockFailure) rather than leaving the mouse dead.
    if (!DEBUG_NO_LOCK && this.state === 'playing' && match && match.phase === 'playing'
        && match.local?.alive && document.pointerLockElement !== this.canvas) {
      this.requestPointerLock();
    }
  }

  // ---------------------------------------------------------------------------
  // Online rooms
  // ---------------------------------------------------------------------------

  _relayNames(sep = ', ') {
    return (Network.relays || []).map((r) => r.name || r.key).join(sep);
  }

  openOnlineModal() {
    try { this.audio.init(); } catch { /* ignore */ }
    this.ui.openModal('online');
    this.els.onlineNote.textContent = this.currentRoomPending
      ? 'Код из ссылки уже подставлен. Введите ник в главном меню и нажмите «Войти».'
      : this.customRelay
        ? `Свой relay: ${this.customRelay} (ключ комнаты L).`
        : `Публичный MQTT-relay (${this._relayNames(' / ')}) · без регистрации · до 18 игроков`;
    const code = normalizeRoomCode(this.els.onlineCode.value);
    if (code) this.els.onlineCode.value = code;
    this.startLobbyListener();
    setTimeout(() => {
      if (this.els.onlineCode.value) this.els.onlineCode.focus();
    }, 60);
  }

  startLobbyListener() {
    if (this.lobby || this.state !== 'menu') return;
    this.lobby = new Lobby({
      onUpdate: (info) => {
        if (this.lobby) this.ui.setLobbyUpdate(info);
      },
    });
    this.lobby.start();
  }

  stopLobbyListener() {
    if (!this.lobby) return;
    try { this.lobby.stop(); } catch { /* ignore */ }
    this.lobby = null;
    this.ui.setLobbyUpdate({ rooms: [], connected: 0, total: 0 });
  }

  joinRoomFromLobby(code) {
    if (this.connecting || !this.lobby) return;
    const normalized = normalizeRoomCode(code);
    if (normalized.length < CODE_LEN) return;
    this.els.onlineCode.value = normalized;
    this.audio.init();
    this.startOnlineClient();
  }

  setOnlineBusy(busy) {
    this.els.onlineCreate.disabled = busy;
    this.els.onlineJoin.disabled = busy;
    this.els.onlineCode.disabled = busy;
  }

  showOnlineError(message) {
    this.setOnlineBusy(false);
    this.ui.showLoading(false);
    this.ui.openModal('online');
    this.els.onlineNote.textContent = message;
    this.startLobbyListener();
    this.ui.toast(message, 'warn');
  }

  async startOnlineHost() {
    if (this.connecting || this.state !== 'menu') return;
    const config = this.readLandingConfig();
    if (!config) return;
    this.connecting = true;
    this.audio.init();
    this.saveProfile(config);
    this.setOnlineBusy(true);
    this.ui.closeModal('online');
    this.stopLobbyListener();
    this.ui.showLoading(true, 'Создаём комнату…', `Проверяем публичные MQTT-relay: ${this._relayNames(', ')}.`);
    let net = null;
    try {
      net = new Network({ mode: 'host', name: config.name, cls: config.cls, team: config.team, gameMode: config.gameMode });
      await net.connect();
      const code = net.roomCode;
      this.ui.showLoading(true, 'Комната готова', `Код комнаты: ${code}. Запускаем матч…`);
      this.ui.showLoading(false);
      this.network = null;
      this.startMatch({ mode: 'online', network: net, config, roomCode: code });
      this.currentConfig = config;
      net = null;
      this.connecting = false;
      this.setOnlineBusy(false);
    } catch (err) {
      console.error(err);
      try { net?.close({ announce: false }); } catch { /* ignore */ }
      this.connecting = false;
      this.setOnlineBusy(false);
      this.ui.showLoading(false);
      this.showOnlineError(err?.message || 'Не удалось создать комнату.');
    }
  }

  async startOnlineClient() {
    if (this.connecting || this.state !== 'menu') return;
    const config = this.readLandingConfig();
    if (!config) return;
    const code = normalizeRoomCode(this.els.onlineCode.value);
    if (code.length < CODE_LEN) {
      this.els.onlineNote.textContent = 'Введите код комнаты из пяти символов (первая буква — relay).';
      this.els.onlineCode.focus();
      return;
    }
    this.connecting = true;
    this.audio.init();
    this.saveProfile(config);
    this.els.onlineCode.value = code;
    this.setOnlineBusy(true);
    this.ui.closeModal('online');
    this.stopLobbyListener();
    this.ui.showLoading(true, 'Ищем комнату…', `Подключаемся к комнате ${code} через выбранный хостом relay.`);
    let net = null;
    try {
      net = new Network({ mode: 'client', roomCode: code, name: config.name, cls: config.cls, team: config.team });
      await net.connect();
      const hostMode = net.lastWorld?.gameMode === 'koth' ? 'koth' : 'ctf';
      const matchConfig = { ...config, gameMode: hostMode };
      this.ui.showLoading(false);
      this.network = null;
      this.startMatch({ mode: 'online', network: net, config: matchConfig, roomCode: code });
      this.currentConfig = matchConfig;
      net = null;
      this.connecting = false;
      this.setOnlineBusy(false);
    } catch (err) {
      console.error(err);
      try { net?.close({ announce: false }); } catch { /* ignore */ }
      this.connecting = false;
      this.setOnlineBusy(false);
      this.ui.showLoading(false);
      this.showOnlineError(err?.message || 'Не удалось войти в комнату. Проверьте код.');
    }
  }

  updateUrlRoom(code) {
    try {
      const url = new URL(window.location.href);
      if (code) url.searchParams.set('room', code);
      else url.searchParams.delete('room');
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    } catch { /* file:// or restricted document */ }
  }

  // ---------------------------------------------------------------------------
  // Pause
  // ---------------------------------------------------------------------------

  openPause() {
    if (this.state !== 'playing' || !this.match || this.paused) return;
    if (!this.match.local.alive) return;
    if (this.match.phase !== 'playing') return;
    this.paused = true;
    this.controlPaused = false;
    this.closeChat();
    this.cancelRadial();
    this.input.releaseAll();
    this.ui.showScoreboard(false);
    this.ui.showEnterOverlay(false);
    this.ui.showPause(true);
    if (document.pointerLockElement === this.canvas) {
      this.expectUnlock = true;
      try { document.exitPointerLock(); } catch { /* ignore */ }
    }
    this.hadLock = false;
  }

  resumeGame() {
    if (!this.match || this.state !== 'playing') return;
    this.audio.init();
    if (DEBUG_NO_LOCK) {
      this.paused = false;
      this.controlPaused = false;
      this.ui.showPause(false);
      this.ui.showEnterOverlay(false);
      return;
    }
    this.requestPointerLock();
  }

  changeClassFromPause() {
    if (!this.match) return;
    this.ui.showPause(false);
    this.paused = false;
    this.controlPaused = false;
    if (document.pointerLockElement === this.canvas) {
      this.expectUnlock = true;
      try { document.exitPointerLock(); } catch { /* ignore */ }
    }
    this.hadLock = false;
    this.audio.init();
    this.match.localSuicide();
  }

  // ---------------------------------------------------------------------------
  // Pointer lock
  // ---------------------------------------------------------------------------

  requestPointerLock() {
    if (DEBUG_NO_LOCK) {
      this.paused = false;
      this.controlPaused = false;
      this.ui.showPause(false);
      this.ui.showEnterOverlay(false);
      return;
    }
    if (this.state !== 'playing' || !this.match) return;
    if (document.pointerLockElement === this.canvas) return;
    if (!this.canvas.requestPointerLock) {
      this.onPointerLockFailure();
      return;
    }
    try {
      const p = this.canvas.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => this.onPointerLockFailure());
    } catch {
      this.onPointerLockFailure();
    }
  }

  onPointerLockFailure() {
    if (this.match && this.state === 'playing') {
      if (this.paused) {
        this.ui.toast('Не удалось захватить мышь. Нажмите «Продолжить» ещё раз.', 'warn');
      } else if (this.match.local.alive && this.match.phase === 'playing') {
        this.ui.showEnterOverlay(true);
        this.input.releaseAll();
        if (!this.isOnline) this.controlPaused = true;
        else this.match.local.safeUntil = this.match.time + 4;
      }
    }
  }

  bindPointerEvents() {
    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === this.canvas;
      if (locked) {
        this.hadLock = true;
        this.controlPaused = false;
        this.ui.showEnterOverlay(false);
        if (this.paused) {
          this.paused = false;
          this.ui.showPause(false);
        }
        this.hadLock = true;
        if (this.audio.ctx?.state === 'suspended') this.audio.ctx.resume().catch(() => {});
      } else {
        this.closeChat();
        this.cancelRadial();
        const wasLocked = this.hadLock;
        this.hadLock = false;
        this.input.releaseAll();
        this.ui.showScoreboard(false);
        if (this.expectUnlock) {
          this.expectUnlock = false;
          return;
        }
        if (!wasLocked || !this.match || this.state !== 'playing') return;
        if (this.match.phase === 'ended') return;
        if (!this.match.local.alive) return;
        if (this.ui.els.settingsModal && !this.ui.els.settingsModal.classList.contains('hidden')) return;
        if (this.ui.els.end && !this.ui.els.end.classList.contains('hidden')) return;
        if (this.ui.els.netError && !this.ui.els.netError.classList.contains('hidden')) return;
        if (this.paused) return;
        this.openPause();
      }
    });
    document.addEventListener('pointerlockerror', () => this.onPointerLockFailure());
    this.ui.els.enterOverlay.addEventListener('click', () => {
      this.audio.init();
      this.requestPointerLock();
    });
    this.canvas.addEventListener('click', () => {
      if (this.state !== 'playing' || !this.match || this.paused) return;
      if (this.match.local.alive && document.pointerLockElement !== this.canvas && !DEBUG_NO_LOCK) {
        this.audio.init();
        this.requestPointerLock();
      }
    });
    window.addEventListener('blur', () => { this.input.releaseHeld(); });
    window.addEventListener('resize', () => this.handleResize());
  }

  handleResize() {
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    if (this.renderer) {
      this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      this.renderer.setSize(w, h, false);
    }
    if (this.camera) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    this.match?.resize(w, h);
  }

  // ---------------------------------------------------------------------------
  // Keyboard and mouse
  // ---------------------------------------------------------------------------

  isInputActive() {
    if (this.chatOpen || this.radial) return false;
    if (this.state !== 'playing' || !this.match) return false;
    if (this.match.phase !== 'playing') return false;
    if (this.paused || this.controlPaused || this.netError) return false;
    if (!this.match.local.alive) return false;
    if (!DEBUG_NO_LOCK && document.pointerLockElement !== this.canvas) return false;
    const e = this.ui.els;
    if (!e.death.classList.contains('hidden')) return false;
    if (!e.pause.classList.contains('hidden')) return false;
    if (!e.end.classList.contains('hidden')) return false;
    if (!e.netError.classList.contains('hidden')) return false;
    if (!e.settingsModal.classList.contains('hidden')) return false;
    if (!e.onlineModal.classList.contains('hidden')) return false;
    if (!e.enterOverlay.classList.contains('hidden')) return false;
    return true;
  }

  bindInput() {
    const heldCodes = {
      KeyW: 'forward', KeyS: 'back', KeyA: 'left', KeyD: 'right',
      Space: 'jump', KeyC: 'crouch',
    };
    const edgeCodes = { KeyR: 'reload', KeyB: 'classMenu' };
    const digits = { Digit1: 'num1', Digit2: 'num2', Digit3: 'num3', Digit4: 'num4', Digit5: 'num5', Digit6: 'num6', Digit7: 'num7', Digit8: 'num8', Digit9: 'num9' };

    window.addEventListener('keydown', (e) => {
      if (this.chatOpen) {
        if (e.code === 'Escape') {
          e.preventDefault();
          this.closeChat();
        }
        return;
      }
      if (this.radial) {
        if (e.code === this.radial.key) {
          if (!e.repeat) {
            e.preventDefault();
            this.cancelRadial();
          }
          return;
        }
        if (e.code === 'Escape') {
          e.preventDefault();
          this.cancelRadial();
          return;
        }
        if (e.code === 'Enter' || e.code === 'NumpadEnter') {
          if (!e.repeat) {
            e.preventDefault();
            this.confirmRadial();
          }
          return;
        }
        const pick = /^(?:Digit|Numpad)([1-4])$/.exec(e.code);
        if (pick) {
          if (!e.repeat) {
            e.preventDefault();
            this.confirmRadial(Number(pick[1]) - 1);
          }
          return;
        }
        return;
      }
      if (e.code === 'Escape') {
        // When pointer lock is active the browser emits pointerlockchange and we
        // open the pause menu there. Without pointer lock Escape resumes a pause.
        if (this.state === 'playing' && this.match && !this.paused) return;
      }
      // While dead, 1-9 change the respawn class. Pointer lock stays active,
      // so the mouse is busy looking and the class cards are keyboard-driven.
      if (this.ui.deathShown && this.state === 'playing' && !e.repeat) {
        const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
        if (digit) {
          e.preventDefault();
          const cls = CLASS_ORDER[Number(digit[1]) - 1];
          if (cls) this.ui.selectDeathClass(cls);
          return;
        }
      }
      if (e.code === 'Tab') {
        if (this.isInputActive()) {
          e.preventDefault();
          this.ui.showScoreboard(true);
        }
        return;
      }
      // A dead player fails isInputActive(), so Enter would be swallowed before
      // openChat() is ever reached. In an online match route it there anyway:
      // openChat() explains that chat is unavailable while respawning.
      if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !e.repeat && this.isOnline
          && this.state === 'playing' && this.match && this.match.phase === 'playing'
          && !this.match.local.alive && !this.paused && !this.controlPaused && !this.netError) {
        e.preventDefault();
        this.openChat();
        return;
      }
      if (!this.isInputActive()) return;
      // Chat and the command wheels are only opened from active gameplay;
      // they take priority over the normal key bindings.
      if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        if (!e.repeat) {
          e.preventDefault();
          this.openChat();
        }
        return;
      }
      if (e.code === 'KeyV') {
        if (!e.repeat) {
          e.preventDefault();
          this.openRadial('chat');
        }
        return;
      }
      if (e.code === 'KeyZ') {
        if (!e.repeat) {
          e.preventDefault();
          this.openRadial('bots');
        }
        return;
      }
      if (heldCodes[e.code]) {
        e.preventDefault();
        this.input.set(heldCodes[e.code], true);
        return;
      }
      if (edgeCodes[e.code]) {
        if (!e.repeat) this.input.press(edgeCodes[e.code]);
        e.preventDefault();
        return;
      }
      if (digits[e.code]) {
        if (!e.repeat) this.input.press(digits[e.code]);
        e.preventDefault();
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Tab') { this.ui.showScoreboard(false); return; }
      const action = heldCodes[e.code];
      if (action) this.input.set(action, false);
    });

    window.addEventListener('mousedown', (e) => {
      if (this.radial) {
        if (e.button === 0) {
          e.preventDefault();
          this.confirmRadial();
        } else if (e.button === 2) {
          e.preventDefault();
          this.cancelRadial();
        }
        return;
      }
      if (this.chatOpen) return;
      if (!this.isInputActive()) return;
      if (e.target && (e.target.closest?.('.modal') || e.target.closest?.('.screen.overlay'))) return;
      if (e.button === 0) {
        this.input.set('fire', true);
        e.preventDefault();
      } else if (e.button === 2) {
        e.preventDefault();
        this.input.press('altFire');
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.input.set('fire', false);
    });
    window.addEventListener('mousemove', (e) => {
      if (this.radial) {
        this.updateRadialFromMouse(e.movementX || 0, e.movementY || 0);
        return;
      }
      if (this.chatOpen) return;
      if (DEBUG_NO_LOCK) return;
      if (document.pointerLockElement === this.canvas && this.state === 'playing' && this.match && !this.paused && !this.controlPaused) {
        this.input.addMouse(e.movementX || 0, e.movementY || 0);
      }
    });
    window.addEventListener('wheel', (e) => {
      if (!this.isInputActive()) return;
      e.preventDefault();
      this.input.press(e.deltaY < 0 ? 'wheelUp' : 'wheelDown');
    }, { passive: false });
    window.addEventListener('contextmenu', (e) => {
      if (this.state === 'playing' || e.target === this.canvas) e.preventDefault();
    });
  }

  // ---------------------------------------------------------------------------
  // DOM buttons
  // ---------------------------------------------------------------------------

  bindButtons() {
    this.els.playOffline.addEventListener('click', () => this.startOffline());
    this.els.openOnline.addEventListener('click', () => this.openOnlineModal());
    this.els.openSettingsLanding.addEventListener('click', () => {
      try { this.audio.init(); } catch { /* ignore */ }
      this.ui.openModal('settings');
    });
    this.els.openHistoryLanding.addEventListener('click', () => this.openHistory());
    this.els.endHistory.addEventListener('click', () => this.openHistory());
    this.els.onlineCreate.addEventListener('click', () => this.startOnlineHost());
    this.els.onlineJoin.addEventListener('click', () => this.startOnlineClient());
    this.els.onlineCode.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.startOnlineClient(); }
    });
    this.els.nickname.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.startOffline(); }
    });
    this.els.resume.addEventListener('click', () => this.resumeGame());
    this.els.changeClass.addEventListener('click', () => this.changeClassFromPause());
    this.els.pauseSettings.addEventListener('click', () => {
      try { this.audio.init(); } catch { /* ignore */ }
      this.ui.openModal('settings');
    });
    this.els.leave.addEventListener('click', () => this.leaveToMenu());
    this.els.endAgain.addEventListener('click', () => this.restartOffline());
    this.els.endMenu.addEventListener('click', () => this.leaveToMenu());
    this.els.netErrorMenu.addEventListener('click', () => this.leaveToMenu());
    this.els.loading.addEventListener('click', (e) => e.stopPropagation());
    this.els.onlineNote.addEventListener('click', (e) => e.stopPropagation());
    window.addEventListener('beforeunload', () => {
      try { this.lobby?.stop(); } catch { /* ignore */ }
      try { this.network?.close({ announce: false }); } catch { /* ignore */ }
    });
  }

  closeModals() {
    this.ui.closeModal('online');
    this.ui.closeModal('settings');
    this.ui.closeModal('history');
    this.ui.showLoading(false);
  }

  // ---------------------------------------------------------------------------
  // Main loop
  // ---------------------------------------------------------------------------

  loop(now) {
    requestAnimationFrame((t) => this.loop(t));
    const rawDt = this.lastTime ? (now - this.lastTime) / 1000 : 0;
    this.lastTime = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt || 0.016));

    if (this.state === 'menu') {
      this.menuTime += dt;
      if (this.camera) {
        const a = this.menuTime * 0.038 + 0.55;
        const kothPreview = this.level?.mapId === 'koth';
        const radius = kothPreview ? 53 : 72;
        this.camera.position.set(Math.sin(a) * radius, (kothPreview ? 20 : 25) + Math.sin(a * 0.75) * 5, Math.cos(a) * (kothPreview ? 57 : 78));
        this.camera.lookAt(0, 3.5, 0);
        this.camera.fov = 55;
        this.camera.updateProjectionMatrix();
      }
      this.level?.update(dt);
      if (this.renderer) this.renderer.render(this.scene, this.camera);
      return;
    }

    if (!this.match) return;
    const frozen = this.netError || (!this.isOnline && (this.paused || this.controlPaused));
    if (!frozen) this.match.update(dt);
    this.level?.update(dt);
    this.match.render();
    this.ui.frame(this.match, this.camera, dt, now);
  }
}

// Global boot. `nogl` and `nolock` are development/debug switches; they never
// activate for normal visitors.
window.__tf2 = null;
try {
  window.__tf2 = new App();
} catch (err) {
  console.error(err);
  const status = document.getElementById('boot-status');
  if (status) status.textContent = 'Не удалось запустить интерфейс. Обновите страницу.';
}
