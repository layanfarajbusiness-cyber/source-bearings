-- Intentionally insecure Supabase/RLS fixture.
-- This file contains NO real keys and NO real Supabase connection.
-- It exists only to test procli audit v2 RLS detection.

create table public.posts (
  id uuid primary key,
  title text not null,
  content text,
  user_id uuid not null,
  created_at timestamptz default now()
);

-- Vulnerability 1:
-- posts table exists but RLS is NOT enabled.
-- P18-V2 should report rls_not_enabled for posts.


create table public.comments (
  id uuid primary key,
  post_id uuid not null,
  body text not null,
  user_id uuid not null,
  created_at timestamptz default now()
);

alter table public.comments enable row level security;

-- Vulnerability 2:
-- RLS is enabled but no policy exists.
-- P18-V2 should report rls_enabled_without_policy for comments.


create table public.profiles (
  id uuid primary key,
  user_id uuid not null,
  display_name text not null,
  bio text
);

alter table public.profiles enable row level security;

-- Vulnerability 3:
-- Public broad read policy.
-- P18-V2 should report policy_allows_public_access.
create policy "Anyone can read profiles"
on public.profiles
for select
using (true);


create table public.documents (
  id uuid primary key,
  title text not null,
  content text,
  owner_id uuid not null
);

alter table public.documents enable row level security;

-- Vulnerability 4:
-- Policy does not reference auth.uid(), owner_id, user_id, tenant_id, etc.
-- P18-V2 should report policy_missing_auth_scope.
create policy "Read public documents"
on public.documents
for select
using (title is not null);


create table public.tasks (
  id uuid primary key,
  title text not null,
  user_id uuid not null,
  completed boolean default false
);

alter table public.tasks enable row level security;

-- Vulnerability 5:
-- Update policy has USING but no WITH CHECK.
-- P18-V2 should report write_policy_missing_with_check.
create policy "Users can update own tasks"
on public.tasks
for update
using (auth.uid() = user_id);


create table public.workspaces (
  id uuid primary key,
  name text not null
);

alter table public.workspaces enable row level security;

-- Vulnerability 6:
-- Tenant/workspace-style table has no tenant/workspace scope.
-- P18-V2 should report tenant_policy_missing_tenant_scope.
create policy "Authenticated users can read workspaces"
on public.workspaces
for select
using (auth.uid() is not null);