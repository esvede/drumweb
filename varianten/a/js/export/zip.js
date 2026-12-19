// Een zip zonder compressie (de wav's en het midi-bestand zijn al compact genoeg), zonder afhankelijkheden. Puur, zodat Node het kan toetsen.
const TABEL = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABEL[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// bestanden: [{ naam, data: Uint8Array }]. Geeft een Uint8Array. De namen zijn UTF-8.
export function maakZip(bestanden, datum = new Date()) {
  const tijd = (datum.getHours() << 11) | (datum.getMinutes() << 5) | (datum.getSeconds() >> 1);
  const dag = (Math.max(0, datum.getFullYear() - 1980) << 9) | ((datum.getMonth() + 1) << 5) | datum.getDate();
  const delen = [];
  const centraal = [];
  let offset = 0;
  const enc = new TextEncoder();
  for (const b of bestanden) {
    const naam = enc.encode(b.naam);
    const crc = crc32(b.data);
    const kop = new DataView(new ArrayBuffer(30));
    kop.setUint32(0, 0x04034b50, true);
    kop.setUint16(4, 20, true);
    kop.setUint16(6, 0x0800, true);
    kop.setUint16(8, 0, true);
    kop.setUint16(10, tijd, true);
    kop.setUint16(12, dag, true);
    kop.setUint32(14, crc, true);
    kop.setUint32(18, b.data.length, true);
    kop.setUint32(22, b.data.length, true);
    kop.setUint16(26, naam.length, true);
    kop.setUint16(28, 0, true);
    delen.push(new Uint8Array(kop.buffer), naam, b.data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true);
    cen.setUint16(12, tijd, true);
    cen.setUint16(14, dag, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, b.data.length, true);
    cen.setUint32(24, b.data.length, true);
    cen.setUint16(28, naam.length, true);
    cen.setUint32(42, offset, true);
    centraal.push(new Uint8Array(cen.buffer), naam);
    offset += 30 + naam.length + b.data.length;
  }
  const lengteCentraal = centraal.reduce((s, d) => s + d.length, 0);
  const eind = new DataView(new ArrayBuffer(22));
  eind.setUint32(0, 0x06054b50, true);
  eind.setUint16(8, bestanden.length, true);
  eind.setUint16(10, bestanden.length, true);
  eind.setUint32(12, lengteCentraal, true);
  eind.setUint32(16, offset, true);
  const alles = [...delen, ...centraal, new Uint8Array(eind.buffer)];
  const uit = new Uint8Array(alles.reduce((s, d) => s + d.length, 0));
  let o = 0;
  for (const d of alles) { uit.set(d, o); o += d.length; }
  return uit;
}

// Leest een zip van maakZip terug (voor de toetsen): [{ naam, data, crcKlopt }].
export function leesZip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let e = bytes.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('geen zip');
  const n = dv.getUint16(e + 10, true);
  let o = dv.getUint32(e + 16, true);
  const uit = [];
  const dec = new TextDecoder();
  for (let i = 0; i < n; i++) {
    const crc = dv.getUint32(o + 16, true);
    const grootte = dv.getUint32(o + 24, true);
    const nl = dv.getUint16(o + 28, true);
    const el = dv.getUint16(o + 30, true);
    const cl = dv.getUint16(o + 32, true);
    const lokaal = dv.getUint32(o + 42, true);
    const naam = dec.decode(bytes.slice(o + 46, o + 46 + nl));
    const lnl = dv.getUint16(lokaal + 26, true);
    const lel = dv.getUint16(lokaal + 28, true);
    const data = bytes.slice(lokaal + 30 + lnl + lel, lokaal + 30 + lnl + lel + grootte);
    uit.push({ naam, data, crcKlopt: crc32(data) === crc });
    o += 46 + nl + el + cl;
  }
  return uit;
}
