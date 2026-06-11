'use strict';

const socket = io();
const $ = (sel) => document.querySelector(sel);

// Identidad estable del navegador: sobrevive a refrescos y reinicios del
// servidor, y permite reclamar el sitio en la sala al reconectar.
function getClientId() {
  let id = localStorage.getItem('bombia-client-id');
  if (!id) {
    id = (crypto.randomUUID && crypto.randomUUID()) ||
      `c-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    localStorage.setItem('bombia-client-id', id);
  }
  return id;
}

const state = {
  clientId: getClientId(),
  nickname: localStorage.getItem('bombia-nick') || '',
  room: null,          // último roomUpdate del servidor
  game: null,          // último snapshot de partida
  syllable: null,
  currentPlayerId: null,
  inGameView: false,   // true mientras se muestra la arena
};

function show(el) { el.classList.remove('hidden'); }
function hide(el) { el.classList.add('hidden'); }

// ===== Botón de sonido =====
const muteBtn = $('#mute-btn');
function refreshMuteBtn() {
  const muted = window.Sounds && window.Sounds.isMuted();
  muteBtn.textContent = muted ? '🔇' : '🔊';
  muteBtn.classList.toggle('muted', !!muted);
}
muteBtn.addEventListener('click', () => {
  if (window.Sounds) window.Sounds.toggleMute();
  refreshMuteBtn();
});
refreshMuteBtn();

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
  return state.room && state.room.leaderId === state.clientId;
}

function isMe(playerId) {
  return playerId === state.clientId;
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
    if (!p.connected) li.classList.add('offline');
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.style.background = p.color;
    avatar.textContent = p.nickname[0].toUpperCase();
    const name = document.createElement('span');
    name.textContent = p.nickname + (isMe(p.id) ? ' (tú)' : '') + (p.connected ? '' : ' (desconectado)');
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
  const stillInRoom = room.players.some((p) => isMe(p.id));
  if (!stillInRoom) return;
  renderRoom();

  // Resincronización si nos perdimos eventos de la partida:
  if (room.inGame && !state.inGameView) {
    socket.emit('requestGameState'); // hay partida y no la estamos viendo
  } else if (!room.inGame && state.inGameView && state.game && state.game.state === 'playing') {
    exitGameView(); // creemos que se juega pero la partida ya terminó
  }
});

// Reconexión automática: al (re)conectar, si estábamos en una sala intentamos
// volver a entrar con el mismo clientId para recuperar el sitio (autoRejoin
// está definido en lobby.js).
socket.on('connect', () => {
  if (window.autoRejoin) window.autoRejoin();
});

socket.on('disconnect', () => {
  // El servidor cayó o se perdió la red; socket.io reintentará reconectar y
  // el handler 'connect' nos devolverá a la sala automáticamente.
  const banner = $('#reconnect-banner');
  if (banner) show(banner);
});

socket.io.on('reconnect', () => {
  const banner = $('#reconnect-banner');
  if (banner) hide(banner);
});
