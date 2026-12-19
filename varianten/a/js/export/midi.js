// Een standaard MIDI-bestand (formaat 1, 480 ticks per kwartnoot) uit een patroon of een keten: een spoor met het tempo en per pad een eigen
// spoor. Puur, zodat Node het kan toetsen. Een pad zonder toon per stap krijgt een drumnoot (36 plus het padnummer, kanaal 10, zoals het profiel
// van de MPD32); een pad met een toon per stap krijgt zijn tonen als noten (60 is de grondtoon, kanaal 1).
import { stapDuur, swingOffset } from '../seq/scheduler.js';
import { PATROON_STAPPEN } from '../seq/keten.js';

export const PPQ = 480;
export const TICKS_PER_STAP = PPQ / 4;
export const DRUM_BASIS = 36;
export const MELODIE_GRONDTOON = 60;

const vlq = (n) => {
  const b = [n & 0x7f];
  for (n >>= 7; n > 0; n >>= 7) b.unshift((n & 0x7f) | 0x80);
  return b;
};
const u16 = (n) => [(n >> 8) & 255, n & 255];
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const tekstBytes = (s) => Array.from(new TextEncoder().encode(String(s)));
const meta = (type, data) => [0xff, type, ...vlq(data.length), ...data];

function spoorChunk(events) {
  // events: [{ tick, volgorde, bytes }]: op tick, bij gelijk eerst uit en dan aan
  const gesorteerd = events.slice().sort((a, b) => a.tick - b.tick || a.volgorde - b.volgorde);
  const data = [];
  let vorige = 0;
  for (const e of gesorteerd) {
    data.push(...vlq(e.tick - vorige), ...e.bytes);
    vorige = e.tick;
  }
  data.push(...vlq(0), 0xff, 0x2f, 0x00);
  return [...tekstBytes('MTrk'), ...u32(data.length), ...data];
}

// tempi: [{ tick, bpm }]; sporen: [{ naam, kanaal (0 tot 15), noten: [{ tick, duur, noot, vel }] }]
export function schrijfMidi({ titel = 'Drumweb', tempi = [{ tick: 0, bpm: 120 }], sporen = [] }) {
  const kop = [...tekstBytes('MThd'), ...u32(6), ...u16(1), ...u16(sporen.length + 1), ...u16(PPQ)];
  const conductor = [{ tick: 0, volgorde: 0, bytes: meta(0x03, tekstBytes(titel)) }, { tick: 0, volgorde: 1, bytes: meta(0x58, [4, 2, 24, 8]) }];
  for (const tp of tempi) {
    const mpq = Math.round(60000000 / tp.bpm);
    conductor.push({ tick: tp.tick, volgorde: 2, bytes: meta(0x51, [(mpq >> 16) & 255, (mpq >> 8) & 255, mpq & 255]) });
  }
  const delen = [...kop, ...spoorChunk(conductor)];
  for (const sp of sporen) {
    const ev = [{ tick: 0, volgorde: 0, bytes: meta(0x03, tekstBytes(sp.naam)) }];
    for (const n of sp.noten) {
      const noot = Math.max(0, Math.min(127, n.noot));
      const vel = Math.max(1, Math.min(127, n.vel));
      ev.push({ tick: n.tick, volgorde: 2, bytes: [0x90 | sp.kanaal, noot, vel] });
      ev.push({ tick: n.tick + Math.max(1, n.duur), volgorde: 1, bytes: [0x80 | sp.kanaal, noot, 0] });
    }
    delen.push(...spoorChunk(ev));
  }
  return Uint8Array.from(delen);
}

// Leest een bestand van schrijfMidi terug (voor de toetsen): formaat, ppq, en per spoor naam, noten en tempo's.
export function leesMidi(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tekst = (o, n) => String.fromCharCode(...bytes.slice(o, o + n));
  if (tekst(0, 4) !== 'MThd') throw new Error('geen midi-bestand');
  const uit = { formaat: dv.getUint16(8), spoorAantal: dv.getUint16(10), ppq: dv.getUint16(12), sporen: [] };
  let o = 14;
  const leesVlq = (i) => {
    let d = 0;
    let b = bytes[i++];
    d = b & 0x7f;
    while (b & 0x80) { b = bytes[i++]; d = (d << 7) | (b & 0x7f); }
    return [d, i];
  };
  while (o < bytes.length) {
    if (tekst(o, 4) !== 'MTrk') throw new Error('spoor mist');
    const len = dv.getUint32(o + 4);
    let i = o + 8;
    const eind = i + len;
    const sp = { naam: '', noten: [], tempi: [] };
    let tick = 0;
    let status = 0;
    while (i < eind) {
      let d;
      [d, i] = leesVlq(i);
      tick += d;
      if (bytes[i] >= 0x80) status = bytes[i++];
      if (status === 0xff) {
        const type = bytes[i++];
        let l;
        [l, i] = leesVlq(i);
        const data = bytes.slice(i, i + l);
        i += l;
        if (type === 0x03) sp.naam = String.fromCharCode(...data);
        if (type === 0x51) sp.tempi.push({ tick, bpm: Math.round((60000000 / ((data[0] << 16) | (data[1] << 8) | data[2])) * 100) / 100 });
      } else if ((status & 0xf0) === 0x90 || (status & 0xf0) === 0x80) {
        const noot = bytes[i++];
        const vel = bytes[i++];
        if ((status & 0xf0) === 0x90 && vel > 0) sp.noten.push({ tick, noot, vel, kanaal: status & 15 });
      } else {
        i += 2;
      }
    }
    uit.sporen.push(sp);
    o = eind;
  }
  return uit;
}

// De noten van de keten per pad. patronen en keten zoals in de bank; een export neemt elke pad met slagen mee, ook een gedempte.
// Geeft { tempi, sporen, ticks } voor schrijfMidi. Een blok speelt op het tempo en de swing van zijn patroon.
export function midiVanKeten(patronen, keten, padNaam = (pad) => `Pad ${pad + 1}`) {
  const tempi = [];
  const perPad = new Map();
  let tick0 = 0;
  keten.blokken.forEach((b) => {
    const p = patronen[b.slot];
    tempi.push({ tick: tick0, bpm: p.bpm });
    for (let s = 0; s < b.lengte; s++) {
      const ps = s % PATROON_STAPPEN;
      // swing in ticks: de oneven stap schuift naar achteren, zoals de klok het doet
      const swingTicks = Math.round((swingOffset(s, p.bpm, p.swing) / stapDuur(p.bpm)) * TICKS_PER_STAP);
      // de lengte van de stap in ticks zoals hij klinkt (met swing): voor de slagen van een ratchet
      const lengteTicks = TICKS_PER_STAP + Math.round((swingOffset(s + 1, p.bpm, p.swing) / stapDuur(p.bpm)) * TICKS_PER_STAP) - swingTicks;
      for (let pad = 0; pad < p.sporen.length; pad++) {
        const v = p.sporen[pad][ps];
        if (v <= 0) continue;
        const toon = p.tonen?.[pad]?.[ps] || 0;
        if (!perPad.has(pad)) perPad.set(pad, []);
        // ratchet (1.11): elke slag een eigen noot, op gelijke afstand binnen de stap
        const r = Math.max(1, Math.min(4, Math.round(Number(p.ratchet?.[pad]?.[ps]) || 1)));
        for (let k = 0; k < r; k++) perPad.get(pad).push({ tick: tick0 + s * TICKS_PER_STAP + swingTicks + Math.round((k * lengteTicks) / r), toon, vel: v, r, lengteTicks });
      }
    }
    tick0 += b.lengte * TICKS_PER_STAP;
  });
  const sporen = [];
  for (const pad of [...perPad.keys()].sort((a, b) => a - b)) {
    const lijst = perPad.get(pad);
    const melodisch = lijst.some((n) => n.toon !== 0);
    sporen.push({
      naam: padNaam(pad),
      kanaal: melodisch ? 0 : 9,
      // een slag van een ratchet duurt hooguit zijn deel van de stap (zonder ratchet de oude duur: 1 is exact het oude bestand)
      noten: lijst.map((n) => ({ tick: n.tick, duur: n.r > 1 ? Math.max(1, Math.floor(n.lengteTicks / n.r) - (melodisch ? 0 : Math.floor(n.lengteTicks / n.r / 2))) : (melodisch ? TICKS_PER_STAP : TICKS_PER_STAP / 2), noot: melodisch ? MELODIE_GRONDTOON + n.toon : DRUM_BASIS + pad, vel: n.vel })),
    });
  }
  return { tempi, sporen, ticks: tick0 };
}
