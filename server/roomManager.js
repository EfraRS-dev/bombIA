'use strict';

const { getBaseDictionary } = require('./dictionary');

const MAX_PLAYERS = 10;
const ROOM_DELETE_DELAY_MS = 60000;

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
    this.players = []; // { id, nickname, color }
    this.leaderId = null;
    this.settings = { ...DEFAULT_SETTINGS };
    this.dictionary = getBaseDictionary();
    this.game = null;
    this.deleteTimer = null;
  }

  addPlayer(id, rawNickname) {
    if (this.players.length >= MAX_PLAYERS) {
      return { error: `La sala está llena (máximo ${MAX_PLAYERS} jugadores)` };
    }
    let nickname = String(rawNickname || '').trim().slice(0, 20) || 'Jugador';
    const taken = new Set(this.players.map((p) => p.nickname));
    let candidate = nickname;
    for (let n = 2; taken.has(candidate); n++) {
      candidate = `${nickname}${n}`;
    }
    const usedColors = new Set(this.players.map((p) => p.color));
    const color = PLAYER_COLORS.find((c) => !usedColors.has(c)) || PLAYER_COLORS[0];
    const player = { id, nickname: candidate, color };
    this.players.push(player);
    if (!this.leaderId) this.leaderId = id;
    return { player };
  }

  removePlayer(id) {
    this.players = this.players.filter((p) => p.id !== id);
    if (this.leaderId === id) {
      this.leaderId = this.players.length ? this.players[0].id : null;
    }
  }

  isLeader(id) {
    return this.leaderId === id;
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
      })),
      settings: this.settings,
      dictionary: { label: dictStats.label, wordCount: dictStats.wordCount },
      inGame: !!this.game && this.game.state === 'playing',
    };
  }
}

class RoomManager {
  constructor() {
    this.rooms = new Map();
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

  // La sala vacía se conserva un minuto por si alguien vuelve a entrar.
  scheduleDeleteIfEmpty(room) {
    if (room.players.length > 0) return;
    clearTimeout(room.deleteTimer);
    room.deleteTimer = setTimeout(() => {
      if (room.players.length === 0) {
        if (room.game) room.game.stop();
        this.rooms.delete(room.code);
      }
    }, ROOM_DELETE_DELAY_MS);
  }

  cancelDelete(room) {
    clearTimeout(room.deleteTimer);
    room.deleteTimer = null;
  }
}

module.exports = { RoomManager, Room, MAX_PLAYERS };
