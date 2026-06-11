'use strict';

// Umbral: número mínimo de palabras del diccionario que deben contener la
// sílaba para que pueda salir en el juego.
const DIFFICULTY_THRESHOLDS = {
  easy: 500,
  medium: 100,
  hard: 1,
};

const WORD_PATTERN = /^[\p{L}'-]{2,30}$/u;

// Normaliza una palabra: minúsculas y sin diacríticos en vocales (á→a, ü→u),
// preservando la ñ como letra propia. Devuelve null si no es una palabra
// válida (solo letras Unicode, guiones y apóstrofes, de 2 a 30 caracteres).
function normalizeWord(raw) {
  if (typeof raw !== 'string') return null;
  const lowered = raw.trim().toLocaleLowerCase();
  if (!lowered) return null;
  const stripped = lowered
    .normalize('NFD')
    .replace(/ñ/g, '\x01') // protege la ñ (n + tilde combinante)
    .replace(/[̀-ͯ]/g, '')
    .replace(/\x01/g, 'ñ');
  if (!WORD_PATTERN.test(stripped)) return null;
  return stripped;
}

class Dictionary {
  constructor(words, label = 'custom') {
    this.label = label;
    this.words = words instanceof Set ? words : new Set(words);
    this.syllableCounts = this._buildSyllableIndex();
    this._syllablePools = new Map(); // dificultad -> array de sílabas
    this.bonusAlphabet = this._buildBonusAlphabet();
  }

  // Letras que cuentan para la vida bonus: las que aparecen en al menos el 1%
  // de las palabras. Así en español quedan fuera k/w y en otros idiomas el
  // alfabeto se adapta solo al diccionario subido.
  _buildBonusAlphabet() {
    const letterCounts = new Map();
    for (const word of this.words) {
      for (const ch of new Set(word)) {
        if (ch === '-' || ch === "'") continue;
        letterCounts.set(ch, (letterCounts.get(ch) || 0) + 1);
      }
    }
    const minCount = Math.max(1, Math.floor(this.words.size * 0.01));
    const letters = [];
    for (const [ch, count] of letterCounts) {
      if (count >= minCount) letters.push(ch);
    }
    return letters.sort((a, b) => a.localeCompare(b, 'es'));
  }

  _buildSyllableIndex() {
    const counts = new Map();
    const seen = new Set();
    for (const word of this.words) {
      seen.clear();
      for (const len of [2, 3]) {
        for (let i = 0; i + len <= word.length; i++) {
          const sub = word.slice(i, i + len);
          if (sub.includes('-') || sub.includes("'")) continue;
          seen.add(sub);
        }
      }
      for (const sub of seen) {
        counts.set(sub, (counts.get(sub) || 0) + 1);
      }
    }
    return counts;
  }

  // Umbral efectivo: con diccionarios pequeños se reduce para que siempre
  // haya sílabas jugables (al menos el 5% de las palabras, mínimo 1).
  _effectiveThreshold(difficulty) {
    const base = DIFFICULTY_THRESHOLDS[difficulty] || DIFFICULTY_THRESHOLDS.medium;
    const scaled = Math.max(1, Math.floor(this.words.size * 0.05));
    return Math.min(base, scaled);
  }

  _pool(difficulty) {
    if (!this._syllablePools.has(difficulty)) {
      const threshold = this._effectiveThreshold(difficulty);
      const pool = [];
      for (const [syllable, count] of this.syllableCounts) {
        if (count >= threshold) pool.push(syllable);
      }
      this._syllablePools.set(difficulty, pool);
    }
    return this._syllablePools.get(difficulty);
  }

  randomSyllable(difficulty) {
    const pool = this._pool(difficulty);
    if (pool.length === 0) return null;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  has(normalizedWord) {
    return this.words.has(normalizedWord);
  }

  stats() {
    return {
      label: this.label,
      wordCount: this.words.size,
      bonusAlphabet: this.bonusAlphabet.join(''),
      syllables: {
        easy: this._pool('easy').length,
        medium: this._pool('medium').length,
        hard: this._pool('hard').length,
      },
    };
  }
}

let baseDictionary = null;

// Diccionario base en español (~636k palabras). Se carga y se indexa una sola
// vez al arrancar el servidor; todas las salas comparten la instancia.
function getBaseDictionary() {
  if (!baseDictionary) {
    const rawWords = require('an-array-of-spanish-words');
    const normalized = new Set();
    for (const raw of rawWords) {
      const word = normalizeWord(raw);
      if (word) normalized.add(word);
    }
    baseDictionary = new Dictionary(normalized, 'español');
  }
  return baseDictionary;
}

// Crea un diccionario a partir del texto de un .txt (una palabra por línea).
// mode 'merge': se fusiona con el diccionario base (extiende las palabras).
// mode 'standalone': se usa solo, para cualquier idioma.
function createCustomDictionary(text, mode, label = 'personalizado') {
  const words = mode === 'merge' ? new Set(getBaseDictionary().words) : new Set();
  let parsed = 0;
  for (const line of text.split(/\r?\n/)) {
    const word = normalizeWord(line);
    if (word) {
      words.add(word);
      parsed++;
    }
  }
  const fullLabel = mode === 'merge' ? `español + ${label}` : label;
  return { dictionary: new Dictionary(words, fullLabel), parsedWords: parsed };
}

module.exports = {
  normalizeWord,
  Dictionary,
  getBaseDictionary,
  createCustomDictionary,
  DIFFICULTY_THRESHOLDS,
};

// Prueba rápida por consola: node server/dictionary.js
if (require.main === module) {
  console.time('carga diccionario base');
  const dict = getBaseDictionary();
  console.timeEnd('carga diccionario base');
  console.log('stats:', JSON.stringify(dict.stats(), null, 2));
  for (const diff of ['easy', 'medium', 'hard']) {
    const samples = Array.from({ length: 8 }, () => dict.randomSyllable(diff));
    console.log(`sílabas ${diff}:`, samples.join(', '));
  }
  const checks = ['balón', 'balon', 'niño', 'NIÑO', 'xyzzy', 'a', 'casa'];
  for (const w of checks) {
    const n = normalizeWord(w);
    console.log(`"${w}" -> "${n}" en diccionario: ${n ? dict.has(n) : false}`);
  }
  const custom = createCustomDictionary('hello\nworld\nbomb\nparty\n', 'standalone', 'inglés-mini');
  console.log('custom standalone:', JSON.stringify(custom.dictionary.stats()), 'parsed:', custom.parsedWords);
  const merged = createCustomDictionary('supercalifragilistico\n', 'merge', 'extra');
  console.log('custom merge tiene "casa":', merged.dictionary.has('casa'), '| tiene "supercalifragilistico":', merged.dictionary.has('supercalifragilistico'));
}
