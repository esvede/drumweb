// De kit: laadt ../../kit/kit.json (contract in kit/LEESMIJ.txt), legt alle klanken in een
// bibliotheek en kiest een vaste indeling van zestien pads. Synthklanken vullen aan.
import { synthKlank, SYNTH_NAMEN, SOORTEN } from './synthkit.js';

// Kit 1 en 2 zijn de muziekkits; kit3 tot en met kit18 zijn de zestien dubstep-kits (1.6); kit19 tot en met kit24 zijn de zes hiphop-kits (1.8); kit25 en kit26 de kits van 12-12 uit zijn muzieksessies (1.13).
// De namen op het scherm staan in teksten.js (kit.<id>).
export const KITS = [
  { id: 'kit', naam: 'Kit 1', pad: '../../kit/kit.json' },
  { id: 'kit2', naam: 'Kit 2', pad: '../../kit2/kit.json' },
  ...Array.from({ length: 24 }, (_, i) => ({ id: `kit${i + 3}`, naam: `Kit ${i + 3}`, pad: `../../kit${i + 3}/kit.json` })),
];
// Eigen kits (1.12): een naam en zestien klank-id's in de map eigen-kits naast de kits (eigenkit-<n>.json, met lijst.json als
// inhoud). Een pad kan uit elke kit komen: kit:<kit>:<id> (de n-de klank met die id in een kit krijgt ~n), synth:<n>, eigen:<hash> (een eigen
// klank in deze browser) of muziek:<pad> (alleen in de muziekkamer; hier ontbreekt hij). Een klank die ontbreekt, krijgt een vervanger uit
// de indeling. De map is lokaal en gaat nooit mee naar een publieke kopie.
export const EIGEN_KITS = '../../eigen-kits/';
export const isEigenKitId = (id) => /^eigenkit:[1-9][0-9]{0,5}$/.test(String(id || ''));
export const eigenKitPad = (id, map = EIGEN_KITS) => `${map}eigenkit-${String(id).split(':')[1]}.json`;

// De sleutel groovebox.kit is die van voor Drumweb en blijft zo, anders raakt een bewaarde kitkeuze kwijt.
// De gekozen kit: ?kit=kit2 in de url, anders de laatst gekozen (localStorage), anders kit 1.
export function gekozenKit() {
  let id = null;
  try { id = new URLSearchParams(location.search).get('kit'); } catch {}
  if (!id) { try { id = JSON.parse(localStorage.getItem('groovebox.kit') || 'null'); } catch {} }
  if (isEigenKitId(id)) return { id, naam: id, pad: eigenKitPad(id), eigen: true };
  return KITS.find((k) => k.id === id) || KITS[0];
}
export function kiesKit(id) {
  try { localStorage.setItem('groovebox.kit', JSON.stringify(id)); } catch {}
  const u = new URL(location.href);
  u.searchParams.set('kit', id);
  location.href = u.href;
}
export const KIT_PAD = gekozenKit().pad;

// De synthklanken worden op een vaste 44100 Hz berekend; een AudioBuffer mag een andere
// sampleRate hebben dan de context, de bron resampelt. Zo kan het rekenwerk al voor het
// aanzetten gebeuren, een klank per keer in de rust van de hoofddraad.
const SYNTH_SR = 44100;
const voorraad = new Array(SYNTH_NAMEN.length).fill(null);

export function warmSynthOp() {
  let i = 0;
  const stap = () => {
    while (i < voorraad.length && voorraad[i]) i++;
    if (i >= voorraad.length) return;
    voorraad[i] = synthKlank(i, SYNTH_SR);
    i++;
    setTimeout(stap, 0);
  };
  setTimeout(stap, 0);
}

// Metadata van de synthklanken, zonder buffers (voor het scherm voor de audio aan is).
export function synthLijst() {
  return SYNTH_NAMEN.map((naam, i) => ({
    id: `synth:${i}`, naam, soort: synthKlankSoort(i), loop: false, bpm: null, buffer: null, bron: 'synth', index: i,
  }));
}
function synthKlankSoort(i) {
  return ['kick', 'kick', 'snare', 'snare', 'hat', 'hat', 'clap', 'perc', 'perc', 'perc', 'bas', 'bas', 'pad', 'textuur', 'fx', 'fx'][i];
}

export function synthBuffers(ctx, lijst) {
  for (const k of lijst) {
    let d = voorraad[k.index];
    if (!d) d = voorraad[k.index] = synthKlank(k.index, SYNTH_SR);
    const b = ctx.createBuffer(1, d.data.length, SYNTH_SR);
    b.copyToChannel(d.data, 0);
    k.buffer = b;
  }
  return lijst;
}

// De vaste indeling: pad 1 onderaan links. Per pad de soort(en) en een voorkeur op id of naam.
export const INDELING = [
  { soorten: ['kick'], voorkeur: [] },
  { soorten: ['kick'], voorkeur: ['lang', 'diep', 'sub'] },
  { soorten: ['snare'], voorkeur: [] },
  { soorten: ['snare'], voorkeur: ['rim'] },
  { soorten: ['hat'], voorkeur: ['dicht', 'gesloten', 'closed'] },
  { soorten: ['hat'], voorkeur: ['open'] },
  { soorten: ['clap'], voorkeur: [] },
  { soorten: ['perc'], voorkeur: [] },
  { soorten: ['perc'], voorkeur: ['conga', 'tom'] },
  { soorten: ['perc', 'hat'], voorkeur: ['shaker'] },
  { soorten: ['bas'], voorkeur: [] },
  { soorten: ['bas'], voorkeur: ['sub'] },
  { soorten: ['pad'], voorkeur: [] },
  { soorten: ['textuur'], voorkeur: [] },
  { soorten: ['fx'], voorkeur: [] },
  { soorten: ['fx'], voorkeur: ['reverse', 'omgekeerd', 'zwel'] },
];

// Kiest zestien klanken: eerst uit de kit, daarna uit de synth voor wat ontbreekt.
// Een kit kan zijn eigen indeling meegeven: `pads` in kit.json is de lijst van klank-id's voor pad 1 tot en met 16 (de hiphop-kits zetten er melodie op).
// laadKitLijst zet die lijst als eigenschap `pads` op de lijst; een kit zonder `pads` krijgt de vaste indeling hierboven.
// andere (een Map op id, optioneel): klanken buiten de kit die een eigen kit mag noemen (synth, eigen klanken).
export function standaardIndeling(kitLijst, synth, andere = null) {
  const gebruikt = new Set();
  const kies = (bron, regel) => {
    const kandidaten = bron.filter((k) => !gebruikt.has(k.id) && regel.soorten.includes(k.soort));
    const tekst = (k) => `${k.id} ${k.naam}`.toLowerCase();
    let k = null;
    for (const v of regel.voorkeur) { k = kandidaten.find((c) => tekst(c).includes(v)); if (k) break; }
    if (!k) k = kandidaten.find((c) => !regel.voorkeur.length || !regel.voorkeur.some((v) => tekst(c).includes(v))) || kandidaten[0];
    if (k) gebruikt.add(k.id);
    return k || null;
  };
  let pads;
  if (Array.isArray(kitLijst.pads) && kitLijst.pads.length) {
    const perId = new Map(kitLijst.map((k) => [k.id, k]));
    const synthId = new Map(synth.map((k) => [k.id, k]));
    pads = INDELING.map((_, i) => { const id = kitLijst.pads[i]; return (id && (perId.get(id) || andere?.get(id) || synthId.get(id))) || null; });
    for (const p of pads) if (p) gebruikt.add(p.id);
  } else {
    pads = INDELING.map((regel) => kies(kitLijst, regel));
  }
  INDELING.forEach((regel, i) => { if (!pads[i]) pads[i] = kies(synth, regel); });
  INDELING.forEach((regel, i) => { if (!pads[i]) pads[i] = synth.find((s) => !gebruikt.has(s.id)) || synth[i]; });
  return pads;
}

// Zet de klanken van een kit in een vaste volgorde van soort; binnen een soort op volgorde van de kit.
export function sorteerKlanken(klanken) {
  const rang = (s) => { const i = SOORTEN.indexOf(s); return i < 0 ? SOORTEN.length : i; };
  return klanken
    .map((k, i) => ({ k, i }))
    .sort((a, b) => rang(a.k.soort) - rang(b.k.soort) || a.i - b.i)
    .map((x) => x.k);
}

// Leest alleen kit.json: metadata, geen audio. Kan zonder AudioContext.
export async function laadKitLijst(pad = KIT_PAD) {
  const r = await fetch(pad, { cache: 'no-store' });
  if (!r.ok) throw new Error(`kit.json niet gevonden (${r.status})`);
  const kit = await r.json();
  if (!kit || !Array.isArray(kit.klanken)) throw new Error('kit.json heeft geen "klanken"');
  const basis = new URL(pad, location.href);
  const lijst = sorteerKlanken(kit.klanken).map((k, i) => ({
    id: String(k.id || k.bestand || i),
    naam: String(k.naam || k.id || k.bestand).replace(/\.wav$/i, ''),
    soort: k.soort,
    loop: !!k.loop,
    bpm: k.bpm || null,
    url: new URL(k.bestand, basis).href,
    buffer: null,
    bron: 'kit',
  }));
  if (Array.isArray(kit.pads)) lijst.pads = kit.pads.map(String);
  return { naam: kit.naam || 'kit', lijst };
}

// ---------- eigen kits (1.12) ----------
// De lijst van eigen kits: [{ id, naam, pad }]; geen map of geen lijst is een lege lijst.
export async function laadEigenKits(map = EIGEN_KITS) {
  try {
    const r = await fetch(`${map}lijst.json`, { cache: 'no-store' });
    if (!r.ok) return [];
    const d = await r.json();
    return (Array.isArray(d?.kits) ? d.kits : [])
      .filter((k) => isEigenKitId(k?.id) && typeof k.naam === 'string' && k.naam.trim())
      .map((k) => ({ id: k.id, naam: k.naam.trim().slice(0, 32), pad: eigenKitPad(k.id, map), eigen: true }));
  } catch { return []; }
}

// Puur: zoekt per pad de klank in de kitlijsten. kitLijsten: Map van kit-id naar zijn lijst (laadKitLijst().lijst), of null als die kit
// ontbreekt. Geeft per pad de klank met zijn volle id (kit:<kit>:<id>, zodat klanken uit twee kits elkaar niet raken), of null voor een
// id die geen kitklank is of die er niet is. Een id met ~n is de n-de klank met die id in de kit (in de volgorde van de lijst).
export function kitKlankenVoorPads(pads, kitLijsten) {
  return pads.map((pid) => {
    const m = /^kit:([^:]+):(.+)$/.exec(String(pid || ''));
    if (!m) return null;
    const lijst = kitLijsten.get(m[1]);
    if (!lijst) return null;
    const t = /^(.*)~([2-9][0-9]*)$/.exec(m[2]);
    const id = t ? t[1] : m[2];
    const n = t ? Number(t[2]) : 1;
    const k = lijst.filter((x) => x.id === id)[n - 1];
    return k ? { ...k, id: pid, buffer: null } : null;
  });
}

// Een eigen kit laden: het bestand, dan de kit.json van elke kit die hij noemt (alleen metadata). De lijst heeft de klanken uit kits;
// lijst.pads zijn de zestien id's zoals bewaard (synth en eigen klanken vindt standaardIndeling via andere).
export async function laadEigenKit(pad) {
  const r = await fetch(pad, { cache: 'no-store' });
  if (!r.ok) throw new Error(`eigen kit niet gevonden (${r.status})`);
  const kit = await r.json();
  if (!kit || !Array.isArray(kit.pads) || kit.pads.length !== 16) throw new Error('eigen kit zonder zestien pads');
  const pads = kit.pads.map((p) => (typeof p === 'string' ? p : ''));
  const nodig = [...new Set(pads.map((p) => /^kit:([^:]+):/.exec(p)?.[1]).filter(Boolean))];
  const kitLijsten = new Map(await Promise.all(nodig.map(async (id) => {
    const bron = KITS.find((k) => k.id === id);
    if (!bron) return [id, null];
    try { return [id, (await laadKitLijst(bron.pad)).lijst]; } catch { return [id, null]; }
  })));
  const gevonden = kitKlankenVoorPads(pads, kitLijsten);
  const lijst = [];
  for (const k of gevonden) if (k && !lijst.some((x) => x.id === k.id)) lijst.push(k);
  lijst.pads = pads;
  return { naam: String(kit.naam || 'kit').slice(0, 32), lijst, eigen: true };
}

// Hoeveel pads van een eigen kit iets anders spelen dan bewaard (de klank ontbreekt hier en kreeg een vervanger).
export function eigenKitMist(indeling, pads) {
  return pads.filter((id, i) => id && indeling[i]?.id !== id).length;
}

// Decodeert de audio van een lijst klanken in de context, een paar tegelijk.
// Een eenvoudige lokale server (python -m http.server) heeft een kleine wachtrij, dus
// weinig tegelijk en een tweede poging als een verbinding geweigerd wordt.
const wacht = (ms) => new Promise((r) => setTimeout(r, ms));
let decodeerBezig = Promise.resolve();

export function decodeer(ctx, lijst, tegelijk = 3, opVoortgang) {
  const werk = async () => {
    const rij = lijst.filter((k) => !k.buffer && k.url);
    let klaar = 0;
    const haal = async (k) => {
      for (let poging = 0; poging < 3; poging++) {
        try {
          const r = await fetch(k.url, { cache: 'force-cache' });
          if (!r.ok) throw new Error(`${r.status}`);
          k.buffer = await ctx.decodeAudioData(await r.arrayBuffer());
          k.fout = null;
          return;
        } catch (e) {
          k.fout = String(e);
          await wacht(150 * (poging + 1));
        }
      }
    };
    const werker = async () => {
      while (rij.length) {
        await haal(rij.shift());
        klaar++;
        opVoortgang?.(klaar, lijst.length);
      }
    };
    await Promise.all(Array.from({ length: tegelijk }, werker));
    return lijst;
  };
  // Een losse klank (de kiezer) gaat meteen; grote laadrondes na elkaar, niet door elkaar,
  // zodat het aantal verbindingen klein blijft.
  if (lijst.length <= 4) return werk();
  const belofte = decodeerBezig.then(werk, werk);
  decodeerBezig = belofte.catch(() => {});
  return belofte;
}

// De naam op de pad: zonder het voorvoegsel van de soort ("Kick, dof en stoffig" wordt "dof en stoffig").
export function korteNaam(k) {
  const m = /^([^,]+),\s*(.+)$/.exec(k.naam);
  if (m && m[1].trim().toLowerCase() === k.soort) return m[2];
  return k.naam;
}
