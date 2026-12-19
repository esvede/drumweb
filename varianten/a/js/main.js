// Drumweb, "het instrument": een apparaat op het scherm.
// Dit bestand verbindt klok, klank, pads, knoppen, MIDI en bestanden met de DOM.
import { Scheduler, stapDuur, ratchetTijden } from './seq/scheduler.js';
import {
  PADS, STAPPEN, SLOTS, SLOTNAMEN, nieuweBank, valideerBank, kloon,
  spoorHeeftInhoud, loopDuur, toonVanPad, klemToon, padKlinkt, fillSlagen, ratchetVan, volgendeRatchet,
} from './seq/pattern.js';
import {
  MAX_BLOKKEN, LENGTES, positie, blokStart, verschuivingNaarBlok, volgendeLengte, vrijSlot, planKeten, ketenDuur,
} from './seq/keten.js';
import { MidiMap, profielMPD32, parseBericht } from './midi/learn.js';
import { NootHerhaling, VERDELINGEN } from './midi/herhaal.js';
import { verbindMidi } from './midi/midi.js';
import { Engine, filterNaarHz, lengteNaarSeconden, attackNaarSeconden, decayNaarSeconden, releaseNaarSeconden } from './audio/engine.js';
import {
  synthLijst, synthBuffers, warmSynthOp, standaardIndeling, laadKitLijst, decodeer, korteNaam, KIT_PAD,
  KITS, gekozenKit, kiesKit, laadEigenKits, laadEigenKit, eigenKitMist,
} from './audio/kit.js';
import { audioBufferDeelNaarWav, leesWavKop, leesSample } from './export/wav.js';
import { schrijfMidi, midiVanKeten } from './export/midi.js';
import { maakZip } from './export/zip.js';
import { Knop } from './ui/knop.js';
import { laad, bewaar } from './store.js';
import { t, pasPaginaToe, kiesTaal, huidigeTaal, heeftTekst, TALEN, STANDAARD_TAAL } from './teksten.js';
import {
  MAX_BYTES, MAX_SECONDEN, MAX_TOTAAL, isGeluidsbestand, klankNaam, inhoudsId, leesAlleEigen, bewaarEigen, wisEigen,
} from './eigen.js';
import {
  PADTOETS, SLOTCODES, KNOPTOETSEN, ACTIES, vindActie, toetsLabel, labelVan, padLabel, slotLabel, knopLabel,
} from './toetsen.js';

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
// Het werk wordt nooit stil weggegooid: is wat er bewaard staat niet te lezen of niet te controleren, dan blijft het ruwe stuk bewaard
// onder groovebox-a.bank.kapot en begint de pagina met het demopatroon.
let bank;
const bankRuw = laad('bank', null);
try {
  bank = valideerBank(bankRuw ?? nieuweBank());
} catch (e) {
  bank = nieuweBank();
  if (bankRuw) bewaar('bank.kapot', bankRuw);
}
// Een bank van voor de keten (1.5 en eerder) onthield alleen het gekozen patroon: dat wordt het eerste blok.
if (!(bankRuw && bankRuw.keten)) bank.keten.blokken[0].slot = Math.min(SLOTS - 1, Math.max(0, laad('slot', 0) | 0));

const T = {
  blok: Math.min(bank.keten.blokken.length - 1, Math.max(0, laad('blok', 0) | 0)),
  slot: 0,
  pad: 0,
  speelt: false,
  rec: false,
  toonmodus: false,
  leren: false,
  aan: false,
  gewapend: null,
  // de klok loopt door de keten: versch is de verschuiving van de klokstap naar de plek in de keten (na een sprong)
  versch: 0,
  sprong: null,        // een blok waar de klok bij de eerstvolgende maatlijn naartoe springt
  vorigePos: -1,
  afsluiten: false,
  klinkBlok: -1,
  klinkSlot: 0,        // het patroon dat nu klinkt (bij het begin van elke maat uit de keten gehaald)
  engineSlot: null,    // het patroon waarvan de motor de klanken en knoppen heeft
  opnameVanaf: 0,      // opnemen telt pas vanaf de eerste stap (niet tijdens het aftellen)
  aftel: null,
  fill: false,
  metro: laad('metro', false) === true,
  cursor: -1,
  vol: false,
  voorbeeld: null,
};
T.slot = bank.keten.blokken[T.blok].slot;
T.klinkSlot = T.slot;
const patroon = () => bank.patronen[T.slot];
const blokNu = () => bank.keten.blokken[T.blok];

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
// vaste aanslag (zijn besluit 3-12): standaard aan, bewaard; elke MIDI-pad speelt op vol volume, ook de herhaling
midiMap.vasteAanslag = laad('vast', true) !== false;
// de herhaling (note repeat) in software: S1 tot S8 kiezen de verdeling, een vastgehouden pad herhaalt op de klok
const herhaling = new NootHerhaling();
herhaling.vast = midiMap.vasteAanslag;
let herhaalTimer = null;

// ---------- bewaren ----------
// Een rustig teken boven de stappenrij laat zien wat er met je werk is. Het bewaren loopt 250 ms na de laatste wijziging, en direct
// als de pagina verborgen wordt, gesloten of herladen (zo gaat er bij F5 geen laatste wijziging verloren).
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
  clearTimeout(bewaarTimer);
  bewaarTimer = null;
  bewaardStand = bewaar('bank', bank) ? 'ja' : 'mislukt';
  tekenBewaard();
}
function planBewaar() {
  clearTimeout(bewaarTimer);
  if (bewaardStand !== 'wacht') { bewaardStand = 'wacht'; tekenBewaard(); }
  bewaarTimer = setTimeout(bewaarBank, 250);
}
function spoelBewaar() { if (bewaardStand === 'wacht') bewaarBank(); }

// ---------- ongedaan maken ----------
// Elke wijziging van stappen, pads, knoppen en de keten zet eerst een momentopname van de patronen en de keten neer. Een reeks gelijke
// wijzigingen (een knop draaien, een stap scrollen) binnen 700 ms is een stap. Mute en solo horen er niet bij: dat is spelen, geen werk.
const H = { ongedaan: [], opnieuw: [], sleutel: null, tijd: 0 };
const H_MAX = 100;
const momentopname = () => JSON.stringify({ p: bank.patronen, k: bank.keten, blok: T.blok });
function neem(sleutel) {
  const nu = performance.now();
  if (H.sleutel === sleutel && nu - H.tijd < 700 && H.ongedaan.length) { H.tijd = nu; return; }
  H.ongedaan.push(momentopname());
  if (H.ongedaan.length > H_MAX) H.ongedaan.shift();
  H.opnieuw.length = 0;
  H.sleutel = sleutel;
  H.tijd = nu;
  tekenHistorie();
}
function herstelMomentopname(tekst) {
  const m = JSON.parse(tekst);
  const schoon = valideerBank({ patronen: m.p, keten: m.k, mixer: bank.mixer });
  bank.patronen = schoon.patronen;
  bank.keten = schoon.keten;
  T.blok = Math.min(bank.keten.blokken.length - 1, Math.max(0, m.blok | 0));
  T.slot = blokNu().slot;
  T.sprong = null;
  T.engineSlot = null;
  if (!T.speelt) T.klinkSlot = T.slot;
  H.sleutel = null;
}
function ongedaan() {
  if (!H.ongedaan.length) { toonParam(t('ongedaan.niets')); return; }
  H.opnieuw.push(momentopname());
  herstelMomentopname(H.ongedaan.pop());
  naHerstel();
  toonParam(t('ongedaan.gedaan', { n: H.ongedaan.length }));
}
function opnieuw() {
  if (!H.opnieuw.length) { toonParam(t('opnieuw.niets')); return; }
  H.ongedaan.push(momentopname());
  herstelMomentopname(H.opnieuw.pop());
  naHerstel();
  toonParam(t('opnieuw.gedaan', { n: H.opnieuw.length }));
}
function naHerstel() {
  syncEngineNu();
  knoppenUitPatroon();
  tekenSlots();
  tekenKeten();
  tekenScherm();
  tekenStappen();
  tekenPadStippen();
  tekenPadNamen();
  tekenHistorie();
  bewaar('blok', T.blok);
  planBewaar();
}
function tekenHistorie() {
  $('b-ongedaan').disabled = !H.ongedaan.length;
  $('b-opnieuw').disabled = !H.opnieuw.length;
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

  neem(`klank:${padIndex}`);
  const pp = bank.patronen[T.slot].pads[padIndex];
  pp.klank = id;
  if (T.engineSlot === T.slot) engine?.zetKlank(padIndex, k);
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
  neem(`klank:${T.pad}`);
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

function klankVoorPad(i, p = patroon()) {
  const id = p.pads[i].klank;
  if (id && bibliotheek.perId.has(id)) return bibliotheek.perId.get(id);
  return indeling[i];
}

function registreerKlank(k) { bibliotheek.perId.set(k.id, k); }

// De motor krijgt de klanken van het patroon dat klinkt (niet per se het patroon dat je bewerkt).
function padsNaarEngine(p = bank.patronen[T.engineSlot ?? T.slot]) {
  if (!engine) return;
  for (let i = 0; i < PADS; i++) engine.zetKlank(i, klankVoorPad(i, p));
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
  const sleutel = T.aftel ? 'opname.aftellen' : !T.rec ? 'opname.uit' : T.speelt ? 'opname.loopt' : 'opname.wacht';
  $('stappen-hint').textContent = t(sleutel);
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

// De letter van een toets in een knop (een kbd met de klasse toets-label).
function toetsBadge(label) {
  const k = document.createElement('kbd');
  k.className = 'toets-label';
  k.textContent = label;
  return k;
}

// Elke knop met een data-actie krijgt zijn toets in de knop en achter de hint; een knop zonder toets bestaat niet (de toets in test/toets.mjs).
function voegBadgesToe() {
  for (const el of document.querySelectorAll('[data-actie]')) {
    const label = labelVan(el.dataset.actie);
    if (!label) continue;
    el.appendChild(toetsBadge(label));
    el.title = el.title ? `${el.title} (${label})` : label;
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
      b.title = t('pad.titel', { n: i + 1, toets: padLabel(i) });
      b.innerHTML = '<span class="pad-nr"></span><span class="pad-soort"></span><span class="pad-stip"></span><span class="pad-toonwaarde"></span><span class="pad-naam"></span><span class="pad-gloed"></span>';
      const nr = b.querySelector('.pad-nr');
      nr.append(String(i + 1));
      b.appendChild(toetsBadge(padLabel(i)));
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
    if (T.voorbeeld && T.voorbeeld.namen) {
      // een kit voorbeluisteren: de namen van die kit staan even op de pads
      el.querySelector('.pad-toonwaarde').textContent = '';
      el.querySelector('.pad-naam').textContent = T.voorbeeld.namen[i];
      el.querySelector('.pad-soort').textContent = T.voorbeeld.soorten[i];
      el.classList.add('voorbeeld');
      continue;
    }
    el.classList.remove('voorbeeld');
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
    padEls[i].classList.toggle('gedempt', !padKlinkt(bank.mixer, i));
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
  tekenMixer();
}

// Normaal speelt pad i zijn eigen klank; in de toonmodus speelt hij de klank van de gekozen pad
// op toonhoogte i (pad 1 is de grondtoon, elke volgende pad een halve toon hoger).
// tijd: een tijd op de audioklok (de herhaling plant vooruit); zonder tijd klinkt hij nu.
function slaPad(i, velocity, bron, tijd = null) {
  if (!T.aan) aanzetten();
  if (ctx && ctx.state === 'suspended') ctx.resume();
  const doel = T.toonmodus ? T.pad : i;
  const toon = T.toonmodus ? toonVanPad(i) : 0;
  const klinkt = () => {
    engine.trigger(doel, velocity, tijd ?? 0, toon);
    const wanneer = tijd ?? ctx.currentTime;
    if (T.rec && T.speelt && wanneer >= T.opnameVanaf - 0.02) {
      // een slag komt op de dichtstbijzijnde stap van het patroon dat nu klinkt (bij een keten kan dat een ander patroon zijn dan het bewerkte)
      const abs = scheduler.dichtsteStap(wanneer);
      const pos = positie(bank.keten, abs, T.versch);
      const slot = pos.blok === T.klinkBlok ? T.klinkSlot : pos.slot;
      const p = bank.patronen[slot];
      const v = Math.round(velocity * 127);
      if (v >= p.sporen[doel][pos.patroonStap]) {
        neem('opname');
        p.sporen[doel][pos.patroonStap] = v;
        p.tonen[doel][pos.patroonStap] = toon;
      }
      if (slot === T.slot && doel === T.pad) tekenStappen();
      if (slot === T.slot) tekenPadStippen();
      tekenSlots();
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
  neem(`klank:${T.pad}`);
  patroon().pads[T.pad].klank = k.id;
  if (T.engineSlot === T.slot) engine?.zetKlank(T.pad, k);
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
    b.dataset.tTitle = 'stap.titel';
    b.title = t('stap.titel');
    b.innerHTML = `<span class="stap-led"></span><span class="stap-r"></span><span class="stap-nr">${s + 1}</span>`;
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (T.leren) return;
      neem(`stap:${T.slot}:${T.pad}`);
      const spoor = patroon().sporen[T.pad];
      const ratchet = patroon().ratchet[T.pad];
      const was = spoor[s];
      T.cursor = s;
      // alt-klik (1.11): 1, 2, 3 of 4 slagen in deze stap (ratchet); een lege stap gaat aan met 2
      if (e.altKey && e.button === 0) {
        if (was > 0) ratchet[s] = volgendeRatchet(ratchet[s]);
        else { spoor[s] = 100; ratchet[s] = 2; }
        naStapWijziging(s);
        return;
      }
      if (e.button === 2) spoor[s] = 0;
      else spoor[s] = was > 0 && !e.shiftKey ? 0 : (e.shiftKey ? 127 : 100);
      if (spoor[s] === 0) ratchet[s] = 1;
      naStapWijziging(s);
    });
    b.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.altKey) { zetStapToon(s, patroon().tonen[T.pad][s] + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 12 : 1)); return; }
      neem(`stapwiel:${T.slot}:${T.pad}:${s}`);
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

function stapTekst(s) {
  const v = patroon().sporen[T.pad][s];
  const r = ratchetVan(patroon(), T.pad, s);
  if (v <= 0) return t('param.stapUit', { stap: s + 1 });
  return r > 1 ? t('param.stapRatchet', { stap: s + 1, v, n: r }) : t('param.stapSnelheid', { stap: s + 1, v });
}

function naStapWijziging(s) {
  tekenStappen();
  tekenPadStippen();
  tekenSlots();
  toonParam(stapTekst(s));
  planBewaar();
}

function tekenStappen() {
  const spoor = patroon().sporen[T.pad];
  for (let s = 0; s < STAPPEN; s++) {
    const v = spoor[s];
    // ratchet: een streepje per slag onder de led (alleen bij 2, 3 of 4)
    const r = v > 0 ? ratchetVan(patroon(), T.pad, s) : 1;
    if (stapEls[s].dataset.r !== String(r)) {
      stapEls[s].dataset.r = String(r);
      stapEls[s].querySelector('.stap-r').innerHTML = r > 1 ? '<i></i>'.repeat(r) : '';
    }
    stapEls[s].classList.toggle('aan', v > 0);
    stapEls[s].classList.toggle('cursor', s === T.cursor);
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
  neem(`toon:${T.slot}:${T.pad}:${s}`);
  const tonen = patroon().tonen[T.pad];
  tonen[s] = klemToon(waarde);
  tekenTonen();
  tekenPadStippen();
  toonParam(t('param.stapToon', { stap: s + 1, toon: tonen[s] === 0 ? t('toon.grond') : t('waarde.st', { v: toonTekst(tonen[s]) }) }));
  if (engine && engine.klaar && T.engineSlot === T.slot) engine.trigger(T.pad, 0.8, 0, tonen[s]); // laat hem horen
  planBewaar();
}

// De stapcursor: met de pijltjestoetsen loop je langs de stappen van de gekozen pad. Omhoog zet een stap aan of maakt hem harder,
// omlaag zacht of uit; met shift verandert de toon van de stap.
function stapToets(actie, shift) {
  if (T.cursor < 0) T.cursor = actie === 'stapLinks' ? STAPPEN - 1 : 0;
  else if (actie === 'stapLinks') T.cursor = (T.cursor + STAPPEN - 1) % STAPPEN;
  else if (actie === 'stapRechts') T.cursor = (T.cursor + 1) % STAPPEN;
  const s = T.cursor;
  if (actie === 'stapOmhoog' || actie === 'stapOmlaag') {
    const op = actie === 'stapOmhoog';
    if (shift) { zetStapToon(s, patroon().tonen[T.pad][s] + (op ? 1 : -1)); tekenStappen(); return; }
    neem(`stap:${T.slot}:${T.pad}`);
    const spoor = patroon().sporen[T.pad];
    const was = spoor[s];
    spoor[s] = op ? (was === 0 ? 100 : Math.min(127, was + 16)) : (was <= 16 ? 0 : was - 16);
    if (spoor[s] === 0) patroon().ratchet[T.pad][s] = 1;
    naStapWijziging(s);
    return;
  }
  tekenStappen();
  toonParam(stapTekst(s));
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

// ---------- mute en solo per pad ----------
const mixerEls = [];
function bouwMixer() {
  const wrap = $('mixer');
  for (let i = 0; i < PADS; i++) {
    const cel = document.createElement('div');
    cel.className = 'mixer-cel';
    cel.innerHTML = `<span class="mixer-nr">${i + 1}</span>`;
    const m = document.createElement('button');
    m.type = 'button';
    m.className = 'mixer-knop mute';
    m.textContent = t('mixer.m');
    m.title = t('mixer.mute.titel', { n: i + 1 });
    m.setAttribute('aria-label', t('mixer.mute.aria', { n: i + 1 }));
    m.addEventListener('click', () => zetMute(i));
    const s = document.createElement('button');
    s.type = 'button';
    s.className = 'mixer-knop solo';
    s.textContent = t('mixer.s');
    s.title = t('mixer.solo.titel', { n: i + 1 });
    s.setAttribute('aria-label', t('mixer.solo.aria', { n: i + 1 }));
    s.addEventListener('click', () => zetSolo(i));
    cel.append(m, s);
    wrap.appendChild(cel);
    mixerEls.push({ cel, m, s });
  }
}

function tekenMixer() {
  for (let i = 0; i < PADS; i++) {
    const { cel, m, s } = mixerEls[i];
    m.classList.toggle('aan', !!bank.mixer.mute[i]);
    s.classList.toggle('aan', !!bank.mixer.solo[i]);
    m.setAttribute('aria-pressed', bank.mixer.mute[i] ? 'true' : 'false');
    s.setAttribute('aria-pressed', bank.mixer.solo[i] ? 'true' : 'false');
    cel.classList.toggle('gekozen', i === T.pad);
    cel.classList.toggle('stil', !padKlinkt(bank.mixer, i));
  }
  tekenPadStippen();
}

function zetMute(i) {
  bank.mixer.mute[i] = !bank.mixer.mute[i];
  tekenMixer();
  toonParam(t(bank.mixer.mute[i] ? 'mixer.gedempt' : 'mixer.aan', { pad: i + 1 }));
  planBewaar();
}
function zetSolo(i) {
  bank.mixer.solo[i] = !bank.mixer.solo[i];
  tekenMixer();
  toonParam(t(bank.mixer.solo[i] ? 'mixer.soloAan' : 'mixer.soloUit', { pad: i + 1 }));
  planBewaar();
}

// ---------- knoppen ----------
const procent = (v) => t('waarde.procent', { v: Math.round(v * 100) });
const tijdTekst = (s) => (s < 1 ? t('waarde.ms', { v: Math.round(s * 1000) }) : t('waarde.s', { v: s.toFixed(2) }));
const SPECS = {
  vol: { min: 0, max: 1, standaard: 0.8, format: procent },
  toon: { min: -12, max: 12, standaard: 0, stap: 1, bipolair: true, format: (v) => t('waarde.st', { v: `${v > 0 ? '+' : ''}${v}` }) },
  lengte: {
    min: 0, max: 1, standaard: 1,
    format: (v) => {
      const s = lengteNaarSeconden(v);
      return s === null ? t('waarde.vol') : tijdTekst(s);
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
  // de omhulling per pad: waar de klank begint, hoe hij invalt, hoe hij wegzakt en hoe hij uitloopt na lengte
  start: { min: 0, max: 0.9, standaard: 0, format: (v) => (v <= 0 ? t('waarde.begin') : procent(v)) },
  attack: { min: 0, max: 1, standaard: 0, format: (v) => (v <= 0 ? t('waarde.direct') : tijdTekst(attackNaarSeconden(v))) },
  decay: { min: 0, max: 1, standaard: 1, format: (v) => { const s = decayNaarSeconden(v); return s === null ? t('waarde.vol') : tijdTekst(s); } },
  release: { min: 0, max: 1, standaard: 0, format: (v) => { const s = releaseNaarSeconden(v); return s === null ? t('waarde.auto') : tijdTekst(s); } },
  tempo: { min: 40, max: 240, standaard: 88, stap: 1, format: (v) => t('waarde.bpm', { v }) },
  swing: { min: 50, max: 75, standaard: 54, stap: 1, format: procent },
  tape: { min: 0, max: 1, standaard: 0.25, format: procent },
  galm: { min: 0, max: 1, standaard: 0.2, format: procent },
};
const LABELS = new Proxy({}, { get: (_, naam) => (typeof naam === 'string' ? t(`knop.${naam}`) : undefined) });
const paramKnop = (naam, v) => t('param.knop', { knop: LABELS[naam], waarde: SPECS[naam].format(v) });
const PADPARAMS = ['vol', 'toon', 'lengte', 'filter', 'start', 'attack', 'decay', 'release'];
const knoppen = {};

function bouwKnoppen() {
  for (const cel of document.querySelectorAll('.knop-cel')) {
    const naam = cel.dataset.knop;
    const el = cel.querySelector('.knop');
    el.dataset.control = naam;
    const spec = { ...SPECS[naam] };
    spec.toets = knopLabel(naam);
    spec.leren = () => T.leren;
    spec.onLeer = () => wapen(naam);
    spec.onAanraking = (v) => toonParam(paramKnop(naam, v));
    spec.onChange = (v) => {
      toonParam(paramKnop(naam, v));
      neem(`knop:${naam}:${T.slot}:${T.pad}`);
      const p = patroon();
      const klinkt = T.engineSlot === T.slot; // de motor hoort bij het patroon dat je bewerkt (stil, of net het patroon dat klinkt)
      if (PADPARAMS.includes(naam)) {
        p.pads[T.pad][naam] = v;
        if (klinkt) engine?.zetParams(T.pad, { [naam]: v });
      } else if (naam === 'tempo') {
        p.bpm = v; $('s-tempo').textContent = v;
        if (klinkt) { scheduler.bpm = v; engine?.zetBpm(v); }
      } else if (naam === 'swing') {
        p.swing = v; $('s-swing').textContent = v;
        if (klinkt) scheduler.swing = v;
      } else if (naam === 'tape') {
        p.tape = v;
        if (klinkt) engine?.zetTape(v);
      } else if (naam === 'galm') {
        p.galm = v;
        if (klinkt) engine?.zetGalm(v);
      }
      planBewaar();
    };
    knoppen[naam] = new Knop(el, spec);
    // de korte uitleg bij hover, met de toets erachter
    const uitleg = `${t(`knop.${naam}.titel`)} (${knopLabel(naam)})`;
    el.title = uitleg;
    cel.querySelector('label').title = uitleg;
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

// De motor krijgt een patroon: de knoppen van elke pad, de tape en de galm, het tempo en de klanken. Alleen het patroon dat klinkt.
function patroonNaarEngine(slot = T.slot) {
  if (!engine) return;
  const p = bank.patronen[slot];
  T.engineSlot = slot;
  p.pads.forEach((pp, i) => engine.zetParams(i, pp));
  engine.zetTape(p.tape);
  engine.zetGalm(p.galm);
  engine.zetBpm(p.bpm);
  padsNaarEngine(p);
  scheduler.bpm = p.bpm;
  scheduler.swing = p.swing;
}

// Na een wijziging van het bewerkte patroon (stil: meteen; speelt: het klinkende patroon blijft tot de volgende maat zoals het was).
function syncEngineNu() {
  if (!engine) { T.engineSlot = T.slot; return; }
  patroonNaarEngine(T.speelt ? (T.engineSlot ?? T.klinkSlot) : T.slot);
}

// ---------- kit en audio ----------
function zetKitStatus(status, tekst) {
  const led = $('led-kit');
  led.classList.remove('aan', 'synth', 'wacht');
  led.classList.add(status);
  $('kit-naam').textContent = tekst;
}

// De eigen kits (1.12): uit de map eigen-kits (de muziekkamer schrijft ze daar). Hun naam is data, geen schermtekst.
let eigenKits = [];
let eigenKitsBelofte = Promise.resolve([]);
// Pas na de gekozen kit, en alleen als er kits zijn (of een eigen kit gekozen is): zonder kits (zoals de publieke versie) vraagt hij de
// lijst niet op, dus geen 404 in de console. De server van de muziekkamer en serve.cmd zetten een lege lijst neer.
function peilEigenKits() {
  eigenKitsBelofte = kitBelofte
    .then(() => (bibliotheek.kit || gekozenKit().eigen ? laadEigenKits() : []))
    .then((l) => { eigenKits = l; tekenKitOpties(); return l; });
  return eigenKitsBelofte;
}
const kitInfo = (id) => KITS.find((k) => k.id === id) || eigenKits.find((k) => k.id === id) || (gekozenKit().id === id ? gekozenKit() : null);
function kitNaam(id) {
  const k = kitInfo(id);
  if (!k?.eigen) return t(`kit.${id}`);
  return eigenKits.find((x) => x.id === id)?.naam || (id === gekozenKit().id && bibliotheek.kit ? bibliotheek.kit.naam : t('kit.eigenWeg'));
}
const optie = (id, nu, naam) => {
  const o = document.createElement('option');
  o.value = id;
  o.textContent = naam;
  if (id === nu) o.selected = true;
  return o;
};
function tekenKitOpties() {
  const sel = $('kit-keuze');
  if (!sel) return;
  const nu = gekozenKit().id;
  sel.textContent = '';
  for (const k of KITS) sel.append(optie(k.id, nu, t(`kit.${k.id}`)));
  const eigen = [...eigenKits];
  if (gekozenKit().eigen && !eigen.some((k) => k.id === nu)) eigen.push(gekozenKit());
  if (eigen.length) {
    const groep = document.createElement('optgroup');
    groep.label = t('kit.eigenGroep');
    for (const k of eigen) groep.append(optie(k.id, nu, kitNaam(k.id)));
    sel.append(groep);
  }
  tekenKitKnoppen();
}

// De kitkeuze in de kop: kiezen laat de kit horen (op elke pad een klank), laden doet de pagina opnieuw met ?kit=..., de patronen blijven bewaard.
function vulKitKeuze() {
  const sel = $('kit-keuze');
  if (!sel) return;
  tekenKitOpties();
  // Kiezen IS laden (zijn test 2-12: alleen horen en dan terugspringen naar de oude kit voelde stuk). De focus gaat eerst
  // van de lijst af: anders slikt de lijst elke toets en kiest een letter een andere kit. Horen zonder laden blijft de knop HEAR.
  sel.addEventListener('change', () => { sel.blur(); tekenKitKnoppen(); kitLaden(); });
  tekenKitKnoppen();
}
function tekenKitKnoppen() {
  const sel = $('kit-keuze');
  if (!sel) return;
  $('b-kit-laad').disabled = sel.value === gekozenKit().id;
}

// Leest kit.json (alleen namen) zodra de pagina er is; de audio volgt bij het aanzetten.
// Een eigen kit (1.12) noemt klanken uit meerdere kits, de synth en eigen klanken: zijn indeling wacht op de eigen klanken uit de opslag.
function kitTelTekst(kit, n) {
  if (!kit?.eigen) return t('kit.klaar', { naam: kit?.naam, n });
  return kit.mist ? t('kit.eigenMist', { naam: kit.naam, n: kit.mist }) : t('kit.eigen', { naam: kit.naam });
}
function peilKit() {
  const keuze = gekozenKit();
  kitBelofte = (keuze.eigen ? laadEigenKit(keuze.pad).then((kit) => eigenBelofte.then(() => kit)) : laadKitLijst(KIT_PAD))
    .then((kit) => {
      bibliotheek.kit = kit;
      for (const k of kit.lijst) bibliotheek.perId.set(k.id, k);
      indeling = standaardIndeling(kit.lijst, synth, kit.eigen ? bibliotheek.perId : null);
      if (kit.eigen) kit.mist = eigenKitMist(indeling, kit.lijst.pads);
      zetKitStatus('wacht', kitTelTekst(kit, kit.lijst.length));
      if (kit.eigen) tekenKitOpties();
    })
    .catch(() => {
      bibliotheek.kit = null;
      indeling = standaardIndeling([], synth);
      zetKitStatus('synth', t('kit.geen'));
      // Zonder de eerste kit (zoals op GitHub, waar de kits niet meegaan) doet de kitkeuze niets: weg ermee.
      // Staat een andere kit gekozen die ontbreekt, dan blijft de keuze, om terug te kunnen.
      if (gekozenKit().id === KITS[0].id) $('kitkeuze')?.setAttribute('hidden', '');
    })
    .then(() => {
      padsNaarEngine();
      tekenPadNamen();
      tekenScherm();
    });
  return kitBelofte;
}

// Een kit voorbeluisteren: op elke pad klinkt kort de klank die de kit daar zou zetten, en de namen staan even op de pads. Niets wordt
// geladen of veranderd; pas LADEN zet de kit op de pads.
const voorbeeldKits = new Map();
const voorbeeld = { token: 0, bronnen: [], timers: [] };
function stopVoorbeeld() {
  voorbeeld.token++;
  for (const b of voorbeeld.bronnen) { try { b.stop(); } catch (e) { /* al gestopt */ } }
  voorbeeld.bronnen = [];
  for (const id of voorbeeld.timers) clearTimeout(id);
  voorbeeld.timers = [];
  if (T.voorbeeld) {
    T.voorbeeld = null;
    for (const el of padEls) el.classList.remove('voorbeeld-nu');
    tekenPadNamen();
  }
}
async function haalBuffer(k) {
  if (k.buffer || !k.url) return;
  const r = await fetch(k.url, { cache: 'force-cache' });
  if (!r.ok) throw new Error(String(r.status));
  k.buffer = await ctx.decodeAudioData(await r.arrayBuffer());
}
async function luisterKit(id) {
  await eigenKitsBelofte;
  const kit = kitInfo(id);
  if (!kit) return null;
  stopVoorbeeld();
  const token = voorbeeld.token;
  const naam = kitNaam(id);
  if (!T.aan) aanzetten();
  await klaarBelofte;
  if (token !== voorbeeld.token) return null;
  toonParam(t('kit.luisterLaadt', { naam }));
  let ind;
  try {
    if (id === gekozenKit().id && bibliotheek.kit) ind = indeling;
    else {
      let data = voorbeeldKits.get(id);
      if (!data) { data = await (kit.eigen ? laadEigenKit(kit.pad) : laadKitLijst(kit.pad)); voorbeeldKits.set(id, data); }
      ind = standaardIndeling(data.lijst, synth, kit.eigen ? bibliotheek.perId : null);
    }
    if (synth.some((k) => !k.buffer)) synthBuffers(ctx, synth);
    const rij = ind.filter((k) => k.url && !k.buffer);
    for (let i = 0; i < rij.length; i += 6) await Promise.all(rij.slice(i, i + 6).map((k) => haalBuffer(k)));
  } catch (e) {
    if (token === voorbeeld.token) toonParam(t('kit.luisterMist', { naam }));
    return null;
  }
  if (token !== voorbeeld.token) return null;
  const STAP = 0.2; // seconden tussen twee pads
  const MAX = 0.5;  // hoe lang elke klank klinkt
  const t0 = ctx.currentTime + 0.08;
  T.voorbeeld = { id, namen: ind.map((k) => klankKort(k)), soorten: ind.map((k) => (k.bron === 'eigen' ? t('bron.eigen') : soortTitel(k))) };
  tekenPadNamen();
  ind.forEach((k, i) => {
    if (!k.buffer) return;
    const bron = ctx.createBufferSource();
    const g = ctx.createGain();
    const duur = Math.min(k.buffer.duration, MAX);
    const begin = t0 + i * STAP;
    bron.buffer = k.buffer;
    g.gain.setValueAtTime(0.85, begin);
    g.gain.setValueAtTime(0.85, begin + Math.max(0, duur - 0.08));
    g.gain.linearRampToValueAtTime(0, begin + duur);
    bron.connect(g);
    g.connect(engine.master);
    bron.start(begin);
    bron.stop(begin + duur + 0.02);
    voorbeeld.bronnen.push(bron);
    voorbeeld.timers.push(setTimeout(() => {
      if (token !== voorbeeld.token) return;
      lichtPad(i, 0.8);
      for (const el of padEls) el.classList.remove('voorbeeld-nu');
      padEls[i].classList.add('voorbeeld-nu');
      toonParam(t('kit.luisterPad', { naam, pad: i + 1, klank: klankTitel(k) }));
    }, Math.max(0, (begin - ctx.currentTime) * 1000)));
  });
  voorbeeld.timers.push(setTimeout(() => {
    if (token !== voorbeeld.token) return;
    stopVoorbeeld();
    toonParam(t(id === gekozenKit().id ? 'kit.luisterKlaarNu' : 'kit.luisterKlaar', { naam }));
  }, (t0 - ctx.currentTime + ind.length * STAP + 0.4) * 1000));
  return { id, namen: T.voorbeeld.namen, lengtes: ind.map((k) => (k.buffer ? k.buffer.length : 0)) };
}

function kitKiezen(delta) {
  const sel = $('kit-keuze');
  if (!sel || sel.closest('[hidden]')) return;
  const n = sel.options.length;
  sel.selectedIndex = (sel.selectedIndex + delta + n) % n;
  tekenKitKnoppen();
  luisterKit(sel.value);
}

function kitLaden() {
  const sel = $('kit-keuze');
  if (!sel || sel.value === gekozenKit().id) { toonParam(t('kit.alGeladen')); return; }
  spoelBewaar();
  kiesKit(sel.value);
}

function aanzetten() {
  if (T.aan) return klaarBelofte;
  T.aan = true;
  ctx = new AudioContext({ latencyHint: 'interactive' });
  engine = new Engine(ctx, { workletUrl: WORKLET_URL });
  synthBuffers(ctx, synth);
  patroonNaarEngine(T.slot);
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
    if (kit.eigen) { zetKitStatus('aan', kitTelTekst(kit, kit.lijst.length)); return; } // een eigen kit heeft alleen zijn zestien
    zetKitStatus('aan', t('kit.deel', { naam: kit.naam, n: 16, totaal: kit.lijst.length }));
    decodeer(ctx, kit.lijst, 3, (n) => {
      if (n % 8 === 0 || n === kit.lijst.length) zetKitStatus('aan', t('kit.deel', { naam: kit.naam, n: Math.min(n + 16, kit.lijst.length), totaal: kit.lijst.length }));
    }).then(() => zetKitStatus('aan', t('kit.klaar', { naam: kit.naam, n: kit.lijst.length })));
  });
  return klaarBelofte;
}

// ---------- transport ----------
function speel(opties = {}) {
  if (T.speelt) return;
  if (!T.aan) aanzetten();
  const start = () => {
    if (T.speelt) return;
    T.speelt = true;
    T.versch = blokStart(bank.keten, T.blok); // de klok begint bij het gekozen blok
    T.sprong = null;
    T.vorigePos = -1;
    T.afsluiten = false;
    T.klinkBlok = -1;
    T.engineSlot = null;
    scheduler.stappen = 1 << 30; // de klok telt door; de keten rekent de plek in het patroon uit
    scheduler.planStap = planStap;
    const p0 = bank.patronen[blokNu().slot];
    scheduler.bpm = p0.bpm;
    scheduler.swing = p0.swing;
    const nu = ctx.currentTime;
    const vanaf = opties.vanaf ?? nu;
    T.opnameVanaf = vanaf + scheduler.aanloop;
    scheduler.start(vanaf);
    clearInterval(timer);
    timer = setInterval(tik, 25);
    tik();
    $('b-speel').classList.add('aan');
    $('b-speel').querySelector('.ikoon').innerHTML = '&#9632;';
    tekenKeten();
    tekenStappenKop();
  };
  if (engine && engine.klaar) start(); else klaarBelofte.then(start);
}

// Stoppen: alles klinkt weg in 30 ms. zacht: de keten is uitgespeeld, dan mogen de staarten uitklinken.
function stop(zacht = false) {
  const wasAftellen = !!T.aftel;
  annuleerAftellen();
  T.speelt = false;
  T.sprong = null;
  T.rec = false;
  $('b-opn').classList.remove('aan');
  scheduler.stop();
  scheduler.planStap = null;
  clearInterval(timer);
  timer = null;
  uiRij.length = 0;
  tekenStapNu(-1);
  tekenKetenNu(-1);
  if (!zacht) engine?.stilte();
  $('b-speel').classList.remove('aan');
  $('b-speel').querySelector('.ikoon').innerHTML = '&#9654;';
  if (engine) { T.engineSlot = null; patroonNaarEngine(T.slot); }
  T.klinkSlot = T.slot;
  tekenKeten();
  tekenStappenKop();
  if (wasAftellen) toonParam(t('opname.afgebroken'));
}

function toggleSpeel() { if (T.speelt || T.aftel) stop(); else speel(); }

// Opnemen: staat de klok stil, dan telt REC eerst een maat af (vier tikken op het tempo) en begint dan met spelen en opnemen. Speelt de klok al,
// dan neemt REC meteen op.
function toggleRec() {
  if (T.aftel) { stop(); return; }
  if (T.rec) {
    T.rec = false;
    $('b-opn').classList.remove('aan');
    toonParam(t('opname.paramUit'));
    tekenStappenKop();
    return;
  }
  T.rec = true;
  $('b-opn').classList.add('aan');
  if (T.speelt) { T.opnameVanaf = 0; toonParam(t('opname.paramAan')); tekenStappenKop(); return; }
  startAftellen();
}

function annuleerAftellen() {
  if (!T.aftel) return;
  for (const id of T.aftel.timers) clearTimeout(id);
  T.aftel = null;
}

function startAftellen() {
  if (!T.aan) aanzetten();
  const loop = () => {
    const beat = 60 / patroon().bpm;
    const c0 = ctx.currentTime + 0.12;
    T.aftel = { timers: [] };
    for (let k = 0; k < 4; k++) {
      engine.klik(c0 + k * beat, k === 0);
      T.aftel.timers.push(setTimeout(() => toonParam(t('opname.aftel', { n: 4 - k })), Math.max(0, (c0 + k * beat - ctx.currentTime) * 1000)));
    }
    // de klok begint precies op de eerste tel na het aftellen
    speel({ vanaf: c0 + 4 * beat - scheduler.aanloop });
    T.aftel.timers.push(setTimeout(() => { T.aftel = null; tekenStappenKop(); toonParam(t('opname.paramAan')); }, Math.max(0, (c0 + 4 * beat - ctx.currentTime) * 1000)));
    tekenStappenKop();
  };
  if (engine && engine.klaar) loop(); else klaarBelofte.then(loop);
}

function toggleMetro() {
  T.metro = !T.metro;
  $('b-metro').classList.toggle('aan', T.metro);
  bewaar('metro', T.metro);
  toonParam(t(T.metro ? 'metro.aan' : 'metro.uit'));
}

function zetFill(aan) {
  if (T.fill === aan) return;
  T.fill = aan;
  $('b-fill').classList.toggle('aan', aan);
  if (aan) toonParam(t('fill.aan'));
}

function wis(alles) {
  neem(alles ? `wis:${T.slot}` : `wis:${T.slot}:${T.pad}`);
  const p = patroon();
  if (alles) { for (const sp of p.sporen) sp.fill(0); for (const tn of p.tonen) tn.fill(0); for (const r of p.ratchet) r.fill(1); toonParam(t('wis.patroon', { slot: SLOTNAMEN[T.slot] })); }
  else { p.sporen[T.pad].fill(0); p.tonen[T.pad].fill(0); p.ratchet[T.pad].fill(1); toonParam(t('wis.spoor', { pad: T.pad + 1 })); }
  tekenStappen();
  tekenPadStippen();
  tekenSlots();
  planBewaar();
}

// De fill: zolang de toets vastgehouden wordt, klinkt er een variatie bovenop de loop: de hats dubbel en op de laatste tel een snareroffel.
function fillDoelen(p) {
  const hatPads = [];
  let snarePad = -1;
  for (let i = 0; i < PADS; i++) {
    const soort = klankVoorPad(i, p).soort;
    if (soort === 'hat') hatPads.push(i);
    else if (soort === 'snare' && snarePad < 0) snarePad = i;
  }
  return { hatPads, snarePad };
}

// De klok loopt door de keten: elke klokstap hoort bij een blok, een patroon en een stap van dat patroon. planStap loopt voor elke stap, in volgorde,
// en bepaalt dat: een wissel van patroon (of een sprong naar een ander blok) landt altijd op een maatlijn, zodat het wisselen strak is; elke stap
// krijgt het tempo en de swing van zijn eigen patroon, dus het tempo verspringt precies op de grens van een blok; en bij een keten zonder lus
// stopt de klok aan het eind. Staarten klinken gewoon uit.
function planStap(abs) {
  let pos = positie(bank.keten, abs, T.versch);
  if (T.sprong !== null && pos.lokaal % 16 === 0) {
    T.versch = verschuivingNaarBlok(bank.keten, Math.min(T.sprong, bank.keten.blokken.length - 1), abs);
    T.sprong = null;
    T.vorigePos = -1;
    pos = positie(bank.keten, abs, T.versch);
    tekenKeten();
  }
  if (!bank.keten.lus && T.vorigePos >= 0 && pos.pos < T.vorigePos) return { einde: true };
  T.vorigePos = pos.pos;
  if (pos.blok !== T.klinkBlok || pos.patroonStap === 0) { T.klinkBlok = pos.blok; T.klinkSlot = pos.slot; }
  const p = bank.patronen[T.klinkSlot];
  return { bpm: p.bpm, swing: p.swing, pos, slot: T.klinkSlot };
}

function tik() {
  const events = scheduler.advance(ctx.currentTime);
  if (scheduler.eindTijd !== null && !T.afsluiten) {
    // de keten is een keer uitgespeeld: de klok stopt zodra de laatste stap voorbij is
    T.afsluiten = true;
    setTimeout(() => { if (T.speelt && T.afsluiten) { stop(true); toonParam(t('keten.uitgespeeld')); } }, Math.max(0, (scheduler.eindTijd - ctx.currentTime) * 1000));
  }
  for (const ev of events) {
    const { pos, slot } = ev.info;
    if (T.engineSlot !== slot) patroonNaarEngine(slot);
    const p = bank.patronen[slot];
    const slagen = [];
    for (let pad = 0; pad < PADS; pad++) {
      if (!padKlinkt(bank.mixer, pad)) continue;
      const v = p.sporen[pad][pos.patroonStap];
      if (v > 0) {
        const toon = p.tonen[pad][pos.patroonStap];
        // ratchet (1.11): de slagen binnen de stap, op zijn lengte zoals hij klinkt (ev.stap heeft dezelfde even of oneven als de swing)
        for (const dt of ratchetTijden(ev.stap, p.bpm, p.swing, ratchetVan(p, pad, pos.patroonStap))) engine.trigger(pad, v / 127, ev.tijd + dt, toon);
        slagen.push([pad, v / 127, toon]);
      }
    }
    if (T.fill) {
      const d = stapDuur(p.bpm);
      for (const x of fillSlagen(p, pos.patroonStap, fillDoelen(p))) {
        if (!padKlinkt(bank.mixer, x.pad)) continue;
        engine.trigger(x.pad, x.velocity, ev.tijd + x.deel * d, x.toon);
        if (x.deel === 0) slagen.push([x.pad, x.velocity, x.toon]);
      }
    }
    if (T.metro && pos.lokaal % 4 === 0) engine.klik(ev.tijd, pos.patroonStap === 0);
    uiRij.push({ tijd: ev.tijd, stap: pos.patroonStap, blok: pos.blok, slot, slagen });
    if (T.spoor) T.spoor.push({ abs: ev.stap, pos: pos.pos, blok: pos.blok, stap: pos.patroonStap, slot, tijd: ev.tijd, pads: slagen.map((x) => x[0]) });
  }
}

function frame() {
  if (ctx && T.speelt && uiRij.length) {
    const nu = ctx.currentTime - (ctx.outputLatency || 0) + 0.008;
    while (uiRij.length && uiRij[0].tijd <= nu) {
      const ev = uiRij.shift();
      tekenStapNu(ev.slot === T.slot ? ev.stap : -1);
      tekenKetenNu(ev.blok);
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
    if (ctx) { herhaling.aan(actie.pad, actie.velocity, ctx.currentTime, { anker: herhaalAnker(ctx.currentTime) }); regelHerhaling(); }
  } else if (actie.soort === 'padLos') {
    herhaling.los(actie.pad); regelHerhaling();
  } else if (actie.soort === 'druk') {
    herhaling.druk(actie.waarde);
  } else if (actie.soort === 'herhaal') {
    kiesHerhaling(actie.verdeling);
  } else if (actie.soort === 'fader') {
    zetFader(actie.fader, actie.waarde);
  } else if (actie.soort === 'transport') {
    if (actie.actie === 'start') speel(); else stop();
  } else if (actie.soort === 'control') {
    knoppen[actie.control]?.zetGenormaliseerd(actie.waarde, 'midi');
  } else if (actie.soort === 'toets') {
    if (actie.control === 'play') toggleSpeel(); else toggleRec();
  }
}

// Een fader van de MPD32 (F1 tot F8): het volume van pad 1 tot 8 in het patroon dat je bewerkt, dezelfde waarde als de knop vol van die pad.
// De Control Bank: bank A (fader 0 tot 7) is pad 1 tot 8, bank B (8 tot 15) pad 9 tot 16; bank C (16 tot 23) heeft hier geen doel.
function zetFader(i, w) {
  const p = patroon();
  if (!p.pads[i]) return;
  neem(`fader:${i}:${T.slot}`);
  p.pads[i].vol = w;
  if (T.engineSlot === T.slot) engine?.zetParams(i, { vol: w });
  if (i === T.pad) knoppen.vol.zet(w, { stil: true });
  toonParam(t('fader.param', { pad: i + 1, v: procent(w) }));
  planBewaar();
}

function zetVast(aan) {
  midiMap.vasteAanslag = herhaling.vast = !!aan;
  if (aan) herhaling.druk(0);
  bewaar('vast', !!aan);
  $('b-vast').classList.toggle('aan', !!aan);
  toonParam(t(aan ? 'vast.aan' : 'vast.uit'));
}

// De herhaling: een schakelaar kiest de verdeling (dezelfde nog eens: uit). Het raster is de klok als hij loopt, anders de aanslag zelf.
function kiesHerhaling(i) {
  const v = herhaling.kies(i);
  toonParam(v === null ? t('herhaal.uit') : t('herhaal.aan', { v: VERDELINGEN[v].naam }));
  regelHerhaling();
}
function herhaalAnker(nu) {
  if (!T.speelt || !scheduler.loopt) return nu;
  return scheduler.volgendeTijd - (scheduler.volgendeStap % 4) * stapDuur(scheduler.bpm); // een tel van de klok
}
// De timer loopt alleen zolang er een pad vast is en een verdeling gekozen.
function regelHerhaling() {
  if (herhaling.actief() && ctx && !herhaalTimer) { herhaalTimer = setInterval(herhaalTik, 25); herhaalTik(); }
  else if (!herhaling.actief() && herhaalTimer) { clearInterval(herhaalTimer); herhaalTimer = null; }
}
function herhaalTik() {
  if (!herhaling.actief() || !ctx) { regelHerhaling(); return; }
  const nu = ctx.currentTime;
  const bpm = T.speelt ? scheduler.bpm : patroon().bpm;
  for (const ev of herhaling.plan(nu, nu + 0.1, { bpm })) slaPad(ev.pad, ev.velocity, 'herhaal', ev.tijd);
}

function zetMidiStatus({ status, tekst }) {
  const led = $('led-midi');
  led.classList.remove('aan', 'wacht', 'geen');
  led.classList.add(status);
  $('midi-naam').textContent = tekst;
  if (status !== 'aan') { herhaling.allesLos(); regelHerhaling(); } // eruit getrokken: zijn note-offs komen nooit meer
}

// ---------- slots en de keten ----------
const slotEls = [];
function bouwSlots() {
  const wrap = $('slots');
  for (let i = 0; i < SLOTS; i++) {
    const b = document.createElement('button');
    b.className = 'slot';
    b.append(SLOTNAMEN[i], toetsBadge(slotLabel(i)));
    const slotHint = `${t('slot.titel')} (${slotLabel(i)})`;
    b.title = slotHint;
    b.addEventListener('click', (e) => {
      if (e.shiftKey && i !== T.slot) {
        neem('slotkopie');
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
      if (naam !== null) { neem('naam'); bank.patronen[i].naam = naam.trim().slice(0, 16) || t('slot.leeg'); planBewaar(); tekenScherm(); }
    });
    wrap.appendChild(b);
    slotEls.push(b);
  }
}

function tekenSlots() {
  const inKeten = new Set(bank.keten.blokken.map((b) => b.slot));
  for (let i = 0; i < SLOTS; i++) {
    slotEls[i].classList.toggle('aan', i === T.slot);
    slotEls[i].classList.toggle('inhoud', bank.patronen[i].sporen.some((sp) => sp.some((v) => v > 0)));
    slotEls[i].classList.toggle('inketen', inKeten.has(i));
  }
}

// Een ander patroon in het gekozen blok. Staat de klok stil, dan klinkt het meteen; speelt hij, dan wisselt het geluid bij de volgende
// maatlijn (tik() leest het blok pas dan opnieuw), terwijl je het nieuwe patroon al kunt bewerken.
function kiesSlot(i) {
  blokNu().slot = i;
  T.slot = i;
  bewaar('slot', i);
  syncEngineNu();
  if (!T.speelt) T.klinkSlot = i;
  scheduler.bpm = (T.speelt ? bank.patronen[T.engineSlot ?? T.klinkSlot] : patroon()).bpm;
  planBewaar();
  knoppenUitPatroon();
  tekenSlots();
  tekenKeten();
  tekenScherm();
  tekenStappen();
  tekenPadStippen();
  tekenPadNamen();
  toonParam(t('slot.gekozen', { slot: SLOTNAMEN[i], naam: patroonNaam(patroon()) }));
}

const blokEls = [];
function maakBlokEl() {
  const el = document.createElement('div');
  el.className = 'blok';
  el.setAttribute('role', 'listitem');
  el.innerHTML = '<button type="button" class="blok-kies"><span class="blok-nr"></span><span class="blok-slot"></span></button><button type="button" class="blok-len"></button>';
  const kies = el.querySelector('.blok-kies');
  const len = el.querySelector('.blok-len');
  kies.title = t('keten.blok.titel');
  len.title = t('keten.lengte.titel');
  kies.addEventListener('click', () => kiesBlok(blokEls.indexOf(el)));
  len.addEventListener('click', () => zetBlokLengte(blokEls.indexOf(el), 0));
  return el;
}

function tekenKeten() {
  const wrap = $('blokken');
  const k = bank.keten;
  while (blokEls.length > k.blokken.length) blokEls.pop().remove();
  while (blokEls.length < k.blokken.length) { const el = maakBlokEl(); blokEls.push(el); wrap.appendChild(el); }
  k.blokken.forEach((b, i) => {
    const el = blokEls[i];
    el.querySelector('.blok-nr').textContent = String(i + 1);
    el.querySelector('.blok-slot').textContent = SLOTNAMEN[b.slot];
    el.querySelector('.blok-len').textContent = String(b.lengte);
    el.querySelector('.blok-kies').setAttribute('aria-label', t('keten.blok.aria', { n: i + 1, slot: SLOTNAMEN[b.slot], lengte: b.lengte }));
    el.querySelector('.blok-len').setAttribute('aria-label', t('keten.lengte.aria', { n: i + 1, lengte: b.lengte }));
    el.classList.toggle('gekozen', i === T.blok);
    el.classList.toggle('wacht', T.sprong === i);
  });
  $('b-keten-lus').classList.toggle('aan', k.lus);
  $('b-keten-lus').setAttribute('aria-pressed', k.lus ? 'true' : 'false');
  $('b-blok-kopie').disabled = k.blokken.length >= MAX_BLOKKEN;
  $('b-blok-weg').disabled = k.blokken.length <= 1;
}

let laatsteBlokNu = -1;
function tekenKetenNu(i) {
  laatsteBlokNu = i;
  blokEls.forEach((el, j) => el.classList.toggle('speelt', j === i));
}

// Een blok kiezen: je bewerkt zijn patroon. Staat de klok stil, dan begint het afspelen bij dit blok; speelt hij, dan springt hij er bij de
// volgende maatlijn naartoe (strak, niet midden in een maat).
function kiesBlok(i) {
  i = Math.max(0, Math.min(bank.keten.blokken.length - 1, i));
  T.blok = i;
  bewaar('blok', i);
  T.slot = blokNu().slot;
  bewaar('slot', T.slot);
  if (T.speelt) T.sprong = i;
  else { T.klinkSlot = T.slot; syncEngineNu(); }
  knoppenUitPatroon();
  tekenSlots();
  tekenKeten();
  tekenScherm();
  tekenStappen();
  tekenPadStippen();
  tekenPadNamen();
  toonParam(t(T.speelt ? 'keten.springt' : 'keten.gekozen', { n: i + 1, slot: SLOTNAMEN[T.slot], lengte: blokNu().lengte }));
}

// delta 0: de volgende lengte (8, 16, 32 en weer 8); anders een stap langer of korter.
function zetBlokLengte(i, delta) {
  const b = bank.keten.blokken[i];
  if (!b) return;
  const nieuw = delta === 0 ? LENGTES[(LENGTES.indexOf(b.lengte) + 1) % LENGTES.length] : volgendeLengte(b.lengte, delta);
  if (nieuw === b.lengte) { toonParam(t('keten.lengteGrens', { lengte: b.lengte })); return; }
  neem('keten');
  b.lengte = nieuw;
  tekenKeten();
  toonParam(t('keten.lengte', { n: i + 1, lengte: nieuw }));
  planBewaar();
}

// Een variatie: het gekozen patroon wordt gekopieerd naar het eerste vrije patroon en komt als nieuw blok erachter te staan.
function kopieerVariatie() {
  if (bank.keten.blokken.length >= MAX_BLOKKEN) { toonParam(t('keten.vol', { max: MAX_BLOKKEN })); return false; }
  const slot = vrijSlot(bank.patronen, bank.keten);
  if (slot === null) { toonParam(t('keten.geenSlot')); return false; }
  neem('keten');
  const bron = blokNu();
  bank.patronen[slot] = kloon(patroon());
  bank.keten.blokken.splice(T.blok + 1, 0, { slot, lengte: bron.lengte });
  kiesBlok(T.blok + 1);
  toonParam(t('keten.variatie', { van: SLOTNAMEN[bron.slot], naar: SLOTNAMEN[slot] }));
  planBewaar();
  return true;
}

function verwijderBlok() {
  if (bank.keten.blokken.length <= 1) { toonParam(t('keten.laatste')); return; }
  neem('keten');
  const weg = T.blok;
  bank.keten.blokken.splice(weg, 1);
  T.blok = Math.min(T.blok, bank.keten.blokken.length - 1);
  T.sprong = null;
  kiesBlok(T.blok);
  toonParam(t('keten.weggehaald', { n: weg + 1 }));
  planBewaar();
}

function toggleKetenLus() {
  neem('keten');
  bank.keten.lus = !bank.keten.lus;
  tekenKeten();
  toonParam(t(bank.keten.lus ? 'keten.lusAan' : 'keten.lusUit'));
  planBewaar();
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
        const nieuw = valideerBank(JSON.parse(lezer.result));
        neem('jsonin');
        bank = nieuw;
        T.blok = Math.min(bank.keten.blokken.length - 1, T.blok);
        T.slot = blokNu().slot;
        T.engineSlot = null;
        bewaarBank();
        kiesBlok(T.blok);
        tekenMixer();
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

// Rendert offline. loop: twee rondes van de keten, de tweede wordt de wav (naadloos, staarten lopen door).
// anders: `maten` rondes plus twee seconden staart. De keten bepaalt de lengte (bij een blok A van 16 is dat een maat).
// alleenPad: alleen die pad (een laag); droog: zonder tape en galm; mixer: mute en solo gelden (wat je hoort).
async function renderWav({ loop = true, maten = 4, alleenPad = null, droog = false, mixer = true } = {}) {
  if (!T.aan) aanzetten();
  await klaarBelofte;
  await kitKlaarBelofte;
  for (const p of bank.patronen) for (let i = 0; i < PADS; i++) { const k = klankVoorPad(i, p); if (!k.buffer) await zorgBuffer(k).catch(() => null); }
  const sr = ctx.sampleRate;
  const rondes = loop ? 2 : maten;
  const klinkt = (pad) => (alleenPad !== null ? pad === alleenPad : (!mixer || padKlinkt(bank.mixer, pad)));
  const plan = planKeten(bank.patronen, bank.keten, rondes, klinkt);
  const duur = ketenDuur(bank.patronen, bank.keten);
  const totaalS = loop ? duur * 2 : plan.duur + 2;
  const van = loop ? Math.round(duur * sr) : 0;
  const tot = loop ? Math.round(duur * 2 * sr) : Math.ceil(totaalS * sr);
  const octx = new OfflineAudioContext(2, Math.ceil(totaalS * sr), sr);
  const e = new Engine(octx, { workletUrl: WORKLET_URL });
  await e.init();
  const eerste = bank.patronen[bank.keten.blokken[0].slot];
  e.zetTape(droog ? 0 : eerste.tape, true);
  e.zetGalm(droog ? 0 : eerste.galm, true);
  // elk blok zet zijn eigen patroon (klanken en knoppen) neer voor zijn slagen
  for (const blok of plan.blokken) {
    const p = bank.patronen[blok.slot];
    for (let i = 0; i < PADS; i++) e.zetKlank(i, klankVoorPad(i, p));
    p.pads.forEach((pp, i) => e.zetParams(i, pp));
    e.zetBpm(p.bpm);
    for (const ev of plan.events) if (ev.blok === blok.blok && ev.ronde === blok.ronde) e.trigger(ev.pad, ev.velocity, ev.tijd, ev.toon);
  }
  const ab = await octx.startRendering();
  return { wav: audioBufferDeelNaarWav(ab, van, tot), loop, maten, naam: bank.patronen[bank.keten.blokken[0].slot].naam, duur };
}

const slug = (s, terug) => String(s).replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || terug;

async function wavUit(vier) {
  toonParam(t('bestand.rendert'));
  try {
    const r = await renderWav(vier ? { loop: false, maten: 4 } : { loop: true });
    const naam = `drumweb-${slug(r.naam, 'pattern')}-${r.loop ? 'loop' : '4-bars'}.wav`;
    download(new Blob([r.wav], { type: 'audio/wav' }), naam);
    toonParam(t(r.loop ? 'bestand.wavLoop' : 'bestand.wavVier'));
  } catch (e) {
    toonParam(t('bestand.wavMislukt', { fout: e.message }));
  }
}

// Export voor een DAW: een zip met de mix als wav, een wav per laag (elke pad met slagen, droog, zonder tape en galm) en een midi-bestand met
// per pad een eigen spoor. De hele keten gaat mee, op het tempo van elk blok. De wav's kan elke DAW op een audiospoor zetten; het midi-bestand is
// een standaard midi-bestand (formaat 1) voor een DAW die midi importeert.
async function dawBouw() {
  const basis = `drumweb-${slug(bank.patronen[bank.keten.blokken[0].slot].naam, 'pattern')}`;
  const bestanden = [];
  const mix = await renderWav({ loop: true });
  bestanden.push({ naam: `${basis}-mix.wav`, data: new Uint8Array(mix.wav) });
  const metSlagen = new Set();
  for (const b of bank.keten.blokken) bank.patronen[b.slot].sporen.forEach((sp, pad) => { if (sp.some((v) => v > 0)) metSlagen.add(pad); });
  const pads = [...metSlagen].sort((a, b) => a - b);
  const lagen = [];
  for (const pad of pads) {
    const r = await renderWav({ loop: true, alleenPad: pad, droog: true, mixer: false });
    const k = klankVoorPad(pad, bank.patronen[bank.keten.blokken[0].slot]);
    const naam = `stems/pad-${String(pad + 1).padStart(2, '0')}-${slug(klankKort(k), 'sound')}.wav`;
    bestanden.push({ naam, data: new Uint8Array(r.wav) });
    lagen.push(naam);
  }
  const m = midiVanKeten(bank.patronen, bank.keten, (pad) => `Pad ${pad + 1} ${klankKort(klankVoorPad(pad, bank.patronen[bank.keten.blokken[0].slot]))}`);
  bestanden.push({ naam: `${basis}.mid`, data: schrijfMidi({ titel: 'Drumweb', tempi: m.tempi, sporen: m.sporen }) });
  const leesmij = t('daw.leesmij', { bpm: bank.patronen[bank.keten.blokken[0].slot].bpm, blokken: bank.keten.blokken.length, lagen: lagen.length, seconden: mix.duur.toFixed(2) });
  bestanden.push({ naam: 'README.txt', data: new TextEncoder().encode(leesmij) });
  return { zip: maakZip(bestanden), bestanden: bestanden.map((b) => b.naam), basis, duur: mix.duur, lagen: lagen.length, noten: m.sporen.reduce((s, sp) => s + sp.noten.length, 0) };
}

async function dawUit() {
  toonParam(t('daw.bezig'));
  try {
    const r = await dawBouw();
    download(new Blob([r.zip], { type: 'application/zip' }), `${r.basis}-daw.zip`);
    toonParam(t('daw.klaar', { lagen: r.lagen, noten: r.noten }));
  } catch (e) {
    toonParam(t('daw.mislukt', { fout: e.message }));
  }
}

// ---------- toetsenbord ----------
const PAD_VAN_CODE = PADTOETS;

function uitvoer(id, opt = {}) {
  switch (id) {
    case 'speel': toggleSpeel(); break;
    case 'opname': toggleRec(); break;
    case 'stop': escape(); break;
    case 'wis': wis(!!opt.shift); break;
    case 'toon': toggleToonmodus(); break;
    case 'fill': zetFill(true); break;
    case 'metro': toggleMetro(); break;
    case 'tik': tikTempo(); break;
    case 'leer': toggleLeer(!!(opt.muis && opt.shift)); break;
    case 'vast': zetVast(!midiMap.vasteAanslag); break;
    case 'klankVorige': wisselKlank(-1); break;
    case 'klankVolgende': wisselKlank(1); break;
    case 'muteer': zetMute(T.pad); break;
    case 'solo': zetSolo(T.pad); break;
    case 'stapLinks': case 'stapRechts': case 'stapOmhoog': case 'stapOmlaag': stapToets(id, !!opt.shift); break;
    case 'blokVorige': kiesBlok(T.blok - 1); break;
    case 'blokVolgende': kiesBlok(T.blok + 1); break;
    case 'blokKopie': kopieerVariatie(); break;
    case 'blokWeg': verwijderBlok(); break;
    case 'blokLanger': zetBlokLengte(T.blok, 1); break;
    case 'blokKorter': zetBlokLengte(T.blok, -1); break;
    case 'ketenLus': toggleKetenLus(); break;
    case 'ongedaan': ongedaan(); break;
    case 'opnieuw': opnieuw(); break;
    case 'jsonUit': jsonUit(); break;
    case 'jsonIn': $('json-bestand').click(); break;
    case 'wav': wavUit(!!(opt.muis && opt.shift)); break;
    case 'daw': dawUit(); break;
    case 'eigen': $('eigen-bestand').click(); break;
    case 'kitKlank': eigenTerug(!!(opt.muis && opt.shift)); break;
    case 'kitVolgende': kitKiezen(1); break;
    case 'kitVorige': kitKiezen(-1); break;
    case 'kitLaad': kitLaden(); break;
    case 'volscherm': zetVolScherm(!T.vol); break;
    case 'hulp': zetHulp(!hulpOpen()); break;
    default:
      if (id.startsWith('knop:')) kiesKnop(id.slice(5));
  }
}

// Escape: eerst sluiten wat openstaat, dan het aftellen, het leren en de gekozen knop, en pas dan stoppen.
function escape() {
  if (hulpOpen()) { zetHulp(false); return; }
  if (T.voorbeeld || voorbeeld.timers.length) { stopVoorbeeld(); return; }
  if (T.aftel) { stop(); return; }
  if (T.leren) { toggleLeer(false); return; }
  const actief = document.activeElement;
  if (actief && actief.classList && actief.classList.contains('knop')) { actief.blur(); return; }
  stop();
}

// Een toets zet een draaiknop in de hand: dan draaien de pijltjes omhoog en omlaag hem (shift is fijn). Dezelfde toets nog een keer laat hem los.
function kiesKnop(naam) {
  const el = knoppen[naam].el;
  if (document.activeElement === el) { el.blur(); return; }
  el.focus({ preventScroll: true });
  toonParam(paramKnop(naam, knoppen[naam].waarde));
}

function opToets(e) {
  const doel = e.target;
  const tag = doel && doel.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (tag === 'SELECT' && e.code !== 'Escape') return;
  if (e.ctrlKey || e.metaKey) {
    const a = vindActie(e);
    if (a && (a.id === 'ongedaan' || a.id === 'opnieuw')) { e.preventDefault(); if (!e.repeat) uitvoer(a.id); }
    return;
  }
  if (e.altKey) return;
  const isKnop = !!(doel && doel.classList && doel.classList.contains('knop'));
  const pijl = e.code.startsWith('Arrow');
  if (pijl && isKnop) return; // de knop zelf draait
  if (pijl && tag === 'BUTTON' && doel.classList.contains('toon-cel')) return;
  if (e.repeat && !pijl) return;
  if (e.code in PAD_VAN_CODE) {
    e.preventDefault();
    const pad = PAD_VAN_CODE[e.code];
    if (T.leren) { wapen(`pad:${pad}`); return; }
    padGeslagen(pad, e.shiftKey ? 1 : 0.8, 'toets');
    return;
  }
  const slot = SLOTCODES.indexOf(e.code);
  if (slot >= 0 && !e.shiftKey) { e.preventDefault(); if (!T.leren) kiesSlot(slot); return; }
  const a = vindActie(e);
  if (!a) return;
  e.preventDefault();
  uitvoer(a.id, { shift: e.shiftKey });
}

function opToetsLos(e) {
  const a = vindActie({ code: e.code, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false });
  if (a && a.id === 'fill') zetFill(false);
}

// ---------- de toetsenkaart ----------
const hulpOpen = () => !$('hulp').hasAttribute('hidden');
function bouwHulp() {
  const lijst = $('hulp-lijst');
  const groep = (titel, rijen) => {
    const g = document.createElement('div');
    g.className = 'hulp-groep';
    const h = document.createElement('h3');
    h.textContent = titel;
    g.appendChild(h);
    for (const [label, tekst] of rijen) {
      const r = document.createElement('div');
      r.className = 'hulp-rij';
      r.append(toetsBadge(label), tekst);
      g.appendChild(r);
    }
    return g;
  };
  const acties = (groepNaam) => ACTIES.filter((a) => a.groep === groepNaam && !a.id.startsWith('knop:')).map((a) => [toetsLabel(a), t(`toets.${a.id}`)]);
  const padRijen = [];
  for (let r = 0; r < 4; r++) {
    const van = [3, 2, 1, 0][r] * 4;
    padRijen.push([Array.from({ length: 4 }, (_, k) => padLabel(van + k)).join(' '), t('toets.padrij', { van: van + 1, tot: van + 4 })]);
  }
  const kolommen = [
    [groep(t('hulp.spelen'), acties('spelen')), groep(t('hulp.stappen'), acties('stappen'))],
    [groep(t('hulp.pads'), [...padRijen, [`${slotLabel(0)} ${slotLabel(1)} ${slotLabel(2)} ${slotLabel(3)} ${slotLabel(4)} ${slotLabel(5)} ${slotLabel(6)} ${slotLabel(7)}`, t('toets.slots')], ...acties('pads')]), groep(t('hulp.keten'), acties('keten'))],
    [groep(t('hulp.knoppen'), [...Object.keys(KNOPTOETSEN).map((n) => [knopLabel(n), t(`knop.${n}`)]), [`${toetsLabel({ code: 'ArrowUp' })} ${toetsLabel({ code: 'ArrowDown' })}`, t('toets.knopDraai')]])],
    [groep(t('hulp.bestand'), acties('bestand')), groep(t('hulp.kit'), acties('kit'))],
  ];
  for (const k of kolommen) {
    const kol = document.createElement('div');
    kol.className = 'hulp-kolom';
    for (const g of k) kol.appendChild(g);
    lijst.appendChild(kol);
  }
}

function zetHulp(aan) {
  if (aan) $('hulp').removeAttribute('hidden'); else $('hulp').setAttribute('hidden', '');
  $('b-hulp').classList.toggle('aan', aan);
}

// ---------- volledig scherm ----------
function zetVolScherm(aan, { echt = true } = {}) {
  T.vol = !!aan;
  document.body.classList.toggle('vol', T.vol);
  $('b-vol').classList.toggle('aan', T.vol);
  schaal();
  if (!echt) return;
  try {
    if (T.vol) { const r = document.documentElement.requestFullscreen?.(); if (r && r.catch) r.catch(() => {}); }
    else if (document.fullscreenElement) { const r = document.exitFullscreen(); if (r && r.catch) r.catch(() => {}); }
  } catch (e) { /* de browser weigert het: de lay-out vult het venster toch */ }
}

// ---------- maat ----------
// Het apparaat is 1336 x 856 en past in het venster; in volledig scherm zonder rand en zonder maximum.
const APP_B = 1336;
const APP_H = 856;
function schaal() {
  const marge = T.vol ? 0 : 32;
  const s = Math.min((innerWidth - marge) / APP_B, (innerHeight - marge) / APP_H, T.vol ? 8 : 1.2);
  document.documentElement.style.setProperty('--schaal', s.toFixed(4));
  // Volledig scherm vult ook de breedte: wat het scherm breder is dan het apparaat wordt extra ruimte tussen de kolommen en breedte voor de stappen.
  const extra = T.vol ? Math.max(0, Math.min(1200, innerWidth / s - APP_B)) : 0;
  document.documentElement.style.setProperty('--extra', `${extra.toFixed(1)}px`);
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
    opMidi({ type: 'cc', kanaal: 2, nummer: 71, waarde: 100 }); // de eerste waarde van een knop is zijn stand (de dode zone)
    opMidi({ type: 'cc', kanaal: 2, nummer: 71, waarde: 106 });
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
  spoelBewaar();
  location.reload();
}

// ---------- opstarten ----------
function start() {
  pasPaginaToe();
  bouwBalk();
  bouwPads();
  bouwStappen();
  bouwTonen();
  bouwMixer();
  bouwSlots();
  bouwKnoppen();
  voegBadgesToe();
  bouwHulp();
  padEls[T.pad].classList.add('gekozen');
  knoppenUitPatroon();
  tekenSlots();
  tekenKeten();
  tekenScherm();
  tekenStappen();
  tekenPadStippen();
  tekenPadNamen();
  tekenMixer();
  tekenBewaard();
  tekenHistorie();
  $('b-metro').classList.toggle('aan', T.metro);
  $('b-vast').classList.toggle('aan', midiMap.vasteAanslag);
  schaal();
  addEventListener('resize', schaal);

  // De knoppen: elke knop met een data-actie doet zijn actie; shift (muis) kiest de tweede vorm waar die er is.
  for (const el of document.querySelectorAll('[data-actie]')) {
    const id = el.dataset.actie;
    if (id === 'fill') continue; // vasthouden, hieronder
    el.addEventListener('click', (e) => {
      if (el.id === 'b-kit-luister') { luisterKit($('kit-keuze').value); return; } // opnieuw horen wat er gekozen staat
      if (T.leren) {
        if (id === 'speel') { wapen('play'); return; }
        if (id === 'opname') { wapen('rec'); return; }
        if (id !== 'leer') return;
      }
      uitvoer(id, { shift: e.shiftKey, muis: true });
    });
  }
  const fill = $('b-fill');
  fill.addEventListener('pointerdown', (e) => { e.preventDefault(); zetFill(true); });
  addEventListener('pointerup', () => zetFill(false));
  addEventListener('blur', () => zetFill(false));
  $('eigen-bestand').addEventListener('change', (e) => { if (e.target.files[0]) laadEigenBestand(e.target.files[0]); e.target.value = ''; });
  $('json-bestand').addEventListener('change', (e) => { if (e.target.files[0]) jsonIn(e.target.files[0]); e.target.value = ''; });
  bouwSleep();
  // Een knop die je met de muis aanklikt houdt de focus niet vast: zo blijft de spatiebalk spelen en stoppen, en doet Enter niet twee dingen.
  document.addEventListener('click', (e) => {
    const knop = e.target.closest && e.target.closest('button');
    if (knop && e.detail > 0) knop.blur();
  });
  for (const knop of document.querySelectorAll('[data-taal]')) knop.addEventListener('click', () => wisselTaal(knop.dataset.taal));
  addEventListener('keydown', opToets);
  addEventListener('keyup', opToetsLos);
  // Geen verloren werk: wat nog moet worden bewaard gaat weg zodra de pagina verborgen, gesloten of herladen wordt.
  addEventListener('pagehide', spoelBewaar);
  addEventListener('beforeunload', spoelBewaar);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') spoelBewaar(); });
  document.addEventListener('fullscreenchange', () => { const vol = !!document.fullscreenElement; if (vol !== T.vol) zetVolScherm(vol, { echt: false }); });
  $('hulp').addEventListener('click', (e) => { if (e.target === $('hulp')) zetHulp(false); });

  // De eerste aanraking zet het apparaat aan (de browser wil een gebaar voor geluid).
  const eerste = () => { aanzetten(); removeEventListener('pointerdown', eerste); };
  addEventListener('pointerdown', eerste);

  vulKitKeuze();
  peilKit();
  leesEigenUitOpslag();
  peilEigenKits();
  warmSynthOp();
  zetMidiStatus({ status: 'wacht', tekst: t('midi.label') });
  verbindMidi({ opBericht: opMidi, opStatus: zetMidiStatus });
  requestAnimationFrame(frame);
}

start();
window.drumweb = window.groovebox = {
  midi: (bytes) => { const m = parseBericht(bytes); if (m) opMidi(m); }, herhaling, herhaalTimer: () => herhaalTimer,
  zelftoets, T, patroon, midiMap, scheduler, renderWav, kiesSlot, kiesPad, speel, stop, wisselKlank, jsonIn, slaPad, zetToonmodus, registreerKlank,
  laadEigenBestand, eigenStatus, leesAlleEigen,
  // ronde 3 (1.6)
  bankNu: () => bank, uitvoer, ongedaan, opnieuw, kiesBlok, kopieerVariatie, verwijderBlok, zetBlokLengte, toggleKetenLus, zetFill, zetMute, zetSolo,
  dawBouw, luisterKit, stopVoorbeeld, zetVolScherm, zetHulp, opToets, tik, kiesKnop, knoppen, historie: H, bewaarBank, momentopname,
  aanzetten, klaarNu: () => klaarBelofte, engineNu: () => engine, bibliotheekNu: () => bibliotheek, indelingNu: () => indeling, klankVoorPad,
  eigenKits: () => eigenKitsBelofte, kitKlaar: () => kitKlaarBelofte, kitPeil: () => kitBelofte,
  plaatsKlank: (pad, k) => { registreerKlank(k); bank.patronen[T.slot].pads[pad].klank = k.id; padsNaarEngine(); },
};
