-- Canonical relationships keep the facts their type does not carry.
--
-- `ROUTES_TO` covers a link the user clicked, a router push, a redirect the
-- system performed and a framework binding from a route to its handler. Those
-- are one relationship type on purpose — everything downstream agrees on what a
-- relationship is — but they are not the same event to the person using the
-- system. A link is a choice; a redirect happens to them.
--
-- The extractor already reads the difference from the source and then had
-- nowhere to put it, so it was dropped on the way into the model. The
-- experience projection needs it to say "this screen sends you there" rather
-- than "these two screens are connected somehow", and a projection that
-- guessed which was which would be inventing intent.
--
-- Stored as a jsonb object, matching how subjects already carry their detail,
-- rather than as a column per fact: these are extractor-recorded observations,
-- and each new one would otherwise be a migration.

alter table procli_system_relationships
  add column if not exists detail_json jsonb not null default '{}';
