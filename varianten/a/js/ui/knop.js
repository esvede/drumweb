// Een draaiknop: slepen (verticaal), scrollen, dubbelklik voor de standaard,
// pijltjestoetsen met focus. Shift maakt alles fijn. In leermodus wapent een klik de knop.

const SPAN = 270; // graden boog
const START = -135;

function punt(cx, cy, r, graden) {
  const a = (graden * Math.PI) / 180;
  return [cx + r * Math.sin(a), cy - r * Math.cos(a)];
}

function boog(cx, cy, r, a0, a1) {
  if (Math.abs(a1 - a0) < 0.01) return '';
  const [x0, y0] = punt(cx, cy, r, a0);
  const [x1, y1] = punt(cx, cy, r, a1);
  const groot = Math.abs(a1 - a0) > 180 ? 1 : 0;
  const richting = a1 > a0 ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${groot} ${richting} ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

export class Knop {
  static teller = 0;

  constructor(el, spec) {
    this.el = el;
    this.spec = spec;
    this.waarde = spec.standaard;
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 64 64');
    const gid = `kap-${++Knop.teller}`;
    svg.innerHTML = `
      <defs>
        <radialGradient id="${gid}" cx="40%" cy="30%" r="75%">
          <stop offset="0" stop-color="#43444c"/>
          <stop offset="0.6" stop-color="#2f3036"/>
          <stop offset="1" stop-color="#1f2024"/>
        </radialGradient>
      </defs>
      ${spec.bipolair ? '<line class="knop-tik" x1="32" y1="0" x2="32" y2="3"/>' : ''}
      <path class="knop-spoor" d="${boog(32, 32, 28, START, START + SPAN)}"/>
      <path class="knop-boog"/>
      <circle class="knop-kap" cx="32" cy="32" r="22" fill="url(#${gid})"/>
      <circle class="knop-rand" cx="32" cy="32" r="22"/>
      <line class="knop-wijzer" x1="32" y1="22" x2="32" y2="12"/>
      ${spec.toets ? `<text class="knop-toets" x="32" y="37" text-anchor="middle">${spec.toets}</text>` : ''}`;
    el.appendChild(svg);
    this.boogEl = svg.querySelector('.knop-boog');
    this.wijzer = svg.querySelector('.knop-wijzer');
    el.setAttribute('aria-valuemin', spec.min);
    el.setAttribute('aria-valuemax', spec.max);
    this.teken();
    this.koppel();
  }

  genormaliseerd() {
    return (this.waarde - this.spec.min) / (this.spec.max - this.spec.min);
  }

  zetGenormaliseerd(n, bron) {
    const { min, max } = this.spec;
    n = Math.min(1, Math.max(0, n));
    this.zet(min + n * (max - min), { bron });
  }

  zet(v, { stil = false, bron = 'code' } = {}) {
    const { min, max, stap } = this.spec;
    v = Math.min(max, Math.max(min, v));
    if (stap) v = Math.round(v / stap) * stap;
    if (stap && stap >= 1) v = Math.round(v);
    const veranderd = v !== this.waarde;
    this.waarde = v;
    this.teken();
    if (!stil && veranderd) this.spec.onChange?.(v, bron);
    if (!stil && !veranderd && bron !== 'code') this.spec.onAanraking?.(v);
  }

  teken() {
    const n = this.genormaliseerd();
    const hoek = START + n * SPAN;
    if (this.spec.bipolair) this.boogEl.setAttribute('d', boog(32, 32, 28, 0, hoek));
    else this.boogEl.setAttribute('d', boog(32, 32, 28, START, hoek));
    this.wijzer.setAttribute('transform', `rotate(${hoek.toFixed(2)} 32 32)`);
    this.el.setAttribute('aria-valuenow', this.waarde);
    this.el.setAttribute('aria-valuetext', this.spec.format ? this.spec.format(this.waarde) : String(this.waarde));
  }

  koppel() {
    const el = this.el;
    let startY = 0;
    let startN = 0;
    let fijn = false;
    el.addEventListener('pointerdown', (e) => {
      if (this.spec.leren?.()) {
        e.preventDefault();
        this.spec.onLeer?.();
        return;
      }
      e.preventDefault();
      el.focus({ preventScroll: true });
      el.setPointerCapture(e.pointerId);
      el.classList.add('actief');
      startY = e.clientY;
      startN = this.genormaliseerd();
      fijn = e.shiftKey;
      this.spec.onAanraking?.(this.waarde);
    });
    el.addEventListener('pointermove', (e) => {
      if (!el.classList.contains('actief')) return;
      const dy = startY - e.clientY;
      const schaal = (fijn || e.shiftKey) ? 2000 : 200;
      this.zetGenormaliseerd(startN + dy / schaal, 'muis');
    });
    const los = (e) => {
      if (!el.classList.contains('actief')) return;
      el.classList.remove('actief');
      try { el.releasePointerCapture(e.pointerId); } catch (err) { /* al los */ }
    };
    el.addEventListener('pointerup', los);
    el.addEventListener('pointercancel', los);
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      const richting = e.deltaY < 0 ? 1 : -1;
      if (this.spec.stap) {
        // een knop met hele stappen (toon, swing, tempo) beweegt minstens een stap per wielklik, anders blijft hij op zijn plek hangen
        const { min, max, stap } = this.spec;
        const stappen = e.shiftKey ? 1 : Math.max(1, Math.round((0.02 * (max - min)) / stap));
        this.zet(this.waarde + richting * stappen * stap, { bron: 'wiel' });
        return;
      }
      const d = richting * (e.shiftKey ? 0.004 : 0.02);
      this.zetGenormaliseerd(this.genormaliseerd() + d, 'wiel');
    }, { passive: false });
    el.addEventListener('dblclick', () => this.zet(this.spec.standaard, { bron: 'reset' }));
    el.addEventListener('keydown', (e) => {
      let d = 0;
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') d = 1;
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') d = -1;
      else if (e.key === 'Home') { this.zet(this.spec.standaard, { bron: 'toets' }); e.preventDefault(); return; }
      else return;
      e.preventDefault();
      if (this.spec.stap) {
        // hele stappen (toon, swing, tempo): een stap per druk, shift tien stappen (een afgeronde 1 procent bleef anders op zijn plek)
        this.zet(this.waarde + d * this.spec.stap * (e.shiftKey ? 10 : 1), { bron: 'toets' });
        return;
      }
      this.zetGenormaliseerd(this.genormaliseerd() + d * 0.01 * (e.shiftKey ? 10 : 1), 'toets');
    });
  }
}
