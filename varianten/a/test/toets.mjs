// Node-toets voor de pure delen: klok, patroon, midi-learn, wav, synthkit.
// Draaien: node test/toets.mjs  (vanuit varianten/a)
import { Scheduler, stapDuur, swingOffset } from '../js/seq/scheduler.js';
import { nieuweBank, valideerBank, planLoop, loopDuur, demoPatroon, toonVanPad } from '../js/seq/pattern.js';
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
  const p16 = m.verwerk({ type: 'note', kanaal: 0, nummer: 51, waarde: 64 });
  toets('profiel: noot 51 is pad 16, op elk kanaal', p16 && p16.pad === 15 && bijna(p16.velocity, 64 / 127));
  toets('note-off doet niets', m.verwerk({ type: 'note', kanaal: 9, nummer: 36, waarde: 0 }) === null);
  toets('onbekende cc doet niets', m.verwerk({ type: 'cc', kanaal: 0, nummer: 99, waarde: 1 }) === null);

  // leren
  m.wapen('tempo');
  const g = m.verwerk({ type: 'cc', kanaal: 3, nummer: 99, waarde: 50 });
  toets('leren: eerste bericht koppelt', g && g.soort === 'geleerd' && g.control === 'tempo' && g.sleutel === 'cc:3:99');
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
    'taal.en', 'taal.nl', ...Array.from({ length: 16 }, (_, i) => `synth.${i}`), ...SOORTEN.map((s) => `soort.${s}`)];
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

console.log(`\n${goed} goed, ${fout} fout`);
process.exit(fout ? 1 : 0);
