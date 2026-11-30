// Alle schermteksten van Drumweb staan in dit bestand, op een plek.
// Een taal is een tabel met dezelfde sleutels als nl (de toets in test/toets.mjs meldt rood als er een ontbreekt).
// De standaard is Engels; Nederlands is een keuze met de taalknop (bewaard in localStorage, sleutel groovebox-a.taal).
// Een sleutel die in de gekozen taal ontbreekt valt terug op nl.
// Gebruik: t('sleutel') of t('sleutel', { naam: 'waarde' }) voor {naam} in de tekst.
// Statische teksten in index.html hangen aan data-t (tekst), data-t-title (hint) en data-t-aria.

export const TALEN = ['en', 'nl'];
export const STANDAARD_TAAL = 'en';

export const TEKSTEN = {
  nl: {
    // pagina
    'pagina.titel': 'Drumweb',
    'pagina.beschrijving': 'Een drumpad en stapsequencer in de browser: zestien pads, acht patronen en je eigen klanken.',
    'pagina.apparaat': 'Drumweb',
    'merk.naam': 'DRUMWEB',
    'taal.aria': 'Taal',
    'taal.en': 'English',
    'taal.nl': 'Nederlands',

    // kop: kit en midi
    'kop.kit.label': 'Kit',
    'kop.kit.aria': 'Kit kiezen',
    'kit.kit': 'Kit 1',
    'kit.kit2': 'Kit 2',
    'kit.laden': 'klanken laden',
    'kit.geen': 'synth (geen kit)',
    'kit.klaar': '{naam}  {n} klanken',
    'kit.deel': '{naam}  {n}/{totaal}',
    'midi.label': 'midi',
    'midi.geenWeb': 'geen web midi',
    'midi.geweigerd': 'midi geweigerd',
    'midi.geenApparaat': 'geen midi-apparaat',
    'midi.ingangen': '{n} midi-ingangen',

    // scherm
    'scherm.pad': 'pad',
    'scherm.bpm': 'bpm',
    'scherm.swing': 'swing',
    'scherm.begin': 'tik op het apparaat om aan te zetten',
    'scherm.klaar': 'klaar',
    'scherm.klaarZonderWorklet': 'klaar (zonder worklet)',
    'klank.vorige.titel': 'Vorige klank voor deze pad (toets ,)',
    'klank.volgende.titel': 'Volgende klank voor deze pad (toets .)',
    'bron.synth': 'synth',
    'bron.kit': 'kit',
    'bron.eigen': 'eigen',

    // knoppen
    'knop.vol': 'volume',
    'knop.toon': 'toon',
    'knop.lengte': 'lengte',
    'knop.filter': 'filter',
    'knop.tempo': 'tempo',
    'knop.swing': 'swing',
    'knop.tape': 'tape',
    'knop.galm': 'galm',
    'knop.play': 'speel',
    'knop.rec': 'opname',
    'waarde.vol': 'vol',
    'waarde.open': 'open',
    'waarde.laag': 'laag {hz}',
    'waarde.hoog': 'hoog {hz}',
    'waarde.st': '{v} st',
    'waarde.bpm': '{v} bpm',
    'waarde.procent': '{v} %',
    'waarde.ms': '{v} ms',
    'waarde.s': '{v} s',
    'waarde.hz': '{v} Hz',
    'waarde.khz': '{v} kHz',
    'param.knop': '{knop}  {waarde}',

    // transport
    'transport.speel': 'speel',
    'transport.speel.titel': 'Spelen of stoppen (spatie)',
    'transport.opname': 'opname',
    'transport.opname.titel': 'Opname tijdens het spelen: de pads die je dan slaat komen in het patroon (toets enter)',
    'transport.wis': 'wis',
    'transport.wis.titel': 'Wis het spoor van deze pad (shift: het hele patroon)',
    'transport.leer': 'leer',
    'transport.leer.titel': 'MIDI leren: klik een knop, draai aan je hardware (shift: terug naar het profiel)',
    'transport.tik': 'tik',
    'transport.tik.titel': 'Tik het tempo',

    // patronen en bestanden
    'slots.aria': 'Patronen',
    'slot.titel': 'Patroon kiezen (shift: dit patroon hierheen kopieren, dubbelklik: naam)',
    'slot.naamvraag': 'Naam van dit patroon',
    'slot.leeg': 'leeg',
    'bestand.jsonUit': 'json uit',
    'bestand.jsonUit.titel': 'Alle acht patronen als JSON',
    'bestand.jsonIn': 'json in',
    'bestand.jsonIn.titel': 'Patronen uit een JSON-bestand laden',
    'bestand.wav': 'wav',
    'bestand.wav.titel': 'Dit patroon als naadloze loop in wav (shift: vier maten met staart)',
    'bestand.rendert': 'rendert',
    'bestand.jsonUitGedaan': 'acht patronen als json',
    'bestand.jsonInGedaan': 'json geladen: {naam}',
    'bestand.jsonInMislukt': 'json niet geladen: {fout}',
    'bestand.geenBank': 'geen bank: verwacht een object met "patronen"',
    'bestand.wavLoop': 'wav: naadloze loop van een maat',
    'bestand.wavVier': 'wav: vier maten met staart',
    'bestand.wavMislukt': 'wav mislukt: {fout}',

    // pads en stappen
    'pads.aria': 'Pads',
    'pad.aria': 'Pad {n}',
    'stappen.aria': 'Stappen',
    'stap.aria': 'Stap {n}',
    'stappen.titel': 'Stappen: pad {pad}, {klank}',
    'param.klank': 'pad {pad}  {klank}',
    'param.stapSnelheid': 'stap {stap}  snelheid {v}',
    'param.stapUit': 'stap {stap}  uit',

    // eigen klanken
    'eigen.knop': 'eigen klank',
    'eigen.knop.titel': 'Kies een wav, mp3, ogg of flac voor de gekozen pad. Je kunt een bestand ook op een pad slepen. De klank blijft alleen in deze browser.',
    'eigen.kit': 'kitklank',
    'eigen.kit.titel': 'Zet de gekozen pad terug naar de klank van de kit (shift: haal de eigen klank ook uit deze browser)',
    'eigen.gezet': 'pad {pad}: eigen klank {naam} (patroon {slot})',
    'eigen.terug': 'pad {pad}: terug naar de kitklank {naam}',
    'eigen.alKit': 'pad {pad} heeft al de kitklank',
    'eigen.weg': 'eigen klank {naam} weggehaald',
    'eigen.type': 'Dit bestand past niet: kies een wav, mp3, ogg of flac',
    'eigen.leeg': 'Dit bestand is leeg',
    'eigen.groot': 'Dit bestand is te groot (hooguit {max} MB)',
    'eigen.kapot': 'Dit bestand kon niet gelezen worden, het lijkt kapot',
    'eigen.lang': 'Deze klank is te lang (hooguit {max} seconden)',
    'eigen.vol': 'De ruimte voor eigen klanken is vol: haal er een weg met shift op KITKLANK',
    'eigen.nietBewaard': 'pad {pad}: eigen klank {naam}, maar deze browser bewaart hem niet (alleen tot je herlaadt)',
    'eigen.sleepOpPad': 'laat het bestand los op een pad',
    'eigen.meerdere': '{melding}  (alleen het eerste bestand)',
    'bestand.jsonUitEigen': 'acht patronen als json (eigen klanken zitten niet in de json)',

    // toonmodus
    'transport.toon': 'toonmodus',
    'transport.toon.titel': 'Toonmodus: de zestien pads spelen de klank van de gekozen pad op zestien toonhoogtes, pad 1 is de grondtoon (toets T)',
    'toon.aan': 'toonmodus aan: pad {pad} {klank} op zestien toonhoogtes',
    'toon.uit': 'toonmodus uit',
    'toon.grond': 'grondtoon',
    'stappen.titelToon': 'Stappen: pad {pad}, {klank} (toonmodus)',
    'tonen.aria': 'Toonhoogte per stap',
    'toon.cel.aria': 'Toonhoogte van stap {n}',
    'toon.cel.titel': 'Toonhoogte van deze stap in halve tonen: scrollen of klikken hoger, shift-klik of rechtsklik lager, dubbelklik terug naar de grondtoon',
    'param.stapToon': 'stap {stap}  toon {toon}',

    // opname, bewaren, wissen
    'opname.uit': 'Opname uit: zet OPNAME aan en sla pads tijdens het spelen',
    'opname.wacht': 'Opname aan: druk SPEEL, dan komen de pads die je slaat in het patroon',
    'opname.loopt': 'Opname loopt: je slagen komen op de dichtstbijzijnde stap',
    'opname.paramAan': 'opname aan: speel pads tijdens het lopen',
    'opname.paramUit': 'opname uit',
    'bewaard.demo': 'Demopatroon: wijzig iets en het wordt vanzelf bewaard',
    'bewaard.ja': 'Bewaard in deze browser',
    'bewaard.wacht': 'Bewaren',
    'bewaard.mislukt': 'Niet bewaard: de browser geeft geen opslag',
    'wis.patroon': 'patroon {slot} gewist',
    'wis.spoor': 'spoor van pad {pad} gewist',
    'tik.nog': 'tik nog een keer',

    // midi leren
    'leer.klik': 'leer: klik een knop of pad, beweeg dan je hardware',
    'leer.uit': 'leer uit',
    'leer.wapen': 'leer: beweeg je hardware voor {control}',
    'leer.geleerd': 'geleerd: {control} = {sleutel}',
    'leer.profiel': 'midi: terug naar het profiel mpd32',
    'leer.controlPad': 'pad {n}',
    'leer.noot': 'noot {n} (kanaal {kanaal})',
    'leer.cc': 'cc {n} (kanaal {kanaal})',

    // patronen kiezen
    'slot.gekopieerd': 'patroon {van} gekopieerd naar {naar}',
    'slot.gekozen': 'patroon {slot}  {naam}',

    // namen van de ingebouwde klanken en de soorten klank
    'synth.0': 'kick',
    'synth.1': 'kick lang',
    'synth.2': 'snare',
    'synth.3': 'rim',
    'synth.4': 'hat',
    'synth.5': 'hat open',
    'synth.6': 'clap',
    'synth.7': 'perc',
    'synth.8': 'tom',
    'synth.9': 'shaker',
    'synth.10': 'bas',
    'synth.11': 'sub',
    'synth.12': 'pad',
    'synth.13': 'textuur',
    'synth.14': 'zap',
    'synth.15': 'zwel',
    'soort.kick': 'kick',
    'soort.snare': 'snare',
    'soort.hat': 'hat',
    'soort.clap': 'clap',
    'soort.perc': 'perc',
    'soort.bas': 'bas',
    'soort.pad': 'pad',
    'soort.textuur': 'textuur',
    'soort.fx': 'fx',
    'soort.loop': 'loop',
  },

  en: {
    // page
    'pagina.titel': 'Drumweb',
    'pagina.beschrijving': 'A drum pad and step sequencer in your browser: sixteen pads, eight patterns and your own samples.',
    'pagina.apparaat': 'Drumweb',
    'merk.naam': 'DRUMWEB',
    'taal.aria': 'Language',
    'taal.en': 'English',
    'taal.nl': 'Nederlands',

    // header: kit and midi
    'kop.kit.label': 'Kit',
    'kop.kit.aria': 'Choose a kit',
    'kit.kit': 'Kit 1',
    'kit.kit2': 'Kit 2',
    'kit.laden': 'loading sounds',
    'kit.geen': 'synth (no kit)',
    'kit.klaar': '{naam}  {n} sounds',
    'kit.deel': '{naam}  {n}/{totaal}',
    'midi.label': 'midi',
    'midi.geenWeb': 'no web midi',
    'midi.geweigerd': 'midi refused',
    'midi.geenApparaat': 'no midi device',
    'midi.ingangen': '{n} midi inputs',

    // screen
    'scherm.pad': 'pad',
    'scherm.bpm': 'bpm',
    'scherm.swing': 'swing',
    'scherm.begin': 'tap the device to turn it on',
    'scherm.klaar': 'ready',
    'scherm.klaarZonderWorklet': 'ready (no worklet)',
    'klank.vorige.titel': 'Previous sound for this pad (key ,)',
    'klank.volgende.titel': 'Next sound for this pad (key .)',
    'bron.synth': 'synth',
    'bron.kit': 'kit',
    'bron.eigen': 'own',

    // knobs
    'knop.vol': 'volume',
    'knop.toon': 'pitch',
    'knop.lengte': 'length',
    'knop.filter': 'filter',
    'knop.tempo': 'tempo',
    'knop.swing': 'swing',
    'knop.tape': 'tape',
    'knop.galm': 'reverb',
    'knop.play': 'play',
    'knop.rec': 'rec',
    'waarde.vol': 'full',
    'waarde.open': 'open',
    'waarde.laag': 'low {hz}',
    'waarde.hoog': 'high {hz}',
    'waarde.st': '{v} st',
    'waarde.bpm': '{v} bpm',
    'waarde.procent': '{v} %',
    'waarde.ms': '{v} ms',
    'waarde.s': '{v} s',
    'waarde.hz': '{v} Hz',
    'waarde.khz': '{v} kHz',
    'param.knop': '{knop}  {waarde}',

    // transport
    'transport.speel': 'play',
    'transport.speel.titel': 'Play or stop (space)',
    'transport.opname': 'rec',
    'transport.opname.titel': 'Record while playing: the pads you hit go into the pattern (key enter)',
    'transport.wis': 'clear',
    'transport.wis.titel': 'Clear the track of this pad (shift: the whole pattern)',
    'transport.leer': 'learn',
    'transport.leer.titel': 'MIDI learn: click a knob, then move your hardware (shift: back to the profile)',
    'transport.tik': 'tap',
    'transport.tik.titel': 'Tap the tempo',

    // patterns and files
    'slots.aria': 'Patterns',
    'slot.titel': 'Choose a pattern (shift: copy this pattern here, double click: rename)',
    'slot.naamvraag': 'Name of this pattern',
    'slot.leeg': 'empty',
    'bestand.jsonUit': 'json out',
    'bestand.jsonUit.titel': 'All eight patterns as JSON',
    'bestand.jsonIn': 'json in',
    'bestand.jsonIn.titel': 'Load patterns from a JSON file',
    'bestand.wav': 'wav',
    'bestand.wav.titel': 'This pattern as a seamless wav loop (shift: four bars with a tail)',
    'bestand.rendert': 'rendering',
    'bestand.jsonUitGedaan': 'eight patterns as json',
    'bestand.jsonInGedaan': 'json loaded: {naam}',
    'bestand.jsonInMislukt': 'json not loaded: {fout}',
    'bestand.geenBank': 'not a bank: expected an object with "patronen"',
    'bestand.wavLoop': 'wav: seamless loop of one bar',
    'bestand.wavVier': 'wav: four bars with a tail',
    'bestand.wavMislukt': 'wav failed: {fout}',

    // pads and steps
    'pads.aria': 'Pads',
    'pad.aria': 'Pad {n}',
    'stappen.aria': 'Steps',
    'stap.aria': 'Step {n}',
    'stappen.titel': 'Steps: pad {pad}, {klank}',
    'param.klank': 'pad {pad}  {klank}',
    'param.stapSnelheid': 'step {stap}  velocity {v}',
    'param.stapUit': 'step {stap}  off',

    // own sounds
    'eigen.knop': 'own sample',
    'eigen.knop.titel': 'Choose a wav, mp3, ogg or flac for the selected pad. You can also drop a file on a pad. The sample stays in this browser only.',
    'eigen.kit': 'kit sound',
    'eigen.kit.titel': 'Put the selected pad back to the kit sound (shift: also remove the own sample from this browser)',
    'eigen.gezet': 'pad {pad}: own sample {naam} (pattern {slot})',
    'eigen.terug': 'pad {pad}: back to the kit sound {naam}',
    'eigen.alKit': 'pad {pad} already has the kit sound',
    'eigen.weg': 'own sample {naam} removed',
    'eigen.type': 'This file does not fit: choose a wav, mp3, ogg or flac',
    'eigen.leeg': 'This file is empty',
    'eigen.groot': 'This file is too big (at most {max} MB)',
    'eigen.kapot': 'This file could not be read, it looks broken',
    'eigen.lang': 'This sample is too long (at most {max} seconds)',
    'eigen.vol': 'The room for own samples is full: remove one with shift on KIT SOUND',
    'eigen.nietBewaard': 'pad {pad}: own sample {naam}, but this browser does not keep it (only until you reload)',
    'eigen.sleepOpPad': 'drop the file on a pad',
    'eigen.meerdere': '{melding}  (first file only)',
    'bestand.jsonUitEigen': 'eight patterns as json (own samples are not in the json)',

    // pitch mode
    'transport.toon': 'pitch mode',
    'transport.toon.titel': 'Pitch mode: the sixteen pads play the sound of the selected pad on sixteen pitches, pad 1 is the root note (key T)',
    'toon.aan': 'pitch mode on: pad {pad} {klank} on sixteen pitches',
    'toon.uit': 'pitch mode off',
    'toon.grond': 'root',
    'stappen.titelToon': 'Steps: pad {pad}, {klank} (pitch mode)',
    'tonen.aria': 'Pitch per step',
    'toon.cel.aria': 'Pitch of step {n}',
    'toon.cel.titel': 'Pitch of this step in semitones: scroll or click for higher, shift-click or right click for lower, double click for the root note',
    'param.stapToon': 'step {stap}  pitch {toon}',

    // recording, saving, clearing
    'opname.uit': 'Rec is off: turn REC on and hit pads while it plays',
    'opname.wacht': 'Rec is on: press PLAY, then the pads you hit go into the pattern',
    'opname.loopt': 'Recording: your hits land on the nearest step',
    'opname.paramAan': 'rec on: play pads while it runs',
    'opname.paramUit': 'rec off',
    'bewaard.demo': 'Demo pattern: change something and it is saved automatically',
    'bewaard.ja': 'Saved in this browser',
    'bewaard.wacht': 'Saving',
    'bewaard.mislukt': 'Not saved: the browser gives no storage',
    'wis.patroon': 'pattern {slot} cleared',
    'wis.spoor': 'track of pad {pad} cleared',
    'tik.nog': 'tap once more',

    // midi learn
    'leer.klik': 'learn: click a knob or pad, then move your hardware',
    'leer.uit': 'learn off',
    'leer.wapen': 'learn: move your hardware for {control}',
    'leer.geleerd': 'learned: {control} = {sleutel}',
    'leer.profiel': 'midi: back to the mpd32 profile',
    'leer.controlPad': 'pad {n}',
    'leer.noot': 'note {n} (channel {kanaal})',
    'leer.cc': 'cc {n} (channel {kanaal})',

    // choosing patterns
    'slot.gekopieerd': 'pattern {van} copied to {naar}',
    'slot.gekozen': 'pattern {slot}  {naam}',

    // names of the built-in sounds and kinds of sound
    'synth.0': 'kick',
    'synth.1': 'long kick',
    'synth.2': 'snare',
    'synth.3': 'rim',
    'synth.4': 'hat',
    'synth.5': 'open hat',
    'synth.6': 'clap',
    'synth.7': 'perc',
    'synth.8': 'tom',
    'synth.9': 'shaker',
    'synth.10': 'bass',
    'synth.11': 'sub',
    'synth.12': 'pad',
    'synth.13': 'texture',
    'synth.14': 'zap',
    'synth.15': 'riser',
    'soort.kick': 'kick',
    'soort.snare': 'snare',
    'soort.hat': 'hat',
    'soort.clap': 'clap',
    'soort.perc': 'perc',
    'soort.bas': 'bass',
    'soort.pad': 'pad',
    'soort.textuur': 'texture',
    'soort.fx': 'fx',
    'soort.loop': 'loop',
  },
};

let taal = STANDAARD_TAAL;
export function kiesTaal(code) { if (TEKSTEN[code]) taal = code; return taal; }
export function huidigeTaal() { return taal; }
export function heeftTekst(sleutel) { return sleutel in (TEKSTEN[taal] || {}) || sleutel in TEKSTEN.nl; }

export function t(sleutel, params) {
  // een sleutel die in de gekozen taal ontbreekt valt terug op nl
  let s = (TEKSTEN[taal] || TEKSTEN.nl)[sleutel];
  if (s === undefined) s = TEKSTEN.nl[sleutel];
  if (s === undefined) {
    if (typeof console !== 'undefined') console.warn(`tekst ontbreekt: ${sleutel}`);
    return sleutel;
  }
  if (params) for (const [k, v] of Object.entries(params)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

// Zet de teksten van de statische pagina (data-t, data-t-title, data-t-aria) en de documentkop.
export function pasPaginaToe(doc = document) {
  doc.documentElement.lang = taal;
  doc.title = t('pagina.titel');
  const meta = doc.querySelector('meta[name="description"]');
  if (meta) meta.setAttribute('content', t('pagina.beschrijving'));
  for (const el of doc.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  for (const el of doc.querySelectorAll('[data-t-title]')) el.title = t(el.dataset.tTitle);
  for (const el of doc.querySelectorAll('[data-t-aria]')) el.setAttribute('aria-label', t(el.dataset.tAria));
  for (const el of doc.querySelectorAll('[data-taal]')) {
    el.setAttribute('aria-pressed', String(el.dataset.taal === taal));
    el.title = t(`taal.${el.dataset.taal}`);
  }
}
