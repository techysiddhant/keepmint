CREATE TYPE "public"."approval_status" AS ENUM('approved', 'waiting');--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "approval_status" "approval_status" DEFAULT 'approved' NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "approved_by" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "approval_emailed_at" timestamp with time zone;