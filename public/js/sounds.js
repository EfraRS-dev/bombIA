'use strict';

// Efectos de sonido generados con la Web Audio API: sin archivos externos.
// Se puede silenciar desde la cabecera; la preferencia se guarda en el navegador.
(function () {
  let ctx = null;
  let muted = localStorage.getItem('bombia-muted') === '1';

  function ensureCtx() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) ctx = new AC();
    }
    if (ctx && ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  // Un tono simple con envolvente de volumen.
  function tone({ freq = 440, type = 'sine', start = 0, dur = 0.15, gain = 0.2, slideTo = null }) {
    const ac = ensureCtx();
    if (!ac) return;
    const t0 = ac.currentTime + start;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(ac.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  // Ráfaga de ruido para la explosión.
  function noiseBurst({ dur = 0.4, gain = 0.35 }) {
    const ac = ensureCtx();
    if (!ac) return;
    const t0 = ac.currentTime;
    const buffer = ac.createBuffer(1, ac.sampleRate * dur, ac.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / data.length); // decae
    }
    const src = ac.createBufferSource();
    src.buffer = buffer;
    const g = ac.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    const filter = ac.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(900, t0);
    src.connect(filter).connect(g).connect(ac.destination);
    src.start(t0);
    src.stop(t0 + dur);
  }

  const effects = {
    accepted() { tone({ freq: 660, type: 'triangle', dur: 0.12, gain: 0.18 }); },
    rejected() { tone({ freq: 180, type: 'sawtooth', dur: 0.22, gain: 0.16, slideTo: 110 }); },
    turn() { tone({ freq: 880, type: 'sine', dur: 0.1, gain: 0.18 }); tone({ freq: 1320, type: 'sine', start: 0.09, dur: 0.1, gain: 0.14 }); },
    explosion() { noiseBurst({ dur: 0.45, gain: 0.4 }); tone({ freq: 120, type: 'square', dur: 0.3, gain: 0.18, slideTo: 50 }); },
    life() { [523, 659, 784, 1047].forEach((f, i) => tone({ freq: f, type: 'triangle', start: i * 0.08, dur: 0.12, gain: 0.16 })); },
    win() { [523, 659, 784, 1047, 1319].forEach((f, i) => tone({ freq: f, type: 'sine', start: i * 0.11, dur: 0.18, gain: 0.2 })); },
    gameover() { [392, 330, 262].forEach((f, i) => tone({ freq: f, type: 'sine', start: i * 0.16, dur: 0.22, gain: 0.18 })); },
    chat() { tone({ freq: 520, type: 'sine', dur: 0.07, gain: 0.1 }); },
  };

  window.Sounds = {
    play(name) {
      if (muted) return;
      const fn = effects[name];
      if (fn) { try { fn(); } catch { /* audio no disponible */ } }
    },
    isMuted() { return muted; },
    toggleMute() {
      muted = !muted;
      localStorage.setItem('bombia-muted', muted ? '1' : '0');
      if (!muted) ensureCtx();
      return muted;
    },
  };
})();
