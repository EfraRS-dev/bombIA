'use strict';

const wordInput = $('#word-input');

// ===== Entrada y salida de la vista de juego =====
function enterGameView() {
  state.inGameView = true;
  hide($('#room-lobby'));
  show($('#game-area'));
  hide($('#gameover-overlay'));
  hide($('#reject-reason'));
  $('#game-log').innerHTML = '';
  $('#last-word').textContent = '';
}

function exitGameView() {
  state.inGameView = false;
  state.game = null;
  hide($('#game-area'));
  hide($('#gameover-overlay'));
  show($('#room-lobby'));
  renderRoom();
}

// ===== Render de la arena =====
function renderArena() {
  if (!state.game) return;
  const arena = $('#arena');
  arena.querySelectorAll('.seat').forEach((el) => el.remove());

  const players = state.game.players;
  const rect = arena.getBoundingClientRect();
  const cx = rect.width / 2;
  const cy = rect.height / 2;
  const rx = Math.max(110, cx - 85);
  const ry = Math.max(90, cy - 75);

  players.forEach((p, i) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / players.length;
    const seat = document.createElement('div');
    seat.className = 'seat';
    seat.dataset.playerId = p.id;
    if (p.id === state.currentPlayerId) seat.classList.add('current');
    if (p.eliminated) seat.classList.add('eliminated');
    seat.style.left = `${cx + rx * Math.cos(angle)}px`;
    seat.style.top = `${cy + ry * Math.sin(angle)}px`;

    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    avatar.style.background = playerColor(p.id);
    avatar.textContent = p.nickname[0].toUpperCase();

    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = p.nickname + (isMe(p.id) ? ' (tú)' : '');

    const hearts = document.createElement('div');
    hearts.className = 'hearts';
    hearts.textContent = p.eliminated ? '☠️' : '♥'.repeat(p.lives);

    const bonus = document.createElement('div');
    bonus.className = 'bonus';
    const total = state.game.bonusAlphabet.length;
    bonus.innerHTML = '';
    const collected = document.createElement('b');
    collected.textContent = p.bonusLetters.length;
    bonus.appendChild(collected);
    bonus.appendChild(document.createTextNode(`/${total} letras`));
    bonus.title = p.bonusLetters ? `Letras: ${p.bonusLetters}` : '';

    const speech = document.createElement('div');
    speech.className = 'speech';

    seat.append(avatar, name, hearts, bonus, speech);
    arena.appendChild(seat);
  });

  $('#syllable').textContent = state.syllable || '';
}

function seatOf(playerId) {
  return document.querySelector(`.seat[data-player-id="${playerId}"]`);
}

function updateSeatLives(playerId) {
  const gp = state.game && state.game.players.find((p) => p.id === playerId);
  const seat = seatOf(playerId);
  if (!gp || !seat) return;
  seat.querySelector('.hearts').textContent = gp.eliminated ? '☠️' : '♥'.repeat(Math.max(0, gp.lives));
  if (gp.eliminated) seat.classList.add('eliminated');
}

let wasMyTurn = false;
function updateInput() {
  const myTurn = isMe(state.currentPlayerId) && state.game && state.game.state === 'playing';
  wordInput.disabled = !myTurn;
  wordInput.classList.toggle('my-turn', myTurn);
  if (myTurn) {
    if (!wasMyTurn && window.Sounds) window.Sounds.play('turn'); // empieza tu turno
    wordInput.value = '';
    wordInput.placeholder = `Palabra con «${(state.syllable || '').toUpperCase()}»`;
    wordInput.focus();
  } else {
    wordInput.placeholder = state.game && state.game.players.some((p) => isMe(p.id))
      ? 'Espera tu turno…'
      : 'Estás de espectador hasta la próxima partida';
  }
  wasMyTurn = myTurn;
  hide($('#reject-reason'));
}

function addLog(text, cls) {
  const log = $('#game-log');
  const line = document.createElement('div');
  if (cls) line.className = cls;
  line.textContent = text;
  log.prepend(line);
  while (log.children.length > 30) log.lastChild.remove();
}

// ===== Eventos del servidor =====
socket.on('gameStarted', ({ practice }) => {
  enterGameView();
  addLog(practice ? 'Partida de práctica (1 jugador)' : '¡Empieza la partida!');
});

socket.on('turnStart', ({ playerId, syllable, gameState }) => {
  if (!state.inGameView) enterGameView(); // espectador que llega a mitad de partida
  state.game = gameState;
  state.currentPlayerId = playerId;
  state.syllable = syllable;
  renderArena();
  updateInput();
});

socket.on('typing', ({ playerId, text }) => {
  const seat = seatOf(playerId);
  if (!seat) return;
  const speech = seat.querySelector('.speech');
  speech.className = 'speech';
  speech.textContent = text;
});

socket.on('wordAccepted', ({ playerId, word }) => {
  const last = $('#last-word');
  last.innerHTML = '';
  const ok = document.createElement('span');
  ok.className = 'ok';
  ok.textContent = `${playerNickname(playerId)}: ${word} ✓`;
  last.appendChild(ok);
  addLog(`${playerNickname(playerId)} ✓ ${word}`, 'ok');
  if (window.Sounds) window.Sounds.play('accepted');
});

socket.on('wordRejected', ({ playerId, word, reason }) => {
  const seat = seatOf(playerId);
  if (seat) {
    seat.classList.remove('shake');
    void seat.offsetWidth; // reinicia la animación
    seat.classList.add('shake');
    const speech = seat.querySelector('.speech');
    speech.className = 'speech rejected';
    speech.textContent = word;
  }
  if (isMe(playerId)) {
    const reject = $('#reject-reason');
    reject.textContent = `✗ ${reason}`;
    show(reject);
    wordInput.select();
    if (window.Sounds) window.Sounds.play('rejected');
  }
  addLog(`${playerNickname(playerId)} ✗ ${word} (${reason})`, 'bad');
});

socket.on('bombExploded', ({ playerId, livesLeft }) => {
  const gp = state.game && state.game.players.find((p) => p.id === playerId);
  if (gp) gp.lives = livesLeft;
  const seat = seatOf(playerId);
  if (seat) {
    const boom = document.createElement('div');
    boom.className = 'boom';
    boom.textContent = '💥';
    seat.appendChild(boom);
  }
  updateSeatLives(playerId);
  const bomb = $('#bomb');
  bomb.classList.add('exploding');
  setTimeout(() => bomb.classList.remove('exploding'), 650);
  $('#syllable').textContent = '';
  addLog(`💥 ¡La bomba explotó con ${playerNickname(playerId)}!`, 'bad');
  if (window.Sounds) window.Sounds.play('explosion');
});

socket.on('lifeGained', ({ playerId, lives }) => {
  const gp = state.game && state.game.players.find((p) => p.id === playerId);
  if (gp) {
    gp.lives = lives;
    gp.bonusLetters = '';
  }
  updateSeatLives(playerId);
  addLog(`✨ ${playerNickname(playerId)} completó el alfabeto y gana una vida`, 'ok');
  if (window.Sounds) window.Sounds.play('life');
});

socket.on('playerEliminated', ({ playerId }) => {
  const gp = state.game && state.game.players.find((p) => p.id === playerId);
  if (gp) gp.eliminated = true;
  updateSeatLives(playerId);
  addLog(`☠️ ${playerNickname(playerId)} queda eliminado`);
});

socket.on('gameOver', ({ winnerId, winnerNickname, gameState }) => {
  state.game = gameState;
  state.currentPlayerId = null;
  wordInput.disabled = true;
  wordInput.classList.remove('my-turn');
  $('#winner-emoji').textContent = winnerId ? '🏆' : '💣';
  $('#winner-text').textContent = winnerId
    ? `¡${winnerNickname} gana la partida!`
    : 'Fin de la partida';
  show($('#gameover-overlay'));
  if (window.Sounds) window.Sounds.play(isMe(winnerId) ? 'win' : 'gameover');
});

$('#back-lobby-btn').addEventListener('click', exitGameView);

// ===== Entrada de palabras =====
wordInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !wordInput.disabled) {
    const word = wordInput.value.trim();
    if (word) socket.emit('submitWord', { word });
  }
});

let typingTimer = null;
let lastTypingSent = 0;
wordInput.addEventListener('input', () => {
  const send = () => {
    lastTypingSent = Date.now();
    socket.emit('typing', { text: wordInput.value });
  };
  if (Date.now() - lastTypingSent > 100) {
    send();
  } else {
    clearTimeout(typingTimer);
    typingTimer = setTimeout(send, 110);
  }
});

window.addEventListener('resize', () => {
  if (state.inGameView) renderArena();
});
