// De klankmotor. Werkt op elke BaseAudioContext, dus ook offline voor de wav-export.
//
//  pad-stem: BufferSource -> Biquad (filter) -> Gain (snelheid, volume, lengte) -> Gain (live: op 1, alleen `live` zet hem)
//       -> Gain (demp: choke en stilte)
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

// De omhulling per pad (nieuw in 1.6): attack is de invaltijd (0 is meteen), decay hoe snel de klank wegzakt (1 is zoals hij is),
// release de uitloop na lengte (0 is automatisch: de oude vorm van lengte), start waar de klank begint (aandeel van zijn lengte).
export function attackNaarSeconden(a) {
  return a <= 0 ? 0 : 0.003 * Math.pow(80, a); // 3 ms tot 240 ms
}

export function decayNaarSeconden(d) {
  return d >= 0.995 ? null : 0.05 * Math.pow(160, d); // de tijd tot -60 dB: 50 ms tot ongeveer 8 s
}

export function releaseNaarSeconden(r) {
  return r <= 0 ? null : 0.005 * Math.pow(300, r); // 5 ms tot 1,5 s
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
  // perPad (voor een gastheer zoals een mengtafel): elke pad krijgt een eigen uitgang `uitgangen[pad]` (een GainNode op 1), de stemmen komen
  // daar droog op, en bus, tape, galm en master worden niet verbonden en niet geladen. Zonder perPad is de motor exact de oude.
  constructor(ctx, { workletUrl, perPad = false } = {}) {
    this.ctx = ctx;
    this.workletUrl = workletUrl;
    this.perPad = !!perPad;
    this.uitgangen = this.perPad ? Array.from({ length: 16 }, () => ctx.createGain()) : null;
    this.klanken = new Array(16).fill(null);
    this.params = Array.from({ length: 16 }, () => ({ vol: 0.8, toon: 0, lengte: 1, filter: 0, start: 0, attack: 0, decay: 1, release: 0 }));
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
    if (!this.perPad) {
      this.galmSend.connect(this.galm);
      this.galm.connect(this.master);
      this.master.connect(ctx.destination);
    }
    this.tapeDrive = 0.25;
    this.tape = null;
  }

  async init() {
    const ctx = this.ctx;
    if (this.perPad) return this; // de gastheer heeft zijn eigen tape en galm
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

  // direct: de waarde geldt meteen (een export begint op de waarde van het patroon en glijdt er niet naartoe, anders lekt de eerste 100 ms
  // van de standaardwaarde de galm in een laag die droog hoort te zijn).
  zetTape(v, direct = false) {
    this.tapeDrive = v;
    if (!this.tape) return; // voor init: init past de waarde toe
    if (this.worklet) {
      const p = this.tape.parameters.get('drive');
      if (direct) p.value = v; else p.setTargetAtTime(v, this.nu, 0.02);
    } else {
      this.tape.curve = tapeCurve(v);
      if (direct) this.tapeUit.frequency.value = 18000 - v * 11000;
      else this.tapeUit.frequency.setTargetAtTime(18000 - v * 11000, this.nu, 0.02);
    }
  }

  zetGalm(v, direct = false) {
    if (direct) this.galmSend.gain.value = v * 0.9;
    else this.galmSend.gain.setTargetAtTime(v * 0.9, this.nu, 0.02);
  }

  zetBpm(bpm) { this.bpm = bpm; }

  // Een korte klik voor de metronoom en het aftellen: buiten de tape en de galm om, en alleen in het live apparaat (nooit in een export).
  klik(tijd, sterk = false) {
    const ctx = this.ctx;
    const t = Math.max(tijd || 0, ctx.currentTime);
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = sterk ? 1760 : 1175;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(sterk ? 0.5 : 0.32, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    o.connect(g);
    g.connect(this.master);
    o.start(t);
    o.stop(t + 0.06);
  }

  // Alle klinkende stemmen in 30 ms dempen (bij stop); de galm mag uitsterven.
  stilte() {
    const t = this.nu;
    for (let pad = 0; pad < this.stemmen.length; pad++) {
      const s = this.stemmen[pad];
      if (!s) continue;
      try {
        // op de demp-node van de stem (zie trigger): die heeft geen omhulling, dus zijn waarde nu is bekend
        const g = s.demp.gain;
        g.cancelScheduledValues(t);
        g.setValueAtTime(g.value, t);
        g.linearRampToValueAtTime(0, t + 0.03);
        s.src.stop(t + 0.04);
      } catch (e) { /* al gestopt */ }
      this.stemmen[pad] = null;
    }
  }

  // Live (1.10, voor een gastheer zoals de muziekkamer): de params van de pad zijn veranderd terwijl zijn laatste stem nog klinkt.
  // Volume, toon en filter glijden in 5 ms mee (geen tik). De omhulling (lengte, aanzet, verval, uitloop, start) ligt vast bij de slag:
  // die is dan al uitgerekend. Het filter wisselt niet van soort in een stem (laagdoorlaat naar hoogdoorlaat): over het midden gaat
  // hij open, de andere soort geldt vanaf de volgende slag. Geeft true als er een stem was om bij te sturen.
  live(pad) {
    const s = this.stemmen[pad];
    const nu = this.ctx.currentTime;
    if (!s || nu >= s.stop) return false;
    const p = this.params[pad];
    const t0 = Math.max(nu, s.begin);
    if (s.vol > 0.001) s.live.gain.setTargetAtTime(p.vol / s.vol, t0, 0.005);
    const nieuw = Math.pow(SEMITOON, p.toon + s.extra) * s.factor;
    if (Math.abs(nieuw - s.rate) > 1e-9) {
      // waar de klank nu is (de vorige glij telt niet mee: een benadering van hooguit een paar ms), en het einde schuift mee
      const plek = s.offset + Math.max(0, nu - s.begin) * s.rate;
      s.src.playbackRate.setTargetAtTime(nieuw, t0, 0.005);
      if (s.natuurlijk) {
        const eind = t0 + Math.max(0, s.bufDuur - plek) / nieuw + 0.05;
        try { s.src.stop(eind); s.stop = eind; } catch (e) { /* al gestopt */ }
      }
      s.rate = nieuw;
    }
    const f = filterNaarHz(p.filter);
    if (f.type === s.filter.type) s.filter.frequency.setTargetAtTime(f.hz, t0, 0.005);
    else s.filter.frequency.setTargetAtTime(s.filter.type === 'lowpass' ? 20000 : 20, t0, 0.005);
    return true;
  }

  // Een pad slaan. velocity 0..1, tijd op de audioklok (0 is nu).
  // toon: extra halve tonen boven de toon van de pad (de toonmodus en de toon per stap).
  trigger(pad, velocity = 1, tijd = 0, toon = 0) {
    const klank = this.klanken[pad];
    if (!klank || !klank.buffer) return null;
    const ctx = this.ctx;
    const t = Math.max(tijd || 0, ctx.currentTime);
    const p = this.params[pad];

    // Choke: een nieuwe slag op dezelfde pad dempt de vorige in 6 ms, vanaf het moment dat de nieuwe klinkt.
    // Op een eigen demp-node per stem (gain 1, geen andere gebeurtenissen): cancelAndHoldAtTime op de omhulling zette in
    // Chrome geen houdpunt op een tijd in de toekomst, waardoor de ramp liep vanaf de start van de vorige stem (gemeten 3-12:
    // een slag die om 1,05 s gechoket werd, was op 0,95 s al 0,062 van de 0,4).
    const oude = this.stemmen[pad];
    if (oude) {
      try {
        const g = oude.demp.gain;
        g.setValueAtTime(1, t);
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
    const duur = lengteNaarSeconden(p.lengte);
    const atk = attackNaarSeconden(p.attack || 0);
    const dec = decayNaarSeconden(p.decay ?? 1);
    const rel = releaseNaarSeconden(p.release || 0);
    const bufDuur = klank.buffer.duration;
    const offset = Math.min(0.9, Math.max(0, p.start || 0)) * bufDuur; // de seconden in de klank waar hij begint
    const natuurlijk = Math.max(0.005, (bufDuur - offset) / rate);       // de echte seconden tot het einde van de klank
    let stopTijd;
    if (atk === 0 && dec === null && rel === null) {
      // zonder omhulling: de oude vorm (lengte houdt 30 procent vast en zakt dan weg)
      gain.gain.setValueAtTime(niveau, t);
      if (duur !== null) {
        gain.gain.setValueAtTime(niveau, t + duur * 0.3);
        gain.gain.exponentialRampToValueAtTime(0.0005, t + duur);
        stopTijd = t + duur + 0.02;
      } else {
        stopTijd = t + natuurlijk + 0.05;
      }
    } else {
      // met omhulling: een kromme van het niveau (invallen, wegzakken, vasthouden tot lengte, uitlopen)
      const gate = duur === null ? natuurlijk : Math.min(duur, natuurlijk);
      const totaal = gate + (duur !== null && rel !== null ? rel : 0);
      const n = Math.max(16, Math.min(8192, Math.round(totaal * 1000)));
      const kromme = new Float32Array(n);
      const tau = dec === null ? null : dec / 6.9078; // -60 dB na `dec` seconden
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * totaal;
        let v = 1;
        if (atk > 0) v *= Math.min(1, x / atk);
        if (tau !== null) v *= Math.exp(-Math.max(0, x - atk) / tau);
        if (duur !== null) {
          if (rel === null) { if (x > gate * 0.3) v *= Math.exp(Math.log(0.0005) * Math.min(1, (x - gate * 0.3) / (gate * 0.7))); }
          else if (x > gate) v *= Math.exp(Math.log(0.0005) * Math.min(1, (x - gate) / rel));
        }
        kromme[i] = Math.max(0.0001, v * niveau);
      }
      gain.gain.setValueAtTime(kromme[0], t);
      gain.gain.setValueCurveAtTime(kromme, t, totaal);
      stopTijd = t + totaal + 0.02;
    }

    // de demp-node: staat op 1 (exact, dus zonder choke bit-gelijk aan de keten zonder deze node); alleen choke en stilte zetten hem
    const demp = ctx.createGain();
    // de live-node (1.10): ook op 1 (exact); alleen `live` zet hem, als het volume van de pad verandert terwijl de stem nog klinkt
    const live = ctx.createGain();
    src.connect(filter);
    filter.connect(gain);
    gain.connect(live);
    live.connect(demp);
    demp.connect(this.perPad ? this.uitgangen[pad] : this.bus);
    src.start(t, offset);
    src.stop(stopTijd);

    const stem = { src, gain, demp, live, filter, vol: p.vol, extra: toon, rate, factor: rate / Math.pow(SEMITOON, p.toon + toon), begin: t, offset, bufDuur, stop: stopTijd, natuurlijk: duur === null };
    this.stemmen[pad] = stem;
    src.onended = () => { if (this.stemmen[pad] === stem) this.stemmen[pad] = null; };
    return stem;
  }
}
