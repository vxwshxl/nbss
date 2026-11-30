-- ===========================================================================
-- The guard reliever role.
--
-- A guard reliever goes from site to site covering guards. They check in from
-- anywhere, as a field officer does, and are tracked until they check out. They see
-- every site, but the people at a site only while they are inside its boundary.
--
-- On its own file because Postgres will not use an enum value in the same
-- transaction that adds it; 0088 is where it is put to work.
-- ===========================================================================

alter type user_role add value if not exists 'guard_reliever' after 'supervisor';
