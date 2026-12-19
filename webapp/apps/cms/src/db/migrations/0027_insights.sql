ALTER TYPE "public"."audit_action" ADD VALUE 'annotation.created';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'annotation.edited';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'annotation.deleted';--> statement-breakpoint
ALTER TYPE "public"."token_scope" ADD VALUE 'analytics:read';--> statement-breakpoint
ALTER TYPE "public"."token_scope" ADD VALUE 'links:write';--> statement-breakpoint
ALTER TYPE "public"."token_scope" ADD VALUE 'annotations:write';--> statement-breakpoint
CREATE TABLE "annotations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"date" date NOT NULL,
	"title" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "annotations_date" ON "annotations" USING btree ("date");--> statement-breakpoint
-- The Product Hunt launch, the first event on the dashboard's time axis (PRD: privacy-first usage counts, R5).
INSERT INTO "annotations" ("date", "title", "created_by") VALUES ('2026-12-13', 'Product Hunt launch', 'migration');
