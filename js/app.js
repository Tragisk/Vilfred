import { harSession, login, logout, tjekSession, db, lager, Fejl } from './api.js';
import { el, ikon, MD, stort, dansk, dagenEfter, antalBilleder, fylder, besked, dialog, spoerg } from './hjaelp.js';
import { KUN_SE } from './config.js';
import { visUpload, harVentende } from './upload.js';

const app = document.getElementById('app');
const PORTION = 60;
const SIDER = [['', 'Alle billeder', 'billeder', 'Billeder'], ['tidslinje', 'Tidslinje', 'tid'], ['upload', 'Upload', 'plus'], ['mindebog', 'Mindebog', 'bog'], ['favoritter', 'Favoritter', 'hjerte']].filter((s) => !KUN_SE || s[0] !== 'upload');
let maaneder = [], omgang = 0, lys = null, aendret = false;

/* ---------- Adresse og filtre: alt ligger i adressen, så tilbage-knappen virker ---------- */
function rute() {
  const [side, q] = location.hash.replace(/^#\/?/, '').split('?');
  return { side: SIDER.some((s) => s[0] === side) ? side : '', f: Object.fromEntries(new URLSearchParams(q)) };
}
function saet(aendring, erstat) {
  const { side, f } = rute(), n = { ...f, ...aendring };
  for (const k in n) if (!n[k]) delete n[k];
  const q = new URLSearchParams(n).toString();
  history[erstat ? 'replaceState' : 'pushState'](null, '', `#/${side}${q ? '?' + q : ''}`);
}
const SAESON = { foraar: ['Forår', 3], sommer: ['Sommer', 6], efteraar: ['Efterår', 9], vinter: ['Vinter', 12] };
const to = (n) => String(n).padStart(2, '0');
function periode(f) {                                    // [fra, til) som datoer
  const aar = +f.aar;
  if (aar && f.md) return [`${aar}-${to(f.md)}-01`, +f.md === 12 ? `${aar + 1}-01-01` : `${aar}-${to(+f.md + 1)}-01`];
  if (aar && SAESON[f.saeson]) { const m = SAESON[f.saeson][1]; return [`${aar}-${to(m)}-01`, m === 12 ? `${aar + 1}-03-01` : `${aar}-${to(m + 3)}-01`]; }
  if (aar) return [`${aar}-01-01`, `${aar + 1}-01-01`];
  const gyldig = (d) => /^\d{4}-\d\d-\d\d$/.test(d || '');
  return [gyldig(f.fra) ? f.fra : null, gyldig(f.til) ? dagenEfter(f.til) : null];
}
function forespoergsel(side, f) {
  const d = [], [fra, til] = periode(f), r = f.sort === 'aeldst' ? 'asc' : 'desc';
  if (fra) d.push(`taken_at=gte.${fra}`);
  if (til) d.push(`taken_at=lt.${til}`);
  if (side === 'favoritter') d.push('is_favorite=is.true');
  if (side === 'mindebog') d.push('story=not.is.null');
  for (const ord of (f.q || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8)) d.push(`search_text=ilike.${encodeURIComponent('*' + ord.replace(/[\\%_]/g, '\\$&') + '*')}`);
  d.push(`order=taken_at.${r},created_at.${r},id.${r}`);
  return d.join('&');
}
class Liste {
  constructor(q, portion = PORTION) { Object.assign(this, { q, portion, alle: [], total: null, venter: null }); }
  get slut() { return this.total !== null && this.alle.length >= this.total; }
  hent() {
    return (this.venter ||= (async () => {
      const { raekker, total } = await db.billeder(this.q, this.alle.length, this.portion);
      const kendt = new Set(this.alle.map((b) => b.id)), nye = raekker.filter((b) => !kendt.has(b.id));
      this.alle.push(...nye); this.total = raekker.length ? total : this.alle.length;
      return nye;
    })().finally(() => { this.venter = null; }));
  }
}

/* ---------- Billeder på siden ---------- */
function vis(img, sti, vedFejl) {
  let proevet = false;
  img.onload = () => img.classList.add('klar');
  img.onerror = async () => {                            // udløbet link: hent et nyt én gang
    if (proevet) return vedFejl?.();
    proevet = true;
    try { const [u] = await lager.links([sti], true); u ? img.src = u : vedFejl?.(); } catch { vedFejl?.(); }
  };
  lager.links([sti]).then(([u]) => (u ? img.src = u : vedFejl?.())).catch(() => vedFejl?.());
}
const alt = (b) => b.title || `Billede fra ${dansk(b.taken_at)}`;
function flise(b, aabn) {
  const img = el('img', { alt: alt(b), loading: 'lazy', decoding: 'async' });
  const k = el('button.foto', { type: 'button', title: b.title || '', style: `--f:${Math.min(2.6, Math.max(0.5, b.width / b.height)).toFixed(3)}`, onclick: () => aabn(b) }, img);
  k.dataset.id = b.id; maerk(k, b);
  vis(img, b.thumb_path, () => img.replaceWith(el('span.mangler', null, 'Billedet kan ikke hentes')));
  return k;
}
function maerk(k, b) {
  k.querySelector('.maerker')?.remove();
  if (!b.is_favorite && !b.story) return;
  k.append(el('span.maerker', null, b.story && el('span', { title: 'Har en historie' }, ikon('bog')), b.is_favorite && el('span.til', { title: 'Favorit' }, ikon('hjerte'))));
}
const naar = (maal, goer, afstand = '900px') => { const o = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && goer(o), { rootMargin: afstand }); o.observe(maal); return o; };
const fejltekst = (e) => (e instanceof Fejl ? e.message : 'Noget gik galt. Prøv igen.');
const fejlboks = (e, igen) => { if (!(e instanceof Fejl)) console.error(e); return el('div.tom', { role: 'alert' }, el('h2', null, 'Det lykkedes ikke'), el('p', null, fejltekst(e)), el('button.knap', { type: 'button', onclick: igen }, 'Prøv igen')); };
const skelet = () => el('div.galleri', { 'aria-label': 'Henter billeder' }, [1.5, 0.75, 1.33, 1, 1.5, 0.75, 1.33, 1.5].map((f) => el('div.foto.skelet', { style: `--f:${f}` })));

/* ---------- Login ---------- */
function visLogin(tekst = '') {
  omgang++; lys?.d.close(); document.querySelectorAll('dialog').forEach((d) => d.close());
  document.title = 'Vilfred';
  const felt = el('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true, maxLength: 72, 'aria-describedby': 'loginfejl' });
  const fejl = el('p.fejl', { id: 'loginfejl', role: 'alert' }, tekst), knap = el('button.knap.fyldt', null, 'Åbn albummet');
  const vis = el('button', { type: 'button', onclick: () => { const s = felt.type === 'password'; felt.type = s ? 'text' : 'password'; vis.textContent = s ? 'Skjul' : 'Vis'; felt.focus(); } }, 'Vis');
  app.replaceChildren(el('main.login', null, el('div.aftryk', null, el('h1', null, 'Vilfred'), el('p', null, 'En samling af små og store øjeblikke'),
    el('form', { onsubmit: async (e) => {
      e.preventDefault(); fejl.textContent = ''; knap.disabled = true; knap.textContent = 'Åbner';
      try { await login(felt.value.trim()); tegn(); }
      catch (x) { fejl.textContent = fejltekst(x); knap.disabled = false; knap.textContent = 'Åbn albummet'; felt.select(); }
    } }, el('input', { type: 'text', name: 'username', value: 'Vilfred', autocomplete: 'username', hidden: true }),
      el('div', null, el('label', { htmlFor: 'kode' }, 'Kode'), el('span.kodefelt', { style: 'margin-top:6px' }, felt, vis)), fejl, knap))));
  felt.id = 'kode'; felt.focus({ preventScroll: true });
}

/* ---------- Ramme ---------- */
async function tegn() {
  if (!harSession()) return visLogin();
  const min = ++omgang, { side, f } = rute();
  const nav = el('nav.nav', { 'aria-label': 'Hovedmenu' }, SIDER.map(([s, navn, i, kort]) => el('a' + (s === 'upload' ? '.nav-upload' : ''), { href: '#/' + s, 'aria-current': s === side && 'page' }, ikon(i), innerWidth <= 760 ? kort || navn : navn)));
  const main = el('main', { tabIndex: -1 });
  app.replaceChildren(el('header.top', null, el('a', { href: '#/' }, 'Vilfred'), nav), main,
    el('footer.bund', null, el('span', { id: 'fylder' }), el('button.link', { type: 'button', onclick: async () => {
      if (harVentende() && !await spoerg('Log ud alligevel?', 'Der er billeder på uploadlisten, som ikke er gemt endnu. De forsvinder fra listen.', 'Log ud', 'Bliv her')) return;
      logout();
    } }, 'Log ud')));
  document.title = side ? `${SIDER.find((s) => s[0] === side)[1]} · Vilfred` : 'Vilfred';
  scrollTo(0, 0);
  if (side === 'upload') return visUpload(main, (alt) => { if (alt && rute().side === 'upload') { history.pushState(null, '', '#/'); tegn(); } });
  main.append(skelet());
  try { maaneder = await db.maaneder(); } catch (e) { if (min === omgang) main.replaceChildren(fejlboks(e, tegn)); return; }
  if (min !== omgang) return;
  const bytes = maaneder.reduce((a, m) => a + m.bytes, 0);
  document.getElementById('fylder').textContent = bytes ? `Arkivet fylder ${fylder(bytes)}` : '';
  main.replaceChildren();
  if (side === 'tidslinje') visTidslinje(main, min); else visAlbum(main, side, f, min);
}

/* ---------- Alle billeder, favoritter og mindebog ---------- */
function visAlbum(main, side, f, min) {
  const felt = { '': 'antal', favoritter: 'favoritter', mindebog: 'historier' }[side];
  const md = maaneder.filter((m) => m[felt]), iAlt = md.reduce((a, m) => a + m[felt], 0), aarene = [...new Set(md.map((m) => m.aar))];
  const hoved = { '': ['Vilfred', 'En samling af små og store øjeblikke'], favoritter: ['Favoritter', 'Dem vi vender tilbage til'], mindebog: ['Mindebog', 'Billederne og historierne bag dem'] }[side];
  main.append(el('header.titel' + (side ? '' : '.stor'), null, el('div', null, el('h1', null, hoved[0]), el('p', null, hoved[1])),
    !side && !KUN_SE && el('a.knap.fyldt', { href: '#/upload' }, ikon('plus'), 'Upload billeder')));
  if (!iAlt) {
    const t = KUN_SE ? [{ '': 'Der er ingen billeder endnu', favoritter: 'Ingen favoritter endnu', mindebog: 'Ingen historier endnu' }[side], 'Kig forbi igen senere.'] : { '': ['Albummet er klar til det første billede', 'Vælg et eller flere billeder. De lægger sig selv på plads efter den dato, de er taget.'],
      favoritter: ['Ingen favoritter endnu', 'Åbn et billede, og tryk på hjertet. Så samles det her.'],
      mindebog: ['Ingen historier endnu', 'Åbn et billede, og skriv lidt om dagen. Så kan I bladre i historierne her.'] }[side];
    return main.append(el('div.tom', null, el('h2', null, t[0]), el('p.daempet', null, t[1]), (side || !KUN_SE) && el('a.knap', { href: side ? '#/' : '#/upload' }, side ? 'Se alle billeder' : 'Upload billeder')));
  }
  const filter = el('section.filter', { 'aria-label': 'Find billeder' }), status = el('div.status', { role: 'status' }), ud = el('div');
  main.append(filter, status, ud);
  let liste, gang = 0, visPeriode = !!(f.fra || f.til);

  const skift = (a, erstat) => { saet(a, erstat); f = rute().f; tegnFilter(); hent(); };
  const tegnAar = () => {
    const top = Math.max(...md.map((m) => m[felt]));
    return el('div.aarene', { role: 'group', 'aria-label': 'Vælg år' }, aarene.map((a) => {
      const r = Array.from({ length: 12 }, (_, i) => md.find((m) => m.aar === a && m.maaned === i + 1)?.[felt] || 0);
      return el('button.aar', { type: 'button', 'aria-pressed': String(+f.aar === a), 'aria-label': `${a}, ${antalBilleder(r.reduce((x, y) => x + y))}`,
        onclick: () => skift({ aar: +f.aar === a ? '' : a, md: '', saeson: '', fra: '', til: '' }) },
        el('small', null, r.reduce((x, y) => x + y).toLocaleString('da-DK')), el('b', null, a),
        el('span.soejler', null, r.map((n, i) => el('i' + (+f.aar === a && +f.md === i + 1 ? '.valgt' : ''), { style: `height:${n ? 12 + 88 * n / top : 0}%` }))));
    }));
  };
  const tegnMd = () => +f.aar && el('div.chips', { role: 'group', 'aria-label': `Vælg måned i ${f.aar}` },
    MD.map((m, i) => { const n = md.find((x) => x.aar === +f.aar && x.maaned === i + 1)?.[felt] || 0;
      return el('button.chip', { type: 'button', disabled: !n, 'aria-pressed': String(+f.md === i + 1), onclick: () => skift({ md: +f.md === i + 1 ? '' : i + 1, saeson: '' }) }, stort(m), n ? el('small', null, ` ${n}`) : ''); }),
    Object.entries(SAESON).map(([k, [navn]]) => el('button.chip', { type: 'button', 'aria-pressed': String(f.saeson === k), title: k === 'vinter' ? `December ${f.aar} til februar ${+f.aar + 1}` : null, onclick: () => skift({ saeson: f.saeson === k ? '' : k, md: '' }) }, navn)));
  let ur;
  const soeg = el('input', { type: 'search', placeholder: 'Søg i titler og historier', 'aria-label': 'Søg i titler, beskrivelser og historier', value: f.q || '', enterKeyHint: 'search',
    oninput: () => { clearTimeout(ur); ur = setTimeout(() => { if (min === omgang) { saet({ q: soeg.value.trim() }, true); f = rute().f; hent(); } }, 300); } });
  const sort = el('select', { 'aria-label': 'Rækkefølge', onchange: () => skift({ sort: sort.value }) }, el('option', { value: '' }, 'Nyeste først'), el('option', { value: 'aeldst' }, 'Ældste først'));
  const fra = el('input', { type: 'date', onchange: () => skift({ fra: fra.value, aar: '', md: '', saeson: '' }) }), til = el('input', { type: 'date', onchange: () => skift({ til: til.value, aar: '', md: '', saeson: '' }) });
  const knapPer = el('button.knap', { type: 'button', onclick: () => { visPeriode = !visPeriode; tegnFilter(); if (visPeriode) fra.focus(); } }, 'Periode');
  const plads = { aar: el('div'), md: el('div') }, per = el('div.periode', null, el('label', null, 'Fra og med', fra), el('label', null, 'Til og med', til));
  filter.append(plads.aar, plads.md, el('div.vaerktoej', null, el('div.soeg', null, ikon('soeg'), soeg), sort, knapPer), per);
  function tegnFilter() {
    const x = plads.aar.firstChild?.scrollLeft || 0, fokus = document.activeElement, tekst = filter.contains(fokus) && fokus.getAttribute('aria-label') || fokus?.textContent;
    plads.aar.replaceChildren(tegnAar()); plads.aar.firstChild.scrollLeft = x; plads.md.replaceChildren(tegnMd() || '');
    if (!fokus?.isConnected) [...filter.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') || b.textContent) === tekst)?.focus({ preventScroll: true });
    sort.value = f.sort || ''; fra.value = f.fra || ''; til.value = f.til || '';
    per.hidden = !visPeriode; knapPer.setAttribute('aria-expanded', String(visPeriode));
  }

  async function hent() {
    const min2 = ++gang, aktiv = f.q || f.aar || f.fra || f.til;
    liste = new Liste(forespoergsel(side, f), side === 'mindebog' ? 12 : PORTION);
    const denne = liste, gaeld = () => min === omgang && min2 === gang;
    status.replaceChildren('Henter billeder'); ud.replaceChildren(side === 'mindebog' ? '' : skelet());
    if (f.fra && f.til && f.fra > f.til) { ud.replaceChildren(); return status.replaceChildren('Startdatoen ligger efter slutdatoen. Byt om på dem.'); }
    const boks = el('div'), mere = el('div.mere'), sat = new Set(); let gruppe = '';
    const saml = (nye) => {
      lager.links(nye.map((b) => (side === 'mindebog' ? b.display_path : b.thumb_path))).catch(() => {});
      for (const b of nye) {
        if (sat.has(b.id)) continue;
        sat.add(b.id);
        if (side === 'mindebog') { boks.append(minde(b, aabn)); continue; }
        const g = b.taken_at.slice(0, 7);
        if (g !== gruppe) { gruppe = g; boks.append(el('h2.maaned', null, `${stort(MD[+g.slice(5) - 1])} ${g.slice(0, 4)}`), el('div.galleri')); }
        boks.lastChild.append(flise(b, aabn));
      }
    };
    const aabn = (b) => visLys(denne, b, saml);
    const flere = async (o) => {
      if (denne.slut || !gaeld()) return o?.disconnect();
      try { const nye = await denne.hent(); if (gaeld()) { saml(nye); o?.unobserve(mere); if (!denne.slut) o?.observe(mere); } }
      catch (e) { if (gaeld()) { o?.disconnect(); mere.replaceWith(fejlboks(e, hent)); } }
    };
    try { const nye = await denne.hent(); if (!gaeld()) return; saml(nye); }
    catch (e) { if (gaeld()) { status.replaceChildren(); ud.replaceChildren(fejlboks(e, hent)); } return; }
    status.replaceChildren(aktiv ? `${antalBilleder(denne.total)} fundet` : antalBilleder(denne.total),
      aktiv ? el('button.link', { type: 'button', onclick: () => { visPeriode = false; soeg.value = ''; skift({ q: '', aar: '', md: '', saeson: '', fra: '', til: '' }); } }, 'Nulstil filtre') : '');
    ud.replaceChildren(...(denne.total ? [boks, mere] : [el('div.tom', null, el('h2', null, 'Ingen billeder passer på det'), el('p.daempet', null, 'Prøv et andet ord eller en længere periode.'))]));
    if (!denne.slut) naar(mere, flere);
  }
  tegnFilter(); hent();
}
function minde(b, aabn) {
  const img = el('img', { alt: alt(b), loading: 'lazy' });
  vis(img, b.display_path, () => img.replaceWith(el('span.mangler', null, 'Billedet kan ikke hentes')));
  return el('article.minde', null, el('button', { type: 'button', 'aria-label': 'Åbn ' + alt(b), style: `--f:${(b.width / b.height).toFixed(3)}`, onclick: () => aabn(b) }, img),
    el('div', null, el('p.daempet', null, dansk(b.taken_at)), b.title && el('h2', null, b.title), b.description && el('p.beskrivelse', null, b.description), el('p.historie', null, b.story)));
}

/* ---------- Tidslinje ---------- */
function visTidslinje(main, min) {
  const PR = 6, aarene = [...new Set(maaneder.map((m) => m.aar))], iAlt = maaneder.reduce((a, m) => a + m.antal, 0);
  main.append(el('header.titel', null, el('div', null, el('h1', null, 'Tidslinje'), iAlt ? el('p', null, `${antalBilleder(iAlt)}, måned for måned`) : '')));
  if (!iAlt) return main.append(el('div.tom', null, el('h2', null, 'Tidslinjen begynder med det første billede'), !KUN_SE && el('a.knap', { href: '#/upload' }, 'Upload billeder')));
  main.append(el('nav.spring', { 'aria-label': 'Spring til år' }, aarene.map((a) => el('button.chip', { type: 'button', onclick: () => document.getElementById('aar' + a).scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }) }, a))));
  for (const a of aarene) {
    const md = maaneder.filter((m) => m.aar === a), krop = el('div', { style: `min-height:${md.length * 200}px` });
    const hent = async () => {
      try {
        const r = await db.tidslinje(a, PR); if (min !== omgang) return;
        lager.links(r.map((b) => b.thumb_path)).catch(() => {});
        krop.style.minHeight = '';
        krop.replaceChildren(...md.map((m) => {
          const adr = `#/?aar=${a}&md=${m.maaned}`;
          const aabn = async (b) => {
            const l = new Liste(forespoergsel('', { aar: a, md: m.maaned, sort: 'aeldst' }));
            try { do await l.hent(); while (!l.slut && !l.alle.some((x) => x.id === b.id)); const fuld = l.alle.find((x) => x.id === b.id); if (fuld) visLys(l, fuld); }
            catch (e) { besked(fejltekst(e)); }
          };
          return el('section.enmaaned', null, el('header', null, el('h3', null, stort(MD[m.maaned - 1])), el('p.daempet', null, antalBilleder(m.antal)), m.antal > PR && el('a.link', { href: adr }, 'Se alle')),
            el('div.galleri', null, r.filter((b) => b.maaned === m.maaned).map((b) => flise(b, aabn))));
        }));
      } catch (e) { krop.replaceChildren(fejlboks(e, hent)); }
    };
    main.append(el('section.etaar', { id: 'aar' + a }, el('header', null, el('h2', null, a), el('p.daempet', null, antalBilleder(md.reduce((x, m) => x + m.antal, 0)))), krop));
    naar(krop, (o) => { o.disconnect(); hent(); }, '600px');
  }
}

/* ---------- Stor visning ---------- */
function visLys(liste, b, vedFlere) {
  let i = liste.alle.indexOf(b);
  const scene = el('div.scene'), tekst = el('div.tekst'), taeller = el('span', { 'aria-live': 'polite' });
  const knap = (navn, ik, f) => el('button.ikonknap', { type: 'button', 'aria-label': navn, title: navn, onclick: f }, ikon(ik));
  const hjerte = knap('Favorit', 'hjerte', async () => {
    const x = liste.alle[i]; hjerte.disabled = true;
    try { opdateret(await db.ret(x.id, { is_favorite: !x.is_favorite })); } catch (e) { besked(fejltekst(e)); }
    hjerte.disabled = false;
  });
  const d = dialog('lys', '', () => { document.body.style.overflow = ''; lys = null; if (aendret) { aendret = false; if (harSession()) friskOp(); } else document.querySelector(`[data-id="${liste.alle[i]?.id}"]`)?.focus({ preventScroll: true }); });
  lys = { d, adr: location.hash };
  d.setAttribute('aria-label', 'Stor visning');
  d.append(el('div.lysbar', null, taeller, !KUN_SE && [hjerte, knap('Rediger', 'pen', ret)], knap('Hent originalen', 'hent', hentOriginal), !KUN_SE && knap('Slet billedet', 'slet', slet), knap('Luk', 'luk', () => luk())), scene, tekst);
  document.body.style.overflow = 'hidden';
  history.pushState({ lys: true }, '');                                // telefonens tilbage-knap lukker billedet
  const luk = () => (history.state?.lys ? history.back() : d.close());
  d.addEventListener('cancel', (e) => { e.preventDefault(); luk(); });
  d.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') gaa(-1); if (e.key === 'ArrowRight') gaa(1); });

  function opdateret(ny) {
    liste.alle[i] = Object.assign(liste.alle[i], ny);
    document.querySelectorAll(`[data-id="${ny.id}"]`).forEach((k) => maerk(k, ny));
    if (rute().side === 'favoritter') aendret = true;
    tegnTekst();
  }
  async function gaa(r) {
    if (i + r < 0) return;
    if (i + r >= liste.alle.length) {
      if (liste.slut) return;
      try { vedFlere?.(await liste.hent()) } catch (e) { return besked(fejltekst(e)); }
      if (i + r >= liste.alle.length) return;
    }
    i += r; tegnBillede();
  }
  function tegnBillede() {
    const x = liste.alle[i], img = el('img.ny', { alt: alt(x), draggable: false });
    const mangler = () => img.isConnected && img.replaceWith(el('div.mangler', null, 'Billedet kan ikke hentes. Tjek forbindelsen, og prøv igen.'));
    const lille = document.querySelector(`[data-id="${x.id}"] img.klar`);
    const forrige = knap('Forrige billede', 'v', () => gaa(-1)), naeste = knap('Næste billede', 'h', () => gaa(1));
    forrige.classList.add('pil', 'v'); naeste.classList.add('pil', 'h');
    forrige.hidden = i === 0; naeste.hidden = i + 1 >= liste.total;
    scene.replaceChildren(...(lille ? [el('img', { src: lille.src, alt: '', 'aria-hidden': 'true' })] : []), img, forrige, naeste);
    vis(img, x.display_path, mangler);
    const o = img.onload; img.onload = () => { o(); scene.querySelectorAll('img:not(.ny)').forEach((n) => n.remove()); };
    const naer = [liste.alle[i + 1], liste.alle[i - 1]].filter(Boolean);
    lager.links(naer.map((n) => n.display_path)).then((u) => u.forEach((s) => { if (s) new Image().src = s; })).catch(() => {});
    d.scrollTop = tekst.scrollTop = 0; tegnTekst();
  }
  function tegnTekst() {
    const x = liste.alle[i];
    d.classList.toggle('medtekst', !!(x.title || x.description || x.story || x.notes));
    taeller.textContent = `${i + 1} af ${liste.total}`;
    hjerte.classList.toggle('til', x.is_favorite); hjerte.setAttribute('aria-pressed', String(x.is_favorite));
    tekst.replaceChildren(...[el('p.daempet', null, dansk(x.taken_at)), x.title && el('h2', null, x.title), x.description && el('p.beskrivelse', null, x.description),
      x.story && el('p.historie', null, x.story), x.notes && el('p.noter', null, x.notes),
      !x.story && !KUN_SE && el('button.link', { type: 'button', onclick: ret }, 'Skriv historien bag billedet')].filter(Boolean));
  }
  async function hentOriginal() {
    const x = liste.alle[i];
    try {
      const [u] = await lager.links([x.storage_path]); if (!u) throw new Fejl('lager', 'Originalen kan ikke hentes lige nu.');
      const a = el('a', { href: `${u}&download=${encodeURIComponent(x.original_name || 'vilfred.jpg')}` }); d.append(a); a.click(); a.remove();
    } catch (e) { besked(fejltekst(e)); }
  }
  async function slet() {
    const x = liste.alle[i];
    if (!await spoerg('Slet billedet for altid?', `${x.title ? `"${x.title}"` : 'Billedet'} fra ${dansk(x.taken_at)} slettes sammen med historien og originalfilen. Det kan ikke fortrydes.`, 'Slet for altid', 'Behold billedet')) return;
    try {
      await tjekSession();                               // så en udløbet session ikke ligner en vellykket sletning
      await lager.slet([x.storage_path, x.display_path, x.thumb_path]);
      await db.slet(x.id);
      aendret = true; liste.alle.splice(i, 1); liste.total--;
      besked('Billedet er slettet.');
      if (!liste.alle.length) return luk();
      i = Math.min(i, liste.alle.length - 1); tegnBillede();
    } catch (e) { besked(fejltekst(e)); }
  }
  function ret() {
    const x = liste.alle[i], [dag, tid] = x.taken_at.split('T');
    const f = (navn, etiket, linjer, maks) => el('label', null, etiket, linjer ? el('textarea', { name: navn, rows: linjer, maxLength: maks, value: x[navn] || '' }) : el('input', { name: navn, maxLength: maks, value: x[navn] || '' }));
    const fejl = el('p.fejl', { role: 'alert' }), gem = el('button.knap.fyldt', null, 'Gem');
    const start = () => JSON.stringify([...new FormData(form)]);
    const form = el('form', { onsubmit: async (e) => {
      e.preventDefault(); gem.disabled = true; fejl.textContent = '';
      const v = Object.fromEntries(new FormData(form)), ny = {};
      for (const n of ['title', 'description', 'story', 'notes']) ny[n] = v[n].trim() || null;
      if (v.dag !== dag || v.tid !== tid.slice(0, 5)) Object.assign(ny, { taken_at: `${v.dag}T${v.tid || '12:00'}:00`, taken_at_source: 'manuel' });
      if (x.exif_taken_at && ny.taken_at?.slice(0, 16) === x.exif_taken_at.slice(0, 16)) Object.assign(ny, { taken_at: x.exif_taken_at, taken_at_source: 'exif' });
      try { opdateret(await db.ret(x.id, ny)); if (ny.taken_at || rute().side === 'mindebog') aendret = true; foer = null; r.close(); besked('Ændringerne er gemt.'); }
      catch (y) { fejl.textContent = fejltekst(y); gem.disabled = false; }
    } }, el('h2', null, 'Rediger billedet'), f('title', 'Titel', 0, 200),
      el('div', null, el('div.raekke', null, el('label', null, 'Dato', el('input', { type: 'date', name: 'dag', required: true, min: '1900-01-01', max: '2199-12-31', value: dag })), el('label', null, 'Klokkeslæt', el('input', { type: 'time', name: 'tid', value: tid.slice(0, 5) }))),
        x.exif_taken_at && x.exif_taken_at !== x.taken_at ? el('button.link', { type: 'button', onclick: () => { form.dag.value = x.exif_taken_at.slice(0, 10); form.tid.value = x.exif_taken_at.slice(11, 16); } }, `Brug kameraets dato: ${dansk(x.exif_taken_at, true)}`) : ''),
      f('description', 'Kort beskrivelse', 2, 1000), f('story', 'Historie', 8, 20000), f('notes', 'Små noter', 2, 4000), fejl,
      el('div.handlinger', null, x.story && el('button.link', { type: 'button', onclick: async () => {
        if (await spoerg('Slet historien?', 'Billedet, titlen og datoen bliver. Kun historien slettes.', 'Slet historien', 'Behold den')) {
          try { opdateret(await db.ret(x.id, { story: null })); if (rute().side === 'mindebog') aendret = true; foer = null; r.close(); besked('Historien er slettet.'); } catch (y) { fejl.textContent = fejltekst(y); }
        }
      } }, 'Slet historien'), el('button.knap', { type: 'button', onclick: () => forlad() }, 'Annuller'), gem));
    const r = dialog('ark', form); let foer = start();
    const forlad = async () => { if (foer === start() || await spoerg('Kassér ændringerne?', 'Det, du har skrevet, er ikke gemt.', 'Kassér', 'Skriv videre')) r.close(); };
    r.addEventListener('cancel', (e) => { e.preventDefault(); forlad(); });
    r.addEventListener('keydown', (e) => e.stopPropagation());
  }
  // Swipe mellem billeder. Knib-zoom og lodret rulning får lov at virke som normalt.
  let sx = null, sy = 0;
  scene.addEventListener('touchstart', (e) => { sx = e.touches.length === 1 && (visualViewport?.scale || 1) < 1.05 ? e.touches[0].clientX : null; sy = e.touches[0].clientY; }, { passive: true });
  scene.addEventListener('touchmove', (e) => {
    if (sx === null) return; if (e.touches.length > 1) { sx = null; return; }
    const dx = e.touches[0].clientX - sx; if (Math.abs(dx) > Math.abs(e.touches[0].clientY - sy)) scene.querySelectorAll('img').forEach((n) => { n.style.transform = `translateX(${dx}px)`; });
  }, { passive: true });
  const slip = (e) => {
    scene.querySelectorAll('img').forEach((n) => { n.style.transform = ''; });
    if (sx === null) return; const t = e.changedTouches[0], dx = t.clientX - sx; sx = null;
    if (e.type === 'touchend' && Math.abs(dx) > 50 && Math.abs(dx) > 1.4 * Math.abs(t.clientY - sy)) gaa(dx < 0 ? 1 : -1);
  };
  scene.addEventListener('touchend', slip); scene.addEventListener('touchcancel', slip);
  tegnBillede();
}
async function friskOp() { const y = scrollY; await tegn(); const o = omgang; setTimeout(() => o === omgang && scrollTo(0, y), 350); }

/* ---------- Hændelser ---------- */
addEventListener('popstate', () => {
  if (lys) {
    const ark = [...document.querySelectorAll('dialog.ark')].pop(), samme = lys.adr === location.hash;
    if (ark && samme) {                                  // tilbage midt i en redigering: spørg, før tekst går tabt
      history.pushState({ lys: true }, '');
      if (ark.dispatchEvent(new Event('cancel', { cancelable: true }))) ark.close('');
      return;
    }
    document.querySelectorAll('dialog.ark').forEach((d) => d.close()); lys.d.close();
    if (samme) return;
  }
  tegn();
});
addEventListener('vilfred:udlogget', (e) => { maaneder = []; visLogin(e.detail); });
const net = () => { document.getElementById('offline').hidden = navigator.onLine; };
addEventListener('online', net); addEventListener('offline', net); net();
let sidst = 0;
async function kontrol() {
  if (!harSession() || document.hidden || Date.now() - sidst < 300000) return;
  sidst = Date.now();
  await tjekSession().catch(() => {});
}
document.addEventListener('visibilitychange', kontrol); setInterval(kontrol, 600000);
kontrol(); tegn();
