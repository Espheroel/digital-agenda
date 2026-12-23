-- Sticky Notes / Quick Ideas board (Supabase Postgres)
-- RLS enabled and direct anon/authenticated access revoked so only the Node.js backend can read/write.

create table if not exists public.sticky_notes (
  id text primary key,
  project_id text references public.projects(id) on delete set null,
  author_id text references public.users(id) on delete set null,
  author_name text not null default '',
  title text not null default '',
  content text not null,
  color text not null default 'amber' check (color in ('amber', 'rose', 'sky', 'emerald', 'violet', 'orange')),
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_sticky_notes_pinned_updated on public.sticky_notes(pinned desc, updated_at desc);
create index if not exists idx_sticky_notes_project_id on public.sticky_notes(project_id);
create index if not exists idx_sticky_notes_author_id on public.sticky_notes(author_id);

alter table public.sticky_notes enable row level security;
revoke all on table public.sticky_notes from anon, authenticated;
