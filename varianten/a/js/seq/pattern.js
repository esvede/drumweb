// Het patroonmodel: zestien sporen van zestien stappen, met per stap een
// snelheid (0 is uit, 1 tot 127 is aan). Puur, zodat Node het kan toetsen.
import { stapDuur, swingOffset } from './scheduler.js';
import { t } from '../teksten.js';

export const PADS = 16;
export const STAPPEN = 16;
export const SLOTS = 8;
export const SLOTNAMEN = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
export const BANKVERSIE = 2;
// Toonhoogte per stap: halve tonen boven of onder de eigen toon van de pad (0 is de grondtoon).
export const TOON_MIN = -24;
export const TOON_MAX = 24;
// Toonmodus: pad 1 is de grondtoon, elke volgende pad een halve toon hoger (zestien tonen).
export const toonVanPad = (pad) => pad;
export const klemToon = (v) => Math.max(TOON_MIN, Math.min(TOON_MAX, Math.round(Number(v) || 0)));

// klank: het id van een klank uit de bibliotheek, of null voor de standaardindeling.
export function nieuwePadParams() {
  return { vol: 0.8, toon: 0, lengte: 1, filter: 0, klank: null };
}

export function nieuwPatroon(naam = 'leeg') {
  return {
    naam,
    bpm: 88,
    swing: 54,
    tape: 0.25,
    galm: 0.2,
    sporen: Array.from({ length: PADS }, () => new Array(STAPPEN).fill(0)),
    tonen: Array.from({ length: PADS }, () => new Array(STAPPEN).fill(0)),
    pads: Array.from({ length: PADS }, nieuwePadParams),
  };
}

export function kloon(p) {
  return JSON.parse(JSON.stringify(p));
}

export function spoorHeeftInhoud(patroon, pad) {
  return patroon.sporen[pad].some((v) => v > 0);
}

// Alle slagen van een patroon, `maten` keer herhaald, met tijden vanaf nul.
export function planLoop(patroon, maten = 1) {
  const events = [];
  const d = stapDuur(patroon.bpm);
  for (let m = 0; m < maten; m++) {
    for (let s = 0; s < STAPPEN; s++) {
      const t = (m * STAPPEN + s) * d + swingOffset(s, patroon.bpm, patroon.swing);
      for (let p = 0; p < PADS; p++) {
        const v = patroon.sporen[p][s];
        if (v > 0) events.push({ tijd: t, pad: p, velocity: v / 127, stap: s, toon: patroon.tonen?.[p]?.[s] || 0 });
      }
    }
  }
  return events;
}

export function loopDuur(patroon, maten = 1) {
  return maten * STAPPEN * stapDuur(patroon.bpm);
}

// Een lofi-groove op de synthklanken, zodat het apparaat bij de eerste F5 al speelt.
// Padvolgorde van de synthkit: 0 kick, 1 kick lang, 2 snare, 3 rim, 4 hat, 5 hat open,
// 6 clap, 7 perc, 8 tom, 9 shaker, 10 bas, 11 sub, 12 pad, 13 textuur, 14 zap, 15 zwel.
export function demoPatroon() {
  const p = nieuwPatroon('lofi');
  p.bpm = 84;
  p.swing = 58;
  const zet = (pad, slagen) => { for (const [s, v] of slagen) p.sporen[pad][s] = v; };
  zet(0, [[0, 120], [5, 70], [8, 115], [10, 95]]);
  zet(2, [[4, 110], [12, 118], [15, 48]]);
  zet(4, [[0, 88], [2, 60], [4, 92], [6, 58], [8, 90], [10, 62], [12, 94], [14, 64]]);
  zet(5, [[7, 72], [15, 66]]);
  zet(6, [[12, 80]]);
  zet(9, [[1, 46], [3, 52], [5, 44], [7, 54], [9, 46], [11, 52], [13, 44], [15, 56]]);
  zet(10, [[0, 100], [3, 78], [8, 100], [11, 80], [14, 68]]);
  zet(12, [[0, 90]]);
  p.pads[4].lengte = 0.55;
  p.pads[9].filter = 0.35;
  p.pads[10].filter = -0.35;
  p.pads[12].vol = 0.55;
  p.pads[12].filter = -0.45;
  return p;
}

export function nieuweBank() {
  const patronen = [demoPatroon()];
  for (let i = 1; i < SLOTS; i++) patronen.push(nieuwPatroon('leeg'));
  return { versie: BANKVERSIE, app: 'groovebox-a', patronen };
}

// Leest een bank uit JSON (van schijf of localStorage) en maakt hem heel:
// ontbrekende velden krijgen hun standaard, vreemde waarden worden begrensd.
export function valideerBank(obj) {
  if (!obj || typeof obj !== 'object' || !Array.isArray(obj.patronen)) {
    throw new Error(t('bestand.geenBank'));
  }
  const klem = (v, lo, hi, standaard) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : standaard;
  };
  const patronen = [];
  for (let i = 0; i < SLOTS; i++) {
    const bron = obj.patronen[i];
    const p = nieuwPatroon('leeg');
    if (bron && typeof bron === 'object') {
      p.naam = String(bron.naam ?? p.naam).slice(0, 16);
      p.bpm = Math.round(klem(bron.bpm, 40, 240, p.bpm));
      p.swing = Math.round(klem(bron.swing, 50, 75, p.swing));
      p.tape = klem(bron.tape, 0, 1, p.tape);
      p.galm = klem(bron.galm, 0, 1, p.galm);
      for (let pad = 0; pad < PADS; pad++) {
        const spoor = Array.isArray(bron.sporen?.[pad]) ? bron.sporen[pad] : [];
        for (let s = 0; s < STAPPEN; s++) p.sporen[pad][s] = Math.round(klem(spoor[s], 0, 127, 0));
        // oude bestanden hebben geen tonen: dan klinkt elke stap op de grondtoon
        const tonen = Array.isArray(bron.tonen?.[pad]) ? bron.tonen[pad] : [];
        for (let s = 0; s < STAPPEN; s++) p.tonen[pad][s] = Math.round(klem(tonen[s], TOON_MIN, TOON_MAX, 0));
        const pp = bron.pads?.[pad] ?? {};
        p.pads[pad] = {
          vol: klem(pp.vol, 0, 1, 0.8),
          toon: klem(pp.toon, -12, 12, 0),
          lengte: klem(pp.lengte, 0, 1, 1),
          filter: klem(pp.filter, -1, 1, 0),
          klank: typeof pp.klank === 'string' && pp.klank ? pp.klank.slice(0, 64) : null,
        };
      }
    }
    patronen.push(p);
  }
  return { versie: BANKVERSIE, app: 'groovebox-a', patronen };
}
