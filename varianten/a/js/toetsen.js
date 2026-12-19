// Het toetsenbord van Drumweb op een plek: elke knop heeft een toets, en de letter in de knop en de toetsenkaart (? of F1) komen uit deze
// tabel, zodat wat je ziet nooit anders is dan wat werkt. Puur (geen DOM), zodat Node het kan toetsen.
//
// Links de pads (vier rijen van vier), op de cijferrij de patronen A tot H, rechts de knoppen: elke letter van het alfabet doet iets.
// Een toets gaat op event.code (de plek op het toetsenbord), dus het werkt op elke indeling.

export const PADTOETS = {
  KeyZ: 0, KeyX: 1, KeyC: 2, KeyV: 3,
  KeyA: 4, KeyS: 5, KeyD: 6, KeyF: 7,
  KeyQ: 8, KeyW: 9, KeyE: 10, KeyR: 11,
  Digit1: 12, Digit2: 13, Digit3: 14, Digit4: 15,
};

// De patronen A tot H op de cijferrij na de pads.
export const SLOTCODES = ['Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal'];

// De draaiknoppen: een toets zet de knop in de hand (focus), daarna draaien de pijltjes omhoog en omlaag (shift is fijn, Home zet hem terug).
export const KNOPTOETSEN = {
  vol: 'KeyY', toon: 'KeyU', lengte: 'KeyI', filter: 'KeyO',
  start: 'KeyH', attack: 'KeyJ', decay: 'KeyK', release: 'KeyL',
  tempo: 'KeyB', swing: 'KeyN', tape: 'KeyM', galm: 'KeyP',
};

// groep: de kolom op de toetsenkaart. shift of ctrl: de toets telt alleen met die modifier (shiftOpt: shift maakt niet uit, de actie leest hem zelf).
// houd: de actie duurt zolang de toets ingedrukt is.
export const ACTIES = [
  { id: 'speel', code: 'Space', groep: 'spelen' },
  { id: 'opname', code: 'Enter', groep: 'spelen' },
  { id: 'stop', code: 'Escape', groep: 'spelen' },
  { id: 'wis', code: 'Backspace', groep: 'spelen', shiftOpt: true },
  { id: 'toon', code: 'KeyT', groep: 'spelen' },
  { id: 'fill', code: 'KeyG', groep: 'spelen', houd: true },
  { id: 'metro', code: 'Slash', groep: 'spelen' },
  { id: 'tik', code: 'KeyT', shift: true, groep: 'spelen' },
  { id: 'leer', code: 'KeyL', shift: true, groep: 'spelen' },
  { id: 'vast', code: 'KeyH', shift: true, groep: 'spelen' },
  { id: 'klankVorige', code: 'Comma', groep: 'pads' },
  { id: 'klankVolgende', code: 'Period', groep: 'pads' },
  { id: 'muteer', code: 'Semicolon', groep: 'pads' },
  { id: 'solo', code: 'Quote', groep: 'pads' },
  { id: 'stapLinks', code: 'ArrowLeft', groep: 'stappen' },
  { id: 'stapRechts', code: 'ArrowRight', groep: 'stappen' },
  { id: 'stapOmhoog', code: 'ArrowUp', groep: 'stappen', shiftOpt: true },
  { id: 'stapOmlaag', code: 'ArrowDown', groep: 'stappen', shiftOpt: true },
  { id: 'blokVorige', code: 'BracketLeft', groep: 'keten' },
  { id: 'blokVolgende', code: 'BracketRight', groep: 'keten' },
  { id: 'blokKopie', code: 'Insert', groep: 'keten' },
  { id: 'blokWeg', code: 'Delete', groep: 'keten' },
  { id: 'blokLanger', code: 'PageUp', groep: 'keten' },
  { id: 'blokKorter', code: 'PageDown', groep: 'keten' },
  { id: 'ketenLus', code: 'End', groep: 'keten' },
  { id: 'ongedaan', code: 'KeyZ', ctrl: true, groep: 'bestand' },
  { id: 'opnieuw', code: 'KeyZ', ctrl: true, shift: true, groep: 'bestand' },
  { id: 'jsonUit', code: 'KeyJ', shift: true, groep: 'bestand' },
  { id: 'jsonIn', code: 'KeyI', shift: true, groep: 'bestand' },
  { id: 'wav', code: 'KeyB', shift: true, groep: 'bestand' },
  { id: 'daw', code: 'KeyM', shift: true, groep: 'bestand' },
  { id: 'eigen', code: 'KeyO', shift: true, groep: 'bestand' },
  { id: 'kitKlank', code: 'KeyK', shift: true, groep: 'bestand' },
  { id: 'kitVolgende', code: 'Backslash', groep: 'kit' },
  { id: 'kitVorige', code: 'Backslash', shift: true, groep: 'kit' },
  { id: 'kitLaad', code: 'Enter', shift: true, groep: 'kit' },
  { id: 'volscherm', code: 'Backquote', groep: 'kit' },
  { id: 'hulp', code: 'F1', groep: 'kit' },
  ...Object.entries(KNOPTOETSEN).map(([naam, code]) => ({ id: `knop:${naam}`, code, groep: 'knoppen' })),
];

// De toets die ook meetelt (zonder eigen plek op de kaart): een vraagteken voor de hulp, Ctrl+Y voor opnieuw.
export const ALIASSEN = [
  { id: 'hulp', code: 'Slash', shift: true },
  { id: 'opnieuw', code: 'KeyY', ctrl: true },
];

const SPECIAAL = {
  Space: 'Space', Enter: 'Enter', Backspace: 'Bksp', Escape: 'Esc', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'",
  BracketLeft: '[', BracketRight: ']', Backslash: '\\', Backquote: '`', Minus: '-', Equal: '=',
  Insert: 'Ins', Delete: 'Del', PageUp: 'PgUp', PageDown: 'PgDn', End: 'End',
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
};

// De tekst van een toets zoals hij in een knop staat: Z, 5, Space, ^Z (ctrl), ⇧B (shift).
export function codeLabel(code) {
  if (SPECIAAL[code]) return SPECIAAL[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  return code; // F1 tot F12
}

export function toetsLabel(a) {
  return `${a.ctrl ? '^' : ''}${a.shift ? '⇧' : ''}${codeLabel(a.code)}`;
}

const perId = new Map(ACTIES.map((a) => [a.id, a]));
export const actieVan = (id) => perId.get(id) || null;
export const labelVan = (id) => {
  const a = perId.get(id);
  return a ? toetsLabel(a) : '';
};
export const padLabel = (pad) => codeLabel(Object.keys(PADTOETS).find((c) => PADTOETS[c] === pad));
export const slotLabel = (slot) => codeLabel(SLOTCODES[slot]);
export const knopLabel = (naam) => codeLabel(KNOPTOETSEN[naam]);

// Welke actie hoort bij deze toets? e: { code, shiftKey, ctrlKey, metaKey, altKey }. null als er geen is.
export function vindActie(e) {
  if (e.altKey) return null;
  const ctrl = !!(e.ctrlKey || e.metaKey);
  for (const a of [...ACTIES, ...ALIASSEN]) {
    if (a.code !== e.code) continue;
    if (!!a.ctrl !== ctrl) continue;
    if (!a.shiftOpt && !!a.shift !== !!e.shiftKey) continue;
    return a;
  }
  return null;
}
