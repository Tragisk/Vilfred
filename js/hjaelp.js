// Små fælles hjælpere: elementer, datoer på dansk, beskeder og bekræftelser.
export const MD = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];
export const stort = (s) => s[0].toUpperCase() + s.slice(1);

// el('button.knap', {onclick}, 'Tekst', ...). Tekst indsættes altid som tekst, aldrig som HTML.
export function el(type, egenskaber, ...boern) {
  const [navn, ...kl] = type.split('.'), e = document.createElement(navn);
  if (kl.length) e.className = kl.join(' ');
  for (const [k, v] of Object.entries(egenskaber || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') e.style.cssText = v;
    else if (k in e && k !== 'list') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...boern.flat().filter((b) => b != null && b !== false));
  return e;
}
export function ikon(navn) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS(s.namespaceURI, 'use');
  s.setAttribute('class', 'ikon'); s.setAttribute('aria-hidden', 'true'); u.setAttribute('href', '#i-' + navn); s.append(u);
  return s;
}

// Datoer behandles som tekst (lokal tid, hvor billedet blev taget), så de aldrig skrider en dag.
export function dansk(t, tid = false) {
  const [d, k = ''] = t.split('T'), [aa, m, dd] = d.split('-').map(Number);
  return `${dd}. ${MD[m - 1]} ${aa}` + (tid ? ` kl. ${k.slice(0, 5).replace(':', '.')}` : '');
}
export const nuIDanmark = () => new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Copenhagen' }).replace(' ', 'T');
export const dagenEfter = (d) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
export const antalBilleder = (n) => `${n.toLocaleString('da-DK')} ${n === 1 ? 'billede' : 'billeder'}`;
export const fylder = (b) => (b >= 1e9 ? `${(b / 1e9).toLocaleString('da-DK', { maximumFractionDigits: 2 })} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);

let ur;
export function besked(tekst) {
  const b = document.getElementById('besked'), aaben = [...document.querySelectorAll('dialog[open]')].pop();
  (aaben || document.body).append(b);              // skal ligge i den øverste dialog for at kunne ses
  b.textContent = tekst; b.classList.add('vis');
  clearTimeout(ur); ur = setTimeout(() => b.classList.remove('vis'), 4500);
}
function flytBesked(d) { const b = d.querySelector('#besked'); if (b) document.body.append(b); }

export function dialog(klasse, indhold, vedLuk) {
  const d = el('dialog.' + klasse, null, indhold);
  document.body.append(d);
  d.addEventListener('close', () => { flytBesked(d); d.remove(); vedLuk?.(d.returnValue); });
  d.showModal();
  return d;
}
export const spoerg = (titel, tekst, ja, nej, fare = true) => new Promise((ok) => {
  const boks = el('div.spoerg', null, el('h2', null, titel), el('p', null, tekst),
    el('div.handlinger', null,
      el('button.knap', { type: 'button', autofocus: true, onclick: () => d.close('') }, nej),
      el('button.knap.' + (fare ? 'fare' : 'fyldt'), { type: 'button', onclick: () => d.close('ja') }, ja)));
  const d = dialog('ark', boks, (v) => ok(v === 'ja'));
});
