-- Optional vehicle details on listings. The phone number is public: the seller fills it in only if they want it shown.
alter table public.listings
  add column if not exists power_kw int,
  add column if not exists engine_ccm int,
  add column if not exists transmission text not null default '',
  add column if not exists body_type text not null default '',
  add column if not exists drive text not null default '',
  add column if not exists color text not null default '',
  add column if not exists doors int,
  add column if not exists seats int,
  add column if not exists stk_until date,
  add column if not exists ek_until date,
  add column if not exists features text[] not null default '{}',
  add column if not exists phone text not null default '';

create or replace function public.save_listing(p_id uuid, p jsonb) returns public.listings
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  r public.listings;
  v_title text := left(btrim(regexp_replace(coalesce(p->>'title',''), '\s+', ' ', 'g')), 120);
  v_price numeric; v_year int; v_km int; v_images text[];
  v_kw int; v_ccm int; v_doors int; v_seats int; v_stk date; v_ek date; v_features text[];
  v_phone text := btrim(regexp_replace(coalesce(p->>'phone',''), '\s+', ' ', 'g'));
  prefix text := public.setting('supabase_url') || '/storage/v1/object/public/vehicle-listings/' || uid::text || '/';
begin
  if uid is null then raise exception 'Najprv sa prihlás.'; end if;
  -- editing: anything the client did not send keeps its stored value
  if p_id is not null then
    select * into r from public.listings where id = p_id and seller_id = uid and status <> 'removed';
    if r.id is null then raise exception 'Inzerát sa nenašiel.'; end if;
    p := to_jsonb(r) || p;
    v_title := left(btrim(regexp_replace(coalesce(p->>'title',''), '\s+', ' ', 'g')), 120);
    v_phone := btrim(regexp_replace(coalesce(p->>'phone',''), '\s+', ' ', 'g'));
  end if;
  begin
    v_price := nullif(p->>'price_eur','')::numeric;
    v_year  := nullif(p->>'year','')::int;
    v_km    := nullif(p->>'mileage_km','')::int;
  exception when others then raise exception 'Cena, rok a kilometre musia byť čísla (rok a kilometre celé).';
  end;
  begin
    v_kw := nullif(p->>'power_kw','')::int; v_ccm := nullif(p->>'engine_ccm','')::int;
    v_doors := nullif(p->>'doors','')::int; v_seats := nullif(p->>'seats','')::int;
    v_stk := nullif(p->>'stk_until','')::date; v_ek := nullif(p->>'ek_until','')::date;
  exception when others then raise exception 'Výkon, objem, dvere a miesta musia byť celé čísla a STK/EK platný dátum.';
  end;
  if v_kw is not null and v_kw not between 1 and 2000 then raise exception 'Výkon nie je platný.'; end if;
  if v_ccm is not null and v_ccm not between 1 and 20000 then raise exception 'Objem motora nie je platný.'; end if;
  if v_doors is not null and v_doors not between 1 and 9 then raise exception 'Počet dverí nie je platný.'; end if;
  if v_seats is not null and v_seats not between 1 and 60 then raise exception 'Počet miest nie je platný.'; end if;
  if v_stk not between date '2000-01-01' and date '2100-01-01' or v_ek not between date '2000-01-01' and date '2100-01-01' then raise exception 'Dátum STK alebo EK nie je platný.'; end if;
  if v_phone <> '' and (v_phone !~ '^\+?[0-9][0-9 /-]+$' or length(regexp_replace(v_phone, '[^0-9]', '', 'g')) not between 9 and 15) then raise exception 'Telefónne číslo nie je platné.'; end if;
  if jsonb_typeof(coalesce(p->'features','[]'::jsonb)) <> 'array' then raise exception 'Neplatná výbava.'; end if;
  select coalesce(array_agg(left(btrim(x), 60) order by n), '{}') into v_features
    from jsonb_array_elements_text(coalesce(p->'features','[]'::jsonb)) with ordinality t(x, n) where btrim(x) <> '';
  if cardinality(v_features) > 60 then raise exception 'Výbava môže mať najviac 60 položiek.'; end if;
  if length(v_title) < 4 then raise exception 'Názov musí mať aspoň 4 znaky.'; end if;
  if v_price is null or not (v_price > 0 and v_price <= 10000000) then raise exception 'Zadaj platnú cenu.'; end if;
  if v_year is not null and v_year not between 1900 and extract(year from now())::int + 1 then raise exception 'Rok výroby nie je platný.'; end if;
  if v_km is not null and v_km not between 0 and 5000000 then raise exception 'Počet kilometrov nie je platný.'; end if;
  if jsonb_typeof(coalesce(p->'image_urls','[]'::jsonb)) <> 'array' then raise exception 'Neplatné fotografie.'; end if;
  select coalesce(array_agg(x order by n), '{}') into v_images
    from jsonb_array_elements_text(coalesce(p->'image_urls','[]'::jsonb)) with ordinality t(x, n);
  if cardinality(v_images) > 20 then raise exception 'Inzerát môže mať najviac 20 fotografií.'; end if;
  if exists (select 1 from unnest(v_images) x where not starts_with(x, prefix) or substr(x, length(prefix) + 1) !~ '^[A-Za-z0-9._-]+$') then
    raise exception 'Fotografie musia byť nahraté cez AUTOSPEKT.';
  end if;

  if p_id is null then
    if (select count(*) from public.listings where seller_id = uid and created_at > now() - interval '1 day') >= 20 then
      raise exception 'Denný limit 20 nových inzerátov je vyčerpaný.';
    end if;
    insert into public.listings(seller_id, title, description, make, model, year, mileage_km, fuel, price_eur, city, image_urls, status,
      power_kw, engine_ccm, transmission, body_type, drive, color, doors, seats, stk_until, ek_until, features, phone)
    values (uid, v_title, left(btrim(coalesce(p->>'description','')), 5000), left(split_part(v_title,' ',1), 80),
            left(btrim(substr(v_title, length(split_part(v_title,' ',1)) + 1)), 100), v_year, v_km,
            left(btrim(coalesce(p->>'fuel','')), 40), v_price, left(btrim(coalesce(p->>'city','')), 100), v_images, 'active',
            v_kw, v_ccm, left(btrim(coalesce(p->>'transmission','')), 40), left(btrim(coalesce(p->>'body_type','')), 40), left(btrim(coalesce(p->>'drive','')), 40),
            left(btrim(coalesce(p->>'color','')), 40), v_doors, v_seats, v_stk, v_ek, v_features, v_phone)
    returning * into r;
    insert into public.usage_events(user_id, event_name, details) values (uid, 'listing_published', jsonb_build_object('listing_id', r.id));
  else
    update public.listings set
      title = v_title, description = left(btrim(coalesce(p->>'description','')), 5000),
      make = left(split_part(v_title,' ',1), 80), model = left(btrim(substr(v_title, length(split_part(v_title,' ',1)) + 1)), 100),
      year = v_year, mileage_km = v_km, fuel = left(btrim(coalesce(p->>'fuel','')), 40), price_eur = v_price,
      city = left(btrim(coalesce(p->>'city','')), 100), image_urls = v_images,
      power_kw = v_kw, engine_ccm = v_ccm, transmission = left(btrim(coalesce(p->>'transmission','')), 40), body_type = left(btrim(coalesce(p->>'body_type','')), 40),
      drive = left(btrim(coalesce(p->>'drive','')), 40), color = left(btrim(coalesce(p->>'color','')), 40), doors = v_doors, seats = v_seats,
      stk_until = v_stk, ek_until = v_ek, features = v_features, phone = v_phone
    where id = p_id and seller_id = uid and status <> 'removed'
    returning * into r;
    if r.id is null then raise exception 'Inzerát sa nenašiel.'; end if;
  end if;
  return r;
end $$;
