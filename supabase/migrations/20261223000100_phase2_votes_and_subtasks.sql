-- Phase 2: Idea upvotes and Task checklist subtasks (Supabase Postgres)
-- RLS enabled and direct anon/authenticated access revoked so only the Node.js backend can read/write.

create table if not exists public.idea_votes (
  idea_id text not null references public.ideas(id) on delete cascade,
  user_id text not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (idea_id, user_id)
);
create index if not exists idx_idea_votes_idea_id on public.idea_votes(idea_id);
create index if not exists idx_idea_votes_user_id on public.idea_votes(user_id);

create table if not exists public.task_subtasks (
  id text primary key,
  task_id text not null references public.tasks(id) on delete cascade,
  title text not null,
  done boolean not null default false,
  position integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists idx_task_subtasks_task_id on public.task_subtasks(task_id);

alter table public.idea_votes enable row level security;
alter table public.task_subtasks enable row level security;

revoke all on table public.idea_votes from anon, authenticated;
revoke all on table public.task_subtasks from anon, authenticated;
