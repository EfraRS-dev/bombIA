'use strict';

const { normalizeWord } = require('./dictionary');

const BOMB_MIN_MS = 10000;
const BOMB_MAX_MS = 30000;
const EXPLOSION_PAUSE_MS = 1500;

// Lógica autoritaria de una partida de BombParty. El tiempo real de la bomba
// solo vive en el servidor; los clientes nunca lo conocen.
class BombPartyGame {
  constructor(room, emit) {
    this.room = room; // referencia a la sala (jugadores, ajustes, diccionario)
    this.emit = emit; // (evento, payload) => broadcast a toda la sala
    this.state = 'playing';
    this.usedWords = new Set();
    // Solo entran a la partida los jugadores conectados en este momento.
    this.players = room.players
      .filter((p) => p.connected)
      .map((p) => ({
        id: p.id,
        nickname: p.nickname,
        lives: room.settings.startingLives,
        bonusLetters: [],
        eliminated: false,
      }));
    this.currentIndex = -1;
    this.syllable = null;
    this.bombDeadline = 0;
    this.bombTimer = null;
    this.transitioning = false; // pausa entre explosión y siguiente turno
    this.practiceMode = this.players.length === 1;
  }

  get currentPlayer() {
    return this.players[this.currentIndex] || null;
  }

  get alivePlayers() {
    return this.players.filter((p) => !p.eliminated);
  }

  start() {
    this.currentIndex = Math.floor(Math.random() * this.players.length);
    this._newBomb();
    this._startTurn();
  }

  stop() {
    clearTimeout(this.bombTimer);
    this.state = 'over';
  }

  _newBomb() {
    const duration = BOMB_MIN_MS + Math.random() * (BOMB_MAX_MS - BOMB_MIN_MS);
    this.bombDeadline = Date.now() + duration;
  }

  _scheduleExplosion() {
    clearTimeout(this.bombTimer);
    const remaining = Math.max(0, this.bombDeadline - Date.now());
    this.bombTimer = setTimeout(() => this._explode(), remaining);
  }

  _startTurn() {
    this.syllable = this.room.dictionary.randomSyllable(this.room.settings.difficulty);
    this._scheduleExplosion();
    this.emit('turnStart', {
      playerId: this.currentPlayer.id,
      syllable: this.syllable,
      gameState: this.snapshot(),
    });
  }

  _advanceToNextAlive() {
    for (let step = 1; step <= this.players.length; step++) {
      const idx = (this.currentIndex + step) % this.players.length;
      if (!this.players[idx].eliminated) {
        this.currentIndex = idx;
        return;
      }
    }
  }

  submitWord(playerId, rawWord) {
    if (this.state !== 'playing' || this.transitioning) return;
    const player = this.currentPlayer;
    if (!player || player.id !== playerId) return;

    const word = normalizeWord(rawWord);
    let reason = null;
    if (!word) {
      reason = 'Palabra no válida';
    } else if (!word.includes(this.syllable)) {
      reason = `No contiene «${this.syllable.toUpperCase()}»`;
    } else if (this.usedWords.has(word)) {
      reason = 'Palabra ya usada';
    } else if (!this.room.dictionary.has(word)) {
      reason = 'No está en el diccionario';
    }

    if (reason) {
      this.emit('wordRejected', { playerId, word: rawWord, reason });
      return;
    }

    this.usedWords.add(word);
    this._collectBonusLetters(player, word);
    this.emit('wordAccepted', { playerId, word });

    // La bomba sigue corriendo entre turnos; solo se garantiza el mínimo.
    const minMs = this.room.settings.minTurnSeconds * 1000;
    if (this.bombDeadline - Date.now() < minMs) {
      this.bombDeadline = Date.now() + minMs;
    }
    this._advanceToNextAlive();
    this._startTurn();
  }

  _collectBonusLetters(player, word) {
    const alphabet = this.room.dictionary.bonusAlphabet;
    const letters = new Set(player.bonusLetters);
    for (const ch of word) {
      if (alphabet.includes(ch)) letters.add(ch);
    }
    player.bonusLetters = [...letters];
    if (player.bonusLetters.length >= alphabet.length) {
      player.bonusLetters = [];
      if (player.lives < this.room.settings.maxLives) {
        player.lives++;
        this.emit('lifeGained', { playerId: player.id, lives: player.lives });
      }
    }
  }

  _explode() {
    if (this.state !== 'playing') return;
    const player = this.currentPlayer;
    player.lives--;
    this.emit('bombExploded', { playerId: player.id, livesLeft: player.lives });

    if (player.lives <= 0) {
      player.eliminated = true;
      this.emit('playerEliminated', { playerId: player.id });
    }

    // Pausa dramática para que se vea la explosión antes del siguiente turno.
    this.transitioning = true;
    clearTimeout(this.bombTimer);
    this.bombTimer = setTimeout(() => {
      this.transitioning = false;
      if (this.state !== 'playing') return;
      const alive = this.alivePlayers;
      if (alive.length === 0 || (alive.length === 1 && !this.practiceMode)) {
        this._finish(alive[0] || null);
        return;
      }
      this._advanceToNextAlive();
      this._newBomb();
      this._startTurn();
    }, EXPLOSION_PAUSE_MS);
  }

  _finish(winner) {
    this.stop();
    this.emit('gameOver', {
      winnerId: winner ? winner.id : null,
      winnerNickname: winner ? winner.nickname : null,
      gameState: this.snapshot(),
    });
  }

  typing(playerId, text) {
    if (this.state !== 'playing' || this.transitioning) return;
    if (!this.currentPlayer || this.currentPlayer.id !== playerId) return;
    this.emit('typing', { playerId, text: String(text).slice(0, 40) });
  }

  removePlayer(playerId) {
    if (this.state !== 'playing') return;
    const player = this.players.find((p) => p.id === playerId);
    if (!player || player.eliminated) return;
    player.eliminated = true;
    player.lives = 0;
    this.emit('playerEliminated', { playerId });

    // Durante la pausa post-explosión el callback pendiente ya resolverá el
    // siguiente turno (o el fin de partida) con el estado actualizado.
    if (this.transitioning) return;

    const alive = this.alivePlayers;
    if (alive.length <= 1 && !this.practiceMode) {
      this._finish(alive[0] || null);
      return;
    }
    if (alive.length === 0) {
      this._finish(null);
      return;
    }
    if (this.currentPlayer.id === playerId) {
      this._advanceToNextAlive();
      this._startTurn();
    } else {
      this.emit('turnStart', {
        playerId: this.currentPlayer.id,
        syllable: this.syllable,
        gameState: this.snapshot(),
      });
    }
  }

  snapshot() {
    return {
      state: this.state,
      syllable: this.syllable,
      currentPlayerId: this.currentPlayer ? this.currentPlayer.id : null,
      bonusAlphabet: this.room.dictionary.bonusAlphabet.join(''),
      players: this.players.map((p) => ({
        id: p.id,
        nickname: p.nickname,
        lives: p.lives,
        bonusLetters: p.bonusLetters.join(''),
        eliminated: p.eliminated,
      })),
    };
  }
}

module.exports = { BombPartyGame };
