-- Vilfred – digitalt fotoalbum
-- Kun nye objekter. Eneste berøring af en eksisterende tabel er en ekstra,
-- begrænsende politik på iql_rapporter, som holder albummets bruger ude (nederst).
-- Selve adgangskoden står IKKE her. Den sættes med vilfred_privat.skift_kode().

-- ---------- Privat skema (ikke tilgængeligt via API'et) ----------
create schema if not exists vilfred_privat;
revoke all on schema vilfred_privat from public, anon;
grant usage on schema vilfred_privat to authenticated;

create table vilfred_privat.medlemmer (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  email    text not null,
  oprettet timestamptz not null default now()
);
create table vilfred_privat.indstillinger (
  id           boolean primary key default true check (id),
  kode_hash    text not null,
  kode_skiftet timestamptz not null default now()
);
create table vilfred_privat.login_forsoeg (
  id      bigint generated always as identity primary key,
  ts      timestamptz not null default now(),
  ip_hash text not null
);
create index login_forsoeg_ts on vilfred_privat.login_forsoeg (ts);
alter table vilfred_privat.medlemmer     enable row level security;
alter table vilfred_privat.indstillinger enable row level security;
alter table vilfred_privat.login_forsoeg enable row level security;

-- Er den indloggede bruger albummets interne bruger?
create function vilfred_privat.er_medlem() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vilfred_privat.medlemmer m where m.user_id = (select auth.uid()));
$$;

-- Adgang kræver: albummets bruger + en session der stadig findes (logout virker
-- derfor straks) + at sessionen er oprettet via koden og ikke med et kodeord.
create function vilfred_privat.har_adgang() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from vilfred_privat.medlemmer m
    join auth.sessions s on s.user_id = m.user_id
    where m.user_id = (select auth.uid())
      and s.id::text = (select auth.jwt() ->> 'session_id')
  ) and not coalesce((select auth.jwt()) -> 'amr' @> '[{"method":"password"}]'::jsonb, false);
$$;

-- Kør i SQL Editor for at skifte kode. Logger alle enheder ud.
create function vilfred_privat.skift_kode(ny_kode text) returns text
language plpgsql set search_path = '' as $$
begin
  if length(coalesce(ny_kode, '')) < 6 then
    raise exception 'Koden skal være på mindst 6 tegn';
  end if;
  insert into vilfred_privat.indstillinger (id, kode_hash)
  values (true, extensions.crypt(ny_kode, extensions.gen_salt('bf', 11)))
  on conflict (id) do update set kode_hash = excluded.kode_hash, kode_skiftet = now();
  delete from auth.sessions where user_id in (select user_id from vilfred_privat.medlemmer);
  delete from vilfred_privat.login_forsoeg;
  return 'Koden er skiftet, og alle enheder er logget ud.';
end $$;

create function vilfred_privat.saet_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

revoke all on all functions in schema vilfred_privat from public, anon, authenticated;
grant execute on function vilfred_privat.er_medlem(), vilfred_privat.har_adgang() to authenticated;

-- ---------- Funktioner kun til edge-funktionen (service_role) ----------
-- Grænser: 5 forkerte pr. 15 min. pr. netværk, 25 pr. time og 60 pr. døgn i alt.
create function public.vilfred_tjek_kode(p_kode text, p_ip text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_hash text; v_ip text;
begin
  perform pg_advisory_xact_lock(hashtext('vilfred_login'));
  select kode_hash into v_hash from vilfred_privat.indstillinger;
  if v_hash is null then return 'mangler'; end if;
  v_ip := encode(extensions.digest(coalesce(p_ip, '') || v_hash, 'sha256'), 'hex');
  delete from vilfred_privat.login_forsoeg where ts < now() - interval '2 days';
  if (select count(*) from vilfred_privat.login_forsoeg where ip_hash = v_ip and ts > now() - interval '15 minutes') >= 5
  or (select count(*) from vilfred_privat.login_forsoeg where ts > now() - interval '1 hour') >= 25
  or (select count(*) from vilfred_privat.login_forsoeg where ts > now() - interval '1 day') >= 60 then
    return 'spaerret';
  end if;
  if extensions.crypt(left(coalesce(p_kode, ''), 72), v_hash) = v_hash then
    delete from vilfred_privat.login_forsoeg where ip_hash = v_ip;
    return 'ok';
  end if;
  insert into vilfred_privat.login_forsoeg (ip_hash) values (v_ip);
  return 'forkert';
end $$;

create function public.vilfred_medlem() returns text
language sql stable security definer set search_path = '' as $$
  select email from vilfred_privat.medlemmer order by oprettet limit 1;
$$;
create function public.vilfred_tilknyt_medlem(p_user uuid, p_email text) returns void
language sql security definer set search_path = '' as $$
  insert into vilfred_privat.medlemmer (user_id, email)
  select p_user, p_email where not exists (select 1 from vilfred_privat.medlemmer);
$$;
revoke all on function public.vilfred_tjek_kode(text, text), public.vilfred_medlem(), public.vilfred_tilknyt_medlem(uuid, text)
  from public, anon, authenticated;
grant execute on function public.vilfred_tjek_kode(text, text), public.vilfred_medlem(), public.vilfred_tilknyt_medlem(uuid, text)
  to service_role;

-- ---------- Billeder ----------
create table public.vilfred_billeder (
  id              uuid primary key default gen_random_uuid(),
  storage_path    text not null unique,          -- originalen, urørt
  display_path    text not null unique,          -- stor visning (JPEG)
  thumb_path      text not null unique,          -- lille visning (JPEG)
  original_name   text,
  mime_type       text not null,
  size_bytes      bigint not null check (size_bytes > 0),   -- originalen
  total_bytes     bigint not null check (total_bytes > 0),  -- alle tre filer
  sha256          text not null unique check (sha256 ~ '^[0-9a-f]{64}$'),
  width           integer not null check (width > 0),
  height          integer not null check (height > 0),
  title           text check (length(title) <= 200),
  description     text check (length(description) <= 1000),
  story           text check (length(story) <= 20000),
  notes           text check (length(notes) <= 4000),
  -- Lokal tid dér, hvor billedet blev taget. Uden tidszone med vilje:
  -- et billede fra 14. oktober er altid fra 14. oktober.
  taken_at        timestamp not null,
  taken_at_source text not null check (taken_at_source in ('exif', 'manuel', 'upload')),
  exif_taken_at   timestamp,                     -- kameraets dato, bevares ved rettelser
  is_favorite     boolean not null default false,
  uploaded_at     timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  search_text     text generated always as (
    lower(coalesce(title, '') || ' ' || coalesce(description, '') || ' ' || coalesce(story, '') || ' ' || coalesce(notes, ''))
  ) stored
);
comment on table public.vilfred_billeder is 'Vilfred-fotoalbum (tragisk.github.io/Vilfred): privat, adgang kun med kode via edge function vilfred-login';
create index vilfred_billeder_dato    on public.vilfred_billeder (taken_at desc, created_at desc, id);
create index vilfred_billeder_favorit on public.vilfred_billeder (taken_at desc) where is_favorite;
create trigger vilfred_billeder_updated_at before update on public.vilfred_billeder
  for each row execute function vilfred_privat.saet_updated_at();

alter table public.vilfred_billeder enable row level security;
revoke all on public.vilfred_billeder from public, anon, authenticated;
grant select, insert, delete on public.vilfred_billeder to authenticated;
grant update (title, description, story, notes, taken_at, taken_at_source, is_favorite) on public.vilfred_billeder to authenticated;
create policy "vilfred: se"    on public.vilfred_billeder for select to authenticated using ((select vilfred_privat.har_adgang()));
create policy "vilfred: tilfoej" on public.vilfred_billeder for insert to authenticated with check ((select vilfred_privat.har_adgang()));
create policy "vilfred: ret"   on public.vilfred_billeder for update to authenticated using ((select vilfred_privat.har_adgang())) with check ((select vilfred_privat.har_adgang()));
create policy "vilfred: slet"  on public.vilfred_billeder for delete to authenticated using ((select vilfred_privat.har_adgang()));

-- Antal pr. måned (filtre og tidslinje). Følger RLS på tabellen.
create view public.vilfred_maaneder with (security_invoker = true) as
select extract(year from taken_at)::int as aar, extract(month from taken_at)::int as maaned,
       count(*)::int as antal,
       count(*) filter (where is_favorite)::int as favoritter,
       count(*) filter (where coalesce(story, '') <> '')::int as historier,
       sum(total_bytes)::bigint as bytes
from public.vilfred_billeder group by 1, 2;

-- Billeder nummereret inden for hver måned, så tidslinjen kan hente få pr. måned.
create view public.vilfred_tidslinje with (security_invoker = true) as
select id, title, thumb_path, width, height, taken_at,
       extract(year from taken_at)::int as aar, extract(month from taken_at)::int as maaned,
       row_number() over (partition by date_trunc('month', taken_at) order by is_favorite desc, taken_at, id)::int as nr
from public.vilfred_billeder;
revoke all on public.vilfred_maaneder, public.vilfred_tidslinje from public, anon, authenticated;
grant select on public.vilfred_maaneder, public.vilfred_tidslinje to authenticated;

-- ---------- Storage ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('vilfred-photos', 'vilfred-photos', false, 52428800,
        array['image/jpeg', 'image/png', 'image/heic', 'image/heif', 'image/webp'])
on conflict (id) do update set public = false;

-- Ingen update-politik: en original kan aldrig overskrives, kun slettes bevidst.
create policy "vilfred: se filer" on storage.objects for select to authenticated
  using (bucket_id = 'vilfred-photos' and (select vilfred_privat.har_adgang()));
create policy "vilfred: upload filer" on storage.objects for insert to authenticated
  with check (bucket_id = 'vilfred-photos' and (select vilfred_privat.har_adgang())
    and name ~ '^[0-9a-f-]{36}/(original\.(jpg|png|heic|heif|webp)|stor\.jpg|lille\.jpg)$');
create policy "vilfred: slet filer" on storage.objects for delete to authenticated
  using (bucket_id = 'vilfred-photos' and (select vilfred_privat.har_adgang()));

-- ---------- Hold albummets bruger ude af projektets øvrige data ----------
-- iql_rapporter er åben for alle indloggede brugere. Politikken her begrænser
-- kun albummets bruger og ændrer intet for andre.
create policy "vilfred-bruger har ikke adgang" on public.iql_rapporter as restrictive for all to authenticated
  using (not (select vilfred_privat.er_medlem())) with check (not (select vilfred_privat.er_medlem()));
