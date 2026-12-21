-- Visibility-safe sync cursor. server_version comes from a sequence, so a transaction can
-- take version N and commit after another one that took N+1; a pull in between moved past N
-- for good. Each row now records the transaction that wrote it, and a pull only returns rows
-- whose transaction ended before the pull began (pullRowsAfter in packages/db/src/sync-pull.ts).
DROP INDEX "collections_user_version_idx";--> statement-breakpoint
DROP INDEX "links_user_version_idx";--> statement-breakpoint
ALTER TABLE "collections" ADD COLUMN "sync_txid" "xid8" DEFAULT pg_current_xact_id() NOT NULL;--> statement-breakpoint
ALTER TABLE "links" ADD COLUMN "sync_txid" "xid8" DEFAULT pg_current_xact_id() NOT NULL;--> statement-breakpoint
CREATE INDEX "collections_user_sync_idx" ON "collections" USING btree ("user_id","sync_txid","server_version");--> statement-breakpoint
CREATE INDEX "links_user_sync_idx" ON "links" USING btree ("user_id","sync_txid","server_version");--> statement-breakpoint

-- Every update also records its transaction (inserts use the column default).
CREATE OR REPLACE FUNCTION keepmint_touch_sync_row() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.server_version := nextval('sync_version_seq');
  NEW.sync_txid := pg_current_xact_id();
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
