// Motor de audio: pad por tonalidad (varios timbres), sonidos de la biblioteca y archivos del usuario.
const Engine = (() => {
  let ctx = null, master, reverb, padFilter, padGain;
  let padVoice = null;
  const playing = new Map();     // padId -> { stop(fade) }
  const bufCache = new Map();    // clave -> AudioBuffer
  const S = { master: 0.85, padVol: 0.7, padBright: 0.45, shimmer: false, padType: 'warm', third: 'none' };
  let onEnd = null;

  function ensure() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -8; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.25;
      master = ctx.createGain(); master.gain.value = S.master;
      master.connect(comp); comp.connect(ctx.destination);

      reverb = ctx.createConvolver(); reverb.buffer = impulse(4.5, 2.6);
      const wet = ctx.createGain(); wet.gain.value = 0.9;
      reverb.connect(wet); wet.connect(master);

      padFilter = ctx.createBiquadFilter(); padFilter.type = 'lowpass'; padFilter.Q.value = 0.6;
      padGain = ctx.createGain(); padGain.gain.value = S.padVol;
      padFilter.connect(padGain);
      const dry = ctx.createGain(); dry.gain.value = 0.55; padGain.connect(dry); dry.connect(master);
      const send = ctx.createGain(); send.gain.value = 0.9; padGain.connect(send); send.connect(reverb);
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
      const lfoAmt = ctx.createGain(); lfoAmt.gain.value = 220;
      lfo.connect(lfoAmt); lfoAmt.connect(padFilter.frequency); lfo.start();
      setBright(S.padBright);
    }
    if (ctx.state !== 'running') ctx.resume();
    return ctx;
  }
  const midiHz = m => 440 * Math.pow(2, (m - 69) / 12);

  // ---------- Pad por tonalidad ----------
  const PAD_TYPES = { warm: 'Cálido', strings: 'Cuerdas', organ: 'Órgano', choir: 'Coro', dark: 'Oscuro', air: 'Aire' };
  function startPad(k, fade) {
    ensure();
    const now = ctx.currentTime;
    if (padVoice) stopVoice(padVoice, fade);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(1, now + Math.max(0.05, fade));
    env.connect(padFilter);
    const oscs = [];
    const lfo = (rate, depth, target) => {
      const o = ctx.createOscillator(); o.frequency.value = rate;
      const g = ctx.createGain(); g.gain.value = depth; o.connect(g); g.connect(target); o.start(now); oscs.push(o);
    };
    const add = (type, midi, detune, gain, dest = env, vib = 0) => {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = midiHz(midi); o.detune.value = detune;
      if (vib) lfo(4.5 + Math.random(), vib, o.detune);
      const g = ctx.createGain(); g.gain.value = gain;
      o.connect(g); g.connect(dest); o.start(now); oscs.push(o);
    };
    const third = S.third === 'major' ? 4 : S.third === 'minor' ? 3 : null;
    const chord = [48, 55, 60, 67].concat(third !== null ? [60 + third, 72 + third] : []);
    const t = S.padType;
    if (t === 'warm') {
      add('sine', 36 + k, 0, 0.22);
      for (const m of chord) for (const d of [-9, 0, 8]) add('sawtooth', m + k, d + Math.random() * 4 - 2, 0.035);
      add('triangle', 60 + k, 3, 0.06);
    } else if (t === 'strings') {
      const bus = ctx.createGain(); bus.gain.value = 1;
      const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 2400; bus.connect(tone); tone.connect(env);
      for (const m of chord) for (const d of [-12, -4, 5, 13]) add('sawtooth', m + k, d, 0.026, bus, 7);
      add('sine', 36 + k, 0, 0.15);
    } else if (t === 'organ') {
      const trem = ctx.createGain(); trem.gain.value = 0.85; trem.connect(env); lfo(5.8, 0.15, trem.gain);
      for (const [m, g] of [[36, 0.12], [48, 0.16], [55, 0.1], [60, 0.12], [67, 0.06], [72, 0.07], [79, 0.03], [84, 0.03]]) add('sine', m + k, 0, g, trem);
      if (third !== null) add('sine', 64 + k - (4 - third), 0, 0.1, trem);
    } else if (t === 'choir') {
      const bus = ctx.createGain(); bus.gain.value = 1;
      for (const [f, q, g] of [[700, 6, 1.6], [1150, 7, 1], [2800, 9, 0.5]]) {
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
        const gg = ctx.createGain(); gg.gain.value = g; bus.connect(bp); bp.connect(gg); gg.connect(env);
      }
      for (const m of chord) for (const d of [-10, 0, 9]) add('sawtooth', m + k, d, 0.05, bus, 10);
    } else if (t === 'dark') {
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 650; lp.Q.value = 2; lp.connect(env);
      lfo(0.05, 250, lp.frequency);
      add('sine', 24 + k, 0, 0.25); add('sine', 36 + k, 0, 0.25); add('triangle', 43 + k, 0, 0.12);
      for (const d of [-7, 7]) { add('sawtooth', 48 + k, d, 0.06, lp); add('sawtooth', 55 + k, d, 0.04, lp); }
      if (third !== null) add('sawtooth', 48 + third + k, 0, 0.03, lp);
    } else if (t === 'air') {
      const trem = ctx.createGain(); trem.gain.value = 0.8; trem.connect(env); lfo(0.2, 0.2, trem.gain);
      for (const [m, g] of [[60, 0.12], [67, 0.1], [72, 0.1], [79, 0.07], [84, 0.05]]) for (const d of [-4, 4]) add('sine', m + k, d, g, trem);
      if (third !== null) add('sine', 76 + k - (4 - third), 0, 0.06, trem);
    }
    // Shimmer: octavas altas con trémolo suave (para cualquier timbre)
    const shim = ctx.createGain(); shim.gain.value = S.shimmer ? 1 : 0; shim.connect(env);
    const trem = ctx.createGain(); trem.gain.value = 0.05; trem.connect(shim); lfo(0.23, 0.03, trem.gain);
    add('sine', 72 + k, 0, 1, trem); add('sine', 79 + k, 4, 0.6, trem); add('sine', 84 + k, -3, 0.35, trem);
    padVoice = { key: k, env, oscs, shim };
    return padVoice;
  }
  function stopVoice(v, fade) {
    const now = ctx.currentTime, g = v.env.gain;
    g.cancelScheduledValues(now); g.setValueAtTime(Math.max(g.value, 0.0001), now);
    g.linearRampToValueAtTime(0.0001, now + Math.max(0.05, fade));
    v.oscs.forEach(o => o.stop(now + fade + 0.2));
    setTimeout(() => v.env.disconnect(), (fade + 0.4) * 1000);
  }
  function stopPad(fade) { if (padVoice) { stopVoice(padVoice, fade); padVoice = null; } }
  const padKey = () => (padVoice ? padVoice.key : null);
  function setBright(v) { S.padBright = v; if (padFilter) padFilter.frequency.value = 350 + Math.pow(v, 2) * 5200; }
  function setPadVol(v) { S.padVol = v; if (padGain) padGain.gain.setTargetAtTime(v, ctx.currentTime, 0.05); }
  function setMaster(v) { S.master = v; if (master) master.gain.setTargetAtTime(v, ctx.currentTime, 0.05); }
  function setShimmer(on) { S.shimmer = on; if (padVoice) padVoice.shim.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.8); }

  // ---------- Pads de sonidos ----------
  // pad: { id, mode, volume, reverb, fade, builtin, blob }
  async function trigger(pad, key) {
    ensure();
    const cur = playing.get(pad.id);
    if (pad.mode === 'loop' && cur) { cur.stop(pad.fade); playing.delete(pad.id); return false; }
    if (cur) cur.stop(0.03);
    const useElement = pad.blob && pad.blob.size > 3 * 1024 * 1024; // archivos largos: streaming, poca RAM
    const buf = useElement ? null : await getBuffer(pad, key);
    if (!useElement && !buf) return false;

    const out = ctx.createGain();
    const send = ctx.createGain(); send.gain.value = pad.reverb;
    out.connect(master); out.connect(send); send.connect(reverb);
    const now = ctx.currentTime, fadeIn = pad.mode === 'loop' ? pad.fade : 0;
    out.gain.setValueAtTime(fadeIn > 0 ? 0.0001 : pad.volume, now);
    if (fadeIn > 0) out.gain.linearRampToValueAtTime(pad.volume, now + fadeIn);

    let endCb;
    const done = () => { if (playing.get(pad.id) === handle) { playing.delete(pad.id); onEnd && onEnd(pad.id); } };
    if (useElement) {
      const url = URL.createObjectURL(pad.blob);
      const el = new window.Audio(url); el.loop = pad.mode === 'loop';
      const node = ctx.createMediaElementSource(el); node.connect(out);
      el.onended = done; el.play();
      endCb = () => { el.pause(); URL.revokeObjectURL(url); node.disconnect(); };
    } else {
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = pad.mode === 'loop';
      src.connect(out); src.onended = done; src.start();
      endCb = () => { try { src.stop(); } catch (e) {} };
    }
    const handle = {
      stop(fade) {
        const t = ctx.currentTime, g = out.gain, f = Math.max(0.02, fade);
        g.cancelScheduledValues(t); g.setValueAtTime(Math.max(g.value, 0.0001), t);
        g.linearRampToValueAtTime(0.0001, t + f);
        setTimeout(() => { endCb(); out.disconnect(); }, (f + 0.1) * 1000);
      },
    };
    playing.set(pad.id, handle);
    return true;
  }
  function stopSound(id, fade) { const h = playing.get(id); if (h) { h.stop(fade); playing.delete(id); } }
  function stopAll(fade) { stopPad(fade); for (const [, h] of playing) h.stop(fade); playing.clear(); }
  const isPlaying = id => playing.has(id);
  const playingIds = () => [...playing.keys()];

  async function getBuffer(pad, key) {
    ensure();
    if (pad.blob) {
      const ck = 'file:' + pad.id + ':' + pad.blob.size + ':' + (pad.fileName || '');
      if (!bufCache.has(ck)) bufCache.set(ck, await ctx.decodeAudioData(await pad.blob.arrayBuffer()));
      return bufCache.get(ck);
    }
    const def = SOUNDS[pad.builtin];
    if (!def) return null;
    const ck = def.key ? def.id + ':' + (key ?? 0) : def.id;
    if (!bufCache.has(ck)) bufCache.set(ck, render(def, key ?? 0));
    return bufCache.get(ck);
  }

  // Genera el sonido: cola "wrap" se pliega al inicio (loops rítmicos), "loop" hace crossfade del final con el inicio
  function render(def, k) {
    const sr = ctx.sampleRate, len = Math.floor(def.len * sr);
    const extra = Math.floor((def.wrap || def.loop || 0) * sr);
    const b = ctx.createBuffer(2, len, sr);
    let peak = 0;
    const chans = [0, 1].map(ch => {
      const d = new Float32Array(len + extra);
      def.gen(d, sr, ch, k);
      if (def.wrap) for (let i = 0; i < extra; i++) d[i] += d[len + i];
      else if (def.loop) for (let i = 0; i < extra; i++) { const t = i / extra; d[i] = d[i] * Math.sqrt(t) + d[len + i] * Math.sqrt(1 - t); }
      const out = d.subarray(0, len);
      if (def.post === 'reverse') out.reverse();
      for (let i = 0; i < len; i++) { const a = Math.abs(out[i]); if (a > peak) peak = a; }
      return out;
    });
    const norm = peak > 0 ? 0.9 / peak : 1;
    chans.forEach((d, ch) => { const o = b.getChannelData(ch); for (let i = 0; i < len; i++) o[i] = d[i] * norm; });
    return b;
  }
  function impulse(sec, decay) {
    const sr = ctx.sampleRate, len = Math.floor(sec * sr), b = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch); let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len; lp += DSP.coef(9000 - 7000 * t, sr) * (Math.random() * 2 - 1 - lp);
        d[i] = lp * Math.pow(1 - t, decay) * 0.5;
      }
    }
    return b;
  }

  return { ensure, startPad, stopPad, padKey, setBright, setPadVol, setMaster, setShimmer, PAD_TYPES,
    trigger, stopSound, stopAll, isPlaying, playingIds, warm: (p, k) => Promise.resolve().then(() => getBuffer(p, k)),
    clearFileCache: () => { for (const k of [...bufCache.keys()]) if (k.startsWith('file:')) bufCache.delete(k); },
    set onEnd(f) { onEnd = f; }, S };
})();
