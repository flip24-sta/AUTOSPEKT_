-- Listings, favourites and messages work directly against Supabase (no Netlify functions needed).
-- supabase_url is used to accept only photos uploaded to this project: change it when applying to another project.
insert into public.app_settings(key, value) values ('supabase_url', 'https://zeacldcjtgqrklyzyryk.supabase.co') on conflict (key) do nothing;

-- Visibility: everybody sees running listings, owners also see their expired / sold ones
drop policy if exists listings_public_active on public.listings;
create policy listings_public_active on public.listings for select to anon, authenticated
  using (status = 'active' and (expires_at is null or expires_at > now()));
drop policy if exists listings_select_own on public.listings;
create policy listings_select_own on public.listings for select to authenticated
  using (seller_id = (select auth.uid()) and status <> 'removed');
create index if not exists listings_seller_idx on public.listings(seller_id, created_at desc);

-- Favourites
create table if not exists public.favorites (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  listing_id uuid not null references public.listings(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, listing_id)
);
create index if not exists favorites_listing_idx on public.favorites(listing_id);
alter table public.favorites enable row level security;
revoke all on public.favorites from anon, authenticated;
grant select, insert, delete on public.favorites to authenticated;
drop policy if exists favorites_select_own on public.favorites;
create policy favorites_select_own on public.favorites for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists favorites_insert_own on public.favorites;
create policy favorites_insert_own on public.favorites for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists favorites_delete_own on public.favorites;
create policy favorites_delete_own on public.favorites for delete to authenticated using (user_id = (select auth.uid()));

-- Create (p_id null) or edit a listing
create or replace function public.save_listing(p_id uuid, p jsonb) returns public.listings
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  r public.listings;
  v_title text := left(btrim(regexp_replace(coalesce(p->>'title',''), '\s+', ' ', 'g')), 120);
  v_price numeric; v_year int; v_km int; v_images text[];
  prefix text := public.setting('supabase_url') || '/storage/v1/object/public/vehicle-listings/' || uid::text || '/';
begin
  if uid is null then raise exception 'Najprv sa prihlás.'; end if;
  begin
    v_price := nullif(p->>'price_eur','')::numeric;
    v_year  := nullif(p->>'year','')::int;
    v_km    := nullif(p->>'mileage_km','')::int;
  exception when others then raise exception 'Cena, rok a kilometre musia byť čísla (rok a kilometre celé).';
  end;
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
    insert into public.listings(seller_id, title, description, make, model, year, mileage_km, fuel, price_eur, city, image_urls, status)
    values (uid, v_title, left(btrim(coalesce(p->>'description','')), 5000), left(split_part(v_title,' ',1), 80),
            left(btrim(substr(v_title, length(split_part(v_title,' ',1)) + 1)), 100), v_year, v_km,
            left(btrim(coalesce(p->>'fuel','')), 40), v_price, left(btrim(coalesce(p->>'city','')), 100), v_images, 'active')
    returning * into r;
    insert into public.usage_events(user_id, event_name, details) values (uid, 'listing_published', jsonb_build_object('listing_id', r.id));
  else
    update public.listings set
      title = v_title, description = left(btrim(coalesce(p->>'description','')), 5000),
      make = left(split_part(v_title,' ',1), 80), model = left(btrim(substr(v_title, length(split_part(v_title,' ',1)) + 1)), 100),
      year = v_year, mileage_km = v_km, fuel = left(btrim(coalesce(p->>'fuel','')), 40), price_eur = v_price,
      city = left(btrim(coalesce(p->>'city','')), 100), image_urls = v_images
    where id = p_id and seller_id = uid and status <> 'removed'
    returning * into r;
    if r.id is null then raise exception 'Inzerát sa nenašiel.'; end if;
  end if;
  return r;
end $$;

create or replace function public.set_listing_status(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Najprv sa prihlás.'; end if;
  if p_status is null or p_status not in ('active','sold','removed') then raise exception 'Neplatný stav inzerátu.'; end if;
  update public.listings set status = p_status,
    reminded_at = case when p_status = 'active' then null else reminded_at end,
    expires_at = case when p_status = 'active' and coalesce(expires_at, now()) <= now()
      then now() + make_interval(days => coalesce(nullif(public.setting('listing_days'), '')::int, 60)) else expires_at end
  where id = p_id and seller_id = auth.uid() and status <> 'removed';
  if not found then raise exception 'Inzerát sa nenašiel.'; end if;
end $$;

-- Messages
create or replace function public.send_message(p_body text, p_conversation uuid default null, p_listing uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); c_id uuid; seller uuid; txt text := left(btrim(coalesce(p_body,'')), 5000);
begin
  if uid is null then raise exception 'Najprv sa prihlás.'; end if;
  if txt = '' then raise exception 'Napíš text správy.'; end if;
  if (select count(*) from public.messages where sender_id = uid and created_at > now() - interval '1 hour') >= 60 then
    raise exception 'Posielaš priveľa správ. Skús to o chvíľu.';
  end if;
  if p_conversation is not null then
    select id into c_id from public.conversations where id = p_conversation and uid in (participant_a, participant_b);
    if c_id is null then raise exception 'Konverzácia neexistuje.'; end if;
  else
    select seller_id into seller from public.listings where id = p_listing and status = 'active' and (expires_at is null or expires_at > now());
    if seller is null then raise exception 'Inzerát už nie je aktívny.'; end if;
    if seller = uid then raise exception 'Toto je tvoj vlastný inzerát.'; end if;
    insert into public.conversations(listing_id, participant_a, participant_b)
    values (p_listing, least(uid, seller), greatest(uid, seller))
    on conflict (listing_id, participant_a, participant_b) do update set last_message_at = now()
    returning id into c_id;
  end if;
  insert into public.messages(conversation_id, sender_id, body) values (c_id, uid, txt);
  update public.conversations set last_message_at = now() where id = c_id;
  insert into public.usage_events(user_id, event_name, details) values (uid, 'message_sent', jsonb_build_object('conversation_id', c_id));
  return c_id;
end $$;

create or replace function public.my_conversations() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'listing_id', c.listing_id, 'last_message_at', c.last_message_at,
    'listing_title', l.title, 'listing_status', l.status, 'other_name', coalesce(nullif(p.display_name,''), 'Používateľ'),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'sender_id', m.sender_id, 'body', m.body, 'created_at', m.created_at) order by m.created_at), '[]'::jsonb)
                 from (select * from public.messages where conversation_id = c.id order by created_at desc limit 200) m)
  ) order by c.last_message_at desc), '[]'::jsonb)
  from (select * from public.conversations where auth.uid() in (participant_a, participant_b) order by last_message_at desc limit 100) c
  join public.listings l on l.id = c.listing_id
  left join public.profiles p on p.id = case when c.participant_a = auth.uid() then c.participant_b else c.participant_a end
$$;

-- In-app notice now comes from the trigger too
create or replace function public.handle_new_message() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c public.conversations; target uuid; listing_title text; sender_name text;
begin
  select * into c from public.conversations where id = new.conversation_id;
  target := case when c.participant_a = new.sender_id then c.participant_b else c.participant_a end;
  select title into listing_title from public.listings where id = c.listing_id;
  select coalesce(nullif(display_name,''), 'Používateľ') into sender_name from public.profiles where id = new.sender_id;
  insert into public.notifications(user_id, kind, title, body) values (target, 'message', 'Nová správa', 'Správa k inzerátu ' || coalesce(listing_title, ''));
  perform public.enqueue_email(target, null, 'message', 'Nová správa k inzerátu ' || coalesce(listing_title, ''),
    'Používateľ ' || coalesce(sender_name, 'Používateľ') || ' vám poslal správu k vozidlu „' || coalesce(listing_title, '') || '“:' || E'\n\n' || left(new.body, 1500) ||
    E'\n\n' || 'Odpovedzte v zabezpečenej konverzácii v AUTOSPEKT.', new.id);
  return new;
end $$;

revoke execute on function public.save_listing(uuid, jsonb), public.set_listing_status(uuid, text), public.send_message(text, uuid, uuid), public.my_conversations(), public.handle_new_message() from public, anon, authenticated;
grant execute on function public.save_listing(uuid, jsonb), public.set_listing_status(uuid, text), public.send_message(text, uuid, uuid), public.my_conversations() to authenticated;
