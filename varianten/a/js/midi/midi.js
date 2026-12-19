// Web MIDI: alle ingangen luisteren, berichten parsen en doorgeven.
// In- en uitprikken (3-12): een ingang die weggaat, gaat los (geen handler meer); komt hij terug, dan hangt hij weer aan, zonder
// herladen. Een handler wordt alleen gezet waar hij nog niet staat: het zetten opent de poort en dat geeft zelf weer een statechange,
// dus steeds opnieuw zetten bij elke gebeurtenis kan een kettingreactie geven.
import { parseBericht } from './learn.js';
import { t } from '../teksten.js';

// access: voor de toets een nagemaakte MIDIAccess; anders vraagt de browser er een.
// opRuw: krijgt elk bericht als bytes, ook wat parseBericht niet kent (de MIDI-monitor van de kamer).
export async function verbindMidi({ opBericht = null, opStatus, opRuw = null, access = null }) {
  if (!access) {
    if (typeof navigator === 'undefined' || !navigator.requestMIDIAccess) {
      opStatus({ status: 'geen', tekst: t('midi.geenWeb') });
      return null;
    }
    try {
      access = await navigator.requestMIDIAccess({ sysex: false });
    } catch (e) {
      opStatus({ status: 'geen', tekst: t('midi.geweigerd') });
      return null;
    }
  }
  const handlers = new Map(); // poort-id -> onze handler
  const handlerVoor = (inp) => {
    if (!handlers.has(inp.id)) {
      handlers.set(inp.id, (ev) => {
        if (opRuw) opRuw(ev.data, inp);
        if (!opBericht) return;
        const msg = parseBericht(ev.data);
        if (msg) opBericht(msg, inp);
      });
    }
    return handlers.get(inp.id);
  };
  let vorigeStatus = '';
  const meld = () => {
    const namen = [];
    for (const inp of access.inputs.values()) if (inp.state !== 'disconnected') namen.push(inp.name || t('midi.label'));
    const s = namen.length === 0
      ? { status: 'wacht', tekst: t('midi.geenApparaat') }
      : { status: 'aan', tekst: namen.length === 1 ? namen[0] : t('midi.ingangen', { n: namen.length }), namen };
    const sleutel = `${s.status}:${s.tekst}`;
    if (sleutel !== vorigeStatus) { vorigeStatus = sleutel; opStatus(s); }
  };
  const koppel = (inp) => {
    if (inp.type && inp.type !== 'input') return;
    if (inp.state === 'disconnected') {
      if (inp.onmidimessage) inp.onmidimessage = null; // los: geen handler op een poort die er niet is
      return;
    }
    const h = handlerVoor(inp);
    if (inp.onmidimessage !== h) inp.onmidimessage = h; // alleen zetten als hij er nog niet staat
  };
  let bezig = false;
  access.onstatechange = (ev) => {
    if (bezig) return; // een statechange die ontstaat door het koppelen zelf: de stand is al goed
    bezig = true;
    try {
      if (ev?.port) koppel(ev.port);
      for (const inp of access.inputs.values()) koppel(inp);
      meld();
    } finally { bezig = false; }
  };
  bezig = true;
  try { for (const inp of access.inputs.values()) koppel(inp); } finally { bezig = false; }
  meld();
  return access;
}
