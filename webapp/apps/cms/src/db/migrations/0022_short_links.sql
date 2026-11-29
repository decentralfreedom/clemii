ALTER TYPE "public"."audit_action" ADD VALUE 'link.shortened' BEFORE 'goal.proposed';--> statement-breakpoint
ALTER TABLE "tracked_links" ADD COLUMN "short_code" text;--> statement-breakpoint
CREATE UNIQUE INDEX "tracked_links_short_code" ON "tracked_links" USING btree ("short_code");