'use strict';

const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const { getBaseDictionary, createCustomDictionary } = require('./dictionary');
const { RoomManager } = require('./roomManager');
const { BombPartyGame } = require('./game');

const PORT = process.env.PORT || 3000;

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const roomManager = new RoomManager();

app.use(express.static(path.join(__dirname, '..', 'public')));

// Subida de diccionario personalizado: el cliente manda el contenido del .txt
// como texto plano. mode=merge extiende el diccionario base; mode=standalone
// lo sustituye (para otros idiomas).
app.post('/api/dictionary', express.text({ limit: '30mb', type: '*/*' }), (req, res) => {
  const room = roomManager.get(req.query.room);
  if (!room) return res.status(404).json({ error: 'Sala no encontrada' });
  if (!room.isLeader(req.headers['x-socket-id'])) {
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
  if (mode === 'standalone' && parsedWords < 50) {
    return res.status(400).json({
      error: `Solo se reconocieron ${parsedWords} palabras válidas; se necesitan al menos 50 para poder generar sílabas jugables`,
    });
  }
  room.dictionary = dictionary;
  io.to(room.code).emit('roomUpdate', room.publicState());
  res.json({ ok: true, parsedWords, stats: dictionary.stats() });
});

function broadcastRoom(room) {
  io.to(room.code).emit('roomUpdate', room.publicState());
}

io.on('connection', (socket) => {
  const currentRoom = () => roomManager.get(socket.data.roomCode);

  const joinRoomSocket = (room, nickname, ack) => {
    const { player, error } = room.addPlayer(socket.id, nickname);
    if (error) {
      if (typeof ack === 'function') ack({ error });
      return;
    }
    roomManager.cancelDelete(room);
    socket.data.roomCode = room.code;
    socket.join(room.code);
    if (typeof ack === 'function') {
      ack({ ok: true, code: room.code, nickname: player.nickname });
    }
    broadcastRoom(room);
    // Si hay partida en curso, el recién llegado entra como espectador.
    if (room.game && room.game.state === 'playing') {
      socket.emit('turnStart', {
        playerId: room.game.currentPlayer.id,
        syllable: room.game.syllable,
        gameState: room.game.snapshot(),
      });
    }
  };

  socket.on('createRoom', ({ nickname } = {}, ack) => {
    const room = roomManager.createRoom();
    joinRoomSocket(room, nickname, ack);
  });

  socket.on('joinRoom', ({ code, nickname } = {}, ack) => {
    const room = roomManager.get(code);
    if (!room) {
      if (typeof ack === 'function') ack({ error: 'No existe ninguna sala con ese código' });
      return;
    }
    joinRoomSocket(room, nickname, ack);
  });

  const leaveCurrentRoom = () => {
    const room = currentRoom();
    if (!room) return;
    if (room.game) room.game.removePlayer(socket.id);
    room.removePlayer(socket.id);
    socket.leave(room.code);
    socket.data.roomCode = null;
    broadcastRoom(room);
    roomManager.scheduleDeleteIfEmpty(room);
  };

  socket.on('leaveRoom', leaveCurrentRoom);
  socket.on('disconnect', leaveCurrentRoom);

  socket.on('updateSettings', (patch = {}) => {
    const room = currentRoom();
    if (!room || !room.isLeader(socket.id)) return;
    if (room.game && room.game.state === 'playing') return;
    room.updateSettings(patch);
    broadcastRoom(room);
  });

  socket.on('resetDictionary', () => {
    const room = currentRoom();
    if (!room || !room.isLeader(socket.id)) return;
    if (room.game && room.game.state === 'playing') return;
    room.dictionary = getBaseDictionary();
    broadcastRoom(room);
  });

  socket.on('startGame', () => {
    const room = currentRoom();
    if (!room || !room.isLeader(socket.id)) return;
    if (room.game && room.game.state === 'playing') return;
    room.game = new BombPartyGame(room, (event, payload) => {
      io.to(room.code).emit(event, payload);
      if (event === 'gameOver') {
        room.game = null;
        broadcastRoom(room);
      }
    });
    broadcastRoom(room);
    io.to(room.code).emit('gameStarted', { practice: room.game.practiceMode });
    room.game.start();
  });

  // Resincronización: un cliente que se perdió eventos (pestaña en segundo
  // plano, microcorte) puede pedir el estado actual de la partida.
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
    if (room && room.game) room.game.submitWord(socket.id, String(word || ''));
  });

  socket.on('typing', ({ text } = {}) => {
    const room = currentRoom();
    if (room && room.game) room.game.typing(socket.id, String(text || ''));
  });
});

console.log('Cargando diccionario base de español...');
console.time('Diccionario listo');
const stats = getBaseDictionary().stats();
console.timeEnd('Diccionario listo');
console.log(`Palabras: ${stats.wordCount} | Alfabeto bonus: ${stats.bonusAlphabet}`);

server.listen(PORT, () => {
  console.log(`bombIA escuchando en http://localhost:${PORT}`);
});
