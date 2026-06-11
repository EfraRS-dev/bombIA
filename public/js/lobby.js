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
    return;
  }
  hide($('#lobby-error'));
  state.nickname = res.nickname;
  state.inGameView = false;
  hide($('#game-area'));
  show($('#room-lobby'));
  switchView('room');
}

$('#create-room-btn').addEventListener('click', () => {
  socket.emit('createRoom', { nickname: getNickname() }, handleJoinAck);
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
  socket.emit('joinRoom', { code, nickname: getNickname() }, handleJoinAck);
}

// ===== Cabecera de la sala =====
$('#leave-btn').addEventListener('click', () => {
  socket.emit('leaveRoom');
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
      headers: { 'Content-Type': 'text/plain', 'X-Socket-Id': socket.id },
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
