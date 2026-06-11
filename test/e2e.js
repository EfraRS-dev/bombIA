'use strict';

// Prueba end-to-end headless contra un servidor ya levantado (pnpm start).
// Cubre: salas y límite de 10, diccionarios personalizados, reconexión con
// clientId, chat y una partida completa hasta que haya ganador.
// Uso: node test/e2e.js

const crypto = require('crypto');
const { io } = require('socket.io-client');
const { getBaseDictionary } = require('../server/dictionary');

const URL = process.env.BOMBIA_URL || 'http://localhost:3000';

// Cada conexión lleva un clientId estable, como hace el navegador.
function connect(clientId = crypto.randomUUID()) {
  return new Promise((resolve, reject) => {
    const socket = io(URL, { transports: ['websocket'] });
    socket.clientId = clientId;
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

function emitAck(socket, event, payload) {
  return new Promise((resolve) => socket.emit(event, { ...payload, clientId: socket.clientId }, resolve));
}

function waitFor(socket, event, predicate = () => true, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timeout esperando "${event}"`));
    }, timeoutMs);
    const handler = (payload) => {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    };
    socket.on(event, handler);
  });
}

function assert(cond, message) {
  if (!cond) throw new Error(`FALLO: ${message}`);
  console.log(`  ✓ ${message}`);
}

async function main() {
  console.log('Cargando diccionario local para elegir palabras válidas...');
  const dict = getBaseDictionary();
  const used = new Set();
  const findWord = (syllable) => {
    for (const w of dict.words) {
      if (!used.has(w) && w.includes(syllable)) return w;
    }
    return null;
  };

  console.log('\n[1] Salas: crear, unirse y límite de jugadores');
  const ana = await connect();
  const beto = await connect();
  let carla = await connect();

  // Rastrea siempre el último estado de la sala visto por Ana.
  let lastRoom = null;
  ana.on('roomUpdate', (r) => { lastRoom = r; });

  const created = await emitAck(ana, 'createRoom', { nickname: 'Ana' });
  assert(created.ok && /^[A-Z]{4}$/.test(created.code), `sala creada con código ${created.code}`);
  const code = created.code;

  const joinB = await emitAck(beto, 'joinRoom', { code, nickname: 'Beto' });
  assert(joinB.ok, 'Beto se une a la sala');
  const badJoin = await emitAck(carla, 'joinRoom', { code: 'XXXX', nickname: 'Carla' });
  assert(badJoin.error, `código inexistente rechazado: "${badJoin.error}"`);
  const joinC = await emitAck(carla, 'joinRoom', { code, nickname: 'Carla' });
  assert(joinC.ok, 'Carla se une a la sala');

  // Llenar hasta 10 y comprobar que el undécimo es rechazado.
  const extras = [];
  for (let i = 0; i < 7; i++) {
    const s = await connect();
    const res = await emitAck(s, 'joinRoom', { code, nickname: `Extra${i}` });
    assert(res.ok, `Extra${i} entra (${4 + i}/10)`);
    extras.push(s);
  }
  const eleventh = await connect();
  const fullRes = await emitAck(eleventh, 'joinRoom', { code, nickname: 'Tarde' });
  assert(fullRes.error && fullRes.error.includes('llena'), `jugador 11 rechazado: "${fullRes.error}"`);
  eleventh.disconnect();
  // Al desconectarse quedan como fantasmas en gracia: la cuenta de CONECTADOS baja a 3.
  const update = waitFor(ana, 'roomUpdate', (r) => r.players.filter((p) => p.connected).length === 3, 10000);
  extras.forEach((s) => s.disconnect());
  await update;
  assert(true, 'los 7 extras se desconectan y quedan 3 jugadores conectados');

  console.log('\n[2] Diccionario personalizado');
  // Solo letras: la normalización descarta palabras con dígitos.
  const fakeWords = Array.from({ length: 80 }, (_, i) =>
    `inventada${String.fromCharCode(97 + Math.floor(i / 26))}${String.fromCharCode(97 + (i % 26))}`
  ).join('\n');
  const upBeto = await fetch(`${URL}/api/dictionary?room=${code}&mode=standalone&name=test`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', 'X-Client-Id': beto.clientId },
    body: fakeWords,
  });
  assert(upBeto.status === 403, 'subida rechazada si no eres el líder (403)');

  const upStandalone = await fetch(`${URL}/api/dictionary?room=${code}&mode=standalone&name=inventado`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', 'X-Client-Id': ana.clientId },
    body: fakeWords,
  });
  const dataStandalone = await upStandalone.json();
  assert(upStandalone.ok && dataStandalone.parsedWords === 80, 'diccionario independiente de 80 palabras aceptado');
  assert(dataStandalone.stats.wordCount === 80, 'el diccionario activo tiene exactamente 80 palabras');

  const tooSmall = await fetch(`${URL}/api/dictionary?room=${code}&mode=standalone&name=mini`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', 'X-Client-Id': ana.clientId },
    body: 'uno\ndos\ntres',
  });
  assert(tooSmall.status === 400, 'diccionario independiente con <50 palabras rechazado (400)');

  const upMerge = await fetch(`${URL}/api/dictionary?room=${code}&mode=merge&name=extra`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', 'X-Client-Id': ana.clientId },
    body: 'palabrarisima\n',
  });
  const dataMerge = await upMerge.json();
  assert(upMerge.ok && dataMerge.stats.wordCount > 600000, 'modo fusión: base español + palabras nuevas');

  const restored = waitFor(ana, 'roomUpdate', (r) => r.dictionary.label === 'español', 10000);
  ana.emit('resetDictionary');
  await restored;
  assert(true, 'diccionario restaurado al español');

  console.log('\n[3] Chat');
  const chatSeen = waitFor(beto, 'chatMessage', (m) => m.type === 'user' && m.text === 'hola a todos', 10000);
  ana.emit('chat', { text: 'hola a todos' });
  const chatMsg = await chatSeen;
  assert(chatMsg.nickname === 'Ana', `Beto recibe el mensaje de chat de Ana: "${chatMsg.text}"`);

  console.log('\n[4] Reconexión con clientId (recupera el sitio)');
  const carlaColor = lastRoom.players.find((p) => p.nickname === 'Carla').color;
  const carlaId = carla.clientId;
  carla.disconnect();
  await waitFor(ana, 'roomUpdate', (r) => {
    const c = r.players.find((p) => p.id === carlaId);
    return c && !c.connected;
  }, 10000);
  assert(true, 'Carla aparece como desconectada tras cerrar');
  carla = await connect(carlaId); // mismo clientId
  const rejoin = await emitAck(carla, 'joinRoom', { code, nickname: 'Carla' });
  assert(rejoin.ok, 'Carla reconecta con el mismo clientId');
  const afterRejoin = await waitFor(ana, 'roomUpdate', (r) => {
    const c = r.players.find((p) => p.id === carlaId);
    return c && c.connected;
  }, 10000);
  const carlaAfter = afterRejoin.players.find((p) => p.id === carlaId);
  assert(afterRejoin.players.filter((p) => p.id === carlaId).length === 1, 'no se duplica: sigue habiendo una sola Carla');
  assert(carlaAfter.color === carlaColor, 'Carla conserva su color al reconectar');

  console.log('\n[5] Partida completa');
  ana.emit('updateSettings', { startingLives: 1, minTurnSeconds: 3, difficulty: 'easy' });
  await waitFor(ana, 'roomUpdate', (r) => r.settings.startingLives === 1, 10000);
  assert(true, 'ajustes aplicados (1 vida, turno mínimo 3 s)');

  // El juego identifica a los jugadores por clientId.
  const sockets = { [ana.clientId]: ana, [beto.clientId]: beto, [carla.clientId]: carla };
  const nickOf = (id) => ({ [ana.clientId]: 'Ana', [beto.clientId]: 'Beto', [carla.clientId]: 'Carla' }[id] || '???');
  const firstTurn = waitFor(ana, 'turnStart', () => true, 10000);
  ana.emit('startGame');
  let turn = await firstTurn;
  assert(turn.syllable && turn.gameState.players.length === 3, `partida iniciada con 3 jugadores, sílaba «${turn.syllable}»`);

  // Palabra inválida: el jugador en turno manda algo que no existe.
  let current = sockets[turn.playerId];
  const rejected = waitFor(current, 'wordRejected', () => true, 10000);
  current.emit('submitWord', { word: 'zzzzqqqj' });
  const rej = await rejected;
  assert(!!rej.reason, `palabra inválida rechazada: "${rej.reason}"`);

  // Tres turnos con palabras válidas del diccionario.
  for (let i = 0; i < 3; i++) {
    const word = findWord(turn.syllable);
    assert(word, `palabra encontrada para «${turn.syllable}»: ${word}`);
    used.add(word);
    current = sockets[turn.playerId];
    const accepted = waitFor(ana, 'wordAccepted', (p) => p.word === word, 10000);
    const nextTurn = waitFor(ana, 'turnStart', () => true, 10000);
    current.emit('submitWord', { word });
    await accepted;
    turn = await nextTurn;
  }
  assert(true, '3 palabras válidas aceptadas y la bomba pasó de mano');

  // Palabra repetida.
  const repeatWord = [...used][0];
  current = sockets[turn.playerId];
  const rejRepeat = waitFor(current, 'wordRejected', () => true, 10000);
  current.emit('submitWord', { word: repeatWord });
  const rep = await rejRepeat;
  assert(!!rep.reason, `palabra problemática rechazada: "${rep.reason}"`);

  // Nadie responde más: la bomba explota hasta que quede un ganador.
  console.log('  esperando explosiones (la bomba tarda 10-30 s en explotar)...');
  ana.on('bombExploded', (p) => console.log(`  💥 explotó con ${nickOf(p.playerId)} (vidas: ${p.livesLeft})`));
  const over = await waitFor(ana, 'gameOver', () => true, 180000);
  assert(['Ana', 'Beto', 'Carla'].includes(over.winnerNickname), `ganador: ${over.winnerNickname}`);
  const finalAlive = over.gameState.players.filter((p) => !p.eliminated);
  assert(finalAlive.length === 1, 'solo queda un jugador vivo al final');

  console.log('\n✅ TODAS LAS PRUEBAS PASARON');
  ana.disconnect();
  beto.disconnect();
  carla.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error('\n❌', err.message);
  process.exit(1);
});
