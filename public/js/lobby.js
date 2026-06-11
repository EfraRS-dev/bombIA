'use strict';

// ===== Entrada: crear sala / unirse =====
const nicknameInput = $('#nickname-input');
nicknameInput.value = state.nickname;

function getNickname() {
  const nick = nicknameInput.value.trim() || 'Jugador';
  state.nickname = nick;
  localStorage.setItem('bombia-nick', nick);
  return nick;
}

function showLobbyError(message) {
  const err = $('#lobby-error');
  err.textContent = message;
  show(err);
}

function handleJoinAck(res) {
  if (!res || res.error) {
    showLobbyError(res ? res.error : 'Error desconocido');
    localStorage.removeItem('bombia-room');
    return;
  }
  hide($('#lobby-error'));
  state.nickname = res.nickname;
  state.inGameView = false;
  localStorage.setItem('bombia-room', res.code);
  hide($('#game-area'));
  show($('#room-lobby'));
  switchView('room');
  renderChat(res.chat || []);
}

$('#create-room-btn').addEventListener('click', () => {
  socket.emit('createRoom', { clientId: state.clientId, nickname: getNickname() }, handleJoinAck);
});

$('#join-room-btn').addEventListener('click', joinRoom);
$('#join-code-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') joinRoom();
});

function joinRoom() {
  const code = $('#join-code-input').value.trim().toUpperCase();
  if (code.length !== 4) {
    showLobbyError('El código tiene 4 letras');
    return;
  }
  socket.emit('joinRoom', { code, clientId: state.clientId, nickname: getNickname() }, handleJoinAck);
}

// Reconexión: si guardamos una sala, volvemos a entrar al (re)conectar.
window.autoRejoin = function autoRejoin() {
  const code = localStorage.getItem('bombia-room');
  if (!code) return;
  const nickname = state.nickname || nicknameInput.value.trim() || 'Jugador';
  socket.emit('joinRoom', { code, clientId: state.clientId, nickname }, (res) => {
    if (res && res.ok) {
      handleJoinAck(res);
    } else {
      localStorage.removeItem('bombia-room'); // la sala ya no existe
    }
  });
};
// Intento inicial al cargar la página (por si recargamos dentro de una sala).
if (localStorage.getItem('bombia-room') && socket.connected) window.autoRejoin();

// ===== Cabecera de la sala =====
$('#leave-btn').addEventListener('click', () => {
  socket.emit('leaveRoom');
  localStorage.removeItem('bombia-room');
  state.room = null;
  state.game = null;
  state.inGameView = false;
  hide($('#gameover-overlay'));
  switchView('lobby');
});

$('#copy-code-btn').addEventListener('click', async () => {
  if (!state.room) return;
  try {
    await navigator.clipboard.writeText(state.room.code);
    $('.copy-ico').textContent = '✓';
    setTimeout(() => { $('.copy-ico').textContent = '⧉'; }, 1200);
  } catch {
    // El portapapeles puede no estar disponible sin HTTPS; el código sigue visible.
  }
});

// ===== Ajustes (solo líder) =====
for (const input of document.querySelectorAll('[data-setting]')) {
  input.addEventListener('change', () => {
    socket.emit('updateSettings', { [input.dataset.setting]: input.value });
  });
}

// ===== Diccionario personalizado =====
function setDictStatus(message, ok) {
  const status = $('#dict-status');
  status.textContent = message;
  status.className = ok ? 'ok' : 'error';
  show(status);
}

$('#dict-upload-btn').addEventListener('click', async () => {
  const file = $('#dict-file').files[0];
  if (!file) {
    setDictStatus('Selecciona primero un archivo .txt', false);
    return;
  }
  if (file.size > 30 * 1024 * 1024) {
    setDictStatus('El archivo supera el límite de 30 MB', false);
    return;
  }
  const mode = $('#dict-mode').value;
  const name = file.name.replace(/\.txt$/i, '').slice(0, 30) || 'personalizado';
  setDictStatus('Subiendo y procesando…', true);
  try {
    const text = await file.text();
    const params = new URLSearchParams({ room: state.room.code, mode, name });
    const res = await fetch(`/api/dictionary?${params}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', 'X-Client-Id': state.clientId },
      body: text,
    });
    const data = await res.json();
    if (!res.ok) {
      setDictStatus(data.error || 'Error al subir el diccionario', false);
      return;
    }
    setDictStatus(
      `✓ ${data.parsedWords.toLocaleString('es')} palabras cargadas. ` +
      `Diccionario activo: ${data.stats.wordCount.toLocaleString('es')} palabras en total.`,
      true
    );
  } catch (err) {
    setDictStatus('No se pudo subir el archivo: ' + err.message, false);
  }
});

$('#dict-reset-btn').addEventListener('click', () => {
  socket.emit('resetDictionary');
  $('#dict-file').value = '';
  setDictStatus('Diccionario restaurado al español de fábrica', true);
});

// ===== Empezar partida =====
$('#start-btn').addEventListener('click', () => {
  socket.emit('startGame');
});

// ===== Chat =====
const chatInput = $('#chat-input');
const chatMessages = $('#chat-messages');

function appendChatMessage(msg) {
  const div = document.createElement('div');
  div.className = 'chat-msg ' + (msg.type === 'system' ? 'system' : 'user');
  if (msg.type === 'system') {
    div.textContent = msg.text;
  } else {
    const who = document.createElement('span');
    who.className = 'chat-nick';
    who.style.color = msg.color || 'var(--accent)';
    who.textContent = msg.nickname + ': ';
    const body = document.createElement('span');
    body.textContent = msg.text;
    div.appendChild(who);
    div.appendChild(body);
  }
  chatMessages.appendChild(div);
  while (chatMessages.children.length > 80) chatMessages.firstChild.remove();
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function renderChat(history) {
  chatMessages.innerHTML = '';
  for (const msg of history) appendChatMessage(msg);
}

function sendChat() {
  const text = chatInput.value.trim();
  if (!text) return;
  socket.emit('chat', { text });
  chatInput.value = '';
}

$('#chat-send-btn').addEventListener('click', sendChat);
chatInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); sendChat(); }
});

socket.on('chatMessage', (msg) => {
  appendChatMessage(msg);
  if (msg.type === 'user' && msg.nickname !== state.nickname && window.Sounds) {
    window.Sounds.play('chat');
  }
});
