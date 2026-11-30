ALTER TYPE "public"."audit_action" ADD VALUE 'post.go_live_planned' BEFORE 'token.created';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'post.go_live_cleared' BEFORE 'token.created';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'post.go_live_applied' BEFORE 'token.created';--> statement-breakpoint
CREATE TABLE "post_go_live_plans" (
	"post_id" uuid PRIMARY KEY NOT NULL,
	"publish_at" timestamp with time zone,
	"set_by" text NOT NULL,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL,
	"refusal_code" text,
	"refusal_message" text,
	"refusal_problems" jsonb,
	"refused_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "post_renditions" ADD COLUMN "published_revision" bigint;--> statement-breakpoint
ALTER TABLE "post_go_live_plans" ADD CONSTRAINT "post_go_live_plans_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;