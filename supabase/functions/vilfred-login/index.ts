// Tjekker albummets kode på serveren og udsteder en rigtig Supabase Auth-session.
// Koden ligger kun som bcrypt-hash i databasen. Den interne bruger har intet kendt kodeord.
import { createClient } from "npm:@supabase/supabase-js@2";

// Én intern bruger pr. rolle. .invalid kan aldrig modtage mail.
const EMAIL = { rediger: "vilfred-album@familie.invalid", se: "vilfred-se@familie.invalid" };
const TILLADT = [/^https:\/\/tragisk\.github\.io$/, /^http:\/\/localhost:\d+$/];
const url = Deno.env.get("SUPABASE_URL")!;
const uden = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, uden);

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") ?? "";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
  if (TILLADT.some((r) => r.test(origin))) headers["Access-Control-Allow-Origin"] = origin;
  const svar = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return svar({ fejl: "metode" }, 405);
  try {
    const { kode, kun_se } = await req.json().catch(() => ({}));
    if (typeof kode !== "string" || !kode || kode.length > 72) return svar({ fejl: "forkert" }, 401);

    const rolle = kun_se === true ? "se" : "rediger";
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
    const { data: status, error } = await admin.rpc("vilfred_tjek_kode", { p_kode: kode, p_ip: ip, p_kun_se: rolle === "se" });
    if (error) throw error;
    if (status === "spaerret") return svar({ fejl: "spaerret" }, 429);
    if (status === "kun_se") return svar({ fejl: "kun_se" }, 403);
    if (status !== "ok") return svar({ fejl: status }, status === "mangler" ? 503 : 401);

    // Første login i hver rolle opretter dens interne bruger.
    let { data: email, error: mFejl } = await admin.rpc("vilfred_medlem", { p_rolle: rolle });
    if (mFejl) throw mFejl;
    if (!email) {
      const { data, error } = await admin.auth.admin.createUser({ email: EMAIL[rolle], email_confirm: true });
      if (error) throw error;
      const { error: tFejl } = await admin.rpc("vilfred_tilknyt_medlem", { p_user: data.user.id, p_email: EMAIL[rolle], p_rolle: rolle });
      if (tFejl) throw tFejl;
      email = EMAIL[rolle];
    }

    // Engangsbevis (sender ingen mail) byttes til en almindelig session.
    const { data: link, error: lFejl } = await admin.auth.admin.generateLink({ type: "magiclink", email });
    if (lFejl) throw lFejl;
    const klient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, uden);
    const { data: auth, error: aFejl } = await klient.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: "magiclink" });
    if (aFejl || !auth.session) throw aFejl ?? new Error("ingen session");
    const { access_token, refresh_token, expires_at } = auth.session;
    return svar({ access_token, refresh_token, expires_at });
  } catch (e) {
    console.error("vilfred-login:", (e as Error)?.message ?? e);
    return svar({ fejl: "server" }, 500);
  }
});
