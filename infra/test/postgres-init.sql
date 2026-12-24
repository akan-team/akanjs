-- The search engine the cluster mode will run on needs both; creating them here keeps a missing contrib package
-- from masquerading as a search failure.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- `postgresStalled` gives the server a synchronous replica that is not there, which would hold the commits of every
-- suite beside it. Its own connections ask for `on`.
ALTER SYSTEM SET synchronous_commit = 'local';
-- What it stores is thrown away, so no commit waits for the machine's disk.
ALTER SYSTEM SET fsync = off;
SELECT pg_reload_conf();
