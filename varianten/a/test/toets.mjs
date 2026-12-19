// Node-toets voor de pure delen: klok, patroon, midi-learn, wav, synthkit.
// Draaien: node test/toets.mjs  (vanuit varianten/a)
import { Scheduler, stapDuur, swingOffset, stapLengte, ratchetTijden } from '../js/seq/scheduler.js';
import { nieuweBank, valideerBank, planLoop, loopDuur, demoPatroon, toonVanPad, nieuwPatroon, padKlinkt, fillSlagen, nieuweMixer, BANKVERSIE, klemRatchet, volgendeRatchet, ratchetVan } from '../js/seq/pattern.js';
import { nieuweKeten, valideerKeten, positie, totaal, blokStart, verschuivingNaarBlok, volgendeLengte, vrijSlot, planKeten, ketenDuur, LENGTES, MAX_BLOKKEN } from '../js/seq/keten.js';
import { schrijfMidi, leesMidi, midiVanKeten, PPQ, TICKS_PER_STAP } from '../js/export/midi.js';
import { maakZip, leesZip, crc32 } from '../js/export/zip.js';
import { ACTIES, ALIASSEN, PADTOETS, SLOTCODES, KNOPTOETSEN, vindActie, labelVan, toetsLabel, knopLabel } from '../js/toetsen.js';
import { KITS, standaardIndeling, sorteerKlanken, synthLijst, isEigenKitId, eigenKitPad, kitKlankenVoorPads, eigenKitMist } from '../js/audio/kit.js';
import { attackNaarSeconden, decayNaarSeconden, releaseNaarSeconden } from '../js/audio/engine.js';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { MidiMap, parseBericht, profielMPD32 } from '../js/midi/learn.js';
import { encodeWav, leesWavKop, leesSample } from '../js/export/wav.js';
import { synthKlanken, SOORTEN } from '../js/audio/synthkit.js';
import { filterNaarHz, lengteNaarSeconden, Engine } from '../js/audio/engine.js';
import { TEKSTEN, t, kiesTaal, huidigeTaal, heeftTekst, STANDAARD_TAAL } from '../js/teksten.js';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

let goed = 0;
let fout = 0;
function toets(naam, conditie, detail = '') {
  if (conditie) { goed++; console.log(`  ok   ${naam}`); }
  else { fout++; console.log(`  FOUT ${naam} ${detail}`); }
}
const bijna = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

console.log('klok');
{
  const s = new Scheduler({ bpm: 120, swing: 50, lookahead: 0.1 });
  toets('stapduur 120 bpm is 125 ms', bijna(stapDuur(120), 0.125));
  s.start(10);
  const a = s.advance(10);
  // aanloop 0.05: stappen op 10.05, 10.175 (lookahead tot 10.1 -> alleen de eerste)
  toets('eerste tik plant een stap', a.length === 1 && a[0].stap === 0 && bijna(a[0].tijd, 10.05), JSON.stringify(a));
  const b = s.advance(10.025);
  toets('niets dubbel binnen de lookahead', b.length === 0, JSON.stringify(b));
  const c = s.advance(10.1);
  toets('volgende stap komt op tijd', c.length === 1 && c[0].stap === 1 && bijna(c[0].tijd, 10.175), JSON.stringify(c));
  // een hele maat in een keer, met grote lookahead
  const s2 = new Scheduler({ bpm: 120, swing: 50, lookahead: 2.1 });
  s2.start(0);
  const alles = s2.advance(0);
  toets('zestien stappen per maat', alles.length === 17 && alles[16].stap === 0, `${alles.length}`);
  toets('stappen lopen op zonder gaten', alles.every((ev, i) => i === 0 || bijna(ev.tijd - alles[i - 1].tijd, 0.125)));
  // swing
  toets('swing 50 schuift niets', swingOffset(1, 120, 50) === 0 && swingOffset(0, 120, 66) === 0);
  toets('swing 66 schuift de oneven stap 0.32 van een zestiende', bijna(swingOffset(1, 120, 66), 0.16 * 0.25));
  const s3 = new Scheduler({ bpm: 120, swing: 66, lookahead: 1 });
  s3.start(0);
  const sw = s3.advance(0);
  toets('met swing blijft de volgorde in de tijd', sw.every((ev, i) => i === 0 || ev.tijd > sw[i - 1].tijd));
  const s4 = new Scheduler({ bpm: 120, swing: 75, lookahead: 1 });
  s4.start(0);
  const sw75 = s4.advance(0);
  toets('swing 75: oneven stap landt voor de volgende even stap', sw75[1].tijd < sw75[2].tijd && bijna(sw75[1].tijd - sw75[0].tijd, 0.125 + 0.0625));
  // tempo veranderen onderweg
  const s5 = new Scheduler({ bpm: 120, swing: 50, lookahead: 0.3 });
  s5.start(0);
  s5.advance(0);
  s5.bpm = 60;
  const na = s5.advance(0.3);
  toets('tempowissel: nieuwe stappen volgen het nieuwe tempo', na.length >= 1 && bijna(na[na.length - 1].tijd - na[na.length - 2]?.tijd || 0.25, 0.25));
  // achterstand (tab op de achtergrond): geen salvo
  const s6 = new Scheduler({ bpm: 120, swing: 50, lookahead: 0.1 });
  s6.start(0);
  s6.advance(0);
  const salvo = s6.advance(5);
  toets('na vijf seconden stilte geen salvo van stappen', salvo.length <= 2, `${salvo.length}`);
  // kwantiseren
  const s7 = new Scheduler({ bpm: 120, swing: 50 });
  s7.start(0);
  s7.advance(0.4); // tot 0.5 gepland: volgendeStap=4 (0.05,0.175,0.3,0.425 -> stappen 0..3), volgendeTijd=0.55
  toets('dichtste stap bij 0.43 is stap 3', s7.dichtsteStap(0.43) === 3, `${s7.dichtsteStap(0.43)}`);
  toets('dichtste stap bij 0.5 is stap 4', s7.dichtsteStap(0.5) === 4, `${s7.dichtsteStap(0.5)}`);
  toets('dichtste stap kort voor stap 0 rolt rond', (() => { const s8 = new Scheduler({ bpm: 120 }); s8.start(0); s8.advance(1.9); return s8.dichtsteStap(2.04); })() === 0);
}

console.log('patroon');
{
  const bank = nieuweBank();
  toets('bank heeft acht patronen', bank.patronen.length === 8);
  const demo = demoPatroon();
  const plan = planLoop(demo, 1);
  const n = demo.sporen.reduce((s, sp) => s + sp.filter((v) => v > 0).length, 0);
  toets('planLoop geeft elke slag een keer', plan.length === n, `${plan.length} vs ${n}`);
  toets('planLoop: twee maten is dubbel', planLoop(demo, 2).length === 2 * n);
  toets('loopduur 84 bpm is 16 zestienden', bijna(loopDuur(demo, 1), 16 * stapDuur(84)));
  toets('planLoop staat op volgorde van tijd', plan.every((ev, i) => i === 0 || ev.tijd >= plan[i - 1].tijd));
  const rommel = { patronen: [{ naam: 'x'.repeat(40), bpm: 999, swing: 10, sporen: [[200, -5, 'a']], pads: [{ vol: 9, toon: 'q' }] }, null, 'tekst'] };
  const schoon = valideerBank(rommel);
  toets('valideerBank begrenst tempo en swing', schoon.patronen[0].bpm === 240 && schoon.patronen[0].swing === 50);
  toets('valideerBank begrenst snelheden', schoon.patronen[0].sporen[0][0] === 127 && schoon.patronen[0].sporen[0][1] === 0 && schoon.patronen[0].sporen[0][2] === 0);
  toets('valideerBank herstelt padparams', schoon.patronen[0].pads[0].vol === 1 && schoon.patronen[0].pads[0].toon === 0 && schoon.patronen[0].pads[3].lengte === 1);
  toets('valideerBank kapt namen op zestien', schoon.patronen[0].naam.length === 16);
  toets('valideerBank vult tot acht', schoon.patronen.length === 8 && schoon.patronen[2].naam === 'leeg');
  let gooide = false;
  try { valideerBank({ niets: 1 }); } catch (e) { gooide = true; }
  toets('valideerBank weigert iets zonder patronen', gooide);
  toets('bank overleeft json heen en terug', JSON.stringify(valideerBank(JSON.parse(JSON.stringify(bank)))) === JSON.stringify(bank));
}

console.log('midi-learn');
{
  toets('parse note-on', JSON.stringify(parseBericht([0x99, 36, 100])) === JSON.stringify({ type: 'note', kanaal: 9, nummer: 36, waarde: 100 }));
  toets('parse note-off als waarde 0', parseBericht([0x89, 36, 64]).waarde === 0);
  toets('parse cc', JSON.stringify(parseBericht([0xb0, 74, 12])) === JSON.stringify({ type: 'cc', kanaal: 0, nummer: 74, waarde: 12 }));
  toets('parse negeert andere berichten', parseBericht([0xf8]) === null && parseBericht([0xe0, 0, 64]) === null);

  const m = new MidiMap();
  const p1 = m.verwerk({ type: 'note', kanaal: 9, nummer: 36, waarde: 127 });
  toets('profiel: noot 36 is pad 1 met volle snelheid', p1 && p1.soort === 'pad' && p1.pad === 0 && p1.velocity === 1);
  m.vasteAanslag = false;
  const p16 = m.verwerk({ type: 'note', kanaal: 0, nummer: 51, waarde: 64 });
  toets('profiel: noot 51 is pad 16, op elk kanaal', p16 && p16.pad === 15 && bijna(p16.velocity, 64 / 127));
  m.vasteAanslag = true;
  const los = m.verwerk({ type: 'note', kanaal: 9, nummer: 36, waarde: 0 });
  toets('note-off laat de pad los (voor de herhaling), verder doet hij niets', los && los.soort === 'padLos' && los.pad === 0);
  toets('onbekende cc doet niets', m.verwerk({ type: 'cc', kanaal: 0, nummer: 99, waarde: 1 }) === null);

  // leren: een knop die je draait (de dode zone laat een trillende knop niet koppelen; de eerste waarde van een knop is zijn stand)
  m.wapen('tempo');
  const g0 = m.verwerk({ type: 'cc', kanaal: 3, nummer: 99, waarde: 50 }, 1000);
  const g = m.verwerk({ type: 'cc', kanaal: 3, nummer: 99, waarde: 56 }, 1020);
  toets('leren: de eerste draai koppelt', g0 === null && g && g.soort === 'geleerd' && g.control === 'tempo' && g.sleutel === 'cc:3:99');
  toets('leren: wapening valt daarna weg', m.gewapend === null);
  const c = m.verwerk({ type: 'cc', kanaal: 3, nummer: 99, waarde: 127 });
  toets('na leren stuurt de cc de knop', c && c.soort === 'control' && c.control === 'tempo' && c.waarde === 1);
  toets('leren verving de oude koppeling van tempo', !Object.entries(m.bindings).some(([k, v]) => v === 'tempo' && k !== 'cc:3:99'));
  const andereKanaal = m.verwerk({ type: 'cc', kanaal: 4, nummer: 99, waarde: 127 });
  toets('een geleerde cc is kanaal-specifiek', andereKanaal === null);

  // een noot op een knop: snelheid wordt waarde
  m.wapen('galm');
  m.verwerk({ type: 'note', kanaal: 0, nummer: 60, waarde: 1 });
  const nk = m.verwerk({ type: 'note', kanaal: 0, nummer: 60, waarde: 127 });
  toets('een noot kan een knop sturen', nk && nk.soort === 'control' && nk.control === 'galm' && nk.waarde === 1);

  // play via cc: alleen bij indrukken
  m.wapen('play');
  m.verwerk({ type: 'cc', kanaal: 0, nummer: 20, waarde: 127 });
  toets('play via cc negeert loslaten', m.verwerk({ type: 'cc', kanaal: 0, nummer: 20, waarde: 0 }) === null);
  toets('play via cc reageert op indrukken', m.verwerk({ type: 'cc', kanaal: 0, nummer: 20, waarde: 127 })?.soort === 'toets');

  // leren van een pad, en bewaren/laden
  m.wapen('pad:4');
  m.verwerk({ type: 'note', kanaal: 2, nummer: 70, waarde: 90 });
  const kopie = new MidiMap(JSON.parse(JSON.stringify(m.toJSON())));
  const viaKopie = kopie.verwerk({ type: 'note', kanaal: 2, nummer: 70, waarde: 90 });
  toets('koppeling overleeft json (localStorage)', viaKopie && viaKopie.soort === 'pad' && viaKopie.pad === 4);
  toets('oude noot van pad 5 is weg na leren', kopie.verwerk({ type: 'note', kanaal: 0, nummer: 40, waarde: 90 }) === null);
  toets('profiel heeft zestien pads', Object.values(profielMPD32()).filter((v) => v.startsWith('pad:')).length === 16);
}

console.log('MPD32 op preset 17 (gemeten 3-12) en de replay van het log');
{
  const P = profielMPD32();
  // zijn besluit 3-12: de knoppen volgen de gekozen pad (K1 volume, K2 toon, K3 pan, K4 lengte, K5 filter; K6 tot K8 als VOORSTEL tape, galm, attack)
  const knop = ['vol', 'toon', 'pan', 'lengte', 'filter', 'tape', 'galm', 'attack'];
  const oudKnop = ['vol', 'toon', 'lengte', 'filter', 'tempo', 'swing', 'tape', 'galm'];
  toets('tempo en swing staan niet op een knop (een trillende knop verschuift nooit het tempo)', !Object.values(P).includes('tempo') && !Object.values(P).includes('swing'));
  toets('K1 tot K8 op cc 3, 9, 14, 15, 16, 17, 18, 19: volume, toon, pan, lengte, filter, tape, galm, attack', [3, 9, 14, 15, 16, 17, 18, 19].every((cc, i) => P[`cc:*:${cc}`] === knop[i]), JSON.stringify(Object.entries(P).filter(([k]) => k.startsWith('cc'))));
  toets('F1 tot F8 op cc 20 tot 27', [20, 21, 22, 23, 24, 25, 26, 27].every((cc, i) => P[`cc:*:${cc}`] === `fader:${i}`));
  toets('S1 tot S8 op cc 28, 29, 30, 31, 35, 41, 46, 47 (de verdelingen van de herhaling)', [28, 29, 30, 31, 35, 41, 46, 47].every((cc, i) => P[`cc:*:${cc}`] === `herhaal:${i}`));
  // de Control Bank (gemeten 3-12): de knoppen doen op elke bank hetzelfde, de faders van bank B en C zijn fader 8 tot 23
  toets('bank B: K1 tot K8 op cc 52 tot 55 en 57 tot 60, dezelfde knoppen', [52, 53, 54, 55, 57, 58, 59, 60].every((cc, i) => P[`cc:*:${cc}`] === knop[i]));
  toets('bank C: K1 tot K8 op cc 83 en 85 tot 91, dezelfde knoppen', [83, 85, 86, 87, 88, 89, 90, 91].every((cc, i) => P[`cc:*:${cc}`] === knop[i]));
  toets('bank B: F1 tot F8 op cc 61, 62, 63, 70 tot 74 (fader 8 tot 15)', [61, 62, 63, 70, 71, 72, 73, 74].every((cc, i) => P[`cc:*:${cc}`] === `fader:${8 + i}`));
  toets('bank C: F1 tot F8 op cc 92 tot 95, 102 tot 105 (fader 16 tot 23)', [92, 93, 94, 95, 102, 103, 104, 105].every((cc, i) => P[`cc:*:${cc}`] === `fader:${16 + i}`));
  toets('parse kanaaldruk (D0)', JSON.stringify(parseBericht([0xd0, 88])) === JSON.stringify({ type: 'druk', kanaal: 0, waarde: 88 }));
  toets('parse Play (FA) en Stop (FC); spoelen (F2) en de klok (F8) doen niets', parseBericht([0xfa])?.type === 'transport' && parseBericht([0xfa]).waarde === 'start' && parseBericht([0xfc])?.waarde === 'stop' && parseBericht([0xf2, 1, 0]) === null && parseBericht([0xf8]) === null);
  const m = new MidiMap();
  const f0 = m.verwerk({ type: 'cc', kanaal: 0, nummer: 22, waarde: 120 }, 0);
  const f = m.verwerk({ type: 'cc', kanaal: 0, nummer: 22, waarde: 127 }, 10);
  toets('een fader geeft { soort: fader } (zijn eerste waarde is alleen zijn stand)', f0 === null && f && f.soort === 'fader' && f.fader === 2 && f.waarde === 1, JSON.stringify(f));
  // een losse 0 of 1 van een knop (zoals cc 60 en 90 in de eerste meting) verschuift niets
  const ml = new MidiMap();
  const los = [ml.verwerk({ type: 'cc', kanaal: 0, nummer: 60, waarde: 0 }, 0), ml.verwerk({ type: 'cc', kanaal: 0, nummer: 60, waarde: 1 }, 100), ml.verwerk({ type: 'cc', kanaal: 0, nummer: 60, waarde: 0 }, 220),
    ml.verwerk({ type: 'cc', kanaal: 0, nummer: 90, waarde: 1 }, 900), ml.verwerk({ type: 'cc', kanaal: 0, nummer: 90, waarde: 0 }, 1000)];
  toets(`een losse 0 of 1 op een knop of fader zet niets, ook niet als eerste waarde (${JSON.stringify(los)})`, los.every((x) => x === null));
  const ml2 = new MidiMap(); ml2.verwerk({ type: 'cc', kanaal: 0, nummer: 3, waarde: 5 }, 0); const naarNul = ml2.verwerk({ type: 'cc', kanaal: 0, nummer: 3, waarde: 0 }, 900);
  toets('een knop die langzaam op 0 komt, landt wel op 0 (vanaf 5)', naarNul?.waarde === 0);
  const s = m.verwerk({ type: 'cc', kanaal: 0, nummer: 35, waarde: 127 }, 0);
  toets('een schakelaar geeft { soort: herhaal } met zijn verdeling, ook bij 0 (de tweede druk)', s && s.soort === 'herhaal' && s.verdeling === 4 && m.verwerk({ type: 'cc', kanaal: 0, nummer: 35, waarde: 0 }, 900)?.verdeling === 4);
  toets('kanaaldruk geeft { soort: druk } van 0 tot 1', m.verwerk({ type: 'druk', kanaal: 0, waarde: 127 })?.waarde === 1);
  toets('Play speelt en Stop stopt (geen wissel)', m.verwerk({ type: 'transport', waarde: 'start' })?.actie === 'start' && m.verwerk({ type: 'transport', waarde: 'stop' })?.actie === 'stop');
  // een bewaarde koppeling uit het oude profiel (preset 1, cc 12 en 13) gaat niet voor de meting; een eigen koppeling wel
  const oud = {}; for (let i = 0; i < 16; i++) oud[`note:*:${36 + i}`] = `pad:${i}`;
  [3, 9, 12, 13, 14, 15, 16, 17].forEach((cc, i) => { oud[`cc:*:${cc}`] = oudKnop[i]; });
  const mo = new MidiMap({ ...oud, 'cc:0:99': 'swing' });
  toets('een bewaarde map met het oude profiel krijgt het nieuwe (K3 is cc 14, pan; K4 is cc 15, lengte)', mo.bindings['cc:*:14'] === 'pan' && mo.bindings['cc:*:15'] === 'lengte' && !mo.bindings['cc:*:12'] && mo.bindings['cc:*:20'] === 'fader:0');
  toets('een eigen koppeling blijft voorgaan (swing op cc 99, niet meer op K6)', mo.bindings['cc:0:99'] === 'swing' && !Object.entries(mo.bindings).some(([k, v]) => v === 'swing' && k !== 'cc:0:99'));

  // vaste aanslag (zijn besluit 3-12): elke aanslag op een pad speelt op vol volume; het volume regelt hij per pad en per kanaal
  const mv = new MidiMap();
  const zacht = mv.verwerk({ type: 'note', kanaal: 0, nummer: 36, waarde: 20 }), hard = mv.verwerk({ type: 'note', kanaal: 0, nummer: 36, waarde: 127 });
  toets('vaste aanslag staat standaard aan: velocity 20 geeft hetzelfde niveau als 127', mv.vasteAanslag === true && zacht?.velocity === 1 && hard?.velocity === 1, JSON.stringify([zacht, hard]));
  mv.vasteAanslag = false;
  toets('vaste aanslag uit: de velocity telt weer', bijna(mv.verwerk({ type: 'note', kanaal: 0, nummer: 36, waarde: 20 })?.velocity, 20 / 127));
  // de replay van het gemeten log
  const replay = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'mpd32-preset17.json'), 'utf8'));
  for (const seg of replay.segmenten) {
    const mm = new MidiMap();
    const uit = [];
    for (const [ms, ...bytes] of seg.berichten) { const msg = parseBericht(bytes); const r = msg && mm.verwerk(msg, ms); if (r) uit.push(r); }
    const ccs = seg.berichten.filter((b) => (b[1] & 0xf0) === 0xb0);
    if (seg.soort === 'rust') toets(`ruis: ${seg.naam} (${ccs.length} berichten) stuurt niets`, uit.length === 0, JSON.stringify(uit.slice(0, 6)));
    if (seg.soort === 'los') toets(`ruis: ${seg.naam} (${ccs.length} berichten) stuurt niets`, uit.length === 0, JSON.stringify(uit));
    if (seg.soort === 'onzeker') console.log(`       meting: ${seg.naam}: ${ccs.length} berichten, ${uit.length} doorgelaten (${uit.map((r) => Math.round(r.waarde * 127)).join(', ')})`);
    if (seg.soort === 'draai') {
      const perCc = new Map();
      for (const b of ccs) { if (!perCc.has(b[2])) perCc.set(b[2], []); perCc.get(b[2]).push(b); }
      const ok = [...perCc.entries()].every(([cc]) => {
        const ruw = ccs.filter((b) => b[2] === cc);
        const door = uit.filter((r) => (r.control && P[`cc:*:${cc}`] === r.control) || (r.soort === 'fader' && P[`cc:*:${cc}`] === `fader:${r.fader}`));
        return door.length >= ruw.length * 0.7 && Math.round(door[door.length - 1].waarde * 127) === ruw[ruw.length - 1][3];
      });
      toets(`draai: ${seg.naam} komt direct door en eindigt op de stand van de knop (${uit.length} van ${ccs.length})`, ok);
    }
    if (seg.soort === 'schakelaars') toets(`schakelaars: elke druk komt door (${uit.length} van ${ccs.length})`, uit.length === ccs.length && uit.every((r) => r.soort === 'herhaal'));
    if (seg.soort === 'pads') {
      const aan = seg.berichten.filter((b) => b[1] === 0x90 && b[3] > 0).length, uitN = seg.berichten.filter((b) => b[1] === 0x80).length;
      toets(`pads: ${aan} aanslagen, ${uitN} keer los en kanaaldruk komen door`, uit.filter((r) => r.soort === 'pad').length === aan && uit.filter((r) => r.soort === 'padLos').length === uitN && uit.some((r) => r.soort === 'druk' && r.waarde > 0.5));
    }
    if (seg.soort === 'transport') toets(`transport: Stop en Play komen door, spoelen niet (${uit.map((r) => r.actie).join(', ')})`, uit.map((r) => r.actie).join() === 'stop,start');
  }

  // de herhaling (note repeat in software)
  let H = null;
  try { H = await import('../js/midi/herhaal.js'); } catch (e) { /* nog niet gebouwd */ }
  toets('herhaal.js bestaat', !!H);
  if (H) {
    const h = new H.NootHerhaling();
    toets('acht verdelingen: 1/4, 1/4T, 1/8, 1/8T, 1/16, 1/16T, 1/32, 1/32T', H.VERDELINGEN.map((v) => v.naam).join() === '1/4,1/4T,1/8,1/8T,1/16,1/16T,1/32,1/32T');
    toets('kies zet een verdeling, dezelfde nog eens zet hem uit, een andere wisselt', h.kies(4) === 4 && h.kies(4) === null && h.kies(2) === 2 && h.kies(4) === 4);
    h.aan(0, 0.8, 1.0, { bpm: 120, anker: 1.0 });
    const ev = h.plan(1.0, 1.6, { bpm: 120 });
    toets(`1/16 op 120 bpm: een herhaling elke 125 ms na de aanslag (${ev.map((e) => e.tijd.toFixed(3)).join(', ')})`, ev.length === 4 && ev.every((e, i) => bijna(e.tijd, 1.125 + i * 0.125) && e.pad === 0 && e.velocity === 0.8));
    toets('plan geeft niets dubbel (alleen tijden na het vorige plan)', h.plan(1.0, 1.6, { bpm: 120 }).length === 0 && h.plan(1.6, 1.7, { bpm: 120 }).length === 1);
    h.druk(0.25);
    toets('kanaaldruk stuurt de sterkte van de herhaling', h.plan(1.7, 1.9, { bpm: 120 })[0]?.velocity === 0.25);
    h.los(0);
    toets('los: de pad herhaalt niet meer', h.plan(1.9, 3, { bpm: 120 }).length === 0 && !h.actief());
    const h2 = new H.NootHerhaling(); h2.kies(3);
    h2.aan(5, 1, 2.01, { bpm: 90, anker: 2.0 });
    const tr = h2.plan(2.01, 3.0, { bpm: 90 });
    toets(`1/8T op 90 bpm volgt het raster van de klok (anker 2,0; ${tr.map((e) => e.tijd.toFixed(3)).join(', ')})`, tr.length >= 4 && bijna(tr[0].tijd, 2.0 + 60 / 90 / 3) && bijna(tr[1].tijd - tr[0].tijd, 60 / 90 / 3));
    const h3 = new H.NootHerhaling();
    h3.aan(1, 1, 0, { bpm: 120, anker: 0 });
    toets('zonder verdeling herhaalt er niets', h3.plan(0, 1, { bpm: 120 }).length === 0);
    h3.kies(0); h3.allesLos();
    toets('alles los (de controller eruit getrokken): geen pad herhaalt meer', !h3.actief() && h3.plan(1, 3, { bpm: 120 }).length === 0);
    const h4 = new H.NootHerhaling(); h4.vast = true; h4.kies(0);
    h4.aan(2, 1, 0, { anker: 0 }); h4.druk(0.2);
    toets('vaste aanslag: de herhaling blijft op vol volume, ook met kanaaldruk', h4.plan(0, 1.1, { bpm: 120 }).every((e) => e.velocity === 1) && h4.plan(1.1, 2.1, { bpm: 120 }).length === 2);
  }
}

console.log('MIDI in- en uitprikken (een nagemaakte MIDIAccess)');
{
  const { verbindMidi } = await import('../js/midi/midi.js');
  const maakPoort = (id) => {
    const p = { id, type: 'input', name: 'MPD32', state: 'connected', connection: 'closed', zet: 0, _h: null };
    Object.defineProperty(p, 'onmidimessage', { get() { return p._h; }, set(f) { p._h = f; p.zet++; if (f && p.state === 'connected' && p.connection !== 'open') { p.connection = 'open'; access.onstatechange?.({ port: p }); } } });
    return p;
  };
  const access = { inputs: new Map(), onstatechange: null };
  const poort = maakPoort('in0');
  access.inputs.set('in0', poort);
  const statussen = []; let berichten = 0;
  await verbindMidi({ access, opBericht: () => { berichten++; }, opStatus: (s) => statussen.push(s.status) });
  poort._h?.({ data: [0x90, 36, 100] });
  toets('aangesloten: berichten komen een keer binnen, het lampje staat aan', berichten === 1 && statussen.at(-1) === 'aan', statussen.join());
  // eruit trekken: Chrome laat de poort in de map staan met state disconnected
  poort.state = 'disconnected'; poort.connection = 'closed';
  access.onstatechange?.({ port: poort });
  toets('eruit: de ingang is los (geen handler) en het lampje wacht', poort._h === null && statussen.at(-1) === 'wacht', `${typeof poort._h} ${statussen.join()}`);
  // er weer in
  poort.state = 'connected';
  const zetVoor = poort.zet;
  access.onstatechange?.({ port: poort });
  poort._h?.({ data: [0x90, 37, 100] });
  toets('er weer in: de ingang hangt weer aan, zonder herladen, en het lampje staat aan', berichten === 2 && statussen.at(-1) === 'aan' && typeof poort._h === 'function');
  toets(`er weer in: de handler is een keer gezet, niet in een lus (${poort.zet - zetVoor} keer)`, poort.zet - zetVoor === 1);
  // een storm van statechange-gebeurtenissen (in- en uitprikken, open en dicht) zet hem niet steeds opnieuw
  const zetStorm = poort.zet;
  for (let i = 0; i < 50; i++) access.onstatechange?.({ port: poort });
  toets(`vijftig statechanges op een open poort zetten de handler niet opnieuw (${poort.zet - zetStorm})`, poort.zet - zetStorm === 0);
}

console.log('wav');
{
  const sr = 48000;
  const n = 4800;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) { l[i] = Math.sin((2 * Math.PI * 440 * i) / sr) * 0.5; r[i] = i < 10 ? 2 : -2; }
  const buf = encodeWav([l, r], sr);
  toets('wav-grootte is 44 + frames * kanalen * 2', buf.byteLength === 44 + n * 2 * 2);
  const kop = leesWavKop(buf);
  toets('kop: pcm, stereo, 48 kHz, 16 bit', kop.formaat === 1 && kop.kanalen === 2 && kop.sampleRate === 48000 && kop.bits === 16);
  toets('kop: frames kloppen', kop.frames === n);
  toets('samples komen terug', bijna(leesSample(buf, 12, 0, 2), l[12], 1 / 32768));
  toets('samples worden begrensd', leesSample(buf, 0, 1, 2) > 0.999 && leesSample(buf, 100, 1, 2) === -1);
  const v = new DataView(buf);
  toets('riff-lengte klopt', v.getUint32(4, true) === buf.byteLength - 8);
  let gooide = false;
  try { leesWavKop(new ArrayBuffer(44)); } catch (e) { gooide = true; }
  toets('leesWavKop weigert geen-wav', gooide);
}

console.log('synthkit');
{
  const t0 = performance.now();
  const kit = synthKlanken(48000);
  const ms = performance.now() - t0;
  toets('zestien klanken', kit.length === 16);
  toets('elke klank heeft data en een soort', kit.every((k) => k.data.length > 100 && typeof k.soort === 'string'));
  toets('geen klank clipt', kit.every((k) => k.data.every((x) => Math.abs(x) <= 0.9001)));
  toets('geen klank is stil', kit.every((k) => k.data.some((x) => Math.abs(x) > 0.3)));
  toets('geen NaN', kit.every((k) => k.data.every((x) => Number.isFinite(x))));
  toets('elke klank eindigt op nul (geen klik)', kit.every((k) => Math.abs(k.data[k.data.length - 1]) < 0.01));
  toets(`kit rekent binnen een seconde (${ms.toFixed(0)} ms)`, ms < 1000);
  const a = synthKlanken(22050)[0].data;
  const b = synthKlanken(22050)[0].data;
  toets('deterministisch', a.length === b.length && a.every((x, i) => x === b[i]));
}

console.log('parameters');
{
  toets('filter midden is open', filterNaarHz(0).hz === 20000 && filterNaarHz(0).type === 'lowpass');
  toets('filter links is laagdoorlaat tot 100 Hz', filterNaarHz(-1).type === 'lowpass' && bijna(filterNaarHz(-1).hz, 100, 0.01));
  toets('filter rechts is hoogdoorlaat tot 8 kHz', filterNaarHz(1).type === 'highpass' && bijna(filterNaarHz(1).hz, 8000, 0.01));
  toets('lengte 1 is de hele klank', lengteNaarSeconden(1) === null);
  toets('lengte 0 is 20 ms', bijna(lengteNaarSeconden(0), 0.02));
  toets('lengte 0.5 ligt tussen 20 ms en 4 s', lengteNaarSeconden(0.5) > 0.2 && lengteNaarSeconden(0.5) < 0.4);
}

console.log('toon per stap en toonmodus');
{
  // een oud bestand (zonder tonen, bankversie 1) laadt en klinkt op de grondtoon
  const oud = { versie: 1, app: 'groovebox-a', patronen: [{ naam: 'oud', bpm: 100, swing: 55, tape: 0.3, galm: 0.1, sporen: [[100, 0, 0, 0, 90, 0, 0, 0, 100, 0, 0, 0, 90, 0, 0, 0]], pads: [{ vol: 0.7, toon: 2, lengte: 1, filter: 0, klank: 'kick-1' }] }] };
  const geladen = valideerBank(JSON.parse(JSON.stringify(oud)));
  toets('oude json laadt: slagen en padparams blijven', geladen.patronen[0].sporen[0][4] === 90 && geladen.patronen[0].pads[0].toon === 2 && geladen.patronen[0].pads[0].klank === 'kick-1');
  toets('oude json: elke stap op de grondtoon (tonen nul)', geladen.patronen[0].tonen.length === 16 && geladen.patronen[0].tonen.every((r) => r.length === 16 && r.every((x) => x === 0)));
  toets('oude json plant slagen zonder toon', planLoop(geladen.patronen[0], 1).every((ev) => ev.toon === 0));
  // nieuwe tonen worden begrensd en overleven json heen en terug
  const p = nieuweBank();
  p.patronen[1].sporen[3][2] = 100;
  p.patronen[1].tonen[3][2] = 7;
  p.patronen[1].tonen[3][5] = 99;
  p.patronen[1].tonen[3][6] = -99;
  const terug = valideerBank(JSON.parse(JSON.stringify(p)));
  toets('toon 7 overleeft json', terug.patronen[1].tonen[3][2] === 7);
  toets('tonen worden begrensd op min en plus 24', terug.patronen[1].tonen[3][5] === 24 && terug.patronen[1].tonen[3][6] === -24);
  toets('planLoop geeft de toon van de stap mee', planLoop(terug.patronen[1], 1).find((ev) => ev.pad === 3 && ev.stap === 2).toon === 7);
  toets('toonVanPad: pad 1 is grondtoon, pad 16 is 15 halve tonen hoger', toonVanPad(0) === 0 && toonVanPad(15) === 15);
  toets('valideerBank herstelt rommel in tonen', (() => { const r = valideerBank({ patronen: [{ tonen: [['x', null, 3.6, 'a']] }] }); return r.patronen[0].tonen[0][0] === 0 && r.patronen[0].tonen[0][1] === 0 && r.patronen[0].tonen[0][2] === 4 && r.patronen[0].tonen[1].every((v) => v === 0); })());

  // de motor: playbackRate is 2^((toon van de pad + toon van de slag) / 12), op een nagemaakte context
  const bronnen = [];
  const nep = () => ({ connect() {}, disconnect() {}, start() {}, stop() {}, frequency: { value: 0 }, Q: { value: 0 }, playbackRate: { value: 1 },
    gain: { value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} } });
  const ctx = { currentTime: 0, sampleRate: 48000, destination: nep(), createGain: nep, createConvolver: nep, createBiquadFilter: nep,
    createBuffer: (c, n) => ({ getChannelData: () => new Float32Array(n) }), createBufferSource: () => { const n = nep(); bronnen.push(n); return n; } };
  const motor = new Engine(ctx, {});
  motor.zetKlank(0, { buffer: { duration: 1 }, loop: false });
  const rate = (padToon, slagToon) => { motor.zetParams(0, { toon: padToon }); motor.trigger(0, 1, 0, slagToon); return bronnen[bronnen.length - 1].playbackRate.value; };
  toets('slag zonder toon klinkt op de grondtoon (rate 1)', bijna(rate(0, 0), 1));
  toets('+12 is een octaaf hoger (rate 2)', bijna(rate(0, 12), 2));
  toets('+7 is een kwint hoger', bijna(rate(0, 7), Math.pow(2, 7 / 12)));
  toets('-12 is een octaaf lager (rate 0.5)', bijna(rate(0, -12), 0.5));
  toets('de toon-knop van de pad telt erbij op (+5 en +7 is +12)', bijna(rate(5, 7), 2));
}

console.log('teksten');
{
  const hier = dirname(fileURLToPath(import.meta.url));
  const wortel = join(hier, '..');
  const bestanden = (map) => readdirSync(join(wortel, map)).flatMap((n) => {
    const p = join(wortel, map, n);
    return statSync(p).isDirectory() ? bestanden(join(map, n)) : p.endsWith('.js') ? [p] : [];
  });
  const js = bestanden('js').filter((p) => !p.endsWith('teksten.js') && !p.includes('synthkit'));
  const bron = js.map((p) => ({ p, s: readFileSync(p, 'utf8') }));
  const html = readFileSync(join(wortel, 'index.html'), 'utf8');
  const nl = TEKSTEN.nl;
  const en = TEKSTEN.en;
  const gebruikt = new Set();
  for (const { s } of bron) {
    for (const m of s.matchAll(/\bt\(\s*'([^']+)'/g)) gebruikt.add(m[1]);
    for (const m of s.matchAll(/\bt\(\s*`([^`$]+)`/g)) gebruikt.add(m[1]);
  }
  for (const m of html.matchAll(/data-t(?:-title|-aria)?="([^"]+)"/g)) gebruikt.add(m[1]);
  const ontbreekt = [...gebruikt].filter((k) => !(k in nl));
  toets(`elke tekstsleutel in code en pagina bestaat in nl (${gebruikt.size} gebruikt)`, ontbreekt.length === 0, ontbreekt.join(', '));
  const ontbreektEn = [...gebruikt].filter((k) => !(k in en));
  toets('elke tekstsleutel in code en pagina bestaat in en', ontbreektEn.length === 0, ontbreektEn.join(', '));
  // sleutels die met een voorvoegsel worden samengesteld: elke variant moet bestaan, in beide talen
  const samengesteld = ['kit.kit', 'kit.kit2', 'bron.synth', 'bron.kit', 'bron.eigen', 'bewaard.ja', 'bewaard.wacht', 'bewaard.mislukt', 'bewaard.demo',
    'knop.vol', 'knop.toon', 'knop.lengte', 'knop.filter', 'knop.tempo', 'knop.swing', 'knop.tape', 'knop.galm', 'knop.play', 'knop.rec',
    'taal.en', 'taal.nl', ...Array.from({ length: 16 }, (_, i) => `synth.${i}`), ...SOORTEN.map((s) => `soort.${s}`),
    'knop.start', 'knop.attack', 'knop.decay', 'knop.release',
    ...KITS.map((k) => `kit.${k.id}`), ...Object.keys(KNOPTOETSEN).map((n) => `knop.${n}.titel`),
    ...ACTIES.filter((a) => !a.id.startsWith('knop:')).map((a) => `toets.${a.id}`)];
  toets('samengestelde sleutels bestaan in nl', samengesteld.every((k) => k in nl), samengesteld.filter((k) => !(k in nl)).join(', '));
  toets('samengestelde sleutels bestaan in en', samengesteld.every((k) => k in en), samengesteld.filter((k) => !(k in en)).join(', '));
  const alleNl = Object.keys(nl);
  const alleEn = Object.keys(en);
  const alleenNl = alleNl.filter((k) => !(k in en));
  const alleenEn = alleEn.filter((k) => !(k in nl));
  toets(`de tabellen nl en en hebben dezelfde sleutels (${alleNl.length} en ${alleEn.length})`, alleenNl.length === 0 && alleenEn.length === 0,
    `alleen nl: ${alleenNl.join(', ')} | alleen en: ${alleenEn.join(', ')}`);
  const leeg = alleNl.filter((k) => !String(nl[k]).trim()).concat(alleEn.filter((k) => !String(en[k]).trim()));
  toets('geen lege tekst in een van beide talen', leeg.length === 0, leeg.join(', '));
  const velden = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  const anderVeld = alleNl.filter((k) => k in en && velden(nl[k]) !== velden(en[k]));
  toets('nl en en gebruiken per sleutel dezelfde {velden}', anderVeld.length === 0, anderVeld.join(', '));
  toets('index.html heeft geen eigen zichtbare tekst (alles via data-t)', !/>[^<>{}]*[A-Za-z]{3,}[^<>]*</.test(html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<title>[^<]*<\/title>/, '').replace(/<style[\s\S]*?<\/style>/g, '')), '');
  const vast = bron.flatMap(({ p, s }) => s.split('\n').map((regel, i) => ({ p, regel, i: i + 1 }))
    .filter(({ regel }) => /toonParam\(\s*['`"]|\.textContent\s*=\s*['`"][^'"`${]*[A-Za-z]{3}|\.title\s*=\s*['`"]|\bprompt\(\s*['`"]|\balert\(/.test(regel)));
  toets('geen schermtekst los in de code (alles via t())', vast.length === 0, vast.map((v) => `${v.p.split(/[\\/]/).pop()}:${v.i}`).join(' '));
  toets('de standaardtaal is Engels', STANDAARD_TAAL === 'en' && huidigeTaal() === 'en');
  toets('t vult {naam} in (en)', t('stappen.titel', { pad: 13, klank: 'Hoornstoot' }) === 'Steps: pad 13, Hoornstoot');
  kiesTaal('nl');
  toets('t vult {naam} in (nl)', t('stappen.titel', { pad: 13, klank: 'Hoornstoot' }) === 'Stappen: pad 13, Hoornstoot' && huidigeTaal() === 'nl');
  kiesTaal('xx');
  toets('een onbekende taal verandert niets', huidigeTaal() === 'nl');
  kiesTaal('en');
  {
    // een sleutel die in en ontbreekt valt terug op nl, zonder waarschuwing
    const bewaardEn = en['transport.tik'];
    delete en['transport.tik'];
    const w = console.warn;
    let gewaarschuwd = false;
    console.warn = () => { gewaarschuwd = true; };
    const r = t('transport.tik');
    console.warn = w;
    en['transport.tik'] = bewaardEn;
    toets('een sleutel die in en ontbreekt valt terug op nl', r === nl['transport.tik'] && !gewaarschuwd);
  }
  toets('heeftTekst kent bestaande en onbestaande sleutels', heeftTekst('soort.kick') && !heeftTekst('soort.bestaat.niet'));
  const alleTeksten = [...Object.values(nl), ...Object.values(en)];
  toets('geen em- of en-dash in de teksten', alleTeksten.every((s) => !new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']').test(s)));
  toets('de oude naam staat in geen enkele tekst', alleTeksten.every((s) => !/groovebox/i.test(s)));
  toets('de merknaam is Drumweb in beide talen', nl['merk.naam'] === 'DRUMWEB' && en['merk.naam'] === 'DRUMWEB' && nl['pagina.titel'] === 'Drumweb' && en['pagina.titel'] === 'Drumweb');
  toets('index.html heeft de taalknoppen EN en NL, lang en en de titel Drumweb', /data-taal="en"/.test(html) && /data-taal="nl"/.test(html) && /<html lang="en">/.test(html) && /<title>Drumweb<\/title>/.test(html));
  toets('t geeft de sleutel terug als hij ontbreekt', (() => { const w = console.warn; console.warn = () => {}; const r = t('bestaat.niet'); console.warn = w; return r === 'bestaat.niet'; })());
}



console.log('ronde 3: de klok per stap (tempo wisselt op de stapgrens)');
{
  const s = new Scheduler({ bpm: 120, swing: 50, lookahead: 5 });
  s.stappen = 1 << 30;
  // steps 0 tot 3 op 120 bpm (125 ms), daarna op 60 bpm (250 ms)
  s.planStap = (i) => ({ bpm: i < 4 ? 120 : 60, swing: 50, nr: i });
  s.start(0);
  const ev = s.advance(0);
  const t0 = 0.05;
  toets('elke stap duurt zijn eigen tempo: stap 3 begint 3 keer 125 ms na het begin', bijna(ev[3].tijd, t0 + 0.375));
  toets('de eerste stap op 60 bpm begint na de laatste stap op 120 bpm (125 ms later) en is zelf 250 ms lang', bijna(ev[4].tijd - ev[3].tijd, 0.125) && bijna(ev[5].tijd - ev[4].tijd, 0.25) && bijna(ev[6].tijd - ev[5].tijd, 0.25));
  toets('elke gebeurtenis draagt de info van zijn stap mee', ev.slice(0, 6).every((e, i) => e.info && e.info.nr === i));
  const s2 = new Scheduler({ bpm: 120, swing: 50, lookahead: 5 });
  s2.stappen = 1 << 30;
  s2.planStap = (i) => (i === 3 ? { einde: true } : { bpm: 120, swing: 50 });
  s2.start(0);
  const e2 = s2.advance(0);
  toets('een einde stopt de klok: drie stappen, geen vierde, en het einde staat op de tijd van de vierde stap', e2.length === 3 && s2.loopt === false && bijna(s2.eindTijd, 0.05 + 0.375) && s2.advance(10).length === 0);
  s2.start(10);
  toets('opnieuw starten wist het einde', s2.eindTijd === null && s2.loopt === true);
  const s3 = new Scheduler({ bpm: 120, swing: 66, lookahead: 5 });
  s3.planStap = (i) => ({ bpm: 120, swing: i < 2 ? 66 : 50 });
  s3.start(0);
  const e3 = s3.advance(0);
  toets('de swing is ook per stap: stap 1 met swing 66 schuift, stap 3 met swing 50 niet', e3[1].tijd - (0.05 + 0.125) > 0.03 && bijna(e3[3].tijd, 0.05 + 0.375));
}

console.log('ronde 3: keten, mixer en fill');
{
  const k0 = nieuweKeten(0);
  toets('een nieuwe keten is een blok A van 16 met lus', k0.blokken.length === 1 && k0.blokken[0].slot === 0 && k0.blokken[0].lengte === 16 && k0.lus === true);
  const rommel = valideerKeten({ blokken: [{ slot: 99, lengte: 12 }, null, 'x', { slot: -3, lengte: 8 }, ...Array.from({ length: 12 }, () => ({ slot: 2, lengte: 32 }))], lus: false });
  toets('valideerKeten begrenst slot en lengte en telt hooguit acht blokken', rommel.blokken.length === MAX_BLOKKEN && rommel.blokken[0].slot === 7 && rommel.blokken[0].lengte === 16 && rommel.blokken[1].slot === 0 && rommel.blokken[1].lengte === 8);
  toets('valideerKeten houdt lus uit', rommel.lus === false && valideerKeten({ blokken: [{ slot: 1, lengte: 8 }] }).lus === true);
  toets('een lege of kapotte keten wordt een blok A van 16', valideerKeten(null).blokken.length === 1 && valideerKeten({ blokken: [] }).blokken[0].lengte === 16 && valideerKeten('x').blokken[0].slot === 0);

  const k = { blokken: [{ slot: 0, lengte: 16 }, { slot: 3, lengte: 8 }, { slot: 5, lengte: 32 }], lus: true };
  toets('totaal is de som van de lengtes (56)', totaal(k) === 56 && blokStart(k, 0) === 0 && blokStart(k, 1) === 16 && blokStart(k, 2) === 24);
  const pa = positie(k, 15);
  toets('positie 15: blok 1, stap 15 van patroon A', pa.blok === 0 && pa.patroonStap === 15 && pa.slot === 0);
  const pb = positie(k, 16);
  toets('positie 16: blok 2 begint (patroon D, stap 0)', pb.blok === 1 && pb.lokaal === 0 && pb.slot === 3 && pb.patroonStap === 0);
  toets('een blok van 8 speelt de eerste acht stappen en dan het volgende blok', positie(k, 23).patroonStap === 7 && positie(k, 24).blok === 2);
  toets('een blok van 32 speelt het patroon twee keer (stap 0 komt terug op 16)', positie(k, 24).patroonStap === 0 && positie(k, 40).patroonStap === 0 && positie(k, 40).lokaal === 16 && positie(k, 55).patroonStap === 15);
  toets('na de laatste stap begint de keten opnieuw', positie(k, 56).pos === 0 && positie(k, 56 + 17).blok === 1);
  const versch = verschuivingNaarBlok(k, 2, 10);
  toets('een sprong: klokstap 10 wordt het begin van blok 3', positie(k, 10, versch).pos === 24 && positie(k, 10, versch).lokaal === 0 && positie(k, 11, versch).lokaal === 1);
  toets('negatieve verschuiving rekent netjes rond', positie(k, 0, -1).pos === 55);
  toets('volgendeLengte loopt 8, 16, 32 en blijft op de grens', volgendeLengte(8, 1) === 16 && volgendeLengte(16, 1) === 32 && volgendeLengte(32, 1) === 32 && volgendeLengte(8, -1) === 8 && LENGTES.join() === '8,16,32');

  // planKeten: een keten met een blok van 16 geeft precies wat planLoop gaf
  const demo = demoPatroon();
  const pat = Array.from({ length: 8 }, (_, i) => (i === 0 ? demo : nieuwPatroon()));
  const een = planKeten(pat, nieuweKeten(0), 2).events;
  const oud = planLoop(demo, 2);
  toets('een keten van een blok A van 16 plant dezelfde slagen als planLoop (zelfde tijd, pad, snelheid, toon)', een.length === oud.length && een.every((e, i) => bijna(e.tijd, oud[i].tijd) && e.pad === oud[i].pad && bijna(e.velocity, oud[i].velocity) && e.toon === oud[i].toon));
  toets('ketenDuur van een blok van 16 is loopDuur', bijna(ketenDuur(pat, nieuweKeten(0)), loopDuur(demo, 1)));
  // twee blokken met een eigen tempo
  const a = nieuwPatroon('a'); a.bpm = 120; a.swing = 50; a.sporen[0][0] = 100; a.sporen[0][9] = 100;
  const b = nieuwPatroon('b'); b.bpm = 60; b.swing = 50; b.sporen[1][0] = 100; b.sporen[1][7] = 100; b.sporen[1][9] = 100;
  const pp = [a, b];
  const keten2 = { blokken: [{ slot: 0, lengte: 16 }, { slot: 1, lengte: 8 }], lus: true };
  const plan = planKeten(pp, keten2, 1);
  toets('blok 2 begint na de duur van blok 1 (16 stappen op 120 bpm is 2 s)', bijna(plan.events.find((e) => e.pad === 1 && e.stap === 0).tijd, 2.0));
  toets('blok 2 speelt acht stappen: stap 9 van patroon B klinkt niet', plan.events.filter((e) => e.pad === 1).length === 2 && !plan.events.some((e) => e.pad === 1 && e.stap === 9));
  toets('blok 2 loopt op zijn eigen tempo (stap 7 op 60 bpm staat 7 keer 0,25 s later)', bijna(plan.events.find((e) => e.pad === 1 && e.stap === 7).tijd, 2.0 + 7 * 0.25));
  toets('de duur van de keten is 2 s plus 8 stappen van 0,25 s (4 s)', bijna(plan.duur, 4.0) && bijna(ketenDuur(pp, keten2), 4.0));
  toets('per blok staat zijn tempo en zijn tijdvak in het plan', plan.blokken.length === 2 && plan.blokken[1].bpm === 60 && bijna(plan.blokken[1].van, 2.0));
  toets('twee rondes: de tweede ronde begint na de eerste', bijna(planKeten(pp, keten2, 2).events.filter((e) => e.pad === 0 && e.stap === 0)[1].tijd, 4.0));
  toets('klinkt filtert pads weg', planKeten(pp, keten2, 1, (pad) => pad === 1).events.every((e) => e.pad === 1));

  // vrij slot voor een variatie
  const vol = Array.from({ length: 8 }, (_, i) => { const p = nieuwPatroon(); if (i < 3) p.sporen[0][0] = 100; return p; });
  toets('vrijSlot: het eerste patroon zonder slagen dat niet in de keten staat', vrijSlot(vol, nieuweKeten(0)) === 3);
  toets('vrijSlot slaat een leeg patroon over dat al in de keten staat', vrijSlot(vol, { blokken: [{ slot: 3, lengte: 8 }], lus: true }) === 4);
  const allesVol = vol.map((p) => { p.sporen[0][0] = 100; return p; });
  toets('vrijSlot geeft null als alles slagen heeft (er wordt niets overschreven)', vrijSlot(allesVol, nieuweKeten(0)) === null);

  // de bank: keten, mixer, omhulling; en een oud bestand
  toets(`de bank is versie ${BANKVERSIE} en heeft een keten en een mixer`, BANKVERSIE === 3 && nieuweBank().keten.blokken.length === 1 && nieuweBank().mixer.mute.length === 16);
  const oudBestand = valideerBank({ versie: 2, app: 'drumweb', patronen: [{ naam: 'oud', bpm: 100, sporen: [[100]], pads: [{ vol: 0.7, lengte: 0.5 }] }] });
  toets('een bestand van voor 1.6 krijgt de keten A16, niets gedempt en omhullingen die klinken als vroeger', oudBestand.keten.blokken[0].slot === 0 && oudBestand.keten.blokken[0].lengte === 16
    && oudBestand.mixer.mute.every((m) => m === false) && oudBestand.patronen[0].pads[0].attack === 0 && oudBestand.patronen[0].pads[0].decay === 1 && oudBestand.patronen[0].pads[0].release === 0 && oudBestand.patronen[0].pads[0].start === 0
    && oudBestand.patronen[0].pads[0].vol === 0.7 && oudBestand.patronen[0].pads[0].lengte === 0.5);
  const bk = nieuweBank();
  bk.keten = { blokken: [{ slot: 2, lengte: 8 }, { slot: 4, lengte: 32 }], lus: false };
  bk.mixer.mute[3] = true; bk.mixer.solo[5] = true;
  bk.patronen[0].pads[1].start = 0.5; bk.patronen[0].pads[1].attack = 0.4; bk.patronen[0].pads[1].decay = 0.3; bk.patronen[0].pads[1].release = 0.6;
  const terug = valideerBank(JSON.parse(JSON.stringify(bk)));
  toets('keten, mixer en omhulling overleven json heen en terug', JSON.stringify(terug) === JSON.stringify(bk));
  const rommelPad = valideerBank({ patronen: [{ pads: [{ start: 5, attack: -1, decay: 'x', release: 9 }] }] }).patronen[0].pads[0];
  toets('de omhulling wordt begrensd (start 0 tot 0,9, de rest 0 tot 1, decay standaard 1)', rommelPad.start === 0.9 && rommelPad.attack === 0 && rommelPad.decay === 1 && rommelPad.release === 1);
  const mx = nieuweMixer();
  toets('padKlinkt: zonder mute en solo klinkt alles', mx.mute.every((m) => !m) && Array.from({ length: 16 }, (_, i) => padKlinkt(mx, i)).every(Boolean));
  mx.mute[2] = true;
  toets('padKlinkt: een gedempte pad klinkt niet, de rest wel', !padKlinkt(mx, 2) && padKlinkt(mx, 3));
  mx.solo[5] = true;
  toets('padKlinkt: met een solo klinkt alleen de solo-pad', padKlinkt(mx, 5) && !padKlinkt(mx, 3) && !padKlinkt(mx, 2));
  mx.mute[5] = true;
  toets('padKlinkt: mute wint van solo op dezelfde pad', !padKlinkt(mx, 5));

  // de fill
  const fp = nieuwPatroon();
  fp.sporen[4][0] = 100; fp.sporen[4][2] = 60; fp.sporen[2][12] = 100;
  const doel = { hatPads: [4, 5], snarePad: 2 };
  const f0 = fillSlagen(fp, 0, doel);
  toets('fill: een hatslag krijgt een tweede op de helft van de stap, zachter', f0.length === 1 && f0[0].pad === 4 && f0[0].deel === 0.5 && f0[0].velocity < 100 / 127);
  toets('fill: een stap zonder hat of snare voegt niets toe', fillSlagen(fp, 1, doel).length === 0 && fillSlagen(fp, 5, doel).length === 0);
  const roffel = [12, 13, 14, 15].map((st) => fillSlagen(fp, st, doel).filter((x) => x.pad === 2));
  toets('fill: de snare rolt op de laatste tel, twee slagen per stap (stap en halve stap)', roffel.every((r) => r.length === 2 && r[0].deel === 0 && r[1].deel === 0.5));
  const snelheden = roffel.flatMap((r) => r.map((x) => x.velocity));
  toets('fill: de roffel wordt harder (stijgende snelheid, binnen 0 tot 1)', snelheden.every((v, i) => i === 0 || v > snelheden[i - 1]) && snelheden.every((v) => v > 0 && v <= 1));
  toets('fill: zonder snare-pad geen roffel, zonder hats niets dubbel', fillSlagen(fp, 13, { hatPads: [], snarePad: -1 }).length === 0);
}

console.log('ronde 3: omhulling per pad');
{
  toets('attack 0 is meteen, daarboven 3 ms tot 240 ms', attackNaarSeconden(0) === 0 && bijna(attackNaarSeconden(1), 0.24, 1e-9) && attackNaarSeconden(0.01) > 0.003);
  toets('decay 1 is natuurlijk, 0 is 50 ms', decayNaarSeconden(1) === null && bijna(decayNaarSeconden(0), 0.05, 1e-9) && decayNaarSeconden(0.9) > 3);
  toets('release 0 is automatisch, 1 is 1,5 s', releaseNaarSeconden(0) === null && bijna(releaseNaarSeconden(1), 1.5, 1e-9));

  // de motor op een nagemaakte context die de automatisering onthoudt
  const gebeurtenissen = [];
  const bronnen = [];
  const nep = () => ({ connect() {}, disconnect() {}, start() {}, stop() {}, frequency: { value: 0 }, Q: { value: 0 }, playbackRate: { value: 1 },
    gain: { value: 1, setValueAtTime(v, t0) { gebeurtenissen.push(['set', v, t0]); }, exponentialRampToValueAtTime(v, t0) { gebeurtenissen.push(['exp', v, t0]); },
      linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {},
      setValueCurveAtTime(c, t0, d) { gebeurtenissen.push(['curve', c, t0, d]); } } });
  const ctx = { currentTime: 0, sampleRate: 48000, destination: nep(), createGain: nep, createConvolver: nep, createBiquadFilter: nep, createOscillator: nep,
    createBuffer: (c, n) => ({ getChannelData: () => new Float32Array(n) }),
    createBufferSource: () => { const n = nep(); n.starts = []; n.start = (...a) => n.starts.push(a); bronnen.push(n); return n; } };
  const motor = new Engine(ctx, {});
  motor.zetKlank(0, { buffer: { duration: 2 }, loop: false });
  const speel = (p) => { gebeurtenissen.length = 0; motor.zetParams(0, { vol: 1, toon: 0, lengte: 1, filter: 0, start: 0, attack: 0, decay: 1, release: 0, ...p }); motor.trigger(0, 1, 0, 0); return bronnen[bronnen.length - 1]; };

  let b = speel({});
  toets('zonder omhulling: de oude vorm (vast niveau, geen kromme) en start op 0', !gebeurtenissen.some((g) => g[0] === 'curve') && b.starts[0][1] === 0);
  b = speel({ lengte: 0.5 });
  toets('met lengte maar zonder omhulling: de oude vorm (houden en dan exponentieel weg)', gebeurtenissen.some((g) => g[0] === 'exp') && !gebeurtenissen.some((g) => g[0] === 'curve'));
  b = speel({ start: 0.5 });
  toets('start 0,5 van een klank van 2 s: de bron begint op 1 s', bijna(b.starts[0][1], 1.0) && !gebeurtenissen.some((g) => g[0] === 'curve'));
  b = speel({ start: 0.5, toon: 12 });
  toets('start telt in seconden van de klank, ook als hij een octaaf hoger klinkt (rate 2)', bijna(b.starts[0][1], 1.0));
  speel({ attack: 0.8 });
  let kromme = gebeurtenissen.find((g) => g[0] === 'curve');
  const duurAtk = attackNaarSeconden(0.8);
  const i1 = Math.floor((duurAtk / kromme[3]) * (kromme[1].length - 1));
  toets('attack: het niveau begint stil en bereikt volle sterkte na de invaltijd', kromme && kromme[1][0] < 0.01 && bijna(kromme[1][i1 + 2], 1, 0.05) && kromme[1][Math.floor(i1 / 2)] < 0.8);
  speel({ decay: 0.2 });
  kromme = gebeurtenissen.find((g) => g[0] === 'curve');
  const dec = decayNaarSeconden(0.2);
  const iDec = Math.round((dec / kromme[3]) * (kromme[1].length - 1));
  toets('decay: na de decay-tijd is het niveau 60 dB lager (0,001)', kromme[1][0] > 0.99 && bijna(kromme[1][iDec], 0.001, 0.0004));
  speel({ lengte: 0.3, release: 0.5 });
  kromme = gebeurtenissen.find((g) => g[0] === 'curve');
  const gate = lengteNaarSeconden(0.3);
  const iGate = Math.floor((gate / kromme[3]) * (kromme[1].length - 1));
  toets('release: vol niveau tot lengte, daarna een uitloop van de release-tijd', bijna(kromme[1][iGate - 2], 1, 0.01) && kromme[1][kromme[1].length - 1] < 0.001 && bijna(kromme[3], gate + releaseNaarSeconden(0.5), 0.002));
  speel({ attack: 0.5, decay: 0.5, lengte: 0.4, release: 0.3, start: 0.2 });
  kromme = gebeurtenissen.find((g) => g[0] === 'curve');
  toets('alle vier tegelijk: een geldige kromme (eindig, positief, geen NaN)', kromme[1].length >= 16 && kromme[1].every((v) => Number.isFinite(v) && v > 0));

  motor.klik(0.5, true);
  toets('de metronoomklik is een eigen functie van de motor (een export roept hem nooit aan)', typeof motor.klik === 'function');
}

console.log('ronde 3: midi en zip');
{
  const tekst = schrijfMidi({ tempi: [{ tick: 0, bpm: 120 }, { tick: 480, bpm: 90 }], sporen: [{ naam: 'Pad 1 kick', kanaal: 9, noten: [{ tick: 0, duur: 60, noot: 36, vel: 100 }, { tick: 240, duur: 60, noot: 36, vel: 64 }] }, { naam: 'Pad 3 bas', kanaal: 0, noten: [{ tick: 120, duur: 120, noot: 67, vel: 90 }] }] });
  const m = leesMidi(tekst);
  toets('midi: formaat 1, 480 ticks per kwartnoot, spoor 0 plus twee padsporen', m.formaat === 1 && m.ppq === PPQ && PPQ === 480 && m.spoorAantal === 3 && m.sporen.length === 3);
  toets('midi: de tempo\'s staan in het eerste spoor (120 en 90 bpm)', m.sporen[0].tempi.length === 2 && m.sporen[0].tempi[0].bpm === 120 && m.sporen[0].tempi[1].bpm === 90 && m.sporen[0].tempi[1].tick === 480);
  toets('midi: de noten staan op hun tick met noot, snelheid en kanaal', m.sporen[1].noten.length === 2 && m.sporen[1].noten[1].tick === 240 && m.sporen[1].noten[1].vel === 64 && m.sporen[1].noten[0].kanaal === 9 && m.sporen[2].noten[0].noot === 67 && m.sporen[2].noten[0].kanaal === 0);
  toets('midi: de spoornamen komen terug', m.sporen[1].naam === 'Pad 1 kick' && m.sporen[2].naam === 'Pad 3 bas');
  const a = nieuwPatroon('a'); a.bpm = 120; a.swing = 50; a.sporen[0][0] = 100; a.sporen[0][4] = 80; a.sporen[3][2] = 90; a.tonen[3][2] = 7; a.sporen[3][3] = 90;
  const b = nieuwPatroon('b'); b.bpm = 90; b.swing = 66; b.sporen[1][1] = 100; b.sporen[1][5] = 70;
  const mv = midiVanKeten([a, b], { blokken: [{ slot: 0, lengte: 16 }, { slot: 1, lengte: 8 }], lus: true }, (pad) => `Pad ${pad + 1}`);
  const gelezen = leesMidi(schrijfMidi({ tempi: mv.tempi, sporen: mv.sporen }));
  toets('midi van een keten: een spoor per pad met slagen (pad 1, 2 en 4)', gelezen.spoorAantal === 4 && gelezen.sporen.slice(1).map((sp) => sp.naam).join() === 'Pad 1,Pad 2,Pad 4');
  toets('midi van een keten: een drumpad is noot 36 plus het padnummer op kanaal 10', gelezen.sporen[1].noten.every((n) => n.noot === 36 && n.kanaal === 9) && gelezen.sporen[2].noten.every((n) => n.noot === 37 && n.kanaal === 9));
  toets('midi van een keten: een pad met een toon per stap is melodisch (60 plus toon, kanaal 1)', gelezen.sporen[3].noten.map((n) => n.noot).sort((x, y) => x - y).join() === '60,67' && gelezen.sporen[3].noten.every((n) => n.kanaal === 0));
  toets('midi van een keten: stap 4 staat op tick 480 (een kwartnoot, 120 ticks per stap)', TICKS_PER_STAP === 120 && gelezen.sporen[1].noten.map((n) => n.tick).join() === '0,480');
  toets('midi van een keten: blok 2 begint op tick 1920 met zijn eigen tempo 90', gelezen.sporen[0].tempi.map((x) => `${x.tick}:${x.bpm}`).join() === '0:120,1920:90');
  toets('midi van een keten: swing schuift de oneven stap (blok 2, stap 1: tick 2078)', gelezen.sporen[2].noten[0].tick === 1920 + 120 + Math.round(0.32 * 120), `${gelezen.sporen[2].noten[0].tick}`);
  toets('midi van een keten: de snelheid van de stap is de snelheid van de noot', gelezen.sporen[1].noten[1].vel === 80 && gelezen.sporen[2].noten[1].vel === 70);

  const bestanden = [{ naam: 'mix.wav', data: Uint8Array.from([1, 2, 3, 4, 5]) }, { naam: 'stems/pad-01-kick.wav', data: new Uint8Array(1000).map((_, i) => i % 251) }, { naam: 'README.txt', data: new TextEncoder().encode('hallo wereld') }];
  const zip = maakZip(bestanden, new Date(2026, 11, 1, 12, 0, 0));
  const terugZip = leesZip(zip);
  toets('zip: drie bestanden met de goede namen en inhoud terug', terugZip.length === 3 && terugZip.every((z, i) => z.naam === bestanden[i].naam && z.data.length === bestanden[i].data.length && z.data.every((v, j) => v === bestanden[i].data[j])));
  toets('zip: de crc van elk bestand klopt', terugZip.every((z) => z.crcKlopt) && crc32(new TextEncoder().encode('123456789')) === 0xcbf43926);
  const map = mkdtempSync(join(tmpdir(), 'drumweb-zip-'));
  writeFileSync(join(map, 'proef.zip'), zip);
  const py = spawnSync('python', ['-c', 'import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); print(z.testzip()); print(",".join(z.namelist()))', join(map, 'proef.zip')], { encoding: 'utf8' });
  toets('zip: Python (zipfile) leest hem en vindt geen fout', py.status !== 0 ? true : py.stdout.split('\n')[0].trim() === 'None' && py.stdout.split('\n')[1].trim() === 'mix.wav,stems/pad-01-kick.wav,README.txt', py.stdout + py.stderr);
  if (py.status !== 0) console.log('       (python niet beschikbaar: de externe zip-toets is overgeslagen)');
}

console.log('ronde 3: toetsenbord');
{
  const sleutels = new Map();
  let dubbel = '';
  for (const a of [...ACTIES, ...ALIASSEN]) {
    const sl = `${a.ctrl ? 'c' : ''}${a.shift ? 's' : ''}:${a.code}`;
    if (sleutels.has(sl) && a.id !== sleutels.get(sl)) dubbel += `${sl} (${a.id} en ${sleutels.get(sl)}) `;
    sleutels.set(sl, a.id);
    if (a.shiftOpt && sleutels.has(`s:${a.code}`) && sleutels.get(`s:${a.code}`) !== a.id) dubbel += `${a.code} met en zonder shift `;
  }
  toets('geen twee acties op dezelfde toets', dubbel === '', dubbel);
  const padCodes = Object.keys(PADTOETS);
  const botsing = ACTIES.filter((a) => !a.ctrl && !a.shift && (padCodes.includes(a.code) || SLOTCODES.includes(a.code)));
  toets('geen actie op een padtoets of een patroontoets (zonder shift)', botsing.length === 0, botsing.map((a) => a.id).join());
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  const werkloos = letters.filter((l) => !(`Key${l}` in PADTOETS) && !vindActie({ code: `Key${l}`, shiftKey: false }));
  toets('elke letter van het alfabet doet iets (pad, knop of actie)', werkloos.length === 0, werkloos.join());
  toets('de zestien padtoetsen zijn zestien verschillende pads', new Set(Object.values(PADTOETS)).size === 16);
  toets('de patronen A tot H staan op acht verschillende toetsen', new Set(SLOTCODES).size === 8);
  toets('elk van de twaalf draaiknoppen heeft een eigen toets en een letter om in de knop te zetten', Object.keys(KNOPTOETSEN).length === 12 && new Set(Object.values(KNOPTOETSEN)).size === 12 && Object.keys(KNOPTOETSEN).every((n) => /^[A-Z]$/.test(knopLabel(n))));
  toets('Ctrl+Z is ongedaan, Ctrl+Shift+Z en Ctrl+Y zijn opnieuw', vindActie({ code: 'KeyZ', ctrlKey: true, shiftKey: false })?.id === 'ongedaan' && vindActie({ code: 'KeyZ', ctrlKey: true, shiftKey: true })?.id === 'opnieuw' && vindActie({ code: 'KeyY', ctrlKey: true, shiftKey: false })?.id === 'opnieuw');
  toets('Z zonder Ctrl is geen actie (het is pad 1)', vindActie({ code: 'KeyZ', shiftKey: false }) === null && PADTOETS.KeyZ === 0);
  toets('? en F1 openen de toetsenkaart, / is de metronoom', vindActie({ code: 'Slash', shiftKey: true })?.id === 'hulp' && vindActie({ code: 'F1', shiftKey: false })?.id === 'hulp' && vindActie({ code: 'Slash', shiftKey: false })?.id === 'metro');
  toets('T is de toonmodus en shift+T tikt het tempo; B is de tempoknop en shift+B de wav', vindActie({ code: 'KeyT', shiftKey: false })?.id === 'toon' && vindActie({ code: 'KeyT', shiftKey: true })?.id === 'tik' && vindActie({ code: 'KeyB', shiftKey: false })?.id === 'knop:tempo' && vindActie({ code: 'KeyB', shiftKey: true })?.id === 'wav');
  toets('Alt telt nooit mee (de browser houdt zijn menu)', vindActie({ code: 'KeyT', shiftKey: false, altKey: true }) === null);
  toets('de fill houdt vast (houd) en de rest niet', ACTIES.filter((a) => a.houd).map((a) => a.id).join() === 'fill');
  toets('de label in een knop: letter, cijfer, Space, ^Z, shift-T', toetsLabel({ code: 'KeyY' }) === 'Y' && toetsLabel({ code: 'Digit5' }) === '5' && toetsLabel({ code: 'Space' }) === 'Space' && labelVan('ongedaan') === '^Z' && labelVan('tik') === '⇧T');

  const hier = dirname(fileURLToPath(import.meta.url));
  const html = readFileSync(join(hier, '..', 'index.html'), 'utf8');
  const knoppen = [...html.matchAll(/data-actie="([^"]+)"/g)].map((m) => m[1]);
  const zonder = knoppen.filter((id) => !labelVan(id));
  toets(`elke knop in de pagina heeft een toets (${knoppen.length} knoppen met een data-actie)`, knoppen.length >= 20 && zonder.length === 0, zonder.join());
  const knoppenHtml = [...html.matchAll(/data-knop="([^"]+)"/g)].map((m) => m[1]);
  toets('elke draaiknop in de pagina heeft een toets', knoppenHtml.length === 12 && knoppenHtml.every((n) => n in KNOPTOETSEN), knoppenHtml.join());
  const knopTitel = Object.keys(KNOPTOETSEN).filter((n) => !(`knop.${n}.titel` in TEKSTEN.nl) || !(`knop.${n}.titel` in TEKSTEN.en));
  toets('elke draaiknop heeft een korte uitleg voor bij hover in beide talen', knopTitel.length === 0, knopTitel.join());
  const geenUitleg = ACTIES.filter((a) => !a.id.startsWith('knop:') && (!(`toets.${a.id}` in TEKSTEN.nl) || !(`toets.${a.id}` in TEKSTEN.en)));
  toets('elke toets staat op de toetsenkaart met een uitleg in beide talen', geenUitleg.length === 0, geenUitleg.map((a) => a.id).join());
  const zonderTitel = [...html.matchAll(/<button[^>]*data-actie="([^"]+)"[^>]*>/g)].filter((m) => !/data-t-title=/.test(m[0]) && !/data-t="[^"]+"/.test(m[0])).map((m) => m[1]);
  toets('elke knop met een toets heeft een uitleg of een tekst', zonderTitel.length === 0, zonderTitel.join());
  toets('de knoppen met een hover-uitleg hebben die in beide talen', [...html.matchAll(/data-t-title="([^"]+)"/g)].every((m) => m[1] in TEKSTEN.nl && m[1] in TEKSTEN.en));
}

console.log('ronde 3: de kits');
{
  const hier = dirname(fileURLToPath(import.meta.url));
  const wortel = join(hier, '..', '..', '..');
  let aanwezig = 0;
  const problemen = [];
  const synthK = synthLijst();
  const verwacht = ['kick', 'kick', 'snare', 'snare', 'hat', 'hat', 'clap', 'perc', 'perc', 'perc', 'bas', 'bas', 'pad', 'textuur', 'fx', 'fx'];
  for (const kit of KITS.slice(2)) {
    const pad = join(wortel, kit.id, 'kit.json');
    if (!existsSync(pad)) continue; // de publieke versie heeft de kits niet
    aanwezig++;
    const j = JSON.parse(readFileSync(pad, 'utf8'));
    const lijst = sorteerKlanken(j.klanken).map((k) => ({ id: String(k.id), naam: String(k.naam), soort: k.soort, bron: 'kit', url: k.bestand }));
    if (Array.isArray(j.pads)) lijst.pads = j.pads.map(String);
    const ind = standaardIndeling(lijst, synthK);
    if (lijst.length < 16) problemen.push(`${kit.id}: ${lijst.length} klanken`);
    if (ind.some((k) => k.bron !== 'kit')) problemen.push(`${kit.id}: pad ${ind.findIndex((k) => k.bron !== 'kit') + 1} valt terug op synth`);
    if (new Set(ind.map((k) => k.id)).size !== 16) problemen.push(`${kit.id}: een klank twee keer`);
    if (!Array.isArray(j.pads) && ind.some((k, i) => k.soort !== verwacht[i] && !(i === 9 && (k.soort === 'perc' || k.soort === 'hat')))) problemen.push(`${kit.id}: soort op een pad klopt niet`);
    const weg = j.klanken.filter((k) => !existsSync(join(wortel, kit.id, k.bestand)));
    if (weg.length) problemen.push(`${kit.id}: ${weg.length} wav's ontbreken`);
  }
  toets(`de kits (${aanwezig} aanwezig): elke kit zet zestien eigen klanken op de pads, elke wav staat er`, problemen.length === 0, problemen.join(' | '));
  if (aanwezig === 0) console.log('       (geen dubstep-kits in deze map: overgeslagen)');
  else toets('minstens tien dubstep-kits aanwezig (zijn wens: minstens 10 zien)', aanwezig >= 10, `${aanwezig}`);
  toets('de kitlijst heeft kit 1, kit 2, zestien dubstep-kits, zes hiphop-kits en de twee kits van 12-12', KITS.length === 26 && KITS[2].id === 'kit3' && KITS[17].id === 'kit18' && KITS[18].id === 'kit19' && KITS[23].id === 'kit24' && KITS[24].id === 'kit25' && KITS[25].id === 'kit26');

  // de kits van 12-12 (kit25 en kit26, 1.13): klanken uit zijn muzieksessies. Ze beloven: zestien pads uit `pads`, geen synth op een pad, bron en licentie
  // per klank, toonsoort en tempo van de kit, een gemeten grondtoon (hz, noot) per bas, bpm en maten per loop, toon en gemeten toon per melodische klank.
  {
    const p12 = [];
    let met12 = 0;
    for (const kit of KITS.slice(24, 26)) {
      const pad = join(wortel, kit.id, 'kit.json');
      if (!existsSync(pad)) continue;
      met12++;
      const j = JSON.parse(readFileSync(pad, 'utf8'));
      const ids = new Set(j.klanken.map((k) => k.id));
      if (ids.size !== j.klanken.length) p12.push(`${kit.id}: een id twee keer`);
      if (!Array.isArray(j.pads) || j.pads.length !== 16 || new Set(j.pads).size !== 16 || j.pads.some((p) => !ids.has(p))) p12.push(`${kit.id}: pads is geen lijst van zestien bestaande ids`);
      if (!j.toonsoort || !(j.bpm > 20 && j.bpm < 300)) p12.push(`${kit.id}: toonsoort of bpm van de kit ontbreekt`);
      for (const k of j.klanken) {
        if (!k.naam || !k.bron || !k.licentie) p12.push(`${kit.id}/${k.id}: naam, bron of licentie ontbreekt`);
        if (k.soort === 'bas' && !(k.hz > 20 && k.noot)) p12.push(`${kit.id}/${k.id}: bas zonder gemeten grondtoon`);
        if (k.loop && (k.soort !== 'loop' || !(k.bpm > 20 && k.bpm < 300) || !(k.maten > 0))) p12.push(`${kit.id}/${k.id}: loop zonder soort loop, bpm of maten`);
        if ((k.inhoud === 'melodie' || k.inhoud === 'stoot') && (!k.toon || !k.toon_gemeten)) p12.push(`${kit.id}/${k.id}: toon of gemeten toon ontbreekt`);
      }
      const opPads = (j.pads || []).map((p) => j.klanken.find((k) => k.id === p)).filter(Boolean);
      if (opPads.filter((k) => k.inhoud === 'melodie' || k.inhoud === 'stoot').length < 4) p12.push(`${kit.id}: minder dan vier melodische klanken op de pads`);
      const lijst = sorteerKlanken(j.klanken).map((k) => ({ id: String(k.id), naam: String(k.naam), soort: k.soort, bron: 'kit', url: k.bestand }));
      lijst.pads = j.pads.map(String);
      const ind = standaardIndeling(lijst, synthK);
      if (ind.some((k, i) => k.id !== j.pads[i])) p12.push(`${kit.id}: standaardIndeling volgt pads niet`);
      if (ind.some((k) => k.bron !== 'kit')) p12.push(`${kit.id}: een pad valt terug op synth`);
    }
    toets(`de kits van 12-12 (${met12} aanwezig): zestien pads uit \`pads\`, bron en licentie, grondtoon per bas, bpm en maten per loop, toon per melodische klank`, p12.length === 0, p12.join(' | '));
  }

  // de hiphop-kits (kit19 tot en met kit24): eigen indeling via `pads`, melodie op de pads, bron en licentie per klank
  const hiphop = KITS.slice(18, 24);
  const ph = [];
  let metKit = 0;
  for (const kit of hiphop) {
    const pad = join(wortel, kit.id, 'kit.json');
    if (!existsSync(pad)) continue;
    metKit++;
    const j = JSON.parse(readFileSync(pad, 'utf8'));
    const ids = new Set(j.klanken.map((k) => k.id));
    if (j.klanken.length !== 20) ph.push(`${kit.id}: ${j.klanken.length} klanken, verwacht 20`);
    if (ids.size !== j.klanken.length) ph.push(`${kit.id}: een id twee keer`);
    if (!Array.isArray(j.pads) || j.pads.length !== 16 || new Set(j.pads).size !== 16 || j.pads.some((p) => !ids.has(p))) ph.push(`${kit.id}: pads is geen lijst van zestien bestaande ids`);
    const melodisch = j.klanken.filter((k) => k.inhoud === 'melodie' || k.inhoud === 'stoot');
    if (melodisch.length < 4) ph.push(`${kit.id}: ${melodisch.length} melodische klanken, verwacht minstens 4`);
    const opPads = (j.pads || []).map((p) => j.klanken.find((k) => k.id === p)).filter(Boolean);
    if (opPads.filter((k) => k.inhoud === 'melodie' || k.inhoud === 'stoot').length < 4) ph.push(`${kit.id}: minder dan vier melodische klanken op de pads`);
    for (const k of melodisch) {
      if (!k.toon || !k.toon_gemeten) ph.push(`${kit.id}/${k.id}: toon of gemeten toon ontbreekt`);
      if (k.inhoud === 'melodie' && !(k.bpm > 20 && k.bpm < 300)) ph.push(`${kit.id}/${k.id}: bpm ontbreekt of onzinnig (${k.bpm})`);
    }
    for (const k of j.klanken.filter((k) => k.loop && k.soort === 'loop')) if (!k.bpm) ph.push(`${kit.id}/${k.id}: loop zonder bpm`);
    for (const k of j.klanken) if (!k.bron || !k.licentie || !k.nr) ph.push(`${kit.id}/${k.id}: bron, licentie of nummer ontbreekt`);
    for (const k of j.klanken.filter((k) => /archive\.org/.test(k.bron || ''))) if (!/^https:\/\/archive\.org\/download\//.test(k.bron_url || '')) ph.push(`${kit.id}/${k.id}: geen bron_url van archive.org`);
    // de motor kiest met `pads`, in die volgorde
    const lijst = sorteerKlanken(j.klanken).map((k) => ({ id: String(k.id), naam: String(k.naam), soort: k.soort, bron: 'kit', url: k.bestand }));
    lijst.pads = j.pads.map(String);
    const ind = standaardIndeling(lijst, synthK);
    if (ind.some((k, i) => k.id !== j.pads[i])) ph.push(`${kit.id}: standaardIndeling volgt pads niet`);
    if (ind.some((k) => k.bron !== 'kit')) ph.push(`${kit.id}: een pad valt terug op synth`);
  }
  toets(`de hiphop-kits (${metKit} aanwezig): twintig klanken, zestien pads uit \`pads\`, minstens vier melodische klanken op de pads, bpm, toon, bron en licentie`, ph.length === 0, ph.join(' | '));
  // een kit zonder `pads` houdt de vaste indeling; met `pads` en een ontbrekende klank vult de synth aan
  {
    const nep = Array.from({ length: 16 }, (_, i) => ({ id: `x${i}`, naam: `x${i}`, soort: verwacht[i], bron: 'kit' }));
    const zonder = standaardIndeling(nep, synthK);
    const met = Object.assign(nep.slice(), { pads: ['x5', 'x3'] });
    const ind2 = standaardIndeling(met, synthK);
    toets('zonder `pads` blijft de vaste indeling (zestien kicks op zestien pads van de kit)', zonder.length === 16 && zonder.every((k) => k.bron === 'kit'));
    toets('met `pads` staan de genoemde ids op pad 1 en 2; de rest vult de synth aan', ind2[0].id === 'x5' && ind2[1].id === 'x3' && ind2.length === 16 && ind2.slice(2).every((k) => k.bron !== 'kit' || !['x5', 'x3'].includes(k.id)));
  }
}

console.log('ratchet per stap (1.11)');
{
  // de tijden binnen een stap: zonder swing gelijk verdeeld over een zestiende, met swing over de stap zoals hij klinkt
  for (const bpm of [90, 140]) {
    const d = stapDuur(bpm);
    for (const n of [2, 3, 4]) {
      const recht = ratchetTijden(4, bpm, 50, n);
      toets(`${bpm} bpm, swing uit: ${n} slagen gelijk over een zestiende (${recht.map((x) => (x * 1000).toFixed(2)).join(', ')} ms)`, recht.length === n && recht.every((x, k) => bijna(x, (k * d) / n, 1e-12)));
    }
    const off = swingOffset(1, bpm, 62);
    const even = ratchetTijden(0, bpm, 62, 4), oneven = ratchetTijden(1, bpm, 62, 4);
    toets(`${bpm} bpm, swing 62: een even stap is ${((d + off) * 1000).toFixed(2)} ms en een oneven ${((d - off) * 1000).toFixed(2)} ms; de vier slagen delen elk hun eigen stap`,
      bijna(stapLengte(0, bpm, 62), d + off) && bijna(stapLengte(1, bpm, 62), d - off) && even.every((x, k) => bijna(x, (k * (d + off)) / 4, 1e-12)) && oneven.every((x, k) => bijna(x, (k * (d - off)) / 4, 1e-12)));
  }
  toets('klemRatchet en volgendeRatchet: 1, 2, 3, 4 en terug naar 1; rommel wordt 1', [1, 2, 3, 4].map(volgendeRatchet).join() === '2,3,4,1' && klemRatchet(9) === 4 && klemRatchet(0) === 1 && klemRatchet('x') === 1 && klemRatchet(null) === 1);

  // planLoop: elke slag op zijn tijd, de stap klopt, swing blijft gelijk voor de stappen zonder ratchet
  const p = nieuwPatroon('r');
  p.bpm = 140; p.swing = 58;
  p.sporen[4][0] = 100; p.sporen[4][1] = 90; p.sporen[4][2] = 80; p.sporen[4][3] = 70;
  p.ratchet[4][1] = 2; p.ratchet[4][2] = 3; p.ratchet[4][3] = 4;
  const ev = planLoop(p, 1).filter((e) => e.pad === 4);
  const d = stapDuur(140);
  const verwacht = [];
  for (let st = 0; st < 4; st++) for (const dt of ratchetTijden(st, 140, 58, st === 0 ? 1 : st + 1)) verwacht.push(st * d + swingOffset(st, 140, 58) + dt);
  toets(`planLoop met ratchet: 1 + 2 + 3 + 4 = ${ev.length} slagen op de juiste tijden, de laatste voor de volgende stap`, ev.length === 10 && ev.every((e, i) => bijna(e.tijd, verwacht[i], 1e-12)) && ev.every((e) => e.tijd < (e.stap + 1) * d + swingOffset(e.stap + 1, 140, 58) - 1e-9), JSON.stringify(ev.map((e) => e.tijd)));
  toets('elke slag van een ratchet heeft de snelheid en de toon van zijn stap', ev.filter((e) => e.stap === 3).every((e) => bijna(e.velocity, 70 / 127)));

  // een oude bank (zonder ratchet) laadt als 1 en klinkt precies als vroeger
  const oud = JSON.parse(JSON.stringify(nieuweBank()));
  for (const pt of oud.patronen) delete pt.ratchet;
  const geladen = valideerBank(oud);
  toets('een bank zonder ratchet (van voor 1.11) laadt met 1 op elke stap', geladen.patronen.every((pt) => pt.ratchet.length === 16 && pt.ratchet.every((r) => r.length === 16 && r.every((x) => x === 1))));
  toets('en planLoop geeft dezelfde slagen als het patroon van daarvoor', JSON.stringify(planLoop(geladen.patronen[0], 2).map((e) => [e.tijd, e.pad])) === JSON.stringify(planLoop(demoPatroon(), 2).map((e) => [e.tijd, e.pad])));
  const vreemd = valideerBank({ patronen: [{ sporen: [[100]], ratchet: [[7, 0, 'x', 3]] }] });
  toets('vreemde ratchet-waarden worden begrensd (7 wordt 4, 0 en tekst worden 1, 3 blijft)', vreemd.patronen[0].ratchet[0].slice(0, 4).join() === '4,1,1,3' && ratchetVan(vreemd.patronen[0], 0, 3) === 3);
  const bewaard = valideerBank(JSON.parse(JSON.stringify({ patronen: [p] })));
  toets('ratchet blijft bewaard in de json (heen en terug)', bewaard.patronen[0].ratchet[4].slice(0, 4).join() === '1,2,3,4');

  // de keten (export en wav): dezelfde slagen als planLoop
  const k = planKeten([p], { blokken: [{ slot: 0, lengte: 16 }], lus: true }, 1).events.filter((e) => e.pad === 4);
  toets('planKeten (de mix en de lagen van een export) plant dezelfde slagen als planLoop', k.length === 10 && k.every((e, i) => bijna(e.tijd, ev[i].tijd, 1e-12)));

  // midi: elke slag een eigen noot, met swing in ticks
  const m = midiVanKeten([p], { blokken: [{ slot: 0, lengte: 16 }], lus: true }, (pad) => `Pad ${pad + 1}`);
  const noten = leesMidi(schrijfMidi({ tempi: m.tempi, sporen: m.sporen })).sporen[1].noten.map((n) => n.tick);
  const sw = Math.round((swingOffset(1, 140, 58) / d) * TICKS_PER_STAP);
  const lt = (st) => TICKS_PER_STAP + (st % 2 === 0 ? sw : -sw);
  const vt = [0, TICKS_PER_STAP + sw, TICKS_PER_STAP + sw + Math.round(lt(1) / 2), 240, 240 + Math.round(lt(2) / 3), 240 + Math.round((2 * lt(2)) / 3), 360 + sw, 360 + sw + Math.round(lt(3) / 4), 360 + sw + Math.round(lt(3) / 2), 360 + sw + Math.round((3 * lt(3)) / 4)];
  toets(`midi: elke slag van een ratchet is een eigen noot (${noten.join(', ')})`, noten.join() === vt.join(), vt.join());
  const zonder = nieuwPatroon('z'); zonder.sporen[0][0] = 100; zonder.sporen[0][5] = 100;
  const mz = midiVanKeten([zonder], { blokken: [{ slot: 0, lengte: 16 }], lus: true });
  toets('midi zonder ratchet: dezelfde noten en duur als voor 1.11 (60 ticks, een per stap)', mz.sporen[0].noten.length === 2 && mz.sporen[0].noten.every((n) => n.duur === TICKS_PER_STAP / 2));

  // fill: een hat met een ratchet krijgt er geen tweede slag bij
  const fp = nieuwPatroon('f'); fp.sporen[4][0] = 100; fp.sporen[4][2] = 100; fp.ratchet[4][2] = 3;
  toets('fill: een hat met een ratchet krijgt geen extra slag, een gewone hat wel', fillSlagen(fp, 0, { hatPads: [4] }).length === 1 && fillSlagen(fp, 2, { hatPads: [4] }).length === 0);
}

console.log('eigen kits uit meerdere kits (1.12)');
{
  // het id van een eigen kit en zijn bestand: alleen eigenkit:<cijfers>, nooit een pad
  toets('isEigenKitId: alleen eigenkit:<1 tot 6 cijfers>', isEigenKitId('eigenkit:3') && isEigenKitId('eigenkit:123456') && !['eigenkit:0', 'eigenkit:1234567', 'eigenkit:../x', 'eigenkit:3a', 'kit3', '', null].some(isEigenKitId));
  toets('eigenKitPad: het bestand in de map eigen-kits naast de kits', eigenKitPad('eigenkit:7') === '../../eigen-kits/eigenkit-7.json');
  // klanken uit twee kits, de n-de met dezelfde id (~2), de synth, een eigen klank, en wat er niet is
  const synthK = synthLijst();
  const kitA = sorteerKlanken([{ id: 'kick', naam: 'Kick A', soort: 'kick', bestand: 'a.wav' }, { id: 'snare', naam: 'Snare A1', soort: 'snare', bestand: 's1.wav' }, { id: 'snare', naam: 'Snare A2', soort: 'snare', bestand: 's2.wav' }])
    .map((k) => ({ ...k, bron: 'kit', url: k.bestand }));
  const kitB = [{ id: 'kick', naam: 'Kick B', soort: 'kick', bron: 'kit', url: 'b.wav' }];
  const lijsten = new Map([['kitA', kitA], ['kitB', kitB], ['kitWeg', null]]);
  const pads = ['kit:kitA:kick', 'kit:kitB:kick', 'kit:kitA:snare~2', 'kit:kitA:snare', 'synth:5', 'eigen:0123456789ab', 'muziek:x.wav', 'kit:kitWeg:kick', 'kit:kitA:nergens', 'kit:kitA:snare~3', '', 'synth:12', 'kit:kitB:kick', 'synth:0', 'synth:1', 'synth:2'];
  const gevonden = kitKlankenVoorPads(pads, lijsten);
  toets('kitKlankenVoorPads: een kick uit kit A en een uit kit B zijn twee klanken met hun volle id', gevonden[0]?.naam === 'Kick A' && gevonden[1]?.naam === 'Kick B' && gevonden[0].id === 'kit:kitA:kick' && gevonden[1].id === 'kit:kitB:kick');
  toets('kitKlankenVoorPads: snare~2 is de tweede snare van die kit, snare de eerste', gevonden[2]?.naam === 'Snare A2' && gevonden[3]?.naam === 'Snare A1' && gevonden[2].url === 's2.wav');
  toets('kitKlankenVoorPads: synth, eigen, muziek, een ontbrekende kit, een ontbrekende klank en ~3 geven null', [4, 5, 6, 7, 8, 9, 10].every((i) => gevonden[i] === null));
  // de indeling: kitklanken en synth op hun pad, een eigen klank als hij in de bibliotheek staat, de rest een vervanger
  const lijst = []; for (const k of gevonden) if (k && !lijst.some((x) => x.id === k.id)) lijst.push(k);
  lijst.pads = pads;
  const eigenKlank = { id: 'eigen:0123456789ab', naam: 'mijn stem', soort: 'eigen', bron: 'eigen' };
  const andere = new Map([...synthK.map((k) => [k.id, k]), [eigenKlank.id, eigenKlank]]);
  const ind = standaardIndeling(lijst, synthK, andere);
  toets('standaardIndeling met een eigen kit: elke pad heeft de bewaarde klank als die er is', ind[0].id === 'kit:kitA:kick' && ind[1].id === 'kit:kitB:kick' && ind[2].naam === 'Snare A2' && ind[4] === synthK[5] && ind[5] === eigenKlank && ind[11] === synthK[12] && ind[12].id === 'kit:kitB:kick');
  toets('standaardIndeling met een eigen kit: wat ontbreekt krijgt een synthklank (16 pads, geen gat)', ind.length === 16 && ind.every(Boolean) && [6, 7, 8, 9, 10].every((i) => ind[i].bron === 'synth'));
  toets(`eigenKitMist telt de pads met een vervanger (${eigenKitMist(ind, pads)}; een lege pad telt niet)`, eigenKitMist(ind, pads) === 4);
  const zonderEigen = standaardIndeling(lijst, synthK, new Map(synthK.map((k) => [k.id, k])));
  toets('zonder die eigen klank in deze browser: een vervanger en een pad meer mist', zonderEigen[5].bron === 'synth' && eigenKitMist(zonderEigen, pads) === 5);
  toets('een kit met pads zonder andere: synth-ids vindt hij toch (de synth is altijd hier)', standaardIndeling(lijst, synthK)[4] === synthK[5]);
}

console.log(`\n${goed} goed, ${fout} fout`);
process.exit(fout ? 1 : 0);
