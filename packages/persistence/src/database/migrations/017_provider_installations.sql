-- Provider installations: the grant a tenant holds on a source provider.
--
-- A GitHub App installation is what lets Procli read a repository. It is not a
-- credential: the short-lived token it yields is minted per request and never
-- stored, so this table can be read in full without gaining access to anyone's
-- code. What it records is *who* holds the grant.
--
-- The unique constraint is on (provider, installation_id) with no tenant in it,
-- deliberately. One installation belongs to exactly one tenant, and the failure
-- this prevents is real: a second tenant completing the install handshake with
-- someone else's installation id would otherwise silently gain a route to their
-- repositories. Refusing the insert makes that attempt an error instead of a
-- breach.

create table if not exists procli_provider_installations (
  tenant_id text not null references procli_tenants(id) on delete cascade,
  provider text not null
    check (provider in ('github', 'gitlab')),
  installation_id text not null,
  account_login text not null,
  account_type text not null default 'Unknown'
    check (account_type in ('User', 'Organization', 'Unknown')),
  -- Whether the install shares every repository or a chosen subset. Shown in
  -- the interface, because "I can't see my repo" is answered differently for
  -- each: one is a permissions change, the other is a selection change.
  repository_selection text not null default 'selected'
    check (repository_selection in ('all', 'selected')),
  linked_by text not null references procli_collaboration_users(id),
  linked_at timestamptz not null default now(),
  last_read_at timestamptz,
  primary key (tenant_id, provider, installation_id),
  unique (provider, installation_id)
);

create index if not exists procli_provider_installations_tenant_idx
  on procli_provider_installations (tenant_id, provider, linked_at desc);

alter table procli_provider_installations enable row level security;
alter table procli_provider_installations force row level security;
create policy procli_provider_installations_isolation on procli_provider_installations
  using (tenant_id = procli_current_tenant_id())
  with check (tenant_id = procli_current_tenant_id());
