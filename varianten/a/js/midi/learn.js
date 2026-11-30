// MIDI-learn: de koppeling tussen een hardware-knop en een knop op het scherm.
// Puur: krijgt geparseerde berichten, geeft acties terug. Node kan dit toetsen.
//
// Bericht: { type: 'cc' | 'note', kanaal: 0..15, nummer: 0..127, waarde: 0..127 }
// Controls: 'pad:0' .. 'pad:15', 'vol', 'toon', 'lengte', 'filter',
//           'tempo', 'swing', 'tape', 'galm', 'play', 'rec'.
// Een sleutel met kanaal '*' geldt voor elk kanaal (het profiel gebruikt dat).

export function sleutel(msg, kanaal = msg.kanaal) {
  return `${msg.type}:${kanaal}:${msg.nummer}`;
}

export function parseBericht(bytes) {
  if (!bytes || bytes.length < 2) return null;
  const status = bytes[0] & 0xf0;
  const kanaal = bytes[0] & 0x0f;
  if (status === 0x90) return { type: 'note', kanaal, nummer: bytes[1], waarde: bytes[2] ?? 0 };
  if (status === 0x80) return { type: 'note', kanaal, nummer: bytes[1], waarde: 0 };
  if (status === 0xb0) return { type: 'cc', kanaal, nummer: bytes[1], waarde: bytes[2] ?? 0 };
  return null;
}

// Het profiel voor de MPD32: pads op noot 36 tot 51 (pad 1 is noot 36), op elk kanaal.
// De CC-nummers van de knoppen K1 tot K8 zijn de fabrieksinstelling van preset 1 zoals
// ik die ken (3, 9, 12 tot 17); dat is NIET nagemeten op het apparaat. Leren overschrijft.
export function profielMPD32() {
  const b = {};
  for (let i = 0; i < 16; i++) b[`note:*:${36 + i}`] = `pad:${i}`;
  const knoppen = ['vol', 'toon', 'lengte', 'filter', 'tempo', 'swing', 'tape', 'galm'];
  [3, 9, 12, 13, 14, 15, 16, 17].forEach((cc, i) => { b[`cc:*:${cc}`] = knoppen[i]; });
  return b;
}

export class MidiMap {
  constructor(bindings) {
    this.bindings = { ...(bindings || profielMPD32()) };
    this.gewapend = null;
  }

  wapen(control) { this.gewapend = control; }
  ontwapen() { this.gewapend = null; }

  // Een hardware-knop stuurt een control; een control heeft hooguit een hardware-knop.
  bind(sleutelTekst, control) {
    for (const k of Object.keys(this.bindings)) {
      if (this.bindings[k] === control) delete this.bindings[k];
    }
    this.bindings[sleutelTekst] = control;
  }

  controlVoor(msg) {
    return this.bindings[sleutel(msg)] ?? this.bindings[sleutel(msg, '*')] ?? null;
  }

  // Geeft terug wat er moet gebeuren:
  //  { soort: 'geleerd', control, sleutel }      een knop is gekoppeld
  //  { soort: 'pad', pad, velocity }             een pad slaan (velocity 0..1)
  //  { soort: 'control', control, waarde }        een knop zetten (waarde 0..1)
  //  { soort: 'toets', control }                  play of rec
  //  null                                         niets mee doen
  verwerk(msg) {
    if (!msg) return null;
    if (msg.type === 'note' && msg.waarde === 0) return null; // note-off: one-shots negeren
    if (this.gewapend) {
      const control = this.gewapend;
      const k = sleutel(msg);
      this.bind(k, control);
      this.gewapend = null;
      return { soort: 'geleerd', control, sleutel: k };
    }
    const control = this.controlVoor(msg);
    if (!control) return null;
    if (control.startsWith('pad:')) {
      if (msg.waarde === 0) return null;
      return { soort: 'pad', pad: Number(control.slice(4)), velocity: msg.waarde / 127 };
    }
    if (control === 'play' || control === 'rec') {
      if (msg.type === 'cc' && msg.waarde < 64) return null; // alleen de indruk, niet het loslaten
      return { soort: 'toets', control };
    }
    return { soort: 'control', control, waarde: msg.waarde / 127 };
  }

  toJSON() { return this.bindings; }
}
