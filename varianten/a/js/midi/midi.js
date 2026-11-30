// Web MIDI: alle ingangen luisteren, berichten parsen en doorgeven.
import { parseBericht } from './learn.js';
import { t } from '../teksten.js';

export async function verbindMidi({ opBericht, opStatus }) {
  if (!navigator.requestMIDIAccess) {
    opStatus({ status: 'geen', tekst: t('midi.geenWeb') });
    return null;
  }
  let access;
  try {
    access = await navigator.requestMIDIAccess({ sysex: false });
  } catch (e) {
    opStatus({ status: 'geen', tekst: t('midi.geweigerd') });
    return null;
  }
  const koppel = () => {
    const namen = [];
    for (const inp of access.inputs.values()) {
      inp.onmidimessage = (ev) => {
        const msg = parseBericht(ev.data);
        if (msg) opBericht(msg, inp);
      };
      namen.push(inp.name || t('midi.label'));
    }
    if (namen.length === 0) opStatus({ status: 'wacht', tekst: t('midi.geenApparaat') });
    else opStatus({ status: 'aan', tekst: namen.length === 1 ? namen[0] : t('midi.ingangen', { n: namen.length }), namen });
  };
  access.onstatechange = koppel;
  koppel();
  return access;
}
