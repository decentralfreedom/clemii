ALTER TYPE "public"."audit_action" ADD VALUE 'post.update_proposed' BEFORE 'token.created';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'post.update_applied' BEFORE 'token.created';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'post.update_discarded' BEFORE 'token.created';--> statement-breakpoint
CREATE TABLE "post_proposals" (
	"post_id" uuid PRIMARY KEY NOT NULL,
	"fields" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"base_hash" text NOT NULL,
	"note" text NOT NULL,
	"proposed_by" text NOT NULL,
	"proposed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "post_proposals" ADD CONSTRAINT "post_proposals_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;