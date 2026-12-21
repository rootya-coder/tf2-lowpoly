// DOM interface: landing, modals, HUD, kill feed, nametags and objective markers.

import * as THREE from 'three';
import {
  CLASSES, CLASS_ORDER, TEAMS, TEAM_KEYS, GAME_MODES, BUILDABLES, BUILD_MENU, MATCH, WEAPONS, randomNickname,
} from './config.js';

const SIGILS = {
  scout: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M13.8 1.6 4.1 13.9h5.4l-1 8.5 9.8-13.3h-5.3z"/></svg>`,
  soldier: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M11.2 21.8h1.6v-3.6h-1.6zM8.1 6.2 9.4 1.7h5.2l1.3 4.5v10.1l-2.1 1.8v1.7h-3.6v-1.7l-2.1-1.8zM9.4 10h5.2v2.2H9.4z"/></svg>`,
  pyro: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12.6 1.5c.3 4-2.7 5.6-2.7 8.7 0 1.1.6 1.9 1.3 2.5-.2-2.2 1.2-3.3 2.2-4.5.4 2.3 3.2 3.8 3.2 7.1 0 .8-.2 1.6-.6 2.3.7-.2 1.3-.6 1.8-1.1-.1 1.3-.5 2.4-1.2 3.4-1.1 1.5-2.8 2.5-4.8 2.5-3.5 0-6.3-2.5-6.3-6 0-2.5 1.3-4.4 3-5.9 1.9-1.7 3.5-3.1 4.1-9Z"/></svg>`,
  demoman: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11.7" cy="14.1" r="6.3" fill="currentColor"/><path d="M13.3 8.3c.1-2.7 1.2-4.3 3.4-5.1" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><path d="m15.5 1.9 3.4 1.4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><circle cx="8.9" cy="12.2" r="1.1" fill="#171512"/></svg>`,
  heavy: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 6.4h3.1v2.9H3zM17.9 6.4H21v2.9h-3.1zM4.8 9.5h14.4v2.3H4.8zM6.2 13h2.2v6H6.2zM10.9 13h2.2v6h-2.2zM15.6 13h2.2v6h-2.2z"/></svg>`,
  engineer: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="m9.8 1.9 4.4 0 .8 2.7 1.9.9 2.4-1.5 3.1 3.1-1.5 2.4.9 1.9 2.7.8v4.4l-2.7.8-.9 1.9 1.5 2.4-3.1 3.1-2.4-1.5-1.9.9-.8 2.7H9.8l-.8-2.7-1.9-.9-2.4 1.5-3.1-3.1 1.5-2.4-.9-1.9-2.7-.8V9.8l2.7-.8.9-1.9-1.5-2.4 3.1-3.1 2.4 1.5 1.9-.9z"/><circle cx="12" cy="12" r="3.7" fill="#171512"/></svg>`,
  medic: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.7 21 5v7.1c0 4.8-3.2 8.3-9 10.2-5.8-1.9-9-5.4-9-10.2V5z"/><path fill="#171512" d="M10.6 7.2h2.8v2.6h2.8v2.8h-2.8v3h-2.8v-3H7.8v-2.8h2.8z"/></svg>`,
  sniper: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7.2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="2.1" fill="currentColor"/><path d="M12 1.7v5.2M12 17.1v5.2M1.7 12h5.2M17.1 12h5.2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>`,
  spy: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M2 9.4c3-2.1 6.3-3.1 10-3.1s7 1 10 3.1l-1.1 3.1c-1.4 1.3-3.1 2-5 2.1l-1.8-2.3h-4.2l-1.8 2.3c-1.9-.1-3.6-.8-5-2.1z"/><path fill="none" stroke="currentColor" stroke-width="1.5" d="M5.5 5.9c4.3-1.4 8.7-1.4 13 0"/><circle cx="7.8" cy="10.3" r="1.1" fill="#171512"/><circle cx="16.2" cy="10.3" r="1.1" fill="#171512"/></svg>`,
};

const MARKER_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4 7.5h3l1.8-1.9h6.4L17 7.5h3v10h-3L15.2 19.5H8.8L7 17.5H4z"/><path fill="#171512" d="M9 10.5h6v1.4H9zm0 2.3h6v1.4H9z"/></svg>`;

const el = (id) => document.getElementById(id);

function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function sigil(cls) {
  return SIGILS[cls] || SIGILS.soldier;
}

function classCardHTML(key, selected, compact = false, keyNumber = 0) {
  const c = CLASSES[key];
  return `<button type="button" class="class-card${selected ? ' is-selected' : ''}" data-class="${key}" style="--class-color:${c.accent}" aria-pressed="${selected}">
    <span class="class-card__sigil">${sigil(key)}</span>
    <span class="class-card__body">
      <span class="class-card__name">${c.name}</span>
      <span class="class-card__role">${c.role}</span>
    </span>
    <span class="class-card__hp">${c.hp}<small> HP</small></span>
    ${keyNumber ? `<span class="class-card__key">${keyNumber}</span>` : ''}
  </button>`;
}

export class UI {
  constructor() {
    this.selectedClass = 'soldier';
    this.team = 'blue';
    this.gameMode = 'ctf';
    this.deathSelectedClass = 'soldier';
    this.currentMatch = null;
    this.feedTimers = new Set();
    this.announceQueue = [];
    this.announceBusy = false;
    this.lastHudAt = 0;
    this.lastSbAt = 0;
    this.deathShown = false;
    this.nameTags = new Map();
    this.objectiveMarkers = {};
    this.weaponSlots = { key: null, refs: [] };
    this.settings = { sensitivity: 0.0024, fov: 68, volume: 0.65 };
    this._nickErrorTimer = null;
    this._lastAbilityKey = '';
    this._lastBuildKey = '';
    this._lastHaulKey = '';
    this._lastSpyKey = '';
    this._lastHudClass = '';
    this.els = {
      boot: el('boot'), bootStatus: el('boot-status'), bootBar: el('boot-bar'),
      landing: el('landing'), nickname: el('nickname'), nickError: el('nick-error'),
      randomNick: el('random-nick'), teamToggle: el('team-toggle'), teamLabel: el('team-label'), modeToggle: el('mode-toggle'), heroMap: el('hero-map'), heroLine: el('hero-line'),
      objectiveIntel: el('objective-intel'), kothObjective: el('koth-objective'), kothStatus: el('koth-status'), kothProgress: el('koth-progress'), kothBar: el('koth-bar'), scoreGoalUnit: el('score-goal-unit'),
      landingClasses: el('landing-classes'), classBlurb: el('class-blurb'), blurbMark: el('blurb-mark'),
      blurbRole: el('blurb-role'), blurbName: el('blurb-name'), blurbDesc: el('blurb-desc'),
      onlineModal: el('online-modal'), lobbyList: el('lobby-list'), lobbyStatus: el('lobby-status'), loadingModal: el('loading'), loadingText: el('loading-text'),
      loadingSub: el('loading-sub'), settingsModal: el('settings-modal'), historyModal: el('history-modal'), historyList: el('history-list'),
      hud: el('hud'), hurt: el('hurt-vignette'), lowHp: el('low-hp-vignette'), scope: el('scope'), scopeCharge: el('scope-charge'),
      scoreBlue: el('score-blue'), scoreRed: el('score-red'), objectiveLabel: el('objective-label'),
      intelBlue: el('intel-blue'), intelRed: el('intel-red'), scoreGoal: el('score-goal'),
      roomChip: el('room-chip'), roomCodeHud: el('room-code-hud'), matchTimer: el('match-timer'),
      announce: el('announce'), killfeed: el('killfeed'), crosshair: el('crosshair'), hitmarker: el('hitmarker'),
      chatPanel: el('chat-panel'), chatLog: el('chat-log'), chatInputRow: el('chat-input-row'), chatInput: el('chat-input'), chatChannel: el('chat-channel'),
      radial: el('radial'), radialTitle: el('radial-title'), radialHint: el('radial-hint'), radialItems: [...document.querySelectorAll('#radial [data-radial]')],
      objectiveMarkers: el('objective-markers'), nametags: el('nametags'),
      classIcon: el('hud-class-icon'), className: el('hud-class-name'), classRole: el('hud-class-role'),
      hp: el('hud-hp'), hpMax: el('hud-hp-max'), hpBar: el('hud-hp-bar'),
      statusFire: el('hud-status-fire'), statusUber: el('hud-status-uber'), statusWater: el('hud-status-water'), statusCarry: el('hud-status-carry'),
      hpBlock: el('hud-hp')?.closest('.health-block'),
      abilityBlock: el('ability-block'), abilityLabel: el('ability-label'), abilityValue: el('ability-value'),
      abilityBar: el('ability-bar'), abilityHint: el('ability-hint'),
      weaponName: el('hud-weapon-name'), ammoClip: el('hud-ammo-clip'), ammoReserve: el('hud-ammo-reserve'),
      reloadBar: el('hud-reload-bar'), weaponSlots: el('weapon-slots'), classHint: el('class-hint'),
      carryNotice: el('carry-notice'), buildBar: el('build-bar'), spyPanel: el('spy-panel'), hudKeys: el('hud-keys'),
      hudPause: el('hud-pause'),
      death: el('death-screen'), deathCause: el('death-cause'), respawnCount: el('respawn-count'),
      respawnLabel: el('respawn-label'), deathClasses: el('death-classes'),
      pause: el('pause'), pauseRoom: el('pause-room'),
      end: el('end-screen'), endEyebrow: el('end-eyebrow'), endTitle: el('end-title'), endScore: el('end-score'),
      endSub: el('end-sub'), endLocal: el('end-local'), endLocalClass: el('end-local-class'), endLocalLine: el('end-local-line'), endLocalStats: el('end-local-stats'), endStats: el('end-stats'), endAgain: el('end-again-btn'), endMenu: el('end-menu-btn'),
      scoreboard: el('scoreboard'), sbBlue: el('sb-blue'), sbRed: el('sb-red'),
      scoreboardBlue: el('scoreboard-blue'), scoreboardRed: el('scoreboard-red'),
      netError: el('net-error'), netErrorText: el('net-error-text'), netErrorMenu: el('net-error-menu-btn'),
      enter: el('enter-overlay'), toastRoot: el('toast-root'),
      sensRange: el('sens-range'), sensValue: el('sens-value'), fovRange: el('fov-range'), fovValue: el('fov-value'),
      volRange: el('vol-range'), volValue: el('vol-value'), settingsDone: el('settings-done'),
      enterOverlay: el('enter-overlay'),
    };
    this.buildObjectiveMarkers();
    this.bind();
    this.onSettingsChange = null;
    this.onSound = null;
    this.onModalClose = null;
    this.onJoinRoom = null;
    this.lobbyRooms = [];
    this.onChatSubmit = null;
    this.onChatCancel = null;
    this.onChatToggleChannel = null;
    this.onModeChange = null;
    this.chatOpen = false;
    this.chatChannel = 'team';
    this.renderClassCards();
    this.updateBlurb();
  }

  // ---------------------------------------------------------------------------
  // Landing
  // ---------------------------------------------------------------------------

  renderClassCards() {
    this.els.landingClasses.innerHTML = CLASS_ORDER.map((k) => classCardHTML(k, k === this.selectedClass)).join('');
  }

  updateBlurb() {
    const c = CLASSES[this.selectedClass];
    this.els.blurbMark.style.background = c.accent;
    this.els.blurbMark.innerHTML = sigil(this.selectedClass);
    this.els.blurbRole.textContent = `${c.role.toUpperCase()} · ${c.hp} HP`;
    this.els.blurbName.textContent = c.name;
    this.els.blurbDesc.textContent = `${c.desc} ${c.tip}`;
  }

  selectLandingClass(key) {
    if (!CLASSES[key]) return;
    this.selectedClass = key;
    this.renderClassCards();
    this.updateBlurb();
    this.sound('click');
  }

  setTeam(team) {
    if (!TEAMS[team]) return;
    this.team = team;
    for (const btn of this.els.teamToggle.querySelectorAll('[data-team]')) {
      btn.classList.toggle('is-active', btn.dataset.team === team);
    }
    const label = this.els.teamLabel;
    label.textContent = TEAMS[team].name;
    label.classList.remove('pill--blue', 'pill--red');
    label.classList.add(team === 'red' ? 'pill--red' : 'pill--blue');
  }

  setGameMode(mode) {
    this.gameMode = GAME_MODES[mode] ? mode : 'ctf';
    for (const btn of this.els.modeToggle?.querySelectorAll('[data-mode]') || []) {
      btn.classList.toggle('is-active', btn.dataset.mode === this.gameMode);
    }
    if (this.els.heroMap) this.els.heroMap.textContent = this.gameMode === 'koth' ? 'Перевал.' : 'Два форта.';
    if (this.els.heroLine) this.els.heroLine.textContent = this.gameMode === 'koth' ? 'Одна вершина.' : 'Один мост.';
  }

  getLandingConfig() {
    return { name: this.els.nickname.value.trim(), cls: this.selectedClass, team: this.team, gameMode: this.gameMode };
  }

  setLandingState({ name = '', cls = 'soldier', team = 'blue', gameMode = 'ctf' } = {}) {
    this.els.nickname.value = name;
    if (CLASSES[cls]) this.selectedClass = cls;
    this.setTeam(TEAMS[team] ? team : 'blue');
    this.setGameMode(gameMode);
    this.renderClassCards();
    this.updateBlurb();
  }

  showNickError(message) {
    this.els.nickError.textContent = message;
    if (this._nickErrorTimer) clearTimeout(this._nickErrorTimer);
    if (message) {
      this.els.nickname.classList.add('is-invalid');
      this.els.nickname.focus();
      this._nickErrorTimer = setTimeout(() => {
        this.els.nickError.textContent = '';
        this.els.nickname.classList.remove('is-invalid');
      }, 3000);
    }
  }

  // ---------------------------------------------------------------------------
  // Main menu / overlays helpers
  // ---------------------------------------------------------------------------

  hideBoot() {
    this.els.boot.classList.add('is-out');
    setTimeout(() => { this.els.boot.style.display = 'none'; }, 520);
  }

  setBootStatus(text, progress = null) {
    this.els.bootStatus.textContent = text;
    if (progress !== null) this.els.bootBar.style.width = `${clamp(progress, 0, 1) * 100}%`;
  }

  showLanding(show) { this.els.landing.classList.toggle('hidden', !show); }
  showHud(show) { this.els.hud.classList.toggle('hidden', !show); }
  showLoading(show, text = 'Собираем карту…', sub = '') {
    this.els.loadingModal.classList.toggle('hidden', !show);
    if (text) this.els.loadingText.textContent = text;
    if (sub !== undefined) this.els.loadingSub.textContent = sub;
  }

  modalElement(name) {
    if (name === 'online') return this.els.onlineModal;
    if (name === 'settings') return this.els.settingsModal;
    if (name === 'history') return this.els.historyModal;
    return this.els.loadingModal;
  }
  openModal(name) {
    this.modalElement(name)?.classList.remove('hidden');
  }
  closeModal(name) {
    this.modalElement(name)?.classList.add('hidden');
  }

  showDeath(match, actor) {
    this.deathShown = true;
    this.currentMatch = match;
    this.deathSelectedClass = actor.pendingClass || actor.cls;
    this.renderDeathClassCards();
    this.els.death.classList.remove('hidden');
    this.els.deathCause.textContent = actor.lastAttacker
      ? `Вас устранил ${actor.lastAttacker.name}. Класс можно сменить клавишами 1–9.`
      : 'Возрождение начнётся автоматически. Класс можно сменить клавишами 1–9.';
    this.updateDeath(actor.respawnAt, match.time);
  }

  hideDeath() {
    this.deathShown = false;
    this.els.death.classList.add('hidden');
  }

  renderDeathClassCards() {
    this.els.deathClasses.innerHTML = CLASS_ORDER.map((k, i) => classCardHTML(k, k === this.deathSelectedClass, true, i + 1)).join('');
  }

  selectDeathClass(key) {
    if (!CLASSES[key]) return;
    this.deathSelectedClass = key;
    this.renderDeathClassCards();
    this.currentMatch?.setPendingClass(key);
    this.sound('click');
  }

  updateDeath(respawnAt, time) {
    if (!this.deathShown) return;
    const remaining = Math.max(0, respawnAt - time);
    const n = Math.ceil(remaining);
    if (this.els.respawnCount.textContent !== String(n)) this.els.respawnCount.textContent = String(n);
    if (this.els.respawnLabel) this.els.respawnLabel.textContent = remaining > 0.001 ? 'до возрождения' : 'возрождение';
  }

  showPause(show) { this.els.pause.classList.toggle('hidden', !show); }
  showEnd(show) { this.els.end.classList.toggle('hidden', !show); }
  showScoreboard(show) {
    this.els.scoreboard.classList.toggle('hidden', !show);
    if (show && this.currentMatch) this.updateScoreboard(this.currentMatch);
  }
  showNetError(show, text = '') {
    this.els.netError.classList.toggle('hidden', !show);
    if (text) this.els.netErrorText.textContent = text;
  }
  showEnterOverlay(show) { this.els.enter.classList.toggle('hidden', !show); }

  setRoomInfo(code) {
    this.els.roomCodeHud.textContent = code || '';
    this.els.roomChip.classList.toggle('hidden', !code);
    this.els.pauseRoom.innerHTML = code ? `Комната <b>${code}</b> · подключение через публичный relay` : '';
  }

  setLobbyUpdate({ rooms = [], connected = 0, total = 0 } = {}) {
    this.lobbyRooms = rooms;
    if (this.els.lobbyStatus) {
      this.els.lobbyStatus.textContent = rooms.length
        ? `Найдено: ${rooms.length}`
        : connected > 0
          ? 'Пока пусто'
          : total > 0
            ? 'Поиск relay…'
            : 'Нет доступных relay';
    }
    const box = this.els.lobbyList;
    if (!box) return;
    if (!rooms.length) {
      const p = document.createElement('p');
      p.className = 'lobby-empty';
      p.textContent = total === 0
        ? 'Relay недоступны — список комнат сейчас не загрузить. Войти по коду тоже не получится, пока relay не оживёт.'
        : connected > 0
          ? 'Пока никто не открыл комнату. Создайте свою — она появится у других в этом списке.'
          : 'Подключаемся к relay и ищем открытые комнаты…';
      box.replaceChildren(p);
      return;
    }
    const frag = document.createDocumentFragment();
    for (const room of rooms) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lobby-room';
      btn.dataset.roomCode = room.code;
      const cls = CLASSES[room.cls];
      const team = TEAMS[room.team];
      btn.style.setProperty('--room-team', team?.css || 'var(--ink)');
      btn.setAttribute('aria-label', `Войти в комнату ${room.code}`);

      const code = document.createElement('span');
      code.className = 'lobby-room__code';
      code.textContent = room.code;

      const info = document.createElement('span');
      info.className = 'lobby-room__info';
      const host = document.createElement('b');
      host.textContent = room.host || 'Хост';
      const meta = document.createElement('small');
      const dot = document.createElement('i');
      dot.className = 'lobby-room__dot';
      meta.append(dot, document.createTextNode([GAME_MODES[room.mode]?.short, cls?.name, team?.name].filter(Boolean).join(' · ') || 'Комната'));
      info.append(host, meta);

      const players = document.createElement('span');
      players.className = 'lobby-room__players';
      players.textContent = `${room.humans}/${room.max}`;

      const join = document.createElement('span');
      join.className = 'lobby-room__join';
      join.textContent = 'ВОЙТИ';

      btn.append(code, info, players, join);
      frag.append(btn);
    }
    box.replaceChildren(frag);
  }

  // ---------------------------------------------------------------------------
  // Chat and quick-command wheel
  // ---------------------------------------------------------------------------

  showChat(show) {
    this.els.chatPanel.classList.toggle('hidden', !show);
    if (!show) this.closeChatInput();
  }

  clearChat() {
    this.els.chatLog.replaceChildren();
    this.closeChatInput();
  }

  openChatInput(channel = 'team') {
    this.chatOpen = true;
    this.setChatChannel(channel);
    this.els.chatInputRow.classList.remove('hidden');
    this.els.chatPanel.classList.remove('hidden');
    this.els.chatInput.value = '';
    this.els.chatInput.focus();
  }

  closeChatInput() {
    this.chatOpen = false;
    this.els.chatInputRow?.classList.add('hidden');
    if (this.els.chatInput) {
      this.els.chatInput.value = '';
      this.els.chatInput.blur?.();
    }
  }

  setChatChannel(channel) {
    this.chatChannel = channel === 'all' ? 'all' : 'team';
    const label = this.chatChannel === 'all' ? 'ВСЕ' : 'КОМАНДА';
    if (this.els.chatChannel) {
      this.els.chatChannel.textContent = label;
      this.els.chatChannel.classList.toggle('is-all', this.chatChannel === 'all');
    }
    if (this.els.chatInput) {
      this.els.chatInput.placeholder = this.chatChannel === 'all' ? 'Сообщение всем…' : 'Сообщение команде…';
      if (this.chatOpen) this.els.chatInput.focus();
    }
  }

  addChatMessage(entry, localId = '') {
    const row = document.createElement('div');
    row.className = `chat-line chat-line--${entry.channel === 'all' ? 'all' : 'team'}`;
    if (entry.from && entry.from === localId) row.classList.add('is-local');
    const tag = document.createElement('span');
    tag.className = 'chat-line__tag';
    tag.textContent = entry.channel === 'all' ? 'ВСЕ' : 'КОМАНДА';
    const name = document.createElement('span');
    name.className = 'chat-line__name';
    name.style.color = TEAMS[entry.team]?.cssLight || 'var(--paper)';
    name.textContent = entry.name || 'Игрок';
    const text = document.createElement('span');
    text.className = 'chat-line__text';
    text.textContent = entry.text || '';
    row.append(tag, name, text);
    this.els.chatLog.append(row);
    while (this.els.chatLog.children.length > 7) this.els.chatLog.firstElementChild?.remove();
    this.els.chatLog.scrollTop = this.els.chatLog.scrollHeight;
  }

  showRadial({ title = '', hint = '', items = [] } = {}) {
    this.els.radialTitle.textContent = title;
    this.els.radialHint.textContent = hint;
    this.els.radialItems.forEach((item, i) => {
      item.querySelector('span').textContent = items[i] || '';
      item.classList.remove('is-active');
    });
    this.els.radial.classList.remove('hidden');
    this.els.radial.setAttribute('aria-hidden', 'false');
  }

  setRadialSelection(index) {
    this.els.radialItems.forEach((item, i) => item.classList.toggle('is-active', i === index));
  }

  hideRadial() {
    this.els.radial.classList.add('hidden');
    this.els.radial.setAttribute('aria-hidden', 'true');
    this.els.radialItems.forEach((item) => item.classList.remove('is-active'));
  }

  setSettings(settings) {
    this.settings = { ...this.settings, ...settings };
    this.els.sensRange.value = String(Math.round(this.settings.sensitivity * 1000 * 10) / 10);
    this.els.fovRange.value = String(this.settings.fov);
    this.els.volRange.value = String(Math.round(this.settings.volume * 100));
    this.syncSettingsLabels();
  }

  syncSettingsLabels() {
    this.els.sensValue.textContent = (Number(this.els.sensRange.value)).toFixed(1);
    this.els.fovValue.textContent = `${this.els.fovRange.value}°`;
    this.els.volValue.textContent = `${this.els.volRange.value}%`;
  }

  // ---------------------------------------------------------------------------
  // End screen, scoreboard
  // ---------------------------------------------------------------------------

  showEndSummary({ winner, scores, localTeam, localCls, localStats, players, online }) {
    const won = winner === localTeam;
    const teamName = winner ? TEAMS[winner].name : '';
    const localName = localTeam === 'blue' ? 'синих' : 'красных';
    this.els.endEyebrow.innerHTML = '<span>МАТЧ ЗАВЕРШЁН</span>';
    this.els.endTitle.textContent = winner ? `${won ? 'Победа' : 'Поражение'} ${localName}` : 'Ничья';
    this.els.endTitle.style.color = winner === 'red' ? 'var(--rust)' : winner === 'blue' ? 'var(--blue)' : 'var(--ink)';
    this.els.endScore.textContent = `${scores.blue} : ${scores.red}`;
    this.els.endSub.textContent = winner
      ? `${teamName} забирают матч. ${online ? 'Спасибо за игру в комнате!' : 'Можно сыграть ещё раз.'}`
      : 'Матч завершён.';
    if (localCls && localStats && this.els.endLocal) {
      this.els.endLocal.classList.remove('hidden');
      this.els.endLocalClass.textContent = CLASSES[localCls]?.name || 'Боец';
      this.els.endLocalLine.textContent = `Убийства / смерти: ${localStats.kills || 0} / ${localStats.deaths || 0}`;
      const accuracy = localStats.shots > 0
        ? `${Math.round((localStats.hits || 0) / localStats.shots * 100)}%`
        : '—';
      const tiles = [
        ['Точность', accuracy],
        ['Урон', Math.round(localStats.damage || 0).toLocaleString('ru-RU')],
        ['Лечение', Math.round(localStats.healing || 0).toLocaleString('ru-RU')],
        ['Захваты', String(localStats.captures || 0)],
        ['Лучшая серия', String(localStats.bestStreak || 0)],
        ['Дом. / месть', `${localStats.dominations || 0} / ${localStats.revenges || 0}`],
      ];
      this.els.endLocalStats.replaceChildren();
      for (const [label, value] of tiles) {
        const tile = document.createElement('div');
        tile.className = 'end-local-stat';
        const l = document.createElement('span'); l.className = 'end-local-stat__label'; l.textContent = label;
        const v = document.createElement('span'); v.className = 'end-local-stat__value'; v.textContent = value;
        tile.append(l, v);
        this.els.endLocalStats.append(tile);
      }
    } else {
      this.els.endLocal?.classList.add('hidden');
    }
    this.els.endStats.innerHTML = '';
    const best = [...players].sort((a, b) => b.score - a.score || b.kills - a.kills).slice(0, 8);
    best.forEach((p, i) => {
      const row = document.createElement('div');
      row.className = 'end-stat';
      const rank = document.createElement('span'); rank.className = 'end-stat__rank'; rank.textContent = String(i + 1).padStart(2, '0');
      const name = document.createElement('span'); name.className = 'end-stat__name'; name.textContent = `${p.name}${p.isLocal ? ' · вы' : ''}`;
      const team = document.createElement('span'); team.className = 'end-stat__team'; team.textContent = TEAMS[p.team]?.en || ''; team.style.color = TEAMS[p.team]?.css || 'inherit';
      const score = document.createElement('span'); score.className = 'end-stat__score'; score.textContent = `${p.score} очк.`;
      row.append(rank, name, team, score);
      this.els.endStats.append(row);
    });
    this.els.endAgain.classList.toggle('hidden', !!online);
    this.els.end.classList.remove('hidden');
  }

  showHistory(entries = []) {
    const box = this.els.historyList;
    if (!box) return;
    box.replaceChildren();
    if (!Array.isArray(entries) || !entries.length) {
      const empty = document.createElement('p');
      empty.className = 'history-empty';
      empty.textContent = 'Пока нет завершённых матчей. Сыграйте первую игру — результат появится здесь.';
      box.append(empty);
      return;
    }
    for (const entry of entries) {
      const row = document.createElement('div');
      const result = entry.result === 'win' ? 'win' : entry.result === 'loss' ? 'loss' : 'draw';
      row.className = `history-item history-item--${result}`;
      const stats = entry.stats || {};
      const head = document.createElement('div');
      head.className = 'history-item__head';
      const title = document.createElement('b');
      title.textContent = `${entry.modeName || 'Матч'}${entry.mapName ? ` · ${entry.mapName}` : ''}`;
      const score = document.createElement('span');
      score.className = 'history-item__result';
      score.textContent = `${result === 'win' ? 'Победа' : result === 'loss' ? 'Поражение' : 'Ничья'} · ${Math.round(entry.scores?.blue || 0)} : ${Math.round(entry.scores?.red || 0)}`;
      head.append(title, score);

      const meta = document.createElement('div');
      meta.className = 'history-item__meta';
      let dateText = '';
      const date = new Date(entry.at);
      if (Number.isFinite(date.getTime())) {
        dateText = date.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      }
      const teamName = TEAMS[entry.localTeam]?.name || '';
      const className = CLASSES[entry.localCls]?.name || '';
      meta.textContent = [
        dateText,
        className,
        teamName,
        entry.online ? 'онлайн' : 'с ботами',
      ].filter(Boolean).join(' · ');

      const line = document.createElement('div');
      line.className = 'history-item__stats';
      const accuracy = stats.shots > 0 ? `${Math.round((stats.hits || 0) / stats.shots * 100)}%` : '—';
      line.textContent = [
        `У/С ${stats.kills || 0}/${stats.deaths || 0}`,
        `Точность ${accuracy}`,
        `Урон ${Math.round(stats.damage || 0)}`,
        `Лечение ${Math.round(stats.healing || 0)}`,
        `Захваты ${stats.captures || 0}`,
        `Серия ${stats.bestStreak || 0}`,
        `Дом./месть ${stats.dominations || 0}/${stats.revenges || 0}`,
      ].join(' · ');
      row.append(head, meta, line);
      box.append(row);
    }
  }

  updateScoreboard(match) {
    const render = (team) => {
      const list = match.actorList.filter((a) => a.team === team).sort((a, b) => b.score - a.score || b.stats.kills - a.stats.kills);
      const wrap = document.createElement('div');
      const head = document.createElement('div');
      head.className = 'sb-head';
      head.innerHTML = `<span>#</span><span>Игрок / класс</span><span>УБ</span><span>СМ</span><span>ЗАХ</span><span>СЕР</span><span>ДОМ</span><span>ОЧКИ</span>`;
      wrap.append(head);
      list.forEach((a, i) => {
        const row = document.createElement('div');
        row.className = `sb-row${a.isLocal ? ' is-local' : ''}`;
        const rank = document.createElement('span'); rank.className = 'sb-row__rank'; rank.textContent = String(i + 1);
        const name = document.createElement('span'); name.className = 'sb-row__name';
        name.textContent = a.name;
        const cls = document.createElement('small'); cls.textContent = ` ${a.classDef.name}`; name.append(cls);
        if (match.isDominating?.(a.id)) {
          const crown = document.createElement('span');
          crown.className = 'sb-row__crown';
          crown.title = 'Сейчас доминирует над игроком';
          crown.textContent = '♛';
          name.append(crown);
        }
        const k = document.createElement('span'); k.className = 'sb-row__stat'; k.textContent = String(a.stats.kills || 0);
        const d = document.createElement('span'); d.className = 'sb-row__stat'; d.textContent = String(a.stats.deaths || 0);
        const c = document.createElement('span'); c.className = 'sb-row__stat'; c.textContent = String(a.stats.captures || 0);
        const ser = document.createElement('span'); ser.className = 'sb-row__stat'; ser.textContent = String(a.stats.streak || 0);
        const dom = document.createElement('span'); dom.className = 'sb-row__stat'; dom.textContent = String(a.stats.dominations || 0);
        const s = document.createElement('span'); s.className = 'sb-row__stat'; s.innerHTML = `<b>${a.score}</b>`;
        row.append(rank, name, k, d, c, ser, dom, s);
        wrap.append(row);
      });
      return wrap;
    };
    this.els.sbBlue.textContent = String(match.scores.blue);
    this.els.sbRed.textContent = String(match.scores.red);
    this.els.scoreboardBlue.replaceChildren(render('blue'));
    this.els.scoreboardRed.replaceChildren(render('red'));
  }

  // ---------------------------------------------------------------------------
  // HUD
  // ---------------------------------------------------------------------------

  updateHud(match) {
    const hud = match.getLocalHud();
    const a = hud.actor;
    const c = hud.cls;
    const teamCss = TEAMS[a.team].css;
    const enemyTeam = a.team === 'blue' ? 'red' : 'blue';

    this.els.hp.textContent = String(hud.hp);
    this.els.hpMax.textContent = `/ ${hud.maxHp}`;
    this.els.hpBar.style.width = `${clamp(hud.hp / hud.maxHp, 0, 1) * 100}%`;
    const low = hud.hp / hud.maxHp < 0.35;
    const overheal = hud.hp > hud.maxHp;
    this.els.hpBlock?.classList.toggle('is-low', low && !overheal);
    this.els.hpBlock?.classList.toggle('is-overheal', overheal);
    this.els.lowHp.style.opacity = hud.alive ? String(clamp((0.35 - hud.hp / hud.maxHp) * 2.8, 0, 0.85)) : '0';
    this.els.statusFire.classList.toggle('hidden', !(a.afterburnTime > 0));
    this.els.statusUber.classList.toggle('hidden', !(hud.uberTimer > 0));
    this.els.statusWater.classList.toggle('hidden', !a.inWater);
    this.els.statusCarry.classList.toggle('hidden', !hud.carrying);

    if (this._lastHudClass !== hud.clsKey) {
      this._lastHudClass = hud.clsKey;
      this.els.className.textContent = c.name;
      this.els.classRole.textContent = c.role;
      this.els.classIcon.innerHTML = sigil(hud.clsKey);
      this.els.classIcon.style.setProperty('--class-color', c.accent);
      this.els.classIcon.parentElement.style.setProperty('--class-color', c.accent);
      this.els.hudKeys.innerHTML = this.keysForClass(hud.clsKey);
      this.els.classHint.textContent = c.tip;
      this.renderWeaponSlots(hud);
      this.renderSpyPanel();
      this._lastBuildKey = '';
    }
    this.els.classHint.textContent = this.hintForClass(hud);

    // Objective and score.
    if (match.gameMode === 'koth') {
      const k = match.koth || {};
      const localTeam = a.team;
      this.els.objectiveIntel.classList.add('hidden');
      this.els.kothObjective.classList.remove('hidden');
      let label;
      if (!hud.alive) label = 'ВЫ ВНЕ БОЯ';
      else if (k.contested) label = 'ТОЧКА ОСПАРИВАЕТСЯ';
      else if (k.owner === localTeam) label = 'УДЕРЖИВАЙТЕ ТОЧКУ';
      else label = 'ЗАХВАТИТЕ ТОЧКУ';
      this.els.objectiveLabel.textContent = label;
      let status = 'ТОЧКА НЕЙТРАЛЬНА';
      let progressText = '';
      if (k.contested) status = 'ТОЧКА ОСПАРИВАЕТСЯ';
      else if (k.capturingTeam) {
        status = `${TEAMS[k.capturingTeam].name} захватывают`;
        progressText = `${Math.round(clamp(k.progress || 0, 0, 1) * 100)}%`;
      } else if (k.owner) status = `${TEAMS[k.owner].name} удерживают`;
      this.els.kothStatus.textContent = status;
      this.els.kothProgress.textContent = progressText;
      const barColor = k.contested ? 'var(--paper-2)'
        : k.capturingTeam ? TEAMS[k.capturingTeam].css
          : k.owner ? TEAMS[k.owner].css : 'var(--gold)';
      this.els.kothBar.style.background = barColor;
      this.els.kothBar.style.width = `${(k.capturingTeam ? clamp(k.progress || 0, 0, 1) : k.owner ? 1 : 0) * 100}%`;
      this.els.scoreGoalUnit.textContent = 'очков';
    } else {
      this.els.objectiveIntel.classList.remove('hidden');
      this.els.kothObjective.classList.add('hidden');
      this.els.scoreGoalUnit.textContent = 'захватов';
      const own = match.flags[a.team];
      const enemy = match.flags[enemyTeam];
      const ownHome = own.state === 'home';
      const localCarries = !!hud.carrying;
      let label;
      if (!hud.alive) label = 'ВЫ ВНЕ БОЯ';
      else if (localCarries) label = 'ВЕРНИТЕСЬ НА БАЗУ С РАЗВЕДДАННЫМИ';
      else if (!ownHome) label = 'ВЕРНИТЕ СВОИ РАЗВЕДДАННЫЕ';
      else if (enemy.state === 'carried') label = 'ПРИКРОЙТЕ СОЮЗНИКА С РАЗВЕДДАННЫМИ';
      else if (enemy.state === 'dropped') label = 'ЗАБЕРИТЕ РАЗВЕДДАННЫЕ ВРАГА';
      else label = 'ЗАХВАТИТЕ РАЗВЕДДАННЫЕ ВРАГА';
      this.els.objectiveLabel.textContent = label;
      this.els.intelBlue.textContent = this.intelStatus(match, 'blue', match.local);
      this.els.intelRed.textContent = this.intelStatus(match, 'red', match.local);
    }
    this.els.scoreBlue.textContent = String(match.scores.blue);
    this.els.scoreRed.textContent = String(match.scores.red);
    this.els.scoreGoal.textContent = String(hud.scoreLimit);
    this.els.matchTimer.textContent = formatTime(hud.time);
    this.els.roomChip.classList.toggle('hidden', !match.roomCode);
    if (match.roomCode) this.els.roomCodeHud.textContent = match.roomCode;
    this.els.carryNotice.classList.toggle('hidden', !hud.carrying);

    // Weapon block.
    const def = hud.weapon;
    this.els.weaponName.textContent = def.name;
    let clipText = '∞', reserveText = '';
    if (def.type === 'minigun' || def.type === 'flame') {
      clipText = String(hud.ammo?.clip ?? 0); reserveText = 'топливо';
    } else if (def.type === 'beam' || def.type === 'melee' || def.type === 'sapper') {
      clipText = '∞'; reserveText = def.type === 'beam' ? 'заряд' : '';
    } else if (hud.ammo) {
      clipText = String(hud.ammo.clip); reserveText = String(hud.ammo.reserve);
    }
    this.els.ammoClip.textContent = clipText;
    this.els.ammoReserve.textContent = reserveText;
    this.els.reloadBar.style.width = `${clamp(hud.reload, 0, 1) * 100}%`;
    this.els.reloadBar.parentElement.style.opacity = hud.reloadSeconds > 0 ? '1' : '0';
    for (let i = 0; i < this.weaponSlots.refs.length; i++) {
      this.weaponSlots.refs[i].classList.toggle('is-active', i === hud.weaponIndex);
    }

    // Ability strip.
    const ab = this.abilityInfo(hud);
    this.els.abilityBlock.classList.toggle('is-hidden', !ab);
    if (ab) {
      this.els.abilityLabel.textContent = ab.label;
      this.els.abilityValue.textContent = ab.value;
      this.els.abilityBar.style.width = `${clamp(ab.progress, 0, 1) * 100}%`;
      this.els.abilityBlock.classList.toggle('is-ready', !!ab.ready);
      this.els.abilityHint.textContent = ab.hint;
    }

    // Death panel countdown.
    if (this.deathShown && this.els.death) this.updateDeath(a.respawnAt, hud.time);

    // Build bar.
    this.updateBuildBar(hud, match);
    this.updateSpyHud(hud);

    // Scale / scope.
    const scoped = !!(hud.zoom && def.type === 'sniper');
    this.els.scope.classList.toggle('hidden', !scoped);
    this.els.crosshair.classList.toggle('is-hidden', scoped);
    if (scoped) {
      this.els.scopeCharge.style.width = `${clamp(hud.sniperCharge, 0, 1) * 100}%`;
    }
    this.els.crosshair.classList.toggle('is-wide', def.type === 'minigun' || def.type === 'flame' || (def.pellets || 1) > 1);
    this.clearHudStateIfNeeded(hud);
  }

  intelStatus(match, team, local) {
    const f = match.flags[team];
    const enemyTeam = local.team === 'blue' ? 'red' : 'blue';
    const status = f.state === 'home' ? 'дома'
      : f.state === 'carried'
        ? (f.carrierId === local.id ? 'у вас' : (team === local.team ? 'у врага' : 'у союзника'))
        : 'на земле';
    return `${team === 'blue' ? 'синие' : 'красные'}: ${status}`;
  }

  keysForClass(cls) {
    const base = '<span><kbd>WASD</kbd> движение</span><span><kbd>Space</kbd> прыжок</span><span><kbd>C</kbd> присесть</span><span><kbd>1–3</kbd> оружие</span><span><kbd>R</kbd> перезарядка</span>';
    const extra = {
      scout: '<span><kbd>Space</kbd> ×2 двойной прыжок</span>',
      soldier: '<span><kbd>Прыжок + ЛКМ вниз</kbd> ракетный прыжок</span>',
      pyro: '<span><kbd>ПКМ</kbd> воздушный толчок</span>',
      demoman: '<span><kbd>ПКМ</kbd> детонация липучек</span>',
      heavy: '<span><kbd>ЛКМ</kbd> раскрутить пулемёт</span>',
      engineer: '<span><kbd>B</kbd> меню построек</span><span><kbd>Ключ</kbd> ремонт и улучшение</span><span><kbd>ПКМ</kbd> по своей постройке — перенести/разобрать</span>',
      medic: '<span><kbd>ПКМ</kbd> убер-заряд</span>',
      sniper: '<span><kbd>ПКМ</kbd> оптика</span>',
      spy: '<span><kbd>B</kbd> маскировка</span><span><kbd>ПКМ</kbd> плащ</span><span><kbd>2</kbd> сапёр</span>',
    };
    return base + (extra[cls] || '');
  }

  hintForClass(hud) {
    const c = hud.cls;
    // Engineer carrying a picked-up building: aim with the ghost, LMB places it,
    // RMB destroys it. Build-menu keys are suspended by the match logic while hauling.
    if (c.key === 'engineer' && hud.hauled) return 'Перенос: ЛКМ — поставить · ПКМ — разобрать · B/1–3 недоступны';
    if (c.key === 'engineer' && hud.buildMenuOpen) return 'B — закрыть · ЛКМ — поставить выбранное · ПКМ — отмена';
    if (c.key === 'spy' && hud.spyMenuOpen) return '1–9 — выбрать маскировку · B — закрыть';
    return c.tip;
  }

  renderWeaponSlots(hud) {
    const defs = hud.cls.weapons;
    this.weaponSlots.key = hud.clsKey;
    this.weaponSlots.refs = [];
    this.els.weaponSlots.innerHTML = '';
    defs.forEach((wid, i) => {
      const w = WEAPONS[wid];
      const span = document.createElement('span');
      span.className = 'weapon-slot';
      const b = document.createElement('b'); b.textContent = String(i + 1);
      const t = document.createElement('span'); t.textContent = w.name;
      span.append(b, t);
      this.els.weaponSlots.append(span);
      this.weaponSlots.refs.push(span);
    });
  }

  abilityInfo(hud) {
    const c = hud.cls;
    switch (c.key) {
      case 'medic': {
        const active = hud.uberTimer > 0;
        return {
          label: active ? 'УБЕР активен' : 'Убер-заряд',
          value: active ? `${Math.max(0, hud.uberTimer).toFixed(1)} с` : `${Math.floor(hud.uberCharge)}%`,
          progress: active ? hud.uberTimer / 8 : hud.uberCharge / 100,
          ready: hud.uberCharge >= 100 && !active,
          hint: active ? 'Вы и цель неуязвимы. Лечите, пока идёт заряд.' : c.tip,
        };
      }
      case 'engineer':
        return { label: 'Металл', value: `${Math.round(hud.metal)} / 200`, progress: hud.metal / 200, hint: c.tip };
      case 'spy':
        return { label: hud.cloak ? 'Плащ активен' : 'Плащ', value: `${Math.round(hud.cloakMeter)}%`, progress: hud.cloakMeter / 100, ready: hud.cloak, hint: c.tip };
      case 'heavy':
        return { label: 'Раскрутка', value: `${Math.round(hud.spin * 100)}%`, progress: hud.spin, hint: c.tip, ready: hud.spin >= 0.985 };
      case 'sniper':
        return { label: 'Заряд винтовки', value: `${Math.round(hud.sniperCharge * 100)}%`, progress: hud.sniperCharge, hint: c.tip, ready: hud.sniperCharge >= 0.99 };
      case 'pyro': {
        const st = hud.ammo;
        return { label: 'Топливо', value: `${st?.clip ?? 0} / 200`, progress: (st?.clip ?? 0) / 200, hint: c.tip };
      }
      default:
        return null;
    }
  }

  renderSpyPanel() {
    this.els.spyPanel.innerHTML = `<span class="spy-panel__title">Маскировка · выберите класс цифрой</span><div class="spy-panel__grid">${
      CLASS_ORDER.map((k, i) => `<button type="button" class="spy-choice" data-class="${k}" tabindex="-1"><kbd>${i + 1}</kbd><span>${CLASSES[k].name}</span></button>`).join('')
    }</div>`;
    this.spyChoices = [...this.els.spyPanel.querySelectorAll('.spy-choice')];
  }

  updateSpyHud(hud) {
    this.els.spyPanel.classList.toggle('hidden', !hud.spyMenuOpen);
    if (hud.spyMenuOpen && this.spyChoices) {
      const cur = hud.disguise?.cls || null;
      for (const c of this.spyChoices) c.classList.toggle('is-current', c.dataset.class === cur);
    }
  }

  updateBuildBar(hud, match) {
    // A hauled building takes over the bottom-center build slot: the build menu
    // is unavailable while carrying, so the same bar shows what is in hand.
    const hauled = hud.cls?.key === 'engineer' && hud.hauled ? hud.hauled : null;
    if (hauled) {
      this.els.buildBar.classList.remove('hidden');
      this.els.buildBar.classList.add('build-bar--haul');
      this._lastBuildKey = '';
      const maxHp = Number(hauled.maxHp) > 0 ? Number(hauled.maxHp) : 0;
      const hp = maxHp > 0 ? clamp(Number(hauled.hp) || 0, 0, maxHp) : 0;
      const built = Number.isFinite(Number(hauled.built)) ? clamp(Number(hauled.built), 0, 1) : 1;
      const key = `haul|${hauled.type}|${hauled.level}|${Math.round(hp)}|${maxHp}|${Math.round(built * 100)}`;
      if (key === this._lastHaulKey) return;
      this._lastHaulKey = key;
      const def = BUILDABLES[hauled.type];
      const name = def?.name || 'Постройка';
      const level = clamp(Math.round(Number(hauled.level) || 1), 1, 3);
      const hpPct = maxHp > 0 ? (hp / maxHp) * 100 : 100;
      const hpText = maxHp > 0 ? `<span class="haul-bar__hp">${Math.round(hp)} / ${Math.round(maxHp)}</span>` : '';
      const builtNote = built < 0.995 ? `<span class="haul-bar__built">сборка ${Math.round(built * 100)}%</span>` : '';
      this.els.buildBar.innerHTML = `<span class="haul-bar__kicker">В руках</span><span class="haul-bar__name">${name}<small>ур. ${level}</small></span><span class="haul-bar__meter" aria-hidden="true"><i style="width:${hpPct.toFixed(0)}%"></i></span>${hpText}${builtNote}`;
      return;
    }
    this._lastHaulKey = '';
    this.els.buildBar.classList.remove('build-bar--haul');
    const open = !!hud.buildMenuOpen;
    this.els.buildBar.classList.toggle('hidden', !open);
    if (!open) return;
    const sel = clamp(hud.buildSelection || 0, 0, BUILD_MENU.length - 1);
    const key = `${sel}|${Math.round(hud.metal)}|${hud.clsKey}|${hud.ghost?.valid ? 1 : 0}`;
    if (key === this._lastBuildKey) return;
    this._lastBuildKey = key;
    this.els.buildBar.innerHTML = `<span class="build-bar__cancel">B — закрыть</span>${BUILD_MENU.map((type, i) => {
      const def = BUILDABLES[type];
      return `<span class="build-option${i === sel ? ' is-selected' : ''}"><span class="build-option__head"><b>${def.name}</b><kbd>${i + 1}</kbd></span><span>${def.cost} металла</span></span>`;
    }).join('')}`;
  }

  clearHudStateIfNeeded(hud) {
    if (!hud.alive || hud.phase !== 'playing') {
      this.els.scope.classList.add('hidden');
    }
  }

  hurt() {
    this.els.hurt.classList.add('is-active');
    if (this._hurtTimer) clearTimeout(this._hurtTimer);
    this._hurtTimer = setTimeout(() => this.els.hurt.classList.remove('is-active'), 130);
  }

  hitmarker({ crit = false } = {}) {
    const elm = this.els.hitmarker;
    elm.classList.remove('is-hit', 'is-crit');
    // restart the CSS animation
    void elm.offsetWidth;
    elm.classList.add('is-hit');
    if (crit) elm.classList.add('is-crit');
    if (this._hitTimer) clearTimeout(this._hitTimer);
    this._hitTimer = setTimeout(() => elm.classList.remove('is-hit', 'is-crit'), 260);
  }

  // ---------------------------------------------------------------------------
  // Feed, announcements, toasts
  // ---------------------------------------------------------------------------

  addFeed(entry, localId) {
    const row = document.createElement('div');
    row.className = 'feed-item';
    if (entry.killerId === localId || entry.victimId === localId) row.classList.add('is-local');
    const killer = document.createElement('span');
    killer.className = 'feed-name';
    killer.style.color = TEAMS[entry.killerTeam]?.cssLight || 'var(--paper-2)';
    killer.textContent = entry.killerTeam ? entry.killerName : 'Мир';
    const weapon = document.createElement('span');
    weapon.className = 'feed-weapon';
    weapon.textContent = entry.weapon || '—';
    const victim = document.createElement('span');
    victim.className = 'feed-name';
    victim.style.color = TEAMS[entry.victimTeam]?.cssLight || 'var(--paper-2)';
    victim.textContent = entry.victimName || 'Боец';
    row.append(killer);
    if ((entry.streak || 0) >= 2) {
      const streak = document.createElement('span');
      streak.className = 'feed-mark feed-mark--streak';
      streak.title = 'Серия убийств без смертей';
      streak.textContent = `×${entry.streak}`;
      row.append(streak);
    }
    row.append(weapon, victim);
    if (entry.headshot || entry.crit || entry.backstab) {
      const mark = document.createElement('span');
      mark.className = 'feed-crit';
      mark.textContent = entry.headshot ? '★' : entry.backstab ? '⚔' : '✦';
      row.append(mark);
    }
    if (entry.dominating) {
      const mark = document.createElement('span');
      mark.className = 'feed-mark feed-mark--domination';
      mark.title = 'Доминирует над жертвой';
      mark.textContent = 'ДОМ.';
      row.append(mark);
    }
    if (entry.revenge) {
      const mark = document.createElement('span');
      mark.className = 'feed-mark feed-mark--revenge';
      mark.title = 'Месть доминирующему игроку';
      mark.textContent = 'МЕСТЬ';
      row.append(mark);
    }
    this.els.killfeed.append(row);
    while (this.els.killfeed.children.length > 6) this.els.killfeed.firstElementChild?.remove();
    const t1 = setTimeout(() => row.classList.add('is-out'), 4300);
    const t2 = setTimeout(() => row.remove(), 4700);
    this.feedTimers.add(t1); this.feedTimers.add(t2);
    if (this.els.killfeed.children.length > 6) {
      while (this.els.killfeed.children.length > 6) this.els.killfeed.firstElementChild?.remove();
    }
  }

  clearTransient() {
    for (const t of this.feedTimers) clearTimeout(t);
    this.feedTimers.clear();
    this.els.killfeed.innerHTML = '';
    this.announceQueue = [];
    this.announceBusy = false;
    this.els.announce.classList.remove('is-visible', 'is-out');
    this.els.toastRoot.innerHTML = '';
    this.els.hurt.classList.remove('is-active');
    this.els.hitmarker.classList.remove('is-hit');
    this.els.scope.classList.add('hidden');
  }

  announce(text, tone = 'neutral', big = false) {
    this.announceQueue.push({ text, tone, big });
    if (this.announceQueue.length > 3) this.announceQueue.splice(0, this.announceQueue.length - 3);
    if (!this.announceBusy) this.nextAnnounce();
  }

  nextAnnounce() {
    const item = this.announceQueue.shift();
    if (!item) { this.announceBusy = false; return; }
    this.announceBusy = true;
    const node = this.els.announce;
    node.textContent = item.text;
    node.dataset.tone = item.tone || 'neutral';
    node.dataset.big = item.big ? '1' : '0';
    node.classList.remove('is-visible', 'is-out');
    void node.offsetWidth;
    node.classList.add('is-visible');
    setTimeout(() => {
      node.classList.remove('is-visible');
      node.classList.add('is-out');
      setTimeout(() => {
        node.classList.remove('is-out');
        this.nextAnnounce();
      }, 300);
    }, item.big ? 3300 : 2600);
  }

  toast(text, tone = 'neutral') {
    const node = document.createElement('div');
    node.className = `toast toast--${tone}`;
    node.textContent = text;
    this.els.toastRoot.append(node);
    setTimeout(() => node.remove(), 2700);
  }

  // ---------------------------------------------------------------------------
  // Objective markers + name tags
  // ---------------------------------------------------------------------------

  buildObjectiveMarkers() {
    const defs = [
      ['enemy', 'Разведданные врага', 'Забрать'],
      ['own', 'Ваши разведданные', 'Вернуть'],
      ['capture', 'Захват разведданных', 'Вернуться на базу'],
      ['point', 'Контрольная точка', 'Захватить'],
    ];
    for (const [key, title, sub] of defs) {
      const node = document.createElement('div');
      node.className = 'obj-marker';
      node.dataset.kind = key;
      node.innerHTML = `<span class="obj-marker__pin">${MARKER_SVG}</span><span class="obj-marker__label"><b></b><small></small></span>`;
      node.querySelector('b').textContent = title;
      node.querySelector('small').textContent = sub;
      node.style.display = 'none';
      this.els.objectiveMarkers.append(node);
      this.objectiveMarkers[key] = { node, label: node.querySelector('b'), sub: node.querySelector('small') };
    }
  }

  updateMarkers(match, camera) {
    const L = match.local;
    const width = window.innerWidth, height = window.innerHeight;
    const show = (key, pos, title, sub, colorCss, { edge = true, iconClass = '' } = {}) => {
      const m = this.objectiveMarkers[key];
      if (!m) return;
      if (!pos) { m.node.style.display = 'none'; return; }
      const camPos = camera.position;
      const world = new THREE.Vector3(pos.x, pos.y + 1.05, pos.z);
      const dx = world.x - camPos.x, dy = world.y - camPos.y, dz = world.z - camPos.z;
      const fwd = camera.getWorldDirection(new THREE.Vector3());
      if (dx * fwd.x + dy * fwd.y + dz * fwd.z <= 0.2) { m.node.style.display = 'none'; return; }
      const p = world.clone().project(camera);
      let x = (p.x * 0.5 + 0.5) * width;
      let y = (-p.y * 0.5 + 0.5) * height;
      const isEdge = edge && (x < 58 || x > width - 58 || y < 68 || y > height - 88);
      if (isEdge) {
        x = clamp(x, 58, width - 58);
        y = clamp(y, 68, height - 88);
      }
      m.node.style.display = '';
      m.node.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      m.node.style.setProperty('--marker-color', colorCss);
      m.node.classList.toggle('obj-marker--edge', isEdge);
      m.node.classList.toggle('obj-marker--capture', iconClass === 'capture');
      m.label.textContent = title;
      const dist = Math.round(Math.hypot(pos.x - L.pos.x, pos.z - L.pos.z));
      m.sub.textContent = `${sub} · ${dist} м`;
    };

    const view = match.getLocalHud();
    if (match.gameMode === 'koth') {
      const k = match.koth || {};
      const p = match.kothPoint;
      let sub = k.owner ? (k.owner === L.team ? 'Ваша команда' : 'У врага') : 'Нейтральна';
      if (k.contested) sub = 'Оспаривается';
      else if (k.capturingTeam && k.capturingTeam !== k.owner) sub = `Захват ${Math.round((k.progress || 0) * 100)}%`;
      const color = k.contested ? 'var(--paper)' : k.owner ? TEAMS[k.owner].css : k.capturingTeam ? TEAMS[k.capturingTeam].css : 'var(--gold)';
      show('point', p, 'КОНТРОЛЬНАЯ ТОЧКА', sub, color, { iconClass: 'capture' });
      show('enemy', null);
      show('own', null);
      show('capture', null);
      if (!L.alive) this.objectiveMarkers.point.node.style.display = 'none';
      return;
    }
    show('point', null);
    const own = match.flags[L.team];
    const enemyKey = L.team === 'blue' ? 'red' : 'blue';
    const enemy = match.flags[enemyKey];
    const capturing = match.flags[enemyKey].state === 'carried' && match.flags[enemyKey].carrierId === L.id;
    // The enemy intel marker.
    if (capturing) {
      show('enemy', null);
      show('capture', own.home, 'Захват разведданных', 'Вернитесь на базу', TEAMS[L.team].css, { iconClass: 'capture' });
    } else {
      show('capture', null);
      let title = 'Разведданные врага';
      let sub = 'Забрать';
      if (enemy.state === 'carried') {
        const carrier = match.getActor(enemy.carrierId);
        if (carrier && carrier.team === L.team) { title = 'Союзник с разведданными'; sub = 'Прикрыть'; }
        else sub = 'У врага';
      } else if (enemy.state === 'dropped') sub = 'На земле';
      show('enemy', enemy.pos, title, sub, TEAMS[enemyKey].css);
    }
    // Your own intel only gets a marker when it is not safely at home.
    if (own.state === 'home') {
      show('own', null);
    } else if (own.state === 'dropped') {
      show('own', own.pos, 'Ваши разведданные', 'Забрать', TEAMS[L.team].css);
    } else {
      show('own', own.pos, 'Ваши разведданные', 'У врага', TEAMS[L.team].css);
    }
    if (!L.alive) {
      for (const key of ['enemy', 'own', 'capture', 'point']) this.objectiveMarkers[key].node.style.display = 'none';
    }
  }

  updateNameTags(match, camera) {
    const viewerTeam = match.local.team;
    const width = window.innerWidth, height = window.innerHeight;
    const seen = new Set();
    const camPos = camera.position;
    const tmp = new THREE.Vector3();
    const candidates = [];
    for (const actor of match.actorList) {
      if (actor === match.local || !actor.alive) continue;
      const appCls = actor.appearanceClass || actor.cls;
      const appTeam = actor.appearanceTeam || actor.team;
      const isEnemy = appTeam !== viewerTeam;
      if (isEnemy && actor.cloak) continue;
      const world = new THREE.Vector3(actor.pos.x, actor.pos.y + actor.height + 0.2, actor.pos.z);
      const dist = world.distanceTo(camPos);
      if (dist > (isEnemy ? 46 : 72)) continue;
      tmp.copy(world).project(camera);
      if (tmp.z > 1 || tmp.z < -1 || Math.abs(tmp.x) > 1.08 || Math.abs(tmp.y) > 1.08) continue;
      // Hide tags that are behind solid geometry.
      const dir = world.clone().sub(camPos);
      const len = dir.length();
      dir.multiplyScalar(1 / len);
      const hit = match.level.raycast(camPos, dir, len);
      if (hit && hit.distance < len - 0.7) continue;
      const x = (tmp.x * 0.5 + 0.5) * width;
      const y = (-tmp.y * 0.5 + 0.5) * height;
      let node = this.nameTags.get(actor.id);
      const appearanceKey = `${actor.name}|${appCls}|${appTeam}|${isEnemy}`;
      if (!node) {
        node = document.createElement('div');
        node.className = 'nametag';
        node.innerHTML = '<span class="nametag__name"></span><span class="nametag__class"></span><span class="nametag__bar"><i></i></span>';
        this.els.nametags.append(node);
        node._key = '';
        this.nameTags.set(actor.id, node);
      }
      if (node._key !== appearanceKey) {
        node._key = appearanceKey;
        node.classList.toggle('is-enemy', isEnemy);
        node.style.setProperty('--team-color', TEAMS[appTeam]?.css || 'var(--paper)');
        node.querySelector('.nametag__name').textContent = actor.name;
        node.querySelector('.nametag__class').textContent = CLASSES[appCls]?.name || '';
      }
      const bar = node.querySelector('.nametag__bar');
      bar.style.display = isEnemy ? 'none' : '';
      if (!isEnemy) node.querySelector('.nametag__bar i').style.width = `${clamp(actor.hp / (actor.maxHp * 1.5), 0, 1) * 100}%`;
      // Keep distant tags readable: enemies stay a little brighter than before
      // so a name never drops into the background at the far end of its range.
      node.style.opacity = (isEnemy ? clamp(1.28 - dist / 78, 0.66, 1) : clamp(1.18 - dist / 84, 0.45, 1)).toFixed(2);
      node.style.display = '';
      candidates.push({ actor, node, dist, x, y });
    }

    if (candidates.length) {
      // HUD panels are painted above the nametag layer: never fan a tag underneath them.
      const placed = [];
      for (const sel of ['.hud-top', '.killfeed', '.hud-left', '.hud-right', '.hud-center-bottom', '#chat-panel:not(.hidden)']) {
        const panel = document.querySelector(sel);
        if (!panel) continue;
        const r = panel.getBoundingClientRect();
        if (r.width > 1 && r.height > 1) placed.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
      }
      // Measure once, after all text/style writes, to avoid per-tag layout thrash.
      for (const c of candidates) {
        c.w = c.node.offsetWidth || 84;
        c.h = c.node.offsetHeight || 32;
      }
      // Nearest actors keep their natural spot; farther ones yield to them.
      candidates.sort((a, b) => (a.dist - b.dist) || (a.actor.id < b.actor.id ? -1 : a.actor.id > b.actor.id ? 1 : 0));
      const GAP = 5; // px between neighbouring boxes (breathing room between stacked tags)
      const EDGE = 4; // keep tags inside the viewport
      const MAX_ROWS_UP = 4;
      const MAX_ROWS_DOWN = 3;
      const SIDE = 8; // extra px between a sideways-shifted tag and its anchor column
      for (const c of candidates) {
        const w = c.w, h = c.h;
        const rowH = h + GAP;
        const baseX = clamp(c.x, EDGE + w / 2, width - EDGE - w / 2);
        const side = w / 2 + SIDE;
        // Slots ordered by how far they move the tag from its actor's real anchor:
        // the exact spot first, then rows above/below, shifted sideways if needed.
        const slots = [];
        const addSlot = (dx, row) => {
          const cx = baseX + dx;
          if (cx - w / 2 < EDGE || cx + w / 2 > width - EDGE) return;
          const top = c.y + row * rowH - h;
          if (top < EDGE || top + h > height - EDGE) return;
          slots.push({ cx, top, cost: Math.hypot(dx, row * rowH) });
        };
        addSlot(0, 0);
        addSlot(-side, 0);
        addSlot(side, 0);
        for (let row = 1; row <= Math.max(MAX_ROWS_UP, MAX_ROWS_DOWN); row++) {
          if (row <= MAX_ROWS_UP) { addSlot(0, -row); addSlot(-side, -row); addSlot(side, -row); }
          if (row <= MAX_ROWS_DOWN) { addSlot(0, row); addSlot(-side, row); addSlot(side, row); }
        }
        slots.sort((a, b) => a.cost - b.cost);
        let chosen = null;
        for (const s of slots) {
          const left = s.cx - w / 2, right = s.cx + w / 2;
          let clash = false;
          for (const b of placed) {
            if (left < b.right + GAP && right > b.left - GAP && s.top < b.bottom + GAP && s.top + h > b.top - GAP) { clash = true; break; }
          }
          if (!clash) { chosen = s; break; }
        }
        // No free slot within the drift limit: hide this tag for the frame rather
        // than stacking it on top of a neighbour (farthest actors drop out first).
        if (!chosen) { c.node.style.display = 'none'; continue; }
        placed.push({ left: chosen.cx - w / 2, top: chosen.top, right: chosen.cx + w / 2, bottom: chosen.top + h });
        c.node.style.transform = `translate(-50%, -100%) translate(${chosen.cx.toFixed(1)}px, ${(chosen.top + h).toFixed(1)}px)`;
        seen.add(c.actor.id);
      }
    }
    for (const [id, node] of this.nameTags) {
      if (!seen.has(id)) node.style.display = 'none';
    }
  }

  // ---------------------------------------------------------------------------
  // Frame driver
  // ---------------------------------------------------------------------------

  frame(match, camera, dt, nowMs) {
    if (!match) return;
    this.currentMatch = match;
    if (nowMs - this.lastHudAt > 70) {
      this.lastHudAt = nowMs;
      this.updateHud(match);
      if (!this.els.scoreboard.classList.contains('hidden') && nowMs - this.lastSbAt > 250) {
        this.lastSbAt = nowMs;
        this.updateScoreboard(match);
      }
    }
    this.updateNameTags(match, camera);
    this.updateMarkers(match, camera);
  }

  // ---------------------------------------------------------------------------
  // Event wiring for the landing and self-contained modals
  // ---------------------------------------------------------------------------

  sound(name) {
    this.onSound?.(name);
  }

  bind() {
    this.els.landingClasses.addEventListener('click', (e) => {
      const card = e.target.closest('.class-card');
      if (!card) return;
      this.selectLandingClass(card.dataset.class);
    });
    this.els.teamToggle.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-team]');
      if (!btn) return;
      this.setTeam(btn.dataset.team);
      this.sound('click');
    });
    this.els.modeToggle?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-mode]');
      if (!btn) return;
      this.setGameMode(btn.dataset.mode);
      this.sound('click');
      this.onModeChange?.(this.gameMode);
    });
    this.els.randomNick.addEventListener('click', () => {
      this.els.nickname.value = randomNickname();
      this.els.nickError.textContent = '';
      this.els.nickname.classList.remove('is-invalid');
      this.els.nickname.focus();
      this.sound('click');
    });
    this.els.deathClasses.addEventListener('click', (e) => {
      const card = e.target.closest('.class-card');
      if (!card) return;
      this.selectDeathClass(card.dataset.class);
    });
    this.els.hudPause.addEventListener('click', () => this.onHudPause?.());
    this.els.lobbyList.addEventListener('click', (e) => {
      const row = e.target.closest('.lobby-room');
      if (!row) return;
      this.onJoinRoom?.(row.dataset.roomCode);
    });
    this.els.chatChannel?.addEventListener('click', () => {
      this.onChatToggleChannel?.();
      this.els.chatInput.focus();
    });
    this.els.chatInput?.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        this.onChatSubmit?.();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.onChatCancel?.();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        this.onChatToggleChannel?.();
      }
    });
    for (const btn of document.querySelectorAll('[data-close]')) {
      btn.addEventListener('click', () => {
        const name = btn.dataset.close;
        if (this._modalLocked) return;
        this.closeModal(name);
        this.onModalClose?.(name);
        this.sound('click');
      });
    }
    this.els.settingsDone.addEventListener('click', () => {
      this.closeModal('settings');
      this.sound('click');
    });
    for (const input of [this.els.sensRange, this.els.fovRange, this.els.volRange]) {
      input.addEventListener('input', () => {
        this.syncSettingsLabels();
        this.onSettingsChange?.({
          sensitivity: Number(this.els.sensRange.value) / 1000,
          fov: Number(this.els.fovRange.value),
          volume: Number(this.els.volRange.value) / 100,
        });
      });
    }
  }
}
