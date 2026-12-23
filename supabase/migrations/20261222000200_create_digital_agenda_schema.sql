-- Canonical Digital Agenda schema for Supabase Postgres.
-- All tables live in public with RLS enabled and direct anon/authenticated access revoked
-- so only the authenticated Node.js backend (using SUPABASE_SECRET_KEY) can read/write them.

create table if not exists public.users (
  id text primary key,
  name text not null,
  email text not null unique,
  role text not null default 'Ekip Üyesi',
  avatar_color text not null default '#2563eb',
  password_hash text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.sessions (
  token_hash text primary key,
  user_id text not null references public.users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_sessions_user_id on public.sessions(user_id);
create index if not exists idx_sessions_expires_at on public.sessions(expires_at);

create table if not exists public.projects (
  id text primary key,
  name text not null,
  description text not null default '',
  status text not null default 'active' check (status in ('idea', 'active', 'done')),
  drive_folder_id text not null default '',
  created_by text references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_projects_created_by on public.projects(created_by);
create index if not exists idx_projects_status on public.projects(status);
create index if not exists idx_projects_updated_at on public.projects(updated_at desc);

create table if not exists public.ideas (
  id text primary key,
  project_id text not null references public.projects(id) on delete cascade,
  author_name text not null default '',
  title text not null,
  content text not null default '',
  description text not null default '',
  status text not null default 'review' check (status in ('review', 'approved', 'archive')),
  tags_json jsonb not null default '[]'::jsonb,
  author_id text references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_ideas_project_id on public.ideas(project_id);
create index if not exists idx_ideas_author_id on public.ideas(author_id);
create index if not exists idx_ideas_status on public.ideas(status);

create table if not exists public.idea_comments (
  id text primary key,
  idea_id text not null references public.ideas(id) on delete cascade,
  author_id text references public.users(id) on delete set null,
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_idea_comments_idea_id on public.idea_comments(idea_id);
create index if not exists idx_idea_comments_author_id on public.idea_comments(author_id);

create table if not exists public.tasks (
  id text primary key,
  project_id text not null references public.projects(id) on delete cascade,
  title text not null,
  description text not null default '',
  assignee text not null default '',
  assignee_id text references public.users(id) on delete set null,
  due_date date,
  status text not null default 'todo' check (status in ('todo', 'doing', 'done')),
  priority text not null default 'ORTA' check (priority in ('DUSUK', 'ORTA', 'YUKSEK')),
  created_by text references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_tasks_project_id on public.tasks(project_id);
create index if not exists idx_tasks_assignee_id on public.tasks(assignee_id);
create index if not exists idx_tasks_created_by on public.tasks(created_by);
create index if not exists idx_tasks_status on public.tasks(status);
create index if not exists idx_tasks_due_date on public.tasks(due_date);

create table if not exists public.activity_logs (
  id text primary key,
  project_id text references public.projects(id) on delete set null,
  actor_id text references public.users(id) on delete set null,
  actor_name text not null,
  action text not null,
  drive_file_id text,
  meta jsonb not null default '{}'::jsonb,
  entity_type text not null default 'system',
  entity_id text,
  summary text not null default '',
  metadata_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_activity_logs_project_id on public.activity_logs(project_id);
create index if not exists idx_activity_logs_actor_id on public.activity_logs(actor_id);
create index if not exists idx_activity_logs_created_at on public.activity_logs(created_at desc);
create index if not exists idx_activity_logs_action on public.activity_logs(action);

create table if not exists public.oauth_tokens (
  provider text primary key,
  access_token text not null default '',
  refresh_token text not null default '',
  expires_at timestamptz,
  connected_email text not null default '',
  connected_name text not null default '',
  granted_scopes text not null default '',
  updated_at timestamptz not null default now()
);

-- Enable RLS and lock down all team tables from direct anon/authenticated Data API access.
alter table public.users enable row level security;
alter table public.sessions enable row level security;
alter table public.projects enable row level security;
alter table public.ideas enable row level security;
alter table public.idea_comments enable row level security;
alter table public.tasks enable row level security;
alter table public.activity_logs enable row level security;
alter table public.oauth_tokens enable row level security;

revoke all on table public.users from anon, authenticated;
revoke all on table public.sessions from anon, authenticated;
revoke all on table public.projects from anon, authenticated;
revoke all on table public.ideas from anon, authenticated;
revoke all on table public.idea_comments from anon, authenticated;
revoke all on table public.tasks from anon, authenticated;
revoke all on table public.activity_logs from anon, authenticated;
revoke all on table public.oauth_tokens from anon, authenticated;
