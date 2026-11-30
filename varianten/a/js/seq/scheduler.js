// De klok van de groovebox: een lookahead-scheduler.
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
  }

  start(nu) {
    this.loopt = true;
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
      uit.push({ stap, tijd: this.volgendeTijd + swingOffset(stap, this.bpm, this.swing) });
      this.volgendeTijd += d;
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
