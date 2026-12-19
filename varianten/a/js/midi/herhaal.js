// De herhaling (note repeat) in software: de MPD32 krijgt geen klok, dus zijn eigen herhaling doet niets.
// Een vastgehouden pad herhaalt op de gekozen verdeling, op het raster van de klok. Puur: plan geeft de slagen met hun tijd
// op de audioklok, de aanroeper laat ze klinken (en schrijft ze bij opname in de stappen). Node kan dit toetsen.

// tellen: de lengte in kwartnoten (tellen)
export const VERDELINGEN = [
  { naam: '1/4', tellen: 1 },
  { naam: '1/4T', tellen: 2 / 3 },
  { naam: '1/8', tellen: 1 / 2 },
  { naam: '1/8T', tellen: 1 / 3 },
  { naam: '1/16', tellen: 1 / 4 },
  { naam: '1/16T', tellen: 1 / 6 },
  { naam: '1/32', tellen: 1 / 8 },
  { naam: '1/32T', tellen: 1 / 12 },
];

export function interval(verdeling, bpm) {
  return (VERDELINGEN[verdeling].tellen * 60) / bpm;
}

export class NootHerhaling {
  constructor() {
    this.verdeling = null;   // index in VERDELINGEN, of null (uit)
    this.gehouden = new Map(); // pad -> { velocity, anker, nu, volgende }
    this.vast = false;       // vaste aanslag: elke herhaling op vol volume, de kanaaldruk telt niet
    this.kracht = null;      // kanaaldruk 0..1 (null: de velocity van de aanslag)
  }

  // Een schakelaar: kiest de verdeling; dezelfde nog eens zet de herhaling uit.
  kies(i) {
    this.verdeling = this.verdeling === i ? null : i;
    for (const s of this.gehouden.values()) s.volgende = null; // het raster opnieuw uitrekenen
    return this.verdeling;
  }

  // Een pad ingedrukt op tijd nu (de aanslag zelf klinkt al gewoon). anker: een punt op het raster (de start van de klok,
  // of de aanslag zelf als de klok stilstaat).
  aan(pad, velocity, nu, { anker = nu } = {}) {
    this.gehouden.set(pad, { velocity, anker, nu, volgende: null });
    this.kracht = null;
  }

  los(pad) { this.gehouden.delete(pad); if (!this.gehouden.size) this.kracht = null; }
  // alle pads los (de controller is eruit getrokken: zijn note-offs komen nooit meer)
  allesLos() { this.gehouden.clear(); this.kracht = null; }
  druk(w) { this.kracht = !this.vast && w > 0 ? w : null; }
  actief() { return this.verdeling !== null && this.gehouden.size > 0; }

  // De herhalingen in [van, tot): { pad, velocity, tijd }. Elke tijd komt een keer (een volgend plan gaat verder).
  plan(van, tot, { bpm }) {
    const uit = [];
    if (this.verdeling === null) return uit;
    const d = interval(this.verdeling, bpm);
    for (const [pad, s] of this.gehouden) {
      if (s.volgende === null) {
        // het eerste rasterpunt na de aanslag, minstens een halve stap erna (anders klinkt de aanslag dubbel)
        const n = Math.floor((s.nu - s.anker) / d + 0.5) + 1;
        s.volgende = s.anker + n * d;
      }
      while (s.volgende < tot) {
        if (s.volgende >= van - 1e-9) uit.push({ pad, velocity: this.vast ? 1 : (this.kracht ?? s.velocity), tijd: s.volgende });
        s.volgende += d;
      }
    }
    return uit.sort((a, b) => a.tijd - b.tijd);
  }
}
