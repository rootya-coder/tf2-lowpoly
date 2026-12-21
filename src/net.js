// Serverless online rooms over public MQTT-over-WebSocket relays.
//
// Static hosting (GitHub Pages) has no backend, so the host browser creates the
// room and talks to clients through a public MQTT broker. The host is
// authoritative for bots, flags, buildings and the match clock. Clients send
// their own movement/weapon state and requests to the host; the host sends world
// snapshots and targeted replies.
//
// Public brokers come and go. A host probes every configured relay with a real
// echo round-trip (connect + subscribe + publish + receive) and picks the first
// one that works. The selected relay's one-letter key is the first character of
// the room code, so joiners connect straight to the same broker.
//
// This is deliberately trust-based — it is a fan project, not a competitive
// anti-cheat service. Do not send secrets through a room.
//
// Open rooms are advertised by hosts on the selected relay's lobby topic and
// discovered by the menu listening on all configured relays (see Lobby below).

import mqtt from 'mqtt';

const TOPIC_ROOT = 'tf2lowpoly/v1/';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 5;
const PROBE_COUNT = 4;
const PROBE_SPACING_MS = 100;
// ConnectMQ's public broker was measured at 1.0-2.4 s to the first echo in
// normal conditions, but 7.4 s under load (WS open 3.6 s, CONNACK 4.4 s,
// SUBACK 6.7 s). Keep generous ceilings so a slow CONNACK/SUBACK does not fail
// an otherwise usable relay. Probes run in parallel, so a fast broker still
// wins immediately.
const HOST_PROBE_TIMEOUT_MS = 12000;
// A guest joining the public broker needed ~19.6 s under load (one mqtt.js
// reconnect after a slow CONNACK), so leave room for a couple of retries
// instead of failing with "Комната не найдена" just before the first world.
const CLIENT_TIMEOUT_MS = 32000;
const LOBBY_BEACON_MS = 2000;
const LOBBY_STALE_MS = 10000;
const MAX_HUMANS = 18;

// The first character of a room code is the relay key, so every entry needs a
// unique single-character key from CODE_ALPHABET. The host probes all relays in
// parallel and keeps the first one that passes a real echo round-trip; the
// others are fallbacks for networks where the primary one is blocked or down.
// ConnectMQ is the verified working public broker (WSS 8084, path /mqtt).
const DEFAULT_RELAYS = [
  { key: 'C', name: 'ConnectMQ', url: 'wss://broker.connectmq.com:8084/mqtt' },
  { key: 'E', name: 'EMQX', url: 'wss://broker.emqx.io:8084/mqtt' },
  { key: 'H', name: 'HiveMQ', url: 'wss://broker.hivemq.com:8884/mqtt' },
  { key: 'M', name: 'Mosquitto', url: 'wss://test.mosquitto.org:8081/mqtt' },
  { key: 'T', name: 'Eclipse', url: 'wss://mqtt.eclipseprojects.io/mqtt' },
];

function joinWithOr(items) {
  const list = items.filter(Boolean);
  if (list.length <= 1) return list.join('');
  return `${list.slice(0, -1).join(', ')} или ${list[list.length - 1]}`;
}

function randomId(length = 14) {
  const bytes = new Uint8Array(length);
  try {
    crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (let i = 0; i < length; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

export function generateRoomCode(length = CODE_LENGTH - 1) {
  return randomId(length).toUpperCase();
}

export function normalizeRoomCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH);
}

function parseJson(payload) {
  try {
    const data = JSON.parse(payload.toString());
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

export class Network {
  // Replaceable for local/dev relays (the test suite points this at a local WS
  // MQTT broker; production uses the public relays above).
  static relays = DEFAULT_RELAYS;

  constructor({ mode = 'host', roomCode, name = '', cls = '', team = '', gameMode = 'ctf' } = {}) {
    this.mode = mode;
    this.relays = (Network.relays && Network.relays.length ? Network.relays : DEFAULT_RELAYS).slice();
    this.roomCode = mode === 'host' ? '' : normalizeRoomCode(roomCode);
    this.codeSuffix = randomId(CODE_LENGTH - 1).toUpperCase();
    this.selfId = `${mode === 'host' ? 'h' : 'c'}_${randomId(12)}`;
    this.base = '';
    this.relay = null;
    this.client = null;
    this.connected = false;
    this.connecting = false;
    this.closed = false;
    this.joined = mode === 'host';
    this.lastWorld = null;
    this.lastError = '';
    this.hostName = String(name || 'Хост').slice(0, 32);
    this.hostCls = cls || '';
    this.hostTeam = team || '';
    this.hostMode = gameMode === 'koth' ? 'koth' : 'ctf';
    this.lobbyHumans = 1;
    this._lobbyTimer = null;
    // Set once the host publishes `world {type:'end'}` on this connection. A
    // guest must never auto-recover from that state, only from a transient loss.
    this.hostEnded = false;
    this.lastStatus = '';
    this._listeners = new Map();

    this.onClientMessage = null;
    this.onWorld = null;
    this.onDirect = null;
    this.onFx = null;
    this.onChat = null;
    this.onStatus = null;
    this._connectResolve = null;
    this._connectReject = null;
    this._connectTimer = null;
    this._connectFinished = false;
  }

  // Extra observers for the app shell (match.js keeps using the single callbacks
  // above). `on(event, fn)` returns an unsubscribe function. Events:
  //   'status' (connected | reconnecting | disconnected | closed | host-ended)
  //   'world'  (fresh world snapshot received from the host)
  on(event, fn) {
    if (typeof fn !== 'function') return () => {};
    let set = this._listeners.get(event);
    if (!set) { set = new Set(); this._listeners.set(event, set); }
    set.add(fn);
    return () => this.off(event, fn);
  }

  off(event, fn) {
    const set = this._listeners.get(event);
    if (set) set.delete(fn);
  }

  _emit(event, ...args) {
    const set = this._listeners.get(event);
    if (!set || !set.size) return;
    for (const fn of [...set]) {
      try { fn(...args); } catch (err) { console.warn(`[net] ${event} listener failed`, err); }
    }
  }

  // Single funnel for connection state: match.js gets onStatus first (it emits
  // netLost for the client), then any extra 'status' observers run.
  _status(status) {
    if (this.closed) return;
    this.lastStatus = status;
    try { this.onStatus?.(status); } catch (err) { console.warn('[net] onStatus failed', err); }
    this._emit('status', status);
  }

  connect() {
    if (this.client || this.connecting || this.closed) {
      return Promise.reject(new Error('Соединение уже создано'));
    }
    this.connecting = true;
    return new Promise((resolve, reject) => {
      this._connectResolve = resolve;
      this._connectReject = reject;
      this._connectFinished = false;
      if (this.mode === 'host') this._connectHost();
      else this._connectClient();
    });
  }

  // ---------------------------------------------------------------------------
  // Host: probe relays in parallel and keep the first one that echoes our test
  // packets back through the broker.
  // ---------------------------------------------------------------------------

  _connectHost() {
    const relays = this.relays;
    if (!relays.length) {
      this._failConnect(new Error('Нет доступных relay для создания комнаты.'));
      return;
    }
    const state = { aborted: false, chosen: null, cancels: [] };
    const attempts = relays.map((relay) => this._probeRelay(relay, state));
    Promise.any(attempts).then((result) => {
      for (const cancel of state.cancels) {
        try { cancel(); } catch { /* ignore */ }
      }
      this._acceptHost(result);
    }).catch(() => {
      state.aborted = true;
      const names = this.relays.map((r) => r.name || r.key).join(', ');
      this._failConnect(new Error(
        `Не удалось подключиться к публичным MQTT-relay (${names}). ` +
        'Проверьте интернет, попробуйте позже или укажите свой брокер через ?relay=wss://…',
      ));
    });
  }

  _probeRelay(relay, state) {
    return new Promise((resolve, reject) => {
      if (state.aborted || state.chosen || this.closed) {
        reject(new Error('probe cancelled'));
        return;
      }
      const code = `${relay.key}${this.codeSuffix}`;
      const base = `${TOPIC_ROOT}${code}`;
      const probeTopic = `${base}/probe`;
      const marker = `probe-${randomId(8)}-`;
      let client = null;
      let done = false;
      let failsafe = null;
      let sendTimer = null;
      let reconnectTimer = null;
      let sent = 0;
      let received = 0;

      const cleanup = () => {
        if (failsafe) { clearTimeout(failsafe); failsafe = null; }
        if (sendTimer) { clearInterval(sendTimer); sendTimer = null; }
        if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
        if (client) {
          client.removeListener('message', onProbeMessage);
          client.removeListener('connect', onProbeConnect);
          client.removeListener('error', onProbeError);
          client.removeListener('close', onProbeClose);
          client.removeListener('offline', onProbeClose);
        }
      };
      const fail = (err) => {
        if (done) return;
        done = true;
        cleanup();
        if (client) {
          client.on('error', () => {});
          try { client.end(true); } catch { /* ignore */ }
        }
        reject(err instanceof Error ? err : new Error(String(err)));
      };
      const succeed = () => {
        if (done) return;
        if (state.chosen || state.aborted || this.closed) {
          fail(new Error('probe superseded'));
          return;
        }
        done = true;
        cleanup();
        // Keep the MQTT connection alive and hand it to the host network.
        state.chosen = { client, relay, code, base };
        resolve(state.chosen);
      };
      function onProbeMessage(topic, payload) {
        if (done || topic !== probeTopic) return;
        if (payload.toString().startsWith(marker)) {
          received++;
          if (received >= PROBE_COUNT) succeed();
        }
      }
      function onProbeError(err) {
        if (!done) fail(new Error(err?.message || 'relay error'));
      }
      function onProbeClose() {
        if (!done) fail(new Error('relay closed the connection'));
      }
      function onProbeConnect() {
        if (done) return;
        client.subscribe([probeTopic, `${base}/client`, `${base}/fx`], { qos: 0 }, (err) => {
          if (done) return;
          if (err) { fail(err); return; }
          // Give the broker a moment to finish installing subscriptions.
          sendTimer = setInterval(() => {
            if (done) return;
            if (sent >= PROBE_COUNT) {
              clearInterval(sendTimer);
              sendTimer = null;
              return;
            }
            sent++;
            client.publish(probeTopic, `${marker}${sent}`, { qos: 0 });
          }, PROBE_SPACING_MS);
        });
      }

      try {
        client = mqtt.connect(relay.url, {
          clientId: `tf2lp_${randomId(12)}`,
          clean: true,
          connectTimeout: 10000,
          reconnectPeriod: 2000,
          resubscribe: true,
          keepalive: 25,
          protocolVersion: 4,
        });
      } catch (err) {
        reject(err);
        return;
      }
      state.cancels.push(() => fail(new Error('probe cancelled')));
      client.on('message', onProbeMessage);
      client.on('connect', onProbeConnect);
      client.on('error', onProbeError);
      client.on('close', onProbeClose);
      client.on('offline', onProbeClose);
      failsafe = setTimeout(() => fail(new Error('relay probe timed out')), HOST_PROBE_TIMEOUT_MS);
    });
  }

  _acceptHost(result) {
    const { client, relay, code, base } = result;
    this.client = client;
    this.relay = relay;
    this.roomCode = code;
    this.base = base;
    this.connected = true;
    this.connecting = false;
    this.joined = true;
    this._installClientListeners(client, true);
    this._startLobbyBeacon();
    this._finishConnect();
  }

  _startLobbyBeacon() {
    if (this.mode !== 'host' || this._lobbyTimer) return;
    this._publishLobbyAd();
    this._lobbyTimer = setInterval(() => this._publishLobbyAd(), LOBBY_BEACON_MS);
  }

  _publishLobbyAd() {
    if (this.mode !== 'host' || !this.client || !this.connected || this.closed || !this.roomCode) return;
    const payload = {
      type: 'room',
      v: 1,
      code: this.roomCode,
      host: this.hostName,
      cls: this.hostCls,
      team: this.hostTeam,
      mode: this.hostMode,
      humans: this.lobbyHumans,
      max: MAX_HUMANS,
      relay: this.relay?.key || '',
      t: Date.now(),
    };
    try {
      this.client.publish(`${TOPIC_ROOT}lobby/${this.roomCode}`, JSON.stringify(payload), { qos: 0, retain: true });
    } catch { /* ignore */ }
  }

  setLobbyHumans(count, cls = '', team = '') {
    const n = Math.max(1, Math.min(MAX_HUMANS, Math.round(Number(count) || 1)));
    if (n !== this.lobbyHumans) this.lobbyHumans = n;
    if (cls) this.hostCls = cls;
    if (team) this.hostTeam = team;
  }

  _stopLobbyBeacon() {
    if (this._lobbyTimer) {
      clearInterval(this._lobbyTimer);
      this._lobbyTimer = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Client: connect to the relay named by the first character of the room code,
  // subscribe to the room, and wait for the host's first world snapshot.
  // ---------------------------------------------------------------------------

  _connectClient() {
    if (this.roomCode.length < CODE_LENGTH) {
      this._failConnect(new Error('Введите пятизначный код комнаты.'));
      return;
    }
    const relay = this.relays.find((r) => r.key === this.roomCode[0]);
    if (!relay) {
      const keys = this.relays.map((r) => r.key);
      this._failConnect(new Error(
        `Не удалось определить relay по коду комнаты. Проверьте код — он начинается с буквы ${joinWithOr(keys)}.`,
      ));
      return;
    }
    this.relay = relay;
    this.base = `${TOPIC_ROOT}${this.roomCode}`;
    const base = this.base;
    let client;
    try {
      client = mqtt.connect(relay.url, {
        clientId: `tf2lp_${randomId(12)}`,
        clean: true,
        connectTimeout: 10000,
        reconnectPeriod: 2500,
        resubscribe: true,
        keepalive: 25,
        protocolVersion: 4,
      });
    } catch (err) {
      this._failConnect(err);
      return;
    }
    this.client = client;
    this._connectTimer = setTimeout(() => {
      if (this._connectFinished) return;
      this._failConnect(new Error(
        'Комната не найдена или хост не отвечает. Проверьте код и попробуйте ещё раз.',
      ));
    }, CLIENT_TIMEOUT_MS);

    const onMessage = (topic, payload) => {
      if (this._connectFinished) return;
      if (topic === `${base}/world`) {
        const data = parseJson(payload);
        if (!data || data.type !== 'world') return;
        this.connecting = false;
        this.connected = true;
        this.joined = true;
        this.lastWorld = data;
        if (this._connectTimer) { clearTimeout(this._connectTimer); this._connectTimer = null; }
        client.removeListener('message', onMessage);
        this._installClientListeners(client, false);
        this.onWorld?.(data);
        this._finishConnect();
      }
    };
    this._clientBootstrap = {
      client,
      connect: () => {
        if (this._connectFinished) return;
        client.subscribe([`${base}/world`, `${base}/direct`, `${base}/fx`, `${base}/chat`], { qos: 0 }, (err) => {
          if (err && !this._connectFinished) {
            this.lastError = err.message;
          }
        });
      },
      error: (err) => {
        this.lastError = err?.message || 'relay error';
      },
    };
    client.on('connect', this._clientBootstrap.connect);
    client.on('error', this._clientBootstrap.error);
    client.on('message', onMessage);
    // A stale 'close' before the room is joined shouldn't end the attempt:
    // mqtt.js will keep reconnecting until the connect timer fires.
  }

  _installClientListeners(client, host) {
    if (this._clientBootstrap) {
      const b = this._clientBootstrap;
      client.removeListener('connect', b.connect);
      client.removeListener('error', b.error);
      this._clientBootstrap = null;
    }
    client.on('message', (topic, payload) => {
      if (this.closed) return;
      this._handleMessage(topic, payload);
    });
    client.on('connect', () => {
      this.connected = true;
      this._status('connected');
    });
    client.on('reconnect', () => {
      this._status('reconnecting');
    });
    client.on('offline', () => {
      this.connected = false;
      this._status('disconnected');
    });
    client.on('close', () => {
      this.connected = false;
      this._status('closed');
    });
    client.on('error', (err) => {
      this.lastError = err?.message || 'relay error';
    });
  }

  _handleMessage(topic, payload) {
    if (this.closed) return;
    const data = parseJson(payload);
    if (!data) return;
    const base = this.base;
    if (topic === `${base}/world`) {
      if (data.type === 'end') {
        this.lastWorld = null;
        this.hostEnded = true;
        this._status('host-ended');
        return;
      }
      if (data.type !== 'world') return;
      this.lastWorld = data;
      // Let match.js apply the snapshot first, then tell the app shell that a
      // fresh world arrived (used to leave the "connection lost" overlay).
      try { this.onWorld?.(data); } catch (err) { console.warn('[net] onWorld failed', err); }
      this._emit('world', data);
      return;
    }
    if (topic === `${base}/direct`) {
      if (data.to && data.to !== this.selfId) return;
      this.onDirect?.(data);
      return;
    }
    if (topic === `${base}/client`) {
      if (this.mode !== 'host') return;
      this.onClientMessage?.(data);
      return;
    }
    if (topic === `${base}/fx`) {
      if (data.from === this.selfId) return;
      this.onFx?.(data);
      return;
    }
    if (topic === `${base}/chat`) {
      this.onChat?.(data);
    }
  }

  _finishConnect() {
    if (this._connectFinished || !this._connectResolve) return;
    this._connectFinished = true;
    if (this._connectTimer) { clearTimeout(this._connectTimer); this._connectTimer = null; }
    const resolve = this._connectResolve;
    this._connectResolve = null;
    this._connectReject = null;
    resolve(this);
  }

  _failConnect(err) {
    if (this._connectFinished && !this._connectReject) {
      return;
    }
    this._connectFinished = true;
    this.connecting = false;
    this.connected = false;
    if (this._connectTimer) { clearTimeout(this._connectTimer); this._connectTimer = null; }
    if (this.client) {
      this.client.on('error', () => {});
      try { this.client.end(true); } catch { /* ignore */ }
      this.client = null;
    }
    const reject = this._connectReject;
    this._connectResolve = null;
    this._connectReject = null;
    if (reject) reject(err instanceof Error ? err : new Error(String(err)));
  }

  sendClient(payload) {
    if (this.mode !== 'client' || !this.client || !this.connected) return;
    this.client.publish(`${this.base}/client`, JSON.stringify({ ...payload, from: this.selfId }), { qos: 0 });
  }

  sendWorld(payload) {
    if (this.mode !== 'host' || !this.client || !this.connected) return;
    this.client.publish(`${this.base}/world`, JSON.stringify(payload), { qos: 0 });
  }

  sendDirect(to, payload) {
    if (this.mode !== 'host' || !this.client || !this.connected) return;
    this.client.publish(`${this.base}/direct`, JSON.stringify({ ...payload, to }), { qos: 0 });
  }

  sendFx(payload) {
    if (!this.client || !this.connected) return;
    this.client.publish(`${this.base}/fx`, JSON.stringify({ ...payload, from: this.selfId }), { qos: 0 });
  }

  sendChat(payload) {
    if (this.mode !== 'host' || !this.client || !this.connected) return;
    this.client.publish(`${this.base}/chat`, JSON.stringify(payload), { qos: 0 });
  }

  close({ announce = false } = {}) {
    if (this.closed) return;
    const client = this.client;
    const wasHost = this.mode === 'host';
    this.closed = true;
    this.connected = false;
    this.connecting = false;
    this.client = null;
    this._listeners.clear();
    this._stopLobbyBeacon();
    if (this._connectTimer) { clearTimeout(this._connectTimer); this._connectTimer = null; }
    this._connectResolve = null;
    this._connectReject = null;
    if (!client) return;
    if (wasHost && this.roomCode) {
      // Remove the room advertisement immediately; the retained empty message
      // clears the ad on brokers that support retained topics.
      try {
        client.publish(`${TOPIC_ROOT}lobby/${this.roomCode}`, JSON.stringify({ type: 'room-end', code: this.roomCode }), { qos: 0 });
        client.publish(`${TOPIC_ROOT}lobby/${this.roomCode}`, '', { qos: 0, retain: true });
      } catch { /* ignore */ }
    }
    if (announce && this.mode === 'host' && this.base) {
      try {
        client.publish(`${this.base}/world`, JSON.stringify({ type: 'end' }), { qos: 0 });
      } catch { /* ignore */ }
      setTimeout(() => {
        try { client.end(true); } catch { /* ignore */ }
      }, 220);
      return;
    }
    try { client.end(true); } catch { /* ignore */ }
  }
}

// ---------------------------------------------------------------------------
// Lobby discovery: listens for room beacons on every configured relay.
// ---------------------------------------------------------------------------

export class Lobby {
  constructor({ onUpdate = null } = {}) {
    this.onUpdate = onUpdate;
    this.relays = (Network.relays && Network.relays.length ? Network.relays : DEFAULT_RELAYS).slice();
    this.clients = [];
    this.rooms = new Map();
    this.connected = 0;
    this.running = false;
    this._timer = null;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.rooms.clear();
    this.connected = 0;
    this._emit({ searching: true });
    for (const relay of this.relays) this._connect(relay);
    this._timer = setInterval(() => this._prune(), 1500);
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
    for (const client of this.clients) {
      try { client.end(true); } catch { /* ignore */ }
    }
    this.clients = [];
    this.rooms.clear();
    this.connected = 0;
  }

  _emit(extra = {}) {
    if (!this.running) return;
    const rooms = [...this.rooms.values()]
      .sort((a, b) => b.seenAt - a.seenAt)
      .map(({ seenAt, ...room }) => room);
    this.onUpdate?.({ rooms, connected: this.connected, total: this.relays.length, ...extra });
  }

  _connect(relay) {
    let client;
    try {
      client = mqtt.connect(relay.url, {
        clientId: `tf2lobby_${randomId(12)}`,
        clean: true,
        connectTimeout: 10000,
        reconnectPeriod: 3000,
        resubscribe: true,
        keepalive: 30,
        protocolVersion: 4,
      });
    } catch {
      return;
    }
    this.clients.push(client);
    let online = false;
    client.on('connect', () => {
      if (!this.running) return;
      client.subscribe(`${TOPIC_ROOT}lobby/#`, { qos: 0 }, () => {});
      if (!online) {
        online = true;
        this.connected++;
        this._emit();
      }
    });
    client.on('close', () => {
      if (online) {
        online = false;
        this.connected = Math.max(0, this.connected - 1);
        this._emit();
      }
    });
    client.on('error', () => {});
    client.on('message', (topic, payload) => this._handleMessage(relay, topic, payload));
  }

  _handleMessage(relay, topic, payload) {
    if (!this.running) return;
    const data = parseJson(payload);
    if (!data) return;
    if (data.type === 'room-end') {
      const code = normalizeRoomCode(data.code);
      if (code && this.rooms.delete(code)) this._emit();
      return;
    }
    if (data.type !== 'room') return;
    const code = normalizeRoomCode(data.code);
    if (code.length !== CODE_LENGTH) return;
    if (!this.relays.some((r) => r.key === code[0])) return;
    const humans = Math.max(1, Math.min(MAX_HUMANS, Math.round(Number(data.humans) || 1)));
    const max = Math.max(humans, Math.min(MAX_HUMANS, Math.round(Number(data.max) || MAX_HUMANS)));
    const room = {
      code,
      host: String(data.host || 'Хост').slice(0, 32),
      cls: String(data.cls || ''),
      team: String(data.team || ''),
      mode: data.mode === 'koth' ? 'koth' : 'ctf',
      humans,
      max,
      relay: relay.key,
      relayName: relay.name || '',
      seenAt: performance.now(),
    };
    const prev = this.rooms.get(code);
    const changed = !prev || prev.host !== room.host || prev.cls !== room.cls || prev.team !== room.team || prev.mode !== room.mode || prev.humans !== room.humans || prev.max !== room.max || prev.relay !== room.relay;
    this.rooms.set(code, room);
    if (changed) this._emit();
  }

  _prune() {
    if (!this.running) return;
    const now = performance.now();
    let changed = false;
    for (const [code, room] of this.rooms) {
      if (now - room.seenAt > LOBBY_STALE_MS) {
        this.rooms.delete(code);
        changed = true;
      }
    }
    if (changed) this._emit();
  }
}
