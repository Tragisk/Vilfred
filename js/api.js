// Lille klient til Supabase Auth, database og Storage. Ingen eksterne biblioteker.
import { SUPABASE_URL, SUPABASE_KEY, BUCKET, KUN_SE } from './config.js';

// /op har sin egen session, så de to sider ikke logger hinanden ud på samme enhed.
const NOEGLE = KUN_SE ? 'vilfred.op.session' : 'vilfred.session', URLS = KUN_SE ? 'vilfred.op.urls' : 'vilfred.urls', LEVETID = 3600;

export class Fejl extends Error {
  constructor(kode, besked) { super(besked); this.kode = kode; }
}
const netfejl = () => new Fejl('net', 'Der er ingen forbindelse lige nu. Tjek dit internet, og prøv igen.');
const udloebet = () => new Fejl('session', 'Du er blevet logget ud. Indtast koden igen.');

const smidUd = () => { const f = udloebet(); glem(f.message); return f; };

const laes = (lager, n) => { try { return JSON.parse(lager.getItem(n)); } catch { return null; } };
const skriv = (lager, n, v) => { try { v ? lager.setItem(n, JSON.stringify(v)) : lager.removeItem(n); } catch { /* privat browsing */ } };

let session = laes(localStorage, NOEGLE);
let urls = laes(sessionStorage, URLS) || {};
const gem = (s) => { session = s; skriv(localStorage, NOEGLE, s); };

function glem(besked = '') {
  gem(null); urls = {}; skriv(sessionStorage, URLS, null);
  dispatchEvent(new CustomEvent('vilfred:udlogget', { detail: besked }));
}
addEventListener('storage', (e) => {           // logout i én fane gælder alle faner
  if (e.key !== NOEGLE) return;
  session = laes(localStorage, NOEGLE);
  if (!session) glem();
});

async function kald(sti, opt = {}) {
  try { return await fetch(SUPABASE_URL + sti, { ...opt, headers: { apikey: SUPABASE_KEY, ...opt.headers } }); }
  catch { throw netfejl(); }
}
const json = { 'Content-Type': 'application/json' };

export const harSession = () => !!session;

export async function login(kode) {
  const r = await kald('/functions/v1/vilfred-login', { method: 'POST', headers: json, body: JSON.stringify({ kode, kun_se: KUN_SE }) });
  if (r.status === 401) throw new Fejl('kode', 'Koden er ikke rigtig. Prøv igen.');
  if (r.status === 403) throw new Fejl('kun_se', 'Den kode er kun til at se med. Åbn siden, der slutter på /op, og brug den dér.');
  if (r.status === 429) throw new Fejl('spaerret', 'Der er tastet forkert for mange gange. Vent et kvarter, og prøv igen.');
  if (!r.ok) throw new Fejl('server', 'Albummet kan ikke åbnes lige nu. Prøv igen om lidt.');
  gem(await r.json());
}

export async function logout() {
  const t = session?.access_token;
  // scope=local: kun denne enhed. Alle enheder deler den samme interne bruger.
  if (t) await kald('/auth/v1/logout?scope=local', { method: 'POST', headers: { Authorization: `Bearer ${t}` } }).catch(() => {});
  glem();
}

async function forny(brugt) {
  const koer = async () => {
    const s = laes(localStorage, NOEGLE) || session;
    if (!s) throw udloebet();
    if (s.access_token !== brugt) { session = s; return; }       // en anden fane har allerede fornyet
    const r = await kald('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST', headers: json, body: JSON.stringify({ refresh_token: s.refresh_token }),
    });
    if (r.status >= 500 || r.status === 429) throw new Fejl('server', 'Serveren svarer ikke lige nu. Prøv igen om lidt.');
    if (!r.ok) { throw smidUd(); }
    const n = await r.json();
    gem({ access_token: n.access_token, refresh_token: n.refresh_token, expires_at: n.expires_at });
  };
  return navigator.locks ? navigator.locks.request('vilfred-auth', koer) : koer();
}

async function token() {
  if (!session) throw udloebet();
  if (session.expires_at * 1000 < Date.now() + 60000) await forny(session.access_token);
  return session.access_token;
}

async function medAdgang(sti, opt = {}) {
  let t = await token();
  const med = () => kald(sti, { ...opt, headers: { ...opt.headers, Authorization: `Bearer ${t}` } });
  let r = await med();
  if (r.status === 401) { await forny(t); t = session.access_token; r = await med(); }
  if (r.status === 401) { throw smidUd(); }
  return r;
}

// Spørger serveren, om sessionen stadig findes. RLS svarer ellers bare med tomme lister.
export async function tjekSession() {
  const r = await medAdgang('/auth/v1/user');
  if (r.status === 403 || r.status === 404) { throw smidUd(); }
}

async function rest(sti, { method = 'GET', body, headers = {} } = {}) {
  const r = await medAdgang('/rest/v1/' + sti, { method, headers: { ...json, ...headers }, body: body && JSON.stringify(body) });
  if (r.ok) return r;
  const f = await r.json().catch(() => ({}));
  if (f.code === '23505') throw new Fejl('findes', 'Billedet findes allerede i albummet.');
  console.error('Databasefejl', r.status, f.code, f.message);
  throw new Fejl('db', 'Noget gik galt på serveren. Prøv igen om lidt.');
}

const FELTER = 'id,storage_path,display_path,thumb_path,original_name,size_bytes,width,height,title,description,story,notes,taken_at,taken_at_source,exif_taken_at,is_favorite,uploaded_at';
export const db = {
  async billeder(filtre, fra, antal) {
    const r = await rest(`vilfred_billeder?select=${FELTER}&${filtre}&offset=${fra}&limit=${antal}`, { headers: { Prefer: 'count=exact' } });
    return { raekker: await r.json(), total: +(r.headers.get('content-range') || '/0').split('/')[1] };
  },
  maaneder: async () => (await rest('vilfred_maaneder?select=*&order=aar.desc,maaned.desc')).json(),
  tidslinje: async (aar, antal) => (await rest(`vilfred_tidslinje?select=*&aar=eq.${aar}&nr=lte.${antal}&order=maaned.desc,nr.asc`)).json(),
  findes: async (sha) => (await (await rest(`vilfred_billeder?select=id&sha256=eq.${sha}`)).json()).length > 0,
  opret: (raekke) => rest('vilfred_billeder', { method: 'POST', body: raekke, headers: { Prefer: 'return=minimal' } }),
  async ret(id, felter) {
    const r = await (await rest(`vilfred_billeder?id=eq.${id}&select=${FELTER}`, { method: 'PATCH', body: felter, headers: { Prefer: 'return=representation' } })).json();
    if (!r.length) { await tjekSession(); throw new Fejl('vaek', 'Billedet findes ikke længere.'); }
    return r[0];
  },
  slet: (id) => rest(`vilfred_billeder?id=eq.${id}`, { method: 'DELETE' }),
};

const sti = (p) => p.split('/').map(encodeURIComponent).join('/');
export const lager = {
  // Tidsbegrænsede links. Genbruges til kort før udløb, så billeder ikke hentes igen unødigt.
  async links(stier, frisk = false) {
    const nu = Date.now(), mangler = [...new Set(stier)].filter((p) => frisk || !(urls[p]?.t > nu + 300000));
    for (let i = 0; i < mangler.length; i += 100) {
      const r = await medAdgang(`/storage/v1/object/sign/${BUCKET}`, {
        method: 'POST', headers: json, body: JSON.stringify({ expiresIn: LEVETID, paths: mangler.slice(i, i + 100) }),
      });
      if (!r.ok) throw new Fejl('lager', 'Billederne kan ikke hentes lige nu. Prøv igen om lidt.');
      for (const x of await r.json()) if (x.signedURL) urls[x.path] = { u: `${SUPABASE_URL}/storage/v1${x.signedURL}`, t: nu + LEVETID * 1000 };
    }
    skriv(sessionStorage, URLS, urls);
    return stier.map((p) => urls[p]?.u || null);
  },
  async upload(p, blob, type, fremdrift) {
    const t = await token();
    return new Promise((ok, nej) => {
      const x = new XMLHttpRequest();
      x.open('POST', `${SUPABASE_URL}/storage/v1/object/${BUCKET}/${sti(p)}`);
      x.setRequestHeader('Authorization', `Bearer ${t}`);
      x.setRequestHeader('apikey', SUPABASE_KEY);
      x.setRequestHeader('Content-Type', type);
      x.setRequestHeader('Cache-Control', 'max-age=31536000');
      x.upload.onprogress = (e) => fremdrift(e.loaded);
      x.onerror = x.ontimeout = () => nej(new Fejl('net', 'Forbindelsen blev afbrudt under upload.'));
      x.onload = () => {
        if (x.status < 300) return ok();
        let f = {}; try { f = JSON.parse(x.responseText); } catch { /* tomt svar */ }
        const k = String(f.statusCode || x.status);
        if (k === '409') return ok();                             // filen nåede frem i et tidligere forsøg
        if (k === '413') return nej(new Fejl('stor', 'Billedet er for stort.'));
        if (k === '415') return nej(new Fejl('format', 'Billedformatet kan ikke gemmes.'));
        console.error('Lagerfejl', k, f.message);
        nej(new Fejl('lager', 'Billedet kunne ikke gemmes på serveren.'));
      };
      x.send(blob);
    });
  },
  async slet(stier) {
    const r = await medAdgang(`/storage/v1/object/${BUCKET}`, { method: 'DELETE', headers: json, body: JSON.stringify({ prefixes: stier }) });
    if (!r.ok) throw new Fejl('lager', 'Billedfilen kunne ikke slettes. Intet er slettet. Prøv igen.');
  },
};
