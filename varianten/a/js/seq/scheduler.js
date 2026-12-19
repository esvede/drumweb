// De klok van Drumweb: een lookahead-scheduler.
// Puur, zonder DOM of AudioContext, zodat Node hem kan toetsen.
// Patroon: "A Tale of Two Clocks". Een timer kijkt elke ~25 ms vooruit
// en plant alle stappen die binnen de lookahead vallen op de audioklok.

export function stapDuur(bpm) {
  return 60 / bpm / 4;
}

// MPC-stijl swing: 50 is recht, 66 is triolen-gevoel, 75 is het uiterste.
// Alleen de oneven zestienden (de "en") schuiven naar achteren.
export function swingOffset(stap, bpm, swing) {
  if (stap % 2 === 0) return 0;
  return ((swing - 50) / 100) * 2 * stapDuur(bpm);
}

// De lengte van een stap zoals hij klinkt: van zijn begin tot het begin van de volgende. Met swing is een even stap langer en een oneven
// stap korter (de "en" schuift naar achteren); zonder swing is elke stap een zestiende.
export function stapLengte(stap, bpm, swing) {
  return stapDuur(bpm) + swingOffset(stap + 1, bpm, swing) - swingOffset(stap, bpm, swing);
}

// Ratchet (1.11): een stap speelt n slagen (1 tot 4) binnen zijn eigen lengte, op gelijke afstand. Geeft de tijden vanaf het begin van de
// stap. De slagen delen de stap zoals hij klinkt (met swing), dus de laatste slag valt nooit voorbij de volgende stap.
export function ratchetTijden(stap, bpm, swing, n = 1) {
  const r = Math.max(1, Math.min(4, Math.round(Number(n) || 1)));
  const l = stapLengte(stap, bpm, swing);
  return Array.from({ length: r }, (_, k) => (k * l) / r);
}

export class Scheduler {
  constructor({ bpm = 88, swing = 54, stappen = 16, lookahead = 0.1, aanloop = 0.05 } = {}) {
    this.bpm = bpm;
    this.swing = swing;
    this.stappen = stappen;
    this.lookahead = lookahead;
    this.aanloop = aanloop;
    this.loopt = false;
    this.volgendeStap = 0;
    this.volgendeTijd = 0;
    // Een hook die voor elke stap, in volgorde, het tempo en de swing van die stap geeft: planStap(stap) levert { bpm, swing, ... } (dat komt mee in
    // de gebeurtenis als info) of { einde: true } (dan stopt de klok en staat het einde in eindTijd). Zo wisselt het tempo bij een blok precies op
    // de stapgrens en klopt de duur van elke stap. Zonder hook loopt alles op het tempo van de klok zelf.
    this.planStap = null;
    this.eindTijd = null;
  }

  start(nu) {
    this.loopt = true;
    this.eindTijd = null;
    this.volgendeStap = 0;
    this.volgendeTijd = nu + this.aanloop;
  }

  stop() {
    this.loopt = false;
  }

  // Geeft alle stappen terug die voor (nu + lookahead) moeten klinken,
  // met hun tijd op de audioklok. Roep dit elke timer-tik aan.
  advance(nu) {
    const uit = [];
    if (!this.loopt) return uit;
    const d = stapDuur(this.bpm);

    // Achterstand (tab op de achtergrond): spring bij in plaats van een salvo te spelen.
    if (this.volgendeTijd < nu - 0.25) {
      const n = Math.ceil((nu - this.volgendeTijd) / d);
      this.volgendeStap = (this.volgendeStap + n) % this.stappen;
      this.volgendeTijd += n * d;
    }

    while (this.volgendeTijd < nu + this.lookahead) {
      const stap = this.volgendeStap;
      let info = null;
      if (this.planStap) {
        info = this.planStap(stap);
        if (info && info.einde) { this.loopt = false; this.eindTijd = this.volgendeTijd; break; }
        if (info) { this.bpm = info.bpm; this.swing = info.swing; }
      }
      uit.push({ stap, tijd: this.volgendeTijd + swingOffset(stap, this.bpm, this.swing), info });
      this.volgendeTijd += stapDuur(this.bpm);
      this.volgendeStap = (stap + 1) % this.stappen;
    }
    return uit;
  }

  // De stap die het dichtst bij "nu" ligt: voor het kwantiseren van een opname.
  dichtsteStap(nu) {
    const d = stapDuur(this.bpm);
    const k = Math.round((this.volgendeTijd - nu) / d);
    return (((this.volgendeStap - k) % this.stappen) + this.stappen) % this.stappen;
  }
}
