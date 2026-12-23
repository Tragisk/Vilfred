// Læser format, optagelsesdato og laver visningskopier. Originalen ændres aldrig.
import { Fejl } from './api.js';

const HEIC_LIB = 'https://cdn.jsdelivr.net/npm/heic-to@1.6.7/dist/csp/heic-to.min.js';
const HEIC_SUM = 'sha384-DGA0VYTCHvs5S5J0YlnqNdEN9cADJ/BEO+Qf26TzGRbsZ/FrWWvEdDdAnLvySm2I';
const tegn = (b, i, n) => String.fromCharCode(...b.subarray(i, i + n));

export function format(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return { ext: 'jpg', mime: 'image/jpeg' };
  if (tegn(b, 1, 3) === 'PNG') return { ext: 'png', mime: 'image/png' };
  if (tegn(b, 0, 4) === 'RIFF' && tegn(b, 8, 4) === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  if (tegn(b, 4, 4) === 'ftyp' && /hei[cxms]|hev[cxms]|mif1|msf1/.test(tegn(b, 8, 24))) return { ext: 'heic', mime: 'image/heic' };
  return null;
}

// Finder EXIF-blokken i JPEG, HEIC, PNG og WebP ved at lede efter dens TIFF-hoved.
export function exifDato(b) {
  for (let i = 0; i < b.length - 16; i++) {
    const c = b[i];
    if (c !== 0x49 && c !== 0x4d) continue;                                       // I eller M
    const le = c === 0x49;
    if (b[i + 1] !== c || b[i + 2] !== (le ? 42 : 0) || b[i + 3] !== (le ? 0 : 42)) continue;
    const foer = tegn(b, Math.max(0, i - 8), Math.min(8, i));
    if (!/exif/i.test(foer)) continue;
    const d = laesTiff(new DataView(b.buffer, b.byteOffset + i, Math.min(b.length - i, 1 << 20)), le);
    if (d) return d;
  }
  return null;
}
function laesTiff(v, le) {
  try {
    const find = (ifd, tag) => {
      const n = v.getUint16(ifd, le);
      for (let k = 0; k < n; k++) if (v.getUint16(ifd + 2 + k * 12, le) === tag) return v.getUint32(ifd + 10 + k * 12, le);
      return 0;
    };
    const exif = find(v.getUint32(4, le), 0x8769);
    if (!exif) return null;
    for (const tag of [0x9003, 0x9004]) {                                         // optaget, dernæst digitaliseret
      const o = find(exif, tag);
      if (!o) continue;
      let s = ''; for (let k = 0; k < 19; k++) s += String.fromCharCode(v.getUint8(o + k));
      const m = s.match(/^(\d{4})[:\-](\d\d)[:\-](\d\d)[ T](\d\d):(\d\d):(\d\d)$/);
      if (!m || +m[1] < 1900) continue;
      const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`, dt = new Date(iso + 'Z');
      if (!isNaN(dt) && dt.toISOString().startsWith(iso)) return iso;
    }
  } catch { /* beskadiget EXIF */ }
  return null;
}

export async function sha256(buf) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((x) => x.toString(16).padStart(2, '0')).join('');
}

async function aabn(blob) {
  const url = URL.createObjectURL(blob), img = new Image();
  try { img.src = url; await img.decode(); return img; } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
let heicLib;
async function heicTilJpeg(blob) {
  heicLib ||= (async () => {
    const r = await fetch(HEIC_LIB, { integrity: HEIC_SUM });
    return import(URL.createObjectURL(new Blob([await r.text()], { type: 'text/javascript' })));
  })();
  try { return await (await heicLib).heicTo({ blob, type: 'image/jpeg', quality: 0.92 }); }
  catch (e) { heicLib = null; throw e; }
}
function kopi(kilde, b, h, maks, kvalitet) {
  const f = Math.min(1, maks / Math.max(b, h)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(b * f)); c.height = Math.max(1, Math.round(h * f));
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.imageSmoothingQuality = 'high'; x.drawImage(kilde, 0, 0, c.width, c.height);
  return new Promise((ok, nej) => c.toBlob((blob) => (blob ? ok({ c, blob }) : nej(new Error('canvas'))), 'image/jpeg', kvalitet));
}
export async function visninger(fil, ext) {
  let img;
  try { img = await aabn(fil); }
  catch {
    if (ext !== 'heic') throw new Fejl('format', 'Billedet kan ikke åbnes. Filen er måske beskadiget.');
    try { img = await aabn(await heicTilJpeg(fil)); }
    catch { throw new Fejl('format', 'HEIC-billedet kan ikke vises i denne browser. Prøv fra iPhone eller i Safari.'); }
  }
  const b = img.naturalWidth, h = img.naturalHeight;
  const stor = await kopi(img, b, h, 2048, 0.85);
  const lille = await kopi(stor.c, stor.c.width, stor.c.height, 720, 0.8);
  stor.c.width = lille.c.width = 0;                                               // frigiv hukommelse på iPhone
  return { bredde: b, hoejde: h, stor: stor.blob, lille: lille.blob };
}
