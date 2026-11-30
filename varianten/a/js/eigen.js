// Eigen klanken: een bestand van de gebruiker (wav, mp3, ogg of flac) op een pad.
// Alles blijft lokaal: gelezen met de File API, bewaard in IndexedDB van deze browser, nooit geupload.

export const MAX_BYTES = 8 * 1024 * 1024;       // een bestand
export const MAX_SECONDEN = 30;                  // een klank, gedecodeerd
export const MAX_TOTAAL = 96 * 1024 * 1024;     // alle eigen klanken samen
export const TOEGESTAAN = ['wav', 'mp3', 'ogg', 'flac'];
const MIMES = ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave', 'audio/mpeg', 'audio/mp3', 'audio/ogg', 'application/ogg', 'audio/flac', 'audio/x-flac'];

// De naam van de database is die van voor Drumweb: wie al eigen klanken heeft, houdt ze. Niet hernoemen.
const DB_NAAM = 'groovebox-a';
const STORE = 'eigen';

export function bestandsExtensie(naam) {
  const m = /\.([a-z0-9]+)$/i.exec(String(naam || ''));
  return m ? m[1].toLowerCase() : '';
}

// Een bestand telt als geluid als de extensie of het type bij een toegestaan formaat hoort.
export function isGeluidsbestand(bestand) {
  return TOEGESTAAN.includes(bestandsExtensie(bestand && bestand.name)) || MIMES.includes(String((bestand && bestand.type) || '').toLowerCase());
}

// De naam op de pad: bestandsnaam zonder extensie, kort.
export function klankNaam(bestandsnaam) {
  const kaal = String(bestandsnaam || '').replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ').trim();
  return (kaal || 'klank').slice(0, 24);
}

// Een korte vingerafdruk van de inhoud: dezelfde klank twee keer laden geeft dezelfde id.
export async function inhoudsId(bytes) {
  try {
    const d = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(d).slice(0, 6)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch (e) {
    const u = new Uint8Array(bytes);
    let h = 0x811c9dc5;
    for (let i = 0; i < u.length; i++) { h ^= u[i]; h = Math.imul(h, 16777619) >>> 0; }
    return h.toString(16).padStart(8, '0') + u.length.toString(16).padStart(4, '0').slice(-4);
  }
}

// ---------- IndexedDB ----------
function openDb() {
  return new Promise((ok, nee) => {
    if (typeof indexedDB === 'undefined') { nee(new Error('geen indexedDB')); return; }
    const r = indexedDB.open(DB_NAAM, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(STORE, { keyPath: 'id' }); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => nee(r.error);
    r.onblocked = () => nee(new Error('geblokkeerd'));
  });
}

function transactie(db, modus, werk) {
  return new Promise((ok, nee) => {
    const tx = db.transaction(STORE, modus);
    const rq = werk(tx.objectStore(STORE));
    tx.oncomplete = () => ok(rq ? rq.result : undefined);
    tx.onerror = () => nee(tx.error);
    tx.onabort = () => nee(tx.error);
  });
}

// Alle bewaarde eigen klanken ({ id, naam, bestand, grootte, bytes }); leeg als de browser geen opslag geeft.
export async function leesAlleEigen() {
  try {
    const db = await openDb();
    const lijst = await transactie(db, 'readonly', (st) => st.getAll());
    db.close();
    return Array.isArray(lijst) ? lijst : [];
  } catch (e) {
    return [];
  }
}

// true als bewaard, false als de browser het niet toestaat.
export async function bewaarEigen(rec) {
  try {
    const db = await openDb();
    await transactie(db, 'readwrite', (st) => st.put(rec));
    db.close();
    return true;
  } catch (e) {
    return false;
  }
}

export async function wisEigen(id) {
  try {
    const db = await openDb();
    await transactie(db, 'readwrite', (st) => st.delete(id));
    db.close();
    return true;
  } catch (e) {
    return false;
  }
}
