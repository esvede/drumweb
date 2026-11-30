// De terugvalkit: zestien klanken uit pure rekenkunde, zonder AudioContext.
// Elke klank is een Float32Array (mono) op de gevraagde sampleRate.
// Deterministisch (eigen ruisgenerator), zodat een toets dezelfde bytes krijgt.

export const SOORTEN = ['kick', 'snare', 'hat', 'clap', 'perc', 'bas', 'pad', 'textuur', 'fx', 'loop'];

// De namen in padvolgorde (pad 1 onderaan links), zodat het scherm ze kan tonen voor de audio aan is.
export const SYNTH_NAMEN = ['kick', 'kick lang', 'snare', 'rim', 'hat', 'hat open', 'clap', 'perc',
  'tom', 'shaker', 'bas', 'sub', 'pad', 'textuur', 'zap', 'zwel'];

function ruisBron(zaad) {
  let s = zaad >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

// Eenpolige filters, als eenvoudige toestandsmachines.
function laag(sr, fc) {
  const a = 1 - Math.exp((-2 * Math.PI * fc) / sr);
  let y = 0;
  return (x) => (y += a * (x - y));
}
function hoog(sr, fc) {
  const lp = laag(sr, fc);
  return (x) => x - lp(x);
}

function maak(sr, duur, fn) {
  const n = Math.floor(sr * duur);
  const uit = new Float32Array(n);
  for (let i = 0; i < n; i++) uit[i] = fn(i / sr, i);
  return uit;
}

function normaliseer(data, piek = 0.9) {
  let m = 0;
  for (let i = 0; i < data.length; i++) m = Math.max(m, Math.abs(data[i]));
  if (m > 0) for (let i = 0; i < data.length; i++) data[i] = (data[i] / m) * piek;
  const f = Math.min(data.length, 256); // korte fade-out tegen klikken
  for (let i = 0; i < f; i++) data[data.length - 1 - i] *= i / f;
  return data;
}

const TAU = Math.PI * 2;
const env = (t, d) => Math.exp(-t / d);

// Een bouwer per pad: (sr) => Float32Array. Volgorde is SYNTH_NAMEN.
const BOUWERS = [
  // 1 kick
  { id: 'kick', soort: 'kick', bouw: (sr) => {
    let fase = 0;
    const r = ruisBron(1);
    return maak(sr, 0.6, (t) => {
      const f = 48 + 140 * Math.exp(-t / 0.028);
      fase += (TAU * f) / sr;
      const klik = t < 0.004 ? r() * 0.5 * (1 - t / 0.004) : 0;
      return Math.tanh(1.6 * Math.sin(fase)) * env(t, 0.22) + klik;
    });
  } },
  // 2 kick lang
  { id: 'kick-lang', soort: 'kick', bouw: (sr) => {
    let fase = 0;
    return maak(sr, 1.3, (t) => {
      const f = 42 + 60 * Math.exp(-t / 0.05);
      fase += (TAU * f) / sr;
      return Math.tanh(2.2 * Math.sin(fase)) * env(t, 0.42);
    });
  } },
  // 3 snare
  { id: 'snare', soort: 'snare', bouw: (sr) => {
    const r = ruisBron(3);
    const hp = hoog(sr, 900);
    const lp = laag(sr, 7000);
    return maak(sr, 0.45, (t) => {
      const toon = (Math.sin(TAU * 186 * t) * 0.6 + Math.sin(TAU * 330 * t) * 0.3) * env(t, 0.07);
      const ruis = lp(hp(r())) * env(t, 0.16) * 0.9;
      return toon + ruis;
    });
  } },
  // 4 rim
  { id: 'rim', soort: 'snare', bouw: (sr) => {
    const r = ruisBron(4);
    return maak(sr, 0.16, (t) => {
      const klik = t < 0.003 ? r() * 0.6 : 0;
      return (Math.sin(TAU * 470 * t) * 0.5 + Math.sin(TAU * 1760 * t) * 0.5) * env(t, 0.03) + klik;
    });
  } },
  // 5 hat gesloten
  { id: 'hat', soort: 'hat', bouw: (sr) => {
    const r = ruisBron(5);
    const hp1 = hoog(sr, 6500);
    const hp2 = hoog(sr, 6500);
    return maak(sr, 0.14, (t) => hp2(hp1(r())) * env(t, 0.035));
  } },
  // 6 hat open
  { id: 'hat-open', soort: 'hat', bouw: (sr) => {
    const r = ruisBron(6);
    const hp1 = hoog(sr, 6000);
    const hp2 = hoog(sr, 6000);
    return maak(sr, 0.6, (t) => hp2(hp1(r())) * env(t, 0.22));
  } },
  // 7 clap
  { id: 'clap', soort: 'clap', bouw: (sr) => {
    const r = ruisBron(7);
    const hp = hoog(sr, 1100);
    const lp = laag(sr, 6500);
    return maak(sr, 0.4, (t) => {
      let a = 0;
      for (const d of [0, 0.011, 0.023]) if (t >= d) a += Math.exp(-(t - d) / 0.008);
      a += t >= 0.032 ? Math.exp(-(t - 0.032) / 0.11) * 0.9 : 0;
      return lp(hp(r())) * a;
    });
  } },
  // 8 perc (hout met bel)
  { id: 'perc', soort: 'perc', bouw: (sr) => maak(sr, 0.32, (t) => {
    const s = Math.sin(TAU * 587 * t) + Math.sin(TAU * 845 * t) * 0.8;
    return Math.tanh(s * 1.4) * env(t, 0.09);
  }) },
  // 9 tom
  { id: 'tom', soort: 'perc', bouw: (sr) => {
    let fase = 0;
    return maak(sr, 0.55, (t) => {
      const f = 86 + 70 * Math.exp(-t / 0.06);
      fase += (TAU * f) / sr;
      return Math.sin(fase) * env(t, 0.2);
    });
  } },
  // 10 shaker
  { id: 'shaker', soort: 'perc', bouw: (sr) => {
    const r = ruisBron(10);
    const hp1 = hoog(sr, 3200);
    const hp2 = hoog(sr, 3200);
    return maak(sr, 0.22, (t) => hp2(hp1(r())) * Math.min(1, t / 0.012) * env(t, 0.06));
  } },
  // 11 bas (zaag met filterveeg: het filter zakt van 1800 naar 160 Hz)
  { id: 'bas', soort: 'bas', bouw: (sr) => {
    let y = 0;
    let a = 0;
    return maak(sr, 0.9, (t, i) => {
      let zaag = 0;
      for (let h = 1; h <= 12; h++) zaag += Math.sin(TAU * 55 * h * t) / h;
      if (i % 64 === 0) a = 1 - Math.exp((-TAU * (160 + 1640 * Math.exp(-t / 0.18))) / sr);
      y += a * (zaag - y);
      return y * env(t, 0.32);
    });
  } },
  // 12 sub
  { id: 'sub', soort: 'bas', bouw: (sr) => maak(sr, 1.3, (t) =>
    (Math.sin(TAU * 41.2 * t) + Math.sin(TAU * 82.4 * t) * 0.15) * Math.min(1, t / 0.01) * env(t, 0.45)) },
  // 13 pad (drie ontstemde zagen en een kwint, zacht gefilterd)
  { id: 'pad', soort: 'pad', bouw: (sr) => {
    const lp = laag(sr, 900);
    const f = 130.81;
    return maak(sr, 2.6, (t) => {
      let s = 0;
      for (const d of [1, 1.004, 0.996]) for (let h = 1; h <= 5; h++) s += Math.sin(TAU * f * d * h * t) / h;
      for (let h = 1; h <= 3; h++) s += (Math.sin(TAU * f * 1.5 * h * t) / h) * 0.5;
      return lp(s) * (1 - Math.exp(-t / 0.25)) * env(t, 0.9);
    });
  } },
  // 14 textuur (lage ruis met langzame adem)
  { id: 'textuur', soort: 'textuur', bouw: (sr) => {
    const r = ruisBron(14);
    const lp1 = laag(sr, 420);
    const lp2 = laag(sr, 420);
    return maak(sr, 2.6, (t) => {
      const adem = 0.6 + 0.4 * Math.sin(TAU * 0.7 * t);
      return lp2(lp1(r())) * adem * (1 - Math.exp(-t / 0.15)) * env(t, 1.1) * 3;
    });
  } },
  // 15 zap
  { id: 'zap', soort: 'fx', bouw: (sr) => {
    let fase = 0;
    return maak(sr, 0.4, (t) => {
      const f = 90 + 2200 * Math.exp(-t / 0.07);
      fase += (TAU * f) / sr;
      return Math.sin(fase) * env(t, 0.12);
    });
  } },
  // 16 zwel (omgekeerde ruis, snijdt af)
  { id: 'zwel', soort: 'fx', bouw: (sr) => {
    const r = ruisBron(16);
    const hp = hoog(sr, 1500);
    const lp = laag(sr, 9000);
    return maak(sr, 0.7, (t) => {
      const a = Math.pow(Math.min(1, t / 0.64), 2.2) * (t < 0.66 ? 1 : Math.max(0, 1 - (t - 0.66) / 0.04));
      return lp(hp(r())) * a;
    });
  } },
];

export function synthKlank(i, sr) {
  const b = BOUWERS[i];
  return { id: b.id, naam: SYNTH_NAMEN[i], soort: b.soort, loop: false, bpm: null, data: normaliseer(b.bouw(sr)) };
}

export function synthKlanken(sr) {
  return BOUWERS.map((_, i) => synthKlank(i, sr));
}
