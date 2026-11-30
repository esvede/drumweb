// De klankmotor. Werkt op elke BaseAudioContext, dus ook offline voor de wav-export.
//
//  pad-stem: BufferSource -> Biquad (filter) -> Gain (snelheid, volume, lengte)
//       -> bus -> tape (worklet, of WaveShaper als terugval) -> master -> uit
//                                                  \-> galm-send -> Convolver -> master

const SEMITOON = Math.pow(2, 1 / 12);

export function filterNaarHz(f) {
  // f in [-1, 1]: links laagdoorlaat (tot 100 Hz), rechts hoogdoorlaat (tot 8 kHz), midden open.
  if (f < -0.02) return { type: 'lowpass', hz: 20000 * Math.pow(0.005, -f) };
  if (f > 0.02) return { type: 'highpass', hz: 20 * Math.pow(400, f) };
  return { type: 'lowpass', hz: 20000 };
}

export function lengteNaarSeconden(l) {
  // l in [0, 1]: 20 ms tot 4 s, exponentieel. Bij 1 valt de envelope weg (de hele klank).
  if (l >= 0.995) return null;
  return 0.02 * Math.pow(200, l);
}

function maakImpuls(ctx, duur = 1.8, kleur = 3800) {
  const sr = ctx.sampleRate;
  const n = Math.floor(sr * duur);
  const ir = ctx.createBuffer(2, n, sr);
  const a = 1 - Math.exp((-2 * Math.PI * kleur) / sr);
  let zaad = 7;
  const rnd = () => { zaad = (zaad * 1664525 + 1013904223) >>> 0; return zaad / 2147483648 - 1; };
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      lp += a * (rnd() - lp);
      d[i] = lp * Math.exp(-t / 0.55) * (i < 240 ? i / 240 : 1);
    }
  }
  return ir;
}

function tapeCurve(drive) {
  const g = 1 + drive * 7;
  const makeup = 0.5 / Math.tanh(g * 0.5);
  const n = 2048;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(x * g) * makeup;
  }
  return c;
}

export class Engine {
  constructor(ctx, { workletUrl } = {}) {
    this.ctx = ctx;
    this.workletUrl = workletUrl;
    this.klanken = new Array(16).fill(null);
    this.params = Array.from({ length: 16 }, () => ({ vol: 0.8, toon: 0, lengte: 1, filter: 0 }));
    this.stemmen = new Array(16).fill(null);
    this.bpm = 88;
    this.worklet = false;

    this.bus = ctx.createGain();
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.galmSend = ctx.createGain();
    this.galmSend.gain.value = 0.2;
    this.galm = ctx.createConvolver();
    this.galm.buffer = maakImpuls(ctx);
    this.galmSend.connect(this.galm);
    this.galm.connect(this.master);
    this.master.connect(ctx.destination);
    this.tapeDrive = 0.25;
    this.tape = null;
  }

  async init() {
    const ctx = this.ctx;
    try {
      if (!this.workletUrl || !ctx.audioWorklet) throw new Error('geen worklet');
      await ctx.audioWorklet.addModule(this.workletUrl);
      const node = new AudioWorkletNode(ctx, 'tape', { outputChannelCount: [2] });
      node.parameters.get('drive').value = this.tapeDrive;
      this.tape = node;
      this.worklet = true;
    } catch (e) {
      const shaper = ctx.createWaveShaper();
      shaper.curve = tapeCurve(this.tapeDrive);
      shaper.oversample = '2x';
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 18000 - this.tapeDrive * 11000;
      shaper.connect(lp);
      this.tape = shaper;
      this.tapeUit = lp;
      this.worklet = false;
    }
    this.bus.connect(this.tape);
    const uit = this.tapeUit || this.tape;
    uit.connect(this.master);
    uit.connect(this.galmSend);
    return this;
  }

  get nu() { return this.ctx.currentTime; }

  zetKlank(pad, klank) { this.klanken[pad] = klank; }

  zetParams(pad, p) { this.params[pad] = { ...this.params[pad], ...p }; }

  zetTape(v) {
    this.tapeDrive = v;
    if (!this.tape) return; // voor init: init past de waarde toe
    if (this.worklet) this.tape.parameters.get('drive').setTargetAtTime(v, this.nu, 0.02);
    else {
      this.tape.curve = tapeCurve(v);
      this.tapeUit.frequency.setTargetAtTime(18000 - v * 11000, this.nu, 0.02);
    }
  }

  zetGalm(v) { this.galmSend.gain.setTargetAtTime(v * 0.9, this.nu, 0.02); }

  zetBpm(bpm) { this.bpm = bpm; }

  // Alle klinkende stemmen in 30 ms dempen (bij stop); de galm mag uitsterven.
  stilte() {
    const t = this.nu;
    for (let pad = 0; pad < this.stemmen.length; pad++) {
      const s = this.stemmen[pad];
      if (!s) continue;
      try {
        const g = s.gain.gain;
        if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(t); else g.cancelScheduledValues(t);
        g.linearRampToValueAtTime(0, t + 0.03);
        s.src.stop(t + 0.04);
      } catch (e) { /* al gestopt */ }
      this.stemmen[pad] = null;
    }
  }

  // Een pad slaan. velocity 0..1, tijd op de audioklok (0 is nu).
  // toon: extra halve tonen boven de toon van de pad (de toonmodus en de toon per stap).
  trigger(pad, velocity = 1, tijd = 0, toon = 0) {
    const klank = this.klanken[pad];
    if (!klank || !klank.buffer) return null;
    const ctx = this.ctx;
    const t = Math.max(tijd || 0, ctx.currentTime);
    const p = this.params[pad];

    // Choke: een nieuwe slag op dezelfde pad dempt de vorige in 6 ms.
    const oude = this.stemmen[pad];
    if (oude) {
      try {
        const g = oude.gain.gain;
        if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(t); else g.cancelScheduledValues(t);
        g.linearRampToValueAtTime(0, t + 0.006);
        oude.src.stop(t + 0.01);
      } catch (e) { /* al gestopt */ }
    }

    const src = ctx.createBufferSource();
    src.buffer = klank.buffer;
    let rate = Math.pow(SEMITOON, p.toon + toon);
    if (klank.loop && klank.bpm) rate *= this.bpm / klank.bpm;
    src.playbackRate.value = rate;

    const filter = ctx.createBiquadFilter();
    const f = filterNaarHz(p.filter);
    filter.type = f.type;
    filter.frequency.value = f.hz;
    filter.Q.value = 0.8;

    const gain = ctx.createGain();
    const niveau = Math.max(0.0001, velocity * velocity * p.vol);
    gain.gain.setValueAtTime(niveau, t);
    const duur = lengteNaarSeconden(p.lengte);
    let stopTijd;
    if (duur !== null) {
      gain.gain.setValueAtTime(niveau, t + duur * 0.3);
      gain.gain.exponentialRampToValueAtTime(0.0005, t + duur);
      stopTijd = t + duur + 0.02;
    } else {
      stopTijd = t + klank.buffer.duration / rate + 0.05;
    }

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.bus);
    src.start(t);
    src.stop(stopTijd);

    const stem = { src, gain };
    this.stemmen[pad] = stem;
    src.onended = () => { if (this.stemmen[pad] === stem) this.stemmen[pad] = null; };
    return stem;
  }
}
