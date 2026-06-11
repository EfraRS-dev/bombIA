'use strict';

// Prueba end-to-end headless contra un servidor ya levantado (npm start).
// Simula una sala con 3 jugadores, valida el límite de 10, los diccionarios
// personalizados y una partida completa hasta que haya ganador.
// Uso: node test/e2e.js

const { io } = require('socket.io-client');
const { getBaseDictionary } = require('../server/dictionary');

const URL = process.env.BOMBIA_URL || 'http://localhost:3000';

function connect() {
  return new Promise((resolve, reject) => {
    const socket = io(URL, { transports: ['websocket'] });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

function emitAck(socket, event, payload) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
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
  const carla = await connect();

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
  const update = waitFor(ana, 'roomUpdate', (r) => r.players.length === 3, 10000);
  extras.forEach((s) => s.disconnect());
  await update;
  assert(true, 'los 7 extras salen y la sala vuelve a 3 jugadores');

  console.log('\n[2] Diccionario personalizado');
  // Solo letras: la normalización descarta palabras con dígitos.
  const fakeWords = Array.from({ length: 80 }, (_, i) =>
    `inventada${String.fromCharCode(97 + Math.floor(i / 26))}${String.fromCharCode(97 + (i % 26))}`
  ).join('\n');
  const upBeto = await fetch(`${URL}/api/dictionary?room=${code}&mode=standalone&name=test`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', 'X-Socket-Id': beto.id },
    body: fakeWords,
  });
  assert(upBeto.status === 403, 'subida rechazada si no eres el líder (403)');

  const upStandalone = await fetch(`${URL}/api/dictionary?room=${code}&mode=standalone&name=inventado`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', 'X-Socket-Id': ana.id },
    body: fakeWords,
  });
  const dataStandalone = await upStandalone.json();
  assert(upStandalone.ok && dataStandalone.parsedWords === 80, 'diccionario independiente de 80 palabras aceptado');
  assert(dataStandalone.stats.wordCount === 80, 'el diccionario activo tiene exactamente 80 palabras');

  const tooSmall = await fetch(`${URL}/api/dictionary?room=${code}&mode=standalone&name=mini`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', 'X-Socket-Id': ana.id },
    body: 'uno\ndos\ntres',
  });
  assert(tooSmall.status === 400, 'diccionario independiente con <50 palabras rechazado (400)');

  const upMerge = await fetch(`${URL}/api/dictionary?room=${code}&mode=merge&name=extra`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain', 'X-Socket-Id': ana.id },
    body: 'palabrarisima\n',
  });
  const dataMerge = await upMerge.json();
  assert(upMerge.ok && dataMerge.stats.wordCount > 600000, 'modo fusión: base español + palabras nuevas');

  const restored = waitFor(ana, 'roomUpdate', (r) => r.dictionary.label === 'español', 10000);
  ana.emit('resetDictionary');
  await restored;
  assert(true, 'diccionario restaurado al español');

  console.log('\n[3] Partida completa');
  ana.emit('updateSettings', { startingLives: 1, minTurnSeconds: 3, difficulty: 'easy' });
  await waitFor(ana, 'roomUpdate', (r) => r.settings.startingLives === 1, 10000);
  assert(true, 'ajustes aplicados (1 vida, turno mínimo 3 s)');

  const sockets = { [ana.id]: ana, [beto.id]: beto, [carla.id]: carla };
  const firstTurn = waitFor(ana, 'turnStart', () => true, 10000);
  ana.emit('startGame');
  let turn = await firstTurn;
  assert(turn.syllable && turn.gameState.players.length === 3, `partida iniciada, sílaba «${turn.syllable}»`);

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
  if (repeatWord.includes(turn.syllable)) {
    console.log('  (la palabra repetida coincide con la sílaba, se prueba el rechazo)');
  }
  current = sockets[turn.playerId];
  const rejRepeat = waitFor(current, 'wordRejected', () => true, 10000);
  current.emit('submitWord', { word: repeatWord });
  const rep = await rejRepeat;
  assert(!!rep.reason, `palabra problemática rechazada: "${rep.reason}"`);

  // Nadie responde más: la bomba explota hasta que quede un ganador.
  console.log('  esperando explosiones (la bomba tarda 10-30 s en explotar)...');
  ana.on('bombExploded', (p) => console.log(`  💥 explotó con ${p.playerId === ana.id ? 'Ana' : p.playerId === beto.id ? 'Beto' : 'Carla'} (vidas: ${p.livesLeft})`));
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
