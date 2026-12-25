// Offentlige værdier. Den publishable key giver ingen adgang i sig selv (se README).
const lokal = new URLSearchParams(location.search).get('api');
export const SUPABASE_URL = location.hostname === 'localhost' && lokal ? lokal : 'https://jmkicrzqmzbetzzjoqtd.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_Yajk8wbnfRaXD62am-P4Lw_0URMJke3';
export const BUCKET = 'vilfred-photos';
// /op er den rene visningsside. Skærmen skjuler knapperne, men det er databasen, der håndhæver det.
export const KUN_SE = document.documentElement.hasAttribute('data-kun-se');
export const MAKS_MB = 50;
