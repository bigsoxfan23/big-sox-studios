// SHA-256 of an address, so the fixed-recipient check needs no address in source.
export const sha256 = text => {
  const K = [], H = [];
  for (let n = 2; K.length < 64; n++) {
    let prime = true;
    for (let d = 2; d * d <= n; d++) if (n % d === 0) prime = false;
    if (!prime) continue;
    if (H.length < 8) H.push((Math.sqrt(n) % 1) * 2 ** 32 >>> 0);
    K.push((Math.cbrt(n) % 1) * 2 ** 32 >>> 0);
  }
  const bytes = new TextEncoder().encode(text);
  const data = new DataView(new ArrayBuffer((bytes.length + 72 >>> 6) * 64));
  bytes.forEach((byte, i) => data.setUint8(i, byte));
  data.setUint8(bytes.length, 0x80);
  data.setUint32(data.byteLength - 4, bytes.length * 8);
  const rot = (x, n) => x >>> n | x << 32 - n;
  const W = new Uint32Array(64);
  for (let at = 0; at < data.byteLength; at += 64) {
    for (let i = 0; i < 64; i++) W[i] = i < 16 ? data.getUint32(at + i * 4)
      : W[i - 16] + (rot(W[i - 15], 7) ^ rot(W[i - 15], 18) ^ W[i - 15] >>> 3) + W[i - 7] + (rot(W[i - 2], 17) ^ rot(W[i - 2], 19) ^ W[i - 2] >>> 10);
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = h + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + (e & f ^ ~e & g) + K[i] + W[i] >>> 0;
      const t2 = (rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + (a & b ^ a & c ^ b & c) >>> 0;
      [a, b, c, d, e, f, g, h] = [t1 + t2 >>> 0, a, b, c, d + t1 >>> 0, e, f, g];
    }
    [a, b, c, d, e, f, g, h].forEach((v, i) => { H[i] = H[i] + v >>> 0; });
  }
  return H.map(v => v.toString(16).padStart(8, '0')).join('');
};
