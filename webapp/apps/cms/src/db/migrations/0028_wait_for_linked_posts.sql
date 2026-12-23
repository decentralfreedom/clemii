ALTER TYPE "public"."audit_action" ADD VALUE 'post.update_approved';--> statement-breakpoint
ALTER TABLE "change_sets" ADD COLUMN "waits" jsonb;--> statement-breakpoint
ALTER TABLE "post_proposals" ADD COLUMN "approved_hash" text;--> statement-breakpoint
ALTER TABLE "post_proposals" ADD COLUMN "approved_by" text;--> statement-breakpoint
ALTER TABLE "post_proposals" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "post_proposals" ADD COLUMN "waits" jsonb;--> statement-breakpoint
ALTER TABLE "post_proposals" ADD COLUMN "refusal_code" text;--> statement-breakpoint
ALTER TABLE "post_proposals" ADD COLUMN "refusal_message" text;--> statement-breakpoint
ALTER TABLE "post_proposals" ADD COLUMN "refusal_problems" jsonb;--> statement-breakpoint
ALTER TABLE "post_proposals" ADD COLUMN "refused_at" timestamp with time zone;