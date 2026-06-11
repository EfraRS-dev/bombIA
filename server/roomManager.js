'use strict';

const fs = require('fs');
const path = require('path');
const { getBaseDictionary, createCustomDictionary } = require('./dictionary');

const MAX_PLAYERS = 10;
const ROOM_DELETE_DELAY_MS = 60000;
const DATA_FILE = path.join(__dirname, '..', 'data', 'rooms.json');
const MAX_CHAT_HISTORY = 60;

const PLAYER_COLORS = [
  '#e74c3c', '#3498db', '#2ecc71', '#f39c12', '#9b59b6',
  '#1abc9c', '#e91e63', '#00bcd4', '#ff7043', '#aed581',
];

const DEFAULT_SETTINGS = {
  startingLives: 2,
  maxLives: 3,
  minTurnSeconds: 5,
  difficulty: 'medium',
};

class Room {
  constructor(code) {
    this.code = code;
    // { id (clientId), nickname, color, socketId, connected }
    this.players = [];
    this.leaderId = null;
    this.settings = { ...DEFAULT_SETTINGS };
    this.dictionary = getBaseDictionary();
    this.dictMeta = null; // null = diccionario base; si no, { mode, label, text }
    this.chat = [];
    this.game = null;
    this.deleteTimer = null;
  }

  // Añade un jugador nuevo o reconecta a uno existente (mismo clientId tras un
  // refresco o un reinicio del servidor), conservando su sitio y su color.
  addOrReattachPlayer(clientId, rawNickname, socketId) {
    const existing = this.players.find((p) => p.id === clientId);
    if (existing) {
      existing.socketId = socketId;
      existing.connected = true;
      const nick = String(rawNickname || '').trim().slice(0, 20);
      if (nick) existing.nickname = this._uniqueNickname(nick, existing);
      this.ensureLeader();
      return { player: existing, reattached: true };
    }
    if (this.players.length >= MAX_PLAYERS) {
      return { error: `La sala está llena (máximo ${MAX_PLAYERS} jugadores)` };
    }
    const nickname = this._uniqueNickname(String(rawNickname || '').trim().slice(0, 20) || 'Jugador');
    const usedColors = new Set(this.players.map((p) => p.color));
    const color = PLAYER_COLORS.find((c) => !usedColors.has(c)) || PLAYER_COLORS[0];
    const player = { id: clientId, nickname, color, socketId, connected: true };
    this.players.push(player);
    this.ensureLeader();
    return { player };
  }

  _uniqueNickname(nickname, self = null) {
    const taken = new Set(this.players.filter((p) => p !== self).map((p) => p.nickname));
    let candidate = nickname || 'Jugador';
    for (let n = 2; taken.has(candidate); n++) candidate = `${nickname}${n}`;
    return candidate;
  }

  removePlayer(clientId) {
    this.players = this.players.filter((p) => p.id !== clientId);
    this.ensureLeader();
  }

  setDisconnected(clientId) {
    const p = this.players.find((x) => x.id === clientId);
    if (p) {
      p.connected = false;
      p.socketId = null;
    }
    this.ensureLeader();
  }

  // El líder debe ser siempre un jugador conectado; si el actual se va o se
  // desconecta, la corona pasa al primer jugador conectado disponible.
  ensureLeader() {
    const leader = this.players.find((p) => p.id === this.leaderId);
    if (leader && leader.connected) return;
    const next = this.players.find((p) => p.connected);
    this.leaderId = next ? next.id : (this.players[0] ? this.players[0].id : null);
  }

  connectedCount() {
    return this.players.filter((p) => p.connected).length;
  }

  isLeader(clientId) {
    return this.leaderId === clientId;
  }

  addChat(message) {
    this.chat.push(message);
    if (this.chat.length > MAX_CHAT_HISTORY) this.chat.shift();
  }

  setDictionary(dictionary, dictMeta) {
    this.dictionary = dictionary;
    this.dictMeta = dictMeta;
  }

  updateSettings(patch) {
    const s = this.settings;
    const num = (v, min, max, fallback) => {
      const n = Math.round(Number(v));
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };
    if ('startingLives' in patch) s.startingLives = num(patch.startingLives, 1, 5, s.startingLives);
    if ('maxLives' in patch) s.maxLives = num(patch.maxLives, 1, 9, s.maxLives);
    if (s.maxLives < s.startingLives) s.maxLives = s.startingLives;
    if ('minTurnSeconds' in patch) s.minTurnSeconds = num(patch.minTurnSeconds, 3, 10, s.minTurnSeconds);
    if ('difficulty' in patch && ['easy', 'medium', 'hard'].includes(patch.difficulty)) {
      s.difficulty = patch.difficulty;
    }
  }

  publicState() {
    const dictStats = this.dictionary.stats();
    return {
      code: this.code,
      leaderId: this.leaderId,
      maxPlayers: MAX_PLAYERS,
      players: this.players.map((p) => ({
        id: p.id,
        nickname: p.nickname,
        color: p.color,
        isLeader: p.id === this.leaderId,
        connected: p.connected,
      })),
      settings: this.settings,
      dictionary: { label: dictStats.label, wordCount: dictStats.wordCount },
      inGame: !!this.game && this.game.state === 'playing',
    };
  }

  // ===== Persistencia =====
  serialize() {
    return {
      code: this.code,
      leaderId: this.leaderId,
      settings: this.settings,
      dictMeta: this.dictMeta,
      chat: this.chat.slice(-MAX_CHAT_HISTORY),
      players: this.players.map((p) => ({ id: p.id, nickname: p.nickname, color: p.color })),
    };
  }

  static deserialize(data) {
    const room = new Room(data.code);
    room.leaderId = data.leaderId || null;
    Object.assign(room.settings, data.settings || {});
    room.chat = Array.isArray(data.chat) ? data.chat : [];
    // Reconstruye el diccionario personalizado a partir del texto guardado.
    if (data.dictMeta && data.dictMeta.text) {
      try {
        const { dictionary } = createCustomDictionary(
          data.dictMeta.text, data.dictMeta.mode, data.dictMeta.label
        );
        room.dictionary = dictionary;
        room.dictMeta = data.dictMeta;
      } catch {
        room.dictionary = getBaseDictionary();
        room.dictMeta = null;
      }
    }
    // Los jugadores se restauran desconectados; reconectan con su clientId.
    room.players = (data.players || []).map((p) => ({
      id: p.id, nickname: p.nickname, color: p.color, socketId: null, connected: false,
    }));
    return room;
  }
}

class RoomManager {
  constructor() {
    this.rooms = new Map();
    this._saveTimer = null;
  }

  createRoom() {
    let code;
    do {
      code = Array.from({ length: 4 }, () =>
        String.fromCharCode(65 + Math.floor(Math.random() * 26))
      ).join('');
    } while (this.rooms.has(code));
    const room = new Room(code);
    this.rooms.set(code, room);
    return room;
  }

  get(code) {
    return this.rooms.get(String(code || '').trim().toUpperCase());
  }

  delete(code) {
    this.rooms.delete(code);
    this.scheduleSave();
  }

  // La sala sin jugadores conectados se conserva un minuto por si vuelven.
  scheduleDeleteIfEmpty(room) {
    if (room.connectedCount() > 0) return;
    clearTimeout(room.deleteTimer);
    room.deleteTimer = setTimeout(() => {
      if (room.connectedCount() === 0) {
        if (room.game) room.game.stop();
        this.rooms.delete(room.code);
        this.scheduleSave();
      }
    }, ROOM_DELETE_DELAY_MS);
  }

  cancelDelete(room) {
    clearTimeout(room.deleteTimer);
    room.deleteTimer = null;
  }

  // ===== Guardado / carga en disco =====
  scheduleSave() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.saveNow(), 800);
  }

  saveNow() {
    clearTimeout(this._saveTimer);
    try {
      fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
      // No guardamos salas que solo tienen jugadores fantasma sin configurar.
      const rooms = [...this.rooms.values()]
        .filter((r) => r.players.length > 0 || r.dictMeta)
        .map((r) => r.serialize());
      fs.writeFileSync(DATA_FILE, JSON.stringify({ rooms }, null, 0));
    } catch (err) {
      console.error('No se pudo guardar el estado de las salas:', err.message);
    }
  }

  load() {
    let raw;
    try {
      raw = fs.readFileSync(DATA_FILE, 'utf8');
    } catch {
      return 0; // todavía no hay archivo de estado
    }
    try {
      const { rooms } = JSON.parse(raw);
      for (const data of rooms || []) {
        if (!data || !/^[A-Z]{4}$/.test(data.code)) continue;
        const room = Room.deserialize(data);
        this.rooms.set(room.code, room);
        // Damos margen para que la gente reconecte tras un reinicio.
        this.scheduleDeleteIfEmpty(room);
      }
      return this.rooms.size;
    } catch (err) {
      console.error('Archivo de salas corrupto, se ignora:', err.message);
      return 0;
    }
  }
}

module.exports = { RoomManager, Room, MAX_PLAYERS };
