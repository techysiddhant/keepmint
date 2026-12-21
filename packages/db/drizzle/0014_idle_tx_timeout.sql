-- A sync pull only returns rows from transactions older than the oldest one still running
-- (see packages/db/src/sync-pull.ts), so one transaction left open (a request frozen or cut
-- off between BEGIN and COMMIT) would hold back every user's sync. Postgres ends any session
-- that sits idle inside a transaction this long, which rolls it back and frees the horizon.
-- Set on the database (not per connection): the Neon pooler doesn't pass startup options,
-- and every new session picks this up. No app transaction waits on anything between
-- statements, so 60 seconds is far above normal.
DO $$
BEGIN
  EXECUTE format(
    'ALTER DATABASE %I SET idle_in_transaction_session_timeout = %L',
    current_database(),
    '60s'
  );
END
$$;
