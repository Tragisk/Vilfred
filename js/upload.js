import { db, lager, Fejl } from './api.js';
import { MAKS_MB } from './config.js';
import { format, exifDato, sha256, visninger } from './billede.js';
import { el, ikon, dansk, nuIDanmark, antalBilleder, besked } from './hjaelp.js';

// Køen lever uden for visningen, så man kan se sig om i albummet, mens der uploades.
let koe = [], koerer = false, rod = null, start = null, faelles = null;
export const iGang = () => koerer;
export const harVentende = () => koe.some((p) => p.tilstand !== 'faerdig');
addEventListener('beforeunload', (e) => { if (koerer || harVentende()) e.preventDefault(); });
addEventListener('vilfred:udlogget', () => { if (!koerer) koe = []; });

export function visUpload(side, efter) {
  const felt = el('input', { type: 'file', multiple: true, accept: 'image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.heic,.heif,.webp',
    onchange: () => { tilfoej([...felt.files]); felt.value = ''; } });
  let dybde = 0;
  const slip = el('div.slip', {
    ondragenter: (e) => { e.preventDefault(); dybde++; slip.classList.add('over'); },
    ondragleave: () => { if (--dybde <= 0) { dybde = 0; slip.classList.remove('over'); } },
    ondragover: (e) => e.preventDefault(),
    ondrop: (e) => { e.preventDefault(); dybde = 0; slip.classList.remove('over'); tilfoej([...e.dataTransfer.files]); },
  }, el('h2', null, matchMedia('(pointer:coarse)').matches ? 'Vælg billeder fra telefonen' : 'Træk billeder hertil'),
    el('label.knap.fyldt', null, 'Vælg billeder', felt),
    el('p.daempet', null, `JPG, PNG eller HEIC, op til ${MAKS_MB} MB pr. billede. Originalen gemmes uændret.`));
  rod = el('ul.koe'); faelles = el('div'); start = el('div');
  side.append(el('header.titel', null, el('div', null, el('h1', null, 'Tilføj billeder'),
    el('p', null, 'Datoen læses fra selve billedet. Historien kan du skrive nu eller senere.'))), slip, faelles, rod, start);
  start.efter = efter;
  koe.forEach((p) => rod.append(p.li)); opdater();
}

function tilfoej(filer) {
  for (const fil of filer) {
    const p = { fil, id: crypto.randomUUID(), tilstand: 'venter', sendt: 0, felter: {} };
    byg(p); koe.push(p); rod.append(p.li);
  }
  opdater(); klargoer();
}

function byg(p) {
  const tekst = (navn, etiket, linjer, maks) => el('label', null, etiket,
    linjer ? el('textarea', { rows: linjer, maxLength: maks, oninput: (e) => { p.felter[navn] = e.target.value; } })
      : el('input', { maxLength: maks, oninput: (e) => { p.felter[navn] = e.target.value; } }));
  p.mini = el('div.mini.skelet'); p.info = el('p.navn', { role: 'status' }, p.fil.name);
  p.bjaelke = el('progress', { max: 1, value: 0, hidden: true, 'aria-label': 'Upload af ' + p.fil.name });
  p.dato = el('input', { type: 'date', max: nuIDanmark().slice(0, 10), onchange: () => { p.manuel = p.dato.value; opdater(); } });
  p.form = el('div.felter', { hidden: true }, tekst('title', 'Titel', 0, 200), el('label', null, 'Dato', p.dato),
    el('details', null, el('summary', null, 'Skriv historien'), el('div', null,
      tekst('description', 'Kort beskrivelse', 2, 1000), tekst('story', 'Historie', 6, 20000), tekst('notes', 'Små noter', 2, 4000))));
  p.fjern = el('button.ikonknap', { type: 'button', 'aria-label': `Fjern ${p.fil.name} fra listen`, onclick: () => { koe = koe.filter((x) => x !== p); p.li.remove(); opdater(); } }, ikon('luk'));
  p.li = el('li', null, p.mini, el('div.felter', null, p.info, p.bjaelke, p.form), p.fjern);
}
function sig(p, tekst, fejl) { p.info.textContent = `${p.fil.name}: ${tekst}`; p.info.classList.toggle('fejl', !!fejl); }

let klar = null;
function klargoer() {                                  // ét billede ad gangen, så telefonen ikke løber tør for hukommelse
  klar ||= (async () => {
    for (let p; (p = koe.find((x) => x.tilstand === 'venter'));) {
      try {
        if (p.fil.size > MAKS_MB * 1048576) throw new Fejl('stor', `Filen er for stor. Grænsen er ${MAKS_MB} MB.`);
        let buf; try { buf = await p.fil.arrayBuffer(); } catch { throw new Fejl('fil', 'Filen kunne ikke læses. Vælg den igen.'); }
        const b = new Uint8Array(buf);
        p.format = b.length > 32 && format(b);
        if (!p.format) throw new Fejl('format', 'Filen er ikke et billede, albummet kan gemme. Brug JPG, PNG eller HEIC.');
        p.sha = await sha256(buf);
        if (koe.some((x) => x !== p && x.sha === p.sha)) throw new Fejl('findes', 'Billedet er allerede på listen.');
        if (await db.findes(p.sha)) throw new Fejl('findes', 'Billedet findes allerede i albummet.');
        p.exif = exifDato(b); buf = null;
        p.visning = await visninger(p.fil, p.format.ext);
        const img = el('img', { alt: '', src: URL.createObjectURL(p.visning.lille) });
        img.onload = () => URL.revokeObjectURL(img.src);
        p.mini.replaceChildren(img);
        p.dato.value = p.manuel || p.exif?.slice(0, 10) || '';
        sig(p, p.exif ? `taget ${dansk(p.exif, true)}` : 'ingen dato i billedet');
        p.form.hidden = false; p.tilstand = 'klar';
      } catch (e) {
        if (!(e instanceof Fejl)) console.error(e);
        p.tilstand = 'afvist'; sig(p, e instanceof Fejl ? e.message : 'Billedet kunne ikke læses.', true);
        if (e.kode === 'net') { p.tilstand = 'netfejl'; }
      }
      p.mini.classList.remove('skelet'); opdater();
    }
    klar = null; opdater();
  })();
}

function opdater() {
  if (!rod) return;
  const sum = (t) => koe.filter((p) => t.includes(p.tilstand)).length;
  const klarN = sum(['klar']), fejlN = sum(['fejl', 'netfejl']), venter = sum(['venter']), faerdig = sum(['faerdig']);
  const uden = koe.filter((p) => p.tilstand === 'klar' && !p.exif && !p.dato.value);
  faelles.replaceChildren(uden.length && !koerer ? el('div.faelles', null,
    el('p', null, uden.length === 1 ? 'Ét billede mangler en dato. Uden dato bruges tidspunktet for upload.' : `${uden.length} billeder mangler en dato. Uden dato bruges tidspunktet for upload.`),
    el('label', null, 'Dato', el('input', { type: 'date', max: nuIDanmark().slice(0, 10) })),
    el('button.knap', { type: 'button', onclick: () => {
      const v = faelles.querySelector('input').value; if (!v) return besked('Vælg en dato først.');
      uden.forEach((p) => { p.dato.value = p.manuel = v; }); opdater();
    } }, 'Brug på alle uden dato')) : '');
  if (!koe.length) return start.replaceChildren();
  const iAlt = koe.filter((p) => ['klar', 'sender', 'faerdig', 'fejl'].includes(p.tilstand));
  const andel = iAlt.length ? iAlt.reduce((a, p) => a + (p.tilstand === 'faerdig' ? 1 : p.andel || 0), 0) / iAlt.length : 0;
  let tekst = venter ? `Gør billeder klar. ${venter} tilbage.` : klarN ? `${antalBilleder(klarN)} klar til upload.` : 'Ingen billeder klar til upload.';
  if (fejlN) tekst = `${antalBilleder(fejlN)} kom ikke med. De ligger stadig på listen.`;
  if (koerer) tekst = `Uploader. ${faerdig} af ${iAlt.length} er gemt. Hold siden åben.`;
  start.replaceChildren(el('div.start', null,
    el('div', { role: 'status' }, tekst, koerer && el('progress', { max: 1, value: andel, 'aria-label': 'Samlet upload' })),
    el('button.knap.fyldt', { type: 'button', disabled: koerer || !!venter || !(klarN + fejlN), onclick: fejlN && !klarN ? igen : send },
      koerer ? 'Uploader' : fejlN && !klarN ? 'Prøv igen' : klarN ? `Upload ${antalBilleder(klarN)}` : 'Upload')));
}
function igen() {
  for (const p of koe) {
    if (p.tilstand === 'fejl') p.tilstand = 'klar';
    if (p.tilstand === 'netfejl') p.tilstand = 'venter';
  }
  if (koe.some((p) => p.tilstand === 'venter')) { klargoer(); opdater(); } else send();
}

async function send() {
  koerer = true; opdater();
  let laas; try { laas = await navigator.wakeLock?.request('screen'); } catch { /* ikke understøttet */ }
  let gemt = 0;
  const arbejder = async () => {
    for (let p; (p = koe.find((x) => x.tilstand === 'klar'));) {
      p.tilstand = 'sender'; p.fjern.hidden = true; p.form.inert = true; p.bjaelke.hidden = false; sig(p, 'uploader');
      try {
        await gemBillede(p); gemt++; p.tilstand = 'faerdig'; p.visning = null; p.form.hidden = true; p.bjaelke.hidden = true; sig(p, 'gemt i albummet');
      } catch (e) {
        if (!(e instanceof Fejl)) console.error(e);
        p.tilstand = e.kode === 'findes' ? 'afvist' : 'fejl'; p.andel = 0; p.fjern.hidden = false; p.form.inert = false; p.bjaelke.hidden = true;
        sig(p, e instanceof Fejl ? e.message : 'Noget gik galt.', true);
        if (e.kode === 'net' || e.kode === 'session') for (const x of koe) if (x.tilstand === 'klar') { x.tilstand = 'fejl'; sig(x, 'ikke uploadet endnu'); }
      }
      opdater();
    }
  };
  await Promise.all([arbejder(), arbejder()]);
  koerer = false; laas?.release?.().catch(() => {});
  const rest = koe.some((p) => p.tilstand === 'fejl');
  koe = koe.filter((p) => { if (p.tilstand === 'faerdig') p.li.remove(); return p.tilstand !== 'faerdig'; });
  opdater();
  if (gemt) { besked(gemt === 1 ? 'Billedet er gemt i albummet.' : `${gemt} billeder er gemt i albummet.`); start?.efter?.(!rest && !koe.length); }
}

async function gemBillede(p) {
  const { visning: v, format: f, id } = p;
  const filer = [[`${id}/lille.jpg`, v.lille, 'image/jpeg'], [`${id}/stor.jpg`, v.stor, 'image/jpeg'], [`${id}/original.${f.ext}`, p.fil, f.mime]];
  const alt = filer.reduce((a, x) => a + x[1].size, 0);
  let foer = 0;
  for (const [sti, blob, type] of filer) {
    await lager.upload(sti, blob, type, (n) => { p.andel = Math.min(0.98, (foer + n) / alt); p.bjaelke.value = p.andel; const s = start?.querySelector('progress'); if (s) opdaterSamlet(s); });
    foer += blob.size;
  }
  // Rækkefølge: kameraets dato, medmindre brugeren har valgt en anden. Ellers brugerens dato. Ellers nu.
  const valgt = p.dato.value, rettet = valgt && valgt !== p.exif?.slice(0, 10), t = (n) => p.felter[n]?.trim() || null;
  const raekke = {
    id, storage_path: filer[2][0], display_path: filer[1][0], thumb_path: filer[0][0],
    original_name: p.fil.name.slice(0, 255), mime_type: f.mime, size_bytes: p.fil.size, total_bytes: alt, sha256: p.sha,
    width: v.bredde, height: v.hoejde, title: t('title'), description: t('description'), story: t('story'), notes: t('notes'),
    exif_taken_at: p.exif, taken_at: rettet ? `${valgt}T12:00:00` : p.exif || nuIDanmark(),
    taken_at_source: rettet ? 'manuel' : p.exif ? 'exif' : 'upload',
  };
  try { await db.opret(raekke); }
  catch (e) { if (e.kode === 'findes') await lager.slet(filer.map((x) => x[0])).catch(() => {}); throw e; }
}
function opdaterSamlet(s) {
  const a = koe.filter((p) => ['klar', 'sender', 'faerdig', 'fejl'].includes(p.tilstand));
  s.value = a.reduce((x, p) => x + (p.tilstand === 'faerdig' ? 1 : p.andel || 0), 0) / a.length;
}
