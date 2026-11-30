// Alle schermteksten van de groovebox staan in dit bestand, op een plek.
// Een vertaling is een tweede tabel met dezelfde sleutels; de taal staat nu op Nederlands.
// Gebruik: t('sleutel') of t('sleutel', { naam: 'waarde' }) voor {naam} in de tekst.
// Statische teksten in index.html hangen aan data-t (tekst), data-t-title (hint) en data-t-aria.

export const TEKSTEN = {
  nl: {
    // pagina
    'pagina.titel': 'Groovebox A',
    'pagina.beschrijving': 'Een groovebox in de browser: zestien pads, een stapsequencer en je eigen klanken.',
    'pagina.apparaat': 'Groovebox',
    'merk.naam': 'GROOVEBOX',
    'merk.variant': 'A',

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
  },
};

let taal = 'nl';
export function kiesTaal(code) { if (TEKSTEN[code]) taal = code; return taal; }
export function huidigeTaal() { return taal; }

export function t(sleutel, params) {
  const tabel = TEKSTEN[taal] || TEKSTEN.nl;
  let s = tabel[sleutel];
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
}
