CREATE TABLE "scheduler_alerts" (
	"key" text PRIMARY KEY NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "change_sets" ADD COLUMN "failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "post_proposals" ADD COLUMN "failed_at" timestamp with time zone;