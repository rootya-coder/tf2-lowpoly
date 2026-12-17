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
import { CLASSES, CLASS_ORDER, TEAMS } from './config.js';

const URL_PARAMS = new URLSearchParams(location.search);
const DEBUG_NO_GL = URL_PARAMS.has('nogl');
const DEBUG_NO_LOCK = URL_PARAMS.has('nolock');
const SETTINGS_KEY = 'tf2lp.settings';
const CODE_LEN = 5;
const PROFILE_KEY = 'tf2lp.profile';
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

    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.level = null;
    this.match = null;
    this.network = null;
    this.lobby = null;
    this.currentConfig = null;
    this.isOnline = false;
    this.roomCode = '';

    this.state = 'boot';
    this.paused = false;
    this.controlPaused = false;
    this.netError = false;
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

    const profile = loadJSON(PROFILE_KEY, { name: '', cls: 'soldier', team: 'blue' });
    this.ui.setLandingState({
      name: sanitizeNickname(profile.name),
      cls: CLASSES[profile.cls] ? profile.cls : 'soldier',
      team: TEAMS[profile.team] ? profile.team : 'blue',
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
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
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
      this.level = new Level(this.scene);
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
    this.els.nickname.value = name;
    return { name, cls, team };
  }

  saveProfile(config) {
    saveJSON(PROFILE_KEY, { name: config.name, cls: config.cls, team: config.team });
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
      this.ui.announce('Захватите разведданные врага — до трёх захватов', 'neutral');
    } catch (err) {
      console.error(err);
      this.failToMenu('Не удалось запустить матч. Попробуйте ещё раз.');
    }
  }

  /**
   * @param {{mode:'offline'|'online', network: Network|null, config:{name:string,cls:string,team:string}, roomCode?:string}} opts
   */
  startMatch({ mode, network, config, roomCode = '' }) {
    this.audio.init();
    this.audio.setVolume(this.settings.volume);
    this.network = network || null;
    this.isOnline = mode === 'online' && !!network;
    this.roomCode = roomCode || '';
    this.match = new Match({
      level: this.level, scene: this.scene, camera: this.camera, renderer: this.renderer,
      audio: this.audio, input: this.input, settings: this.settings,
      local: { name: config.name, team: config.team, cls: config.cls },
      online: this.isOnline ? { net: network, mode: network.mode, roomCode: this.roomCode } : null,
    });
    this.currentConfig = { ...config };
    this.state = 'playing';
    this.paused = false;
    this.controlPaused = false;
    this.netError = false;
    this.hadLock = false;
    this.expectUnlock = false;
    this.roundEndShown = false;
    this.clearRoundEnd();

    const m = this.match;
    m.on('feed', (entry) => this.ui.addFeed(entry, m.selfId));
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
    }

    this.ui.showLanding(false);
    this.ui.showHud(true);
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
      name: config.name, cls: config.cls, team: config.team,
    });
    this.els.nickname.value = config.name;
    this.currentRoomPending = false;
    document.activeElement?.blur?.();
    this.updateUrlRoom(this.roomCode || '');
    if (!DEBUG_NO_LOCK) this.requestPointerLock();
  }

  disposeMatch() {
    this.clearRoundEnd();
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

  onRoundEnd(match, e) {
    if (!this.match || match !== this.match) return;
    if (this.roundEndTimer) return;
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
    const payload = {
      winner: e.winner,
      scores: e.scores,
      localTeam: match.local.team,
      players: match.actorList.map((a) => ({
        name: a.name, team: a.team, score: a.score, kills: a.stats.kills || 0, isLocal: a.isLocal,
      })),
      online: this.isOnline,
    };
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
    if (!this.match) return;
    // A finished match stays on its results screen even if the host closes the room.
    if (this.match.phase === 'ended' || this.roundEndTimer || this.roundEndShown) return;
    this.netError = true;
    this.input.releaseAll();
    this.ui.showEnterOverlay(false);
    this.ui.showScoreboard(false);
    this.ui.showPause(false);
    this.ui.hideDeath();
    this.ui.showNetError(true, e?.reason || 'Соединение потеряно.');
    if (document.pointerLockElement === this.canvas) {
      this.expectUnlock = true;
      try { document.exitPointerLock(); } catch { /* ignore */ }
    }
    this.hadLock = false;
  }

  // ---------------------------------------------------------------------------
  // Online rooms
  // ---------------------------------------------------------------------------

  openOnlineModal() {
    try { this.audio.init(); } catch { /* ignore */ }
    this.ui.openModal('online');
    this.els.onlineNote.textContent = this.currentRoomPending
      ? 'Код из ссылки уже подставлен. Введите ник в главном меню и нажмите «Войти».'
      : this.customRelay
        ? `Свой relay: ${this.customRelay} (ключ комнаты L).`
        : 'Публичный MQTT-relay (EMQX / HiveMQ / Mosquitto / Eclipse) · без регистрации · до 18 игроков';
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
    this.ui.showLoading(true, 'Создаём комнату…', 'Проверяем публичные MQTT-relay: EMQX, HiveMQ, Mosquitto, Eclipse.');
    let net = null;
    try {
      net = new Network({ mode: 'host', name: config.name, cls: config.cls, team: config.team });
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
      if (!this.isInputActive()) return;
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
        this.camera.position.set(Math.sin(a) * 72, 25 + Math.sin(a * 0.75) * 5, Math.cos(a) * 78);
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
