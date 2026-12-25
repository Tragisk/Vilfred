-- Visningsadgang til /op: egen kode og egen intern bruger, som kun kan læse.
-- Ingen billeder, historier eller eksisterende koder ændres.
alter table vilfred_privat.medlemmer add column rolle text not null default 'rediger' check (rolle in ('rediger', 'se'));
create unique index medlemmer_rolle on vilfred_privat.medlemmer (rolle);
alter table vilfred_privat.indstillinger add column kode_hash_se text;

-- har_adgang() = må se. kan_redigere() = må også uploade, rette og slette.
create function vilfred_privat.kan_redigere() returns boolean
language sql stable security definer set search_path = '' as $$
  select vilfred_privat.har_adgang() and exists (
    select 1 from vilfred_privat.medlemmer m where m.user_id = (select auth.uid()) and m.rolle = 'rediger');
$$;

-- Skifter redigeringskoden. Logger kun redigerende enheder ud.
create or replace function vilfred_privat.skift_kode(ny_kode text) returns text
language plpgsql set search_path = '' as $$
begin
  if length(coalesce(ny_kode, '')) < 6 then
    raise exception 'Koden skal være på mindst 6 tegn';
  end if;
  if exists (select 1 from vilfred_privat.indstillinger where kode_hash_se = extensions.crypt(ny_kode, kode_hash_se)) then
    raise exception 'Koden bruges allerede som visningskode. Vælg en anden.';
  end if;
  insert into vilfred_privat.indstillinger (id, kode_hash)
  values (true, extensions.crypt(ny_kode, extensions.gen_salt('bf', 11)))
  on conflict (id) do update set kode_hash = excluded.kode_hash, kode_skiftet = now();
  delete from auth.sessions where user_id in (select user_id from vilfred_privat.medlemmer where rolle = 'rediger');
  delete from vilfred_privat.login_forsoeg;
  return 'Koden er skiftet, og alle redigerende enheder er logget ud.';
end $$;

-- Sætter eller skifter visningskoden til /op. Logger kun visningsenheder ud.
create function vilfred_privat.skift_visningskode(ny_kode text) returns text
language plpgsql set search_path = '' as $$
begin
  if length(coalesce(ny_kode, '')) < 6 then
    raise exception 'Koden skal være på mindst 6 tegn';
  end if;
  if not exists (select 1 from vilfred_privat.indstillinger) then
    raise exception 'Sæt redigeringskoden først med skift_kode()';
  end if;
  if exists (select 1 from vilfred_privat.indstillinger where kode_hash = extensions.crypt(ny_kode, kode_hash)) then
    raise exception 'Koden bruges allerede som redigeringskode. Vælg en anden.';
  end if;
  update vilfred_privat.indstillinger set kode_hash_se = extensions.crypt(ny_kode, extensions.gen_salt('bf', 11));
  delete from auth.sessions where user_id in (select user_id from vilfred_privat.medlemmer where rolle = 'se');
  delete from vilfred_privat.login_forsoeg;
  return 'Visningskoden er sat, og alle visningsenheder er logget ud.';
end $$;
revoke all on function vilfred_privat.kan_redigere(), vilfred_privat.skift_visningskode(text) from public, anon, authenticated;
grant execute on function vilfred_privat.kan_redigere() to authenticated;

-- ---------- Login ----------
drop function public.vilfred_tjek_kode(text, text);
drop function public.vilfred_medlem();
drop function public.vilfred_tilknyt_medlem(uuid, text);

-- p_kun_se = true på /op. Dér virker begge koder, men sessionen kan altid kun se.
create function public.vilfred_tjek_kode(p_kode text, p_ip text, p_kun_se boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare v_hash text; v_se text; v_ip text; v_kode text := left(coalesce(p_kode, ''), 72);
begin
  perform pg_advisory_xact_lock(hashtext('vilfred_login'));
  select kode_hash, kode_hash_se into v_hash, v_se from vilfred_privat.indstillinger;
  if v_hash is null then return 'mangler'; end if;
  v_ip := encode(extensions.digest(coalesce(p_ip, '') || v_hash, 'sha256'), 'hex');
  delete from vilfred_privat.login_forsoeg where ts < now() - interval '2 days';
  if (select count(*) from vilfred_privat.login_forsoeg where ip_hash = v_ip and ts > now() - interval '15 minutes') >= 5
  or (select count(*) from vilfred_privat.login_forsoeg where ts > now() - interval '1 hour') >= 25
  or (select count(*) from vilfred_privat.login_forsoeg where ts > now() - interval '1 day') >= 60 then
    return 'spaerret';
  end if;
  if extensions.crypt(v_kode, v_hash) = v_hash then
    delete from vilfred_privat.login_forsoeg where ip_hash = v_ip;
    return 'ok';
  end if;
  if v_se is not null and extensions.crypt(v_kode, v_se) = v_se then
    delete from vilfred_privat.login_forsoeg where ip_hash = v_ip;
    return case when p_kun_se then 'ok' else 'kun_se' end;
  end if;
  insert into vilfred_privat.login_forsoeg (ip_hash) values (v_ip);
  return 'forkert';
end $$;

create function public.vilfred_medlem(p_rolle text) returns text
language sql stable security definer set search_path = '' as $$
  select email from vilfred_privat.medlemmer where rolle = p_rolle;
$$;
create function public.vilfred_tilknyt_medlem(p_user uuid, p_email text, p_rolle text) returns void
language sql security definer set search_path = '' as $$
  insert into vilfred_privat.medlemmer (user_id, email, rolle) values (p_user, p_email, p_rolle)
  on conflict do nothing;
$$;
revoke all on function public.vilfred_tjek_kode(text, text, boolean), public.vilfred_medlem(text), public.vilfred_tilknyt_medlem(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.vilfred_tjek_kode(text, text, boolean), public.vilfred_medlem(text), public.vilfred_tilknyt_medlem(uuid, text, text)
  to service_role;

-- ---------- Skriveadgang kræver nu redigeringsrollen ----------
alter policy "vilfred: tilfoej" on public.vilfred_billeder with check ((select vilfred_privat.kan_redigere()));
alter policy "vilfred: ret"     on public.vilfred_billeder using ((select vilfred_privat.kan_redigere())) with check ((select vilfred_privat.kan_redigere()));
alter policy "vilfred: slet"    on public.vilfred_billeder using ((select vilfred_privat.kan_redigere()));
alter policy "vilfred: upload filer" on storage.objects
  with check (bucket_id = 'vilfred-photos' and (select vilfred_privat.kan_redigere())
    and name ~ '^[0-9a-f-]{36}/(original\.(jpg|png|heic|heif|webp)|stor\.jpg|lille\.jpg)$');
alter policy "vilfred: slet filer" on storage.objects
  using (bucket_id = 'vilfred-photos' and (select vilfred_privat.kan_redigere()));
