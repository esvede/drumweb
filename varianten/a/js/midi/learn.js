// MIDI-learn: de koppeling tussen een hardware-knop en een knop op het scherm.
// Puur: krijgt geparseerde berichten, geeft acties terug. Node kan dit toetsen.
//
// Bericht: { type: 'cc' | 'note', kanaal: 0..15, nummer: 0..127, waarde: 0..127 }
//          { type: 'druk', kanaal, waarde }                  kanaaldruk (aftertouch, D0)
//          { type: 'transport', waarde: 'start' | 'stop' }    Play (FA) en Stop (FC)
// Controls: 'pad:0' .. 'pad:15', 'vol', 'toon', 'lengte', 'filter',
//           'pan', 'attack', 'tempo', 'swing', 'tape', 'galm', 'play', 'rec',
//           'fader:0' .. 'fader:23' (de faders: bank A 0 tot 7, B 8 tot 15, C 16 tot 23), 'herhaal:0' .. 'herhaal:7' (de verdeling van de herhaling).
// Een sleutel met kanaal '*' geldt voor elk kanaal (het profiel gebruikt dat).

export function sleutel(msg, kanaal = msg.kanaal) {
  return `${msg.type}:${kanaal}:${msg.nummer}`;
}

export function parseBericht(bytes) {
  if (!bytes || bytes.length < 1) return null;
  const st = bytes[0];
  // systeemberichten: alleen Play en Stop; spoelen (F2), de klok (F8) en de rest doen niets
  if (st === 0xfa) return { type: 'transport', waarde: 'start' };
  if (st === 0xfc) return { type: 'transport', waarde: 'stop' };
  if (st >= 0xf0) return null;
  if (bytes.length < 2) return null;
  const status = st & 0xf0;
  const kanaal = st & 0x0f;
  if (status === 0x90) return { type: 'note', kanaal, nummer: bytes[1], waarde: bytes[2] ?? 0 };
  if (status === 0x80) return { type: 'note', kanaal, nummer: bytes[1], waarde: 0 };
  if (status === 0xb0) return { type: 'cc', kanaal, nummer: bytes[1], waarde: bytes[2] ?? 0 };
  if (status === 0xd0) return { type: 'druk', kanaal, waarde: bytes[1] };
  return null;
}

// Het profiel voor de MPD32 op preset 17 (generiek), gemeten op het apparaat op 3-12 (alles op kanaal 1; hier op elk kanaal):
//   pads 1 tot 16   noot 36 tot 51
//   K1 tot K8       cc 3, 9, 14, 15, 16, 17, 18, 19    volume, toon, pan, lengte, filter, tape, galm, attack
//   F1 tot F8       cc 20 tot 27                        het volume van pad 1 tot 8
//   S1 tot S8       cc 28, 29, 30, 31, 35, 41, 46, 47   de verdeling van de herhaling (1/4 tot 1/32T)
// De Control Bank (gemeten 3-12, log 3): de bankknop stuurt zelf niets, elke bank heeft eigen cc's.
//   bank B: K cc 52 tot 55, 57 tot 60; F cc 61, 62, 63, 70 tot 74 (fader 8 tot 15)
//   bank C: K cc 83, 85 tot 91;        F cc 92 tot 95, 102 tot 105 (fader 16 tot 23)
// De knoppen doen op elke bank hetzelfde. Wie de fader leest, weet welke bank actief is (fader / 8).
// Leren overschrijft.
// De knoppen volgen de gekozen pad (zijn besluit 3-12): K1 volume, K2 toon, K3 pan, K4 lengte, K5 filter; K6 tot K8 als VOORSTEL tape, galm, attack.
// Tempo en swing staan op geen knop: een trillende knop mag het tempo nooit verschuiven. Drumweb heeft geen pan per pad: K3 doet daar niets.
export const KNOPPEN = ['vol', 'toon', 'pan', 'lengte', 'filter', 'tape', 'galm', 'attack'];
export const K_CC = [3, 9, 14, 15, 16, 17, 18, 19];
export const F_CC = [20, 21, 22, 23, 24, 25, 26, 27];
export const S_CC = [28, 29, 30, 31, 35, 41, 46, 47];
export const BANKEN = [
  { naam: 'A', k: K_CC, f: F_CC },
  { naam: 'B', k: [52, 53, 54, 55, 57, 58, 59, 60], f: [61, 62, 63, 70, 71, 72, 73, 74] },
  { naam: 'C', k: [83, 85, 86, 87, 88, 89, 90, 91], f: [92, 93, 94, 95, 102, 103, 104, 105] },
];
export function profielMPD32() {
  const b = {};
  for (let i = 0; i < 16; i++) b[`note:*:${36 + i}`] = `pad:${i}`;
  BANKEN.forEach((bank, n) => {
    bank.k.forEach((cc, i) => { b[`cc:*:${cc}`] = KNOPPEN[i]; });
    bank.f.forEach((cc, i) => { b[`cc:*:${cc}`] = `fader:${n * 8 + i}`; });
  });
  S_CC.forEach((cc, i) => { b[`cc:*:${cc}`] = `herhaal:${i}`; });
  return b;
}

// Het profiel van voor de meting (preset 1, niet nagemeten: cc 3, 9, 12 tot 17). Een bewaarde map met die standen is geen eigen keuze.
function oudProfiel() {
  const b = {};
  for (let i = 0; i < 16; i++) b[`note:*:${36 + i}`] = `pad:${i}`;
  const oud = ['vol', 'toon', 'lengte', 'filter', 'tempo', 'swing', 'tape', 'galm'];
  [3, 9, 12, 13, 14, 15, 16, 17].forEach((cc, i) => { b[`cc:*:${cc}`] = oud[i]; });
  return b;
}

// De dode zone tegen ruis (gemeten 3-12 op de MPD32: knoppen in rust trillen 1 tot 2, bij een harde padslag tot 4).
// Per cc-sleutel de laatste doorgelaten stand. Een nieuwe waarde telt als:
//  - hij minstens DREMPEL afwijkt van de laatste stand, of
//  - hij een beweging voortzet: dezelfde richting als de vorige doorgelaten stap, binnen VENSTER ms (zo voelt een echte draai direct), of
//  - hij een uiterste is (0 of 127) en anders dan de laatste stand, mits de knop al bewoog (of het een schakelaar is).
// De eerste waarde van een knop of fader is alleen zijn stand (geen actie). Alleen een schakelaar (S1 tot S8, play, rec,
// of een cc die nog niets doet en geleerd kan worden) telt ook met zijn eerste uiterste: die stuurt 127 of 0.
// Zo verschuift een losse 0 of 1 niets (gemeten 3-12: cc 60 en 90 stuurden 1, 0 en 1 zonder draai; nu K8 op bank B en K7 op bank C).
export const DREMPEL = 4;
export const VENSTER = 200;

export class MidiMap {
  constructor(bindings) {
    this.bindings = profielMPD32();
    if (bindings) {
      const oud = oudProfiel();
      for (const [k, c] of Object.entries(bindings)) {
        if (oud[k] === c || this.bindings[k] === c) continue; // een stand uit een profiel, geen eigen keuze
        this.bind(k, c);
      }
    }
    this.gewapend = null;
    this.standen = new Map(); // cc-sleutel -> { waarde, richting, tijd }
    // vaste aanslag (zijn besluit 3-12, standaard aan): elke aanslag op een pad speelt op vol volume, wat de pad ook meet.
    // Het volume regelt hij per pad en per kanaal. Uit: de velocity telt. Geldt ook als Full Level op het apparaat uit staat.
    this.vasteAanslag = true;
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

  // true als een cc-waarde telt (zie de dode zone hierboven)
  telt(msg, nu, schakelaar = false) {
    const k = sleutel(msg);
    const v = msg.waarde;
    const s = this.standen.get(k);
    const uiterste = v === 0 || v === 127;
    if (!s) { this.standen.set(k, { waarde: v, richting: 0, tijd: nu, bewoog: false }); return schakelaar && uiterste; }
    const d = v - s.waarde;
    if (d === 0) return false;
    const richting = d > 0 ? 1 : -1;
    const voortgezet = s.richting === richting && nu - s.tijd < VENSTER;
    if (Math.abs(d) >= DREMPEL || voortgezet || (uiterste && (s.bewoog || schakelaar))) {
      s.waarde = v; s.richting = richting; s.tijd = nu; s.bewoog = true;
      return true;
    }
    return false;
  }

  // Geeft terug wat er moet gebeuren:
  //  { soort: 'geleerd', control, sleutel }      een knop is gekoppeld
  //  { soort: 'pad', pad, velocity }             een pad slaan (velocity 0..1)
  //  { soort: 'padLos', pad }                    een pad is losgelaten (voor de herhaling)
  //  { soort: 'control', control, waarde }        een knop zetten (waarde 0..1)
  //  { soort: 'fader', fader, waarde }            een fader (0..23: bank A 0..7, B 8..15, C 16..23)
  //  { soort: 'herhaal', verdeling }              een schakelaar van de herhaling (0..7), elke druk
  //  { soort: 'druk', waarde }                    kanaaldruk 0..1
  //  { soort: 'transport', actie }                'start' of 'stop'
  //  { soort: 'toets', control }                  play of rec
  //  null                                         niets mee doen
  // nu: de tijd in ms (voor de dode zone); standaard de klok van de computer.
  verwerk(msg, nu = Date.now()) {
    if (!msg) return null;
    if (msg.type === 'transport') return { soort: 'transport', actie: msg.waarde };
    if (msg.type === 'druk') return { soort: 'druk', waarde: msg.waarde / 127 };
    if (msg.type === 'note' && msg.waarde === 0) {
      // note-off: alleen voor de herhaling (een pad loslaten); nooit leren
      const c = this.controlVoor(msg);
      return c && c.startsWith('pad:') ? { soort: 'padLos', pad: Number(c.slice(4)) } : null;
    }
    if (msg.type === 'cc') {
      const c = this.controlVoor(msg);
      const schakelaar = this.gewapend || !c || c.startsWith('herhaal:') || c === 'play' || c === 'rec';
      if (!this.telt(msg, nu, !!schakelaar)) return null;
    }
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
      return { soort: 'pad', pad: Number(control.slice(4)), velocity: this.vasteAanslag ? 1 : msg.waarde / 127 };
    }
    if (control.startsWith('fader:')) return { soort: 'fader', fader: Number(control.slice(6)), waarde: msg.waarde / 127 };
    if (control.startsWith('herhaal:')) return { soort: 'herhaal', verdeling: Number(control.slice(8)) };
    if (control === 'play' || control === 'rec') {
      if (msg.type === 'cc' && msg.waarde < 64) return null; // alleen de indruk, niet het loslaten
      return { soort: 'toets', control };
    }
    return { soort: 'control', control, waarde: msg.waarde / 127 };
  }

  toJSON() { return this.bindings; }
}
