-- AUTOSPEKT automation: auto profiles, e-mail outbox, listing lifecycle, scheduled jobs, weekly report.
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Settings (admin e-mails for the weekly report, site URL for links in e-mails)
create table if not exists public.app_settings (
  key text primary key,
  value text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
insert into public.app_settings(key, value) values
  ('site_url', ''),          -- e.g. https://autospekt.netlify.app
  ('admin_emails', ''),      -- comma separated, receives the weekly report and alerts
  ('listing_days', '60')     -- how long a listing stays active before it expires
on conflict (key) do nothing;

create or replace function public.setting(k text) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select value from public.app_settings where key = k), '')
$$;
revoke execute on function public.setting(text) from public, anon, authenticated;

-- E-mail outbox, drained by the send-emails Edge Function every minute
create table if not exists public.email_queue (
  id bigint generated always as identity primary key,
  to_user uuid references auth.users(id) on delete cascade,
  to_email text,
  template text not null,
  subject text not null,
  body text not null,
  message_id uuid references public.messages(id) on delete set null,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','expired')),
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  check (to_user is not null or to_email is not null)
);
create index if not exists email_queue_pending_idx on public.email_queue(status, created_at);
alter table public.email_queue enable row level security;
revoke all on public.email_queue from anon, authenticated;

create or replace function public.enqueue_email(p_user uuid, p_email text, p_template text, p_subject text, p_body text, p_message uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare link text := nullif(public.setting('site_url'), '');
begin
  insert into public.email_queue(to_user, to_email, template, subject, body, message_id)
  values (p_user, p_email, p_template, p_subject,
          p_body || E'\n\n' || coalesce('Otvoriť AUTOSPEKT: ' || link, 'AUTOSPEKT Academy') ||
          E'\n\nTento e-mail bol odoslaný automaticky, neodpovedajte naň.', p_message);
end $$;
revoke execute on function public.enqueue_email(uuid, text, text, text, text, uuid) from public, anon, authenticated;

-- Worker claims a batch atomically so overlapping runs never double-send
create or replace function public.claim_email_batch(p_limit integer default 25)
returns setof public.email_queue language sql security definer set search_path = '' as $$
  update public.email_queue q set status = 'sending', attempts = q.attempts + 1
  where q.id in (
    select id from public.email_queue
    where (status = 'pending' or (status = 'sending' and created_at < now() - interval '10 minutes'))
      and attempts < 5
    order by created_at limit p_limit
    for update skip locked)
  returning q.*;
$$;
revoke execute on function public.claim_email_batch(integer) from public, anon, authenticated;
grant execute on function public.claim_email_batch(integer) to service_role;

-- updated_at maintenance
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$ begin new.updated_at := now(); return new; end $$;
drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();
drop trigger if exists listings_touch on public.listings;
create trigger listings_touch before update on public.listings for each row execute function public.touch_updated_at();
drop trigger if exists checklists_touch on public.checklists;
create trigger checklists_touch before update on public.checklists for each row execute function public.touch_updated_at();

-- 1) New account -> profile + welcome e-mail
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles(id, email, display_name, city)
  values (new.id, coalesce(new.email, ''), coalesce(new.raw_user_meta_data->>'display_name', split_part(coalesce(new.email,''), '@', 1)), 'Slovensko')
  on conflict (id) do nothing;
  insert into public.notifications(user_id, kind, title, body)
  values (new.id, 'welcome', 'Vitaj v AUTOSPEKT', 'Účet je pripravený. Začni kontrolou vozidla alebo si pozri Academy.');
  perform public.enqueue_email(new.id, null, 'welcome', 'Vitajte v AUTOSPEKT Academy',
    'Dobrý deň,' || E'\n\n' || 'váš účet v AUTOSPEKT je pripravený. Môžete si uložiť kontrolné zoznamy, zverejniť inzerát a komunikovať s predávajúcimi.');
  insert into public.usage_events(user_id, event_name) values (new.id, 'signup');
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- 2) Purchases -> confirmation / refund notice, Academy priority on listings
create or replace function public.handle_purchase() returns trigger
language plpgsql security definer set search_path = '' as $$
declare label text := case new.product when 'buy' then 'Academy – Kupujúci' when 'sell' then 'Academy – Predávajúci' else 'Academy – Kompletný balík' end;
begin
  if tg_op = 'INSERT' and new.status = 'active' then
    insert into public.notifications(user_id, kind, title, body) values (new.user_id, 'purchase', 'Platba prijatá', 'Aktivovaný balík: ' || label);
    perform public.enqueue_email(new.user_id, null, 'purchase', 'Potvrdenie platby – ' || label,
      'Dobrý deň,' || E'\n\n' || 'ďakujeme za nákup. Balík „' || label || '“ je aktívny vo vašom účte.');
    if new.product in ('sell','complete') then
      update public.listings set academy_priority = true where seller_id = new.user_id and status = 'active';
    end if;
  elsif tg_op = 'UPDATE' and new.status = 'refunded' and old.status <> 'refunded' then
    insert into public.notifications(user_id, kind, title, body) values (new.user_id, 'refund', 'Platba vrátená', 'Balík ' || label || ' bol deaktivovaný.');
    perform public.enqueue_email(new.user_id, null, 'refund', 'Vrátenie platby – ' || label,
      'Dobrý deň,' || E'\n\n' || 'platba za balík „' || label || '“ bola vrátená a balík bol deaktivovaný.');
  end if;
  return new;
end $$;
drop trigger if exists purchases_automation on public.purchases;
create trigger purchases_automation after insert or update of status on public.purchases for each row execute function public.handle_purchase();

-- 3) Listing lifecycle: expiry date, published notice, reminders, expiry, renewal
alter table public.listings drop constraint if exists listings_status_check;
alter table public.listings add constraint listings_status_check check (status in ('draft','active','sold','removed','expired'));
alter table public.listings add column if not exists expires_at timestamptz;
alter table public.listings add column if not exists reminded_at timestamptz;

create or replace function public.handle_listing_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.expires_at is null then
    new.expires_at := now() + make_interval(days => coalesce(nullif(public.setting('listing_days'), '')::int, 60));
  end if;
  return new;
end $$;
drop trigger if exists listings_set_expiry on public.listings;
create trigger listings_set_expiry before insert on public.listings for each row execute function public.handle_listing_insert();

create or replace function public.handle_listing_published() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'active' then
    insert into public.notifications(user_id, kind, title, body)
    values (new.seller_id, 'listing', 'Inzerát zverejnený', new.title || ' je aktívny do ' || to_char(new.expires_at at time zone 'Europe/Bratislava', 'DD.MM.YYYY') || '.');
  end if;
  return new;
end $$;
drop trigger if exists listings_published on public.listings;
create trigger listings_published after insert on public.listings for each row execute function public.handle_listing_published();

create or replace function public.renew_listing(p_id uuid) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare result timestamptz;
begin
  update public.listings
     set status = 'active', reminded_at = null,
         expires_at = greatest(coalesce(expires_at, now()), now()) + make_interval(days => coalesce(nullif(public.setting('listing_days'), '')::int, 60))
   where id = p_id and seller_id = (select auth.uid()) and status in ('active','expired')
   returning expires_at into result;
  if result is null then raise exception 'Inzerát sa nenašiel alebo ho nemôžeš obnoviť.'; end if;
  return result;
end $$;
revoke execute on function public.renew_listing(uuid) from public, anon;
grant execute on function public.renew_listing(uuid) to authenticated;

-- 4) New chat message -> notify the other participant by e-mail (replaces inline sending)
create or replace function public.handle_new_message() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c public.conversations; target uuid; listing_title text; sender_name text;
begin
  select * into c from public.conversations where id = new.conversation_id;
  target := case when c.participant_a = new.sender_id then c.participant_b else c.participant_a end;
  select title into listing_title from public.listings where id = c.listing_id;
  select coalesce(nullif(display_name,''), 'Používateľ') into sender_name from public.profiles where id = new.sender_id;
  perform public.enqueue_email(target, null, 'message', 'Nová správa k inzerátu ' || coalesce(listing_title, ''),
    'Používateľ ' || coalesce(sender_name, 'Používateľ') || ' vám poslal správu k vozidlu „' || coalesce(listing_title, '') || '“:' || E'\n\n' || left(new.body, 1500) ||
    E'\n\n' || 'Odpovedzte v zabezpečenej konverzácii v AUTOSPEKT.', new.id);
  return new;
end $$;
drop trigger if exists messages_notify on public.messages;
create trigger messages_notify after insert on public.messages for each row execute function public.handle_new_message();

-- 5) Scheduled jobs
create or replace function public.run_listing_maintenance() returns void
language plpgsql security definer set search_path = '' as $$
declare l record; link text := nullif(public.setting('site_url'), '');
begin
  -- reminder 3 days before expiry
  for l in select * from public.listings where status = 'active' and reminded_at is null and expires_at < now() + interval '3 days' and expires_at > now() loop
    perform public.enqueue_email(l.seller_id, null, 'listing_expiring', 'Váš inzerát čoskoro vyprší: ' || l.title,
      'Dobrý deň,' || E'\n\n' || 'inzerát „' || l.title || '“ vyprší ' || to_char(l.expires_at at time zone 'Europe/Bratislava', 'DD.MM.YYYY') || '.' ||
      coalesce(E'\n' || 'Obnoviť jedným klikom: ' || link || '/?renew=' || l.id, ''));
    insert into public.notifications(user_id, kind, title, body) values (l.seller_id, 'listing', 'Inzerát čoskoro vyprší', l.title);
    update public.listings set reminded_at = now() where id = l.id;
  end loop;
  -- expire
  for l in update public.listings set status = 'expired' where status = 'active' and expires_at <= now() returning * loop
    perform public.enqueue_email(l.seller_id, null, 'listing_expired', 'Inzerát vypršal: ' || l.title,
      'Dobrý deň,' || E'\n\n' || 'inzerát „' || l.title || '“ bol stiahnutý z ponuky, pretože vypršal.' ||
      coalesce(E'\n' || 'Obnoviť: ' || link || '/?renew=' || l.id, ''));
    insert into public.notifications(user_id, kind, title, body) values (l.seller_id, 'listing', 'Inzerát vypršal', l.title);
  end loop;
  -- clear finished boosts
  update public.listings set boost_until = null where boost_until is not null and boost_until < now();
end $$;
revoke execute on function public.run_listing_maintenance() from public, anon, authenticated;

create or replace function public.run_cleanup() returns void
language sql security definer set search_path = '' as $$
  update public.email_queue set status = 'expired' where status in ('pending','sending') and created_at < now() - interval '3 days';
  update public.messages m set email_status = 'failed' from public.email_queue q
    where q.message_id = m.id and q.status in ('expired','failed') and m.email_status = 'queued';
  delete from public.email_queue where created_at < now() - interval '60 days';
  delete from public.notifications where read_at is not null and read_at < now() - interval '90 days';
  delete from public.usage_events where created_at < now() - interval '400 days';
$$;
revoke execute on function public.run_cleanup() from public, anon, authenticated;

create or replace function public.weekly_report_text() returns text
language sql stable security definer set search_path = '' as $$
  select format(E'AUTOSPEKT – týždenný report (%s – %s)\n\nNové registrácie: %s (spolu %s)\nPlatby: %s aktívnych, %s vrátených\nNové inzeráty: %s · aktívnych spolu: %s · vypršaných: %s\nNové správy: %s\nOverenia vozidiel: %s\nE-maily: %s odoslaných, %s neúspešných, %s čaká\n',
    to_char(now() - interval '7 days', 'DD.MM.'), to_char(now(), 'DD.MM.YYYY'),
    (select count(*) from auth.users where created_at > now() - interval '7 days'),
    (select count(*) from auth.users),
    (select count(*) from public.purchases where purchased_at > now() - interval '7 days' and status = 'active'),
    (select count(*) from public.purchases where purchased_at > now() - interval '7 days' and status = 'refunded'),
    (select count(*) from public.listings where created_at > now() - interval '7 days'),
    (select count(*) from public.listings where status = 'active'),
    (select count(*) from public.listings where status = 'expired' and updated_at > now() - interval '7 days'),
    (select count(*) from public.messages where created_at > now() - interval '7 days'),
    (select count(*) from public.usage_events where event_name = 'vehicle_lookup' and created_at > now() - interval '7 days'),
    (select count(*) from public.email_queue where status = 'sent' and sent_at > now() - interval '7 days'),
    (select count(*) from public.email_queue where status in ('failed','expired') and created_at > now() - interval '7 days'),
    (select count(*) from public.email_queue where status = 'pending'))
$$;
revoke execute on function public.weekly_report_text() from public, anon, authenticated;

create or replace function public.send_weekly_report() returns void
language plpgsql security definer set search_path = '' as $$
declare addr text;
begin
  foreach addr in array string_to_array(public.setting('admin_emails'), ',') loop
    if trim(addr) <> '' then
      perform public.enqueue_email(null, trim(addr), 'weekly_report', 'AUTOSPEKT – týždenný report', public.weekly_report_text());
    end if;
  end loop;
end $$;
revoke execute on function public.send_weekly_report() from public, anon, authenticated;

-- Remove old versions of the jobs, then (re)schedule. Times are UTC.
do $$ begin
  perform cron.unschedule(jobname) from cron.job where jobname in ('autospekt-email-dispatch','autospekt-listings','autospekt-cleanup','autospekt-weekly-report');
end $$;
select cron.schedule('autospekt-listings', '15 6 * * *', 'select public.run_listing_maintenance()');
select cron.schedule('autospekt-cleanup', '30 2 * * 0', 'select public.run_cleanup()');
select cron.schedule('autospekt-weekly-report', '0 6 * * 1', 'select public.send_weekly_report()');

-- Trigger functions are not part of the public API
revoke execute on function public.handle_listing_insert(), public.handle_listing_published(), public.handle_new_message(), public.handle_new_user(), public.handle_purchase(), public.touch_updated_at() from public, anon, authenticated;

-- E-mail dispatcher: every minute call the send-emails Edge Function (anon key is public by design).
-- Replace PROJECT_REF / ANON_KEY when applying to another project.
-- select cron.schedule('autospekt-email-dispatch', '* * * * *', $job$
--   select net.http_post(url := 'https://PROJECT_REF.supabase.co/functions/v1/send-emails',
--     headers := jsonb_build_object('content-type','application/json','authorization','Bearer ANON_KEY'),
--     body := '{}'::jsonb, timeout_milliseconds := 20000) $job$);

-- Academy priority is computed by the database on insert
create or replace function public.handle_listing_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.expires_at is null then
    new.expires_at := now() + make_interval(days => coalesce(nullif(public.setting('listing_days'), '')::int, 60));
  end if;
  new.academy_priority := exists (select 1 from public.purchases p where p.user_id = new.seller_id and p.status = 'active' and p.product in ('sell','complete'));
  return new;
end $$;
revoke execute on function public.handle_listing_insert() from public, anon, authenticated;

-- Profiles for accounts created before this migration
insert into public.profiles(id, email, display_name, city)
select u.id, coalesce(u.email,''), coalesce(u.raw_user_meta_data->>'display_name', split_part(coalesce(u.email,''),'@',1)), 'Slovensko'
from auth.users u on conflict (id) do nothing;

-- Resend key may live in Vault: select vault.create_secret('re_…', 'resend_api_key');
create or replace function public.get_resend_key() returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'resend_api_key' limit 1
$$;
revoke execute on function public.get_resend_key() from public, anon, authenticated;
grant execute on function public.get_resend_key() to service_role;
insert into public.app_settings(key, value) values ('mail_from', '') on conflict (key) do nothing;
