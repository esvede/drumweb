// De keten: de navigator van Drumweb. Een korte stapel blokjes van boven naar onder; elk blokje is een patroon (slot A tot H) met een
// lengte van 8, 16 of 32 stappen. Een patroon heeft zestien stappen: een blok van 8 speelt de eerste acht, een blok van 32 speelt het
// patroon twee keer. Een korte stapel om mee te spelen, geen nummermaker en geen tijdlijn. Puur, zodat Node het kan toetsen.
import { stapDuur, swingOffset, ratchetTijden } from './scheduler.js';

// de slagen van een stap (ratchet, 1.11); hier en niet uit pattern.js, dat deze module zelf importeert
const ratchetVan = (p, pad, s) => Math.max(1, Math.min(4, Math.round(Number(p.ratchet?.[pad]?.[s]) || 1)));

export const LENGTES = [8, 16, 32];
export const MAX_BLOKKEN = 8;
export const PATROON_STAPPEN = 16;

export const nieuweKeten = (slot = 0) => ({ blokken: [{ slot, lengte: 16 }], lus: true });

// Leest een keten uit JSON en maakt hem heel: een blok krijgt een geldig slot en een geldige lengte, nooit meer dan acht blokken,
// nooit een lege keten.
export function valideerKeten(k, slots = 8) {
  const blokken = [];
  if (k && Array.isArray(k.blokken)) {
    for (const b of k.blokken) {
      if (blokken.length >= MAX_BLOKKEN) break;
      if (!b || typeof b !== 'object') continue;
      const slot = Math.round(Number(b.slot));
      const lengte = Number(b.lengte);
      blokken.push({
        slot: Number.isFinite(slot) ? Math.min(slots - 1, Math.max(0, slot)) : 0,
        lengte: LENGTES.includes(lengte) ? lengte : PATROON_STAPPEN,
      });
    }
  }
  if (!blokken.length) blokken.push({ slot: 0, lengte: PATROON_STAPPEN });
  return { blokken, lus: !(k && k.lus === false) };
}

export const totaal = (k) => k.blokken.reduce((som, b) => som + b.lengte, 0);

export function blokStart(k, i) {
  let start = 0;
  for (let j = 0; j < i && j < k.blokken.length; j++) start += k.blokken[j].lengte;
  return start;
}

// Waar zit de keten bij stap `abs` (een doorlopende teller van de klok) met een verschuiving (na een sprong)? Geeft de plek in de
// keten (pos), het blok, de stap in het blok (lokaal), de stap in het patroon (patroonStap, 0 tot 15) en het slot.
export function positie(k, abs, versch = 0) {
  const tot = totaal(k);
  const pos = (((abs + versch) % tot) + tot) % tot;
  let start = 0;
  for (let i = 0; i < k.blokken.length; i++) {
    const b = k.blokken[i];
    if (pos < start + b.lengte) {
      const lokaal = pos - start;
      return { pos, blok: i, lokaal, patroonStap: lokaal % PATROON_STAPPEN, slot: b.slot, lengte: b.lengte, begin: start };
    }
    start += b.lengte;
  }
  const b = k.blokken[0];
  return { pos: 0, blok: 0, lokaal: 0, patroonStap: 0, slot: b.slot, lengte: b.lengte, begin: 0 };
}

// De verschuiving waarmee stap `abs` op het begin van blok `i` valt.
export const verschuivingNaarBlok = (k, i, abs) => blokStart(k, i) - abs;

// Een stap is een plek waar een sprong of een slotwissel mag landen: het begin van een blok of de maatlijn van het patroon.
export const isMaatlijn = (p) => p.patroonStap === 0;

export function volgendeLengte(lengte, delta) {
  const i = Math.max(0, LENGTES.indexOf(lengte));
  return LENGTES[Math.min(LENGTES.length - 1, Math.max(0, i + delta))];
}

export const patroonLeeg = (p) => p.sporen.every((sp) => sp.every((v) => v === 0));

// Het eerste vrije slot voor een variatie: niet in de keten en zonder slagen. null als er geen is (dan wordt er niets overschreven).
export function vrijSlot(patronen, k) {
  const gebruikt = new Set(k.blokken.map((b) => b.slot));
  for (let i = 0; i < patronen.length; i++) if (!gebruikt.has(i) && patroonLeeg(patronen[i])) return i;
  return null;
}

// Alle slagen van de keten, `rondes` keer achter elkaar, met tijden vanaf nul. Elk blok speelt op het tempo en de swing van zijn eigen patroon.
// klinkt: pad -> bool (mute en solo). Geeft de slagen, de duur en per blok het begin en einde.
export function planKeten(patronen, k, rondes = 1, klinkt = null) {
  const events = [];
  const blokken = [];
  let t0 = 0;
  for (let r = 0; r < rondes; r++) {
    k.blokken.forEach((b, i) => {
      const p = patronen[b.slot];
      const d = stapDuur(p.bpm);
      for (let s = 0; s < b.lengte; s++) {
        const ps = s % PATROON_STAPPEN;
        const tijd = t0 + s * d + swingOffset(s, p.bpm, p.swing);
        for (let pad = 0; pad < p.sporen.length; pad++) {
          if (klinkt && !klinkt(pad)) continue;
          const v = p.sporen[pad][ps];
          if (v <= 0) continue;
          // ratchet (1.11): de slagen binnen de stap, op de lengte van de stap zoals hij klinkt (met swing)
          for (const [slag, dt] of ratchetTijden(s, p.bpm, p.swing, ratchetVan(p, pad, ps)).entries()) {
            events.push({ tijd: tijd + dt, pad, velocity: v / 127, stap: ps, toon: p.tonen?.[pad]?.[ps] || 0, blok: i, slot: b.slot, ronde: r, slag });
          }
        }
      }
      blokken.push({ blok: i, slot: b.slot, ronde: r, van: t0, tot: t0 + b.lengte * d, bpm: p.bpm });
      t0 += b.lengte * d;
    });
  }
  return { events, duur: t0, blokken };
}

// De duur van een ronde van de keten in seconden.
export function ketenDuur(patronen, k) {
  return k.blokken.reduce((som, b) => som + b.lengte * stapDuur(patronen[b.slot].bpm), 0);
}
