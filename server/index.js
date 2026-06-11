'use strict';

const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const { getBaseDictionary, createCustomDictionary } = require('./dictionary');
const { RoomManager } = require('./roomManager');
const { BombPartyGame } = require('./game');

const PORT = process.env.PORT || 3000;
// Margen para reconectar (refresco de pestaña, microcorte) sin perder el sitio.
const RECONNECT_GRACE_MS = 45000;

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const roomManager = new RoomManager();

// Timers de gracia por jugador: `${code}:${clientId}` -> timeout de expulsión.
const graceTimers = new Map();

app.use(express.static(path.join(__dirname, '..', 'public')));

function broadcastRoom(room) {
  io.to(room.code).emit('roomUpdate', room.publicState());
}

function systemMessage(room, text) {
  const message = { type: 'system', text, ts: Date.now() };
  room.addChat(message);
  io.to(room.code).emit('chatMessage', message);
  roomManager.scheduleSave();
}

// Subida de diccionario personalizado: el cliente manda el contenido del .txt
// como texto plano. mode=merge extiende el diccionario base; mode=standalone
// lo sustituye (para otros idiomas).
app.post('/api/dictionary', express.text({ limit: '30mb', type: '*/*' }), (req, res) => {
  const room = roomManager.get(req.query.room);
  if (!room) return res.status(404).json({ error: 'Sala no encontrada' });
  if (!room.isLeader(req.headers['x-client-id'])) {
    return res.status(403).json({ error: 'Solo el líder de la sala puede cambiar el diccionario' });
  }
  if (room.game && room.game.state === 'playing') {
    return res.status(409).json({ error: 'No se puede cambiar el diccionario en mitad de una partida' });
  }
  const mode = req.query.mode === 'merge' ? 'merge' : 'standalone';
  const label = String(req.query.name || 'personalizado').slice(0, 30);
  const text = typeof req.body === 'string' ? req.body : '';
  if (!text.trim()) return res.status(400).json({ error: 'El archivo está vacío' });

  const { dictionary, parsedWords } = createCustomDictionary(text, mode, label);
  if (mode === 'standalone' && dictionary.words.size < 50) {
    return res.status(400).json({
      error: `Solo se reconocieron ${dictionary.words.size} palabras únicas válidas; se necesitan al menos 50 para poder generar sílabas jugables`,
    });
  }
  room.setDictionary(dictionary, { mode, label, text });
  broadcastRoom(room);
  systemMessage(room, `📖 Diccionario cambiado a «${dictionary.stats().label}» (${dictionary.stats().wordCount.toLocaleString('es')} palabras)`);
  res.json({ ok: true, parsedWords, stats: dictionary.stats() });
});

io.on('connection', (socket) => {
  const currentRoom = () => roomManager.get(socket.data.roomCode);
  const myId = () => socket.data.clientId;

  const cancelGrace = (room, clientId) => {
    const key = `${room.code}:${clientId}`;
    if (graceTimers.has(key)) {
      clearTimeout(graceTimers.get(key));
      graceTimers.delete(key);
    }
  };

  const joinRoomSocket = (room, clientId, nickname, ack) => {
    socket.data.clientId = clientId;
    const { player, error, reattached } = room.addOrReattachPlayer(clientId, nickname, socket.id);
    if (error) {
      if (typeof ack === 'function') ack({ error });
      return;
    }
    cancelGrace(room, clientId);
    roomManager.cancelDelete(room);
    socket.data.roomCode = room.code;
    socket.join(room.code);
    if (typeof ack === 'function') {
      ack({ ok: true, code: room.code, nickname: player.nickname, chat: room.chat });
    }
    if (!reattached) systemMessage(room, `👋 ${player.nickname} entró a la sala`);
    broadcastRoom(room);
    roomManager.scheduleSave();
    // Si hay partida en curso, el recién llegado (o reconectado) la recibe.
    if (room.game && room.game.state === 'playing') {
      socket.emit('turnStart', {
        playerId: room.game.currentPlayer.id,
        syllable: room.game.syllable,
        gameState: room.game.snapshot(),
      });
    }
  };

  socket.on('createRoom', ({ clientId, nickname } = {}, ack) => {
    if (!clientId) { if (typeof ack === 'function') ack({ error: 'Falta el identificador de cliente' }); return; }
    const room = roomManager.createRoom();
    joinRoomSocket(room, clientId, nickname, ack);
  });

  socket.on('joinRoom', ({ code, clientId, nickname } = {}, ack) => {
    if (!clientId) { if (typeof ack === 'function') ack({ error: 'Falta el identificador de cliente' }); return; }
    const room = roomManager.get(code);
    if (!room) {
      if (typeof ack === 'function') ack({ error: 'No existe ninguna sala con ese código' });
      return;
    }
    joinRoomSocket(room, clientId, nickname, ack);
  });

  // Salida explícita (botón "Salir"): expulsa al jugador de inmediato.
  socket.on('leaveRoom', () => {
    const room = currentRoom();
    if (!room) return;
    const clientId = myId();
    const player = room.players.find((p) => p.id === clientId);
    cancelGrace(room, clientId);
    if (room.game) room.game.removePlayer(clientId);
    room.removePlayer(clientId);
    socket.leave(room.code);
    socket.data.roomCode = null;
    if (player) systemMessage(room, `🚪 ${player.nickname} salió de la sala`);
    broadcastRoom(room);
    roomManager.scheduleDeleteIfEmpty(room);
    roomManager.scheduleSave();
  });

  // Desconexión (cierre o refresco): se conserva el sitio durante la gracia.
  socket.on('disconnect', () => {
    const room = currentRoom();
    if (!room) return;
    const clientId = myId();
    room.setDisconnected(clientId);
    broadcastRoom(room);
    roomManager.scheduleSave();

    const key = `${room.code}:${clientId}`;
    clearTimeout(graceTimers.get(key));
    graceTimers.set(key, setTimeout(() => {
      graceTimers.delete(key);
      const player = room.players.find((p) => p.id === clientId);
      if (!player || player.connected) return; // ya reconectó
      if (room.game) room.game.removePlayer(clientId);
      room.removePlayer(clientId);
      systemMessage(room, `🚪 ${player.nickname} se desconectó`);
      broadcastRoom(room);
      roomManager.scheduleDeleteIfEmpty(room);
      roomManager.scheduleSave();
    }, RECONNECT_GRACE_MS));
  });

  socket.on('updateSettings', (patch = {}) => {
    const room = currentRoom();
    if (!room || !room.isLeader(myId())) return;
    if (room.game && room.game.state === 'playing') return;
    room.updateSettings(patch);
    broadcastRoom(room);
    roomManager.scheduleSave();
  });

  socket.on('resetDictionary', () => {
    const room = currentRoom();
    if (!room || !room.isLeader(myId())) return;
    if (room.game && room.game.state === 'playing') return;
    room.setDictionary(getBaseDictionary(), null);
    broadcastRoom(room);
    systemMessage(room, '📖 Diccionario restaurado al español');
    roomManager.scheduleSave();
  });

  socket.on('chat', ({ text } = {}) => {
    const room = currentRoom();
    if (!room) return;
    const player = room.players.find((p) => p.id === myId());
    if (!player) return;
    const clean = String(text || '').trim().slice(0, 240);
    if (!clean) return;
    const message = {
      type: 'user',
      nickname: player.nickname,
      color: player.color,
      text: clean,
      ts: Date.now(),
    };
    room.addChat(message);
    io.to(room.code).emit('chatMessage', message);
    roomManager.scheduleSave();
  });

  socket.on('startGame', () => {
    const room = currentRoom();
    if (!room || !room.isLeader(myId())) return;
    if (room.game && room.game.state === 'playing') return;
    room.game = new BombPartyGame(room, (event, payload) => {
      io.to(room.code).emit(event, payload);
      if (event === 'gameOver') {
        room.game = null;
        broadcastRoom(room);
        const who = payload.winnerNickname ? `🏆 ${payload.winnerNickname} gana la partida` : '💣 Partida terminada';
        systemMessage(room, who);
      }
    });
    broadcastRoom(room);
    io.to(room.code).emit('gameStarted', { practice: room.game.practiceMode });
    systemMessage(room, '💣 ¡Empieza la partida!');
    room.game.start();
  });

  // Resincronización: un cliente que se perdió eventos puede pedir el estado.
  socket.on('requestGameState', () => {
    const room = currentRoom();
    if (room && room.game && room.game.state === 'playing' && room.game.currentPlayer) {
      socket.emit('turnStart', {
        playerId: room.game.currentPlayer.id,
        syllable: room.game.syllable,
        gameState: room.game.snapshot(),
      });
    }
  });

  socket.on('submitWord', ({ word } = {}) => {
    const room = currentRoom();
    if (room && room.game) room.game.submitWord(myId(), String(word || ''));
  });

  socket.on('typing', ({ text } = {}) => {
    const room = currentRoom();
    if (room && room.game) room.game.typing(myId(), String(text || ''));
  });
});

console.log('Cargando diccionario base de español...');
console.time('Diccionario listo');
const stats = getBaseDictionary().stats();
console.timeEnd('Diccionario listo');
console.log(`Palabras: ${stats.wordCount} | Alfabeto bonus: ${stats.bonusAlphabet}`);

const restored = roomManager.load();
if (restored > 0) console.log(`Salas restauradas desde disco: ${restored}`);

// Guarda el estado al cerrar para no perder el último segundo de cambios.
let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  roomManager.saveNow();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, () => {
  console.log(`bombIA escuchando en http://localhost:${PORT}`);
});
