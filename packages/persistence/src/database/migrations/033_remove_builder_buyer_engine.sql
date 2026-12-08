-- Remove the Builder + Buyer delivery-acceptance engine.
--
-- Procli is one product now: a builder connects a repository and reads how the
-- application inside it is built. Everything that existed only so a buyer could
-- review, request, accept or be notified about a delivery is removed here —
-- sharing, invitations, buyer requests, reconsiderations, acceptance records
-- and conditions, change orders, notifications, the delivery workflow, the
-- attention and risk workspaces, and the command log / event / outbox / audit
-- machinery that only those commands wrote to.
--
-- This is destructive on purpose. The rows dropped here describe a product
-- that no longer exists, and nothing kept reads them. Migrations 005–024 are
-- left untouched because applied migrations are checksummed; a fresh database
-- runs them and then this, and ends in the same place as an upgraded one.
--
-- Kept: tenancy, organizations, users, projects, memberships, provider
-- installations, repositories and snapshots; the System Model; the Builder
-- Only page models, data flows and gaps; jobs, identity, billing and the
-- security ledgers.

-- ---------------------------------------------------------------------------
-- Worker tenant discovery read the attention and outbox tables. The worker no
-- longer discovers tenants at all — jobs are claimed across tenants by
-- `procli_claim_job` — so the function goes rather than being rewritten.
-- ---------------------------------------------------------------------------

drop function if exists procli_discover_worker_tenants();

-- ---------------------------------------------------------------------------
-- Buyer-only functions.
-- ---------------------------------------------------------------------------

drop function if exists procli_resolve_invitation_token(text);
drop function if exists procli_list_memberships_for_user(text);
drop function if exists procli_authenticate_collaboration_user(text);

-- ---------------------------------------------------------------------------
-- Buyer engine tables, newest first. `cascade` removes the triggers, policies
-- and foreign keys between them; no kept table references any of them.
-- ---------------------------------------------------------------------------

-- 024: acceptance registers, change control, notifications.
drop table if exists procli_rate_counters cascade;
drop table if exists procli_acceptance_pack_exports cascade;
drop table if exists procli_package_comparisons cascade;
drop table if exists procli_notification_outbox cascade;
drop table if exists procli_acceptance_condition_register cascade;
drop table if exists procli_change_orders cascade;
drop function if exists procli_change_order_terms_are_fixed() cascade;
drop function if exists procli_package_comparison_is_immutable() cascade;

-- 023: the delivery workflow.
drop table if exists procli_review_package_submissions cascade;
drop table if exists procli_evidence_objects cascade;
drop table if exists procli_project_delivery cascade;
drop function if exists procli_review_submission_is_immutable() cascade;

-- 018: the risk workspace.
drop table if exists procli_risk_projections cascade;
drop table if exists procli_risk_reconsideration_cases cascade;
drop table if exists procli_risk_observation_dispositions cascade;
drop table if exists procli_risk_acceptance_decisions cascade;

-- 015: attention read models.
drop table if exists procli_attention_refresh_requests cascade;
drop table if exists procli_attention_recommendation_feedback cascade;
drop table if exists procli_attention_activity_reads cascade;
drop table if exists procli_attention_projections cascade;

-- 014: aggregate documents.
drop table if exists procli_aggregate_documents cascade;

-- 013: anchor migration, reviewer assignment, exports.
drop table if exists procli_export_jobs cascade;
drop table if exists procli_reviewer_assignments cascade;
drop table if exists procli_anchor_migration_candidates cascade;
drop table if exists procli_anchor_migration_runs cascade;

-- 012: acceptance.
drop table if exists procli_acceptance_staleness_signals cascade;
drop table if exists procli_acceptance_packs cascade;
drop table if exists procli_project_acceptance_records cascade;
drop table if exists procli_route_acceptance_records cascade;
drop table if exists procli_acceptance_conditions cascade;

-- 011: reconsideration and risk decisions.
drop table if exists procli_risk_decisions cascade;
drop table if exists procli_finding_interpretation_overrides cascade;
drop table if exists procli_reconsideration_disclosures cascade;
drop table if exists procli_reconsideration_outcomes cascade;
drop table if exists procli_reconsideration_evidence cascade;
drop table if exists procli_reconsiderations cascade;

-- 010: findings across snapshots and remediation.
drop table if exists procli_remediation_verifications cascade;
drop table if exists procli_rescan_runs cascade;
drop table if exists procli_remediation_items cascade;
drop table if exists procli_finding_issue_matches cascade;
drop table if exists procli_finding_occurrences cascade;
drop table if exists procli_finding_issues cascade;

-- 009: buyer requests and discussion.
drop table if exists procli_discussion_message_revisions cascade;
drop table if exists procli_discussion_messages cascade;
drop table if exists procli_buyer_request_transitions cascade;
drop table if exists procli_buyer_requests cascade;
drop table if exists procli_collaboration_anchors cascade;

-- 008: sharing and invitations.
drop table if exists procli_share_package_findings cascade;
drop table if exists procli_share_package_routes cascade;
drop table if exists procli_share_packages cascade;
drop table if exists procli_invitations cascade;

-- 007: visibility profiles. Every member now sees their project in full.
drop table if exists procli_visibility_profiles cascade;

-- 006: the command log, event stream, outbox and audit log. Only buyer and
-- delivery commands wrote to them. `procli_reject_mutation` stays: other
-- append-only tables still use it.
drop table if exists procli_audit_log cascade;
drop table if exists procli_event_outbox cascade;
drop table if exists procli_domain_events cascade;
drop table if exists procli_project_sequences cascade;
drop table if exists procli_aggregate_versions cascade;
drop table if exists procli_command_log cascade;

-- 018 (system model): buyer responses to claims.
drop table if exists procli_system_claim_responses cascade;

-- ---------------------------------------------------------------------------
-- Buyer columns and states on the tables that stay.
-- ---------------------------------------------------------------------------

-- Buyer memberships and the external buyer organizations they belonged to.
delete from procli_project_memberships where role like 'BUYER\_%';
delete from procli_tenant_memberships where role like 'BUYER\_%';

-- The organization policy named the buyer column, so it is replaced before the
-- column goes. External organizations stay visible through the projects that
-- name them as builder, exactly as before for that side.
drop policy if exists procli_organizations_isolation on procli_organizations;
alter table procli_projects drop column if exists buyer_organization_id;
create policy procli_organizations_isolation on procli_organizations
  using (
    tenant_id = procli_current_tenant_id()
    or (
      tenant_id is null
      and exists (
        select 1 from procli_projects p
        where p.tenant_id = procli_current_tenant_id()
          and p.builder_organization_id = procli_organizations.id
      )
    )
  )
  with check (tenant_id = procli_current_tenant_id() or tenant_id is null);

delete from procli_organizations o
where o.organization_type = 'buyer'
  and not exists (select 1 from procli_projects p where p.builder_organization_id = o.id)
  and not exists (select 1 from procli_project_memberships m where m.organization_id = o.id);

alter table procli_organizations drop constraint if exists procli_organizations_organization_type_check;
alter table procli_organizations add constraint procli_organizations_organization_type_check
  check (organization_type in ('builder', 'reviewer')) not valid;

alter table procli_projects drop column if exists default_visibility_profile_id;
alter table procli_project_memberships drop column if exists visibility_profile_id;

-- Project statuses: the delivery stages collapse into "analysed".
alter table procli_projects drop constraint if exists procli_projects_status_check;
update procli_projects
   set status = 'analysed'
 where status in (
   'builder_review', 'shared_with_buyer', 'buyer_review', 'remediation',
   'ready_for_acceptance', 'accepted', 'accepted_with_conditions', 'rejected'
 );
alter table procli_projects add constraint procli_projects_status_check
  check (status in (
    'draft', 'repository_connected', 'analysis_in_progress', 'analysed', 'archived'
  ));

-- System Model: every reader sees every subject, so the buyer visibility flags
-- and buyer-safe names go, and evidence can no longer originate in a buyer
-- confirmation or an acceptance decision.
alter table procli_system_subjects drop column if exists buyer_visible;
alter table procli_system_subjects drop column if exists buyer_safe_name;
alter table procli_system_relationships drop column if exists buyer_visible;
alter table procli_system_declarations drop column if exists buyer_visible;

delete from procli_system_evidence
 where origin in ('BUYER_CONFIRMATION', 'ACCEPTANCE_DECISION');
alter table procli_system_evidence drop constraint if exists procli_system_evidence_origin_check;
alter table procli_system_evidence add constraint procli_system_evidence_origin_check
  check (origin in ('REPOSITORY', 'RUNTIME', 'TEST', 'AUDIT', 'QUALITY', 'DECLARATION',
                    'REVIEW_DECISION', 'EXTERNAL', 'INFERENCE', 'UNKNOWN'));

-- Billing: plan limits for buyer seats, evidence storage and acceptance packs.
alter table procli_billing_plans drop column if exists buyer_seats;
alter table procli_billing_plans drop column if exists evidence_storage_bytes;
alter table procli_billing_plans drop column if exists acceptance_pack_exports;
