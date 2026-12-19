-- E-mails of people who want to be told when online payments go live.
-- Anyone (also a guest) may add an address; nobody can read the list through the public API.
create table if not exists public.launch_waitlist (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 254),
  product text check (product in ('buy','sell','complete','boost','vin','general')),
  consent boolean not null default false check (consent),
  created_at timestamptz not null default now()
);
create unique index if not exists launch_waitlist_email_product on public.launch_waitlist (lower(email), coalesce(product,''));
alter table public.launch_waitlist enable row level security;
drop policy if exists "anyone can join waitlist" on public.launch_waitlist;
create policy "anyone can join waitlist" on public.launch_waitlist for insert to anon, authenticated with check (consent);
grant insert on public.launch_waitlist to anon, authenticated;
