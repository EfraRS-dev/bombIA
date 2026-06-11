'use strict';

const socket = io();
const $ = (sel) => document.querySelector(sel);

const state = {
  nickname: localStorage.getItem('bombia-nick') || '',
  room: null,          // último roomUpdate del servidor
  game: null,          // último snapshot de partida
  syllable: null,
  currentPlayerId: null,
  inGameView: false,   // true mientras se muestra la arena
};

function show(el) { el.classList.remove('hidden'); }
function hide(el) { el.classList.add('hidden'); }

function switchView(name) {
  if (name === 'lobby') {
    show($('#view-lobby'));
    hide($('#view-room'));
  } else {
    hide($('#view-lobby'));
    show($('#view-room'));
  }
}

function isLeader() {
  return state.room && state.room.leaderId === socket.id;
}

function playerColor(playerId) {
  const p = state.room && state.room.players.find((x) => x.id === playerId);
  return p ? p.color : '#666';
}

function playerNickname(playerId) {
  if (state.game) {
    const gp = state.game.players.find((x) => x.id === playerId);
    if (gp) return gp.nickname;
  }
  const p = state.room && state.room.players.find((x) => x.id === playerId);
  return p ? p.nickname : '???';
}

// ===== Render del lobby de la sala =====
function renderRoom() {
  const room = state.room;
  if (!room) return;

  $('#room-code').textContent = room.code;
  $('#dict-chip').textContent =
    `📖 ${room.dictionary.label} · ${room.dictionary.wordCount.toLocaleString('es')} palabras`;

  // Lista de jugadores
  $('#player-count').textContent = `(${room.players.length}/${room.maxPlayers})`;
  const list = $('#player-list');
  list.innerHTML = '';
  for (const p of room.players) {
    const li = document.createElement('li');
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.style.background = p.color;
    avatar.textContent = p.nickname[0].toUpperCase();
    const name = document.createElement('span');
    name.textContent = p.nickname + (p.id === socket.id ? ' (tú)' : '');
    li.appendChild(avatar);
    li.appendChild(name);
    if (p.isLeader) {
      const crown = document.createElement('span');
      crown.textContent = '👑';
      crown.title = 'Líder de la sala';
      li.appendChild(crown);
    }
    list.appendChild(li);
  }

  // Ajustes: editables solo por el líder
  const leader = isLeader();
  for (const input of document.querySelectorAll('[data-setting]')) {
    const key = input.dataset.setting;
    if (document.activeElement !== input) input.value = room.settings[key];
    input.disabled = !leader || room.inGame;
  }
  $('#dict-info').textContent =
    `Activo: ${room.dictionary.label} (${room.dictionary.wordCount.toLocaleString('es')} palabras)`;

  if (leader) {
    show($('#dict-upload'));
    show($('#start-btn'));
    hide($('#waiting-leader'));
  } else {
    hide($('#dict-upload'));
    hide($('#start-btn'));
    show($('#waiting-leader'));
  }
}

socket.on('roomUpdate', (room) => {
  state.room = room;
  const stillInRoom = room.players.some((p) => p.id === socket.id);
  if (!stillInRoom) return;
  renderRoom();

  // Resincronización si nos perdimos eventos de la partida:
  if (room.inGame && !state.inGameView) {
    socket.emit('requestGameState'); // hay partida y no la estamos viendo
  } else if (!room.inGame && state.inGameView && state.game && state.game.state === 'playing') {
    exitGameView(); // creemos que se juega pero la partida ya terminó
  }
});

socket.on('disconnect', () => {
  state.room = null;
  state.game = null;
  state.inGameView = false;
  hide($('#game-area'));
  show($('#room-lobby'));
  hide($('#gameover-overlay'));
  switchView('lobby');
  const err = $('#lobby-error');
  err.textContent = 'Se perdió la conexión con el servidor. Vuelve a entrar.';
  show(err);
});
