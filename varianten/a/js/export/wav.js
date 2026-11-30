// WAV schrijven en lezen: 16-bit PCM, interleaved. Puur, zodat Node het kan toetsen.

export function encodeWav(kanalen, sampleRate) {
  const c = kanalen.length;
  const n = kanalen[0].length;
  const dataBytes = n * c * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const tekst = (p, s) => { for (let i = 0; i < s.length; i++) v.setUint8(p + i, s.charCodeAt(i)); };
  tekst(0, 'RIFF');
  v.setUint32(4, 36 + dataBytes, true);
  tekst(8, 'WAVE');
  tekst(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, c, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * c * 2, true);
  v.setUint16(32, c * 2, true);
  v.setUint16(34, 16, true);
  tekst(36, 'data');
  v.setUint32(40, dataBytes, true);
  let p = 44;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < c; k++) {
      let x = kanalen[k][i];
      if (x > 1) x = 1; else if (x < -1) x = -1;
      v.setInt16(p, Math.round(x < 0 ? x * 32768 : x * 32767), true);
      p += 2;
    }
  }
  return buf;
}

export function leesWavKop(buf) {
  const v = new DataView(buf);
  const tekst = (p, l) => String.fromCharCode(...new Uint8Array(buf, p, l));
  if (tekst(0, 4) !== 'RIFF' || tekst(8, 4) !== 'WAVE') throw new Error('geen wav');
  const kanalen = v.getUint16(22, true);
  const bits = v.getUint16(34, true);
  const dataBytes = v.getUint32(40, true);
  return {
    formaat: v.getUint16(20, true),
    kanalen,
    sampleRate: v.getUint32(24, true),
    bits,
    frames: dataBytes / (kanalen * bits / 8),
    dataBytes,
  };
}

export function leesSample(buf, frame, kanaal, kanalen) {
  const v = new DataView(buf);
  return v.getInt16(44 + (frame * kanalen + kanaal) * 2, true) / 32768;
}

export function audioBufferNaarWav(ab) {
  const kanalen = [];
  for (let k = 0; k < ab.numberOfChannels; k++) kanalen.push(ab.getChannelData(k));
  return encodeWav(kanalen, ab.sampleRate);
}

// Knipt frames [van, tot) uit een AudioBuffer en schrijft die als wav.
export function audioBufferDeelNaarWav(ab, van, tot) {
  const kanalen = [];
  for (let k = 0; k < ab.numberOfChannels; k++) kanalen.push(ab.getChannelData(k).subarray(van, tot));
  return encodeWav(kanalen, ab.sampleRate);
}
