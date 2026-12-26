// Biblioteca de sonidos sintetizados, organizada en bancos de 12 pads.
// Cada sonido: { name, len (s), mode, vol, rev, key (depende del tono), loop/wrap, post, gen(d, sr, ch, k) }

const DSP = (() => {
  const white = () => Math.random() * 2 - 1;
  const coef = (fc, sr) => 1 - Math.exp(-2 * Math.PI * Math.min(Math.max(fc, 1), sr * 0.45) / sr);
  const hz = m => 440 * Math.pow(2, (m - 69) / 12);
  const env = (t, a, decay, hold) => (a > 0 ? Math.min(1, t / a) : 1) * (t < hold ? 1 : Math.exp(-(t - hold) * decay));
  const span = (d, sr, start, dur) => {
    const s0 = Math.max(0, Math.floor(start * sr));
    return [s0, Math.max(0, Math.min(d.length - s0, Math.floor(dur * sr)))];
  };
  const autoDur = (a, hold, decay) => a + hold + 8 / Math.max(decay, 0.05);

  // Tabla de seno (más rápida que Math.sin por muestra)
  const TS = 4096, SIN = new Float32Array(TS + 1);
  for (let i = 0; i <= TS; i++) SIN[i] = Math.sin(2 * Math.PI * i / TS);
  const sinT = p => { const x = p * TS, i = x | 0; return SIN[i] + (SIN[i + 1] - SIN[i]) * (x - i); }; // p en [0,1)

  // Oscilador con glide de tono (f -> f2), vibrato y modulación de fase
  function osc(d, sr, o) {
    const { f, f2 = f, glide = 0, type = 'sine', amp = 1, a = 0.002, decay = 5, hold = 0, start = 0,
      vib = 0, vibRate = 5, pm = 0, pmRatio = 1 } = o;
    const [s0, n] = span(d, sr, start, o.dur ?? autoDur(a, hold, decay));
    const q = Math.exp(-decay / sr), gq = glide ? Math.exp(-glide / sr) : 1, holdN = hold * sr, aN = a * sr;
    const tail = Math.min(400, n);
    let ph = 0, mph = 0, e = 1, g = 1, vph = 0;
    for (let j = 0; j < n; j++) {
      let fr = f;
      if (glide) { fr = f2 + (f - f2) * g; g *= gq; }
      if (vib) { vph += vibRate / sr; fr *= 1 + vib * sinT(vph - Math.floor(vph)); }
      ph += fr / sr; ph -= Math.floor(ph);
      let p = ph;
      if (pm) { mph += fr * pmRatio / sr; mph -= Math.floor(mph); p += pm * sinT(mph) / (2 * Math.PI); p -= Math.floor(p); }
      const v = type === 'sine' ? sinT(p) : type === 'tri' ? 4 * Math.abs(p - 0.5) - 1
        : type === 'saw' ? 2 * p - 1 : (p < 0.5 ? 1 : -1);
      if (j >= holdN) e *= q;
      let amt = amp * e;
      if (j < aN) amt *= j / aN;
      if (j > n - tail) amt *= (n - j) / tail;
      d[s0 + j] += v * amt;
    }
  }

  // Ruido filtrado (pasa-bajos con barrido opcional y pasa-altos)
  function noise(d, sr, o) {
    const { amp = 1, lp = 20000, lpEnd = null, hp = 0, a = 0.001, decay = 10, hold = 0, start = 0, brown = false } = o;
    const [s0, n] = span(d, sr, start, o.dur ?? autoDur(a, hold, decay));
    let l = 0, h = 0, b = 0, c = coef(lp, sr);
    const ch = hp ? coef(hp, sr) : 0;
    for (let j = 0; j < n; j++) {
      const t = j / sr; let w = white();
      if (brown) { b = (b + 0.02 * w) / 1.02; w = b * 3.5; }
      if (lpEnd !== null && (j & 63) === 0) c = coef(lp + (lpEnd - lp) * (j / n), sr);
      l += c * (w - l); let v = l;
      if (hp) { h += ch * (v - h); v -= h; }
      d[s0 + j] += v * amp * env(t, a, decay, hold) * Math.min(1, (n - j) / 400);
    }
  }

  // Cuerda pulsada (Karplus-Strong): guitarra, arpa, plucks
  function pluck(d, sr, { f, amp = 1, start = 0, dur = 3, damp = 0.996, bright = 0.4 }) {
    const N = Math.max(2, Math.round(sr / f)), buf = new Float32Array(N);
    let l = 0; for (let i = 0; i < N; i++) { l += (bright * 0.8 + 0.1) * (white() - l); buf[i] = l * 3; }
    const [s0, n] = span(d, sr, start, dur); let idx = 0;
    for (let j = 0; j < n; j++) {
      const nx = (idx + 1) % N, v = buf[idx];
      buf[idx] = damp * (v * bright * 0.5 + (v + buf[nx]) * 0.5 * (1 - bright * 0.5));
      d[s0 + j] += v * amp * Math.min(1, j / 30); idx = nx;
    }
  }

  const BELL = [[1, 1, 1], [2.76, 0.5, 1.6], [5.4, 0.3, 2.5], [8.93, 0.15, 3.5]];
  function bell(d, sr, { f, amp = 1, start = 0, decay = 1, parts = BELL, a = 0.001, maxDur = 8 }) {
    for (const [r, pa, dm] of parts) if (f * r < sr * 0.45) osc(d, sr, { f: f * r, amp: amp * pa, decay: decay * dm, start, a, dur: Math.min(maxDur, 7 / (decay * dm)) });
  }

  function piano(d, sr, { f, amp = 1, start = 0, decay = 0.8 }) {
    for (let h = 1; h <= 9; h++) {
      const fh = f * h * Math.sqrt(1 + 0.0004 * h * h);
      if (fh > sr * 0.45) break;
      const dc = decay * (1 + 0.45 * h);
      osc(d, sr, { f: fh, amp: amp * 0.6 / Math.pow(h, 1.3) * (h === 2 ? 1.3 : 1), decay: dc, start, a: 0.002, dur: Math.min(6, 7 / dc) });
    }
    noise(d, sr, { amp: amp * 0.06, lp: 2500, decay: 90, start });
  }

  // Platillos: "metal" (cuadradas inarmónicas) + ruido, filtrados hacia agudos
  function metal(d, sr, { decay = 5, noiseAmt = 1, hpf = 7000, start = 0, amp = 1, dur }) {
    const fs = [205.3, 304.4, 369.6, 522.7, 540, 800].map(f => f * 1.7);
    const [s0, n] = span(d, sr, start, dur ?? 8 / decay);
    const c = coef(hpf, sr); let x1 = 0, x2 = 0;
    for (let j = 0; j < n; j++) {
      const t = j / sr;
      let m = 0; for (const f of fs) m += Math.sin(2 * Math.PI * f * t) > 0 ? 1 : -1;
      const x = m / 6 * 0.7 + white() * noiseAmt;
      x1 += c * (x - x1); const h1 = x - x1;
      x2 += c * (h1 - x2);
      d[s0 + j] += (h1 - x2) * amp * Math.exp(-t * decay) * Math.min(1, j / 10);
    }
  }

  // Filtros sobre el buffer completo
  function lpf(d, sr, fc) { const c = coef(fc, sr); let l = 0; for (let i = 0; i < d.length; i++) { l += c * (d[i] - l); d[i] = l; } }
  function hpf(d, sr, fc) { const c = coef(fc, sr); let l = 0; for (let i = 0; i < d.length; i++) { l += c * (d[i] - l); d[i] -= l; } }
  function drive(d, k) { for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i] * k); }
  // Banco de formantes (voz "aah", "cuac")
  function formant(d, sr, bands) {
    const src = Float32Array.from(d); d.fill(0);
    for (const [fc, q, g] of bands) {
      const f = 2 * Math.sin(Math.PI * fc / sr); let low = 0, band = 0;
      for (let i = 0; i < d.length; i++) { low += f * band; const high = src[i] - low - q * band; band += f * high; d[i] += band * g; }
    }
  }
  const shape = (d, sr, fn) => { for (let i = 0; i < d.length; i++) d[i] *= fn(i / sr); };

  return { white, coef, hz, osc, noise, pluck, bell, piano, metal, lpf, hpf, drive, formant, shape, BELL };
})();

const BANKS = [
  { id: 'acoustic', name: 'Acústica', tab: 'drums', colors: ['#f87171', '#34d399', '#60a5fa', '#f472b6'] },
  { id: 'electro', name: 'Electrónica', tab: 'drums', colors: ['#a78bfa', '#22d3ee', '#f472b6', '#facc15'] },
  { id: 'perc', name: 'Percusión', tab: 'drums', colors: ['#fb923c', '#facc15', '#34d399', '#e5e7eb'] },
  { id: 'cine', name: 'Cinemático', tab: 'drums', colors: ['#60a5fa', '#a78bfa', '#f87171', '#e5e7eb'] },
  { id: 'fun', name: 'Chistosos', tab: 'drums', colors: ['#facc15', '#f472b6', '#22d3ee', '#fb923c'] },
  { id: 'worship', name: 'Worship', tab: 'amb', colors: ['#a78bfa', '#f472b6', '#60a5fa', '#facc15'] },
  { id: 'nature', name: 'Naturaleza', tab: 'amb', colors: ['#60a5fa', '#34d399', '#fb923c', '#22d3ee'] },
  { id: 'mine', name: 'Mis pads', tab: 'amb', colors: ['#e5e7eb', '#e5e7eb', '#e5e7eb', '#e5e7eb'] },
];

const SOUNDS = {};
const BANK_SOUNDS = {};
function def(bank, id, name, opts, gen) {
  SOUNDS[id] = { id, bank, name, mode: 'oneshot', vol: 0.85, rev: 0.15, ...opts, gen };
  (BANK_SOUNDS[bank] = BANK_SOUNDS[bank] || []).push(id);
}

(() => {
  const { white, coef, hz, osc, noise, pluck, bell, piano, metal, lpf, hpf, drive, formant, shape } = DSP;
  const MAJ = [0, 2, 4, 5, 7, 9, 11];

  // ======================= BATERÍA ACÚSTICA =======================
  const kick = (d, sr, start = 0, amp = 1) => {
    osc(d, sr, { f: 160, f2: 48, glide: 28, decay: 6.5, amp: 1.3 * amp, start, a: 0.0005 });
    noise(d, sr, { amp: 0.5 * amp, lp: 3500, decay: 250, start });
  };
  const snare = (d, sr, start = 0, amp = 1) => {
    osc(d, sr, { f: 185, decay: 22, amp: 0.7 * amp, start }); osc(d, sr, { f: 330, decay: 26, amp: 0.4 * amp, start });
    noise(d, sr, { amp: 1.2 * amp, lp: 9000, hp: 1200, decay: 13, start });
  };
  const tom = (d, sr, f0, start = 0, amp = 1) => {
    osc(d, sr, { f: f0 * 1.6, f2: f0, glide: 18, decay: 5, amp, start });
    osc(d, sr, { f: f0 * 2.4, f2: f0 * 1.5, glide: 18, decay: 9, amp: 0.2 * amp, start });
    noise(d, sr, { amp: 0.4 * amp, lp: 2500, decay: 40, start });
  };
  def('acoustic', 'kick', 'Bombo', { len: 0.7, vol: 1, rev: 0.05 }, (d, sr) => { kick(d, sr); drive(d, 1.4); });
  def('acoustic', 'snare', 'Caja', { len: 0.5, rev: 0.2 }, (d, sr) => snare(d, sr));
  def('acoustic', 'rim', 'Aro (rimshot)', { len: 0.3, rev: 0.2 }, (d, sr) => {
    osc(d, sr, { f: 1700, decay: 60, amp: 0.6 }); osc(d, sr, { f: 460, decay: 40, amp: 0.6 });
    noise(d, sr, { amp: 0.5, hp: 2000, decay: 50 });
  });
  def('acoustic', 'hhc', 'Hi-hat', { len: 0.18, vol: 0.5, rev: 0.05, choke: 'hho' }, (d, sr) => metal(d, sr, { decay: 42 }));
  def('acoustic', 'hho', 'Hi-hat abierto', { len: 1, vol: 0.45, rev: 0.1 }, (d, sr) => metal(d, sr, { decay: 4.5 }));
  def('acoustic', 'tambourine', 'Pandereta', { len: 0.5, vol: 0.6 }, (d, sr) => {
    const jingles = [5200, 6900, 7700, 9100, 10400].map(f => f * (0.98 + Math.random() * 0.04));
    let lp = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / sr, w = white(); lp += coef(6000, sr) * (w - lp);
      const sh = Math.exp(-t * 9) * (1 + 0.6 * Math.exp(-Math.pow((t - 0.05) * 60, 2)));
      let ring = 0; for (const f of jingles) ring += Math.sin(2 * Math.PI * f * t);
      d[i] = ((w - lp) * 0.9 + ring * 0.07) * sh * Math.min(1, i / 15);
    }
  });
  def('acoustic', 'crash', 'Platillo', { len: 3.2, vol: 0.55, rev: 0.2 }, (d, sr) => metal(d, sr, { decay: 1.3, noiseAmt: 0.75, hpf: 4200 }));
  def('acoustic', 'ride', 'Ride', { len: 2.6, vol: 0.5 }, (d, sr) => {
    metal(d, sr, { decay: 2.2, noiseAmt: 0.5, hpf: 5000 });
    osc(d, sr, { f: 2650, decay: 2.2, amp: 0.25 }); osc(d, sr, { f: 4120, decay: 2.2, amp: 0.18 });
  });
  def('acoustic', 'splash', 'Splash', { len: 1.3, vol: 0.5, rev: 0.2 }, (d, sr) => metal(d, sr, { decay: 3.5, noiseAmt: 0.9, hpf: 6000 }));
  def('acoustic', 'tom1', 'Tom 1', { len: 1, rev: 0.2 }, (d, sr) => tom(d, sr, 210));
  def('acoustic', 'tom2', 'Tom 2', { len: 1, rev: 0.2 }, (d, sr) => tom(d, sr, 150));
  def('acoustic', 'tom3', 'Tom de piso', { len: 1.1, rev: 0.2, vol: 0.9 }, (d, sr) => tom(d, sr, 98));

  // ======================= ELECTRÓNICA =======================
  def('electro', 'kick808', 'Bombo 808', { len: 2, vol: 1, rev: 0.05 }, (d, sr) => {
    osc(d, sr, { f: 120, f2: 47, glide: 15, decay: 1.8, amp: 1.2, a: 0.0005 }); noise(d, sr, { amp: 0.3, lp: 4000, decay: 300 }); drive(d, 1.5);
  });
  def('electro', 'kickHouse', 'Bombo house', { len: 0.6, vol: 1, rev: 0.05 }, (d, sr) => {
    osc(d, sr, { f: 190, f2: 55, glide: 35, decay: 9, amp: 1.3, a: 0.0005 }); noise(d, sr, { amp: 0.6, lp: 5000, decay: 200 }); drive(d, 2);
  });
  def('electro', 'snareTrap', 'Caja trap', { len: 0.45, rev: 0.25 }, (d, sr) => {
    noise(d, sr, { amp: 1, lp: 9000, hp: 1800, decay: 18 }); osc(d, sr, { f: 240, f2: 180, glide: 40, decay: 25, amp: 0.6 });
  });
  def('electro', 'clap808', 'Clap', { len: 0.7, rev: 0.35 }, (d, sr) => {
    for (const s of [0, 0.011, 0.023]) noise(d, sr, { amp: 1, lp: 2600, hp: 700, decay: 180, start: s, dur: 0.011 });
    noise(d, sr, { amp: 1, lp: 2600, hp: 700, decay: 11, start: 0.023 });
  });
  def('electro', 'snap', 'Chasquido', { len: 0.25, rev: 0.3 }, (d, sr) => {
    noise(d, sr, { amp: 1, lp: 7000, hp: 2500, decay: 60, a: 0.0005 }); osc(d, sr, { f: 1800, decay: 80, amp: 0.3 });
  });
  def('electro', 'hh808c', 'Hat 808', { len: 0.15, vol: 0.5, rev: 0.05, choke: 'hh808o' }, (d, sr) => metal(d, sr, { decay: 50, hpf: 8000, noiseAmt: 0.6 }));
  def('electro', 'hh808o', 'Hat 808 abierto', { len: 0.8, vol: 0.45, rev: 0.1 }, (d, sr) => metal(d, sr, { decay: 6, hpf: 8000, noiseAmt: 0.6 }));
  def('electro', 'hatRoll', 'Hat roll', { len: 1.4, vol: 0.5, rev: 0.1 }, (d, sr) => {
    let t = 0, iv = 0.12;
    for (let i = 0; i < 22; i++) { noise(d, sr, { amp: 0.3 + 0.7 * i / 22, hp: 7000, decay: 70, start: t }); t += iv; iv = Math.max(0.028, iv * 0.88); }
  });
  def('electro', 'cowbell808', 'Cencerro 808', { len: 0.6, vol: 0.6 }, (d, sr) => {
    osc(d, sr, { f: 540, type: 'square', decay: 12, amp: 0.5 }); osc(d, sr, { f: 800, type: 'square', decay: 12, amp: 0.5 });
    lpf(d, sr, 3000); hpf(d, sr, 400);
  });
  def('electro', 'tom808', 'Tom 808', { len: 1.2, rev: 0.2 }, (d, sr) => osc(d, sr, { f: 190, f2: 110, glide: 6, decay: 4 }));
  def('electro', 'zap', 'Zap', { len: 0.5, vol: 0.6, rev: 0.3 }, (d, sr) => {
    osc(d, sr, { f: 2000, f2: 100, glide: 25, decay: 8, type: 'square', amp: 0.5 }); lpf(d, sr, 6000);
  });
  def('electro', 'subDrop', 'Sub drop', { len: 3, vol: 1, rev: 0.1 }, (d, sr) => osc(d, sr, { f: 90, f2: 30, glide: 1.2, decay: 1.1 }));

  // ======================= PERCUSIÓN =======================
  def('perc', 'rainstick', 'Palo de lluvia', { len: 3.4, rev: 0.35 }, (d, sr) => {
    const T = d.length / sr;
    for (let t = 0; t < T;) {
      const dens = Math.pow(Math.sin(Math.PI * Math.min(1, t / T)), 0.8);
      t += 1 / (40 + 900 * dens) * (0.3 + Math.random() * 1.4);
      const at = Math.floor(t * sr), f = 2500 + Math.random() * 6500;
      const tau = (0.0008 + Math.random() * 0.002) * sr, amp = (0.15 + Math.random() * 0.85) * (0.2 + 0.8 * dens);
      for (let j = 0; j < tau * 5 && at + j < d.length; j++) d[at + j] += Math.sin(2 * Math.PI * f * j / sr) * amp * Math.exp(-j / tau);
    }
  });
  def('perc', 'shaker', 'Shaker', { len: 0.25, vol: 0.6 }, (d, sr) => noise(d, sr, { lp: 12000, hp: 4000, a: 0.03, decay: 25 }));
  def('perc', 'maracas', 'Maracas', { len: 0.25, vol: 0.6 }, (d, sr) => {
    noise(d, sr, { lp: 11000, hp: 3000, a: 0.004, decay: 40 }); noise(d, sr, { lp: 11000, hp: 3000, a: 0.004, decay: 40, start: 0.016, amp: 0.7 });
  });
  def('perc', 'cajonLow', 'Cajón grave', { len: 0.5, vol: 1 }, (d, sr) => {
    osc(d, sr, { f: 100, f2: 72, glide: 30, decay: 14 }); noise(d, sr, { amp: 0.5, lp: 900, decay: 30 });
  });
  def('perc', 'cajonHigh', 'Cajón agudo', { len: 0.4 }, (d, sr) => {
    noise(d, sr, { amp: 0.9, lp: 8000, hp: 1500, decay: 25 }); osc(d, sr, { f: 270, decay: 30, amp: 0.5 });
  });
  const conga = (d, sr, f) => {
    osc(d, sr, { f: f * 1.2, f2: f, glide: 40, decay: 11 }); osc(d, sr, { f: f * 1.65, decay: 25, amp: 0.2 });
    noise(d, sr, { amp: 0.3, lp: 3000, decay: 120 });
  };
  def('perc', 'congaHi', 'Conga alta', { len: 0.6 }, (d, sr) => conga(d, sr, 330));
  def('perc', 'congaLo', 'Conga baja', { len: 0.7 }, (d, sr) => conga(d, sr, 200));
  def('perc', 'bongo', 'Bongó', { len: 0.4 }, (d, sr) => { osc(d, sr, { f: 520, f2: 440, glide: 50, decay: 20 }); noise(d, sr, { amp: 0.3, lp: 4000, decay: 150 }); });
  def('perc', 'guiro', 'Güiro', { len: 0.5, vol: 0.6 }, (d, sr) => {
    let t = 0; for (let i = 0; i < 14; i++) { noise(d, sr, { amp: 0.6 + Math.random() * 0.4, lp: 6000, hp: 2500, decay: 200, start: t, dur: 0.015 }); t += 0.018 + i * 0.0012; }
  });
  def('perc', 'claves', 'Claves', { len: 0.3, vol: 0.7 }, (d, sr) => { osc(d, sr, { f: 2500, decay: 35, a: 0.0005 }); osc(d, sr, { f: 3670, decay: 45, amp: 0.3 }); });
  def('perc', 'woodblock', 'Bloque de madera', { len: 0.3, vol: 0.7 }, (d, sr) => { osc(d, sr, { f: 900, decay: 30, a: 0.0005 }); osc(d, sr, { f: 1450, decay: 40, amp: 0.4 }); });
  def('perc', 'triangle', 'Triángulo', { len: 3, vol: 0.5, rev: 0.25 }, (d, sr) => bell(d, sr, { f: 1800, decay: 0.7, parts: [[1, 1, 1], [2.9, 0.6, 1.2], [5.1, 0.4, 1.5], [7.3, 0.25, 2]] }));

  // ======================= CINEMÁTICO =======================
  def('cine', 'timpani', 'Timbal (tono)', { len: 4, key: true, vol: 1, rev: 0.35 }, (d, sr, ch, k) => {
    const f = hz(41 + k);
    osc(d, sr, { f: f * 1.02, f2: f, glide: 8, decay: 1.2 }); osc(d, sr, { f: f * 1.5, decay: 2, amp: 0.5 }); osc(d, sr, { f: f * 2, decay: 2.5, amp: 0.3 });
    noise(d, sr, { amp: 0.4, lp: 600, decay: 20 });
  });
  def('cine', 'gong', 'Gong', { len: 7, rev: 0.3 }, (d, sr) => {
    bell(d, sr, { f: 110, decay: 0.5, a: 0.04, parts: [[1, 1, 1], [1.48, 0.7, 1.2], [2.1, 0.5, 1.4], [2.67, 0.4, 1.6], [3.3, 0.3, 2], [4.1, 0.2, 2.4], [5.2, 0.15, 3]] });
    noise(d, sr, { amp: 0.2, lp: 3000, decay: 2, a: 0.02 });
  });
  def('cine', 'taiko', 'Taiko', { len: 2, vol: 1, rev: 0.4 }, (d, sr) => {
    osc(d, sr, { f: 110, f2: 60, glide: 20, decay: 4.5, amp: 1.2 }); noise(d, sr, { amp: 0.6, lp: 1500, decay: 25 }); drive(d, 1.3);
  });
  def('cine', 'impact', 'Impacto', { len: 4, vol: 1, rev: 0.6 }, (d, sr) => {
    osc(d, sr, { f: 98, f2: 38, glide: 6, decay: 1.6, a: 0.0007 }); noise(d, sr, { amp: 1.5, lp: 900, decay: 7 });
  });
  def('cine', 'swell', 'Riser', { len: 5, vol: 0.9, rev: 0.5 }, (d, sr) => {
    let lp = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / sr, rise = Math.min(1, t / 4.4), e = t < 4.4 ? Math.pow(rise, 3) : Math.exp(-(t - 4.4) * 9);
      lp += coef(200 + 9000 * rise * rise, sr) * (white() - lp); d[i] = lp * e;
    }
  });
  def('cine', 'revCymbal', 'Platillo reverso', { len: 2.5, vol: 0.7, rev: 0.3, post: 'reverse' }, (d, sr) => metal(d, sr, { decay: 1.8, noiseAmt: 0.8, hpf: 4000 }));
  def('cine', 'downlifter', 'Bajada', { len: 3, vol: 0.8, rev: 0.4 }, (d, sr) => {
    noise(d, sr, { amp: 1, lp: 9000, lpEnd: 200, decay: 0.8 }); osc(d, sr, { f: 600, f2: 60, glide: 1, decay: 1, amp: 0.3 });
  });
  def('cine', 'whoosh', 'Whoosh', { len: 1.3, vol: 0.8, rev: 0.3 }, (d, sr) => {
    let lp = 0; const T = 1.2;
    for (let i = 0; i < d.length; i++) {
      const t = i / sr, x = Math.min(1, t / T), e = Math.pow(Math.sin(Math.PI * x), 2);
      lp += coef(300 + 5000 * e, sr) * (white() - lp); d[i] = lp * e;
    }
  });
  def('cine', 'braam', 'Braam (tono)', { len: 4, key: true, vol: 0.9, rev: 0.4 }, (d, sr, ch, k) => {
    for (const m of [28, 35, 40]) for (const dt of [-0.006, 0, 0.007]) osc(d, sr, { f: hz(m + k) * (1 + dt), type: 'saw', a: 0.08, hold: 1.2, decay: 1.5, amp: 0.2, vib: 0.003 });
    lpf(d, sr, 900); drive(d, 2);
  });
  def('cine', 'heartbeat', 'Latido', { len: 2, mode: 'loop', wrap: 0.6, vol: 1, rev: 0.1 }, (d, sr) => {
    for (const [s, a] of [[0, 1], [0.3, 0.7], [1, 1], [1.3, 0.7]]) osc(d, sr, { f: 65, f2: 45, glide: 20, decay: 14, amp: a, start: s });
    lpf(d, sr, 300);
  });
  def('cine', 'tubular', 'Campana tubular', { len: 6, key: true, vol: 0.7, rev: 0.4 }, (d, sr, ch, k) => bell(d, sr, { f: hz(72 + k), decay: 0.5, parts: [[1, 1, 1], [2, 0.6, 1.3], [3, 0.4, 1.7], [4.2, 0.3, 2.2], [5.4, 0.2, 2.8]] }));
  def('cine', 'stringHit', 'Cuerdas golpe (tono)', { len: 3, key: true, vol: 0.8, rev: 0.4 }, (d, sr, ch, k) => {
    for (const m of [48, 55, 60, 64, 67]) for (const dt of [-0.004, 0.004]) osc(d, sr, { f: hz(m + k) * (1 + dt), type: 'saw', a: 0.01, decay: 1.3, amp: 0.12 });
    lpf(d, sr, 2500);
  });

  // ======================= CHISTOSOS =======================
  def('fun', 'airhorn', 'Corneta', { len: 1.8, vol: 0.7, rev: 0.15 }, (d, sr) => {
    for (const [s, h] of [[0, 0.12], [0.18, 0.12], [0.36, 0.9]])
      for (const f of [466, 587, 698]) osc(d, sr, { f: f * 0.92, f2: f, glide: 25, type: 'saw', a: 0.01, hold: h, decay: 25, amp: 0.3, start: s });
    drive(d, 1.8); lpf(d, sr, 4000);
  });
  def('fun', 'badumtss', 'Ba-dum-tss', { len: 2.6, rev: 0.2 }, (d, sr) => {
    tom(d, sr, 170, 0, 0.9); snare(d, sr, 0, 0.3);
    tom(d, sr, 120, 0.16, 0.9); kick(d, sr, 0.16, 0.8);
    metal(d, sr, { decay: 2.5, noiseAmt: 0.8, hpf: 5000, start: 0.42 }); snare(d, sr, 0.42, 0.5);
  });
  def('fun', 'redoble', 'Redoble', { len: 4.5, vol: 0.9, rev: 0.3 }, (d, sr) => {
    for (let t = 0, i = 0; t < 2.3; t += 0.04, i++) noise(d, sr, { amp: 0.15 + 0.85 * (t / 2.3), lp: 8000, hp: 1200, decay: 45, start: t + (i % 2) * 0.003 });
    kick(d, sr, 2.35); metal(d, sr, { decay: 1.3, noiseAmt: 0.75, hpf: 4200, start: 2.35 });
  });
  def('fun', 'applause', 'Aplausos', { len: 3.8, vol: 0.8, rev: 0.2 }, (d, sr) => {
    for (let i = 0; i < 650; i++) noise(d, sr, { amp: 0.2 + Math.random() * 0.8, lp: 2500, hp: 800, decay: 70, a: 0.0005, start: Math.random() * 3.3 });
    shape(d, sr, t => Math.min(1, t / 0.2) * Math.min(1, (3.8 - t) / 1));
  });
  def('fun', 'boing', 'Boing', { len: 1.4, rev: 0.1 }, (d, sr) => {
    osc(d, sr, { f: 90, f2: 330, glide: 4, decay: 2.5, vib: 0.25, vibRate: 16 }); osc(d, sr, { f: 180, f2: 660, glide: 4, decay: 3, amp: 0.3, type: 'tri', vib: 0.25, vibRate: 16 });
  });
  def('fun', 'duck', 'Cuac', { len: 0.8, vol: 0.8, rev: 0.1 }, (d, sr) => {
    for (const s of [0, 0.3]) osc(d, sr, { f: 420, f2: 330, glide: 12, type: 'square', a: 0.005, hold: 0.1, decay: 25, start: s });
    formant(d, sr, [[900, 0.25, 1], [1500, 0.3, 0.6]]);
  });
  def('fun', 'siren', 'Sirena', { len: 3.2, vol: 0.6, rev: 0.15 }, (d, sr) => {
    let ph = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / sr; ph += (850 + 350 * Math.sin(2 * Math.PI * 1.1 * t)) / sr;
      const p = ph - Math.floor(ph); d[i] = (2 * p - 1) * Math.min(1, t / 0.1) * (t < 2.6 ? 1 : Math.exp(-(t - 2.6) * 6));
    }
    lpf(d, sr, 3000); drive(d, 1.5);
  });
  def('fun', 'laser', 'Láser', { len: 0.5, vol: 0.6, rev: 0.3 }, (d, sr) => { osc(d, sr, { f: 2400, f2: 250, glide: 14, decay: 9, type: 'square', amp: 0.5 }); lpf(d, sr, 6000); });
  def('fun', 'slideUp', 'Silbato sube', { len: 1.2, vol: 0.6, rev: 0.2 }, (d, sr) => {
    osc(d, sr, { f: 300, f2: 1600, glide: 2.5, type: 'sine', a: 0.02, hold: 0.8, decay: 12, vib: 0.02, vibRate: 6 }); noise(d, sr, { amp: 0.05, hp: 2000, a: 0.02, hold: 0.8, decay: 12 });
  });
  def('fun', 'slideDown', 'Silbato baja', { len: 1.2, vol: 0.6, rev: 0.2 }, (d, sr) => {
    osc(d, sr, { f: 1600, f2: 300, glide: 2.5, type: 'sine', a: 0.02, hold: 0.8, decay: 12, vib: 0.02, vibRate: 6 }); noise(d, sr, { amp: 0.05, hp: 2000, a: 0.02, hold: 0.8, decay: 12 });
  });
  def('fun', 'coin', 'Moneda', { len: 0.9, vol: 0.5, rev: 0.15 }, (d, sr) => {
    osc(d, sr, { f: 1047, type: 'square', hold: 0.06, decay: 300, amp: 0.35 }); osc(d, sr, { f: 1568, type: 'square', start: 0.065, decay: 6, amp: 0.35 }); lpf(d, sr, 7000);
  });
  def('fun', 'sadTrombone', 'Trombón triste', { len: 3.2, vol: 0.7, rev: 0.2 }, (d, sr) => {
    [[62, 0, 0.35], [61, 0.45, 0.35], [60, 0.9, 0.35], [59, 1.35, 1.3]].forEach(([m, s, h], i) =>
      osc(d, sr, { f: hz(m), type: 'saw', a: 0.04, hold: h, decay: 10, start: s, vib: i === 3 ? 0.03 : 0.012, vibRate: i === 3 ? 6 : 5, amp: 0.5 }));
    lpf(d, sr, 1600);
  });

  // ======================= WORSHIP (todo en el tono del pad) =======================
  const chord = (d, sr, notes, k, amp = 0.5, strum = 0.012) => notes.forEach((m, i) => piano(d, sr, { f: hz(m + k), amp, start: i * strum }));
  def('worship', 'pianoI', 'Piano I', { len: 5, key: true, rev: 0.45 }, (d, sr, ch, k) => chord(d, sr, [48, 55, 60, 64, 67], k));
  def('worship', 'pianoIV', 'Piano IV', { len: 5, key: true, rev: 0.45 }, (d, sr, ch, k) => chord(d, sr, [53, 60, 65, 69, 72], k));
  def('worship', 'pianoV', 'Piano V', { len: 5, key: true, rev: 0.45 }, (d, sr, ch, k) => chord(d, sr, [55, 62, 67, 71, 74], k));
  def('worship', 'pianoVi', 'Piano vi', { len: 5, key: true, rev: 0.45 }, (d, sr, ch, k) => chord(d, sr, [57, 64, 69, 72, 76], k));
  def('worship', 'guitarSwell', 'Guitarra swell', { len: 6, key: true, vol: 0.8, rev: 0.7 }, (d, sr, ch, k) => {
    [48, 55, 60, 64, 67, 72].forEach((m, i) => pluck(d, sr, { f: hz(m + k), start: i * 0.03, dur: 6, damp: 0.9985, bright: 0.35, amp: 0.5 }));
    shape(d, sr, t => Math.pow(Math.min(1, t / 0.9), 2));
  });
  def('worship', 'harpGliss', 'Arpa glissando', { len: 4, key: true, vol: 0.8, rev: 0.5 }, (d, sr, ch, k) => {
    for (let i = 0; i < 15; i++) pluck(d, sr, { f: hz(55 + k + MAJ[i % 7] + 12 * Math.floor(i / 7)), start: i * 0.05, dur: 3.5, damp: 0.997, bright: 0.25, amp: 0.4 });
  });
  def('worship', 'arpLoop', 'Arpegio loop', { len: 3, key: true, mode: 'loop', wrap: 1.5, vol: 0.7, rev: 0.5 }, (d, sr, ch, k) => {
    const pat = [0, 7, 12, 16, 19, 16, 12, 7];
    for (let i = 0; i < 16; i++) pluck(d, sr, { f: hz(60 + k + pat[i % 8]), start: i * 0.1875, dur: 1.5, damp: 0.995, bright: 0.3, amp: 0.5 });
  });
  def('worship', 'glock', 'Glockenspiel', { len: 3, key: true, vol: 0.6, rev: 0.4 }, (d, sr, ch, k) => {
    [12, 7, 4, 0].forEach((s, i) => bell(d, sr, { f: hz(72 + k + s), decay: 1.5, start: i * 0.22, parts: [[1, 1, 1], [2.76, 0.3, 2], [5.4, 0.1, 3]] }));
  });
  def('worship', 'stringSwell', 'Cuerdas swell', { len: 5, key: true, vol: 0.8, rev: 0.5 }, (d, sr, ch, k) => {
    for (const m of [48, 55, 60, 64, 67]) for (const dt of [-0.004, 0, 0.004]) osc(d, sr, { f: hz(m + k) * (1 + dt), type: 'saw', a: 1.6, hold: 0.8, decay: 1.2, amp: 0.08, vib: 0.004 });
    lpf(d, sr, 1800);
  });
  def('worship', 'choir', 'Coro "Aah"', { len: 5, key: true, vol: 0.8, rev: 0.6 }, (d, sr, ch, k) => {
    for (const m of [48, 55, 60, 64]) for (const dt of [-0.005, 0, 0.005]) osc(d, sr, { f: hz(m + k) * (1 + dt), type: 'saw', a: 0.6, hold: 2, decay: 1, amp: 0.15, vib: 0.006, vibRate: 4.5 + Math.random() });
    formant(d, sr, [[700, 0.12, 1], [1150, 0.12, 0.6], [2800, 0.15, 0.25]]);
  });
  def('worship', 'shimmerHit', 'Shimmer', { len: 7, key: true, vol: 0.6, rev: 0.8 }, (d, sr, ch, k) => {
    [[72, 1], [79, 0.7], [84, 0.6], [88, 0.4], [91, 0.3]].forEach(([m, a]) => osc(d, sr, { f: hz(m + k), amp: a, a: 0.25, decay: 0.5, vib: 0.002 }));
  });
  def('worship', 'reversePiano', 'Piano reverso', { len: 3, key: true, vol: 0.8, rev: 0.5, post: 'reverse' }, (d, sr, ch, k) => chord(d, sr, [48, 55, 60, 64, 67], k, 0.5, 0));

  // ======================= NATURALEZA =======================
  const rainFill = (d, sr, heavy = 1) => {
    let lp1 = 0, lp2 = 0, br = 0; const c1 = coef(6500, sr), c2 = coef(700, sr);
    for (let i = 0; i < d.length; i++) {
      const w = white(); lp1 += c1 * (w - lp1); lp2 += c2 * (w - lp2); br = (br + 0.02 * w) / 1.02;
      d[i] += ((lp1 - lp2) * 0.35 + br * 1.4) * heavy;
    }
    const drops = Math.floor(d.length / sr * 70 * heavy);
    for (let n = 0; n < drops; n++) {
      const at = Math.floor(Math.random() * d.length), f = 1800 + Math.random() * 4500;
      const tau = (0.002 + Math.random() * 0.005) * sr, amp = Math.pow(Math.random(), 3) * 0.6;
      for (let j = 0; j < tau * 5 && at + j < d.length; j++) d[at + j] += Math.sin(2 * Math.PI * f * j / sr) * amp * Math.exp(-j / tau);
    }
  };
  const thunder = (d, sr, start, amp = 1) => {
    noise(d, sr, { amp: 0.5 * amp, lp: 2500, hp: 200, a: 0.005, decay: 6, start });
    noise(d, sr, { amp: 1.6 * amp, lp: 250, brown: true, a: 0.25, hold: 0.4, decay: 0.7, start: start + 0.05 });
    for (let i = 0; i < 4; i++) noise(d, sr, { amp: 0.8 * amp, lp: 180, brown: true, a: 0.1, decay: 1.2, start: start + 0.3 + Math.random() * 2.2 });
  };
  def('nature', 'rain', 'Lluvia', { len: 20, mode: 'loop', loop: 1.5, vol: 0.8, rev: 0.15, fade: 3 }, (d, sr) => rainFill(d, sr));
  def('nature', 'storm', 'Tormenta', { len: 24, mode: 'loop', loop: 2, vol: 0.85, rev: 0.2, fade: 3 }, (d, sr) => { rainFill(d, sr, 1.3); thunder(d, sr, 7, 0.6); thunder(d, sr, 17, 0.4); });
  def('nature', 'thunder', 'Trueno', { len: 6, vol: 1, rev: 0.3 }, (d, sr) => thunder(d, sr, 0, 1));
  def('nature', 'wind', 'Viento', { len: 24, mode: 'loop', loop: 2, vol: 0.7, rev: 0.2, fade: 3 }, (d, sr, ch) => {
    let low = 0, band = 0, br = 0; const ph = ch * 1.3;
    for (let i = 0; i < d.length; i++) {
      const t = i / sr, c = 2 * Math.PI * t / 24;
      const fc = 520 + 220 * Math.sin(c + ph) + 120 * Math.sin(3 * c + 0.7 + ph) + 60 * Math.sin(5 * c + ph); // siempre > 0: filtro estable
      const f = 2 * Math.sin(Math.PI * fc / sr);
      br = (br + 0.02 * white()) / 1.02;
      const x = br * 4 + white() * 0.15;
      low += f * band; const high = x - low - 0.25 * band; band += f * high;
      d[i] = band * (0.55 + 0.3 * Math.sin(2 * c + 1 + ph) + 0.15 * Math.sin(4 * c + ph));
    }
  });
  def('nature', 'ocean', 'Océano', { len: 24, mode: 'loop', loop: 2, vol: 0.8, rev: 0.15, fade: 3 }, (d, sr, ch) => {
    let br = 0, lp = 0, hp = 0; const chp = coef(2500, sr);
    for (let i = 0; i < d.length; i++) {
      const t = i / sr, c = 2 * Math.PI * t * 3 / 24 + ch * 0.4, e = Math.pow(0.5 - 0.5 * Math.cos(c), 2.2);
      const w = white(); br = (br + 0.02 * w) / 1.02;
      lp += coef(250 + 1400 * e, sr) * (br * 3.5 - lp); hp += chp * (w - hp);
      d[i] = lp * (0.25 + 0.75 * e) + (w - hp) * 0.25 * e * e;
    }
  });
  def('nature', 'stream', 'Río', { len: 16, mode: 'loop', loop: 1.5, vol: 0.7, rev: 0.2, fade: 3 }, (d, sr) => {
    noise(d, sr, { amp: 0.25, lp: 2500, hp: 300, a: 0, hold: 99, decay: 1, dur: 99 });
    for (let i = 0; i < 16 * 25; i++) {
      const f = 300 + Math.random() * 900;
      osc(d, sr, { f, f2: f * 1.8, glide: 30, decay: 40 + Math.random() * 40, amp: 0.1 + Math.random() * 0.3, start: Math.random() * 16 });
    }
  });
  def('nature', 'fire', 'Fogata', { len: 16, mode: 'loop', loop: 1.5, vol: 0.8, rev: 0.1, fade: 2 }, (d, sr) => {
    noise(d, sr, { amp: 0.5, lp: 300, brown: true, a: 0, hold: 99, decay: 1, dur: 99 });
    for (let i = 0; i < 16 * 18; i++) noise(d, sr, { amp: Math.pow(Math.random(), 2), lp: 9000, hp: 1500, decay: 300 + Math.random() * 600, start: Math.random() * 16 });
    for (let i = 0; i < 16 * 2; i++) osc(d, sr, { f: 120 + Math.random() * 280, decay: 60, amp: 0.3, start: Math.random() * 16 });
  });
  def('nature', 'birds', 'Pájaros', { len: 20, mode: 'loop', wrap: 1, vol: 0.6, rev: 0.4, fade: 2 }, (d, sr) => {
    for (let b = 0; b < 14; b++) {
      let t = Math.random() * 20; const base = 2500 + Math.random() * 2000, up = Math.random() < 0.5, n = 2 + Math.floor(Math.random() * 5), amp = 0.2 + Math.random() * 0.3;
      for (let i = 0; i < n; i++) {
        const f = base * (0.85 + Math.random() * 0.3);
        osc(d, sr, { f, f2: f * (up ? 1.35 : 0.7), glide: 25, a: 0.005, hold: 0.03, decay: 30, amp, start: t });
        t += 0.08 + Math.random() * 0.07;
      }
    }
  });
  def('nature', 'crickets', 'Grillos (noche)', { len: 12, mode: 'loop', wrap: 0.2, vol: 0.5, rev: 0.3, fade: 2 }, (d, sr, ch) => {
    for (const [f, off, a] of [[4400, 0, 0.25], [5100, 0.31, 0.2], [4700, 0.17, 0.08]])
      for (let t = off + ch * 0.05; t < 12; t += 0.55 + Math.random() * 0.15)
        for (let p = 0; p < 3; p++) osc(d, sr, { f, a: 0.003, hold: 0.018, decay: 300, amp: a, start: t + p * 0.04 });
  });
  def('nature', 'drips', 'Gotas de agua', { len: 12, mode: 'loop', wrap: 0.5, vol: 0.6, rev: 0.5, fade: 1 }, (d, sr) => {
    for (let t = Math.random() * 0.5; t < 12; t += 0.4 + Math.random() * 0.9) {
      const f = 700 + Math.random() * 800;
      osc(d, sr, { f, f2: f * 2.2, glide: 40, decay: 25, amp: 0.4, start: t });
    }
  });
  def('nature', 'chimes', 'Campanitas', { len: 16, key: true, mode: 'loop', wrap: 4.5, vol: 0.6, rev: 0.6, fade: 2 }, (d, sr, ch, k) => {
    const scale = [0, 2, 4, 7, 9];
    for (let t = 0.1 + ch * 0.37; t < 16; t += 0.35 + Math.random() * 1.4) {
      const m = 72 + k + scale[Math.floor(Math.random() * 5)] + (Math.random() < 0.4 ? 12 : 0);
      bell(d, sr, { f: hz(m), amp: 0.15 + Math.random() * 0.25, decay: 1 / 2.2, start: t, a: 0.001, maxDur: 4.5 });
    }
  });
  def('nature', 'bowl', 'Cuenco tibetano', { len: 12, key: true, vol: 0.7, rev: 0.4 }, (d, sr, ch, k) => {
    const f = hz(57 + k);
    for (const [r, a, dc] of [[1, 1, 0.25], [2.71, 0.5, 0.4], [5.15, 0.25, 0.6], [8.2, 0.1, 0.9]]) {
      osc(d, sr, { f: f * r, amp: a * 0.5, decay: dc, a: 0.01 }); osc(d, sr, { f: f * r + 0.6, amp: a * 0.5, decay: dc, a: 0.01 });
    }
  });
})();
