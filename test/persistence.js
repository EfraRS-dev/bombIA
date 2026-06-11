'use strict';

// Prueba de persistencia en dos fases (entre ellas se reinicia el servidor):
//   node test/persistence.js setup    -> crea una sala con diccionario propio
//   (reiniciar el servidor)
//   node test/persistence.js verify <CODE> -> comprueba que la sala sobrevive
// Guarda/lee el código en test/.persist-code para encadenar las fases.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { io } = require('socket.io-client');

const URL = process.env.BOMBIA_URL || 'http://localhost:3000';
const CODE_FILE = path.join(__dirname, '.persist-code');

function connect(clientId) {
  return new Promise((resolve, reject) => {
    const s = io(URL, { transports: ['websocket'] });
    s.clientId = clientId;
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}
const emitAck = (s, ev, p) => new Promise((r) => s.emit(ev, { ...p, clientId: s.clientId }, r));
const assert = (c, m) => { if (!c) throw new Error(`FALLO: ${m}`); console.log(`  ✓ ${m}`); };

async function setup() {
  const clientId = crypto.randomUUID();
  const s = await connect(clientId);
  const res = await emitAck(s, 'createRoom', { nickname: 'Anfitrión' });
  const code = res.code;
  const words = Array.from({ length: 60 }, (_, i) =>
    `idioma${String.fromCharCode(97 + Math.floor(i / 26))}${String.fromCharCode(97 + (i % 26))}`
  ).join('\n');
  const up = await fetch(`${URL}/api/dictionary?room=${code}&mode=standalone&name=miidioma`, {
    method: 'POST', headers: { 'Content-Type': 'text/plain', 'X-Client-Id': clientId }, body: words,
  });
  assert(up.ok, 'sala creada y diccionario personalizado «miidioma» subido');
  s.emit('chat', { text: 'mensaje que debe persistir' });
  await new Promise((r) => setTimeout(r, 1200)); // deja que el guardado debounced escriba
  fs.writeFileSync(CODE_FILE, code);
  console.log(`\n  Sala ${code} preparada. Reinicia el servidor y ejecuta:`);
  console.log(`  node test/persistence.js verify`);
  s.disconnect();
  process.exit(0);
}

async function verify() {
  const code = fs.readFileSync(CODE_FILE, 'utf8').trim();
  const s = await connect(crypto.randomUUID());
  const res = await emitAck(s, 'joinRoom', { code, nickname: 'Visitante' });
  assert(res.ok, `la sala ${code} sigue existiendo tras reiniciar el servidor`);
  assert(res.chat.some((m) => m.text === 'mensaje que debe persistir'), 'el historial de chat se conservó');
  const room = await new Promise((resolve) => s.once('roomUpdate', resolve));
  assert(room.dictionary.label === 'miidioma', `el diccionario personalizado se conservó: «${room.dictionary.label}» (${room.dictionary.wordCount} palabras)`);
  console.log('\n✅ PERSISTENCIA OK');
  s.disconnect();
  process.exit(0);
}

(process.argv[2] === 'verify' ? verify() : setup()).catch((e) => {
  console.error('\n❌', e.message);
  process.exit(1);
});
