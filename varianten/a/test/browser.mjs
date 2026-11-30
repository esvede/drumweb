// Browsertoets zonder installaties: Python serveert, headless Chrome draait, Node praat via CDP
// (Node 22+ heeft een ingebouwde WebSocket). Draait de zelftoets van de pagina (echte
// AudioContext, OfflineAudioContext voor de wav, nagemaakte MIDI) en maakt schermbeelden.
//
// Draaien: node test/browser.mjs [uitmap]   (vanuit varianten/a)
// Start Chrome alleen als er minstens 2 GB RAM vrij is, en sluit hem meteen daarna.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { freemem, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const hier = dirname(fileURLToPath(import.meta.url));
const wortel = resolve(hier, '..', '..', '..'); // groovebox/
const uitmap = process.argv[2] ? resolve(process.argv[2]) : join(tmpdir(), 'groovebox-a-toets');
const POORT = 8799;
const CDP = 9333;
const URL_PAGINA = `http://127.0.0.1:${POORT}/varianten/a/`;
// Chrome: CHROME_PATH als die gezet is, anders de standaardplek onder Program Files (uit de omgeving van Windows).
const CHROME = [process.env.CHROME_PATH, process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)']]
  .filter(Boolean)
  .map((p, i) => (i === 0 && process.env.CHROME_PATH ? p : `${p}/Google/Chrome/Application/chrome.exe`))
  .find((p) => existsSync(p));

const wacht = (ms) => new Promise((r) => setTimeout(r, ms));
let fout = 0;
const toets = (naam, ok, detail = '') => { if (ok) console.log(`  ok   ${naam}`); else { fout++; console.log(`  FOUT ${naam} ${detail}`); } };

const vrijGB = freemem() / 1024 ** 3;
if (vrijGB < 2) { console.log(`te weinig vrij RAM (${vrijGB.toFixed(1)} GB), geen Chrome gestart`); process.exit(2); }
if (!CHROME) { console.log('geen Chrome gevonden'); process.exit(2); }
try {
  await fetch(`http://127.0.0.1:${CDP}/json/version`);
  console.log(`er luistert al een Chrome op poort ${CDP}; sluit die eerst (taskkill /T op zijn pid)`);
  process.exit(2);
} catch (e) { /* goed: de poort is vrij */ }
mkdirSync(uitmap, { recursive: true });

const server = spawn('python', ['-m', 'http.server', String(POORT), '--bind', '127.0.0.1'], { cwd: wortel, stdio: 'ignore' });
const profiel = join(uitmap, 'chrome-profiel');
rmSync(profiel, { recursive: true, force: true }); // elke run een verse localStorage
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--mute-audio',
  `--remote-debugging-port=${CDP}`, `--user-data-dir=${profiel}`,
  '--autoplay-policy=no-user-gesture-required', '--hide-scrollbars',
  '--window-size=1920,1080', 'about:blank',
], { stdio: 'ignore' });

// Chrome is een boom van processen: op Windows hakt taskkill /T de hele boom om.
const dood = (p) => {
  if (!p || p.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  else p.kill();
};
const opruimen = () => { dood(chrome); dood(server); };
process.on('exit', opruimen);

async function wachtOpCdp() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP}/json/list`);
      const lijst = await r.json();
      const pagina = lijst.find((t) => t.type === 'page');
      if (pagina) return pagina.webSocketDebuggerUrl;
    } catch (e) { /* nog niet op */ }
    await wacht(250);
  }
  throw new Error('Chrome kwam niet op');
}

class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.wachtend = new Map(); this.luisteraars = []; }
  static async open(url) {
    const ws = new WebSocket(url);
    await new Promise((ok, nee) => { ws.onopen = ok; ws.onerror = nee; });
    const c = new Cdp(ws);
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && c.wachtend.has(m.id)) { const { ok, nee } = c.wachtend.get(m.id); c.wachtend.delete(m.id); m.error ? nee(new Error(m.error.message)) : ok(m.result); }
      else if (m.method) for (const l of c.luisteraars) l(m);
    };
    return c;
  }
  stuur(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((ok, nee) => this.wachtend.set(id, { ok, nee }));
  }
  op(fn) { this.luisteraars.push(fn); }
  async eval(expr) {
    const r = await this.stuur('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  async schermbeeld(breedte, hoogte, pad) {
    await this.stuur('Emulation.setDeviceMetricsOverride', { width: breedte, height: hoogte, deviceScaleFactor: 1, mobile: false });
    await this.eval('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
    const r = await this.stuur('Page.captureScreenshot', { format: 'png' });
    writeFileSync(pad, Buffer.from(r.data, 'base64'));
    console.log(`  schermbeeld ${breedte}x${hoogte}: ${pad}`);
  }
}

try {
  const wsUrl = await wachtOpCdp();
  const cdp = await Cdp.open(wsUrl);
  const console_ = [];
  cdp.op((m) => {
    if (m.method === 'Runtime.consoleAPICalled') console_.push(`${m.params.type}: ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`);
    if (m.method === 'Runtime.exceptionThrown') console_.push(`exception: ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`);
    if (m.method === 'Log.entryAdded' && (m.params.entry.level === 'error' || m.params.entry.level === 'warning')) console_.push(`${m.params.entry.level}: ${m.params.entry.text} ${m.params.entry.url || ''}`);
  });
  await cdp.stuur('Runtime.enable');
  await cdp.stuur('Log.enable');
  await cdp.stuur('Page.enable');
  await cdp.stuur('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  const geladen = new Promise((ok) => cdp.op((m) => { if (m.method === 'Page.loadEventFired') ok(); }));
  await cdp.stuur('Page.navigate', { url: URL_PAGINA });
  await geladen;
  await wacht(600);

  console.log('pagina');
  toets('geen fouten in de console bij laden', console_.filter((r) => r.startsWith('exception') || r.startsWith('error')).length === 0, console_.join(' | '));
  toets('zestien pads', (await cdp.eval('document.querySelectorAll(".pad").length')) === 16);
  toets('zestien stappen', (await cdp.eval('document.querySelectorAll(".stap").length')) === 16);
  toets('acht knoppen', (await cdp.eval('document.querySelectorAll(".knop svg").length')) === 8);
  toets('demopatroon zichtbaar in de stappen', (await cdp.eval('document.querySelectorAll(".stap.aan").length')) >= 3);
  toets('apparaat past in het venster', await cdp.eval('(() => { const r = document.getElementById("toneel").getBoundingClientRect(); return r.right <= innerWidth && r.bottom <= innerHeight; })()'));

  // schermbeeld in rust (voor het aanzetten), 1920
  await cdp.schermbeeld(1920, 1080, join(uitmap, 'a-1920-rust.png'));

  console.log('zelftoets in de pagina');
  const z = await cdp.eval('window.groovebox.zelftoets()');
  toets('zelftoets zonder fouten', z.fouten.length === 0, z.fouten.join(' | '));
  toets('audiocontext draait', z.ctxState === 'running', z.ctxState);
  toets('tape-worklet geladen', z.worklet === true);
  toets('zestien klanken geladen', Array.isArray(z.klanken) && z.klanken.length === 16, JSON.stringify(z.klanken));
  console.log(`  klanken: ${(z.klanken || []).join(', ')}`);
  console.log(`  audioklok: ${z.klokVerloop} s in ${z.wandklokVerloop} s wandklok; baseLatency ${z.baseLatency}, outputLatency ${z.outputLatency}, sampleRate ${z.sampleRate}`);
  toets('audioklok loopt mee met de wandklok', z.klokVerloop >= 0.15 && z.klokVerloop < 0.5, `${z.klokVerloop}`);
  // 120 bpm: 8 stappen per seconde; in 0.6 s met 0.1 lookahead en 0.05 aanloop: 5 a 7 stappen
  toets(`klok plant stappen op tijd (${z.stappenGepland} in 0.6 s op 120 bpm)`, z.stappenGepland >= 4 && z.stappenGepland <= 8);
  toets('klok: tijden lopen op', z.stappenMonotoon === true);
  toets('klok: stappen tellen 0,1,2,...', (z.stappenVolgorde || '').startsWith('0,1,2,3'), z.stappenVolgorde);
  toets('wav: pcm 16 bit stereo', z.wav && z.wav.formaat === 1 && z.wav.bits === 16 && z.wav.kanalen === 2, JSON.stringify(z.wav));
  toets('wav: sampleRate is die van de context', z.wav && z.wav.sampleRate === z.sampleRate);
  toets('wav: precies een maat lang (naadloze loop)', z.wav && z.wav.frames === z.wavFramesVerwacht, `${z.wav?.frames} vs ${z.wavFramesVerwacht}`);
  toets(`wav: niet stil en niet geclipt (piek ${z.wavPiek})`, z.wavPiek > 0.05 && z.wavPiek <= 1);
  toets('klankkiezer: volgende klank zit in het patroon', z.klankGewisseld === true);
  toets('klankkiezer: vorige brengt hem terug', z.klankTerug === true);
  toets('geen pad zonder buffer', (z.klanken || []).every((k) => !k.includes('GEEN BUFFER')));
  toets('midi-learn: gewapende knop koppelt aan de eerste cc', z.leerGekoppeld === true);
  toets('midi-learn: de cc stuurt daarna de knop (swing 127 -> 75)', z.swingNaMidi === 75, `${z.swingNaMidi}`);
  toets('midi-learn: koppeling staat in localStorage', z.midimapBewaard === true);
  toets('profiel mpd32: noot 38 slaat pad 3', z.padViaProfiel === true);
  toets('geen fouten in de console na de zelftoets', console_.filter((r) => r.startsWith('exception') || r.startsWith('error')).length === 0, console_.join(' | '));

  // begrijpelijk zonder uitleg: de stappenrij zegt bij welke pad ze hoort, de gekozen pad is gemarkeerd,
  // het bewaren is zichtbaar, en de opname-knop zegt wat hij doet
  console.log('begrijpelijk');
  await cdp.eval('window.groovebox.kiesSlot(0); window.groovebox.kiesPad(0); 1');
  await cdp.eval(`document.querySelector('.pad[data-pad="12"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 0, clientY: 0 })); 1`);
  const titel = await cdp.eval('document.getElementById("stappen-titel").textContent');
  toets(`stappenrij noemt de pad en de klank ("${titel}")`, /^Steps: pad 13, [A-Z]\S/.test(titel));
  toets('precies een pad is gekozen en het is pad 13', await cdp.eval('(() => { const g = document.querySelectorAll(".pad.gekozen"); return g.length === 1 && g[0].dataset.pad === "12"; })()'));
  toets('gekozen pad heeft een eigen rand en balk (geen stille kleurtint)', await cdp.eval('(() => { const g = getComputedStyle(document.querySelector(".pad.gekozen"), "::after"); const n = getComputedStyle(document.querySelector(".pad:not(.gekozen)"), "::after"); return g.content !== "none" && n.content === "none"; })()'));
  await cdp.eval(`document.querySelector('.stap[data-stap="3"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); 1`);
  const bezig = await cdp.eval('document.getElementById("bewaard").dataset.stand');
  toets(`na een wijziging staat er "bewaren" (${bezig})`, bezig === 'wacht');
  await wacht(450);
  const bewaard = await cdp.eval('document.getElementById("bewaard").dataset.stand + "|" + document.getElementById("bewaard-tekst").textContent');
  toets(`daarna "bewaard" (${bewaard})`, bewaard === "ja|Saved in this browser");
  toets('bewaard staat echt in localStorage', await cdp.eval('(() => { const b = JSON.parse(localStorage.getItem("groovebox-a.bank")); return b.patronen[0].sporen[12][3] > 0; })()'));
  toets('de rec-knop heet rec en legt uit wat hij doet', await cdp.eval('(() => { const b = document.getElementById("b-opn"); return b.textContent.trim() === "rec" && /while playing/.test(b.title); })()'));
  const hintUit = await cdp.eval('document.getElementById("stappen-hint").textContent');
  await cdp.eval('document.getElementById("b-opn").click(); 1');
  const hintAan = await cdp.eval('document.getElementById("stappen-hint").textContent');
  toets('de regel boven de stappen volgt de opname', hintUit !== hintAan && /^Rec is on/.test(hintAan), `${hintUit} | ${hintAan}`);
  await cdp.eval('document.getElementById("b-opn").click(); 1');
  // korte tekst breekt nooit af: niets loopt over of wordt afgekapt, op 1920 en 1366
  const afbreekCheck = `(() => {
    const sel = '.taalknop button, .toets, .pad-soort, .pad-naam, .stappentitel, .stappenhint, .bewaard, .plat, .toets span, .merk-naam, .kop-status span:not(.verborgen), .scherm-klank, .scherm-naam, .stap-nr, .pad-nr, .knop-cel label';
    return [...document.querySelectorAll(sel)].filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2)
      .map((el) => el.className + ':' + el.textContent.trim().slice(0, 30)).join(' | ');
  })()`;
  for (const [b, h] of [[1920, 1080], [1366, 768]]) {
    await cdp.stuur('Emulation.setDeviceMetricsOverride', { width: b, height: h, deviceScaleFactor: 1, mobile: false });
    await cdp.eval('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
    const afgebroken = await cdp.eval(afbreekCheck);
    toets(`geen afgebroken of overlopende tekst op ${b}x${h}`, afgebroken === '', afgebroken);
    toets(`apparaat past in ${b}x${h}`, await cdp.eval('(() => { const r = document.getElementById("toneel").getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()'));
  }
  await cdp.stuur('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });

  // naam en taal: Drumweb overal, Engels als standaard, Nederlands als keuze die blijft staan
  console.log('naam en taal');
  const pagina = () => cdp.eval(`(() => {
    const attr = [...document.querySelectorAll('[title],[aria-label]')].map((e) => (e.title || '') + ' ' + (e.getAttribute('aria-label') || '')).join(' ');
    return { lang: document.documentElement.lang, titel: document.title, merk: document.querySelector('.merk-naam').textContent,
      beschrijving: document.querySelector('meta[name="description"]').content, zichtbaar: document.body.innerText + ' ' + attr,
      variant: !!document.querySelector('.merk-variant'), taal: localStorage.getItem('groovebox-a.taal'),
      knoppen: [...document.querySelectorAll('[data-taal]')].map((b) => b.dataset.taal + ':' + b.getAttribute('aria-pressed')).join(','),
      stappen: document.getElementById('stappen-titel').textContent, opname: document.getElementById('b-opn').textContent.trim(),
      bewaard: document.getElementById('bewaard-tekst').textContent };
  })()`);
  const naLaden = async (actie) => {
    const klaar = new Promise((ok) => cdp.op((m) => { if (m.method === 'Page.loadEventFired') ok(); }));
    await actie();
    await klaar;
    await poll0('window.groovebox && window.groovebox.T');
    await wacht(500);
  };
  const poll0 = async (expr, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await cdp.eval(expr)) return true; await wacht(100); } return false; };
  const en0 = await pagina();
  toets(`standaard Engels: lang ${en0.lang}, titel "${en0.titel}", merk "${en0.merk}"`, en0.lang === 'en' && en0.titel === 'Drumweb' && en0.merk === 'DRUMWEB');
  toets('geen variantletter meer in de kop en geen paginatitel met A', en0.variant === false && !/\bA$/.test(en0.titel));
  toets('Engelse beschrijving in de meta', /^A drum pad and step sequencer/.test(en0.beschrijving), en0.beschrijving);
  toets('nergens op het scherm of in een hint staat Groovebox', !/groovebox/i.test(en0.zichtbaar) && !/groovebox/i.test(en0.titel));
  toets(`taalknoppen: EN gedrukt (${en0.knoppen})`, en0.knoppen === 'en:true,nl:false');
  toets('zonder keuze is er niets in localStorage bewaard voor de taal', en0.taal === null);
  const nlKnop = `document.querySelector('[data-taal="nl"]').click(); 1`;
  const enKnop = `document.querySelector('[data-taal="en"]').click(); 1`;
  await naLaden(() => cdp.eval(nlKnop));
  const nl1 = await pagina();
  toets(`na de taalknop NL: lang ${nl1.lang}, titel "${nl1.titel}", merk "${nl1.merk}"`, nl1.lang === 'nl' && nl1.titel === 'Drumweb' && nl1.merk === 'DRUMWEB');
  toets(`Nederlandse teksten (${nl1.stappen} | ${nl1.opname})`, /^Stappen: pad \d+/.test(nl1.stappen) && nl1.opname === 'opname' && /^Een drumpad/.test(nl1.beschrijving));
  toets('de keuze staat in localStorage en NL is gedrukt', nl1.taal === '"nl"' && nl1.knoppen === 'en:false,nl:true', `${nl1.taal} ${nl1.knoppen}`);
  toets('nergens in het Nederlands staat Groovebox', !/groovebox/i.test(nl1.zichtbaar));
  for (const [b, h] of [[1920, 1080], [1366, 768]]) {
    await cdp.stuur('Emulation.setDeviceMetricsOverride', { width: b, height: h, deviceScaleFactor: 1, mobile: false });
    await cdp.eval('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
    toets(`NL: geen afgebroken of overlopende tekst op ${b}x${h}`, (await cdp.eval(afbreekCheck)) === '', await cdp.eval(afbreekCheck));
    await cdp.schermbeeld(b, h, join(uitmap, `a-nl-${b}.png`));
  }
  await cdp.stuur('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await naLaden(() => cdp.stuur('Page.reload'));
  const nl2 = await pagina();
  toets('de taal blijft na herladen (NL)', nl2.lang === 'nl' && nl2.stappen.startsWith('Stappen:') && nl2.taal === '"nl"');
  toets('de patronen en de bewaarde stappen blijven na het wisselen van taal', await cdp.eval('window.groovebox.patroon().sporen[12][3] > 0'));
  await naLaden(() => cdp.eval(enKnop));
  const en2 = await pagina();
  toets('terug naar EN: lang en, stappen Engels, keuze bewaard', en2.lang === 'en' && en2.stappen.startsWith('Steps:') && en2.taal === '"en"' && en2.knoppen === 'en:true,nl:false', `${en2.taal} ${en2.knoppen}`);
  await naLaden(() => cdp.stuur('Page.reload'));
  toets('de taal blijft na herladen (EN)', (await pagina()).lang === 'en');
  for (const [b, h] of [[1920, 1080], [1366, 768]]) {
    await cdp.stuur('Emulation.setDeviceMetricsOverride', { width: b, height: h, deviceScaleFactor: 1, mobile: false });
    await cdp.eval('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
    toets(`EN: geen afgebroken of overlopende tekst op ${b}x${h}`, (await cdp.eval(afbreekCheck)) === '', await cdp.eval(afbreekCheck));
    await cdp.schermbeeld(b, h, join(uitmap, `a-en-${b}.png`));
  }
  await cdp.stuur('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await cdp.eval('window.groovebox.kiesSlot(0); window.groovebox.kiesPad(0); 1');

  // toonmodus: de zestien pads spelen de klank van de gekozen pad op zestien toonhoogtes.
  // Gemeten in de gerenderde audio: een sinus van 440 Hz op pad 1, ingespeeld op toon 0, +7 en +12.
  console.log('toonmodus (gemeten in de gerenderde wav)');
  const FREQ_JS = `
    const freqIn = (wav, van, tot) => {
      const dv = new DataView(wav); const sr = dv.getUint32(24, true); const ch = dv.getUint16(22, true);
      const smp = (f) => dv.getInt16(44 + f * ch * 2, true) / 32768;
      const a = Math.round(van * sr), b = Math.round(tot * sr);
      let eerste = null, laatste = null, n = 0;
      for (let f = a + 1; f < b; f++) {
        const x0 = smp(f - 1), x1 = smp(f);
        if (x0 <= 0 && x1 > 0) { const tt = (f - 1 + (-x0) / (x1 - x0)) / sr; if (eerste === null) eerste = tt; laatste = tt; n++; }
      }
      return n > 1 ? (n - 1) / (laatste - eerste) : 0;
    };`;
  const toonRun = await cdp.eval(`(async () => {
    ${FREQ_JS}
    const g = window.groovebox;
    const sr = 48000;
    const buf = new OfflineAudioContext(1, sr * 2, sr).createBuffer(1, sr * 2, sr);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / sr);
    g.registreerKlank({ id: 'toets:sinus', naam: 'sinus', soort: 'toets', loop: false, bpm: null, buffer: buf, bron: 'synth' });
    g.kiesSlot(7);
    const p = g.patroon();
    Object.assign(p, { bpm: 120, swing: 50, tape: 0, galm: 0 });
    p.pads[0].klank = 'toets:sinus'; p.pads[0].vol = 0.8; p.pads[0].toon = 0; p.pads[0].lengte = 1; p.pads[0].filter = 0;
    g.kiesSlot(7); g.kiesPad(0);
    const uit = {};
    document.getElementById('b-opn').click();               // opname aan
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyT' })); // toonmodus met de toets T
    uit.toonmodusAan = g.T.toonmodus === true && document.getElementById('pads').classList.contains('toonmodus');
    uit.padTekst = [...document.querySelectorAll('.pad-toonwaarde')].map((e) => e.textContent).join(',');
    uit.gekozenPadsInToonmodus = document.querySelectorAll('.pad.gekozen').length;
    g.speel();
    await new Promise((r) => setTimeout(r, 300));
    for (const i of [0, 7, 12]) { g.slaPad(i, 1, 'toets'); await new Promise((r) => setTimeout(r, 340)); }
    g.stop();
    uit.gekozenPad = g.T.pad;
    uit.spoorGeschreven = p.sporen[0].map((v, s) => ({ s, v, toon: p.tonen[0][s] })).filter((x) => x.v > 0);
    uit.andereSporenLeeg = p.sporen.every((sp, i) => i === 0 || sp.every((v) => v === 0));
    uit.stippen = [...document.querySelectorAll('.pad.inhoud')].map((e) => e.dataset.pad).join(',');
    const r = await g.renderWav({ loop: true });
    const stap = 60 / 120 / 4;
    uit.metingen = uit.spoorGeschreven.map((x) => ({ toon: x.toon, verwacht: 440 * Math.pow(2, x.toon / 12), gemeten: freqIn(r.wav, x.s * stap + 0.012, x.s * stap + 0.11) }));
    return uit;
  })()`);
  toets('toets T zet de toonmodus aan', toonRun.toonmodusAan === true);
  toets(`pads tonen hun toonhoogte (${toonRun.padTekst})`, toonRun.padTekst === '+12,+13,+14,+15,+8,+9,+10,+11,+4,+5,+6,+7,0,+1,+2,+3');
  toets('in de toonmodus is geen pad "gekozen" (alle zestien zijn tonen)', toonRun.gekozenPadsInToonmodus === 0);
  toets(`ingespeeld: drie slagen op het spoor van de gekozen pad (${JSON.stringify(toonRun.spoorGeschreven.map((x) => x.toon))})`, toonRun.spoorGeschreven.length === 3 && toonRun.gekozenPad === 0);
  toets('de toonhoogten 0, 7 en 12 staan op de stappen', ['0', '7', '12'].every((tn) => toonRun.spoorGeschreven.some((x) => String(x.toon) === tn)));
  toets('andere sporen blijven leeg (de slag ging naar de gekozen pad)', toonRun.andereSporenLeeg === true);
  for (const m of toonRun.metingen) {
    toets(`gerenderde audio: toon ${m.toon > 0 ? '+' : ''}${m.toon} klinkt op ${m.gemeten.toFixed(1)} Hz (verwacht ${m.verwacht.toFixed(1)})`, Math.abs(m.gemeten / m.verwacht - 1) < 0.01);
  }
  await cdp.schermbeeld(1920, 1080, join(uitmap, 'a-1920-toonmodus.png'));
  await cdp.eval(`(() => { const g = window.groovebox; window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyT' })); document.getElementById('b-opn').click(); g.kiesSlot(0); return 1; })()`);
  toets('toets T zet de toonmodus weer uit en de pads zijn weer klanken', await cdp.eval('(() => window.groovebox.T.toonmodus === false && !document.getElementById("pads").classList.contains("toonmodus") && document.querySelectorAll(".pad.gekozen").length === 1 && document.querySelector(".pad-naam").textContent.length > 0)()'));

  // toonhoogte per stap: de toonregel onder de stappen, bediend zoals een gebruiker (klik, wiel, shift, dubbelklik),
  // en gemeten in de gerenderde wav: vier stappen op 0, +12, -12 en +7 halve tonen
  console.log('toonhoogte per stap (gemeten in de gerenderde wav)');
  const stapRun = await cdp.eval(`(async () => {
    ${FREQ_JS}
    const g = window.groovebox;
    g.kiesSlot(7); g.kiesPad(0);
    const p = g.patroon();
    p.sporen.forEach((sp) => sp.fill(0)); p.tonen.forEach((tn) => tn.fill(0));
    g.kiesSlot(7);
    const uit = {};
    uit.cellen = document.querySelectorAll('#tonen .toon-cel').length;
    const cel = (s) => document.querySelector('#tonen .toon-cel[data-stap="' + s + '"]');
    const stapKlik = (s) => document.querySelector('.stap[data-stap="' + s + '"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    const wiel = (el, d, shift = false) => el.dispatchEvent(new WheelEvent('wheel', { deltaY: d, shiftKey: shift, bubbles: true, cancelable: true }));
    for (const s of [0, 4, 8, 12]) stapKlik(s);
    wiel(cel(4), -100, true);                                   // shift + wiel omhoog: een octaaf hoger
    wiel(cel(8), 100, true);                                    // een octaaf lager
    for (let i = 0; i < 7; i++) cel(12).click();                // zeven keer klikken: +7
    cel(2).click(); cel(2).dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); // +1 dan -1
    cel(6).click(); cel(6).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));             // +1 dan dubbelklik: terug
    cel(10).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));        // rechtsklik: -1
    document.querySelector('.stap[data-stap="14"]').dispatchEvent(new WheelEvent('wheel', { deltaY: -100, altKey: true, bubbles: true, cancelable: true })); // alt + wiel op de stap
    uit.tekst = [0, 2, 4, 6, 8, 10, 12, 14].map((s) => cel(s).textContent).join(',');
    uit.tonen = p.tonen[0].slice();
    uit.klassen = [0, 4, 12].map((s) => cel(s).className).join('|');
    uit.stapData = document.querySelector('.stap[data-stap="12"]').dataset.toon;
    await new Promise((r) => setTimeout(r, 450));
    uit.bewaardTonen = JSON.parse(localStorage.getItem('groovebox-a.bank')).patronen[7].tonen[0].join(',');
    // naar een ander pad en terug: de toonregel hoort bij de pad
    g.kiesPad(1); uit.opAnderePad = document.querySelector('#tonen .toon-cel[data-stap="4"]').textContent; g.kiesPad(0);
    const r = await g.renderWav({ loop: true });
    const stap = 60 / 120 / 4;
    uit.metingen = [0, 4, 8, 12].map((s) => ({ s, toon: p.tonen[0][s], verwacht: 440 * Math.pow(2, p.tonen[0][s] / 12), gemeten: freqIn(r.wav, s * stap + 0.012, s * stap + 0.11) }));
    return uit;
  })()`);
  toets('toonregel heeft zestien cellen', stapRun.cellen === 16);
  toets(`bediening: wiel, klik, shift-klik, rechtsklik, dubbelklik, alt-wiel (${stapRun.tekst})`, stapRun.tekst === '0,0,+12,0,-12,-1,+7,+1', stapRun.tekst);
  toets('de toon staat zichtbaar op de stap (cel gekleurd, stap draagt data-toon)', stapRun.klassen.includes('anders') && stapRun.stapData === '7');
  toets('de toonregel wordt bewaard in de browser', stapRun.bewaardTonen === stapRun.tonen.join(','), stapRun.bewaardTonen);
  toets('de toonregel hoort bij de gekozen pad (een andere pad heeft zijn eigen)', stapRun.opAnderePad === '0');
  for (const m of stapRun.metingen) {
    toets(`gerenderde audio: stap ${m.s + 1} toon ${m.toon > 0 ? '+' : ''}${m.toon} klinkt op ${m.gemeten.toFixed(1)} Hz (verwacht ${m.verwacht.toFixed(1)})`, Math.abs(m.gemeten / m.verwacht - 1) < 0.01);
  }
  await cdp.schermbeeld(1920, 1080, join(uitmap, 'a-1920-toonregel.png'));
  const afgebroken3 = await cdp.eval(afbreekCheck.replace("'.stappentitel,", "'.toon-cel, .stappentitel,"));
  toets('toonregel: geen afgebroken tekst', afgebroken3 === '', afgebroken3);
  await cdp.eval('window.groovebox.kiesSlot(0); 1');

  // eigen klanken: een bestand op een pad slepen (echte drop-gebeurtenis met File), gelezen met de File API,
  // bewaard in IndexedDB, en na herladen nog steeds hoorbaar. Gemeten in de gerenderde wav.
  console.log('eigen klanken (gemeten in de gerenderde wav)');
  const MAAKWAV_JS = `
    const maakWav = (freq, sec, sr = 44100) => {
      const n = Math.round(sr * sec); const buf = new ArrayBuffer(44 + n * 2); const v = new DataView(buf);
      const tekst = (p, s) => { for (let i = 0; i < s.length; i++) v.setUint8(p + i, s.charCodeAt(i)); };
      tekst(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); tekst(8, 'WAVE'); tekst(12, 'fmt '); v.setUint32(16, 16, true);
      v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true);
      v.setUint16(32, 2, true); v.setUint16(34, 16, true); tekst(36, 'data'); v.setUint32(40, n * 2, true);
      for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(0.5 * 32767 * Math.sin(2 * Math.PI * freq * i / sr)), true);
      return buf;
    };`;
  const poll = async (expr, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await cdp.eval(expr)) return true; await wacht(100); } return false; };
  const meetEigen = (padNr, stappen) => cdp.eval(`(async () => {
    ${FREQ_JS}
    const r = await window.groovebox.renderWav({ loop: true });
    return ${JSON.stringify(stappen)}.map((s) => freqIn(r.wav, s * 0.125 + 0.06, s * 0.125 + 0.11));
  })()`);
  await cdp.eval(`(() => {
    const g = window.groovebox; g.kiesSlot(6); const p = g.patroon();
    p.sporen.forEach((sp) => sp.fill(0)); p.tonen.forEach((tn) => tn.fill(0)); p.pads.forEach((pp) => { pp.klank = null; });
    Object.assign(p, { bpm: 120, swing: 50, tape: 0, galm: 0 });
    p.sporen[2][0] = 100; p.sporen[2][8] = 100; p.tonen[2][8] = 12;
    g.kiesSlot(6); g.kiesPad(0); return 1;
  })()`);
  const voorDrop = await cdp.eval(`(() => { const g = window.groovebox.eigenStatus(); return g.pads[2].bron; })()`);
  const drop = await cdp.eval(`(async () => {
    ${MAAKWAV_JS}
    const file = new File([maakWav(440, 1)], 'test_toon.wav', { type: 'audio/wav' });
    const dt = new DataTransfer(); dt.items.add(file);
    const el = document.querySelector('.pad[data-pad="2"]');
    el.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
    const sleep = el.classList.contains('sleep');
    el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    return { sleep };
  })()`);
  toets('pad toont het sleepdoel tijdens het slepen', drop.sleep === true);
  toets('na loslaten heeft pad 3 een eigen klank (decode met de File API)', await poll(`window.groovebox.eigenStatus().pads[2].bron === 'eigen' && window.groovebox.eigenStatus().pads[2].heeftBuffer`));
  const na = await cdp.eval(`(() => {
    const g = window.groovebox; const el = document.querySelector('.pad[data-pad="2"]');
    return { vooraf: ${JSON.stringify(voorDrop)}, eigen: el.classList.contains('eigen'), soort: el.querySelector('.pad-soort').textContent, naam: el.querySelector('.pad-naam').textContent,
      titel: document.getElementById('stappen-titel').textContent, bron: document.getElementById('s-bron').textContent, param: document.getElementById('s-param').textContent,
      gekozen: g.T.pad, kitKnopUit: document.getElementById('b-kit').disabled, status: g.eigenStatus() };
  })()`);
  toets(`pad is herkenbaar als eigen klank (label "${na.soort}", naam "${na.naam}", scherm "${na.bron}")`, na.vooraf === 'kit' && na.eigen && na.soort === 'own' && na.naam === 'test toon' && na.bron === 'own');
  toets('de gekozen pad werd pad 3 en de stappenrij noemt de klank', na.gekozen === 2 && /^Steps: pad 3, Test toon/.test(na.titel), na.titel);
  toets('melding op het scherm noemt pad, klank en patroon', /^pad 3: own sample test toon \(pattern G\)/.test(na.param), na.param);
  toets('kitklank-knop is nu beschikbaar', na.kitKnopUit === false);
  const [m0, m8] = await meetEigen(2, [0, 8]);
  toets(`gerenderde audio: eigen wav op pad 3 klinkt op ${m0.toFixed(1)} Hz (verwacht 440)`, Math.abs(m0 / 440 - 1) < 0.01);
  toets(`gerenderde audio: dezelfde eigen klank een octaaf hoger via de toonregel: ${m8.toFixed(1)} Hz (verwacht 880)`, Math.abs(m8 / 880 - 1) < 0.01);
  await wacht(450);
  const inDb = await cdp.eval(`window.groovebox.leesAlleEigen().then((l) => l.map((r) => ({ id: r.id, grootte: r.grootte, bytes: r.bytes.byteLength })))`);
  toets(`de klank staat in IndexedDB (${inDb.length} record, ${inDb[0]?.bytes} bytes)`, inDb.length === 1 && inDb[0].bytes === 44 + 44100 * 2 && inDb[0].id.startsWith('eigen:'));
  toets('het patroon verwijst naar de eigen klank en is bewaard', await cdp.eval(`(() => { const b = JSON.parse(localStorage.getItem('groovebox-a.bank')); return b.patronen[6].pads[2].klank === window.groovebox.eigenStatus().eigen[0].id; })()`));
  await cdp.schermbeeld(1920, 1080, join(uitmap, 'a-1920-eigen.png'));
  await cdp.schermbeeld(1366, 768, join(uitmap, 'a-1366-eigen.png'));
  const afgebroken4 = await cdp.eval(afbreekCheck.replace("'.stappentitel,", "'.toon-cel, .stappentitel,"));
  toets('eigen klank: geen afgebroken tekst op 1366', afgebroken4 === '', afgebroken4);
  await cdp.stuur('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });

  // herladen: de eigen klank blijft en speelt
  const herladen = new Promise((ok) => cdp.op((m) => { if (m.method === 'Page.loadEventFired') ok(); }));
  await cdp.stuur('Page.reload');
  await herladen;
  toets('na herladen is de eigen klank terug uit de opslag', await poll(`window.groovebox && window.groovebox.eigenStatus().pads[2].bron === 'eigen'`));
  const [h0, h8] = await meetEigen(2, [0, 8]);
  toets(`na herladen speelt de eigen klank nog: ${h0.toFixed(1)} Hz en ${h8.toFixed(1)} Hz (verwacht 440 en 880)`, Math.abs(h0 / 440 - 1) < 0.01 && Math.abs(h8 / 880 - 1) < 0.01);
  toets('na herladen staan patroon en tonen er nog', await cdp.eval(`(() => { const p = window.groovebox.patroon(); return window.groovebox.T.slot === 6 && p.sporen[2][8] === 100 && p.tonen[2][8] === 12; })()`));

  // terugzetten naar de kitklank; shift haalt de eigen klank ook weg
  await cdp.eval(`window.groovebox.kiesPad(2); document.getElementById('b-kit').click(); 1`);
  const terug = await cdp.eval(`(() => { const g = window.groovebox.eigenStatus(); return { bron: g.pads[2].bron, klank: g.pads[2].klank, bibliotheek: g.eigen.length, uit: document.getElementById('b-kit').disabled, eigenKlasse: document.querySelector('.pad[data-pad="2"]').classList.contains('eigen'), param: document.getElementById('s-param').textContent }; })()`);
  toets(`kitklank-knop zet de pad terug (${terug.param})`, terug.bron === 'kit' && terug.klank === null && !terug.eigenKlasse && terug.uit === true && /^pad 3: back to the kit sound/.test(terug.param));
  toets('de eigen klank blijft beschikbaar in de klankkiezer', terug.bibliotheek === 1);
  const bereikt = await cdp.eval(`(() => { const g = window.groovebox; for (let i = 0; i < 120 && g.eigenStatus().pads[2].bron !== 'eigen'; i++) g.wisselKlank(1); return g.eigenStatus().pads[2].bron === 'eigen'; })()`);
  toets('de klankkiezer bereikt de eigen klank weer (na de kit en de synth)', bereikt === true);
  await poll(`window.groovebox.eigenStatus().eigen[0].heeftBuffer`);
  await cdp.eval(`document.getElementById('b-kit').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); 1`);
  await wacht(300);
  const weg = await cdp.eval(`window.groovebox.leesAlleEigen().then((l) => ({ db: l.length, bib: window.groovebox.eigenStatus().eigen.length, bron: window.groovebox.eigenStatus().pads[2].bron }))`);
  toets('shift op kitklank haalt de eigen klank uit de bibliotheek en uit IndexedDB', weg.db === 0 && weg.bib === 0 && weg.bron === 'kit');

  // fouten: een rustige melding en alles blijft zoals het was
  const fouten = await cdp.eval(`(async () => {
    ${MAAKWAV_JS}
    const g = window.groovebox;
    const voor = JSON.stringify(g.patroon().pads.map((p) => p.klank));
    const res = {};
    res.kapot = await g.laadEigenBestand(new File([new Uint8Array(5000).map((_, i) => (i * 37) % 251)], 'kapot.wav', { type: 'audio/wav' }), 2);
    res.groot = await g.laadEigenBestand(new File([new Uint8Array(9 * 1024 * 1024)], 'groot.mp3'), 2);
    res.type = await g.laadEigenBestand(new File(['hallo'], 'tekst.txt', { type: 'text/plain' }), 2);
    res.leeg = await g.laadEigenBestand(new File([], 'leeg.wav'), 2);
    res.lang = await g.laadEigenBestand(new File([maakWav(220, 31, 8000)], 'lang.wav', { type: 'audio/wav' }), 2);
    res.ongewijzigd = JSON.stringify(g.patroon().pads.map((p) => p.klank)) === voor;
    res.aantal = g.eigenStatus().eigen.length;
    res.db = (await g.leesAlleEigen()).length;
    res.param = document.getElementById('s-param').textContent;
    return res;
  })()`);
  toets(`kapot bestand: rustige melding ("${fouten.kapot.melding}")`, fouten.kapot.ok === false && /broken/.test(fouten.kapot.melding));
  toets(`te groot bestand: melding ("${fouten.groot.melding}")`, fouten.groot.ok === false && /too big \(at most 8 MB\)/.test(fouten.groot.melding));
  toets(`verkeerd type: melding ("${fouten.type.melding}")`, fouten.type.ok === false && /wav, mp3, ogg or flac/.test(fouten.type.melding));
  toets(`leeg bestand: melding ("${fouten.leeg.melding}")`, fouten.leeg.ok === false && /empty/.test(fouten.leeg.melding));
  toets(`te lange klank: melding ("${fouten.lang.melding}")`, fouten.lang.ok === false && /too long \(at most 30 seconds\)/.test(fouten.lang.melding));
  toets('na al die fouten is er niets veranderd (pads, bibliotheek, opslag)', fouten.ongewijzigd === true && fouten.aantal === 0 && fouten.db === 0);
  toets('geen uitzonderingen in de console door de fouten', console_.filter((r) => r.startsWith('exception')).length === 0, console_.join(' | '));

  // mp3, ogg en flac: alleen als ffmpeg op deze machine staat (het maakt de proefbestanden; de pagina heeft het niet nodig)
  const ff = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  if (ff.status === 0) {
    for (const [ext, extra] of [['mp3', []], ['ogg', ['-c:a', 'libvorbis']], ['flac', []]]) {
      const pad = join(uitmap, `sinus.${ext}`);
      const mk = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1:sample_rate=44100', ...extra, pad], { stdio: 'ignore' });
      if (mk.status !== 0) { console.log(`  --   ${ext}: ffmpeg kon het proefbestand niet maken, overgeslagen`); continue; }
      const b64 = readFileSync(pad).toString('base64');
      const res = await cdp.eval(`(async () => {
        ${FREQ_JS}
        const g = window.groovebox; const p = g.patroon();
        p.sporen.forEach((sp) => sp.fill(0)); p.tonen.forEach((tn) => tn.fill(0)); p.sporen[3][0] = 100;
        const bytes = Uint8Array.from(atob(${JSON.stringify(b64)}), (c) => c.charCodeAt(0));
        const r = await g.laadEigenBestand(new File([bytes], ${JSON.stringify(`sinus.${ext}`)}, { type: '' }), 3);
        if (!r.ok) return { ok: false, melding: r.melding };
        const w = await g.renderWav({ loop: true });
        const f = freqIn(w.wav, 0.08, 0.16);
        const duur = g.eigenStatus().eigen.find((e) => e.id === r.id).duur;
        document.getElementById('b-kit').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
        return { ok: true, f, duur };
      })()`);
      toets(`${ext}: laadt en klinkt op ${res.f ? res.f.toFixed(1) : '?'} Hz (verwacht 440; ${res.melding || ''})`, res.ok && Math.abs(res.f / 440 - 1) < 0.01);
    }
  } else {
    console.log('  --   mp3, ogg en flac niet getoetst: ffmpeg niet gevonden om proefbestanden te maken');
  }
  await cdp.eval('window.groovebox.kiesSlot(0); window.groovebox.kiesPad(0); 1');

  // schermbeelden met het apparaat aan en spelend (pad 3 gekozen door de midi-noot)
  await cdp.eval('window.groovebox.kiesSlot(0); window.groovebox.kiesPad(0); window.groovebox.speel(); new Promise(r => setTimeout(r, 700))');
  await cdp.schermbeeld(1920, 1080, join(uitmap, 'a-1920.png'));
  await cdp.schermbeeld(1366, 768, join(uitmap, 'a-1366.png'));
  await cdp.eval('window.groovebox.stop(); 1');

  // bewaarde data van voor de naamswissel: de sleutels en de IndexedDB heten nog zoals ze heetten, dus een gebruiker
  // met patronen, een eigen klank en een gekozen kit verliest niets. Gezaaid zoals de oude versie ze neerzette.
  console.log('bewaarde data van voor de naamswissel');
  const OUD_ID = 'eigen:0123456789ab';
  const gezaaid = await cdp.eval(`(async () => {
    ${MAAKWAV_JS}
    const bank = { versie: 1, app: 'groovebox-a', patronen: [{ naam: 'oud-bewaard', bpm: 97, swing: 52, tape: 0.1, galm: 0.1,
      sporen: [[100, 0, 0, 0, 90, 0, 0, 0, 100, 0, 0, 0, 90, 0, 0, 0], [], [100, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
      pads: [{ vol: 0.7, toon: 0, lengte: 1, filter: 0, klank: null }, { vol: 0.8, toon: 0, lengte: 1, filter: 0, klank: null }, { vol: 0.8, toon: 0, lengte: 1, filter: 0, klank: ${JSON.stringify(OUD_ID)} }] }] };
    localStorage.setItem('groovebox-a.bank', JSON.stringify(bank));
    localStorage.setItem('groovebox-a.slot', '0');
    localStorage.setItem('groovebox.kit', JSON.stringify('kit2'));
    const bytes = maakWav(330, 1);
    await new Promise((ok, nee) => {
      const r = indexedDB.open('groovebox-a', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('eigen', { keyPath: 'id' }); };
      r.onsuccess = () => { const tx = r.result.transaction('eigen', 'readwrite'); tx.objectStore('eigen').put({ id: ${JSON.stringify(OUD_ID)}, naam: 'oude klank', bestand: 'oude klank.wav', grootte: bytes.byteLength, bytes, gemaakt: 1 }); tx.oncomplete = () => { r.result.close(); ok(); }; tx.onerror = () => nee(tx.error); };
      r.onerror = () => nee(r.error);
    });
    return true;
  })()`);
  toets('oude data gezaaid onder de oude sleutels en de oude IndexedDB-naam', gezaaid === true);
  await naLaden(() => cdp.stuur('Page.reload'));
  const oudeData = await cdp.eval(`(async () => {
    const g = window.groovebox; const p = g.patroon();
    const dbs = indexedDB.databases ? (await indexedDB.databases()).map((d) => d.name) : [];
    return { naam: p.naam, bpm: p.bpm, slag: p.sporen[0][4], klank: p.pads[2].klank, slot: g.T.slot, scherm: document.getElementById('s-naam').textContent,
      kit: document.getElementById('kit-keuze').value, dbs, sleutels: Object.keys(localStorage).sort().join(',') };
  })()`);
  toets(`oud patroon is nog leesbaar na de naamswissel (${oudeData.naam}, ${oudeData.bpm} bpm)`, oudeData.naam === 'oud-bewaard' && oudeData.bpm === 97 && oudeData.slag === 90 && oudeData.slot === 0 && oudeData.scherm === 'oud-bewaard');
  toets('de oude kitkeuze (groovebox.kit) wordt nog gelezen', oudeData.kit === 'kit2', oudeData.kit);
  toets('de eigen klank uit de oude IndexedDB (groovebox-a) staat weer op zijn pad', await poll(`window.groovebox.eigenStatus().pads[2].bron === 'eigen' && window.groovebox.eigenStatus().eigen.some((e) => e.id === '${OUD_ID}' && e.naam === 'oude klank')`));
  toets('de IndexedDB heet nog groovebox-a en er is geen nieuwe database bijgekomen', oudeData.dbs.includes('groovebox-a') && oudeData.dbs.every((n) => n === 'groovebox-a'), oudeData.dbs.join(','));
  toets('de sleutels in localStorage hebben hun oude naam (en er is geen drumweb-sleutel)', /groovebox-a\.bank/.test(oudeData.sleutels) && !/drumweb/i.test(oudeData.sleutels), oudeData.sleutels);
  await cdp.eval(`(async () => {
    localStorage.setItem('groovebox.kit', JSON.stringify('kit')); localStorage.removeItem('groovebox-a.bank'); localStorage.removeItem('groovebox-a.slot');
    await new Promise((ok, nee) => {
      const r = indexedDB.open('groovebox-a', 1);
      r.onsuccess = () => { const tx = r.result.transaction('eigen', 'readwrite'); tx.objectStore('eigen').delete(${JSON.stringify(OUD_ID)}); tx.oncomplete = () => { r.result.close(); ok(); }; tx.onerror = () => nee(tx.error); };
      r.onerror = () => nee(r.error);
    });
    return 1;
  })()`);
  await naLaden(() => cdp.stuur('Page.reload'));
  toets('opgeruimd: de gezaaide eigen klank is weg en de kit staat weer op kit 1', await cdp.eval(`window.groovebox.leesAlleEigen().then((l) => l.length === 0 && document.getElementById('kit-keuze').value === 'kit')`));

  // een oude json (bankversie 1, zonder tonen) laadt en klinkt op de grondtoon
  console.log('oude json');
  const oud = { versie: 1, app: 'groovebox-a', patronen: [{ naam: 'oud', bpm: 100, swing: 55, tape: 0.3, galm: 0.1, sporen: [[100, 0, 0, 0, 90, 0, 0, 0, 100, 0, 0, 0, 90, 0, 0, 0]], pads: [{ vol: 0.7, toon: 2, lengte: 1, filter: 0, klank: null }] }] };
  const oudRes = await cdp.eval(`(async () => {
    const g = window.groovebox;
    await g.jsonIn(new File([${JSON.stringify(JSON.stringify(oud))}], 'oud.json', { type: 'application/json' }));
    const param = document.getElementById('s-param').textContent;
    g.kiesSlot(0);
    const p = g.patroon();
    return { naam: p.naam, bpm: p.bpm, slag: p.sporen[0][4], tonenNul: p.tonen.every((r) => r.every((x) => x === 0)), padToon: p.pads[0].toon,
      param, aan: document.querySelectorAll('.stap.aan').length };
  })()`);
  toets(`oude json laadt (${oudRes.param})`, oudRes.naam === 'oud' && oudRes.bpm === 100 && oudRes.slag === 90 && oudRes.padToon === 2 && /^json loaded: oud.json/.test(oudRes.param));
  toets('oude json: alle tonen op de grondtoon en de stappen staan aan', oudRes.tonenNul === true && oudRes.aan === 4);
  toets('geen uitzonderingen in de console aan het eind', console_.filter((r) => r.startsWith('exception')).length === 0, console_.join(' | '));
  if (console_.length) console.log('  console: ' + console_.slice(0, 10).join(' | '));
  await cdp.stuur('Browser.close').catch(() => {});
} catch (e) {
  fout++;
  console.log(`  FOUT ${e.message}`);
} finally {
  opruimen();
}
console.log(fout ? `\n${fout} fout` : '\nalles goed');
process.exit(fout ? 1 : 0);
