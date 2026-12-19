// Browsertoets zonder installaties: Python serveert, headless Chrome draait, Node praat via CDP
// (Node 22+ heeft een ingebouwde WebSocket). Draait de zelftoets van de pagina (echte
// AudioContext, OfflineAudioContext voor de wav, nagemaakte MIDI) en maakt schermbeelden.
//
// Draaien: node test/browser.mjs [uitmap]   (vanuit varianten/a)
// Start Chrome alleen als er minstens 3 GB RAM vrij is, en sluit hem meteen daarna.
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
if (vrijGB < 3) { console.log(`te weinig vrij RAM (${vrijGB.toFixed(1)} GB, minstens 3 GB nodig), geen Chrome gestart`); process.exit(2); }
if (!CHROME) { console.log('geen Chrome gevonden'); process.exit(2); }
try {
  await fetch(`http://127.0.0.1:${CDP}/json/version`);
  console.log(`er luistert al een Chrome op poort ${CDP}; sluit die eerst (taskkill /T op zijn pid)`);
  process.exit(2);
} catch (e) { /* goed: de poort is vrij */ }
mkdirSync(uitmap, { recursive: true });

// De map met eigen kits (1.12): serve.cmd en de muziekkamer zetten er een lege lijst neer. Ontbreekt hij, dan doet de toets dat ook
// (anders een 404 in de console) en haalt hem aan het eind weer weg; een bestaande map blijft onaangeroerd.
const eigenKits = join(wortel, 'eigen-kits');
const eigenLijstNieuw = !existsSync(join(eigenKits, 'lijst.json'));
const eigenMapNieuw = !existsSync(eigenKits);
if (eigenLijstNieuw) { mkdirSync(eigenKits, { recursive: true }); writeFileSync(join(eigenKits, 'lijst.json'), '{"kits":[]}\n'); }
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
const opruimen = () => {
  dood(chrome); dood(server);
  if (eigenMapNieuw) rmSync(eigenKits, { recursive: true, force: true });
  else if (eigenLijstNieuw) rmSync(join(eigenKits, 'lijst.json'), { force: true });
};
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
  toets('twaalf draaiknoppen (acht per pad en vier voor het geheel)', (await cdp.eval('document.querySelectorAll(".knop svg").length')) === 12);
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
  toets('de rec-knop heet rec, heeft zijn toets in de knop en legt uit wat hij doet', await cdp.eval('(() => { const b = document.getElementById("b-opn"); return b.querySelector("span:not(.ikoon)").textContent.trim() === "rec" && b.querySelector(".toets-label").textContent === "Enter" && /counts in a bar/.test(b.title); })()'));
  const hintUit = await cdp.eval('document.getElementById("stappen-hint").textContent');
  await cdp.eval('document.getElementById("b-opn").click(); 1');
  const hintAan = await cdp.eval('document.getElementById("stappen-hint").textContent');
  toets('de regel boven de stappen volgt de opname (REC telt eerst af)', hintUit !== hintAan && /^Rec is off/.test(hintUit) && /^Counting in/.test(hintAan), `${hintUit} | ${hintAan}`);
  await cdp.eval('document.getElementById("b-opn").click(); 1');
  toets('REC nog een keer breekt het aftellen af en de klok staat stil', await cdp.eval('(() => { const T = window.groovebox.T; return T.aftel === null && T.speelt === false && T.rec === false; })()'));
  // korte tekst breekt nooit af: niets loopt over of wordt afgekapt, op 1920 en 1366
  const afbreekCheck = `(() => {
    const sel = '.taalknop button, .toets, .pad-soort, .pad-naam, .stappentitel, .stappenhint, .bewaard, .plat, .toets span, .merk-naam, .kop-status span:not(.verborgen), .scherm-klank, .scherm-naam, .stap-nr, .pad-nr, .knop-cel label, .toets-label, .blok-slot, .blok-len, .blok-nr, .keten-titel, .mixer-knop, .mixer-nr, .kitkeuze, .kop-acties button, .bestanden button, .slot, .scherm-regel';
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
      stappen: document.getElementById('stappen-titel').textContent, opname: document.getElementById('b-opn').querySelector('span:not(.ikoon)').textContent.trim(),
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
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyT' })); // toonmodus met de toets T
    uit.toonmodusAan = g.T.toonmodus === true && document.getElementById('pads').classList.contains('toonmodus');
    uit.padTekst = [...document.querySelectorAll('.pad-toonwaarde')].map((e) => e.textContent).join(',');
    uit.gekozenPadsInToonmodus = document.querySelectorAll('.pad.gekozen').length;
    g.speel();
    await new Promise((r) => setTimeout(r, 300));
    document.getElementById('b-opn').click();               // opname aan terwijl de klok loopt: meteen opnemen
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
  await cdp.eval(`(() => { const g = window.groovebox; window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyT' })); g.kiesSlot(0); return 1; })()`);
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

  console.log('ratchet per stap (1.11, gemeten in de gerenderde wav)');
  const rat = await cdp.eval(`(async () => {
    const g = window.groovebox;
    const { ratchetTijden, swingOffset, stapDuur } = await import('/varianten/a/js/seq/scheduler.js');
    // een tik: 3 ms van 2 kHz met een harde aanzet en dan stilte, zodat elke slag een eigen begin heeft
    const sr = 48000, buf = new OfflineAudioContext(1, sr * 0.2, sr).createBuffer(1, sr * 0.2, sr);
    const d = buf.getChannelData(0); for (let i = 0; i < 144; i++) d[i] = 0.6 * Math.sin(2 * Math.PI * 2000 * i / sr);
    g.registreerKlank({ id: 'toets:tik', naam: 'tik', soort: 'toets', loop: false, bpm: null, buffer: buf, bron: 'synth' });
    g.kiesSlot(7); g.kiesPad(0);
    const p = g.patroon();
    p.sporen.forEach((sp) => sp.fill(0)); p.tonen.forEach((tn) => tn.fill(0)); p.ratchet.forEach((r) => r.fill(1));
    p.pads[0].klank = 'toets:tik'; Object.assign(p.pads[0], { vol: 1, lengte: 1, filter: 0, start: 0, attack: 0, decay: 1, release: 0 });
    g.kiesSlot(7);
    const uit = {};
    // de bediening: alt-klik op een stap (een echte pointerdown met altKey)
    const alt = (s) => document.querySelector('.stap[data-stap="' + s + '"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, altKey: true }));
    const klik = (s) => document.querySelector('.stap[data-stap="' + s + '"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    klik(0);                     // stap 1: gewoon (1 slag)
    alt(1);                      // stap 2 was leeg: aan met 2
    klik(2); alt(2); alt(2);     // stap 3: 1, 2, 3
    alt(5); alt(5); alt(5);      // stap 6: leeg, 2, 3, 4
    uit.param = document.getElementById('s-param')?.textContent || '';
    alt(8); alt(8); alt(8); alt(8); // stap 9: 2, 3, 4 en terug naar 1
    uit.ratchet = p.ratchet[0].slice(0, 10).join('');
    uit.sporen = p.sporen[0].slice(0, 10).map((v) => (v > 0 ? 1 : 0)).join('');
    uit.streepjes = [0, 1, 2, 5, 8].map((s) => document.querySelectorAll('.stap[data-stap="' + s + '"] .stap-r i').length).join('');
    await new Promise((r) => setTimeout(r, 450));
    uit.bewaard = JSON.parse(localStorage.getItem('groovebox-a.bank')).patronen[7].ratchet[0].slice(0, 10).join('');
    // uit zetten maakt de stap weer gewoon
    klik(5); uit.naUit = p.ratchet[0][5]; alt(5); alt(5); alt(5);
    // de render: 90 en 140 bpm, swing uit (50) en aan (62); de beginnen van de tikken tegen de verwachte tijden
    uit.metingen = [];
    for (const bpm of [90, 140]) for (const swing of [50, 62]) {
      p.bpm = bpm; p.swing = swing;
      const r = await g.renderWav({ loop: false, maten: 1, droog: true, mixer: false });
      const dv = new DataView(r.wav); const wsr = dv.getUint32(24, true); const ch = dv.getUint16(22, true); const n = (dv.byteLength - 44) / (2 * ch);
      const begins = []; let stil = 999;
      for (let f = 0; f < n; f++) { const x = Math.abs(dv.getInt16(44 + f * ch * 2, true) / 32768); if (x > 0.01) { if (stil > 48) begins.push(f / wsr); stil = 0; } else stil++; }
      const verwacht = [];
      for (let s = 0; s < 16; s++) if (p.sporen[0][s] > 0) for (const dt of ratchetTijden(s, bpm, swing, p.ratchet[0][s])) verwacht.push(s * stapDuur(bpm) + swingOffset(s, bpm, swing) + dt);
      const afw = verwacht.length === begins.length ? Math.max(...verwacht.map((t, i) => Math.abs(t - begins[i]))) : 1;
      uit.metingen.push({ bpm, swing, aantal: begins.length, verwacht: verwacht.length, afw, begins: begins.map((x) => +(x * 1000).toFixed(2)) });
    }
    p.bpm = 120; p.swing = 50;
    return uit;
  })()`);
  toets(`alt-klik: een lege stap gaat aan met 2, daarna 3, 4 en terug naar 1 (ratchet ${rat.ratchet}, stappen ${rat.sporen})`, rat.ratchet === '1231141111' && rat.sporen === '1110010010', rat.ratchet);
  toets(`een streepje per slag op de stap (${rat.streepjes}: stap 1 geen, 2 twee, 3 drie, 6 vier, 9 geen)`, rat.streepjes === '02340');
  toets(`het scherm zegt het aantal slagen (${rat.param})`, /6 .*4 (slagen|hits)$/.test(rat.param.trim()), rat.param);
  toets('de ratchet wordt bewaard in de browser', rat.bewaard === '1231141111', rat.bewaard);
  toets('een stap uitzetten zet zijn ratchet terug op 1', rat.naUit === 1);
  for (const m of rat.metingen) {
    toets(`gerenderde wav, ${m.bpm} bpm, swing ${m.swing === 50 ? 'uit' : m.swing}: ${m.aantal} tikken (verwacht ${m.verwacht}: stappen met 1, 2, 3, 4 en 1 slag), grootste afwijking ${(m.afw * 1000).toFixed(3)} ms`, m.aantal === m.verwacht && m.afw < 0.1e-3, m.begins.join(' '));
  }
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

  // =====================================================================================================================
  // RONDE 3 (1.6): robuust maken, het toetsenbord, volledig scherm, de navigator, mute en solo, aftellen, fill, kits, omhulling, export
  // =====================================================================================================================
  const schoon = async () => {
    await cdp.eval(`(() => { for (const k of ['bank', 'slot', 'blok', 'metro', 'bank.kapot']) localStorage.removeItem('groovebox-a.' + k); localStorage.setItem('groovebox.kit', JSON.stringify('kit')); return 1; })()`);
    await naLaden(() => cdp.stuur('Page.reload'));
  };
  await schoon();
  const SINUS_JS = `
    const sinus = (g, id, hz, sec = 2) => {
      const sr = 48000;
      const buf = new OfflineAudioContext(1, sr * sec, sr).createBuffer(1, sr * sec, sr);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = 0.5 * Math.sin(2 * Math.PI * hz * i / sr);
      g.registreerKlank({ id, naam: id, soort: 'toets', loop: false, bpm: null, buffer: buf, bron: 'synth' });
    };
    const rmsIn = (wav, van, tot) => {
      const dv = new DataView(wav); const sr = dv.getUint32(24, true); const ch = dv.getUint16(22, true);
      const a = Math.round(van * sr), b = Math.round(tot * sr); let som = 0, n = 0;
      for (let f = a; f < b; f++) { const x = dv.getInt16(44 + f * ch * 2, true) / 32768; som += x * x; n++; }
      return Math.sqrt(som / Math.max(1, n));
    };
    const wachtMs = (ms) => new Promise((r) => setTimeout(r, ms));`;

  // ---------- de toetsen staan in de knoppen, met uitleg bij hover ----------
  console.log('toetsen in de knoppen en uitleg (ronde 3)');
  const badges = await cdp.eval(`(() => {
    const uit = { zonder: [], titels: [] };
    for (const el of document.querySelectorAll('[data-actie]')) {
      const k = el.querySelector('.toets-label');
      if (!k || !k.textContent.trim()) uit.zonder.push(el.id);
      if (!el.title || !el.title.endsWith(')')) uit.titels.push(el.id);
    }
    uit.pads = [...document.querySelectorAll('.pad')].map((p) => p.querySelector('.toets-label').textContent).join('');
    uit.knoppen = [...document.querySelectorAll('.knop-cel')].map((c) => c.querySelector('.knop-toets').textContent).join('');
    uit.slots = [...document.querySelectorAll('.slot')].map((s) => s.querySelector('.toets-label').textContent).join('');
    uit.padTitels = [...document.querySelectorAll('.pad')].every((p) => p.title.length > 8);
    uit.knopTitels = [...document.querySelectorAll('.knop')].every((k) => k.title.length > 8 && k.title.endsWith(')'));
    uit.slotTitels = [...document.querySelectorAll('.slot')].every((s) => s.title.length > 8);
    uit.aantal = document.querySelectorAll('[data-actie]').length;
    uit.knopLabelTitel = [...document.querySelectorAll('.knop-cel label')].every((l) => l.title.length > 8);
    uit.zichtbaar = [...document.querySelectorAll('.pad > .toets-label, .toets > .toets-label, .slot > .toets-label, .plat > .toets-label')].every((k) => { const r = k.getBoundingClientRect(); return r.width > 6 && r.height > 6; });
    return uit;
  })()`);
  toets(`elke knop met een data-actie heeft zijn toets in de knop (${badges.aantal} knoppen)`, badges.zonder.length === 0 && badges.aantal >= 24, badges.zonder.join());
  toets('elke knop heeft een korte uitleg bij hover, met zijn toets erachter', badges.titels.length === 0, badges.titels.join());
  toets(`de zestien pads tonen hun letter (${badges.pads})`, badges.pads === '1234QWERASDFZXCV');
  toets(`de twaalf draaiknoppen tonen hun letter in de knop (${badges.knoppen})`, badges.knoppen === 'YUIOHJKLBNMP');
  toets(`de acht patronen tonen hun toets (${badges.slots})`, badges.slots === '567890-=');
  toets('pads, slots, draaiknoppen en hun labels hebben een uitleg bij hover', badges.padTitels && badges.slotTitels && badges.knopTitels && badges.knopLabelTitel);
  toets('de toetsletters zijn echt zichtbaar (hebben een omvang)', badges.zichtbaar);

  // ---------- de indeling: een smalle verticale navigator rechts naast de pads, mute en solo onder de stappen ----------
  const geo = await cdp.eval(`(() => {
    const r = (id) => document.getElementById(id).getBoundingClientRect();
    const pads = r('pads'), keten = r('keten'), stappen = r('stappen'), mixer = r('mixer'), tonen = r('tonen');
    const blokken = [...document.querySelectorAll('.blok')].map((b) => b.getBoundingClientRect());
    return { padsRechts: pads.right, padsBoven: pads.top, ketenLinks: keten.left, ketenBreed: keten.width, ketenBoven: keten.top, ketenHoog: keten.height, padsHoog: pads.height,
      stappenOnder: stappen.bottom, tonenOnder: tonen.bottom, mixerBoven: mixer.top, mixerHoog: mixer.height, mixerLinks: mixer.left, stappenLinks: stappen.left,
      blokLinks: blokken.map((b) => Math.round(b.left)).join(','), blokBoven: blokken.map((b) => Math.round(b.top)), n: blokken.length, schaal: pads.width / 560 };
  })()`);
  toets('de navigator staat rechts naast de pads (zijn linkerrand ligt voorbij de pads)', geo.ketenLinks >= geo.padsRechts - 0.5, `${geo.ketenLinks} vs ${geo.padsRechts}`);
  toets('de navigator is smal (hooguit 128 px op het apparaat zelf) en even hoog als de pads', geo.ketenBreed / geo.schaal <= 128 && Math.abs(geo.ketenBoven - geo.padsBoven) < 1 && Math.abs(geo.ketenHoog - geo.padsHoog) < 1, `${geo.ketenBreed / geo.schaal}`);
  toets('de blokjes staan van boven naar onder onder elkaar (zelfde linkerrand, oplopende bovenrand)', geo.n >= 1 && new Set(geo.blokLinks.split(',')).size === 1 && geo.blokBoven.every((b, i) => i === 0 || b > geo.blokBoven[i - 1]));
  toets('de rij mute en solo staat onder de stappen en de toonregel, even breed als de stappen', geo.mixerBoven >= geo.tonenOnder - 0.5 && Math.abs(geo.mixerLinks - geo.stappenLinks) < 1 && geo.mixerHoog > 10);

  // ---------- het toetsenbord ----------
  console.log('toetsenbord (ronde 3)');
  // de knoppen een voor een: toets zet de knop in de hand, de pijltjes draaien hem
  const draai = await cdp.eval(`(async () => {
    const g = window.groovebox; const uit = { gefocust: '', wijziging: {}, esc: '' };
    g.kiesSlot(0); g.kiesPad(0);
    const codes = { vol: 'KeyY', toon: 'KeyU', lengte: 'KeyI', filter: 'KeyO', start: 'KeyH', attack: 'KeyJ', decay: 'KeyK', release: 'KeyL', tempo: 'KeyB', swing: 'KeyN', tape: 'KeyM', galm: 'KeyP' };
    const toets = (code, shift = false) => { window.dispatchEvent(new KeyboardEvent('keydown', { code, shiftKey: shift, bubbles: true, cancelable: true })); };
    const pijl = (code, shift = false) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, shiftKey: shift, bubbles: true, cancelable: true }));
    for (const [naam, code] of Object.entries(codes)) {
      toets(code);
      uit.gefocust += (document.activeElement.dataset.control === naam ? '1' : '0');
      const voor = g.knoppen[naam].waarde;
      pijl('ArrowUp'); pijl('ArrowUp'); pijl('ArrowUp');
      const na = g.knoppen[naam].waarde;
      uit.wijziging[naam] = [voor, na];
      pijl('ArrowDown'); pijl('ArrowDown'); pijl('ArrowDown');
      toets(code); // dezelfde toets nog een keer: loslaten
      uit.gefocust += (document.activeElement.classList.contains('knop') ? 'x' : '.');
      g.knoppen[naam].zet(voor, { bron: 'toets' });
    }
    // vol: shift is fijn en de waarde zit in het patroon; escape laat de knop los voor hij stopt
    toets('KeyY'); uit.volVoor = g.knoppen.vol.waarde;
    pijl('ArrowUp'); pijl('ArrowUp'); pijl('ArrowUp'); pijl('ArrowUp'); pijl('ArrowUp');
    uit.volNa5 = g.knoppen.vol.waarde; uit.volPatroon = g.patroon().pads[0].vol;
    pijl('ArrowDown', true); // shift: tien keer zo groot
    uit.volShift = g.knoppen.vol.waarde;
    g.speel(); await new Promise((r) => setTimeout(r, 300));
    toets('Escape');
    uit.escLaatLos = !document.activeElement.classList.contains('knop') && g.T.speelt === true;
    toets('Escape');
    uit.escStopt = g.T.speelt === false;
    g.knoppen.vol.zet(0.8, { stil: true }); g.patroon().pads[0].vol = 0.8;
    return uit;
  })()`);
  toets(`elke van de twaalf knoppen komt met zijn toets in de hand en gaat er met dezelfde toets weer uit (${draai.gefocust})`, draai.gefocust === '1.'.repeat(12), draai.gefocust);
  toets('de pijltjes omhoog draaien elke knop (drie keer omhoog geeft een andere waarde, behalve waar hij al op de rand staat)', Object.entries(draai.wijziging).filter(([n, w]) => w[0] === w[1] && !(['decay', 'lengte', 'galm'].includes(n) && w[0] >= 1)).length === 0, JSON.stringify(draai.wijziging));
  toets('vijf keer omhoog op volume is plus 5 procent en staat in het patroon', Math.abs(draai.volNa5 - draai.volVoor - 0.05) < 1e-9 && Math.abs(draai.volPatroon - draai.volNa5) < 1e-9, `${draai.volVoor} ${draai.volNa5} ${draai.volPatroon}`);
  toets('shift draait fijn of grof (shift en omlaag is min 10 procent)', Math.abs(draai.volShift - (draai.volNa5 - 0.1)) < 1e-9, `${draai.volShift}`);
  toets('Escape laat eerst de knop los en stopt pas de volgende keer', draai.escLaatLos === true && draai.escStopt === true);

  const sl = await cdp.eval(`(async () => {
    const g = window.groovebox; const uit = {};
    const toets = (code, o = {}) => { window.dispatchEvent(new KeyboardEvent('keydown', { code, shiftKey: !!o.shift, ctrlKey: !!o.ctrl, bubbles: true, cancelable: true })); window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true })); };
    g.kiesSlot(0); g.kiesPad(0);
    toets('Digit6'); uit.b = [g.T.slot, document.getElementById('s-slot').textContent, g.bankNu().keten.blokken[0].slot];
    toets('Equal'); uit.h = g.T.slot;
    toets('Minus'); uit.g = g.T.slot;
    toets('Digit5'); uit.a = g.T.slot;
    // spelen en opnemen
    toets('KeyT'); uit.toonmodus = g.T.toonmodus; toets('KeyT'); uit.toonmodusUit = !g.T.toonmodus;
    toets('Slash'); uit.metro = [g.T.metro, document.getElementById('b-metro').classList.contains('aan')]; toets('Slash'); uit.metroUit = g.T.metro;
    toets('KeyT', { shift: true }); uit.tik = document.getElementById('s-param').textContent;
    // mute en solo van de gekozen pad
    g.kiesPad(2);
    toets('Semicolon'); uit.mute = [g.bankNu().mixer.mute[2], document.querySelectorAll('.mixer-knop.mute.aan').length, document.querySelector('.pad[data-pad="2"]').classList.contains('gedempt')];
    toets('Semicolon'); uit.muteUit = g.bankNu().mixer.mute[2];
    toets('Quote'); uit.solo = [g.bankNu().mixer.solo[2], document.querySelectorAll('.mixer-knop.solo.aan').length];
    toets('Quote'); uit.soloUit = g.bankNu().mixer.solo[2];
    // de toetsenkaart
    toets('Slash', { shift: true }); uit.hulpOpen = !document.getElementById('hulp').hasAttribute('hidden');
    uit.hulpRijen = document.querySelectorAll('#hulp .hulp-rij').length; uit.hulpTekst = document.getElementById('hulp').innerText.replace(/\\s+/g, ' ');
    uit.hulpPast = (() => { const lijst = document.querySelector('.hulp-lijst').getBoundingClientRect(); const a = document.getElementById('apparaat').getBoundingClientRect(); return lijst.bottom <= a.bottom && lijst.right <= a.right && lijst.left >= a.left; })();
    toets('Escape'); uit.hulpDicht = document.getElementById('hulp').hasAttribute('hidden');
    toets('F1'); uit.f1 = !document.getElementById('hulp').hasAttribute('hidden'); toets('F1'); uit.f1Dicht = document.getElementById('hulp').hasAttribute('hidden');
    // de stapcursor met de pijltjes
    g.kiesSlot(4); const p = g.patroon(); p.sporen.forEach((s) => s.fill(0)); g.kiesSlot(4); g.kiesPad(5); g.T.cursor = -1;
    toets('ArrowRight'); uit.cursor0 = g.T.cursor;
    toets('ArrowUp'); uit.stapAan = p.sporen[5][0];
    toets('ArrowUp'); uit.stapHarder = p.sporen[5][0];
    toets('ArrowDown'); toets('ArrowDown'); uit.stapZachter = p.sporen[5][0];
    toets('ArrowRight'); toets('ArrowRight'); uit.cursor2 = g.T.cursor;
    toets('ArrowUp'); uit.stap2 = p.sporen[5][2];
    toets('ArrowUp', { shift: true }); uit.toon2 = p.tonen[5][2];
    toets('ArrowLeft'); toets('ArrowLeft'); toets('ArrowLeft'); uit.cursorRond = g.T.cursor;
    uit.cursorZichtbaar = document.querySelectorAll('.stap.cursor').length;
    // wissen: backspace het spoor, shift het hele patroon
    p.sporen[1][3] = 100; g.kiesSlot(4);
    toets('Backspace'); uit.wisSpoor = [p.sporen[5].every((v) => v === 0), p.sporen[1][3]];
    toets('Backspace', { shift: true }); uit.wisAlles = p.sporen.every((s) => s.every((v) => v === 0));
    g.kiesSlot(0); g.kiesPad(0);
    return uit;
  })()`);
  toets(`patroon-toetsen: 6 is B, = is H, - is G, 5 is A (${JSON.stringify(sl.b)})`, sl.b[0] === 1 && sl.b[1] === 'B' && sl.b[2] === 1 && sl.h === 7 && sl.g === 6 && sl.a === 0);
  toets('T is de toonmodus, / de metronoom, shift+T tikt het tempo', sl.toonmodus === true && sl.toonmodusUit === true && sl.metro[0] === true && sl.metro[1] === true && sl.metroUit === false && /tap once more/.test(sl.tik), sl.tik);
  toets('; dempt de gekozen pad (ook zichtbaar op de pad en in de rij) en \' zet solo', sl.mute[0] === true && sl.mute[1] === 1 && sl.mute[2] === true && sl.muteUit === false && sl.solo[0] === true && sl.solo[1] === 1 && sl.soloUit === false);
  toets(`? opent de toetsenkaart (${sl.hulpRijen} rijen), Escape sluit hem, F1 wisselt hem`, sl.hulpOpen === true && sl.hulpRijen >= 50 && sl.hulpDicht === true && sl.f1 === true && sl.f1Dicht === true);
  toets('de toetsenkaart noemt elke toets: een patroon, een knop, ongedaan en de fill', ['Z X C V', 'Y', '^Z', 'Space'].every((x) => sl.hulpTekst.includes(x)) && /Undo/.test(sl.hulpTekst) && /Fill/.test(sl.hulpTekst) && /Mute/.test(sl.hulpTekst), sl.hulpTekst.slice(0, 200));
  toets('de toetsenkaart past in het apparaat', sl.hulpPast === true);
  toets('de pijltjes lopen langs de stappen: rechts, omhoog zet een stap aan (100), harder (116), twee keer zachter (84)', sl.cursor0 === 0 && sl.stapAan === 100 && sl.stapHarder === 116 && sl.stapZachter === 84, JSON.stringify([sl.cursor0, sl.stapAan, sl.stapHarder, sl.stapZachter]));
  toets('de cursor loopt rond en is zichtbaar; shift en omhoog zet de toon van de stap', sl.cursor2 === 2 && sl.stap2 === 100 && sl.toon2 === 1 && sl.cursorRond === 15 && sl.cursorZichtbaar === 1, JSON.stringify([sl.cursor2, sl.stap2, sl.toon2, sl.cursorRond, sl.cursorZichtbaar]));
  toets('backspace wist het spoor van de gekozen pad, shift+backspace het hele patroon', sl.wisSpoor[0] === true && sl.wisSpoor[1] === 100 && sl.wisAlles === true);

  const hulpCheck = afbreekCheck.replace(".slot, .scherm-regel'", ".slot, .scherm-regel, .hulp-rij, .hulp-groep h3, .hulp-titel, .hulp-sluit'");
  await cdp.eval(`window.groovebox.zetHulp(true); 1`);
  for (const [bw, bh] of [[1920, 1080], [1366, 768]]) {
    await cdp.stuur('Emulation.setDeviceMetricsOverride', { width: bw, height: bh, deviceScaleFactor: 1, mobile: false });
    await cdp.eval('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
    const af = await cdp.eval(hulpCheck);
    toets(`EN toetsenkaart op ${bw}x${bh}: geen afgebroken of overlopende tekst`, af === '', af);
    await cdp.schermbeeld(bw, bh, join(uitmap, `a-hulp-en-${bw}.png`));
  }
  await cdp.eval(`window.groovebox.zetHulp(false); 1`);
  await cdp.stuur('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });

  // ---------- ongedaan maken ----------
  console.log('ongedaan maken en opnieuw (ronde 3)');
  const ung = await cdp.eval(`(async () => {
    ${SINUS_JS}
    const g = window.groovebox; const uit = {};
    g.kiesSlot(5); g.kiesPad(3);
    const p = () => g.patroon();
    p().sporen.forEach((sp) => sp.fill(0)); p().tonen.forEach((tn) => tn.fill(0));
    g.kiesSlot(5);
    g.historie.ongedaan.length = 0; g.historie.opnieuw.length = 0; g.historie.sleutel = null;
    const stand = () => JSON.stringify([p().sporen, p().tonen, p().pads, p().bpm, p().swing, p().tape, p().galm]);
    const ctrlZ = (shift) => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', ctrlKey: true, shiftKey: !!shift, bubbles: true, cancelable: true }));
    const klik = (s) => document.querySelector('.stap[data-stap="' + s + '"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    const s0 = stand();
    klik(2); await wachtMs(800); const s1 = stand();
    klik(6); await wachtMs(800); const s2 = stand();
    g.knoppen.vol.zet(0.4, { bron: 'muis' }); g.knoppen.vol.zet(0.45, { bron: 'muis' }); g.knoppen.vol.zet(0.5, { bron: 'muis' }); await wachtMs(800); const s3 = stand();
    g.knoppen.tempo.zet(101, { bron: 'muis' }); await wachtMs(800); const s4 = stand();
    g.wisselKlank(1); await wachtMs(800); const s5 = stand();
    uit.stappen = g.historie.ongedaan.length;
    ctrlZ(); uit.na5 = stand() === s4 && g.patroon().pads[3].klank === null;
    ctrlZ(); uit.na4 = stand() === s3 && g.knoppen.tempo.waarde === 88;
    ctrlZ(); uit.na3 = stand() === s2 && g.knoppen.vol.waarde === 0.8;
    ctrlZ(); uit.na2 = stand() === s1; uit.stapUi = document.querySelectorAll('.stap.aan').length;
    ctrlZ(); uit.na1 = stand() === s0; uit.stapUiNul = document.querySelectorAll('.stap.aan').length;
    ctrlZ(); uit.teVeel = [stand() === s0, document.getElementById('s-param').textContent];
    uit.opnieuwKnop = document.getElementById('b-opnieuw').disabled === false && document.getElementById('b-ongedaan').disabled === true;
    ctrlZ(true); uit.red1 = stand() === s1; ctrlZ(true); uit.red2 = stand() === s2; ctrlZ(true); uit.red3 = stand() === s3 && g.knoppen.vol.waarde === 0.5;
    ctrlZ(true); uit.red4 = stand() === s4; ctrlZ(true); uit.red5 = stand() === s5;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyY', ctrlKey: true, bubbles: true, cancelable: true })); // Ctrl+Y nog een keer opnieuw: niets meer
    uit.teVeelOpnieuw = [stand() === s5, document.getElementById('s-param').textContent];
    // een nieuwe wijziging na ongedaan maken wist de opnieuw-lijst
    ctrlZ(); ctrlZ(); klik(9); await wachtMs(800);
    uit.redoGewist = g.historie.opnieuw.length === 0 && document.getElementById('b-opnieuw').disabled === true;
    // een draai van de knop is een stap, ook op de toetsen en op het wiel van een stap
    g.historie.ongedaan.length = 0; g.historie.sleutel = null;
    const voor = stand();
    for (let i = 0; i < 8; i++) { document.querySelector('.stap[data-stap="3"]').dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })); }
    uit.wielStappen = g.historie.ongedaan.length;
    ctrlZ(); uit.wielTerug = stand() === voor;
    // wissen en een klank wisselen zijn ongedaan te maken; de bewaarde bank volgt
    p().sporen[3][1] = 90; g.historie.sleutel = null;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backspace', bubbles: true, cancelable: true }));
    uit.gewist = p().sporen[3].every((v) => v === 0); ctrlZ(); uit.wisTerug = p().sporen[3][1] === 90;
    await wachtMs(450);
    uit.bewaard = JSON.parse(localStorage.getItem('groovebox-a.bank')).patronen[5].sporen[3][1] === 90;
    // ongedaan terwijl hij speelt
    g.kiesSlot(5); g.speel(); await wachtMs(250); klik(0); ctrlZ(); await wachtMs(250); g.stop();
    uit.metSpelen = true;
    g.kiesSlot(0); g.kiesPad(0);
    return uit;
  })()`);
  toets(`${ung.stappen} wijzigingen (twee stappen, een draai in drie delen, tempo, een klank): ongedaan maken doet ze een voor een terug`, ung.stappen === 5 && ung.na5 && ung.na4 && ung.na3 && ung.na2 && ung.na1, JSON.stringify(ung));
  toets('een draai van een knop in drie delen is een stap (de knop staat weer op 80 procent)', ung.na3 === true);
  toets('het scherm volgt: stappen en knoppen staan weer zoals ze waren', ung.stapUi === 1 && ung.stapUiNul === 0);
  toets('Ctrl+Z zonder wat om terug te doen zegt dat en doet niets; de knoppen volgen de lijst', ung.teVeel[0] === true && /nothing to undo/.test(ung.teVeel[1]) && ung.opnieuwKnop === true);
  toets('Ctrl+Shift+Z doet het opnieuw, stap voor stap (en Ctrl+Y ook)', ung.red1 && ung.red2 && ung.red3 && ung.red4 && ung.red5 && ung.teVeelOpnieuw[0] === true && /nothing to redo/.test(ung.teVeelOpnieuw[1]));
  toets('een nieuwe wijziging na ongedaan maken wist de opnieuw-lijst', ung.redoGewist === true);
  toets('acht wielklikken op een stap zijn een stap', ung.wielStappen === 1 && ung.wielTerug === true, `${ung.wielStappen}`);
  toets('wissen is ongedaan te maken en de bewaarde bank volgt', ung.gewist && ung.wisTerug && ung.bewaard);
  toets('ongedaan maken terwijl hij speelt geeft geen fout', ung.metSpelen === true);

  // ---------- de navigator: blokjes, lengtes, variatie, lus; en strak wisselen ----------
  console.log('navigator en strak wisselen (ronde 3)');
  const nav = await cdp.eval(`(async () => {
    ${SINUS_JS}
    const g = window.groovebox; const uit = {};
    const ctrlZ = (shift) => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', ctrlKey: true, shiftKey: !!shift, bubbles: true, cancelable: true }));
    const toets = (code, o = {}) => { window.dispatchEvent(new KeyboardEvent('keydown', { code, shiftKey: !!o.shift, bubbles: true, cancelable: true })); window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true })); };
    const b = g.bankNu();
    b.patronen.forEach((p) => { p.sporen.forEach((s) => s.fill(0)); p.tonen.forEach((s) => s.fill(0)); p.bpm = 240; p.swing = 50; p.tape = 0; p.galm = 0; p.naam = 'x'; });
    b.keten = { blokken: [{ slot: 0, lengte: 16 }], lus: true };
    b.patronen[0].sporen[0][0] = 100; b.patronen[0].sporen[0][8] = 90;
    g.kiesBlok(0);
    g.historie.ongedaan.length = 0; g.historie.opnieuw.length = 0; g.historie.sleutel = null;
    uit.start = document.querySelectorAll('.blok').length;
    // een variatie kopieren
    uit.kopie = g.kopieerVariatie();
    uit.na = { blokken: b.keten.blokken.map((x) => x.slot + ':' + x.lengte).join(','), gekozen: g.T.blok, slot: g.T.slot, els: document.querySelectorAll('.blok').length, kloon: JSON.stringify(b.patronen[1]) === JSON.stringify(b.patronen[0]),
      gekozenEl: [...document.querySelectorAll('.blok')].findIndex((e) => e.classList.contains('gekozen')), letters: [...document.querySelectorAll('.blok-slot')].map((e) => e.textContent).join('') };
    ctrlZ(); uit.ongedaanKopie = [b.keten.blokken.length, document.querySelectorAll('.blok').length, b.patronen[1].sporen[0].every((v) => v === 0)];
    ctrlZ(true); uit.opnieuwKopie = [b.keten.blokken.length, g.T.blok];
    // lengtes: klik en toets
    const lenEl = () => document.querySelectorAll('.blok-len')[1];
    lenEl().click(); uit.len32 = b.keten.blokken[1].lengte; lenEl().click(); uit.len8 = b.keten.blokken[1].lengte; lenEl().click(); uit.len16 = b.keten.blokken[1].lengte;
    toets('PageDown'); uit.pgDn = b.keten.blokken[1].lengte; toets('PageDown'); uit.pgDn2 = b.keten.blokken[1].lengte; toets('PageUp'); uit.pgUp = b.keten.blokken[1].lengte;
    uit.lenTekst = [...document.querySelectorAll('.blok-len')].map((e) => e.textContent).join(',');
    // lus
    uit.lus0 = b.keten.lus; toets('End'); uit.lus1 = [b.keten.lus, document.getElementById('b-keten-lus').classList.contains('aan')]; toets('End'); uit.lus2 = b.keten.lus;
    // de stapel opbouwen: A16, B8, C16 (zijn voorbeeld: een patroon, een korte variatie)
    toets('Insert'); uit.drie = b.keten.blokken.length;
    b.keten = { blokken: [{ slot: 0, lengte: 16 }, { slot: 1, lengte: 8 }, { slot: 2, lengte: 16 }], lus: true };
    b.patronen[1].sporen.forEach((s) => s.fill(0)); b.patronen[1].sporen[1][0] = 100; b.patronen[1].sporen[1][7] = 100; b.patronen[1].bpm = 120;
    b.patronen[2].sporen.forEach((s) => s.fill(0)); b.patronen[2].sporen[2][0] = 100;
    g.kiesBlok(0);
    uit.vol = [document.getElementById('b-blok-kopie').disabled, document.getElementById('b-blok-weg').disabled];
    // [ en ] kiezen een blok
    toets('BracketRight'); uit.vol2 = g.T.blok; toets('BracketLeft'); uit.vol3 = g.T.blok; toets('BracketLeft'); uit.vol4 = g.T.blok;
    // blok weg
    g.kiesBlok(2); toets('Delete'); uit.weg = [b.keten.blokken.length, g.T.blok];
    b.keten = { blokken: [{ slot: 0, lengte: 16 }, { slot: 1, lengte: 8 }, { slot: 2, lengte: 16 }], lus: true };
    g.kiesBlok(0);
    // a: de klok loopt door de keten (twee rondes; het tempo van blok 2 is 120)
    const e = g.engineNu();
    g.T.spoor = [];
    g.speel();
    await wachtMs(2700 + 1000);
    g.stop();
    const sp = g.T.spoor.slice(); g.T.spoor = null;
    uit.spoorLengte = sp.length;
    const rondeA = sp.slice(0, 16 + 8 + 16 + 4);
    uit.volgorde = rondeA.map((x) => x.blok + ':' + x.stap).join(' ');
    uit.slots = rondeA.map((x) => x.slot).join('');
    uit.opeenvolgend = sp.every((x, i) => i === 0 || x.abs === sp[i - 1].abs + 1);
    uit.dtA = sp.slice(1, 16).map((x, i) => x.tijd - sp[i].tijd);
    uit.dtB = sp.slice(17, 24).map((x, i) => x.tijd - sp[16 + i].tijd);
    uit.dtC = sp.slice(25, 40).map((x, i) => x.tijd - sp[24 + i].tijd);
    uit.overgangen = [sp[16].tijd - sp[15].tijd, sp[24].tijd - sp[23].tijd, sp[40].tijd - sp[39].tijd];
    uit.padsB = sp.slice(16, 24).map((x) => x.pads.join('')).join('|');
    return uit;
  })()`);
  toets('de navigator begint met een blok A van 16', nav.start === 1);
  toets(`een variatie kopieren: het patroon gaat naar het eerste vrije patroon (B), staat als blok erachter, is gekozen en is een kloon (${nav.na.blokken})`, nav.kopie === true && nav.na.blokken === '0:16,1:16' && nav.na.gekozen === 1 && nav.na.slot === 1 && nav.na.els === 2 && nav.na.kloon && nav.na.gekozenEl === 1 && nav.na.letters === 'AB', JSON.stringify(nav.na));
  toets('ongedaan maken haalt de variatie weg (blok en patroon), opnieuw zet hem terug', nav.ongedaanKopie[0] === 1 && nav.ongedaanKopie[1] === 1 && nav.ongedaanKopie[2] === true && nav.opnieuwKopie[0] === 2 && nav.opnieuwKopie[1] === 1, JSON.stringify([nav.ongedaanKopie, nav.opnieuwKopie]));
  toets('een klik op de lengte van een blok kiest de volgende: 16, 32, 8, 16', nav.len32 === 32 && nav.len8 === 8 && nav.len16 === 16);
  toets('PageDown en PageUp maken het gekozen blok korter en langer (8, 16 en 32)', nav.pgDn === 8 && nav.pgDn2 === 8 && nav.pgUp === 16 && nav.lenTekst === '16,16', `${nav.pgDn} ${nav.pgDn2} ${nav.pgUp} ${nav.lenTekst}`);
  toets('End zet de lus uit en aan (de knop volgt)', nav.lus0 === true && nav.lus1[0] === false && nav.lus1[1] === false && nav.lus2 === true);
  toets('Insert kopieert een variatie (derde blok) en [ en ] kiezen een blok (en blijven op de randen)', nav.drie === 3 && nav.vol2 === 1 && nav.vol3 === 0 && nav.vol4 === 0, `${nav.drie} ${nav.vol2} ${nav.vol3} ${nav.vol4}`);
  toets('Delete haalt het gekozen blok weg en kiest het vorige; het laatste blok blijft', nav.weg[0] === 2 && nav.weg[1] === 1);
  const eerste = nav.volgorde.split(' ');
  const verwachtRonde = [...Array.from({ length: 16 }, (_, i) => `0:${i}`), ...Array.from({ length: 8 }, (_, i) => `1:${i}`), ...Array.from({ length: 16 }, (_, i) => `2:${i}`), '0:0', '0:1', '0:2', '0:3'];
  toets('de klok loopt door de keten: A van 16, B van 8, C van 16 en dan weer van voren (de lus)', eerste.join(' ') === verwachtRonde.join(' '), nav.volgorde);
  toets('elk blok speelt zijn eigen patroon (A, B en C) en de slagen komen uit dat patroon', nav.slots.startsWith('0'.repeat(16) + '1'.repeat(8) + '2'.repeat(16) + '0000') && nav.padsB === '1|||||||1', `${nav.slots} ${nav.padsB}`);
  toets('de klokstappen volgen elkaar zonder gat op (geen hik bij de overgang tussen de blokken)', nav.opeenvolgend === true);
  const bijna0 = (x, doel, eps) => Math.abs(x - doel) < eps;
  toets('de stappen van A lopen op 240 bpm (62,5 ms), die van B op 120 bpm (125 ms), die van C weer op 240 bpm', nav.dtA.every((d) => bijna0(d, 0.0625, 0.0005)) && nav.dtB.every((d) => bijna0(d, 0.125, 0.0005)) && nav.dtC.every((d) => bijna0(d, 0.0625, 0.0005)), `${nav.dtA.slice(0, 3)} ${nav.dtB.slice(0, 3)} ${nav.dtC.slice(0, 3)}`);
  toets('op de blokgrens verspringt de klok niet (de stap voor het nieuwe blok duurt zoals het oude blok hem plande)', nav.overgangen.every((d) => d > 0.05 && d < 0.14), nav.overgangen.join());

  const wissel = await cdp.eval(`(async () => {
    ${SINUS_JS}
    const g = window.groovebox; const uit = {};
    const b = g.bankNu();
    b.patronen.forEach((p) => { p.sporen.forEach((s) => s.fill(0)); p.bpm = 240; p.swing = 50; p.tape = 0; p.galm = 0; });
    b.patronen[0].sporen[0][0] = 100; b.patronen[3].sporen[3][0] = 100; b.patronen[3].sporen[3][9] = 100; b.patronen[3].bpm = 120;
    b.keten = { blokken: [{ slot: 0, lengte: 16 }], lus: true };
    g.kiesBlok(0);
    // een patroon wisselen terwijl hij speelt: het geluid wisselt op de volgende maat, niet midden in een maat
    g.T.spoor = []; g.speel();
    await wachtMs(380);   // ongeveer stap 5
    g.kiesSlot(3);
    uit.directNaWissel = [g.T.slot, g.T.klinkSlot];
    await wachtMs(1500);
    g.stop();
    let sp = g.T.spoor.slice(); g.T.spoor = null;
    const eersteD = sp.findIndex((x) => x.slot === 3);
    uit.eersteD = [eersteD, sp[eersteD] && sp[eersteD].stap, sp[eersteD - 1] && sp[eersteD - 1].stap, sp[eersteD] && sp[eersteD].abs];
    uit.alleenStapNul = sp.slice(0, eersteD).every((x) => x.slot === 0) && sp.slice(eersteD).every((x) => x.slot === 3);
    uit.padsNaWissel = sp.slice(eersteD, eersteD + 10).map((x) => x.pads.join('')).join('|');
    uit.opeenvolgend = sp.every((x, i) => i === 0 || x.abs === sp[i - 1].abs + 1);
    uit.dtNa = sp.slice(eersteD + 2, eersteD + 8).map((x, i) => x.tijd - sp[eersteD + 1 + i].tijd);
    uit.engineSlot = g.T.engineSlot;
    // een sprong naar een ander blok terwijl hij speelt: op de volgende maatlijn, niet midden in een blok
    b.patronen[0].bpm = 240;
    b.keten = { blokken: [{ slot: 0, lengte: 16 }, { slot: 1, lengte: 8 }, { slot: 2, lengte: 16 }], lus: true };
    b.patronen[1].bpm = 240; b.patronen[3].bpm = 240;
    g.kiesBlok(0);
    g.T.spoor = []; g.speel();
    await wachtMs(330);   // ongeveer stap 5
    const speeltIndex = () => [...document.querySelectorAll('.blok')].map((e, i) => (e.classList.contains('speelt') ? i : -1)).filter((i) => i >= 0).join();
    uit.speeltVoor = speeltIndex();
    g.kiesBlok(2);
    uit.wachtSprong = g.T.sprong;
    uit.wachtEl = document.querySelectorAll('.blok.wacht').length;
    await wachtMs(900);
    uit.speeltNa = speeltIndex();
    await wachtMs(900);
    uit.sprongNa = g.T.sprong;
    g.stop();
    sp = g.T.spoor.slice(); g.T.spoor = null;
    uit.sprongVolgorde = sp.slice(0, 36).map((x) => x.blok + ':' + x.stap).join(' ');
    uit.sprongTijd = sp.slice(1, 36).every((x, i) => Math.abs(x.tijd - sp[i].tijd - 0.0625) < 0.0006);
    // lus uit: de keten speelt een keer en stopt
    b.keten = { blokken: [{ slot: 0, lengte: 16 }, { slot: 1, lengte: 8 }], lus: false };
    g.kiesBlok(0);
    g.T.spoor = []; g.speel();
    await wachtMs(2200);
    uit.lusUitStopt = g.T.speelt === false;
    sp = g.T.spoor.slice(); g.T.spoor = null;
    uit.lusUitStappen = sp.length;
    uit.lusUitLaatste = sp.length ? sp[sp.length - 1].blok + ':' + sp[sp.length - 1].stap : null;
    uit.lusUitMelding = document.getElementById('s-param').textContent;
    // vanaf het gekozen blok beginnen
    b.keten = { blokken: [{ slot: 0, lengte: 16 }, { slot: 1, lengte: 8 }, { slot: 2, lengte: 16 }], lus: true };
    g.kiesBlok(1);
    g.T.spoor = []; g.speel(); await wachtMs(400); g.stop();
    sp = g.T.spoor.slice(); g.T.spoor = null;
    uit.vanBlok2 = sp.slice(0, 4).map((x) => x.blok + ':' + x.stap).join(' ');
    b.keten = { blokken: [{ slot: 0, lengte: 16 }], lus: true };
    g.kiesBlok(0); g.kiesSlot(0);
    return uit;
  })()`);
  toets(`een patroon wisselen terwijl hij speelt: het bewerken springt meteen, het geluid wacht op de maatlijn (het eerste D-geluid is stap ${wissel.eersteD[1]}, daarvoor stap ${wissel.eersteD[2]})`, wissel.directNaWissel[0] === 3 && wissel.directNaWissel[1] === 0 && wissel.eersteD[1] === 0 && wissel.eersteD[2] === 15 && wissel.alleenStapNul === true, JSON.stringify(wissel.eersteD));
  toets('na de wissel klinken de slagen van het nieuwe patroon, met zijn eigen tempo (120 bpm: 125 ms) en zonder gat', wissel.padsNaWissel.startsWith('3|') && wissel.opeenvolgend === true && wissel.dtNa.every((d) => d > 0.06 && d < 0.13) && wissel.engineSlot === 3, `${wissel.padsNaWissel} ${wissel.dtNa}`);
  toets(`een sprong naar een ander blok terwijl hij speelt wacht op de maatlijn en slaat niets over (${wissel.sprongVolgorde.slice(0, 60)})`, wissel.wachtSprong === 2 && wissel.wachtEl === 1 && wissel.sprongNa === null && wissel.sprongVolgorde.startsWith(Array.from({ length: 16 }, (_, i) => `0:${i}`).join(' ') + ' 2:0 2:1 2:2'), wissel.sprongVolgorde);
  toets('rond de sprong lopen de stappen precies op het tempo (62,5 ms, geen verschuiving)', wissel.sprongTijd === true);
  toets(`het blok dat speelt licht op (blok 1 voor de sprong, blok 3 erna: ${wissel.speeltVoor} en ${wissel.speeltNa})`, wissel.speeltVoor === '0' && wissel.speeltNa === '2');
  toets(`lus uit: de keten speelt een keer en de klok stopt vanzelf (${wissel.lusUitStappen} stappen, laatste ${wissel.lusUitLaatste})`, wissel.lusUitStopt === true && wissel.lusUitStappen === 24 && wissel.lusUitLaatste === '1:7' && /played once/.test(wissel.lusUitMelding), wissel.lusUitMelding);
  toets(`speel begint bij het gekozen blok (${wissel.vanBlok2})`, wissel.vanBlok2 === '1:0 1:1 1:2 1:3');
  const dtMax = (arr) => Math.max(...arr.map((d) => Math.abs(d)));
  toets('de aanroepers van de klok lopen goed: geen fout in de console tot hier', console_.filter((r) => r.startsWith('exception') || r.startsWith('error')).length === 0, console_.join(' | '));

  // ---------- mute en solo ----------
  console.log('mute en solo (ronde 3)');
  const ms = await cdp.eval(`(async () => {
    ${SINUS_JS}
    const g = window.groovebox; const uit = {};
    sinus(g, 'toets:s440', 440); sinus(g, 'toets:s880', 880);
    const b = g.bankNu();
    b.keten = { blokken: [{ slot: 0, lengte: 16 }], lus: true };
    g.kiesBlok(0); g.kiesSlot(7);
    b.keten.blokken[0].slot = 7; g.kiesBlok(0);
    const p = g.patroon();
    p.sporen.forEach((s) => s.fill(0)); p.tonen.forEach((s) => s.fill(0));
    Object.assign(p, { bpm: 120, swing: 50, tape: 0, galm: 0 });
    p.pads.forEach((pp) => { pp.klank = null; pp.lengte = 0.3; pp.vol = 0.8; pp.start = 0; pp.attack = 0; pp.decay = 1; pp.release = 0; });
    p.pads[0].klank = 'toets:s440'; p.pads[1].klank = 'toets:s880';
    p.sporen[0][0] = 100; p.sporen[0][8] = 100; p.sporen[1][4] = 100; p.sporen[1][12] = 100;
    g.kiesBlok(0);
    // live: de klok slaat gedempte pads over
    const kijk = async () => { g.T.spoor = []; g.speel(); await wachtMs(2150); g.stop(); const sp = g.T.spoor.slice(); g.T.spoor = null; return sp.filter((x) => x.pads.length && x.abs < 16).map((x) => x.pads.join('')).join(','); };
    uit.zonder = await kijk();
    g.zetMute(0); uit.gedempt = await kijk();
    g.zetSolo(1); uit.solo = await kijk();
    g.zetMute(1); uit.muteWintVanSolo = await kijk();
    g.zetMute(1); g.zetSolo(1); g.zetMute(0);
    // een pad die je met de hand slaat klinkt altijd (spelen over een gedempte pad)
    g.zetMute(0);
    const e = g.engineNu(); const orig = e.trigger.bind(e); const slagen = []; e.trigger = (...a) => { slagen.push(a[0]); return orig(...a); };
    g.slaPad(0, 1, 'toets'); await wachtMs(100); e.trigger = orig;
    uit.handKlinkt = slagen.join();
    g.zetMute(0);
    // gerenderd: de mix volgt mute en solo (wat je hoort), de lagen niet
    const stap = 0.125;
    const meet = async (opties) => { const r = await g.renderWav(Object.assign({ loop: true }, opties || {})); return [0, 4, 8, 12].map((s) => rmsIn(r.wav, s * stap + 0.004, s * stap + 0.03)); };
    uit.mix = (await meet()).map((x) => x > 0.05 ? 1 : 0).join('');
    g.zetMute(0); uit.mixMute = (await meet()).map((x) => x > 0.05 ? 1 : 0).join(''); g.zetMute(0);
    g.zetSolo(1); uit.mixSolo = (await meet()).map((x) => x > 0.05 ? 1 : 0).join(''); g.zetSolo(1);
    g.zetMute(0); uit.laagPad0 = (await meet({ alleenPad: 0, mixer: false })).map((x) => x > 0.05 ? 1 : 0).join(''); g.zetMute(0);
    // de rij in het scherm
    const cel = document.querySelectorAll('.mixer-cel')[2];
    cel.querySelector('.mixer-knop.mute').click();
    uit.klikMute = [g.bankNu().mixer.mute[2], cel.querySelector('.mixer-knop.mute').classList.contains('aan'), document.querySelector('.pad[data-pad="2"]').classList.contains('gedempt'), cel.querySelector('.mixer-knop.mute').getAttribute('aria-pressed')];
    cel.querySelector('.mixer-knop.solo').click();
    uit.klikSolo = [g.bankNu().mixer.solo[2], cel.querySelector('.mixer-knop.solo').classList.contains('aan')];
    await wachtMs(450);
    uit.bewaard = JSON.parse(localStorage.getItem('groovebox-a.bank')).mixer;
    g.kiesSlot(0); g.kiesBlok(0);
    return uit;
  })()`);
  toets(`live: zonder mute klinken pad 1 en pad 2 (${ms.zonder})`, ms.zonder === '0,1,0,1', ms.zonder);
  toets(`live: een gedempte pad wordt overgeslagen (${ms.gedempt})`, ms.gedempt === '1,1', ms.gedempt);
  toets(`live: met solo klinkt alleen de solo-pad (${ms.solo})`, ms.solo === '1,1', ms.solo);
  toets('mute wint van solo op dezelfde pad', ms.muteWintVanSolo === '');
  toets('een pad die je met de hand slaat klinkt ook als hij gedempt is', ms.handKlinkt === '0', ms.handKlinkt);
  toets('de gerenderde mix volgt mute en solo: normaal 1111, pad 1 gedempt 0101, solo pad 2 0101 (alleen de 880 Hz)', ms.mix === '1111' && ms.mixMute === '0101' && ms.mixSolo === '0101', `${ms.mix} ${ms.mixMute} ${ms.mixSolo}`);
  toets('de laag van een pad (voor de export) is er ook als hij gedempt is', ms.laagPad0 === '1010', ms.laagPad0);
  toets('in het scherm: mute en solo zijn knoppen met een stand (aria-pressed), de pad toont zijn demping, en het staat in de bank', ms.klikMute[0] && ms.klikMute[1] && ms.klikMute[2] && ms.klikMute[3] === 'true' && ms.klikSolo[0] && ms.klikSolo[1] && ms.bewaard.mute[2] === true && ms.bewaard.solo[2] === true, JSON.stringify([ms.klikMute, ms.klikSolo, ms.bewaard]));
  await naLaden(() => cdp.stuur('Page.reload'));
  toets('mute en solo blijven na herladen', await cdp.eval('(() => { const m = window.groovebox.bankNu().mixer; return m.mute[2] === true && m.solo[2] === true && document.querySelectorAll(".mixer-knop.aan").length === 2; })()'));
  await cdp.eval('(() => { const m = window.groovebox.bankNu().mixer; m.mute.fill(false); m.solo.fill(false); 1; })()');

  // ---------- de fill, de metronoom en het aftellen ----------
  console.log('fill, metronoom en aftellen (ronde 3)');
  const fl = await cdp.eval(`(async () => {
    ${SINUS_JS}
    const g = window.groovebox; const uit = {};
    const b = g.bankNu();
    b.keten = { blokken: [{ slot: 7, lengte: 16 }], lus: true };
    g.kiesBlok(0);
    const p = g.patroon();
    p.sporen.forEach((s) => s.fill(0)); p.tonen.forEach((s) => s.fill(0));
    Object.assign(p, { bpm: 240, swing: 50, tape: 0, galm: 0 });
    p.pads.forEach((pp) => { pp.klank = null; });
    p.sporen[4][0] = 100; p.sporen[4][8] = 100; p.sporen[2][12] = 100; p.sporen[0][0] = 100;
    g.kiesBlok(0);
    g.aanzetten(); await g.klaarNu(); await wachtMs(300);
    uit.soorten = [2, 4, 5].map((i) => g.klankVoorPad(i).soort).join();
    const e = g.engineNu(); const orig = e.trigger.bind(e); const log = []; e.trigger = (pad, v, tijd, toon) => { log.push({ pad, v, tijd }); return orig(pad, v, tijd, toon); };
    g.T.spoor = [];
    g.speel();
    await wachtMs(2300);                       // de eerste ronde en een deel van de tweede zonder fill
    const tOn = e.ctx.currentTime; g.zetFill(true);
    uit.fillKnop = document.getElementById('b-fill').classList.contains('aan');
    await wachtMs(2400);                       // minstens twee volle ronden met fill
    const tOff = e.ctx.currentTime; g.zetFill(false);
    uit.fillKnopUit = !document.getElementById('b-fill').classList.contains('aan');
    await wachtMs(2400);
    g.stop(); e.trigger = orig;
    const sp = g.T.spoor.slice(); g.T.spoor = null;
    // de ronden: elke ronde begint bij een stap 0
    const starts = sp.filter((x) => x.stap === 0);
    const ronden = starts.map((x, i) => ({ van: x.tijd, tot: i + 1 < starts.length ? starts[i + 1].tijd : x.tijd + 1 })).slice(0, -1);
    const tel = (r, pad) => log.filter((l) => l.pad === pad && l.tijd >= r.van - 1e-6 && l.tijd < r.tot - 1e-6).length;
    uit.rondes = ronden.map((r) => ({ metFill: r.van > tOn + 0.1 && r.tot < tOff - 0.0, zonder: r.tot < tOn - 0.15 || r.van > tOff + 0.15, hat: tel(r, 4), snare: tel(r, 2), kick: tel(r, 0) }));
    // de roffel: de snaretijden in een filled ronde liggen op halve stappen (31,25 ms) in de laatste tel
    const fr = uit.rondes.findIndex((r) => r.metFill);
    const rr = ronden[fr];
    uit.roffelTijden = log.filter((l) => l.pad === 2 && l.tijd >= rr.van && l.tijd < rr.tot).map((l) => ((l.tijd - rr.van) / 0.0625).toFixed(2)).join(',');
    uit.roffelSnelheid = log.filter((l) => l.pad === 2 && l.tijd >= rr.van && l.tijd < rr.tot).map((l) => l.v);
    return uit;
  })()`);
  const gevuld = fl.rondes.filter((r) => r.metFill);
  const leeg = fl.rondes.filter((r) => r.zonder);
  toets(`de fill werkt op de klank: hats en snare worden herkend aan hun soort (${fl.soorten})`, fl.soorten === 'snare,hat,hat');
  toets(`zonder fill: een ronde heeft twee hatslagen en een snareslag (${leeg.length} ronden gemeten)`, leeg.length >= 2 && leeg.every((r) => r.hat === 2 && r.snare === 1 && r.kick === 1), JSON.stringify(leeg));
  toets(`met de fill vast: de hats zijn dubbel (4 per ronde) en de snare rolt op de laatste tel (9 slagen: de eigen slag en acht in de roffel) (${gevuld.length} ronden)`, gevuld.length >= 1 && gevuld.every((r) => r.hat === 4 && r.snare === 9 && r.kick === 1), JSON.stringify(gevuld));
  toets('de roffel ligt op halve stappen vanaf stap 12 (12; 12,5; 13; ... 15,5) en wordt harder', fl.roffelTijden.split(',').length === 9 && fl.roffelTijden.includes('12.50') && fl.roffelTijden.includes('15.50') && fl.roffelSnelheid.slice(1).every((v, i, a) => i === 0 || v >= a[i - 1] - 1e-9), `${fl.roffelTijden} ${fl.roffelSnelheid}`);
  toets('de fill-knop licht op zolang de toets of knop vast is en gaat dan weer uit; na loslaten zit je weer in je loop (zelfde slagen als eerst)', fl.fillKnop === true && fl.fillKnopUit === true && fl.rondes.slice(-2).every((r) => r.hat === 2 && r.snare === 1), JSON.stringify(fl.rondes.slice(-3)));
  const fk = await cdp.eval(`(async () => {
    const g = window.groovebox; const uit = {};
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG', bubbles: true, cancelable: true }));
    uit.neer = g.T.fill === true;
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyG', bubbles: true }));
    uit.los = g.T.fill === false;
    const knop = document.getElementById('b-fill');
    knop.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true })); uit.knopNeer = g.T.fill === true;
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); uit.knopLos = g.T.fill === false;
    return uit;
  })()`);
  toets('de fill-toets G (vasthouden) en de fill-knop (vasthouden) werken allebei', fk.neer && fk.los && fk.knopNeer && fk.knopLos);

  const mt = await cdp.eval(`(async () => {
    ${SINUS_JS}
    const g = window.groovebox; const uit = {};
    const p = g.patroon();
    p.sporen.forEach((s) => s.fill(0)); p.tonen.forEach((s) => s.fill(0));
    Object.assign(p, { bpm: 240, swing: 50, tape: 0, galm: 0 });
    g.kiesBlok(0);
    g.aanzetten(); await g.klaarNu();
    const e = g.engineNu(); const origKlik = e.klik.bind(e); const kliks = []; e.klik = (tijd, sterk) => { kliks.push({ tijd, sterk }); return origKlik(tijd, sterk); };
    // de metronoom: aan, een ronde van 16 stappen (1 s op 240 bpm): vier klikken, de eerste met nadruk
    g.T.spoor = [];
    if (!g.T.metro) window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Slash', bubbles: true }));
    g.speel(); await wachtMs(2300); g.stop();
    let sp = g.T.spoor.slice(); g.T.spoor = null;
    const stap0 = sp.filter((x) => x.stap % 4 === 0);
    uit.metroAan = { kliks: kliks.length, perBeat: kliks.slice(0, 8).map((k) => k.sterk ? 'S' : 's').join(''), opStap: kliks.slice(0, 8).every((k, i) => Math.abs(k.tijd - stap0[i].tijd) < 1e-6), afstand: kliks.slice(1, 8).map((k, i) => k.tijd - kliks[i].tijd) };
    // uit: geen klikken tijdens het spelen
    kliks.length = 0;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Slash', bubbles: true }));
    uit.metroUitStand = g.T.metro === false;
    g.speel(); await wachtMs(1500); g.stop();
    uit.metroUit = kliks.length;
    // de keuze blijft bewaard
    uit.bewaardMetro = JSON.parse(localStorage.getItem('groovebox-a.metro'));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Slash', bubbles: true })); uit.bewaardAan = JSON.parse(localStorage.getItem('groovebox-a.metro'));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Slash', bubbles: true }));
    // REC met de klok stil: eerst een maat aftellen (vier klikken op het tempo), dan begint de klok op de eerste tel
    kliks.length = 0; g.T.spoor = [];
    g.historie.ongedaan.length = 0; g.historie.opnieuw.length = 0; g.historie.sleutel = null;
    const voorSpoor = JSON.stringify(p.sporen);
    document.getElementById('b-opn').click();
    const t0 = e.ctx.currentTime;
    uit.aftel = { aan: g.T.aftel !== null, speelt: g.T.speelt, rec: g.T.rec, hint: document.getElementById('stappen-hint').textContent };
    g.slaPad(0, 1, 'toets');                    // tijdens het aftellen: klinkt, maar wordt niet opgenomen
    await wachtMs(450);
    uit.tijdensAftellen = JSON.stringify(p.sporen) === voorSpoor;
    uit.aftelStand = document.getElementById('s-param').textContent;
    await wachtMs(1400);
    uit.klikken = kliks.map((k) => ({ s: k.sterk, dt: k.tijd - kliks[0].tijd }));
    uit.eersteStap = g.T.spoor.length ? g.T.spoor[0].tijd - kliks[0].tijd : null;
    uit.aftelKlaar = g.T.aftel === null && g.T.speelt === true && g.T.rec === true;
    // na het aftellen: een slag komt op zijn stap
    const tSlag = e.ctx.currentTime; g.slaPad(0, 1, 'toets'); await wachtMs(200);
    uit.opgenomen = p.sporen[0].reduce((n, v) => n + (v > 0 ? 1 : 0), 0);
    uit.opnameStap = (() => { const sp2 = g.T.spoor; let beste = null; for (const x of sp2) if (beste === null || Math.abs(x.tijd - tSlag) < Math.abs(beste.tijd - tSlag)) beste = x; return [beste.stap, p.sporen[0].findIndex((v) => v > 0)]; })();
    g.stop(); g.T.spoor = null;
    uit.naStop = [g.T.rec, document.getElementById('b-opn').classList.contains('aan')];
    // ongedaan maken haalt de opname terug
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', ctrlKey: true, bubbles: true, cancelable: true }));
    uit.opnameOngedaan = JSON.stringify(g.patroon().sporen) === voorSpoor;
    // escape tijdens het aftellen breekt af
    document.getElementById('b-opn').click(); await wachtMs(300);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true, cancelable: true }));
    uit.escAftel = [g.T.aftel === null, g.T.speelt, g.T.rec, document.getElementById('s-param').textContent];
    await wachtMs(1300); uit.nietGestart = g.T.speelt === false;
    // REC terwijl hij speelt: meteen opnemen, zonder aftellen
    g.speel(); await wachtMs(300); kliks.length = 0;
    document.getElementById('b-opn').click();
    uit.recMeteen = [g.T.aftel === null, g.T.rec, kliks.length];
    g.stop();
    e.klik = origKlik;
    return uit;
  })()`);
  toets(`metronoom aan: vier klikken per ronde, de eerste met nadruk, precies op de stappen 1, 5, 9 en 13 (${mt.metroAan.perBeat})`, mt.metroAan.kliks >= 8 && mt.metroAan.perBeat === 'SsssSsss' && mt.metroAan.opStap && mt.metroAan.afstand.every((d) => Math.abs(d - 0.25) < 1e-6), JSON.stringify(mt.metroAan));
  toets('metronoom uit: geen klikken tijdens het spelen, en de keuze blijft bewaard', mt.metroUitStand && mt.metroUit === 0 && mt.bewaardMetro === false && mt.bewaardAan === true);
  toets('REC met de klok stil begint een aftelling: de klok loopt, opnemen staat aan, de regel boven de stappen zegt het', mt.aftel.aan && mt.aftel.speelt && mt.aftel.rec && /^Counting in/.test(mt.aftel.hint), JSON.stringify(mt.aftel));
  toets('tijdens het aftellen wordt niets opgenomen (een geslagen pad klinkt wel)', mt.tijdensAftellen === true && /count in/.test(mt.aftelStand), mt.aftelStand);
  toets('het aftellen is een maat: vier klikken op het tempo (250 ms), de eerste met nadruk', mt.klikken.length === 4 && mt.klikken[0].s === true && mt.klikken.slice(1).every((k) => k.s === false) && mt.klikken.every((k, i) => Math.abs(k.dt - i * 0.25) < 1e-6), JSON.stringify(mt.klikken));
  toets(`de klok begint precies een maat (1 s) na de eerste klik (${mt.eersteStap})`, mt.eersteStap !== null && Math.abs(mt.eersteStap - 1.0) < 0.002, `${mt.eersteStap}`);
  toets('na het aftellen: de klok speelt, opnemen is aan en een slag komt op zijn stap in het patroon', mt.aftelKlaar === true && mt.opgenomen === 1 && mt.opnameStap[0] === mt.opnameStap[1], JSON.stringify([mt.aftelKlaar, mt.opgenomen, mt.opnameStap]));
  toets('stoppen zet opnemen uit, en ongedaan maken haalt de opname terug', mt.naStop[0] === false && mt.naStop[1] === false && mt.opnameOngedaan === true);
  toets('Escape tijdens het aftellen breekt het af: de klok start niet en er wordt niet opgenomen', mt.escAftel[0] === true && mt.escAftel[1] === false && mt.escAftel[2] === false && /cancelled/.test(mt.escAftel[3]) && mt.nietGestart === true, JSON.stringify(mt.escAftel));
  toets('REC terwijl hij al speelt neemt meteen op, zonder aftellen en zonder klikken', mt.recMeteen[0] === true && mt.recMeteen[1] === true && mt.recMeteen[2] === 0, JSON.stringify(mt.recMeteen));

  // ---------- de omhulling per pad, gemeten in de gerenderde wav ----------
  console.log('omhulling per pad: start, attack, decay, release (gemeten in de gerenderde wav)');
  const env = await cdp.eval(`(async () => {
    ${SINUS_JS}
    const g = window.groovebox; const uit = {};
    sinus(g, 'toets:env', 440, 2);
    const b = g.bankNu(); b.keten = { blokken: [{ slot: 7, lengte: 16 }], lus: true }; g.kiesBlok(0);
    const p = g.patroon();
    const klaar = (pp) => { p.sporen.forEach((s) => s.fill(0)); p.tonen.forEach((s) => s.fill(0)); Object.assign(p, { bpm: 120, swing: 50, tape: 0, galm: 0 }); p.pads.forEach((x) => Object.assign(x, { klank: null, vol: 1, toon: 0, lengte: 1, filter: 0, start: 0, attack: 0, decay: 1, release: 0 })); Object.assign(p.pads[0], { klank: 'toets:env' }, pp); p.sporen[0][0] = 127; };
    const meet = async () => { const r = await g.renderWav({ loop: false, maten: 1 }); return (van, tot) => rmsIn(r.wav, van, tot); };
    // zonder omhulling: de hele klank van 2 s (de wav is een maat plus twee seconden staart)
    klaar({}); let m = await meet();
    uit.basis = [m(0.1, 0.15), m(1.0, 1.05), m(1.9, 1.95), m(2.1, 2.2)];
    // start 0,5: de klank begint halverwege en duurt dus 1 s
    klaar({ start: 0.5 }); m = await meet();
    uit.start = [m(0.1, 0.15), m(0.9, 0.95), m(1.1, 1.2)];
    // attack: invallen in ongeveer 0,1 s (attack 0,8)
    klaar({ attack: 0.8 }); m = await meet();
    uit.attack = [m(0, 0.01), m(0.04, 0.05), m(0.2, 0.25), m(0.3, 0.35)];
    // decay 0,2 (230 ms tot min 60 dB)
    klaar({ decay: 0.2 }); m = await meet();
    uit.decay = [m(0.01, 0.04), m(0.1, 0.12), m(0.2, 0.22), m(0.6, 0.65)];
    uit.decayProfiel = Array.from({ length: 25 }, (_, i) => m(i * 0.04, i * 0.04 + 0.02).toFixed(4)).join(' ');
    uit.vloer = m(2.3, 2.4);
    // lengte 0,5 (283 ms) zonder release: het oude gedrag, en met release 0,5 (87 ms uitloop)
    klaar({ lengte: 0.5 }); m = await meet(); uit.lengteOud = [m(0.05, 0.1), m(0.2, 0.22), m(0.4, 0.45)];
    klaar({ lengte: 0.5, release: 0.5 }); m = await meet(); uit.release = [m(0.05, 0.1), m(0.25, 0.27), m(0.3, 0.32), m(0.4, 0.45), m(0.6, 0.65)];
    klaar({ lengte: 0.5, release: 1 }); m = await meet(); uit.releaseLang = [m(0.25, 0.27), m(0.6, 0.62), m(1.0, 1.05), m(1.9, 1.95)];
    // alles tegelijk, op een toon een octaaf hoger: geen fouten, wel geluid
    klaar({ start: 0.2, attack: 0.3, decay: 0.5, lengte: 0.6, release: 0.4, toon: 12 }); m = await meet(); uit.alles = [m(0.05, 0.1), m(0.3, 0.35)];
    // de knoppen staan in de pagina en schrijven in het patroon (start, attack, decay, release)
    g.kiesPad(0);
    for (const [naam, w] of [['start', 0.3], ['attack', 0.4], ['decay', 0.6], ['release', 0.7]]) g.knoppen[naam].zet(w, { bron: 'muis' });
    uit.knoppen = ['start', 'attack', 'decay', 'release'].map((n) => p.pads[0][n]);
    uit.aria = ['start', 'attack', 'decay', 'release'].map((n) => g.knoppen[n].el.getAttribute('aria-valuetext'));
    g.kiesPad(1); uit.anderePad = ['start', 'attack', 'decay', 'release'].map((n) => g.knoppen[n].waarde).join();
    g.kiesPad(0); uit.terug = ['start', 'attack', 'decay', 'release'].map((n) => g.knoppen[n].waarde).join();
    return uit;
  })()`);
  const bijna = (x, d, e) => Math.abs(x - d) < e;
  toets(`zonder omhulling klinkt de hele klank: sterk bij 0,1 s en 1,0 s en 1,9 s, stil na 2 s (${env.basis.map((x) => x.toFixed(2))})`, env.basis[0] > 0.3 && env.basis[1] > 0.3 && env.basis[2] > 0.3 && env.basis[3] < 0.01);
  toets(`start 0,5: de klank duurt nog een seconde (sterk bij 0,9 s, stil na 1,1 s) (${env.start.map((x) => x.toFixed(2))})`, env.start[0] > 0.3 && env.start[1] > 0.3 && env.start[2] < 0.01);
  toets(`attack 0,8 (100 ms invallen): de eerste 10 ms bijna stil, na 40 ms halfvol, na 0,2 s vol (${env.attack.map((x) => x.toFixed(3))})`, env.attack[0] < 0.12 * env.attack[2] && env.attack[1] < 0.65 * env.attack[2] && env.attack[1] > env.attack[0] && env.attack[2] > 0.3 && bijna(env.attack[3], env.attack[2], 0.03));
  toets(`decay 0,2 (138 ms tot min 60 dB): de klank zakt weg, na 0,6 s is hij weg (${env.decay.map((x) => x.toFixed(4))}; zonder omhulling blijft hij op ${env.basis[1].toFixed(2)})`, env.decay[0] > 0.05 && env.decay[1] < 0.08 * env.decay[0] && env.decay[3] < 0.05 * env.decay[0] && env.basis[1] > 0.3, `${env.decayProfiel} vloer ${env.vloer}`);
  toets(`lengte 0,5 zonder release: het oude gedrag (de klank houdt 30 procent vast en zakt dan weg: ${env.lengteOud.map((x) => x.toFixed(3))})`, env.lengteOud[0] > 0.3 && env.lengteOud[1] < env.lengteOud[0] && env.lengteOud[2] < 0.01);
  toets(`lengte 0,5 met release 0,5: vol tot 283 ms, dan een uitloop van 87 ms en dan stil (${env.release.map((x) => x.toFixed(3))})`, env.release[0] > 0.3 && env.release[1] > 0.3 && env.release[2] < env.release[1] && env.release[3] < 0.01 && env.release[4] < 0.005);
  toets(`release 1 (1,5 s uitloop): de klank loopt lang uit (${env.releaseLang.map((x) => x.toFixed(3))})`, env.releaseLang[1] > 0.05 && env.releaseLang[1] > env.releaseLang[2] && env.releaseLang[3] < 0.01);
  toets('alle vier tegelijk op een octaaf hoger: klinkt zonder fout', env.alles[0] > 0.02);
  console.log(`       (ruisvloer van een lege render: ${env.vloer.toFixed(5)}; decay-profiel per 40 ms: ${env.decayProfiel})`);
  toets(`de knoppen start, attack, decay en release schrijven in het patroon en staan per pad (${env.knoppen})`, env.knoppen.join() === '0.3,0.4,0.6,0.7' && env.anderePad === '0,0,1,0' && env.terug === '0.3,0.4,0.6,0.7');
  toets(`de knoppen noemen hun waarde (${env.aria.join(' | ')})`, env.aria[0] === '30 %' && /ms/.test(env.aria[1]) && /s$/.test(env.aria[2]) && /ms|s$/.test(env.aria[3]));

  // ---------- kits voorbeluisteren (en laden) ----------
  console.log('kits voorbeluisteren (ronde 3)');
  const heeftKits = await cdp.eval(`fetch('../../kit5/kit.json').then((r) => r.ok).catch(() => false)`);
  if (!heeftKits) console.log('       (geen dubstep-kits in deze map: overgeslagen)');
  if (heeftKits) {
  const kits = await cdp.eval(`(async () => {
    const g = window.groovebox; const uit = { alle: [] };
    g.kiesSlot(0);
    const sel = document.getElementById('kit-keuze');
    uit.opties = [...sel.options].map((o) => o.textContent).join('|');
    uit.aantal = sel.options.length;
    uit.huidig = sel.value;
    uit.laadUit = document.getElementById('b-kit-laad').disabled;
    const namenNu = [...document.querySelectorAll('.pad')].map((p) => p.querySelector('.pad-naam').textContent).join('|');
    // elke kit: de namen en de klanken per pad, zonder hem te laden
    for (let n = 3; n <= 26; n++) {
      const r = await g.luisterKit('kit' + n);
      uit.alle.push({ kit: 'kit' + n, namen: r ? r.namen : null, lengtes: r ? r.lengtes : null });
      g.stopVoorbeeld();
    }
    uit.nietGeladen = [document.getElementById('kit-keuze').value, document.querySelector('#kit-naam').textContent];
    uit.namenNu = namenNu; uit.namenDaarna = [...document.querySelectorAll('.pad')].map((p) => p.querySelector('.pad-naam').textContent).join('|');
    uit.padNamenTerug = uit.namenDaarna === namenNu;
    return uit;
  })()`);
  toets(`de kitkeuze heeft zesentwintig kits (twee muziekkits, zestien dubstep-kits, zes hiphop-kits en de twee kits van 12-12)`, kits.aantal === 26 && /Dubstep 12-12/.test(kits.opties) && /Trap music box 12-12/.test(kits.opties) && /Dubstep: Growl/.test(kits.opties) && /Dubstep: Festival/.test(kits.opties) && /Hip hop: Boom bap/.test(kits.opties) && /Hip hop: Soul en jazz/.test(kits.opties), kits.opties);
  toets('de huidige kit staat gekozen en LAAD is dan uit', kits.huidig === 'kit' && kits.laadUit === true);
  const problemen = kits.alle.filter((k) => !k.namen || k.namen.length !== 16 || k.namen.some((n) => !n || n === 'undefined')).map((k) => k.kit);
  toets(`elke van de 24 kits (zestien dubstep, zes hiphop en twee van 12-12) laat zestien namen horen (alle klanken gedecodeerd, ${kits.alle.length} kits)`, kits.alle.length === 24 && problemen.length === 0, problemen.join());
  toets('elke kit klinkt anders: 24 kits met 24 verschillende reeksen klanken (de lengte van elke klank in samples)', new Set(kits.alle.map((k) => k.lengtes.join(','))).size === 24 && kits.alle.every((k) => k.lengtes.length === 16 && k.lengtes.every((l) => l > 1000)));
  toets('voorbeluisteren laadt niets: de kit staat nog op kit 1 en de namen op de pads zijn weer die van kit 1', kits.nietGeladen[0] === 'kit' && kits.padNamenTerug === true, JSON.stringify(kits.nietGeladen) + ' ' + kits.padNamenTerug + ' ' + kits.namenNu + ' | ' + kits.namenDaarna);

  const luister = await cdp.eval(`(async () => {
    ${SINUS_JS}
    const g = window.groovebox; const uit = {};
    const e = g.engineNu(); const c = e.ctx; const orig = c.createBufferSource.bind(c); const starts = [];
    c.createBufferSource = () => { const s = orig(); const st = s.start.bind(s); s.start = (...a) => { starts.push({ t: a[0], d: s.buffer ? s.buffer.duration : 0 }); return st(...a); }; return s; };
    const sel = document.getElementById('kit-keuze');
    // horen zonder laden is de knop HEAR (sinds 2-12 laadt kiezen in de lijst de kit meteen)
    sel.value = 'kit5';
    document.getElementById('b-kit-luister').click();
    await wachtMs(700);
    uit.laadAan = location.search.indexOf('kit=kit5') < 0;
    uit.voorbeeldNamen = [...document.querySelectorAll('.pad.voorbeeld')].length;
    uit.tijdensNamen = [...document.querySelectorAll('.pad')].map((p) => p.querySelector('.pad-naam').textContent);
    await wachtMs(3800);
    uit.starts = starts.length;
    uit.afstand = starts.slice(1).map((s, i) => s.t - starts[i].t);
    uit.duren = starts.map((s) => s.d);
    uit.klaarTekst = document.getElementById('s-param').textContent;
    uit.nadien = [document.querySelectorAll('.pad.voorbeeld').length, g.T.voorbeeld];
    c.createBufferSource = orig;
    // een volgende kit met de toets \\ (volgende) en shift+\\ (vorige)
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backslash', bubbles: true, cancelable: true })); await wachtMs(400);
    uit.volgende = sel.value;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backslash', shiftKey: true, bubbles: true, cancelable: true })); await wachtMs(400);
    uit.vorige = sel.value;
    g.stopVoorbeeld();
    return uit;
  })()`);
  toets('HEAR laat de gekozen kit horen zonder te laden: zestien klanken, elk een eigen pad (een per 200 ms)', luister.laadAan && luister.starts === 16 && luister.afstand.every((d) => Math.abs(d - 0.2) < 0.001) && luister.duren.every((d) => d > 0.05), JSON.stringify([luister.starts, luister.afstand.slice(0, 3), luister.duren.slice(0, 3)]));
  toets('tijdens het luisteren staan de namen van die kit op de pads; daarna is alles weer als eerst', luister.voorbeeldNamen === 16 && luister.tijdensNamen.every((n) => n.length > 0) && luister.nadien[0] === 0 && luister.nadien[1] === null && /press LOAD/.test(luister.klaarTekst), JSON.stringify([luister.voorbeeldNamen, luister.nadien, luister.klaarTekst]));
  toets(`de toetsen \\ en shift+\\ lopen door de kits (${luister.volgende}, dan ${luister.vorige})`, luister.volgende === 'kit6' && luister.vorige === 'kit5');
  // laden: de pagina laadt opnieuw met de gekozen kit en de patronen blijven
  await cdp.eval(`(() => { window.groovebox.stopVoorbeeld(); window.groovebox.bankNu().patronen[2].naam = 'bewaar mij'; window.groovebox.bewaarBank(); return 1; })()`);
  await wacht(300);
  // kiezen in de lijst IS laden (2-12): de change laadt de pagina opnieuw met ?kit=kit5
  await naLaden(() => cdp.eval(`(() => { const s = document.getElementById('kit-keuze'); s.value = 'kit5'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`));
  const geladen5 = await cdp.eval(`(async () => { const g = window.groovebox; return { url: location.search, sel: document.getElementById('kit-keuze').value, status: document.getElementById('kit-naam').textContent, pads: [...document.querySelectorAll('.pad')].map((p) => p.querySelector('.pad-naam').textContent).slice(0, 4), patroon: g.bankNu().patronen[2].naam }; })()`);
  toets(`LAAD zet de kit op de pads en de patronen blijven (${geladen5.url}, ${geladen5.status}, patroon "${geladen5.patroon}")`, /kit=kit5/.test(geladen5.url) && geladen5.sel === 'kit5' && /sounds/.test(geladen5.status) && geladen5.patroon === 'bewaar mij', JSON.stringify(geladen5));
  await cdp.eval(`localStorage.setItem('groovebox.kit', JSON.stringify('kit')); 1`);
  await naLaden(() => cdp.stuur('Page.navigate', { url: URL_PAGINA }));

  }

  // ---------- volledig scherm en lay-out op twee maten, licht en donker ----------
  console.log('volledig scherm en lay-out, licht en donker (ronde 3)');
  const maten = [[1920, 1080], [1366, 768]];
  for (const schema of ['dark', 'light']) {
    await cdp.stuur('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: schema }] });
    for (const [bw, bh] of maten) {
      await cdp.stuur('Emulation.setDeviceMetricsOverride', { width: bw, height: bh, deviceScaleFactor: 1, mobile: false });
      await cdp.eval('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
      const normaal = await cdp.eval(`(() => { const a = document.getElementById('apparaat').getBoundingClientRect(); const d = document.documentElement; return { l: a.left, t: a.top, r: a.right, b: a.bottom, scrollB: d.scrollWidth, scrollH: d.scrollHeight, iw: innerWidth, ih: innerHeight, vol: document.body.classList.contains('vol'), min: Math.min(...[...document.querySelectorAll('.knop-cel label')].map((l) => parseFloat(getComputedStyle(l).fontSize) * (a.width / 1336))) }; })()`);
      toets(`${schema} ${bw}x${bh}: het apparaat past, geen horizontale scroll (scrollbreedte ${normaal.scrollB})`, normaal.l >= 0 && normaal.t >= 0 && normaal.r <= bw + 0.5 && normaal.b <= bh + 0.5 && normaal.scrollB <= bw && normaal.scrollH <= bh && normaal.vol === false);
      toets(`${schema} ${bw}x${bh}: geen afgebroken of overlopende tekst`, (await cdp.eval(afbreekCheck)) === '', await cdp.eval(afbreekCheck));
      await cdp.eval(`window.groovebox.uitvoer('volscherm'); 1`);
      await cdp.eval('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
      const vol = await cdp.eval(`(() => { const a = document.getElementById('apparaat').getBoundingClientRect(); const t = document.getElementById('toneel').getBoundingClientRect(); const d = document.documentElement; return { l: a.left, t: a.top, r: a.right, b: a.bottom, w: a.width, h: a.height, tl: t.left, tt: t.top, tr: t.right, tb: t.bottom, scrollB: d.scrollWidth, scrollH: d.scrollHeight, vol: document.body.classList.contains('vol'), radius: getComputedStyle(document.getElementById('apparaat')).borderRadius, schaal: a.width / 1336, min: Math.min(...[...document.querySelectorAll('.knop-cel label')].map((l) => parseFloat(getComputedStyle(l).fontSize) * (a.width / 1336))) }; })()`);
      const vulling = Math.max(vol.w / bw, vol.h / bh);
      toets(`${schema} ${bw}x${bh} volledig scherm: de lay-out vult het scherm (${(vol.w / bw * 100).toFixed(0)} procent van de breedte, ${(vol.h / bh * 100).toFixed(0)} procent van de hoogte)`, vol.vol === true && vol.w / bw >= 0.995 && vol.h / bh >= 0.995 && vol.l >= -0.5 && vol.t >= -0.5 && vol.r <= bw + 0.5 && vol.b <= bh + 0.5 && Math.abs(vol.tr - bw) < 1 && Math.abs(vol.tb - bh) < 1 && vol.radius === '0px', JSON.stringify(vol));
      toets(`${schema} ${bw}x${bh} volledig scherm: geen scroll, de tekst is ${vol.min.toFixed(1)} px of groter`, vol.scrollB <= bw && vol.scrollH <= bh && vol.min >= 9);
      toets(`${schema} ${bw}x${bh} volledig scherm: geen afgebroken of overlopende tekst`, (await cdp.eval(afbreekCheck)) === '', await cdp.eval(afbreekCheck));
      await cdp.schermbeeld(bw, bh, join(uitmap, `a-vol-${schema}-${bw}.png`));
      await cdp.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backquote', bubbles: true, cancelable: true })); 1`);
      toets(`${schema} ${bw}x${bh}: de toets \` zet volledig scherm weer uit`, await cdp.eval(`document.body.classList.contains('vol') === false`));
    }
  }
  await cdp.stuur('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await cdp.stuur('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });

  // ---------- export voor een DAW: zip met mix, lagen en midi ----------
  console.log('export voor een DAW (ronde 3)');
  const ex = await cdp.eval(`(async () => {
    ${SINUS_JS}
    const g = window.groovebox; const uit = {};
    sinus(g, 'toets:e440', 440); sinus(g, 'toets:e880', 880);
    const b = g.bankNu();
    b.patronen.forEach((p) => { p.sporen.forEach((s) => s.fill(0)); p.tonen.forEach((s) => s.fill(0)); Object.assign(p, { bpm: 120, swing: 50, tape: 0.2, galm: 0.2, naam: 'export proef' }); p.pads.forEach((x) => Object.assign(x, { klank: null, vol: 0.8, lengte: 0.3, filter: 0, start: 0, attack: 0, decay: 1, release: 0 })); });
    b.mixer.mute.fill(false); b.mixer.solo.fill(false);
    b.patronen[0].pads[0].klank = 'toets:e440'; b.patronen[0].pads[3].klank = 'toets:e880';
    b.patronen[0].sporen[0][0] = 100; b.patronen[0].sporen[0][8] = 100; b.patronen[0].sporen[3][4] = 100; b.patronen[0].tonen[3][4] = 7; b.patronen[0].sporen[3][5] = 90;
    b.patronen[1].pads[0].klank = 'toets:e440'; b.patronen[1].sporen[0][2] = 80; b.patronen[1].bpm = 90;
    b.keten = { blokken: [{ slot: 0, lengte: 16 }, { slot: 1, lengte: 8 }], lus: true };
    g.kiesBlok(0);
    g.zetMute(3);    // gedempt: de mix mist hem, de laag en het midi-bestand niet
    const r = await g.dawBouw();
    g.zetMute(3);
    uit.namen = r.bestanden; uit.duur = r.duur; uit.lagen = r.lagen; uit.noten = r.noten;
    const zip = await import('/varianten/a/js/export/zip.js'); const midi = await import('/varianten/a/js/export/midi.js'); const wavM = await import('/varianten/a/js/export/wav.js');
    const inhoud = zip.leesZip(r.zip);
    uit.crc = inhoud.every((z) => z.crcKlopt);
    const wavInfo = (naam) => { const f = inhoud.find((z) => z.naam === naam); const kop = wavM.leesWavKop(f.data.buffer.slice(f.data.byteOffset, f.data.byteOffset + f.data.byteLength)); return { frames: kop.frames, sr: kop.sampleRate, bits: kop.bits, kanalen: kop.kanalen, bytes: f.data.length }; };
    uit.mix = wavInfo(r.basis + '-mix.wav');
    uit.laag1 = wavInfo(r.bestanden.find((n) => n.startsWith('stems/pad-01')));
    uit.laag4 = wavInfo(r.bestanden.find((n) => n.startsWith('stems/pad-04')));
    const rmsDeel = (naam, van, tot) => { const f = inhoud.find((z) => z.naam === naam); return rmsIn(f.data.buffer.slice(f.data.byteOffset, f.data.byteOffset + f.data.byteLength), van, tot); };
    // blok 1 is 16 stappen op 120 bpm (2 s); blok 2 8 stappen op 90 bpm (1,333 s): de mix is 3,333 s
    uit.mixStap4 = rmsDeel(r.basis + '-mix.wav', 4 * 0.125 + 0.004, 4 * 0.125 + 0.03);        // pad 4 (gedempt) hoort er niet in
    uit.mixStap0 = rmsDeel(r.basis + '-mix.wav', 0.004, 0.03);
    uit.laagStap4 = rmsDeel(r.bestanden.find((n) => n.startsWith('stems/pad-04')), 4 * 0.125 + 0.004, 4 * 0.125 + 0.03);
    uit.laag1Blok2 = rmsDeel(r.bestanden.find((n) => n.startsWith('stems/pad-01')), 2.0 + 2 * (60 / 90 / 4) + 0.004, 2.0 + 2 * (60 / 90 / 4) + 0.03);
    uit.laag1Stap4 = rmsDeel(r.bestanden.find((n) => n.startsWith('stems/pad-01')), 4 * 0.125 + 0.004, 4 * 0.125 + 0.03);
    uit.laagStaart = rmsDeel(r.bestanden.find((n) => n.startsWith('stems/pad-04')), 1.0, 1.1);
    uit.mixStaart = rmsDeel(r.basis + '-mix.wav', 1.0, 1.1);
    const mid = midi.leesMidi(inhoud.find((z) => z.naam.endsWith('.mid')).data);
    uit.midi = { formaat: mid.formaat, ppq: mid.ppq, sporen: mid.spoorAantal, namen: mid.sporen.slice(1).map((s) => s.naam), tempi: mid.sporen[0].tempi.map((t) => t.tick + ':' + t.bpm).join(','),
      noten: mid.sporen.slice(1).map((s) => s.noten.map((n) => n.tick + '/' + n.noot + '/' + n.kanaal).join(' ')) };
    uit.readme = new TextDecoder().decode(inhoud.find((z) => z.naam === 'README.txt').data);
    // het zip-bestand zelf voor de externe controle
    let s = ''; for (let i = 0; i < r.zip.length; i += 0x8000) s += String.fromCharCode.apply(null, r.zip.subarray(i, i + 0x8000));
    uit.b64 = btoa(s);
    g.kiesSlot(0); b.keten = { blokken: [{ slot: 0, lengte: 16 }], lus: true }; g.kiesBlok(0);
    return uit;
  })()`);
  writeFileSync(join(uitmap, 'export-proef.zip'), Buffer.from(ex.b64, 'base64'));
  const pyZip = spawnSync('python', ['-c', 'import zipfile,sys,wave; z=zipfile.ZipFile(sys.argv[1]); print(z.testzip()); ns=z.namelist(); print(len(ns)); w=wave.open(z.open([n for n in ns if n.endswith("-mix.wav")][0])); print(w.getnchannels(), w.getsampwidth()*8, w.getframerate(), w.getnframes()); print(z.read([n for n in ns if n.endswith(".mid")][0])[:4])', join(uitmap, 'export-proef.zip')], { encoding: 'utf8' });
  const pyRegels = (pyZip.stdout || '').split(/\r?\n/);
  toets(`de zip heeft de mix, een laag per pad met slagen (twee), het midi-bestand en een README (${ex.namen.join(', ')})`, ex.namen.length === 5 && ex.namen.includes('README.txt') && ex.namen.some((n) => n.endsWith('-mix.wav')) && ex.namen.some((n) => n.endsWith('.mid')) && ex.lagen === 2, ex.namen.join());
  toets('elk bestand in de zip heeft een kloppende crc', ex.crc === true);
  toets(`Python (zipfile en wave) opent de zip van de browser zonder fout (${pyRegels.slice(1, 3).join(' ')})`, pyZip.status === 0 && pyRegels[0] === 'None' && pyRegels[1] === '5' && /^2 16 \d+ \d+$/.test(pyRegels[2]) && /MThd/.test(pyRegels[3]), pyZip.stdout + pyZip.stderr);
  const verwachtFrames = Math.round((2.0 + 8 * (60 / 90 / 4)) * ex.mix.sr);
  toets(`de mix is de hele keten, naadloos: 16 stappen op 120 bpm plus 8 op 90 bpm = ${(ex.duur).toFixed(3)} s (${ex.mix.frames} frames)`, ex.mix.frames === verwachtFrames && ex.mix.bits === 16 && ex.mix.kanalen === 2 && Math.abs(ex.duur - (2.0 + 8 * (60 / 90 / 4))) < 1e-9, `${ex.mix.frames} vs ${verwachtFrames}`);
  toets('elke laag is even lang als de mix (ze passen op een rij) en mono dubbel op stereo', ex.laag1.frames === ex.mix.frames && ex.laag4.frames === ex.mix.frames && ex.laag1.sr === ex.mix.sr);
  toets(`de mix volgt de demping (pad 4 gedempt: stil op stap 5, pad 1 klinkt: ${ex.mixStap0.toFixed(2)} en ${ex.mixStap4.toFixed(3)}), de laag van pad 4 klinkt wel (${ex.laagStap4.toFixed(2)})`, ex.mixStap0 > 0.05 && ex.mixStap4 < 0.005 && ex.laagStap4 > 0.05);
  toets(`de lagen zijn droog (zonder tape en galm: na het geluid is een laag stil, ${ex.laagStaart.toFixed(5)}) en de mix heeft zijn galm (${ex.mixStaart.toFixed(5)})`, ex.laagStaart < 0.0005 && ex.mixStaart > 3 * ex.laagStaart && ex.mixStaart > 0.0005, `${ex.laagStaart} ${ex.mixStaart}`);
  toets('een laag is alleen die pad: de laag van pad 1 is stil op stap 5 (waar pad 4 speelt) en klinkt in blok 2 op zijn eigen tempo', ex.laag1Stap4 < 0.005 && ex.laag1Blok2 > 0.05, `${ex.laag1Stap4} ${ex.laag1Blok2}`);
  toets(`het midi-bestand: formaat 1, 480 ppq, een spoor per pad (${ex.midi.namen.join(' | ')}), tempo's ${ex.midi.tempi}`, ex.midi.formaat === 1 && ex.midi.ppq === 480 && ex.midi.sporen === 3 && ex.midi.namen.length === 2 && ex.midi.tempi === '0:120,1920:90');
  toets(`de noten: pad 1 een drumnoot 36 op kanaal 10 (blok 1 stap 1 en 9, blok 2 stap 3), pad 4 melodisch (60 en 67 op kanaal 1) (${ex.midi.noten.join(' | ')})`, ex.midi.noten[0].startsWith('0/36/9 960/36/9 ') && ex.midi.noten[1].includes('/67/0') && ex.midi.noten[1].includes('/60/0') && ex.noten === 5, ex.midi.noten.join(' | '));
  toets('de README in de zip legt uit wat erin zit (de keten, de mix, de lagen, het midi-bestand)', /sequence/.test(ex.readme) && /stems/.test(ex.readme) && /channel 10/.test(ex.readme));

  // ---------- geen verloren werk: herladen, kapotte data, oude data ----------
  console.log('geen verloren werk (ronde 3)');
  await schoon();
  const flush = await cdp.eval(`(() => {
    const g = window.groovebox; g.kiesSlot(2); g.kiesPad(6);
    const p = g.patroon(); p.sporen.forEach((s) => s.fill(0));
    document.querySelector('.stap[data-stap="9"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    const stand = document.getElementById('bewaard').dataset.stand;
    setTimeout(() => location.reload(), 0);   // meteen herladen, binnen de 250 ms van het bewaren
    return stand;
  })()`);
  await wacht(1500);
  await poll0('window.groovebox && window.groovebox.T');
  await wacht(400);
  toets(`een wijziging vlak voor herladen gaat niet verloren (stand voor herladen: ${flush})`, flush === 'wacht' && await cdp.eval('(() => { const g = window.groovebox; return g.bankNu().patronen[2].sporen[6][9] > 0 && g.T.slot === 2; })()'));
  const pg = await cdp.eval(`(() => { const g = window.groovebox; g.kiesSlot(0); const evt = new Event('visibilitychange'); document.dispatchEvent(evt); return 1; })()`);
  await wacht(450);
  // kapotte data: onleesbaar en onbruikbaar blijven bewaard onder .kapot
  const kapot1 = '{"patronen": [ {"naam": "half';
  await cdp.eval(`localStorage.setItem('groovebox-a.bank', ${JSON.stringify(kapot1)}); 1`);
  await naLaden(() => cdp.stuur('Page.reload'));
  const k1 = await cdp.eval(`(() => ({ kapot: localStorage.getItem('groovebox-a.bank.kapot'), naam: window.groovebox.patroon().naam, stappen: document.querySelectorAll('.stap').length, fout: document.getElementById('bewaard').dataset.stand }))()`);
  toets(`onleesbare bewaarde data: de pagina start met het demopatroon (${k1.naam}) en het kapotte stuk blijft bewaard onder .kapot`, k1.kapot === kapot1 && k1.naam === 'lofi' && k1.stappen === 16 && k1.fout === 'demo');
  await wacht(450);
  await cdp.eval(`localStorage.removeItem('groovebox-a.bank.kapot'); localStorage.setItem('groovebox-a.bank', JSON.stringify({ patronen: 5, x: 'y' })); 1`);
  await naLaden(() => cdp.stuur('Page.reload'));
  const k2 = await cdp.eval(`(() => ({ kapot: JSON.parse(localStorage.getItem('groovebox-a.bank.kapot') || 'null'), naam: window.groovebox.patroon().naam }))()`);
  toets('leesbare maar onbruikbare data (geen patronen): ook die blijft bewaard onder .kapot', k2.kapot && k2.kapot.x === 'y' && k2.naam === 'lofi', JSON.stringify(k2));
  // een bank van voor de keten (1.5): patroon D was gekozen, geen keten en geen mixer
  const oud17 = { versie: 2, app: 'drumweb', patronen: Array.from({ length: 8 }, (_, i) => ({ naam: 'p' + i, bpm: 100 + i, swing: 54, tape: 0.2, galm: 0.2, sporen: Array.from({ length: 16 }, () => new Array(16).fill(0)), tonen: Array.from({ length: 16 }, () => new Array(16).fill(0)), pads: Array.from({ length: 16 }, () => ({ vol: 0.8, toon: 0, lengte: 1, filter: 0, klank: null })) })) };
  oud17.patronen[3].sporen[1][4] = 100;
  await wacht(450);
  await cdp.eval(`localStorage.removeItem('groovebox-a.bank.kapot'); localStorage.setItem('groovebox-a.bank', ${JSON.stringify(JSON.stringify(oud17))}); localStorage.setItem('groovebox-a.slot', '3'); localStorage.removeItem('groovebox-a.blok'); 1`);
  await naLaden(() => cdp.stuur('Page.reload'));
  const o17 = await cdp.eval(`(() => { const g = window.groovebox; const b = g.bankNu(); return { slot: g.T.slot, keten: b.keten.blokken.map((x) => x.slot + ':' + x.lengte).join(), naam: g.patroon().naam, bpm: g.patroon().bpm, stap: g.patroon().sporen[1][4], actief: document.querySelector('.slot.aan').textContent.replace(/[^A-H]/g, ''), mixer: b.mixer.mute.every((m) => !m), omhulling: g.patroon().pads[1].decay + ',' + g.patroon().pads[1].attack }; })()`);
  toets(`een bank van voor de keten laadt: patroon D wordt het eerste blok, niets gedempt, de omhulling klinkt als vroeger (${JSON.stringify(o17)})`, o17.slot === 3 && o17.keten === '3:16' && o17.naam === 'p3' && o17.bpm === 103 && o17.stap === 100 && o17.actief === 'D' && o17.mixer && o17.omhulling === '1,0');
  await schoon();

  // ---------- Nederlands: de nieuwe knoppen, de toetsenkaart en volledig scherm breken niet af ----------
  console.log('Nederlands (ronde 3)');
  await cdp.eval(`localStorage.setItem('groovebox-a.taal', JSON.stringify('nl')); 1`);
  await naLaden(() => cdp.stuur('Page.reload'));
  const nlR3 = await cdp.eval(`(() => ({ transport: [...document.querySelectorAll('.transport .toets')].map((b) => b.querySelector('span:not(.ikoon)').textContent).join(','), knoppen: [...document.querySelectorAll('.knop-cel label')].map((l) => l.textContent).join(','), keten: document.querySelector('.keten-titel').textContent + '|' + [...document.querySelectorAll('.keten-knoppen .plat')].map((b) => b.firstChild.textContent).join(',') }))()`);
  toets(`NL: de nieuwe knoppen heten Nederlands (${nlR3.transport} | ${nlR3.keten})`, nlR3.transport === 'speel,opname,wis,toon,fill,metro,leer,vast,tik' && nlR3.knoppen === 'volume,toon,lengte,filter,start,aanzet,verval,uitloop,tempo,swing,tape,galm' && nlR3.keten === 'keten|kopie,weg,lus', JSON.stringify(nlR3));
  for (const [bw, bh] of [[1920, 1080], [1366, 768]]) {
    await cdp.stuur('Emulation.setDeviceMetricsOverride', { width: bw, height: bh, deviceScaleFactor: 1, mobile: false });
    await cdp.eval('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
    const a1 = await cdp.eval(hulpCheck);
    toets(`NL ${bw}x${bh}: geen afgebroken of overlopende tekst`, a1 === '', a1);
    await cdp.eval(`window.groovebox.zetHulp(true); 1`);
    const a2 = await cdp.eval(hulpCheck);
    toets(`NL toetsenkaart op ${bw}x${bh}: geen afgebroken of overlopende tekst`, a2 === '', a2);
    await cdp.schermbeeld(bw, bh, join(uitmap, `a-hulp-nl-${bw}.png`));
    await cdp.eval(`window.groovebox.zetHulp(false); window.groovebox.uitvoer('volscherm'); 1`);
    await cdp.eval('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
    const a3 = await cdp.eval(hulpCheck);
    toets(`NL volledig scherm ${bw}x${bh}: geen afgebroken of overlopende tekst`, a3 === '', a3);
    await cdp.eval(`window.groovebox.uitvoer('volscherm'); 1`);
  }
  await cdp.stuur('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await cdp.eval(`localStorage.removeItem('groovebox-a.taal'); 1`);
  await naLaden(() => cdp.stuur('Page.reload'));

  // ---------- perPad: een uitgang per pad voor een gastheer (de motor zonder bus, tape en galm) ----------
  console.log('perPad: een eigen uitgang per pad (gemeten in de gerenderde wav)');
  const pp = await cdp.eval(`(async () => {
    const { Engine } = await import('./js/audio/engine.js');
    const ctx = new OfflineAudioContext(16, 48000 * 0.4, 48000);
    ctx.destination.channelInterpretation = 'discrete';
    const e = new Engine(ctx, { perPad: true });
    await e.init();
    const merger = ctx.createChannelMerger(16);
    e.uitgangen.forEach((u, i) => u.connect(merger, 0, i));
    merger.connect(ctx.destination);
    const b = ctx.createBuffer(1, 48000 * 0.2, 48000);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / 48000);
    for (let pad = 0; pad < 16; pad++) e.zetKlank(pad, { buffer: b, loop: false, bpm: null });
    e.trigger(2, 1, 0.01);
    const r = await ctx.startRendering();
    const piek = [];
    for (let ch = 0; ch < 16; ch++) { const c = r.getChannelData(ch); let m = 0; for (let i = 0; i < c.length; i++) m = Math.max(m, Math.abs(c[i])); piek.push(m); }
    const oud = new Engine(new OfflineAudioContext(2, 128, 48000));
    return { piek, uitgangen: e.uitgangen.length, oudZonder: oud.uitgangen === null && oud.perPad === false };
  })()`);
  toets(`perPad: zestien uitgangen`, pp.uitgangen === 16);
  toets(`perPad: pad 3 klinkt op uitgangen[2] (piek ${pp.piek[2].toFixed(3)})`, pp.piek[2] > 0.1);
  toets(`perPad: de andere vijftien uitgangen zijn stil (hoogste ${Math.max(...pp.piek.filter((_, i) => i !== 2))})`, pp.piek.every((v, i) => i === 2 || v === 0));
  toets('zonder perPad: geen uitgangen, de oude motor', pp.oudZonder === true);

  // ---------- choke: een nieuwe slag dempt de vorige pas op zijn eigen tijd (3-12) ----------
  console.log('choke en stilte op het juiste moment (gemeten in de gerenderde wav)');
  const ch = await cdp.eval(`(async () => {
    const { Engine } = await import('./js/audio/engine.js');
    const render = async (slagen, stilteOp = null) => {
      const ctx = new OfflineAudioContext(1, 48000 * 1.6, 48000);
      const e = new Engine(ctx); e.master.disconnect(); e.bus.connect(ctx.destination);
      const b = ctx.createBuffer(1, 48000 * 3, 48000); const d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = 0.5 * Math.sin(2 * Math.PI * 220 * i / 48000);
      e.zetKlank(0, { buffer: b, loop: false, bpm: null });
      for (const t of slagen) e.trigger(0, 1, t);           // alles vooraf ingepland, zoals de sequencer met zijn vooruitblik doet
      if (stilteOp !== null) ctx.suspend(stilteOp).then(() => { e.stilte(); ctx.resume(); });
      return (await ctx.startRendering()).getChannelData(0);
    };
    const piek = (r, a, z) => { let m = 0; for (let i = Math.round(a * 48000); i < Math.round(z * 48000); i++) m = Math.max(m, Math.abs(r[i])); return m; };
    const twee = await render([0.05, 1.05]), een = await render([0.05]), tweede = await render([1.05]);
    let voor = 0; for (let i = 0; i < Math.round(1.049 * 48000); i++) voor = Math.max(voor, Math.abs(twee[i] - een[i]));
    let na = 0; for (let i = Math.round(1.07 * 48000); i < twee.length; i++) na = Math.max(na, Math.abs(twee[i] - tweede[i]));
    const st = await render([0.05], 0.5);
    return { vol: piek(een, 0.15, 0.25), bij095: piek(twee, 0.9, 1.0), voor, na,
      stilteVoor: piek(st, 0.45, 0.4999), stilteBegin: piek(st, 0.5, 0.505), stilteNa: piek(st, 0.54, 0.6) };
  })()`);
  toets(`choke: tot de nieuwe slag klinkt de vorige ongewijzigd (verschil met een enkele slag tot 1,049 s: ${ch.voor.toExponential(1)}; op 0,95 s ${ch.bij095.toFixed(3)} van ${ch.vol.toFixed(3)})`, ch.voor === 0 && Math.abs(ch.bij095 - ch.vol) < 0.005);
  toets(`choke: na de nieuwe slag is de vorige weg (verschil met alleen de tweede slag na 1,07 s: ${ch.na.toExponential(1)})`, ch.na < 1e-6);
  toets(`stilte: dempt vanaf nu in 30 ms, zonder sprong (voor ${ch.stilteVoor.toFixed(3)}, eerste 5 ms ${ch.stilteBegin.toFixed(3)}, daarna ${ch.stilteNa.toFixed(4)})`, Math.abs(ch.stilteVoor - ch.vol) < 0.005 && ch.stilteBegin > 0.3 && ch.stilteNa < 1e-4);

  // ---------- de MPD32 op preset 17: vaste aanslag, faders, herhaling, transport (3-12) ----------
  console.log('de MPD32 op preset 17: vaste aanslag, faders, herhaling, transport');
  const mp = await cdp.eval(`(async () => {
    const g = window.groovebox; const uit = {};
    if (typeof g.midi !== 'function') return { geenHook: true };
    const wachtMs = (ms) => new Promise((r) => setTimeout(r, ms));
    g.stop();
    g.kiesBlok(0);
    const p = g.patroon();
    Object.assign(p, { bpm: 120, swing: 50 });
    g.kiesBlok(0);
    g.aanzetten(); await g.klaarNu(); await wachtMs(200);
    const e = g.engineNu(); const orig = e.trigger.bind(e); let log = [];
    e.trigger = (pad, v, tijd, toon) => { log.push({ pad, v, tijd, nu: e.ctx.currentTime }); return orig(pad, v, tijd, toon); };
    // vaste aanslag: standaard aan en bewaard
    const knop = document.getElementById('b-vast');
    uit.vastKnop = !!knop && knop.classList.contains('aan') && knop.dataset.actie === 'vast';
    g.midi([0x90, 36, 20]); g.midi([0x80, 36, 0]); g.midi([0x90, 36, 127]); g.midi([0x80, 36, 0]);
    await wachtMs(60);
    uit.vast = log.filter((l) => l.pad === 0).map((l) => l.v);
    log = [];
    g.uitvoer('vast');
    uit.vastUitBewaard = localStorage.getItem('groovebox-a.vast');
    uit.vastUitKnop = knop && !knop.classList.contains('aan');
    g.midi([0x90, 36, 20]); g.midi([0x80, 36, 0]);
    await wachtMs(60);
    uit.gevoelig = log.filter((l) => l.pad === 0).map((l) => l.v);
    g.uitvoer('vast');
    uit.vastAanBewaard = localStorage.getItem('groovebox-a.vast');
    log = [];
    // een fader: F3 (cc 22) is het volume van pad 3
    g.midi([0xb0, 22, 120]); uit.faderEerste = p.pads[2].vol; // de eerste waarde is alleen de stand van de fader
    g.midi([0xb0, 22, 127]); uit.faderHoog = p.pads[2].vol;
    g.midi([0xb0, 22, 60]); uit.faderMidden = p.pads[2].vol;
    // de Control Bank: F1 op bank B (cc 61) is het volume van pad 9; bank C (cc 92) heeft in Drumweb geen doel
    const voorB = p.pads[8].vol;
    g.midi([0xb0, 61, 40]); uit.bankBEerste = p.pads[8].vol === voorB;
    g.midi([0xb0, 61, 100]); uit.bankB = p.pads[8].vol;
    g.midi([0xb0, 74, 30]); g.midi([0xb0, 74, 90]); uit.bankB16 = p.pads[15].vol;
    const voorC = JSON.stringify(p.pads.map((x) => x.vol));
    try { g.midi([0xb0, 92, 40]); g.midi([0xb0, 92, 100]); g.midi([0xb0, 105, 10]); g.midi([0xb0, 105, 80]); uit.bankC = JSON.stringify(p.pads.map((x) => x.vol)) === voorC; } catch (err) { uit.bankC = String(err); }
    // K1 op bank B (cc 52) en bank C (cc 83) doen hetzelfde als K1 op bank A: het volume van de gekozen pad
    const gekozen = g.T.pad;
    g.midi([0xb0, 52, 20]); g.midi([0xb0, 52, 70]); uit.kB = p.pads[gekozen].vol;
    g.midi([0xb0, 83, 20]); g.midi([0xb0, 83, 110]); uit.kC = p.pads[gekozen].vol;
    // een losse 1 en 0 op cc 60 (K8 op bank B) verschuift niets
    const voorLos = JSON.stringify(p.pads[gekozen]);
    g.midi([0xb0, 60, 1]); g.midi([0xb0, 60, 0]); g.midi([0xb0, 90, 1]);
    uit.losNiets = JSON.stringify(p.pads[gekozen]) === voorLos;
    // de herhaling: S5 (cc 35) is 1/16; pad 1 vasthouden op 120 bpm, klok stil
    g.midi([0xb0, 35, 127]);
    uit.herhaalVerdeling = g.herhaling.verdeling;
    g.midi([0x90, 36, 90]);
    await wachtMs(640);
    g.midi([0x80, 36, 0]);
    await wachtMs(300);
    const h = log.filter((l) => l.pad === 0);
    uit.herhaal = h.map((l) => l.tijd);
    uit.herhaalVel = h.map((l) => l.v);
    uit.naLos = log.filter((l) => l.pad === 0 && l.nu > h[h.length - 1].nu + 0.2).length;
    uit.timerNaLos = g.herhaalTimer() === null;
    // tweede druk op S5: de herhaling is uit
    g.midi([0xb0, 35, 0]);
    uit.herhaalUit = g.herhaling.verdeling === null;
    // opnemen met de herhaling: 1/8 (S3, cc 30) op pad 2, de klok loopt en REC staat aan
    p.sporen[1].fill(0);
    g.midi([0xb0, 30, 127]);
    g.speel(); await wachtMs(150);
    g.T.rec = true; g.T.opnameVanaf = 0;
    g.midi([0x90, 37, 100]);
    await wachtMs(1100);
    g.midi([0x80, 37, 0]);
    g.T.rec = false;
    uit.opname = p.sporen[1].map((v, i) => (v > 0 ? i : -1)).filter((i) => i >= 0);
    g.midi([0xb0, 30, 0]);
    // transport: Play speelt (twee keer is nog steeds spelen), Stop stopt, spoelen doet niets
    g.midi([0xfc]); uit.naStop = g.T.speelt;
    g.midi([0xfa]); await wachtMs(80); uit.naPlay = g.T.speelt;
    g.midi([0xfa]); await wachtMs(40); uit.naPlay2 = g.T.speelt;
    g.midi([0xf2, 4, 0]); uit.naSpoel = g.T.speelt;
    g.midi([0xfc]); uit.naStop2 = g.T.speelt;
    e.trigger = orig;
    p.sporen[1].fill(0);
    return uit;
  })()`);
  toets('de MPD32-toetsen kunnen bij Drumweb (window.groovebox.midi)', !mp.geenHook);
  if (!mp.geenHook) {
    toets(`vaste aanslag staat standaard aan, met een knop (${mp.vastKnop})`, mp.vastKnop === true);
    toets(`vaste aanslag: velocity 20 op een pad geeft hetzelfde niveau als velocity 127 (${mp.vast.join(', ')})`, mp.vast.length === 2 && mp.vast[0] === mp.vast[1] && mp.vast[0] === 1);
    toets(`vaste aanslag uit: de velocity telt weer, en dat wordt bewaard (${mp.gevoelig.join(', ')}; ${mp.vastUitBewaard})`, mp.gevoelig.length === 1 && Math.abs(mp.gevoelig[0] - 20 / 127) < 1e-6 && mp.vastUitBewaard === 'false' && mp.vastUitKnop === true);
    toets('vaste aanslag weer aan wordt bewaard', mp.vastAanBewaard === 'true');
    toets(`F3 is het volume van pad 3 (${mp.faderHoog}, ${mp.faderMidden.toFixed(3)})`, mp.faderHoog === 1 && Math.abs(mp.faderMidden - 60 / 127) < 1e-6);
    toets(`bank B: F1 (cc 61) is het volume van pad 9, F8 (cc 74) van pad 16 (${mp.bankB?.toFixed(3)}, ${mp.bankB16?.toFixed(3)})`, mp.bankBEerste === true && Math.abs(mp.bankB - 100 / 127) < 1e-6 && Math.abs(mp.bankB16 - 90 / 127) < 1e-6);
    toets(`bank C: de faders veranderen in Drumweb niets en breken niets (${mp.bankC})`, mp.bankC === true);
    toets(`K1 op bank B en C is het volume van de gekozen pad, net als op bank A (${mp.kB?.toFixed(3)}, ${mp.kC?.toFixed(3)})`, Math.abs(mp.kB - 70 / 127) < 1e-6 && Math.abs(mp.kC - 110 / 127) < 1e-6);
    toets('een losse 1 en 0 op cc 60 en 1 op cc 90 verschuift niets aan de gekozen pad', mp.losNiets === true);
    const iv = mp.herhaal.slice(1).map((x, i) => x - mp.herhaal[i]).slice(1);
    toets(`herhaling 1/16 op 120 bpm: de pad herhaalt elke 125 ms zolang hij vast is (${mp.herhaal.length} slagen, ${iv.map((x) => (x * 1000).toFixed(1)).join(' ')})`, mp.herhaalVerdeling === 4 && mp.herhaal.length >= 5 && mp.herhaal.length <= 7 && iv.every((x) => Math.abs(x - 0.125) < 1e-6));
    toets(`herhaling volgt de vaste aanslag (${[...new Set(mp.herhaalVel)].join()})`, mp.herhaalVel.every((v) => v === 1));
    toets(`loslaten: geen herhaling meer en de timer is weg (${mp.naLos})`, mp.naLos === 0 && mp.timerNaLos === true);
    toets('de tweede druk op dezelfde schakelaar zet de herhaling uit', mp.herhaalUit === true);
    const rep = mp.opname.slice(1); // de eerste is de aanslag zelf (op de dichtste stap); de herhaling volgt het raster van de klok
    toets(`opnemen: de herhaling schrijft in de stappen zoals een slag, op het raster van 1/8 (pad 2 op stap ${mp.opname.join(', ')})`, rep.length >= 3 && rep.every((s) => s % 2 === 0) && rep.every((s, i) => i === 0 || s - rep[i - 1] === 2));
    toets(`transport: Play speelt, nog eens Play blijft spelen, spoelen doet niets, Stop stopt (${[mp.naStop, mp.naPlay, mp.naPlay2, mp.naSpoel, mp.naStop2].join()})`, mp.naStop === false && mp.naPlay === true && mp.naPlay2 === true && mp.naSpoel === true && mp.naStop2 === false);
  }

  // de eindstand van de aanroepers
  toets('geen fouten in de console na alle ronde 3 toetsen', console_.filter((r) => r.startsWith('exception') || r.startsWith('error')).length === 0, console_.join(' | '));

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
