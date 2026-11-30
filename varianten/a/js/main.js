// Drumweb, "het instrument": een apparaat op het scherm.
// Dit bestand verbindt klok, klank, pads, knoppen, MIDI en bestanden met de DOM.
import { Scheduler } from './seq/scheduler.js';
import {
  PADS, STAPPEN, SLOTS, SLOTNAMEN, nieuweBank, valideerBank, kloon,
  spoorHeeftInhoud, planLoop, loopDuur, toonVanPad, klemToon,
} from './seq/pattern.js';
import { MidiMap, profielMPD32 } from './midi/learn.js';
import { verbindMidi } from './midi/midi.js';
import { Engine, filterNaarHz, lengteNaarSeconden } from './audio/engine.js';
import {
  synthLijst, synthBuffers, warmSynthOp, standaardIndeling, laadKitLijst, decodeer, korteNaam, KIT_PAD,
  KITS, gekozenKit, kiesKit,
} from './audio/kit.js';
import { audioBufferDeelNaarWav, leesWavKop, leesSample } from './export/wav.js';
import { Knop } from './ui/knop.js';
import { laad, bewaar } from './store.js';
import { t, pasPaginaToe, kiesTaal, huidigeTaal, heeftTekst, TALEN, STANDAARD_TAAL } from './teksten.js';
import {
  MAX_BYTES, MAX_SECONDEN, MAX_TOTAAL, isGeluidsbestand, klankNaam, inhoudsId, leesAlleEigen, bewaarEigen, wisEigen,
} from './eigen.js';

const WORKLET_URL = new URL('../worklet/tape.js', import.meta.url);
const $ = (id) => document.getElementById(id);

// De taal staat vast voor alles wat hierna loopt: Engels, tenzij de taalknop Nederlands bewaarde.
kiesTaal(laad('taal', STANDAARD_TAAL));

// De klanknaam en de soort zoals het scherm ze toont: de ingebouwde synthklanken en de soorten hebben een naam per taal,
// de namen uit een kit en van eigen bestanden zijn data en blijven zoals ze zijn.
const synthIndex = (k) => (k.bron === 'synth' && /^synth:\d+$/.test(k.id) ? Number(k.id.slice(6)) : -1);
const klankTitel = (k) => (synthIndex(k) >= 0 ? t(`synth.${synthIndex(k)}`) : k.naam);
const klankKort = (k) => (synthIndex(k) >= 0 ? t(`synth.${synthIndex(k)}`) : korteNaam(k));
const soortTitel = (k) => (heeftTekst(`soort.${k.soort}`) ? t(`soort.${k.soort}`) : k.soort);
const patroonNaam = (p) => (p.naam === 'leeg' ? t('slot.leeg') : p.naam);

// ---------- toestand ----------
let bank;
try { bank = valideerBank(laad('bank', null) ?? nieuweBank()); } catch (e) { bank = nieuweBank(); }

const T = {
  slot: Math.min(SLOTS - 1, Math.max(0, laad('slot', 0) | 0)),
  pad: 0,
  speelt: false,
  rec: false,
  toonmodus: false,
  leren: false,
  aan: false,
  gewapend: null,
};
const patroon = () => bank.patronen[T.slot];

// De bibliotheek: alle klanken (kit en synth) op id, en de standaardindeling van zestien pads.
const synth = synthLijst();
const bibliotheek = { kit: null, eigen: [], perId: new Map(synth.map((k) => [k.id, k])) };
let indeling = standaardIndeling([], synth);
let kitBelofte = null;     // kit.json gelezen (metadata)
let kitKlaarBelofte = null; // de zestien padklanken gedecodeerd
let eigenBelofte = Promise.resolve(); // de eigen klanken uit de browseropslag gelezen

let ctx = null;
let engine = null;
let klaarBelofte = null;
const scheduler = new Scheduler({ bpm: patroon().bpm, swing: patroon().swing });
let timer = null;
const uiRij = [];
const midiMap = new MidiMap(laad('midimap', null));

// Het bewaren in de browser: een rustig teken boven de stappenrij laat zien wat er met je werk is.
let bewaarTimer = null;
let bewaardStand = laad('bank', null) ? 'ja' : 'demo';
function tekenBewaard() {
  const led = $('led-bewaard');
  led.classList.toggle('aan', bewaardStand === 'ja');
  led.classList.toggle('wacht', bewaardStand === 'wacht');
  led.classList.toggle('fout', bewaardStand === 'mislukt');
  $('bewaard').dataset.stand = bewaardStand;
  $('bewaard-tekst').textContent = t(`bewaard.${bewaardStand}`);
}
function bewaarBank() {
  bewaardStand = bewaar('bank', bank) ? 'ja' : 'mislukt';
  tekenBewaard();
}
function planBewaar() {
  clearTimeout(bewaarTimer);
  if (bewaardStand !== 'wacht') { bewaardStand = 'wacht'; tekenBewaard(); }
  bewaarTimer = setTimeout(bewaarBank, 250);
}

function alleKlanken() {
  return [...(bibliotheek.kit ? bibliotheek.kit.lijst : []), ...synth, ...bibliotheek.eigen];
}

// ---------- eigen klanken ----------
function eigenKlankUitRecord(rec) {
  return { id: rec.id, naam: rec.naam, bestand: rec.bestand, soort: 'eigen', loop: false, bpm: null, buffer: null, bron: 'eigen', bytes: rec.bytes, grootte: rec.grootte };
}

function voegEigenToe(k) {
  if (bibliotheek.perId.has(k.id)) return bibliotheek.perId.get(k.id);
  bibliotheek.eigen.push(k);
  bibliotheek.perId.set(k.id, k);
  return k;
}

function leesEigenUitOpslag() {
  eigenBelofte = leesAlleEigen().then((lijst) => {
    for (const rec of lijst) if (rec && rec.id && rec.bytes) voegEigenToe(eigenKlankUitRecord(rec));
    if (lijst.length) { padsNaarEngine(); tekenPadNamen(); tekenScherm(); }
  });
  return eigenBelofte;
}

// Zorgt dat een klank een buffer heeft: kitklanken via hun url, eigen klanken uit hun bewaarde bytes.
async function zorgBuffer(k) {
  if (!k || k.buffer || !ctx) return k ? k.buffer : null;
  if (k.url) { await decodeer(ctx, [k]); return k.buffer; }
  if (k.bytes) k.buffer = await ctx.decodeAudioData(k.bytes.slice(0));
  return k.buffer;
}

function eigenGebruikt() {
  return bank.patronen.some((p) => p.pads.some((pp) => pp.klank && pp.klank.startsWith('eigen:')));
}

// Een bestand wordt de klank van een pad (voor het huidige patroon). Geeft { ok, melding } terug en laat
// bij een mislukking alles zoals het was, met een rustige melding op het scherm.
async function laadEigenBestand(bestand, padIndex = T.pad) {
  const mislukt = (sleutel, params) => { const melding = t(sleutel, params); toonParam(melding); return { ok: false, melding }; };
  if (!bestand) return mislukt('eigen.sleep');
  if (!isGeluidsbestand(bestand)) return mislukt('eigen.type');
  if (bestand.size === 0) return mislukt('eigen.leeg');
  if (bestand.size > MAX_BYTES) return mislukt('eigen.groot', { max: MAX_BYTES / 1024 / 1024 });
  let bytes;
  try { bytes = await bestand.arrayBuffer(); } catch (e) { return mislukt('eigen.kapot'); }
  if (!T.aan) aanzetten();
  let buffer;
  try { buffer = await ctx.decodeAudioData(bytes.slice(0)); } catch (e) { return mislukt('eigen.kapot'); }
  if (!buffer || buffer.length === 0) return mislukt('eigen.kapot');
  if (buffer.duration > MAX_SECONDEN) return mislukt('eigen.lang', { max: MAX_SECONDEN });

  const id = `eigen:${await inhoudsId(bytes)}`;
  let k = bibliotheek.perId.get(id);
  let bewaard = true;
  if (!k) {
    const totaal = bibliotheek.eigen.reduce((som, e) => som + (e.grootte || 0), 0);
    if (totaal + bestand.size > MAX_TOTAAL) return mislukt('eigen.vol');
    const rec = { id, naam: klankNaam(bestand.name), bestand: bestand.name, grootte: bestand.size, bytes, gemaakt: Date.now() };
    bewaard = await bewaarEigen(rec);
    k = voegEigenToe(eigenKlankUitRecord(rec));
  }
  k.buffer = buffer;

  const pp = patroon().pads[padIndex];
  pp.klank = id;
  engine?.zetKlank(padIndex, k);
  if (T.pad !== padIndex) kiesPad(padIndex);
  tekenPadNamen();
  tekenScherm();
  const params = { pad: padIndex + 1, naam: klankTitel(k), slot: SLOTNAMEN[T.slot] };
  const melding = t(bewaard ? 'eigen.gezet' : 'eigen.nietBewaard', params);
  toonParam(melding);
  planBewaar();
  const hoor = () => { engine.trigger(padIndex, 0.8, 0); lichtPad(padIndex, 0.8); };
  if (engine && engine.klaar) hoor(); else klaarBelofte?.then(hoor);
  return { ok: true, melding, id, bewaard };
}

// Terug naar de klank van de kit. Met shift gaat de eigen klank ook uit je eigen klanken.
async function eigenTerug(weghalen) {
  const k = klankVoorPad(T.pad);
  if (k.bron !== 'eigen') { toonParam(t('eigen.alKit', { pad: T.pad + 1 })); return; }
  if (weghalen) {
    for (const p of bank.patronen) for (const pp of p.pads) if (pp.klank === k.id) pp.klank = null;
    bibliotheek.eigen = bibliotheek.eigen.filter((e) => e !== k);
    bibliotheek.perId.delete(k.id);
    await wisEigen(k.id);
    padsNaarEngine();
    toonParam(t('eigen.weg', { naam: k.naam }));
  } else {
    patroon().pads[T.pad].klank = null;
    padsNaarEngine();
    toonParam(t('eigen.terug', { pad: T.pad + 1, naam: klankTitel(klankVoorPad(T.pad)) }));
  }
  tekenPadNamen();
  tekenScherm();
  planBewaar();
}

function eigenStatus() {
  return {
    eigen: bibliotheek.eigen.map((k) => ({ id: k.id, naam: k.naam, heeftBuffer: !!k.buffer, duur: k.buffer ? k.buffer.duration : null })),
    pads: patroon().pads.map((pp, i) => ({ pad: i, klank: pp.klank, bron: klankVoorPad(i).bron, heeftBuffer: !!klankVoorPad(i).buffer })),
  };
}

function klankVoorPad(i) {
  const id = patroon().pads[i].klank;
  if (id && bibliotheek.perId.has(id)) return bibliotheek.perId.get(id);
  return indeling[i];
}

function registreerKlank(k) { bibliotheek.perId.set(k.id, k); }

function padsNaarEngine() {
  if (!engine) return;
  for (let i = 0; i < PADS; i++) engine.zetKlank(i, klankVoorPad(i));
}

// ---------- scherm ----------
function toonParam(tekst) { $('s-param').textContent = tekst; }

function tekenScherm() {
  const p = patroon();
  const k = klankVoorPad(T.pad);
  $('s-slot').textContent = SLOTNAMEN[T.slot];
  $('s-naam').textContent = patroonNaam(p);
  $('s-tempo').textContent = p.bpm;
  $('s-swing').textContent = p.swing;
  $('s-pad').textContent = T.pad + 1;
  $('s-klank').textContent = klankTitel(k);
  $('s-bron').textContent = k.bron === 'eigen' ? t('bron.eigen') : `${soortTitel(k)}  ${t(`bron.${k.bron}`)}`;
  $('b-kit').disabled = k.bron !== 'eigen';
  tekenStappenKop();
}

// De regel boven de stappenrij: bij welke pad de stappen horen, en wat opnemen nu doet.
function tekenStappenKop() {
  const k = klankVoorPad(T.pad);
  const naam = klankKort(k);
  $('stappen-titel').textContent = t(T.toonmodus ? 'stappen.titelToon' : 'stappen.titel', { pad: T.pad + 1, klank: naam.charAt(0).toUpperCase() + naam.slice(1) });
  $('stappen-hint').textContent = t(!T.rec ? 'opname.uit' : T.speelt ? 'opname.loopt' : 'opname.wacht');
}

const balkCellen = [];
function bouwBalk() {
  const balk = $('s-balk');
  for (let i = 0; i < STAPPEN; i++) {
    const c = document.createElement('i');
    if (i % 4 === 0) c.classList.add('tel');
    balk.appendChild(c);
    balkCellen.push(c);
  }
}

// ---------- pads ----------
const padEls = [];
function bouwPads() {
  const wrap = $('pads');
  for (let rij = 3; rij >= 0; rij--) {
    for (let kol = 0; kol < 4; kol++) {
      const i = rij * 4 + kol;
      const b = document.createElement('button');
      b.className = 'pad';
      b.dataset.pad = i;
      b.dataset.control = `pad:${i}`;
      b.setAttribute('aria-label', t('pad.aria', { n: i + 1 }));
      b.innerHTML = `<span class="pad-nr">${i + 1}</span><span class="pad-soort"></span><span class="pad-stip"></span><span class="pad-toonwaarde"></span><span class="pad-naam"></span><span class="pad-gloed"></span>`;
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (T.leren) { wapen(`pad:${i}`); return; }
        if (e.button === 2) { if (!T.toonmodus) kiesPad(i); return; } // rechtsklik: kiezen zonder geluid
        const r = b.getBoundingClientRect();
        const dx = ((e.clientX - r.left) / r.width) * 2 - 1;
        const dy = ((e.clientY - r.top) / r.height) * 2 - 1;
        const d = Math.min(1, Math.hypot(dx, dy));
        const velocity = e.shiftKey ? 1 : 1 - 0.45 * d;
        padGeslagen(i, velocity, 'muis');
      });
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      wrap.appendChild(b);
      padEls[i] = b;
    }
  }
}

function tekenPadNamen() {
  for (let i = 0; i < PADS; i++) {
    const el = padEls[i];
    if (T.toonmodus) {
      // in de toonmodus is elke pad een toonhoogte van de gekozen klank
      const toon = toonVanPad(i);
      el.querySelector('.pad-toonwaarde').textContent = toon > 0 ? `+${toon}` : String(toon);
      el.querySelector('.pad-naam').textContent = toon === 0 ? t('toon.grond') : '';
      el.querySelector('.pad-soort').textContent = '';
      el.classList.remove('synth', 'eigen');
      continue;
    }
    const k = klankVoorPad(i);
    el.querySelector('.pad-toonwaarde').textContent = '';
    el.querySelector('.pad-naam').textContent = klankKort(k);
    el.querySelector('.pad-soort').textContent = k.bron === 'eigen' ? t('bron.eigen') : soortTitel(k);
    el.classList.toggle('synth', k.bron === 'synth');
    el.classList.toggle('eigen', k.bron === 'eigen');
  }
}

function tekenPadStippen() {
  const p = patroon();
  for (let i = 0; i < PADS; i++) {
    // normaal: heeft de pad slagen in het patroon; toonmodus: wordt deze toon door de gekozen pad gespeeld
    const inhoud = T.toonmodus
      ? p.sporen[T.pad].some((v, s) => v > 0 && p.tonen[T.pad][s] === toonVanPad(i))
      : spoorHeeftInhoud(p, i);
    padEls[i].classList.toggle('inhoud', inhoud);
  }
}

function lichtPad(i, velocity) {
  const el = padEls[i];
  el.querySelector('.pad-gloed').animate(
    [{ opacity: 0.3 + 0.7 * velocity }, { opacity: 0 }],
    { duration: 160 + 160 * velocity, easing: 'cubic-bezier(.2,.6,.3,1)' },
  );
  el.animate([{ transform: 'translateY(2px)' }, { transform: 'translateY(0)' }], { duration: 110, easing: 'ease-out' });
}

function kiesPad(i) {
  if (T.pad === i) return;
  padEls[T.pad].classList.remove('gekozen');
  T.pad = i;
  if (!T.toonmodus) padEls[i].classList.add('gekozen');
  const pp = patroon().pads[i];
  for (const naam of PADPARAMS) knoppen[naam].zet(pp[naam], { stil: true });
  tekenScherm();
  tekenStappen();
  tekenPadStippen();
}

// Normaal speelt pad i zijn eigen klank; in de toonmodus speelt hij de klank van de gekozen pad
// op toonhoogte i (pad 1 is de grondtoon, elke volgende pad een halve toon hoger).
function slaPad(i, velocity, bron) {
  if (!T.aan) aanzetten();
  if (ctx && ctx.state === 'suspended') ctx.resume();
  const doel = T.toonmodus ? T.pad : i;
  const toon = T.toonmodus ? toonVanPad(i) : 0;
  const klinkt = () => {
    engine.trigger(doel, velocity, 0, toon);
    if (T.rec && T.speelt) {
      const stap = scheduler.dichtsteStap(ctx.currentTime);
      const v = Math.round(velocity * 127);
      const p = patroon();
      if (v >= p.sporen[doel][stap]) { p.sporen[doel][stap] = v; p.tonen[doel][stap] = toon; }
      if (doel === T.pad) tekenStappen();
      tekenPadStippen();
      planBewaar();
    }
  };
  if (engine && engine.klaar) klinkt(); else klaarBelofte?.then(klinkt);
  lichtPad(i, velocity);
}

// Een pad is geslagen door muis, toets of MIDI: klinken, en (buiten de toonmodus) kiezen.
function padGeslagen(i, velocity, bron) {
  slaPad(i, velocity, bron);
  if (!T.toonmodus) kiesPad(i);
}

function zetToonmodus(aan) {
  T.toonmodus = !!aan;
  $('pads').classList.toggle('toonmodus', T.toonmodus);
  $('b-toon').classList.toggle('aan', T.toonmodus);
  padEls[T.pad].classList.toggle('gekozen', !T.toonmodus);
  padEls[0].classList.toggle('grond', T.toonmodus);
  tekenPadNamen();
  tekenPadStippen();
  tekenScherm();
  const k = klankVoorPad(T.pad);
  toonParam(T.toonmodus ? t('toon.aan', { pad: T.pad + 1, klank: klankTitel(k) }) : t('toon.uit'));
}
const toggleToonmodus = () => zetToonmodus(!T.toonmodus);

// Een andere klank op de gekozen pad: door de hele bibliotheek, kit eerst, dan synth.
function wisselKlank(delta) {
  const lijst = alleKlanken();
  if (!lijst.length) return;
  const huidig = klankVoorPad(T.pad);
  let idx = lijst.indexOf(huidig);
  if (idx < 0) idx = 0;
  const k = lijst[(idx + delta + lijst.length) % lijst.length];
  patroon().pads[T.pad].klank = k.id;
  engine?.zetKlank(T.pad, k);
  if (ctx && !k.buffer && (k.url || k.bytes)) zorgBuffer(k).then(() => { if (engine && engine.klaar) engine.trigger(T.pad, 0.8, 0); });
  else if (engine && engine.klaar) { engine.trigger(T.pad, 0.8, 0); lichtPad(T.pad, 0.8); }
  tekenPadNamen();
  tekenScherm();
  toonParam(t('param.klank', { pad: T.pad + 1, klank: klankTitel(k) }));
  planBewaar();
}

// Een bestand op een pad slepen. Op een pad loslaten zet de klank daar; elders loslaten doet niets
// (en de browser opent het bestand niet).
function bouwSleep() {
  const heeftBestand = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
  addEventListener('dragover', (e) => { if (heeftBestand(e)) e.preventDefault(); });
  addEventListener('drop', (e) => {
    if (!heeftBestand(e)) return;
    e.preventDefault();
    toonParam(t('eigen.sleepOpPad'));
  });
  padEls.forEach((el, i) => {
    el.addEventListener('dragenter', (e) => { if (heeftBestand(e)) { e.preventDefault(); el.classList.add('sleep'); } });
    el.addEventListener('dragover', (e) => { if (heeftBestand(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; el.classList.add('sleep'); } });
    el.addEventListener('dragleave', () => el.classList.remove('sleep'));
    el.addEventListener('drop', (e) => {
      if (!heeftBestand(e)) return;
      e.preventDefault();
      e.stopPropagation();
      el.classList.remove('sleep');
      const bestanden = [...e.dataTransfer.files];
      // in de toonmodus zijn de pads toonhoogtes: dan krijgt de gekozen pad de klank
      laadEigenBestand(bestanden[0], T.toonmodus ? T.pad : i).then((r) => {
        if (r.ok && bestanden.length > 1) toonParam(t('eigen.meerdere', { melding: r.melding }));
      });
    });
  });
}

// ---------- stappen ----------
const stapEls = [];
function bouwStappen() {
  const wrap = $('stappen');
  for (let s = 0; s < STAPPEN; s++) {
    const b = document.createElement('button');
    b.className = 'stap' + (s % 4 === 0 ? ' tel' : '');
    b.dataset.stap = s;
    b.setAttribute('aria-label', t('stap.aria', { n: s + 1 }));
    b.innerHTML = `<span class="stap-led"></span><span class="stap-nr">${s + 1}</span>`;
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (T.leren) return;
      const spoor = patroon().sporen[T.pad];
      const was = spoor[s];
      if (e.button === 2) spoor[s] = 0;
      else spoor[s] = was > 0 && !e.shiftKey ? 0 : (e.shiftKey ? 127 : 100);
      naStapWijziging(s);
    });
    b.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.altKey) { zetStapToon(s, patroon().tonen[T.pad][s] + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 12 : 1)); return; }
      const spoor = patroon().sporen[T.pad];
      const d = (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 1 : 8);
      spoor[s] = Math.max(0, Math.min(127, spoor[s] + d));
      naStapWijziging(s);
    }, { passive: false });
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    wrap.appendChild(b);
    stapEls.push(b);
  }
}

function naStapWijziging(s) {
  const v = patroon().sporen[T.pad][s];
  tekenStappen();
  tekenPadStippen();
  toonParam(v > 0 ? t('param.stapSnelheid', { stap: s + 1, v }) : t('param.stapUit', { stap: s + 1 }));
  planBewaar();
}

function tekenStappen() {
  const spoor = patroon().sporen[T.pad];
  for (let s = 0; s < STAPPEN; s++) {
    const v = spoor[s];
    stapEls[s].classList.toggle('aan', v > 0);
    stapEls[s].style.setProperty('--v', (v / 127).toFixed(3));
  }
  tekenTonen();
}

// De toonregel onder de stappen: per stap een eigen toonhoogte (halve tonen boven of onder de grondtoon).
const toonEls = [];
const toonTekst = (v) => (v > 0 ? `+${v}` : String(v));
function bouwTonen() {
  const wrap = $('tonen');
  for (let s = 0; s < STAPPEN; s++) {
    const b = document.createElement('button');
    b.className = 'toon-cel';
    b.dataset.stap = s;
    b.title = t('toon.cel.titel');
    b.setAttribute('aria-label', t('toon.cel.aria', { n: s + 1 }));
    const verander = (d) => zetStapToon(s, patroon().tonen[T.pad][s] + d);
    b.addEventListener('click', (e) => { if (!T.leren) verander(e.shiftKey ? -1 : 1); });
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!T.leren) verander(-1); });
    b.addEventListener('dblclick', () => zetStapToon(s, 0));
    b.addEventListener('wheel', (e) => {
      e.preventDefault();
      verander((e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 12 : 1));
    }, { passive: false });
    b.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); verander(e.shiftKey ? 12 : 1); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); verander(e.shiftKey ? -12 : -1); }
    });
    wrap.appendChild(b);
    toonEls.push(b);
  }
}

function tekenTonen() {
  const spoor = patroon().sporen[T.pad];
  const tonen = patroon().tonen[T.pad];
  for (let s = 0; s < STAPPEN; s++) {
    toonEls[s].textContent = toonTekst(tonen[s]);
    toonEls[s].classList.toggle('aan', spoor[s] > 0);
    toonEls[s].classList.toggle('anders', tonen[s] !== 0);
    stapEls[s].dataset.toon = tonen[s];
  }
}

function zetStapToon(s, waarde) {
  const tonen = patroon().tonen[T.pad];
  tonen[s] = klemToon(waarde);
  tekenTonen();
  tekenPadStippen();
  toonParam(t('param.stapToon', { stap: s + 1, toon: tonen[s] === 0 ? t('toon.grond') : t('waarde.st', { v: toonTekst(tonen[s]) }) }));
  if (engine && engine.klaar) engine.trigger(T.pad, 0.8, 0, tonen[s]); // laat hem horen
  planBewaar();
}

let laatsteStapNu = -1;
function tekenStapNu(s) {
  if (laatsteStapNu >= 0) {
    stapEls[laatsteStapNu].classList.remove('nu');
    balkCellen[laatsteStapNu].classList.remove('nu');
  }
  laatsteStapNu = s;
  if (s >= 0) {
    stapEls[s].classList.add('nu');
    balkCellen[s].classList.add('nu');
  }
}

// ---------- knoppen ----------
const procent = (v) => t('waarde.procent', { v: Math.round(v * 100) });
const SPECS = {
  vol: { min: 0, max: 1, standaard: 0.8, format: procent },
  toon: { min: -12, max: 12, standaard: 0, stap: 1, bipolair: true, format: (v) => t('waarde.st', { v: `${v > 0 ? '+' : ''}${v}` }) },
  lengte: {
    min: 0, max: 1, standaard: 1,
    format: (v) => {
      const s = lengteNaarSeconden(v);
      return s === null ? t('waarde.vol') : s < 1 ? t('waarde.ms', { v: Math.round(s * 1000) }) : t('waarde.s', { v: s.toFixed(2) });
    },
  },
  filter: {
    min: -1, max: 1, standaard: 0, bipolair: true,
    format: (v) => {
      if (Math.abs(v) <= 0.02) return t('waarde.open');
      const f = filterNaarHz(v);
      const hz = f.hz >= 1000 ? t('waarde.khz', { v: (f.hz / 1000).toFixed(1) }) : t('waarde.hz', { v: Math.round(f.hz) });
      return t(f.type === 'lowpass' ? 'waarde.laag' : 'waarde.hoog', { hz });
    },
  },
  tempo: { min: 40, max: 240, standaard: 88, stap: 1, format: (v) => t('waarde.bpm', { v }) },
  swing: { min: 50, max: 75, standaard: 54, stap: 1, format: procent },
  tape: { min: 0, max: 1, standaard: 0.25, format: procent },
  galm: { min: 0, max: 1, standaard: 0.2, format: procent },
};
const LABELS = new Proxy({}, { get: (_, naam) => (typeof naam === 'string' ? t(`knop.${naam}`) : undefined) });
const paramKnop = (naam, v) => t('param.knop', { knop: LABELS[naam], waarde: SPECS[naam].format(v) });
const PADPARAMS = ['vol', 'toon', 'lengte', 'filter'];
const knoppen = {};

function bouwKnoppen() {
  for (const cel of document.querySelectorAll('.knop-cel')) {
    const naam = cel.dataset.knop;
    const el = cel.querySelector('.knop');
    el.dataset.control = naam;
    const spec = { ...SPECS[naam] };
    spec.leren = () => T.leren;
    spec.onLeer = () => wapen(naam);
    spec.onAanraking = (v) => toonParam(paramKnop(naam, v));
    spec.onChange = (v) => {
      toonParam(paramKnop(naam, v));
      const p = patroon();
      if (PADPARAMS.includes(naam)) {
        p.pads[T.pad][naam] = v;
        engine?.zetParams(T.pad, { [naam]: v });
      } else if (naam === 'tempo') {
        p.bpm = v; scheduler.bpm = v; engine?.zetBpm(v); $('s-tempo').textContent = v;
      } else if (naam === 'swing') {
        p.swing = v; scheduler.swing = v; $('s-swing').textContent = v;
      } else if (naam === 'tape') {
        p.tape = v; engine?.zetTape(v);
      } else if (naam === 'galm') {
        p.galm = v; engine?.zetGalm(v);
      }
      planBewaar();
    };
    knoppen[naam] = new Knop(el, spec);
  }
}

function knoppenUitPatroon() {
  const p = patroon();
  const pp = p.pads[T.pad];
  for (const naam of PADPARAMS) knoppen[naam].zet(pp[naam], { stil: true });
  knoppen.tempo.zet(p.bpm, { stil: true });
  knoppen.swing.zet(p.swing, { stil: true });
  knoppen.tape.zet(p.tape, { stil: true });
  knoppen.galm.zet(p.galm, { stil: true });
}

function patroonNaarEngine() {
  if (!engine) return;
  const p = patroon();
  p.pads.forEach((pp, i) => engine.zetParams(i, pp));
  engine.zetTape(p.tape);
  engine.zetGalm(p.galm);
  engine.zetBpm(p.bpm);
  padsNaarEngine();
}

// ---------- kit en audio ----------
function zetKitStatus(status, tekst) {
  const led = $('led-kit');
  led.classList.remove('aan', 'synth', 'wacht');
  led.classList.add(status);
  $('kit-naam').textContent = tekst;
}

// De kitkeuze in de kop: wisselen laadt de pagina opnieuw met ?kit=..., de patronen blijven bewaard.
function vulKitKeuze() {
  const sel = $('kit-keuze');
  if (!sel) return;
  const nu = gekozenKit().id;
  sel.innerHTML = KITS.map((k) => `<option value="${k.id}"${k.id === nu ? ' selected' : ''}>${t(`kit.${k.id}`)}</option>`).join('');
  sel.addEventListener('change', () => kiesKit(sel.value));
}
vulKitKeuze();

// Leest kit.json (alleen namen) zodra de pagina er is; de audio volgt bij het aanzetten.
function peilKit() {
  kitBelofte = laadKitLijst(KIT_PAD)
    .then((kit) => {
      bibliotheek.kit = kit;
      for (const k of kit.lijst) bibliotheek.perId.set(k.id, k);
      indeling = standaardIndeling(kit.lijst, synth);
      zetKitStatus('wacht', t('kit.klaar', { naam: kit.naam, n: kit.lijst.length }));
    })
    .catch(() => {
      bibliotheek.kit = null;
      indeling = standaardIndeling([], synth);
      zetKitStatus('synth', t('kit.geen'));
      // Zonder de eerste kit (zoals op GitHub, waar de kits niet meegaan) doet de kitkeuze niets: weg ermee.
      // Staat een andere kit gekozen die ontbreekt, dan blijft de keuze, om terug te kunnen.
      if (gekozenKit().id === KITS[0].id) $('kit-keuze')?.closest('label')?.setAttribute('hidden', '');
    })
    .then(() => {
      padsNaarEngine();
      tekenPadNamen();
      tekenScherm();
    });
  return kitBelofte;
}

function aanzetten() {
  if (T.aan) return klaarBelofte;
  T.aan = true;
  ctx = new AudioContext({ latencyHint: 'interactive' });
  engine = new Engine(ctx, { workletUrl: WORKLET_URL });
  synthBuffers(ctx, synth);
  patroonNaarEngine();
  klaarBelofte = engine.init()
    .then(() => (ctx.state !== 'running' ? ctx.resume() : null))
    .then(() => {
      engine.klaar = true;
      document.body.classList.add('aan');
      toonParam(t(engine.worklet ? 'scherm.klaar' : 'scherm.klaarZonderWorklet'));
    });

  // Eerst de zestien padklanken decoderen, dan de rest van de kit op de achtergrond.
  kitKlaarBelofte = Promise.all([kitBelofte, eigenBelofte]).then(async () => {
    const eerst = new Set();
    for (let i = 0; i < PADS; i++) eerst.add(klankVoorPad(i));
    for (const p of bank.patronen) for (const pp of p.pads) if (pp.klank && bibliotheek.perId.has(pp.klank)) eerst.add(bibliotheek.perId.get(pp.klank));
    await Promise.all([
      decodeer(ctx, [...eerst].filter((k) => k.url), 6),
      ...[...eerst].filter((k) => k.bytes && !k.buffer).map((k) => zorgBuffer(k).catch(() => null)),
    ]);
    if (!bibliotheek.kit) return;
    const kit = bibliotheek.kit;
    zetKitStatus('aan', t('kit.deel', { naam: kit.naam, n: 16, totaal: kit.lijst.length }));
    decodeer(ctx, kit.lijst, 3, (n) => {
      if (n % 8 === 0 || n === kit.lijst.length) zetKitStatus('aan', t('kit.deel', { naam: kit.naam, n: Math.min(n + 16, kit.lijst.length), totaal: kit.lijst.length }));
    }).then(() => zetKitStatus('aan', t('kit.klaar', { naam: kit.naam, n: kit.lijst.length })));
  });
  return klaarBelofte;
}

// ---------- transport ----------
function speel() {
  if (T.speelt) return;
  if (!T.aan) aanzetten();
  const start = () => {
    T.speelt = true;
    scheduler.bpm = patroon().bpm;
    scheduler.swing = patroon().swing;
    scheduler.start(ctx.currentTime);
    clearInterval(timer);
    timer = setInterval(tik, 25);
    tik();
    $('b-speel').classList.add('aan');
    $('b-speel').querySelector('.ikoon').innerHTML = '&#9632;';
    tekenStappenKop();
  };
  if (engine && engine.klaar) start(); else klaarBelofte.then(start);
}

function stop() {
  T.speelt = false;
  scheduler.stop();
  clearInterval(timer);
  timer = null;
  uiRij.length = 0;
  tekenStapNu(-1);
  engine?.stilte();
  $('b-speel').classList.remove('aan');
  $('b-speel').querySelector('.ikoon').innerHTML = '&#9654;';
  tekenStappenKop();
}

function toggleSpeel() { if (T.speelt) stop(); else speel(); }

function toggleRec() {
  T.rec = !T.rec;
  $('b-opn').classList.toggle('aan', T.rec);
  toonParam(t(T.rec ? 'opname.paramAan' : 'opname.paramUit'));
  tekenStappenKop();
}

function wis(alles) {
  const p = patroon();
  if (alles) { for (const sp of p.sporen) sp.fill(0); for (const tn of p.tonen) tn.fill(0); toonParam(t('wis.patroon', { slot: SLOTNAMEN[T.slot] })); }
  else { p.sporen[T.pad].fill(0); p.tonen[T.pad].fill(0); toonParam(t('wis.spoor', { pad: T.pad + 1 })); }
  tekenStappen();
  tekenPadStippen();
  planBewaar();
}

function tik() {
  const events = scheduler.advance(ctx.currentTime);
  if (events.length === 0) return;
  const p = patroon();
  for (const ev of events) {
    const slagen = [];
    for (let pad = 0; pad < PADS; pad++) {
      const v = p.sporen[pad][ev.stap];
      if (v > 0) {
        const toon = p.tonen[pad][ev.stap];
        engine.trigger(pad, v / 127, ev.tijd, toon);
        slagen.push([pad, v / 127, toon]);
      }
    }
    uiRij.push({ tijd: ev.tijd, stap: ev.stap, slagen });
  }
}

function frame() {
  if (ctx && T.speelt && uiRij.length) {
    const nu = ctx.currentTime - (ctx.outputLatency || 0) + 0.008;
    while (uiRij.length && uiRij[0].tijd <= nu) {
      const ev = uiRij.shift();
      tekenStapNu(ev.stap);
      for (const [pad, v, toon] of ev.slagen) {
        if (!T.toonmodus) lichtPad(pad, v);
        else if (pad === T.pad && toon >= 0 && toon < PADS) lichtPad(toon, v); // de pad met die toonhoogte licht op
      }
    }
  }
  requestAnimationFrame(frame);
}

// tap-tempo
const tikken = [];
function tikTempo() {
  const nu = performance.now();
  if (tikken.length && nu - tikken[tikken.length - 1] > 2000) tikken.length = 0;
  tikken.push(nu);
  if (tikken.length > 6) tikken.shift();
  if (tikken.length >= 2) {
    const gem = (tikken[tikken.length - 1] - tikken[0]) / (tikken.length - 1);
    knoppen.tempo.zet(Math.round(60000 / gem), { bron: 'tik' });
  } else {
    toonParam(t('tik.nog'));
  }
}

// ---------- MIDI en leren ----------
function wapen(control) {
  midiMap.wapen(control);
  T.gewapend = control;
  for (const el of document.querySelectorAll('.gewapend')) el.classList.remove('gewapend');
  document.querySelector(`[data-control="${control}"]`)?.classList.add('gewapend');
  toonParam(t('leer.wapen', { control: beschrijfControl(control) }));
}

function ontwapen() {
  midiMap.ontwapen();
  T.gewapend = null;
  for (const el of document.querySelectorAll('.gewapend')) el.classList.remove('gewapend');
}

function beschrijfControl(c) {
  if (c.startsWith('pad:')) return t('leer.controlPad', { n: Number(c.slice(4)) + 1 });
  return LABELS[c] || c;
}

function beschrijfSleutel(k) {
  const [type, kanaal, nummer] = k.split(':');
  return t(type === 'cc' ? 'leer.cc' : 'leer.noot', { n: nummer, kanaal: Number(kanaal) + 1 });
}

function toggleLeer(reset) {
  if (reset) {
    midiMap.bindings = profielMPD32();
    bewaar('midimap', midiMap.toJSON());
    ontwapen();
    toonParam(t('leer.profiel'));
    return;
  }
  T.leren = !T.leren;
  document.body.classList.toggle('leren', T.leren);
  $('b-leer').classList.toggle('aan', T.leren);
  if (T.leren) toonParam(t('leer.klik'));
  else { ontwapen(); toonParam(t('leer.uit')); }
}

function opMidi(msg) {
  const actie = midiMap.verwerk(msg);
  if (!actie) return;
  if (actie.soort === 'geleerd') {
    bewaar('midimap', midiMap.toJSON());
    T.gewapend = null;
    for (const el of document.querySelectorAll('.gewapend')) el.classList.remove('gewapend');
    toonParam(t('leer.geleerd', { control: beschrijfControl(actie.control), sleutel: beschrijfSleutel(actie.sleutel) }));
  } else if (actie.soort === 'pad') {
    padGeslagen(actie.pad, actie.velocity, 'midi');
  } else if (actie.soort === 'control') {
    knoppen[actie.control]?.zetGenormaliseerd(actie.waarde, 'midi');
  } else if (actie.soort === 'toets') {
    if (actie.control === 'play') toggleSpeel(); else toggleRec();
  }
}

function zetMidiStatus({ status, tekst }) {
  const led = $('led-midi');
  led.classList.remove('aan', 'wacht', 'geen');
  led.classList.add(status);
  $('midi-naam').textContent = tekst;
}

// ---------- slots ----------
const slotEls = [];
function bouwSlots() {
  const wrap = $('slots');
  for (let i = 0; i < SLOTS; i++) {
    const b = document.createElement('button');
    b.className = 'slot';
    b.textContent = SLOTNAMEN[i];
    b.title = t('slot.titel');
    b.addEventListener('click', (e) => {
      if (e.shiftKey && i !== T.slot) {
        bank.patronen[i] = kloon(patroon());
        toonParam(t('slot.gekopieerd', { van: SLOTNAMEN[T.slot], naar: SLOTNAMEN[i] }));
        planBewaar();
        tekenSlots();
        return;
      }
      kiesSlot(i);
    });
    b.addEventListener('dblclick', () => {
      const naam = prompt(t('slot.naamvraag'), patroonNaam(bank.patronen[i]));
      if (naam !== null) { bank.patronen[i].naam = naam.trim().slice(0, 16) || t('slot.leeg'); planBewaar(); tekenScherm(); }
    });
    wrap.appendChild(b);
    slotEls.push(b);
  }
}

function tekenSlots() {
  for (let i = 0; i < SLOTS; i++) {
    slotEls[i].classList.toggle('aan', i === T.slot);
    slotEls[i].classList.toggle('inhoud', bank.patronen[i].sporen.some((sp) => sp.some((v) => v > 0)));
  }
}

function kiesSlot(i) {
  T.slot = i;
  bewaar('slot', i);
  scheduler.bpm = patroon().bpm;
  scheduler.swing = patroon().swing;
  patroonNaarEngine();
  knoppenUitPatroon();
  tekenSlots();
  tekenScherm();
  tekenStappen();
  tekenPadStippen();
  tekenPadNamen();
  toonParam(t('slot.gekozen', { slot: SLOTNAMEN[i], naam: patroonNaam(patroon()) }));
}

// ---------- bestanden ----------
function download(blob, naam) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = naam;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

function jsonUit() {
  const blob = new Blob([JSON.stringify(bank, null, 1)], { type: 'application/json' });
  download(blob, 'drumweb-patronen.json');
  toonParam(t(eigenGebruikt() ? 'bestand.jsonUitEigen' : 'bestand.jsonUitGedaan'));
}

function jsonIn(bestand) {
  return new Promise((klaar) => {
    const lezer = new FileReader();
    lezer.onload = () => {
      try {
        bank = valideerBank(JSON.parse(lezer.result));
        bewaarBank();
        kiesSlot(T.slot);
        toonParam(t('bestand.jsonInGedaan', { naam: bestand.name }));
      } catch (e) {
        toonParam(t('bestand.jsonInMislukt', { fout: e.message }));
      }
      klaar();
    };
    lezer.onerror = () => { toonParam(t('bestand.jsonInMislukt', { fout: String(lezer.error) })); klaar(); };
    lezer.readAsText(bestand);
  });
}

// Rendert offline. loop: twee rondes, de tweede wordt de wav (naadloos, staarten lopen door).
// anders: `maten` rondes plus twee seconden staart.
async function renderWav({ loop = true, maten = 4 } = {}) {
  if (!T.aan) aanzetten();
  await klaarBelofte;
  await kitKlaarBelofte;
  for (let i = 0; i < PADS; i++) { const k = klankVoorPad(i); if (!k.buffer) await zorgBuffer(k).catch(() => null); }
  const p = kloon(patroon());
  const sr = ctx.sampleRate;
  const duur = loopDuur(p, 1);
  const rondes = loop ? 2 : maten;
  const totaal = loop ? duur * 2 : duur * maten + 2;
  const van = loop ? Math.round(duur * sr) : 0;
  const tot = loop ? Math.round(duur * 2 * sr) : Math.ceil(totaal * sr);
  const octx = new OfflineAudioContext(2, Math.ceil(totaal * sr), sr);
  const e = new Engine(octx, { workletUrl: WORKLET_URL });
  await e.init();
  for (let i = 0; i < PADS; i++) e.zetKlank(i, klankVoorPad(i));
  p.pads.forEach((pp, i) => e.zetParams(i, pp));
  e.zetTape(p.tape);
  e.zetGalm(p.galm);
  e.zetBpm(p.bpm);
  for (const ev of planLoop(p, rondes)) e.trigger(ev.pad, ev.velocity, ev.tijd, ev.toon);
  const ab = await octx.startRendering();
  return { wav: audioBufferDeelNaarWav(ab, van, tot), loop, maten, naam: p.naam };
}

async function wavUit(vier) {
  const tekst = $('b-tekst');
  tekst.textContent = t('bestand.rendert');
  try {
    const r = await renderWav(vier ? { loop: false, maten: 4 } : { loop: true });
    const naam = `drumweb-${r.naam.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'pattern'}-${r.loop ? 'loop' : '4-bars'}.wav`;
    download(new Blob([r.wav], { type: 'audio/wav' }), naam);
    tekst.textContent = '';
    toonParam(t(r.loop ? 'bestand.wavLoop' : 'bestand.wavVier'));
  } catch (e) {
    tekst.textContent = '';
    toonParam(t('bestand.wavMislukt', { fout: e.message }));
  }
}

// ---------- toetsenbord ----------
const TOETSEN = {
  KeyZ: 0, KeyX: 1, KeyC: 2, KeyV: 3,
  KeyA: 4, KeyS: 5, KeyD: 6, KeyF: 7,
  KeyQ: 8, KeyW: 9, KeyE: 10, KeyR: 11,
  Digit1: 12, Digit2: 13, Digit3: 14, Digit4: 15,
};

function opToets(e) {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (e.code === 'Space') { e.preventDefault(); toggleSpeel(); return; }
  if (e.code === 'Enter') { e.preventDefault(); toggleRec(); return; }
  if (e.code === 'Escape') { if (T.leren) toggleLeer(false); else stop(); return; }
  if (e.code === 'Delete' || e.code === 'Backspace') { e.preventDefault(); wis(e.shiftKey); return; }
  if (e.code === 'KeyT') { e.preventDefault(); toggleToonmodus(); return; }
  if (e.code === 'Comma') { e.preventDefault(); wisselKlank(-1); return; }
  if (e.code === 'Period') { e.preventDefault(); wisselKlank(1); return; }
  if (e.code in TOETSEN) {
    e.preventDefault();
    const pad = TOETSEN[e.code];
    if (T.leren) { wapen(`pad:${pad}`); return; }
    padGeslagen(pad, e.shiftKey ? 1 : 0.8, 'toets');
  }
}

// ---------- maat ----------
function schaal() {
  const s = Math.min((innerWidth - 32) / 1208, (innerHeight - 32) / 816, 1.2);
  document.documentElement.style.setProperty('--schaal', s.toFixed(4));
}

// ---------- zelftoets (voor de headless browsertoets) ----------
const wacht = (ms) => new Promise((r) => setTimeout(r, ms));
async function zelftoets() {
  const uit = { fouten: [] };
  try {
    aanzetten();
    await klaarBelofte;
    await kitKlaarBelofte;
    uit.ctxState = ctx.state;
    uit.sampleRate = ctx.sampleRate;
    uit.worklet = engine.worklet;
    uit.kit = bibliotheek.kit ? bibliotheek.kit.naam : null;
    uit.klanken = Array.from({ length: PADS }, (_, i) => { const k = klankVoorPad(i); return `${k.naam}:${k.bron}${k.buffer ? '' : ':GEEN BUFFER'}`; });

    // loopt de audioklok (headless Chrome zonder uitgang laat hem soms stilstaan)?
    const t0 = ctx.currentTime;
    const w0 = performance.now();
    await wacht(300);
    uit.klokVerloop = Number((ctx.currentTime - t0).toFixed(3));
    uit.wandklokVerloop = Number(((performance.now() - w0) / 1000).toFixed(3));
    uit.baseLatency = ctx.baseLatency;
    uit.outputLatency = ctx.outputLatency;

    // klok: een halve seconde lopen op 120 bpm en tellen hoeveel stappen er gepland zijn
    kiesSlot(0);
    const oudBpm = patroon().bpm;
    const oudSwing = patroon().swing;
    knoppen.tempo.zet(120, { stil: true }); scheduler.bpm = 120; patroon().bpm = 120;
    const geplandeStappen = [];
    const oudAdvance = scheduler.advance.bind(scheduler);
    scheduler.advance = (nu) => { const ev = oudAdvance(nu); geplandeStappen.push(...ev); return ev; };
    speel();
    await wacht(600);
    stop();
    scheduler.advance = oudAdvance;
    uit.stappenGepland = geplandeStappen.length;
    uit.stappenMonotoon = geplandeStappen.every((ev, i) => i === 0 || ev.tijd > geplandeStappen[i - 1].tijd);
    uit.stappenVolgorde = geplandeStappen.slice(0, 20).map((ev) => ev.stap).join(',');

    // wav: loop van een maat
    const r = await renderWav({ loop: true });
    const kop = leesWavKop(r.wav);
    uit.wav = kop;
    uit.wavFramesVerwacht = Math.round(loopDuur(patroon(), 1) * ctx.sampleRate);
    let piek = 0;
    for (let f = 0; f < kop.frames; f += 97) piek = Math.max(piek, Math.abs(leesSample(r.wav, f, 0, kop.kanalen)));
    uit.wavPiek = Number(piek.toFixed(3));

    // klankkiezer
    const voor = klankVoorPad(0).id;
    wisselKlank(1);
    uit.klankGewisseld = klankVoorPad(0).id !== voor && patroon().pads[0].klank === klankVoorPad(0).id;
    wisselKlank(-1);
    uit.klankTerug = klankVoorPad(0).id === voor;
    patroon().pads[0].klank = null;

    // midi-learn met een nagemaakt bericht
    const oudeMap = { ...midiMap.bindings };
    if (!T.leren) toggleLeer(false);
    wapen('swing');
    opMidi({ type: 'cc', kanaal: 2, nummer: 71, waarde: 100 });
    uit.leerGekoppeld = midiMap.bindings['cc:2:71'] === 'swing';
    opMidi({ type: 'cc', kanaal: 2, nummer: 71, waarde: 127 });
    uit.swingNaMidi = patroon().swing;
    uit.midimapBewaard = (laad('midimap', {}) || {})['cc:2:71'] === 'swing';
    opMidi({ type: 'note', kanaal: 9, nummer: 38, waarde: 90 });
    uit.padViaProfiel = T.pad === 2;
    toggleLeer(false);
    midiMap.bindings = oudeMap;
    bewaar('midimap', oudeMap);
    uit.schermParam = $('s-param').textContent;

    // alles terug zoals het was
    knoppen.tempo.zet(oudBpm, { bron: 'toets' });
    knoppen.swing.zet(oudSwing, { bron: 'toets' });
    kiesPad(0);
    tekenScherm();
  } catch (e) {
    uit.fouten.push(String(e && e.stack || e));
  }
  return uit;
}

// De taal wisselen: bewaren, het werk veiligstellen en de pagina opnieuw laden (zoals bij een andere kit).
function wisselTaal(code) {
  if (!TALEN.includes(code) || code === huidigeTaal()) return;
  bewaar('taal', code);
  if (bewaardStand === 'wacht') { clearTimeout(bewaarTimer); bewaarBank(); }
  location.reload();
}

// ---------- opstarten ----------
function start() {
  pasPaginaToe();
  bouwBalk();
  bouwPads();
  bouwStappen();
  bouwTonen();
  bouwSlots();
  bouwKnoppen();
  padEls[T.pad].classList.add('gekozen');
  knoppenUitPatroon();
  tekenSlots();
  tekenScherm();
  tekenStappen();
  tekenPadStippen();
  tekenPadNamen();
  tekenBewaard();
  schaal();
  addEventListener('resize', schaal);

  $('b-speel').addEventListener('click', () => { if (T.leren) { wapen('play'); return; } toggleSpeel(); });
  $('b-opn').addEventListener('click', () => { if (T.leren) { wapen('rec'); return; } toggleRec(); });
  $('b-wis').addEventListener('click', (e) => wis(e.shiftKey));
  $('b-eigen').addEventListener('click', () => { if (!T.leren) $('eigen-bestand').click(); });
  $('eigen-bestand').addEventListener('change', (e) => { if (e.target.files[0]) laadEigenBestand(e.target.files[0]); e.target.value = ''; });
  $('b-kit').addEventListener('click', (e) => { if (!T.leren) eigenTerug(e.shiftKey); });
  bouwSleep();
  $('b-toon').addEventListener('click', () => { if (T.leren) return; toggleToonmodus(); });
  $('b-leer').addEventListener('click', (e) => toggleLeer(e.shiftKey));
  $('b-tik').addEventListener('click', tikTempo);
  $('b-klank-vorige').addEventListener('click', () => wisselKlank(-1));
  $('b-klank-volgende').addEventListener('click', () => wisselKlank(1));
  $('b-json-uit').addEventListener('click', jsonUit);
  $('b-json-in').addEventListener('click', () => $('json-bestand').click());
  $('json-bestand').addEventListener('change', (e) => { if (e.target.files[0]) jsonIn(e.target.files[0]); e.target.value = ''; });
  $('b-wav').addEventListener('click', (e) => wavUit(e.shiftKey));
  for (const knop of document.querySelectorAll('[data-taal]')) knop.addEventListener('click', () => wisselTaal(knop.dataset.taal));
  addEventListener('keydown', opToets);

  // De eerste aanraking zet het apparaat aan (de browser wil een gebaar voor geluid).
  const eerste = () => { aanzetten(); removeEventListener('pointerdown', eerste); };
  addEventListener('pointerdown', eerste);

  peilKit();
  leesEigenUitOpslag();
  warmSynthOp();
  zetMidiStatus({ status: 'wacht', tekst: t('midi.label') });
  verbindMidi({ opBericht: opMidi, opStatus: zetMidiStatus });
  requestAnimationFrame(frame);
}

start();
window.drumweb = window.groovebox = { zelftoets, T, patroon, midiMap, scheduler, renderWav, kiesSlot, kiesPad, speel, stop, wisselKlank, jsonIn, slaPad, zetToonmodus, registreerKlank, laadEigenBestand, eigenStatus, leesAlleEigen };
