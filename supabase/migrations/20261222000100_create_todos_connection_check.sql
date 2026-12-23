-- Connection check table for Supabase project "Digital Agenda" (mjumodkcxswmfarfoylx).
-- Safe to drop after verifying connectivity.

create table if not exists public.todos (
  id bigint generated always as identity primary key,
  title text not null,
  created_at timestamptz not null default now()
);

alter table public.todos enable row level security;

grant select on table public.todos to anon, authenticated;

drop policy if exists "Allow public read for connection check" on public.todos;
create policy "Allow public read for connection check"
  on public.todos
  for select
  to anon, authenticated
  using (true);

insert into public.todos (title)
select 'Supabase connection works!'
where not exists (select 1 from public.todos);
