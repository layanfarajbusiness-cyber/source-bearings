-- Secure Supabase/RLS fixture.
-- This file contains NO real keys and NO real Supabase connection.
-- It exists only to test that procli audit v2 avoids false positives
-- when Row Level Security is configured with ownership-scoped policies.

create table public.secure_posts (
  id uuid primary key,
  title text not null,
  content text,
  user_id uuid not null,
  created_at timestamptz default now()
);

alter table public.secure_posts enable row level security;

create policy "Users can read own secure posts"
on public.secure_posts
for select
using (auth.uid() = user_id);

create policy "Users can insert own secure posts"
on public.secure_posts
for insert
with check (auth.uid() = user_id);

create policy "Users can update own secure posts"
on public.secure_posts
for update
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

create policy "Users can delete own secure posts"
on public.secure_posts
for delete
using (auth.uid() = user_id);


create table public.secure_comments (
  id uuid primary key,
  post_id uuid not null references public.secure_posts(id),
  body text not null,
  user_id uuid not null,
  created_at timestamptz default now()
);

alter table public.secure_comments enable row level security;

create policy "Users can read own secure comments"
on public.secure_comments
for select
using (auth.uid() = user_id);

create policy "Users can insert own secure comments"
on public.secure_comments
for insert
with check (auth.uid() = user_id);

create policy "Users can update own secure comments"
on public.secure_comments
for update
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

create policy "Users can delete own secure comments"
on public.secure_comments
for delete
using (auth.uid() = user_id);


create table public.secure_workspace_members (
  id uuid primary key,
  workspace_id uuid not null,
  user_id uuid not null,
  role text not null,
  created_at timestamptz default now()
);

alter table public.secure_workspace_members enable row level security;

create policy "Users can read own workspace memberships"
on public.secure_workspace_members
for select
using (
  auth.uid() = user_id
  and workspace_id is not null
);

create policy "Users can insert own workspace memberships"
on public.secure_workspace_members
for insert
with check (
  auth.uid() = user_id
  and workspace_id is not null
);

create policy "Users can update own workspace memberships"
on public.secure_workspace_members
for update
using (
  auth.uid() = user_id
  and workspace_id is not null
)
with check (
  auth.uid() = user_id
  and workspace_id is not null
);


create table public.secure_profiles (
  id uuid primary key,
  user_id uuid not null,
  display_name text not null,
  bio text
);

alter table public.secure_profiles enable row level security;

create policy "Users can read own secure profile"
on public.secure_profiles
for select
using (auth.uid() = user_id);

create policy "Users can update own secure profile"
on public.secure_profiles
for update
using (auth.uid() = user_id)
with check (auth.uid() = user_id);