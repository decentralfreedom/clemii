CREATE TYPE "public"."change_set_state" AS ENUM('open', 'applied', 'withdrawn');--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'set.created';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'set.member_added';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'set.member_removed';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'set.approved';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'set.approval_lapsed';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'set.applied';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'set.withdrawn';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'set.approval_refused';--> statement-breakpoint
CREATE TABLE "change_set_members" (
	"set_id" uuid NOT NULL,
	"post_id" uuid NOT NULL,
	"added_by" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "change_set_members_set_id_post_id_pk" PRIMARY KEY("set_id","post_id")
);
--> statement-breakpoint
CREATE TABLE "change_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"note" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"publish_at" timestamp with time zone,
	"state" "change_set_state" DEFAULT 'open' NOT NULL,
	"approved_hash" text,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"approval_lapsed_at" timestamp with time zone,
	"refusal_code" text,
	"refusal_message" text,
	"refusal_problems" jsonb,
	"refused_at" timestamp with time zone,
	"applied_at" timestamp with time zone,
	"applied_revision" bigint,
	"withdrawn_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "set_id" uuid;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "set_hash" text;--> statement-breakpoint
ALTER TABLE "change_set_members" ADD CONSTRAINT "change_set_members_set_id_change_sets_id_fk" FOREIGN KEY ("set_id") REFERENCES "public"."change_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_set_members" ADD CONSTRAINT "change_set_members_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "change_set_members_post" ON "change_set_members" USING btree ("post_id");--> statement-breakpoint
CREATE INDEX "change_sets_state" ON "change_sets" USING btree ("state","publish_at");